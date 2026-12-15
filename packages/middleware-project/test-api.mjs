// Keep standalone npm tests dependency-free while participating in the workspace suite.
const runner = process.env.VITEST ? await import("vitest") : await import("node:test");
export const test = process.env.VITEST
  ? (name, body) =>
      runner.test(name, ({ onTestFinished }) => body({ after: onTestFinished }), 60000)
  : runner.test;
