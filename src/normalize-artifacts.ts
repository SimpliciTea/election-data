import path from "node:path";
import {
  sql,
  DuckDBTypeName,
  forEachFilePathOf,
  fileExists,
  medslDataDir,
  getDuckDbConnection,
  SqlString,
  Sql,
} from "./utils/index.js";
import { readFile } from "node:fs/promises";
import { CorpusSelector, zCorpusDescriptor } from "./utils/corpus.js";
import { typedEntries } from "./utils/object.js";

const selector: CorpusSelector = {
  name: "MEDSL",
  stage: "raw",
  sourceFormats: ["csv", "tab"],
};

const ambiguousColumns: Record<string, DuckDBTypeName> = {
  column00: "BIGINT",
};

const colsToOmit = [
  "column00", // row number; present in just 1 file
];

// TODO: automate with corpus-descriptor as typescript file?
const conflictingColumns = [
  "county_fips",
  "district",
  "jurisdiction_fips",
  "magnitude",
  "precinct",
  "state_fips",
  "state_ic",
  "version",
  "votes",
  "votes",
  "votes",
] as const;

type FieldTriage =
  | DuckDBTypeName
  | {
      castTo: DuckDBTypeName;
      replace?: { when: string; with: string | null };
    };

type TriageConfigFor<T extends readonly string[]> = Record<
  T[number],
  FieldTriage
>;

const triageConfig = {
  county_fips: "VARCHAR",
  district: "VARCHAR",
  jurisdiction_fips: "VARCHAR",
  magnitude: "DOUBLE",
  precinct: "VARCHAR",
  state_fips: "VARCHAR",
  state_ic: "VARCHAR",
  version: "VARCHAR",
  votes: {
    castTo: "DOUBLE",
    replace: {
      when: "*",
      with: null,
    },
  },
} as const satisfies TriageConfigFor<typeof conflictingColumns>;

const triageTemplateTag = Sql.raw("{{triageSelects}}");
const fromTemplateTag = Sql.raw("{{fromPrompt}}");

const baseQuery = sql`
  SELECT
  ${triageTemplateTag}
  ${fromTemplateTag}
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

const applyTriageOverrides = <T extends string[]>(
  query: string,
  triageConfig: TriageConfigFor<T>,
) => {
  const selects: SqlString[] = [];

  for (const [colName, triage] of typedEntries(triageConfig)) {
    const col_name = Sql.identifier(colName);
    const cast_type =
      typeof triage === "string" ? Sql.raw(triage) : Sql.raw(triage.castTo);

    if (typeof triage === "string") {
      selects.push(sql`TRY_CAST(${col_name} AS ${cast_type}) AS ${col_name}`);
    } else {
      if (triage.replace) {
        const case_val = Sql.literal(triage.replace.when);
        const replace_val = Sql.literal(triage.replace.with);

        selects.push(
          sql`
            TRY_CAST(
              CASE 
                WHEN ${col_name} = ${case_val} 
                  THEN ${replace_val}
                ELSE ${col_name}
              END AS ${cast_type}
            ) AS ${col_name}
          `,
        );
      }
    }
  }

  return query.replace(
    triageTemplateTag,
    Sql.join(selects, ",\n", Sql.literal),
  );
};

await forEachFilePathOf(selector, async (filePath, i) => {
  if (i > 3) return;

  const fileDescriptor = corpusDescriptor.fileDescriptorsByPath[filePath];
  if (!fileDescriptor)
    throw new Error(`Missing file descriptor for: \`${filePath}\``);

  const withFromPrompt = baseQuery.replace(
    fromTemplateTag,
    fileDescriptor.Prompt,
  );

  const withTriageOverrides = applyTriageOverrides(
    withFromPrompt,
    triageConfig,
  );

  console.log(withTriageOverrides);

  const res = await conn.run(withTriageOverrides);
  console.log(await res.getRowsJS());
});
