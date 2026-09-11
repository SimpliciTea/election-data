// Group by a top-level key in an array of same-shaped objects
export const groupBy = <
  T extends Record<string, unknown>,
  // TODO: type extraction not functioning - reason & fix
  TKey extends keyof { [K in keyof T]: T[K] extends string ? T[K] : never },
>(
  objArray: T[],
  objKey: TKey,
) => {
  const out: Record<string, T[]> = {};

  for (const obj of objArray) {
    const groupKey = obj[objKey];

    // TODO: remove when type extraction fixed
    if (typeof groupKey !== "string")
      throw new Error("Cannot key by non-string property");

    out[groupKey] = [...(out[groupKey] ?? []), obj];
  }

  return out;
};
