import util from "node:util";

export const logDeep = (...args: unknown[]) => {
  console.log(util.inspect(args, { depth: null, colors: true }));
};

const dashes = Array(80).fill("-").join("");
export const logSep = () => console.log(`${dashes}`);
