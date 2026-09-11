import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import unzipper from "unzipper";
import { fetchRepoFileListings, getRepoInfo } from "../utils/github.js";
import {
  getDataverseApi,
  GuestbookDescriptor,
  GuestbookSignature,
  makeOrQuery,
} from "../apis/dataverse/dataverse.js";
import { downloadWithStream } from "../utils/fetch.js";
import { paths } from "../utils/index.js";

const orgName = "MEDSL";

const harvardDataverseApiUrl = "https://dataverse.harvard.edu/api";

// TODO: .env
const signature: GuestbookSignature = {
  name: "John Ley",
  email: "ley.johnt@gmail.com",
  institution: "independent",
  position: "independent",
};

const dataverseApi = getDataverseApi(harvardDataverseApiUrl, signature);

const sources = {
  historic: {
    repoName: "constituency-returns",
  },
  2020: {
    dataverseId: "2020_precincts",
    fileNames: {
      senate: "2020-SENATE-precinct-general.csv",
      house: "HOUSE_precinct_general.tab",
      president: "PRESIDENT_precinct_general.csv",
    },
  },
  2022: {
    repoName: "2022-elections-official",
    zipDir: "/individual_states",
  },
  2024: {
    repoName: "2024-elections-official",
    zipDir: "/individual_states",
  },
};

const fetchHistoricArtifacts = async () => {
  const source = sources.historic;
  const repo = await getRepoInfo(orgName, source.repoName);
  const fileListings = await fetchRepoFileListings(repo.url);
  const csvFileListings = fileListings.filter((f) => f.name.endsWith(".csv"));

  const csvDir = paths.data.raw.historic.csvDir;
  await mkdir(csvDir, { recursive: true });

  // fetch & write csvs to disk
  await Promise.all(
    csvFileListings.map((f) =>
      fetch(f.download_url ?? "")
        .then(async (res) => new Uint8Array(await res.arrayBuffer()))
        .then(async (buff) => writeFile(path.resolve(csvDir, f.name), buff)),
    ),
  );
};

const fetch2020Artifacts = async () => {
  const source = sources[2020];
  const outPaths = paths.data.raw[2020];

  // get target file references
  console.log("Fetching target file descriptors...");
  const filesResponse = await dataverseApi.search({
    q: `*`,
    subtree: source.dataverseId,
    type: "file",
    fq: makeOrQuery("name", [
      source.fileNames.senate,
      source.fileNames.president,
      source.fileNames.house,
    ]),
  });

  const fileListings = filesResponse.data?.items ?? [];
  if (fileListings.length !== 3) throw new Error("Missing requested file");

  // get guestbook ids for datasets
  console.log("Fetching guestbook ids for target file datasets...");
  const guestbookIdByDatasetId: Record<string, number> = {};
  for (const file of fileListings) {
    const datasetResponse = await dataverseApi.getRichDatasetDescriptor(
      file.dataset_persistent_id,
    );
    guestbookIdByDatasetId[file.dataset_persistent_id] =
      datasetResponse.data.guestbookId;
  }

  // get any required guestbooks for datasets
  console.log("Fetching guestbooks for target file datasets...");
  const guestbooksById: Record<number, GuestbookDescriptor> = {};
  for (const id of [...new Set(Object.values(guestbookIdByDatasetId))]) {
    const guestbookResponse = await dataverseApi.getGuestbookDescriptor(id);
    guestbooksById[id] = guestbookResponse.data;
  }

  // get signed URLs and download files
  for (const [i, file] of fileListings.entries()) {
    console.log(
      `Fetching file ${i} of ${fileListings.length}: ${file.name}...`,
    );

    const guestbookId = guestbookIdByDatasetId[file.dataset_persistent_id];
    const guestbook = guestbooksById[guestbookId ?? -1];

    const resolvedUrl = guestbook
      ? (await dataverseApi.getSignedDownloadUrl(file.file_id, guestbook)).data
          .signedUrl
      : file.url;

    const outDir = file.name.endsWith("csv")
      ? outPaths.csvDir
      : outPaths.tabDir;
    const outPath = path.join(outDir, file.name);
    await mkdir(outDir, { recursive: true });

    await downloadWithStream(resolvedUrl, outPath);
  }
};

const fetch2022Artifacts = async () => {
  const source = sources[2022];
  const repo = await getRepoInfo(orgName, source.repoName);
  const fileListings = await fetchRepoFileListings(repo.url, source.zipDir);
  const zipFileListings = fileListings.filter((f) => f.name.endsWith(".zip"));

  const outPaths = paths.data.raw[2022];
  await mkdir(outPaths.csvDir, { recursive: true });
  await mkdir(outPaths.zipDir, { recursive: true });

  // fetch & write zips to disk
  await Promise.all(
    zipFileListings.map((f) =>
      fetch(f.download_url ?? "")
        .then(async (res) => new Uint8Array(await res.arrayBuffer()))
        .then(async (buff) =>
          writeFile(path.resolve(outPaths.zipDir, f.name), buff),
        ),
    ),
  );

  // unzip csvs
  for (const f of zipFileListings) {
    const zipPath = path.resolve(outPaths.zipDir, f.name);

    const zip = await unzipper.Open.file(zipPath);

    for (const file of zip.files) {
      const outPath = path.resolve(outPaths.csvDir, path.basename(file.path));
      await pipeline(file.stream(), createWriteStream(outPath));
    }
  }
};

const fetch2024Artifacts = async () => {
  const source = sources[2024];
  const repo = await getRepoInfo(orgName, source.repoName);
  const fileListings = await fetchRepoFileListings(repo.url, source.zipDir);
  const zipFileListings = fileListings.filter((f) => f.name.endsWith(".zip"));

  const outPaths = paths.data.raw[2024];
  await mkdir(outPaths.csvDir, { recursive: true });
  await mkdir(outPaths.zipDir, { recursive: true });

  // fetch & write zips to disk
  await Promise.all(
    zipFileListings.map((f) =>
      fetch(f.download_url ?? "")
        .then(async (res) => new Uint8Array(await res.arrayBuffer()))
        .then(async (buff) =>
          writeFile(path.resolve(outPaths.zipDir, f.name), buff),
        ),
    ),
  );

  // unzip csvs
  for (const f of zipFileListings) {
    const zipPath = path.resolve(outPaths.zipDir, f.name);

    const zip = await unzipper.Open.file(zipPath);

    for (const file of zip.files) {
      const outPath = path.resolve(outPaths.csvDir, path.basename(file.path));
      await pipeline(file.stream(), createWriteStream(outPath));
    }
  }
};

const main = async () => {
  // await fetchHistoricArtifacts();
  // await fetch2020Artifacts();
  await fetch2022Artifacts();
  // await fetch2024Artifacts();

  // console.log(manifest);
};

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    console.log(e);
    process.exit(1);
  });
