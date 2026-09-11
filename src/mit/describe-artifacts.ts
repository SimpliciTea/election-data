import {
  CorpusSelector,
  getCorpusColumnValueSets,
  getCorpusDescriptor,
  logColumnSummary,
} from "../utils/corpus.js";
import { logDeep } from "../utils/logging.js";

const selector: CorpusSelector = {
  name: "MEDSL",
  stage: "raw",
  formats: ["csv", "tab"],
};

// TODO: Consider TS over .json for corpus-descriptor for derived column name mapped types?
const descriptor = await getCorpusDescriptor(selector, {
  forceRefresh: true,
  sampleSize: -1,
});
logColumnSummary(descriptor);
// logDeep({ conflicts: descriptor.columnConflicts });

const values = await getCorpusColumnValueSets(selector, [
  "party",
  "party_detailed",
  "party_simplified",
]);

logDeep(values);
