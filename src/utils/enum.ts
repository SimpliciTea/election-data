export const getEnumStringKeys = <T extends Record<string, string | number>>(
  enumObj: T,
) =>
  Object.keys(enumObj).filter((key) => typeof key === "string") as Array<
    keyof T
  >;
