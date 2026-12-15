import { readFileSync } from "node:fs";
const { version } = JSON.parse(
  readFileSync(new URL("../packages/fgc-cli/package.json", import.meta.url)),
);
process.argv.splice(2, process.argv.length, version, process.argv[2], "--unified");
await import("./pack-cli.mjs");
