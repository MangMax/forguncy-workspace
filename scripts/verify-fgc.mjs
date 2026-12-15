// Run against a clean npm installation of the candidate tarball.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
const installation = resolve(process.argv[2] ?? ".");
const pkg = join(installation, "node_modules/fgc-cli");
const read = (path) => fs.readFileSync(path, "utf8");
const meta = JSON.parse(read(join(pkg, "package.json")));
assert.equal(meta.name, "fgc-cli");
assert.deepEqual(Object.keys(meta.bin).sort(), ["fgc", "fgc-cell", "fgc-middleware"]);
const require = createRequire(join(installation, "package.json"));
for (const id of ["fgc-cell/runtime", "fgc-cli/runtime"]) require.resolve(id);
function audit(name, bytes) {
  assert(
    !/\.(dll|exe|pem|key|pfx|p12|tgz|fgcc|sqlite3?|env|zip)$|(?:^|[\\/])\.(?:npmrc|env)(?:\.|$)|fgc-(middleware-)?mcp/i.test(
      name,
    ),
    name,
  );
  assert(
    !/[a-z]:[\\/]+(?:Users[\\/]+(?!RUNNER~1|\.{3})[\w-]+[\\/]|[^\\/]+[\\/]Project[\\/])|ForguncyCollaboration[\\/]|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY|npm_[a-z0-9]{30,}|fgc-(middleware-)?mcp|StdioServerTransport/i.test(
      bytes,
    ),
    name,
  );
}
for (const f of fs.readdirSync(pkg, { recursive: true, withFileTypes: true })) {
  if (f.isDirectory()) continue;
  assert(f.isFile());
  const path = join(f.parentPath, f.name);
  audit(path.slice(pkg.length), read(path));
}
for (const [name, data] of Object.entries(JSON.parse(read(join(pkg, "skills/specialists.json")))))
  audit(name, Buffer.from(data, "base64").toString());
const root = fs.mkdtempSync(join(tmpdir(), "fgc-smoke-"));
try {
  function invoke(bin, ...args) {
    return execFileSync(process.execPath, [join(pkg, meta.bin[bin]), ...args], {
      cwd: root,
      encoding: "utf8",
    });
  }
  const run = (...args) => invoke("fgc", ...args);
  const json = (...args) => JSON.parse(run(...args));
  assert.equal(run("--version").trim(), meta.version);
  run("init");
  assert(json("doctor").ok);
  assert.deepEqual(json("upgrade").changes, []);
  for (const [request, expected] of [
    ["新增一个单元格并选择依赖", ["cell"]],
    ["构建前端扩展", ["extension"]],
    ["检查中间件部署", ["middleware"]],
    ["核对母版权限", ["host"]],
    ["给单元格和认证中间件联调", ["cell", "middleware"]],
    ["Excel 单元格求和", []],
  ])
    assert.deepEqual(json("route", request).domains, expected);
  run("cell", "init", "--name", "unit");
  run("cell", "build");
  assert(fs.existsSync(join(root, ".fgc/build/manifest.json")));
  const legacy = join(root, "old");
  const cell = join(legacy, ".fgc-cell");
  invoke("fgc-cell", "init", "--project", cell);
  invoke("fgc-cell", "build", "--project", cell);
  invoke("fgc-middleware", "init", "--project", join(legacy, ".fgc-middleware"));
  const old = (...args) => json(...args, "--project", legacy);
  assert.deepEqual(old("route", "验证中间件").domains, ["middleware"]);
  old("migrate");
  assert(!fs.existsSync(join(legacy, ".fgc")));
  old("migrate", "--apply");
  assert(old("doctor").ok);
  assert.deepEqual(old("upgrade").changes, []);
  run("cell", "build", "--project", legacy);
  old("migrate", "--rollback", "--apply");
  assert(!fs.existsSync(join(legacy, ".fgc")));
  run("middleware", "import", join(legacy, ".fgc-middleware/Server"));
  assert(fs.existsSync(join(root, ".fgc/middleware/forguncy.config.mjs")));
  console.log(
    meta.name,
    meta.version,
    "audit, CLI, routes, legacy, migration, rollback and import passed",
  );
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
