import { mkdir, readFile, writeFile } from "node:fs/promises";
import z from "zod";
import { fileExists } from "./file.js";
import path from "node:path";

const manifestDir = path.resolve(
  import.meta.dirname,
  "../../data/cache/repo-manifests",
);

const zRepoInfo = z.looseObject({
  id: z.number(),
  name: z.string(),
  full_name: z.string(),
  url: z.string(),
});
type RepoInfo = z.infer<typeof zRepoInfo>;

const zRepoManifest = z.array(zRepoInfo);
type RepoManifest = z.infer<typeof zRepoManifest>;

const getManifestPath = (orgName: string) =>
  path.resolve(manifestDir, `repo-manifest.${orgName}.json`);

const refreshRepoManifest = async (orgName: string) => {
  let manifest: RepoManifest = [];
  const reposEndpoint = `https://api.github.com/orgs/${orgName}/repos`;

  for (let page = 1; ; page++) {
    const pageSize = 100;
    const params = new URLSearchParams({
      page: page.toString(),
      per_page: pageSize.toString(),
      sort: "full_name",
    });

    const url = `${reposEndpoint}?${params.toString()}`;
    const res = await fetch(url);
    const parsed = zRepoManifest.parse(await res.json());

    manifest.push(...zRepoManifest.parse(parsed));

    if (parsed.length < pageSize) break;
  }

  const manifestPath = getManifestPath(orgName);
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2));

  return manifest;
};

const manifestCache: Record<string, RepoManifest> = {};
export const getRepoManifest = async (orgName: string) => {
  if (manifestCache[orgName]) return manifestCache[orgName];

  const filePath = getManifestPath(orgName);
  await mkdir(path.dirname(filePath), { recursive: true });

  manifestCache[orgName] = (await fileExists(filePath))
    ? zRepoManifest.parse(JSON.parse(await readFile(filePath, "utf-8")))
    : await refreshRepoManifest(orgName);

  return manifestCache[orgName];
};

export const getRepoInfo = async (
  orgName: string,
  repoName: string,
): Promise<RepoInfo> => {
  const repoManifest = await getRepoManifest(orgName);
  const repo = repoManifest.find((r) => r.name === repoName);
  if (!repo) throw new Error(`Repo not found: \`${repoName}\``);

  return repo;
};

const zFileDescriptor = z.looseObject({
  name: z.string(),
  url: z.string(),
  download_url: z.string().nullable(),
  type: z.enum(["file", "dir"]),
});

const zDirListing = z.array(zFileDescriptor);
type DirListing = z.infer<typeof zDirListing>;

export const fetchRepoFileListings = async (
  repoUrl: string,
  path = "/",
): Promise<DirListing> => {
  const url = `${repoUrl}/contents${path}`;
  const res = await fetch(url);
  const raw = await res.json();

  return zDirListing.parse(raw);
};
