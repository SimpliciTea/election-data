export type SqlString = string & { readonly __brand: "Sql" };

// TODO: perhaps restrict interpolation to branded SqlString also?
// bare minimum branded sql tag template literal, enables `Inline SQL` extension's syntax highlighting
export const sql = (
  strings: TemplateStringsArray,
  ...values: SqlString[]
): SqlString => {
  const out = strings.reduce(
    (acc, seg, i) => `${acc}${seg}${values[i] ?? ""}`,
    "",
  );

  return out as SqlString;
};

export type SqlScalar = string | number | null;

const identifierScalarFn = (name: string) =>
  `"${name.replaceAll('"', '""')}"` as SqlString;
const stringScalarFn = (value: string) =>
  `'${value.replaceAll("'", "''")}'` as SqlString;
const literalScalarFn = (value: SqlScalar) =>
  (typeof value === "string"
    ? stringScalarFn(value)
    : String(value)) as SqlString;
const rawScalarFn = (value: SqlScalar) => String(value) as SqlString;

const scalarFns = {
  identifier: identifierScalarFn,
  string: stringScalarFn,
  literal: literalScalarFn,
  raw: rawScalarFn,
} as const;

type ScalarFn = (typeof scalarFns)[keyof typeof scalarFns];

type AcceptsArgType<T, F> = F extends (args: infer A) => unknown
  ? [T] extends [A]
    ? F
    : never
  : never;

type ScalarFnFor<T> = AcceptsArgType<T, ScalarFn>;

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

    return values.map(resolvedMapFn).join(delimiter) as SqlString;
  },
};
