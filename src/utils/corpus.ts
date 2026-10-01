import z from "zod";
import {
  zFileDescriptor,
  FileDescriptor,
  getSniffedFileDescriptor,
  getValueSetArraysForColumns,
  SimpleColumnDescriptor,
  zSimpleColumnDescriptor,
  zDuckDBTypeName,
  getDuckDbConnection,
} from "./duckdb.js";
import {
  corpusNames,
  CorpusName,
  DataStage,
  FileFormat,
  forEachFilePathOf,
  medslDataDir,
} from "./paths.js";
import { fileExists } from "./file.js";
import path from "node:path";
import { readFile, writeFile } from "node:fs/promises";
import { groupBy } from "./array.js";
import { Sql, sql } from "./sql.js";
import chalk from "chalk";
import Table from "cli-table3";

export type CorpusSelector = {
  name: CorpusName;
  stage: DataStage;
  formats: FileFormat[];
};

const zSimpleColumnDescriptorWithCount = zSimpleColumnDescriptor.extend({
  fileCount: z.number(),
});
type SimpleColumnDescriptorWithCount = z.infer<
  typeof zSimpleColumnDescriptorWithCount
>;

const zColumnConflictDescriptor = z.object({
  prevailingType: zDuckDBTypeName,
  variants: z.array(zSimpleColumnDescriptorWithCount),
});
type ColumnConflictDescriptor = z.infer<typeof zColumnConflictDescriptor>;

export const zCorpusDescriptor = z.object({
  name: z.enum(corpusNames),
  columnSummary: z.record(
    z.string(),
    z.array(zSimpleColumnDescriptorWithCount),
  ),
  columnConflicts: z.record(
    z.string(),
    z.object({
      prevailingType: zDuckDBTypeName,
      variants: z.array(zSimpleColumnDescriptorWithCount),
    }),
  ),
  fileDescriptorsByPath: z.record(z.string(), zFileDescriptor),
});
export type CorpusDescriptor = z.infer<typeof zCorpusDescriptor>;

const sluggifyCol = (col: SimpleColumnDescriptor) => `${col.name}\0${col.type}`;

const parseColSlug = (slug: string) => {
  const [name, type] = slug.split("\0");
  return zSimpleColumnDescriptor.parse({ name, type });
};

// TODO: should format selection be part of corpus slug?
const sluggifyCorpusSelector = (selector: CorpusSelector) =>
  `${selector.name}\0${selector.stage}`;

type GetCorpusDescriptorOpts = {
  /** Skip cache & rebuild from source artifacts */
  forceRefresh?: boolean;
  /**
   * DuckDB's sample size for col type inference (docs: https://duckdb.org/docs/current/data/csv/overview)
   * - No effect here when reading cached descirptors
   * - Defaults to 20480 at time of writing
   * - a value of `-1` will tell DuckDB to perform an exhaustive check (all rows)
   **/
  sampleSize?: number;
};

// TODO: corpus-scoped paths
const getDescriptorJsonPath = (selector: CorpusSelector) =>
  path.join(medslDataDir, "corpus-descriptor.json");

let descriptorCache: Record<string, CorpusDescriptor> = {};
const getCachedDescriptor = async (selector: CorpusSelector) => {
  const slug = sluggifyCorpusSelector(selector);
  const jsonPath = getDescriptorJsonPath(selector);

  if (!descriptorCache[slug] && (await fileExists(jsonPath))) {
    const raw = await readFile(jsonPath, "utf8");
    descriptorCache[slug] = zCorpusDescriptor.parse(JSON.parse(raw));
  }

  return descriptorCache[slug];
};

/**
 * => forceRefresh || !fileExists(path) ? generate : getCached
 */
export const getCorpusDescriptor = async (
  selector: CorpusSelector,
  opts: GetCorpusDescriptorOpts = {},
) => {
  if (opts?.forceRefresh) {
    console.log("Force-refreshing cached corpus descriptor...");
    return await generateCorpusDescriptor(selector, opts);
  }

  const cached = await getCachedDescriptor(selector);
  return cached ?? generateCorpusDescriptor(selector, opts);
};

// TODO: current impl does not handle diff outside of name|type slug combo
const generateCorpusDescriptor = async (
  selector: CorpusSelector,
  { sampleSize }: GetCorpusDescriptorOpts,
): Promise<CorpusDescriptor> => {
  const fileDescriptorsByPath: Record<string, FileDescriptor> = {};

  // get file and column descriptors
  await forEachFilePathOf(selector, async (filePath) => {
    fileDescriptorsByPath[filePath] = await getSniffedFileDescriptor(
      filePath,
      sampleSize,
    );
  });

  // build summary table for console view
  const countByColSlug = Object.values(fileDescriptorsByPath)
    .flatMap((d) => d.Columns)
    .reduce(
      (bySlug, col) => {
        const slug = sluggifyCol(col);
        bySlug[slug] = (bySlug[slug] ?? 0) + 1;
        return bySlug;
      },
      {} as Record<string, number>,
    );

  const columnSummaryRows = Object.entries(countByColSlug)
    .reduce((acc, [slug, fileCount]) => {
      const { name, type } = parseColSlug(slug);
      return [...acc, { name, type, fileCount }];
    }, [] as SimpleColumnDescriptorWithCount[])
    .sort((a, b) => a.name.localeCompare(b.name));

  // scan for potential lossiness of inferred data type
  // (e.g. postal code "01001" -> inferred BIGINT -> 1001)

  // build map of columns by name where conflicting column types exist
  const columnSummary = groupBy(columnSummaryRows, "name");
  const columnConflicts = Object.fromEntries(
    Object.entries(columnSummary)
      .filter(([_, variants]) => variants.length > 1)
      .map(([name, variants]) => [
        name,
        {
          prevailingType: variants.reduce((max, curr) =>
            curr.fileCount > max.fileCount ? curr : max,
          ).type,
          variants,
        },
      ]),
  );

  // then build and write CorpusDescriptor to file
  const descriptor: CorpusDescriptor = {
    name: "MEDSL",
    columnSummary,
    columnConflicts,
    fileDescriptorsByPath,
  };

  // TODO: corpus-scoped paths
  const outPath = path.join(medslDataDir, "corpus-descriptor.json");
  await writeFile(outPath, JSON.stringify(descriptor, null, 2), "utf-8");

  const slug = sluggifyCorpusSelector(selector);
  descriptorCache[slug] = descriptor;

  return descriptor;
};

export const logColumnSummary = (
  descriptor: CorpusDescriptor,
  conflictsOnly = false,
) => {
  let rows = Object.values(descriptor.columnSummary)
    .flat()
    .sort((a, b) => a.name.localeCompare(b.name));

  if (conflictsOnly) {
    const counts: Record<string, number> = {};

    for (const row of rows) {
      counts[row.name] = (counts[row.name] ?? 0) + 1;
    }

    rows = rows.filter((row) => (counts[row.name] ?? 0) > 1);

    console.log("\nCorpus column conflicts summary:\n");
    console.table(rows);
  } else {
    console.log("\nCorpus column summary:\n");
    console.table(rows);
  }
};

const getFileDescriptor = async (
  corpusSelector: CorpusSelector,
  filePath: string,
) => {
  const corpusDescriptor = await getCorpusDescriptor(corpusSelector);
  const fileDescriptor = corpusDescriptor.fileDescriptorsByPath[filePath];

  if (!fileDescriptor)
    throw new Error(
      `CorpusDescriptor missing FileDescriptor for: \`${filePath}\``,
    );

  return fileDescriptor;
};

export const getCorpusColumnValueSets = async (
  selector: CorpusSelector,
  colNames: string[],
) => {
  const byFilePath: Record<string, Record<string, unknown[]>> = {};

  await forEachFilePathOf(selector, async (filePath) => {
    const fileDescriptor = await getFileDescriptor(selector, filePath);
    const presentColumns = fileDescriptor.Columns.filter((c) =>
      colNames.includes(c.name),
    ).map((c) => c.name);

    if (!presentColumns.length) return;

    const values = await getValueSetArraysForColumns(
      fileDescriptor,
      presentColumns,
    );

    byFilePath[filePath] = values;
  });

  const corpusWide = Object.fromEntries(
    colNames.map((c) => [c, new Set<unknown>()]),
  );

  for (const fileResult of Object.values(byFilePath)) {
    for (const [colName, valueList] of Object.entries(fileResult)) {
      corpusWide[colName] = new Set([
        ...(corpusWide[colName] ?? []),
        ...valueList,
      ]);
    }
  }

  return {
    byFilePath,
    corpusWide,
  };
};

const getFileColumnType = (descriptor: FileDescriptor, colName: string) => {
  const type = descriptor.Columns.find((c) => c.name === colName)?.type;
  if (!type) throw new Error("Column not found in target file descriptor");

  return type;
};

const getCorpusColumnType = (descriptor: CorpusDescriptor, colName: string) => {
  const type = descriptor.columnConflicts[colName]?.prevailingType;
  if (!type) throw new Error("Column not found in target corpus descriptor");

  return type;
};

const isConflicting = (
  colName: string,
  conflict: ColumnConflictDescriptor,
  file: FileDescriptor,
) =>
  file.Columns.some(
    (c) => c.name === colName && c.type !== conflict.prevailingType,
  );

const zConflictSampleRow = z.object({
  column_name: z.string(),
  prevailing_type: zDuckDBTypeName,
  sniffed_type: zDuckDBTypeName,
  castable_samples: z.array(z.string()).nullable(),
  uncastable_samples: z.array(z.string()).nullable(),
  lossy_samples: z.array(z.string()).nullable(),
});
type ConflictSampleRow = z.infer<typeof zConflictSampleRow>;

export const describeColumnConflicts = async (selector: CorpusSelector) => {
  const conn = await getDuckDbConnection();
  const corpus = await getCorpusDescriptor(selector);

  const samplesByFilePath: Record<string, ConflictSampleRow[]> = {};

  for (const [filePath, fileDescriptor] of Object.entries(
    corpus.fileDescriptorsByPath,
  )) {
    const localConflictEntries = Object.entries(corpus.columnConflicts).filter(
      ([cName, conflict]) => isConflicting(cName, conflict, fileDescriptor),
    );

    if (!localConflictEntries.length) continue;

    const castableCases = localConflictEntries.map(
      ([colName, { prevailingType }]) => sql`
        WHEN column_name = ${Sql.string(colName)} THEN
          list_slice(
            list(DISTINCT column_value) FILTER (
              WHERE column_value IS NOT NULL
                AND try_cast(column_value AS ${prevailingType}) IS NOT NULL
            ),
            1,
            5
          )
      `,
    );

    const uncastableCases = localConflictEntries.map(
      ([colName, { prevailingType }]) => sql`
        WHEN column_name = ${Sql.string(colName)} THEN
          list_slice(
            list(DISTINCT column_value) FILTER (
              WHERE column_value IS NOT NULL
                AND try_cast(column_value AS ${prevailingType}) IS NULL
            ),
            1,
            5
          )
      `,
    );

    const lossyCases = localConflictEntries.map(
      ([colName, { prevailingType }]) => sql`
        WHEN column_name = ${Sql.string(colName)} THEN
          list_slice(
            list(DISTINCT column_value) FILTER (
              WHERE column_value IS NOT NULL
                AND try_cast(column_value AS ${prevailingType}) IS NOT NULL
                AND cast(try_cast(column_value AS ${prevailingType}) AS VARCHAR) <> column_value
            ),
            1,
            5
          )
      `,
    );

    const colNames = localConflictEntries.map(([name]) => name);
    const targetColIds = Sql.join(colNames, ", ", Sql.identifier);

    const query = sql`
      WITH values AS (
        UNPIVOT (
          SELECT COLUMNS(*)::VARCHAR
          FROM (
            SELECT ${targetColIds} ${fileDescriptor.Prompt}
          )
        )
        ON ${targetColIds}
        INTO
          NAME column_name
          VALUE column_value
      )

      SELECT
        column_name,

        CASE
          ${Sql.join(castableCases, "\n")}
        END AS castable_samples,

        CASE
          ${Sql.join(uncastableCases, "\n")}
        END AS uncastable_samples,

        CASE
          ${Sql.join(lossyCases, "\n")}
        END AS lossy_samples
      FROM values
      GROUP BY column_name
    `;

    const res = await conn.runAndReadAll(query);
    const rows = await res.getRowObjectsJson();

    samplesByFilePath[filePath] = rows.map((r) => {
      const colName = (r as ConflictSampleRow).column_name;

      return zConflictSampleRow.parse({
        ...r,
        prevailing_type: getCorpusColumnType(corpus, colName),
        sniffed_type: getFileColumnType(fileDescriptor, colName),
      });
    });
  }

  return samplesByFilePath;
};

export const logColumnConflictSamples = (
  samplesByFilePath: Record<string, ConflictSampleRow[]>,
) => {
  const table = new Table();

  for (const [filePath, rows] of Object.entries(samplesByFilePath)) {
    table.push([{ colSpan: 3, content: chalk.yellow(filePath) }]);

    for (const row of rows) {
      const castableStr = row.castable_samples
        ? chalk.green(JSON.stringify(row.castable_samples))
        : chalk.red("-");

      const uncastableStr = row.uncastable_samples
        ? chalk.red(JSON.stringify(row.uncastable_samples))
        : chalk.green("-");

      const lossyStr = row.lossy_samples
        ? chalk.red(JSON.stringify(row.lossy_samples))
        : chalk.green("-");

      table.push(
        [
          { rowSpan: 5, content: row.column_name },
          "prevailing",
          row.prevailing_type,
        ],
        ["local", row.sniffed_type],
        ["castable", castableStr],
        ["uncastable", uncastableStr],
        ["lossy", lossyStr],
      );
    }
  }

  console.log("\nConflicting column samples:\n");
  console.log(table.toString());
};
