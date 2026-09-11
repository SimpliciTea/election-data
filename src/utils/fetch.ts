import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import z from "zod";

export const typedFetch = async <T extends z.ZodType>(
  url: string,
  responseSchema: T,
  init?: RequestInit,
) =>
  fetch(url, init)
    .then(async (res) => responseSchema.parse(await res.json()))
    .then((res) => res);

export const downloadWithStream = async (url: string, outPath: string) => {
  const res = await fetch(url);

  if (!res.ok) {
    const body = await res.text().catch(() => "");

    throw new Error(
      `Download failed: ${res.status} ${res.statusText} \n${body}`,
    );
  }

  if (!res.body) {
    throw new Error("Response has no body");
  }

  await pipeline(
    res.body,
    makeProgressReporter(res),
    createWriteStream(outPath),
  );
};

const getContentSize = (res: Response) => {
  const header = res.headers.get("content-length");
  if (!header) return undefined;

  const cLength = parseInt(header);

  return {
    bytes: cLength,
    mb: (cLength / 1024 / 1024).toFixed(1),
  };
};

const makeProgressReporter = (res: Response, cadenceMs = 250) => {
  let xferred = 0;
  let xferredMb = "0";
  const size = getContentSize(res);

  let lastReport = 0;

  return async function* (source: AsyncIterable<Uint8Array>) {
    for await (const chunk of source) {
      xferred += chunk.length;
      xferredMb = (xferred / 1024 / 1024).toFixed(1);

      const now = Date.now();

      if (now - lastReport > cadenceMs) {
        lastReport = now;

        let message = `${xferredMb}MB`;

        if (size) {
          const pct = ((xferred / size.bytes) * 100).toFixed(1);
          message = `${pct}% - ${message} / ${size.mb}`;
        }

        process.stdout.write(`\r${message}`);
      }

      yield chunk;
    }

    process.stdout.write("\nFin!\n");
  };
};
