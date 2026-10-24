export const datasetNames = ["MEDSL"] as const;
export type DatasetName = (typeof datasetNames)[number];

export type DataStage = "raw" | "normalized" | "canonical";
export type FileFormat = "parquet" | "csv" | "tab" | "zip";

type DatasetConfig = {
  formats: Record<DataStage, FileFormat[]>;
};

export const datasetConfigs = {
  MEDSL: {
    formats: {
      raw: ["csv", "tab"],
      normalized: ["csv", "tab"],
      canonical: ["parquet"],
    },
  },
} as const satisfies Record<DatasetName, DatasetConfig>;

export type DatasetSelector = {
  name: DatasetName;
  stage: DataStage;
  formats: FileFormat[];
};

export const getDatasetSelector = (
  name: DatasetName,
  stage: DataStage,
): DatasetSelector => ({
  name,
  stage,
  formats: datasetConfigs[name].formats[stage],
});
