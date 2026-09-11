import z from "zod";
import {
  zColumnDescriptor,
  zFileDescriptor,
  ColumnDescriptor,
  FileDescriptor,
  getSniffedFileDescriptor,
  getColumnDescriptors,
  getValueSetArraysForColumns,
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

export type CorpusSelector = {
  name: CorpusName;
  stage: DataStage;
  formats: FileFormat[];
};

const zColumnDescriptorWithCount = zColumnDescriptor.extend({
  fileCount: z.number(),
});
type ColumnDescriptorWithCount = z.infer<typeof zColumnDescriptorWithCount>;

export const zCorpusDescriptor = z.object({
  name: z.enum(corpusNames),
  columnSummary: z.record(
    z.string(),
    z.array(
      zColumnDescriptor.extend({
        fileCount: z.number(),
      }),
    ),
  ),
  columnConflicts: z.record(z.string(), z.array(zColumnDescriptor)),
  fileDescriptorsByPath: z.record(z.string(), zFileDescriptor),
});
export type CorpusDescriptor = z.infer<typeof zCorpusDescriptor>;

// TODO: should format selection be part of corpus slug?
const sluggifyCol = (col: ColumnDescriptor) =>
  `${col.column_name}|${col.column_type}`;

const sluggifyCorpusSelector = (selector: CorpusSelector) =>
  `${selector.name}|${selector.stage}`;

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
  const colDescCountBySlug: Record<string, ColumnDescriptorWithCount> = {};

  // get file and column descriptors
  await forEachFilePathOf(selector, async (filePath) => {
    const fileDesc = await getSniffedFileDescriptor(filePath, sampleSize);
    fileDescriptorsByPath[filePath] = fileDesc;

    const colDescs = await getColumnDescriptors(filePath);

    for (const colDesc of colDescs) {
      const slug = sluggifyCol(colDesc);

      if (colDescCountBySlug[slug]) {
        colDescCountBySlug[slug].fileCount++;
      } else {
        colDescCountBySlug[slug] = { fileCount: 1, ...colDesc };
      }
    }
  });

  // build summary table for console view
  const columnSummary = Object.values(colDescCountBySlug).reduce(
    (byName, curr) => ({
      ...byName,
      [curr.column_name]: [...(byName[curr.column_name] ?? []), curr],
    }),
    {} as Record<string, ColumnDescriptorWithCount[]>,
  );

  // build map of columns by name where conflicting column types exist
  const byColumnName = groupBy(
    Object.values(colDescCountBySlug),
    "column_name",
  );
  const columnConflicts = Object.fromEntries(
    Object.entries(byColumnName).filter(([_, variants]) => variants.length > 1),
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

export const logColumnSummary = (descriptor: CorpusDescriptor) =>
  console.table(
    Object.values(descriptor.columnSummary)
      .flat()
      .sort((a, b) => a.column_name.localeCompare(b.column_name)),
  );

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
