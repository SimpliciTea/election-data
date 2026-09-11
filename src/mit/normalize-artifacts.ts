import path from "node:path";
import {
  sql,
  DuckDBTypeName,
  forEachFilePathOf,
  fileExists,
  medslDataDir,
  getDuckDbConnection,
} from "../utils/index.js";
import { readFile } from "node:fs/promises";

const ambiguousColumns: Record<string, DuckDBTypeName> = {
  column00: "BIGINT",
};

const colsToOmit = [
  "column00", // row number; present in just 1 file
];

const conflictingColumns: Record<string, DuckDBTypeName> = {
  county_fips: "VARCHAR",
  county_fips: "BIGINT",
  district: "VARCHAR",
  district: "BIGINT",
  jurisdiction_fips: "VARCHAR",
  jurisdiction_fips: "BIGINT",
  jurisdiction_fips: "DOUBLE",
  magnitude: "BIGINT",
  magnitude: "DOUBLE",
  magnitude: "VARCHAR",
  precinct: "VARCHAR",
  precinct: "BIGINT",
  state_fips: "VARCHAR",
  state_fips: "BIGINT",
  version: "BIGINT",
  version: "VARCHAR",
  votes: "BIGINT",
  votes: "VARCHAR",
  votes: "DOUBLE",
};

const baseQuery = sql`
  DESCRIBE SELECT
  {{fromPrompt}}
`;

// TODO: wrap corpus descriptor into forEachFilePathOf?
const descriptorPath = path.join(medslDataDir, "corpus-descriptor.json");
if (!fileExists(descriptorPath))
  throw new Error("Build corpus descriptor first with `describe-artifacts.ts`");

const corpusDescriptor = await readFile(descriptorPath, "utf-8").then((raw) =>
  // TOOD: this import runs the top-level module code in source script - fiiiiix
  zCorpusDescriptor.parse(JSON.parse(raw)),
);

const conn = await getDuckDbConnection();

await forEachFilePathOf("MEDSL", "raw", ["csv", "tab"], async (filePath, i) => {
  if (i > 3) return;

  const fileDescriptor = corpusDescriptor.fileDescriptorsByPath[filePath];
  if (!fileDescriptor)
    throw new Error(`Missing file descriptor for: \`${filePath}\``);

  const fileQuery = baseQuery.replace("{{fromPrompt}}", fileDescriptor.Prompt);

  const res = await conn.run(fileQuery);
  console.log(await res.getRowsJS());
});
