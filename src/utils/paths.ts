import path from "node:path";
import { fileExists } from "./file.js";
import { readdir } from "node:fs/promises";
import { DatasetSelector, DatasetName, DataStage } from "../dataset-configs.js";

export const medslDataDir = path.resolve(
  import.meta.dirname,
  "../../data/source/MEDSL",
);

// TODO: corpus-scoped paths
export const paths = {
  data: {
    raw: {
      historic: {
        csvDir: path.resolve(medslDataDir, "historic/csv"),
      },
      2020: {
        tabDir: path.resolve(medslDataDir, "2020/tab"),
        csvDir: path.resolve(medslDataDir, "2020/csv"),
      },
      2022: {
        zipDir: path.resolve(medslDataDir, "2022/zip"),
        csvDir: path.resolve(medslDataDir, "2022/csv"),
      },
      2024: {
        zipDir: path.resolve(medslDataDir, "2024/zip"),
        csvDir: path.resolve(medslDataDir, "2024/csv"),
      },
    },
  },
  processed: {},
} as const;

export const getDataDirsFor = (
  corpus: DatasetName, // TODO: corpus-scoped paths
  stage: DataStage,
  type: "csv" | "tab" | "zip",
) => {
  const sourceDirConf = Object.entries(paths.data[stage]);

  return sourceDirConf.flatMap(([_, dirConf]) =>
    Object.entries(dirConf)
      .filter(([key]) => key.startsWith(type))
      .map(([_, value]) => value),
  );
};

export const getFilePathsOf = async (selector: DatasetSelector) => {
  const filePaths: string[] = [];

  for (const format of selector.sourceFormats) {
    const dirs = getDataDirsFor(selector.name, selector.stage, format);

    for (const dir of dirs) {
      if (!(await fileExists(dir))) continue;

      const fileNames = await readdir(dir);
      filePaths.push(...fileNames.map((fn) => path.join(dir, fn)));
    }
  }

  return filePaths;
};

// TODO: consider reading corpus descriptor in and passing as callback param?
// TODO: add abort signal?
// TODO: perhaps generator fn to make compatible with for await of?
export const forEachFilePathOf = async (
  selector: DatasetSelector,
  cb: (filePath: string, i: number) => Promise<void>,
  { logProgress = true } = {},
) => {
  const filePaths = await getFilePathsOf(selector);
  const filePathCount = filePaths.length;

  console.log(`Iterating ${selector.stage} ${selector.sourceFormats} files...`);
  for (const [i, filePath] of filePaths.entries()) {
    if (logProgress)
      process.stdout.write(`\rProcessing file ${i + 1} of ${filePathCount}...`);
    await cb(filePath, i);
  }
  console.log(" Fin!\n");
};
