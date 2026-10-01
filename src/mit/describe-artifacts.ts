import {
  CorpusSelector,
  describeColumnConflicts,
  getCorpusDescriptor,
  logColumnConflictSamples,
  logColumnSummary,
} from "../utils/corpus.js";
import { logDeep } from "../utils/logging.js";

const selector: CorpusSelector = {
  name: "MEDSL",
  stage: "raw",
  formats: ["csv", "tab"],
};

// TODO: Consider TS over .json for corpus-descriptor for derived column name mapped types?
// TODO: Consider try/catch automatic retry with sampleSize=-1 if sniff fails without ss set?
const descriptor = await getCorpusDescriptor(selector, {
  // forceRefresh: true,
  // sampleSize: -1,
});
// logDeep({ conflicts: descriptor.columnConflicts });

const colTypeOverrides = {};

const samplesByFilePath = await describeColumnConflicts(selector);
logColumnConflictSamples(samplesByFilePath);
logColumnSummary(descriptor, true);
logColumnSummary(descriptor);

// const values = await getCorpusColumnValueSets(selector, [
//   "party",
//   "party_detailed",
//   "party_simplified",
// ]);

// logDeep(values);
