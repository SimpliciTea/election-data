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

export const Sql = {
  identifier: (name: string) => `"${name.replaceAll('"', '""')}"`,
  string: (value: string) => `'${value.replaceAll("'", "''")}'`,
  literal: (value: SqlScalar) =>
    typeof value === "number" ? String(value) : Sql.string(value),
};
