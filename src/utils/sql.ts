export type SqlString = string & { readonly __brand: "Sql" };

// TODO: perhaps restrict interpolation to branded SqlString also?
// bare minimum branded sql tag template literal, enables `Inline SQL` extension's syntax highlighting
export const sql = (
  strings: TemplateStringsArray,
  ...values: string[]
): SqlString => {
  const out = strings.reduce(
    (acc, seg, i) => `${acc}${seg}${values[i] ?? ""}`,
    "",
  );

  return out as SqlString;
};

export type SqlScalar = string | number;

const scalarFns = {
  identifier: (name: string) => `"${name.replaceAll('"', '""')}"`,
  string: (value: string) => `'${value.replaceAll("'", "''")}'`,
  literal: (value: SqlScalar) =>
    typeof value === "number" ? String(value) : Sql.string(value),
} as const;

type ScalarFn = (typeof scalarFns)[keyof typeof scalarFns];

type Accepts<T, F> = F extends (args: infer A) => unknown
  ? [T] extends [A]
    ? F
    : never
  : never;

type ScalarFnFor<T> = Accepts<T, ScalarFn>;

type JoinOpts<T extends SqlScalar> = {
  /** @default identity */
  mapFn?: ScalarFnFor<T>;

  /** @default ", " */
  sep?: string;
};

export const Sql = {
  ...scalarFns,

  join: <T extends SqlScalar>(
    values: readonly T[],
    delimiter = ", ",
    mapFn?: ScalarFnFor<T>,
  ) => {
    const resolvedMapFn = mapFn
      ? (mapFn as (value: T) => string)
      : (value: T) => String(value);

    return values.map(resolvedMapFn).join(delimiter);
  },
};
