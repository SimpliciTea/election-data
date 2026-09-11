import { CorpusSelector, getCorpusDescriptor } from "../utils/corpus.js";
import { logDeep } from "../utils/logging.js";

/**
 * Workshopping extracting a projection for use without having full normalized the archive
 *
 * Desired .parquet shape:
 *
 * candidate: VARCHAR   <- candidate VARCHAR
 * state: VARCHAR       <- state     VARCHAR
 * office VARCHAR       <- office    VARCHAR
 * party  VARCHAR       <- party     VARCHAR
 *                         party_detailed VARCHAR
 *                         party_simplified VARCHAR
 * votes BIGINT         <- totalvotes BIGINT 3
 *                      <- votes      BIGINT 98
 *                      <- votes      VARCHAR 4
 *                      <- votes      DOUBLE 3
 * year BIGINT          <- year       BIGINT
 */

const selector: CorpusSelector = {
  name: "MEDSL",
  stage: "raw",
  formats: ["csv", "tab"],
};

const corpusDescriptor = await getCorpusDescriptor(selector);

const filePath =
  "/home/john/code/election-data/data/source/MEDSL/2022/csv/RI-cleaned.csv";
const fileDescriptor = corpusDescriptor.fileDescriptorsByPath[filePath];
if (!fileDescriptor) throw new Error("Missing file descriptor");
