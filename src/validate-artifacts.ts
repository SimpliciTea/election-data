import { CorpusSelector } from "./utils/corpus.js";
import {
  logDeep,
  getDuckDbConnection,
  getFilePathsOf,
  sql,
  logSep,
  zColumnDescriptor,
} from "./utils/index.js";

const getColumnDescriptions = async (filePath: string) => {
  const res = await conn.run(sql`DESCRIBE SELECT * FROM read_csv(?)`, [
    filePath,
  ]);

  return res
    .getRowObjectsJson()
    .then((rows) =>
      rows.map((r) => zColumnDescriptor.parse(r, { reportInput: true })),
    );
};

const conn = await getDuckDbConnection();

type FailResult = {
  filePath: string;
  error: unknown;
};

const selector: CorpusSelector = {
  name: "MEDSL",
  stage: "raw",
  sourceFormats: ["csv", "tab"],
};

const filePaths = await getFilePathsOf(selector);
const fileCount = filePaths.length;
const failures: FailResult[] = [];

// run a simple check - can duckdb read + describe it? log errors
console.log("Scanning source artifacts...");
for (const [i, filePath] of filePaths.entries()) {
  process.stdout.write(`\rScanning artifact ${i + 1} of ${fileCount}...`);

  try {
    // TODO: doesn't handle down-file unexpected columns on infered schema
    await getColumnDescriptions(filePath);
  } catch (error) {
    failures.push({ filePath, error });
  }
}

if (!failures.length) {
  console.log("All files readable!");
  process.exit(0);
}

console.log("Some files malformed :(");
for (const failure of failures) {
  logSep();
  logDeep(failure);
}

logSep();
console.log("SUMMARY");
logSep();
console.log(`Pass count: ${fileCount - failures.length}`);
console.log(`Fail count: ${failures.length}`);
console.log("Failed paths:");
for (const failure of failures) console.log(`  - ${failure.filePath}`);
