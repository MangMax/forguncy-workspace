import { test } from "../middleware-project/test-api.mjs";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";

import { runInNewContext } from "node:vm";
import { layout, manage, here } from "./workspace.mjs";
import { sha } from "./src/batch.mjs";

function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), "fgc-declarations-"));
  t.after(() => fs.rmSync(root, { force: true, recursive: true }));
  const dir = join(root, ".fgc-cell");
  const save = (name, data) => {
    const path = join(dir, name);
    fs.mkdirSync(dirname(path), { recursive: true });
    fs.writeFileSync(
      path,
      typeof data === "string" || ArrayBuffer.isView(data) ? data : JSON.stringify(data),
    );
  };
  const run = (...args) =>
    spawnSync(process.execPath, [join(here, "cli.mjs"), ...args, "--project", root], {
      encoding: "utf8",
    });
  save(
    "forguncy.config.mjs",
    "export default " +
      JSON.stringify({
        cells: Object.fromEntries(
          ["a", "b", "c"].map((id, i) => [
            id,
            { entry: "ignored.js", target: { pageName: "Page", cell: "A" + (i + 1) } },
          ]),
        ),
      }),
  );
  save("ignored.js", "throw Error('__DIGEST__')");
  save("ui.jsx", "export function App(props){return <div>{props.mode}</div>}");
  const item = { kind: "shared", entry: "ui.jsx", profile: "desktop" };
  const spec = {
    schema: 1,
    platforms: { mobile: ["mobile"], desktop: ["desktop"] },
    profiles: { desktop: { platform: "desktop" } },
    targets: {
      a: item,
      b: { ...item, props: { mode: "b" } },
      c: { kind: "registered", reason: "Native bindings" },
    },
    assets: {
      old: { status: "retired", reason: "Inline", replacedBy: ["a"] },
      icon: { status: "active", files: [{ path: "icon.svg", sha256: sha("icon") }] },
    },
  };
  save("icon.svg", "icon");
  save("../UserFile/images/header.svg", "image");
  spec.assets.header = {
    status: "active",
    root: "UserFile",
    files: [{ path: "images/header.svg", sha256: sha("image") }],
  };
  const build = () => {
    save("fgc.build.json", spec);
    return run("cell", "build", "--json");
  };
  return { root, dir, save, spec, run, build };
}
test("shared entry renders distinct props, preserves registered targets and checks immutable files", (t) => {
  const { build, dir, save } = fixture(t);
  const first = build();
  assert.equal(first.status, 0, first.stderr);
  const { compiled, registered, cells, manifest } = JSON.parse(first.stdout);
  assert.deepEqual([compiled, registered], [2, 1]);
  assert.equal(sha(fs.readFileSync(join(dir, manifest.file))), manifest.sha256);
  assert.equal(build().stdout, first.stdout);
  assert.equal(JSON.parse(first.stdout).assets.find((a) => a.id === "header").status, "verified");
  const code = fs.readFileSync(join(dir, cells[1].artifact.file), "utf8");
  assert.equal(
    runInNewContext(code + ";App({}).mode", {
      React: { useState: (fn) => [fn()], createElement: (type, props) => props },
    }),
    "b",
  );
  save(cells[0].artifact.file, "edited");
  save("icon.svg", "changed");
  const next = build();
  assert.equal(next.status, 1);
  assert.match(next.stdout, /readback mismatch/);
  assert.match(next.stdout, /Digest mismatch/);
  assert.match(next.stdout, /Missing inline replacement/);
});
test("batch refuses cross-platform, missing decisions, retired loaders, and incomplete coverage", (t) => {
  const { save, build, spec, run } = fixture(t);
  save("mobile/input.js", "export const input=1");
  save("ui.jsx", "export {input as App} from './mobile/input.js'");
  spec.targets.b.entry = "other.js";
  save("other.js", "export {App} from 'absent-package'");
  delete spec.targets.c;
  const result = build();
  assert.equal(result.status, 1);
  assert.match(result.stdout, /Cross-platform/);
  assert.match(result.stdout, /Unresolved dependency decision/);
  assert.match(result.stdout, /Missing explicit/);
  save("ui.jsx", "export function App(){return '__DIGEST__'}");
  assert.match(build().stdout, /Unsafe or unresolved/);
  assert.equal(run("cell", "sync").status, 1);
});
test("managed candidates enforce ZIP identity before publish, never dispatch a custom source script", async (t) => {
  const { save, run, spec, dir, build } = fixture(t);
  const { packExtensionCandidate } = await import("../cell-project/src/extension-assets.ts");
  const manifest = {
    schemaVersion: 1,
    id: "demo-ui",
    globalName: "DemoUI",
    name: "Demo",
    description: "Example",
    version: "1.0.0",
  };
  const zip = packExtensionCandidate(
    manifest,
    "globalThis.DemoUI={}",
    "declare const DemoUI: unknown",
  );
  save("extensions/demo.zip", zip);
  save("extensions/custom.mjs", "throw Error('unexpected execution')");
  save("extensions/assets.json", {
    assets: [
      {
        libraryId: manifest.id,
        ownership: "managed",
        source: "custom.mjs",
        zip: "demo.zip",
        version: manifest.version,
        sha256: sha(zip),
      },
    ],
  });
  save("candidate.zip", zip);
  const invoke = (action, ...args) => run("extension", action, "--library", manifest.id, ...args);
  const check = invoke("build", "--candidate", "candidate.zip");
  assert.equal(check.status, 0, check.stderr);
  spec.libraries = { "demo-ui": { global: "DemoUI", version: "1.0.0" } };
  spec.targets.a = { kind: "extension", library: "demo-ui", page: "page" };
  spec.targets.b.flags = { DETAIL: true };
  save("ui.jsx", "export function App(){return __FGC_DETAIL__ ? 'included' : 'unwanted'}");
  const compiled = build();
  assert.equal(compiled.status, 0, compiled.stdout);
  const artifacts = JSON.parse(compiled.stdout).cells;
  assert.match(fs.readFileSync(join(dir, artifacts[0].artifact.file), "utf8"), /DemoUI.render/);
  assert.doesNotMatch(fs.readFileSync(join(dir, artifacts[1].artifact.file), "utf8"), /unwanted/);
  save("ui.jsx", "export function App(){return null}");
  spec.extensions = { [manifest.id]: { entry: "ui.jsx", platform: "desktop", version: "1.0.0" } };
  save("fgc.build.json", spec);
  for (const action of ["build", "publish"])
    assert.match(invoke(action).stderr, /Version collision/);
  spec.extensions[manifest.id].version = "1.0.1";
  save("fgc.build.json", spec);
  const fresh = invoke("build");
  assert.equal(fresh.status, 0, fresh.stderr);
  assert.equal(JSON.parse(fresh.stdout).status, "candidate");
  assert.match(invoke("publish").stderr, /Register and review/);
  assert.deepEqual(fs.readFileSync(join(dir, "extensions/demo.zip")), Buffer.from(zip));
});
test("upgrade rollback restores the migration snapshot without changing authored source", async (t) => {
  const { root } = fixture(t);
  await manage(layout(root), "migrate", true);
  const path = join(root, ".fgc/workspace.json");
  const data = fs.readFileSync(path);
  fs.writeFileSync(path, JSON.stringify({ ...JSON.parse(data), version: "0.0.1" }));
  await manage(layout(root), "upgrade", true);
  await manage(layout(root), "upgrade", true, true);
  assert.equal(layout(root).state.version, "0.0.1");
  fs.writeFileSync(path, data);
  await manage(layout(root), "migrate", true, true);
  assert.equal(layout(root).state, null);
});
test("data selections retain one nested record and reject mismatched declarations", (t) => {
  const { save, spec, build, dir } = fixture(t);
  save("ui.jsx", "export {App} from './data.ts'");
  save(
    "data.ts",
    'export const data:Record<string,unknown>={"a":{"tabs":[{"id":"first"},{"id":"hidden"}]},"b":{"tabs":[{"id":"other"}]}};export function App(){return data}',
  );
  spec.targets.a.select = {
    "data.ts": { binding: "data", items: { field: "tabs", by: "id", value: "first" } },
  };
  spec.targets.b.select = { "data.ts": { binding: "data", keys: ["b"] } };
  const result = build();
  assert.equal(result.status, 0, result.stdout);
  const code = JSON.parse(result.stdout)
    .cells.slice(0, 2)
    .map((row) => fs.readFileSync(join(dir, row.artifact.file), "utf8"));
  assert.match(code[0], /first/);
  assert.doesNotMatch(code[0], /hidden|other/);
  assert.match(code[1], /other/);
  spec.targets.b.select["data.ts"].keys = ["absent"];
  assert.match(build().stdout, /Unknown data key/);
});
