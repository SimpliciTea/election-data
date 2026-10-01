import { DuckDBInstanceCache, DuckDBTypeId } from "@duckdb/node-api";
import { formatDurationMs } from "./time.js";
import { DuckDBGlobalSettingKey } from "../reference/duckdb-settings.js";
import { Sql, sql, SqlScalar, SqlString } from "./sql.js";
import z from "zod";
import { getEnumStringKeys } from "./enum.js";
import { assertUnreachable } from "./control.js";

// TDOO: env vars?
const globalOpts = {
  threads: "2",
  memory_limit: "14GB",
} satisfies Partial<Record<DuckDBGlobalSettingKey, unknown>>;

// TODO: work into TS config object instead of SQL (maybe along with enabling interpolation in sql tag?)
const sessionConfQuery = sql`
  SET SESSION TimeZone = 'UTC';
  SET SESSION enable_progress_bar = true;
`;

let cache = new DuckDBInstanceCache();
export const getDuckDbConnection = async (dbPath = ":memory:") => {
  const instance = await cache.getOrCreateInstance(dbPath, globalOpts);

  const connection = await instance.connect();
  await connection.run(sessionConfQuery);

  return connection;
};

type TimedResult<T> = {
  result: T;
  durationMs: number;
  durationFormatted: string;
};

export const runTimed = async <T>(
  fn: () => T | Promise<T>,
): Promise<TimedResult<T>> => {
  const start = performance.now();
  const result = await fn();
  const durationMs = performance.now() - start;

  return {
    result,
    durationMs,
    durationFormatted: formatDurationMs(durationMs),
  };
};

export const zDuckDBTypeName = z.enum(getEnumStringKeys(DuckDBTypeId));
export type DuckDBTypeName = z.infer<typeof zDuckDBTypeName>;

/** Descriptor as returned by `sniff_csv()` flavor queries */
export const zSimpleColumnDescriptor = z.object({
  name: z.string(),
  type: zDuckDBTypeName,
});
export type SimpleColumnDescriptor = z.infer<typeof zSimpleColumnDescriptor>;

/** Descriptor as returned by `DESCRIBE SELECT *` flavor queries */
export const zColumnDescriptor = z.object({
  column_name: z.string(),
  column_type: zDuckDBTypeName,
  null: z.enum(["YES"]), // TODO: as needed
  key: z.null(),
  default: z.null(),
  extra: z.null(),
});
export type ColumnDescriptor = z.infer<typeof zColumnDescriptor>;

export const zFileDescriptor = z.object({
  Delimiter: z.string(),
  Quote: z.string(),
  Escape: z.string(),
  NewLineDelimiter: z.string(),
  Comment: z.string(),
  SkipRows: z.number(),
  HasHeader: z.boolean(),
  Columns: z.array(zSimpleColumnDescriptor),
  DateFormat: z.string().nullable(),
  TimestampFormat: z.string().nullable(),
  UserArguments: z.string().nullable(),
  Prompt: z
    .string()
    .pipe(z.transform((val) => (val.endsWith(";") ? val.slice(0, -1) : val))), // drop trailing `;`
  SniffedNullStrings: z.array(z.string()),
});
export type FileDescriptor = z.infer<typeof zFileDescriptor>;

export const getColumnDescriptors = async (filePath: string) => {
  const conn = await getDuckDbConnection();

  const res = await conn.run(sql`DESCRIBE SELECT * FROM read_csv(?)`, [
    filePath,
  ]);

  return res
    .getRowObjectsJson()
    .then((rows) =>
      rows.map((r) => zColumnDescriptor.parse(r, { reportInput: true })),
    );
};

// TODO: currently only written to handle csv/tab description?
// TODO: strip trailing `;` from prompts?
export const getSniffedFileDescriptor = async (
  filePath: string,
  sampleSize?: number,
): Promise<FileDescriptor> => {
  const conn = await getDuckDbConnection();
  const nullStrings = await getPresumedNullStrings(filePath, sampleSize);

  const basePrompt = sql`FROM sniff_csv(${Sql.string(filePath)})`;

  const params: ParamTuple[] = [];
  if (sampleSize) params.push(["sample_size", sampleSize]); // intentionally omit 0
  if (nullStrings.length) params.push(["nullstr", nullStrings]);

  const prompt = setPromptParams(basePrompt, params);

  const res = await conn.run(sql`SELECT * ${prompt}`);
  const rows = await res.getRowObjectsJson();

  return zFileDescriptor.parse(
    {
      ...rows.at(0),
      SniffedNullStrings: nullStrings,
    },
    {
      reportInput: true,
    },
  );
};

const zColumnValuesResult = z.record(z.string(), z.array(z.unknown()));

export const getValueSetArraysForColumns = async (
  fileDescriptor: FileDescriptor,
  colNames: string[],
) => {
  const conn = await getDuckDbConnection();

  const colSelects = colNames.map(
    (c) => sql`
    list(DISTINCT ${Sql.identifier(c)}) AS ${Sql.identifier(c)}
  `,
  );

  const query = sql`
    SELECT DISTINCT ${colSelects.join(",")} ${fileDescriptor.Prompt};
  `;

  const res = await conn.runAndReadAll(query);
  const parsed = zColumnValuesResult.parse(await res.getRowObjectsJS().at(0), {
    reportInput: true,
  });

  return parsed;
};

export const getPresumedNullStrings = async (
  fileName: string,
  sampleSize?: number,
) => {
  const conn = await getDuckDbConnection();

  let prompt = sql`FROM read_csv(${Sql.string(fileName)}, all_varchar = true)`;
  if (sampleSize)
    prompt = setPromptParams(prompt, [["sample_size", sampleSize]]);

  const query = sql`
    SELECT 
      DISTINCT column_value
    FROM (
      UNPIVOT 
        (SELECT COLUMNS(*) ${prompt})
      ON COLUMNS(*)
      INTO
        NAME column_name
        VALUE column_value
    )
    WHERE upper(trim(column_value)) IN (
      '',
      'NA',
      'N/A',
      'NULL',
      'NAN',
      '.'
    )
  `;

  const res = await conn.runAndReadAll(query);
  const rows = await res.getRowsJS();

  const withPreservedDefault = [...new Set(["", ...rows.flat()])];

  return z.array(z.string()).parse(withPreservedDefault);
};

type RegExpCache = {
  presence: Record<string, RegExp>;
  replace: Record<string, RegExp>;
  remove: Record<string, RegExp>;
};
type RegExpAction = (keyof RegExpCache & {}) | "append";

const reCache: RegExpCache = {
  presence: {},
  replace: {},
  remove: {},
};

const appendRe = /\);?\s*$/;
const promptValuePattern = String.raw`(?:\[[^\]]*\]|'(?:''|[^'])*'|-?\d+(?:\.\d+)?|true|false)`;

const getPromptRe = (paramName: string, action: RegExpAction): RegExp => {
  if (action === "append") return appendRe;

  let re = reCache[action][paramName];

  if (!re) {
    let pattern: string;

    switch (action) {
      case "presence":
        pattern = String.raw`${paramName}\s*=`;
        break;
      case "replace": {
        pattern = String.raw`${paramName}\s*=\s*${promptValuePattern}`;
        break;
      }
      case "remove": {
        pattern = String.raw`,\s*${paramName}\s*=\s*${promptValuePattern}`;
        break;
      }
      default:
        throw assertUnreachable(action);
    }

    re = new RegExp(pattern);
    reCache[action][paramName] = re;
  }

  return re;
};

type ParamValue = SqlScalar | SqlScalar[];
type ParamTuple = [string, ParamValue];

// TODO: after working out regexp approach, wondering it might be simpler to take a codec approach?
export const setPromptParams = <T extends SqlString | string>(
  prompt: T,
  params: ParamTuple[],
): T => {
  let nextPrompt = prompt;

  for (const [param, value] of params) {
    const resolvedValue = Array.isArray(value)
      ? `[${value.map(Sql.literal).join(", ")}]`
      : Sql.literal(value);

    const nextParamStr = sql`${param}=${resolvedValue}`;

    // if present, replace
    if (getPromptRe(param, "presence").test(nextPrompt)) {
      nextPrompt = nextPrompt.replace(
        getPromptRe(param, "replace"),
        nextParamStr,
      ) as T;
      continue;
    }

    // otherwise append
    nextPrompt = nextPrompt.replace(
      getPromptRe(param, "append"),
      `, ${nextParamStr})`,
    ) as T;
  }

  return nextPrompt;
};

export const unsetPromptParam = <T extends SqlString | string>(
  prompt: T,
  paramName: string,
): T => prompt.replace(getPromptRe(paramName, "remove"), "") as T;
