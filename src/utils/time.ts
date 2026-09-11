const pad = (value: number, padN: number) =>
  value.toString().padStart(padN, "0");
const pad2 = (value: number) => pad(value, 2);

const parseDurationMs = (durationMs: number) => {
  const ms = Math.floor(durationMs % 1000);
  const seconds = Math.floor(durationMs / 1000) % 60;
  const minutes = Math.floor((durationMs / (1000 * 60)) % 60);
  const hours = Math.floor(durationMs / (1000 * 60 * 60));

  const parts = [hours, minutes, seconds, ms];

  return { hours, minutes, seconds, ms, parts };
};

export const formatDurationMs = (durationMs: number) => {
  const { parts, ms } = parseDurationMs(durationMs);

  const clockParts = parts.slice(0, -1).map(pad2);

  return `${clockParts.join(":")}.${pad2(ms)}`;
};

export const sleep = async (durationMs: number) =>
  new Promise((res) => setTimeout(res, durationMs));
