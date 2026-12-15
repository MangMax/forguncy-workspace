import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "./test-api.mjs";

const cli = fileURLToPath(new URL("./bin/fgc-middleware.mjs", import.meta.url));
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "middleware cli "));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const project = join(root, ".fgc-middleware");
  function invoke(cwd, args, ok = true) {
    const result = spawnSync(process.execPath, [cli, ...args], { cwd, encoding: "utf8" });
    assert.equal(result.status, ok ? 0 : 1, result.stderr + result.stdout);
    return result.stdout;
  }
  return { root, project, invoke };
}

const sensitive = [
  "unusual.txt",
  ".env",
  ".env.prod",
  "private.pem",
  "server.pfx",
  "rsa.key",
  "id_rsa",
  "appsettings.Production.json",
  "sample-middleware.json",
  "Secrets.json",
  "backups/manifest.json",
  "node_modules/index.js",
  "Server.csproj.user",
  "publish/file",
  "obj/cache",
  "bin/lib.dll",
  "plugin.zip",
  "artifacts/hash",
  "Key-example.xml",
];

function checkIgnore(project) {
  const patterns = readFileSync(join(project, ".gitignore"), "utf8").split(/\r?\n/);
  for (const pattern of [
    ".env*",
    "*.pem",
    "*.key",
    "*-middleware.json",
    "backups",
    "node_modules",
    "bin",
    "obj",
    "artifacts",
    "*.user",
  ])
    assert.ok(patterns.includes(pattern), pattern);
}

test("init validates identifiers and never overwrites a project", (t) => {
  const { root, project, invoke } = fixture(t);
  for (const option of [
    ["--version", "1.0"],
    ["--assembly-name", "Demo.dll"],
    ["--name", "../Demo"],
    ["--apply"],
  ])
    invoke(root, ["init", ...option], false);
  assert.ok(!existsSync(project));
  const config = JSON.parse(invoke(root, ["init", "--name", "Demo", "--version", "2.0.1.3"]));
  assert.equal(config.version, "2.0.1.3");
  checkIgnore(project);
  assert.match(
    readFileSync(join(project, config.serverProject), "utf8"),
    /<AssemblyName>Demo<\/AssemblyName>/,
  );
  invoke(project, ["init"], false);
  invoke(root, ["build", "--apply"], false);
});

if (
  spawnSync("dotnet", ["--version"]).status === 0 &&
  spawnSync("pwsh", ["-NoProfile", "-Version"]).status === 0
) {
  test("import keeps source structure, filters private files and delegates each action", (t) => {
    const { root, project, invoke } = fixture(t);
    const source = join(root, "source");
    for (const name of sensitive) {
      const path = join(source, "nested", name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, name === "unusual.txt" ? "-----BEGIN RSA PRIVATE KEY-----" : "excluded");
    }
    writeFileSync(join(source, ".gitignore"), "existing");
    writeFileSync(
      join(source, "Directory.Build.props"),
      "<Project><PropertyGroup><Version>2.3.4.5</Version></PropertyGroup></Project>",
    );
    writeFileSync(
      join(source, "nested", "Server.csproj"),
      '<Project Sdk="Microsoft.NET.Sdk"><PropertyGroup><AssemblyName>Sample.Server</AssemblyName><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>',
    );
    writeFileSync(
      join(source, "build.ps1"),
      `param($Action)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force nested/bin/Release/net8.0 | Out-Null
Set-Content -LiteralPath nested/bin/Release/net8.0/Sample.Server.dll -Value $Action -NoNewline
Add-Content calls.txt $Action`,
    );
    invoke(root, ["import", source, "--build-script", "../escape.ps1"], false);
    const config = JSON.parse(
      invoke(root, [
        "--project",
        project,
        "import",
        source,
        "--server-project",
        "nested/Server.csproj",
        "--build-script",
        "build.ps1",
      ]),
    );
    assert.equal(config.assemblyName, "Sample.Server");
    assert.equal(config.version, "2.3.4.5");
    checkIgnore(project);
    assert.match(readFileSync(join(project, ".gitignore"), "utf8"), /^existing/);
    for (const name of sensitive) {
      assert.ok(!existsSync(join(project, "nested", name)), name);
      assert.ok(existsSync(join(source, "nested", name)));
    }
    const noTests = join(root, "without-tests", ".fgc-middleware");
    invoke(root, ["import", join(source, "nested", "Server.csproj"), "--project", noTests]);
    invoke(noTests, ["test"], false);
    const actions = ["dev", "build", "test", "pack"];
    for (const action of actions) {
      invoke(project, [action]);
      if (action === "build" || action === "pack")
        assert.equal(readFileSync(join(project, "artifacts", "Sample.Server.dll"), "utf8"), action);
    }
    assert.deepEqual(
      readFileSync(join(project, "calls.txt"), "utf8").trim().split(/\r?\n/),
      actions,
    );
  });
  if (
    existsSync(
      join(
        process.env.ForguncyBinPath ?? "C:/Program Files/Forguncy 12/Website/bin",
        "GrapeCity.Forguncy.ServerApi.dll",
      ),
    )
  ) {
    test("template builds, runs its request test and packs against the installed ServerApi", (t) => {
      const { root, project, invoke } = fixture(t);
      invoke(root, ["init", "--name", "Smoke"]);
      invoke(root, ["build"]);
      assert.match(invoke(project, ["test"]), /Middleware smoke test passed/);
      invoke(root, ["pack"]);
      for (const file of ["Smoke.dll", "Smoke-1.0.0.0.zip"])
        assert.ok(readFileSync(join(project, "artifacts", file)).length > 0);
    });
  }
}
