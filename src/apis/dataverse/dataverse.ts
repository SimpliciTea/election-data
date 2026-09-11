import z from "zod";
import {
  zRepeatable,
  typedFetch,
  SearchParamsObj,
  toURLSearchParams,
} from "../../utils/index.js";

/**
 * Generic wrapper for Dataverse APIs.
 *
 * Presently a sparse representation; some fleshed out, some just what's needed;
 * Expect errors if response shapes not encountered yet are rejected by Zod, and update schema!
 *
 * DOCS:
 * - Home: https://guides.dataverse.org/en/6.10.1/index.html
 * - Search API: https://guides.dataverse.org/en/6.10.1/api/search.html
 * - Native API: https://guides.dataverse.org/en/6.10.1/api/native-api.html
 * - Access API: https://guides.dataverse.org/en/6.10.1/api/dataaccess.html
 *
 * TODO:
 * - enumerate terms supported by `q`; ref https://github.com/IQSS/dataverse/issues/2558
 * - enumerate filter operations supported by `fq`
 * - enumerate metadata_fields pattern and options
 * - geo_point codec
 * - geo_point codependent on geo_radius; one requires both
 */

export const makeOrQuery = (key: string, values: string[]) =>
  `${key}:("${values.join('" OR "')}")`;

// TODO: error shape once encountered
const zDataverseResponse = <T extends z.ZodType>(dataSchema: T) =>
  z.looseObject({
    status: z.string(),
    data: dataSchema,
  });

type DataverseResponse<T> = {
  status: string;
  data: T;
};

const zFacet = z.object({
  friendly: z.string(),
  labels: z.array(z.record(z.string(), z.number())),
});

const zSearchEntityType = z.enum(["dataverse", "dataset", "file"]);
type SearchEntityType = z.infer<typeof zSearchEntityType>;

// TODO: as-encountered, same as SearchEntityType?
const zDatasetType = z.enum(["dataset"]);

const zSearchEntityTypeInput = zRepeatable(zSearchEntityType);
type SearchEntityTypeInput = z.input<typeof zSearchEntityTypeInput>;

// TODO: as-encountered
const zPublicationStatus = z.enum(["Published"]);

// TODO: as-encountered
const zVersionState = z.enum(["RELEASED"]);

// TODO: as-encountered
const zContact = z.object({
  name: z.string(),
  affiliation: z.string(),
});

// TODO: as-encountered
const zPublication = z.object({
  citation: z.string(),
});

// TODO: as-encountered
const zProtocol = z.enum(["doi"]);

// TODO: as-encountered
const zContentTypeFriendly = z.enum([
  "Tab-Delimited",
  "Comma Separated Values",
  "Markdown Text",
]);

// TODO: as-encountered
const zContentType = z.enum([
  "text/tab-separated-values",
  "text/comma-separated-values",
  "text/csv",
  "text/markdown",
]);

const zSearchOpts = z.object({
  // TODO: enumerate q target fields (like `title:data`) + helper
  q: z.string(),

  /** allows multiple */
  type: zSearchEntityTypeInput.exactOptional(),

  /**
   * The identifier of the Dataverse collection to which the search should be narrowed.
   * - allows multiple
   */
  subtree: zRepeatable(z.string()).exactOptional(),

  /** @default score - i.e. relevance */
  sort: z.enum(["name", "date", "score"]).exactOptional(),
  order: z.enum(["asc", "desc"]).exactOptional(),

  /** @default 10 */
  per_page: z.number().min(1).max(1000).exactOptional(),

  /** cursor; item index, not page */
  start: z.number().exactOptional(),

  /**
   * filter query on search term
   * - allows multiple
   */
  fq: zRepeatable(z.string()).exactOptional(),

  show_relevance: z.boolean().exactOptional(),
  show_facets: z.boolean().exactOptional(),
  show_entity_ids: z.boolean().exactOptional(),
  show_api_urls: z.boolean().exactOptional(),
  show_type_counts: z.boolean().exactOptional(),
  show_collections: z.boolean().exactOptional(),
  query_entities: z.boolean().exactOptional(),

  /** allows multiple */
  metadata_fields: zRepeatable(z.string()).exactOptional(),

  geo_point: z.string().exactOptional(),
  geo_radius: z.string().exactOptional(),
}) satisfies z.ZodType<SearchParamsObj>;
type SearchOptsInput = z.input<typeof zSearchOpts>;
type GenericSearchOptsInput<T extends SearchEntityTypeInput> = Omit<
  SearchOptsInput,
  "type"
> & { type: T };

const zDataverseDescriptor = z.looseObject({
  name: z.string(),
  type: z.literal("dataverse" satisfies SearchEntityType),
  url: z.url(),
  identifier: z.string(),
  published_at: z.iso.datetime(), // presumably dependent on published status?
  publicationStatuses: z.array(zPublicationStatus), // TODO: as-encountered
  affiliation: z.string().exactOptional(), // presumablue optional?
  parentDataverseName: z.string(), // presumably optional?
  parentDataverseIdentifier: z.string(), // presumably optional?
  datasetCount: z.number().exactOptional(),
});

const zDatasetDescriptor = z.looseObject({
  name: z.string(),
  type: z.literal("dataset" satisfies SearchEntityType),
  url: z.url(),
  global_id: z.string(),
  description: z.string(),
  published_at: z.iso.datetime(),
  publisher: z.string(),
  citationHtml: z.string(),
  identifier_of_dataverse: z.string(),
  name_of_dataverse: z.string(),
  citation: z.string(),
  publicationStatuses: z.array(zPublicationStatus),
  storageIdentifier: z.string(),
  keywords: z.array(z.string()),
  subjects: z.array(z.string()),
  fileCount: z.number(),
  versionId: z.number(),
  versionState: zVersionState,
  majorVersion: z.number(),
  minorVersion: z.number(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
  contacts: z.array(zContact),
  publications: z.array(zPublication).exactOptional(),
  producers: z.array(z.string()),
  authors: z.array(z.string()),
});

const zRichDatasetDescriptor = z.looseObject({
  id: z.number(),
  identifier: z.string(),
  persistentUrl: z.url(),
  protocol: zProtocol,
  authority: z.string(),
  separator: z.string(),
  publisher: z.string(),
  publicationDate: z.iso.date(),
  storageIdentifier: z.string(),
  guestbookId: z.number(),
  effectiveDatasetFileCountLimit: z.number(),
  datasetFileUploadsAvailable: z.number(),
  datasetType: zDatasetType,
  locks: z.array(z.unknown()),
  latestVersion: z.object({
    id: z.number(),
    datasetId: z.number(),
    datasetPersistentId: z.string(),
    datasetType: zDatasetType,
    storageIdentifier: z.string(),
    versionNumber: z.number(),
    internalVersionNumber: z.number(),
    versionMinorNumber: z.number(),
    versionState: zVersionState,
    latestVersionPublishingState: zVersionState,
    lastUpdateTime: z.iso.datetime(),
    releaseTime: z.iso.datetime(),
    createTime: z.iso.datetime(),
    publicationDate: z.iso.date(),
    citationDate: z.iso.date(),
    guestbookId: z.number(),
    effectiveDatasetFileCountLimit: z.number(),
    datasetFileUploadsAvailable: z.number(),
    license: z.object({
      name: z.string(),
      uri: z.url(),
      iconUri: z.url(),
      rightsIdentifier: z.string(),
      rightsIdentifierScheme: z.string(),
      schemeUri: z.url(),
      languageCode: z.string(),
    }),
    fileAccessRequest: z.boolean(),
    metadataBlocks: z.looseObject({}), // TODO: as needed
    files: z.array(
      z.object({
        label: z.string(),
        restricted: z.boolean(),
        version: z.number(),
        datasetVersionId: z.number(),
        dataFile: z.object({
          id: z.number(),
          persistentId: z.string(),
          filename: z.string(),
          contentType: zContentType,
          friendlyType: zContentTypeFriendly,
          filesize: z.number(),
          storageIdentifier: z.string(),
          rootDataFileId: z.number(),
          md5: z.string(),
          checksum: z.object({
            type: z.string(),
            value: z.string(),
          }),
          tabularData: z.boolean(),
          creationDate: z.iso.date(),
          publicationDate: z.iso.date(),
          lastUpdateTime: z.iso.datetime(),
          fileAccessRequest: z.boolean(),
        }),
      }),
    ),
  }),
});
const zRichDatasetDescriptorResponse = zDataverseResponse(
  zRichDatasetDescriptor,
);

const zFileDescriptor = z.looseObject({
  name: z.string(),
  type: z.literal("file" satisfies SearchEntityType),
  url: z.url(),
  file_id: z.string(),
  published_at: z.iso.datetime(),
  file_type: zContentTypeFriendly,
  file_content_type: z.union([zContentType, z.array(zContentType)]),
  size_in_bytes: z.number(),
  md5: z.string(),
  checksum: z.object({
    type: z.enum(["MD5"]), // TODO: as-encountered
    value: z.string(),
  }),
  unf: z.string().exactOptional(),
  dataset_name: z.string(),
  dataset_id: z.string(),
  dataset_persistent_id: z.string(),
  dataset_citation: z.string(),
  restricted: z.boolean(),
  variables: z.number().exactOptional(),
  observations: z.number().exactOptional(),
  canDownloadFile: z.boolean(),
  publicationStatuses: z.array(zPublicationStatus),
  releaseOrCreateDate: z.iso.datetime(),
});

const zSearchItemDescriptor = z.discriminatedUnion("type", [
  zDataverseDescriptor,
  zDatasetDescriptor,
  zFileDescriptor,
]);
type SearchItemDescriptor = z.infer<typeof zSearchItemDescriptor>;

const zSearchResponseData = z.object({
  q: z.string(),
  total_count: z.number(),
  start: z.number(),
  spelling_alternatives: z.object(),
  count_in_response: z.number().exactOptional(),
  total_count_per_object_type: z
    .object({
      Datasets: z.number(),
      Files: z.number(),
      Dataverses: z.number(),
    })
    .exactOptional(),
  facets: z.array(z.record(z.string(), zFacet)).exactOptional(),
  items: z.array(zSearchItemDescriptor),
});
type SearchResponseData = z.infer<typeof zSearchResponseData>;

type SearchResponseDataFor<T extends SearchEntityTypeInput> = T extends string
  ? Omit<SearchResponseData, "items"> & {
      items: Extract<SearchItemDescriptor, { type: T }>[];
    }
  : SearchResponseData;

/** TODO: incomplete, only documented naive as-now-needed happy path */
const zSearchResponse = zDataverseResponse(zSearchResponseData);
type SearchResponse<T extends SearchEntityTypeInput> = DataverseResponse<
  SearchResponseDataFor<T>
>;

const zDataverseContentsResponseData = z.object({
  id: z.number(),
  identifier: z.string(),
  persistentUrl: z.url(),
  protocol: zProtocol,
  authority: z.string(),
  separator: z.string(),
  publisher: z.string(),
  publicationDate: z.iso.date(),
  storageIdentifier: z.string(),
  guestbookId: z.number(),
  effectiveDatasetFileCountLimit: z.number(),
  datasetFileUploadsAvailable: z.number(),
  datasetType: zSearchEntityType,
  locks: z.array(z.unknown()),
  type: zSearchEntityType,
});
const zDataverseContentsResponse = zDataverseResponse(
  zDataverseContentsResponseData,
);

const zGuestbookDescriptor = z.object({
  id: z.number(),
  name: z.string(),
  enabled: z.boolean(),
  emailRequired: z.boolean(),
  nameRequired: z.boolean(),
  institutionRequired: z.boolean(),
  positionRequired: z.boolean(),
  customQuestions: z.array(z.unknown()),
  createTime: z.string(),
  dataverseId: z.number(),
});
const zGuestbookResponse = zDataverseResponse(zGuestbookDescriptor);

const zSignedUrlResponse = zDataverseResponse(z.object({ signedUrl: z.url() }));

export type GuestbookDescriptor = z.infer<typeof zGuestbookDescriptor>;

export type GuestbookSignature = {
  email: string;
  name: string;
  institution: string;
  position: string;
};

// naive implementation from first observed guestbook descriptor
const makeGuestbookResponse = (
  descriptor: GuestbookDescriptor,
  signature: GuestbookSignature,
) => {
  let res: Record<string, string> = {};

  if (descriptor.emailRequired) res.email = signature.email;
  if (descriptor.nameRequired) res.name = signature.name;
  if (descriptor.institutionRequired) res.institution = signature.institution;
  if (descriptor.positionRequired) res.positionRequired = signature.position;

  return res;
};

// TODO: perhaps make API client more stateful, caching descriptors as needed?
export const getDataverseApi = (
  baseUrl: string,
  guestbookSignature: GuestbookSignature,
) => ({
  /**
   * the flexible general search endpoint for a dataverse
   * docs: https://guides.dataverse.org/en/6.10.1/api/search.html
   */
  search: async <T extends SearchEntityTypeInput>(
    opts: GenericSearchOptsInput<T>,
  ): Promise<SearchResponse<T>> => {
    const params = toURLSearchParams(opts);
    const url = `${baseUrl}/search?${params.toString()}`;
    return typedFetch(url, zSearchResponse) as Promise<SearchResponse<T>>;
  },

  /**
   * list direct, non-recursive collection & dataset children
   * docs: https://guides.dataverse.org/en/6.10.1/api/native-api.html#show-contents-of-a-dataverse-collection
   */
  getDataverseContents: async (id: string) => {
    const url = `${baseUrl}/dataverses/${id}/contents`;
    return typedFetch(url, zDataverseContentsResponse);
  },

  /**
   * get the full JSON description of dataset (more verbose than search response descriptor)
   * docs: https://guides.dataverse.org/en/6.10.1/api/search.html
   */
  getRichDatasetDescriptor: async (persistentId: string) => {
    const params = new URLSearchParams({ persistentId });
    const url = `${baseUrl}/datasets/:persistentId/?${params.toString()}`;
    return typedFetch(url, zRichDatasetDescriptorResponse);
  },

  getGuestbookDescriptor: async (guestbookId: number) => {
    const url = `${baseUrl}/guestbooks/${guestbookId}`;
    return typedFetch(url, zGuestbookResponse);
  },

  getSignedDownloadUrl: async (
    fileId: string,
    guestbookDescriptor: GuestbookDescriptor,
  ) => {
    const url = `${baseUrl}/access/datafile/${fileId}`;
    const guestbookResponse = makeGuestbookResponse(
      guestbookDescriptor,
      guestbookSignature,
    );

    return typedFetch(url, zSignedUrlResponse, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(guestbookResponse),
    });
  },
});
