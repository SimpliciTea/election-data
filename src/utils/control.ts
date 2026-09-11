export const assertUnreachable = (value: never): never => {
  throw new Error(`Unreachable code block: ${String(value)}`);
};
