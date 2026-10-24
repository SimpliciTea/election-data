export const typedKeys = <T extends Record<string, unknown>>(obj: T) =>
  Object.keys(obj) as Array<keyof T>;

export const typedValues = <T extends Record<string, unknown>>(obj: T) =>
  Object.values(obj) as Array<T[keyof T]>;

type TypedEntries<T> = {
  [K in keyof T]: [K, T[K]];
}[keyof T][];

export const typedEntries = <T extends Record<string, unknown>>(obj: T) =>
  Object.entries(obj) as TypedEntries<T>;
