import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "./test-api.mjs";
import { deploy } from "./src/deployment.mjs";

const config = { name: "Demo", assemblyName: "Demo.Server", version: "1.2.3.4", serverProject: "Server/Server.csproj" };
const dll = config.assemblyName + ".dll";
const apply = { apply: true };

async function fixture(t) {
  const root = await mkdtemp(path.join(tmpdir(), "middleware-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = path.join(root, "app", ".fgc-middleware");
  const artifacts = path.join(project, "artifacts");
  const target = path.join(root, "app", "CustomApi");
  const file = path.join(target, dll);
  const source = path.join(artifacts, dll);
  await mkdir(artifacts, { recursive: true });
  await writeFile(source, "new");
  const run = (action, options) => deploy(action, project, config, options);
  return { root, project, artifacts, target, file, source, run };
}

test("inspect and previews leave both directories untouched", async t => {
  const { project, target, run } = await fixture(t);
  for (const result of [await run("inspect-deployment", apply), await run("sync"), await run("sync", { apply: "true" })]) {
    assert.equal(result.status, "install");
    assert.equal(result.applied, false);
    assert.deepEqual(JSON.parse(JSON.stringify(result)), result);
  }
  assert.deepEqual(await readdir(project), ["artifacts"]);
  await assert.rejects(readdir(target), { code: "ENOENT" });
});

test("first install, no-op, preview removal and rollback without artifacts", async t => {
  const { project, artifacts, file, target, run } = await fixture(t);
  const { backup, applied, nextSha256 } = await run("sync", apply);
  assert.equal(applied, true);
  assert.equal(await readFile(file, "utf8"), "new");
  assert.equal((await run("inspect-deployment")).currentSha256, nextSha256);
  assert.equal((await run("sync", apply)).applied, false);
  assert.deepEqual(await readdir(path.join(project, "backups")), [path.basename(backup)]);
  await rename(artifacts, artifacts + "-offline");
  assert.equal((await run("inspect-deployment")).status, "missing-artifact");
  await assert.rejects(run("sync", apply), /artifact/);
  assert.equal((await run("rollback", { backup })).status, "remove");
  assert.equal(await readFile(file, "utf8"), "new");
  await run("rollback", { backup: path.basename(backup), ...apply });
  assert.deepEqual(await readdir(target), []);
  await assert.rejects(run("rollback", { backup, ...apply }), /changed/);
});

test("explicit runtime, byte-exact restoration and unrelated files preserved", async t => {
  const { root, run, target } = await fixture(t);
  const runtime = path.join(root, "runtime");
  const file = path.join(runtime, dll);
  const bytes = Buffer.from([0, 255, 128, 42]);
  await mkdir(runtime);
  await writeFile(file, bytes);
  await writeFile(path.join(runtime, "Other.dll"), "keep");
  const options = { target: runtime, ...apply };
  const { backup, status } = await run("sync", options);
  assert.equal(status, "replace");
  assert.deepEqual(await readFile(path.join(backup, "previous.dll")), bytes);
  await assert.rejects(run("rollback", { backup, ...apply }), /mismatch/);
  await assert.rejects(readdir(target), { code: "ENOENT" });
  await run("rollback", { backup, ...options });
  assert.deepEqual(await readFile(file), bytes);
  assert.equal(await readFile(path.join(runtime, "Other.dll"), "utf8"), "keep");
  assert.deepEqual((await readdir(runtime)).sort(), [dll, "Other.dll"]);
});

test("reject changed target, damaged backups and missing backup selector", async t => {
  const { target, file, run } = await fixture(t);
  await mkdir(target);
  await writeFile(file, "old");
  const { backup } = await run("sync", apply);
  const rollback = () => run("rollback", { ...apply, backup });
  await assert.rejects(run("rollback", apply), /--backup/);
  await writeFile(file, "external");
  await assert.rejects(rollback(), /changed/);
  assert.equal(await readFile(file, "utf8"), "external");
  await writeFile(file, "new");
  await writeFile(path.join(backup, "previous.dll"), "corrupt");
  await assert.rejects(rollback(), /checksum/);
  await writeFile(path.join(backup, "manifest.json"), "{}");
  await assert.rejects(rollback(), /manifest/);
  assert.equal(await readFile(file, "utf8"), "new");
});

test("reject unsafe paths, another project, invalid assembly names and foreign backups", async t => {
  const { root, project, artifacts, run } = await fixture(t);
  const other = path.join(root, "other");
  await mkdir(path.join(other, ".fgc-middleware"), { recursive: true });
  for (const target of ["relative", project, artifacts, path.dirname(project), path.join(other, "CustomApi")]) {
    await assert.rejects(run("sync", { target, ...apply }));
  }
  for (const assemblyName of ["../bad", "bad:stream", "aux", "foo.dll", "a\\b"]) {
    await assert.rejects(deploy("sync", project, { ...config, assemblyName }, apply), /assemblyName/);
  }
  const { backup } = await run("sync", apply);
  await assert.rejects(deploy("rollback", path.join(other, ".fgc-middleware"), config, { backup, ...apply }), /Backup/);
});

test("reject junctions in target ancestry, artifacts and backup root", async t => {
  const { root, project, artifacts, run } = await fixture(t);
  const outside = path.join(root, "outside");
  await mkdir(outside);
  const junction = path.join(root, "junction");
  await symlink(outside, junction, "junction");
  await assert.rejects(run("sync", { ...apply, target: path.join(junction, "CustomApi") }), /unsafe directory/);
  await symlink(outside, path.join(project, "backups"), "junction");
  await assert.rejects(run("sync", apply), /unsafe directory/);
  await rename(artifacts, artifacts + "-old");
  await symlink(outside, artifacts, "junction");
  await assert.rejects(run("sync", apply), /unsafe directory/);
  assert.deepEqual(await readdir(outside), []);
});

test("reject hard links and honor another writer's lock", async t => {
  const { target, file, source, run } = await fixture(t);
  await mkdir(target);
  await link(source, file);
  await assert.rejects(run("sync", apply), /link/);
  await rm(file);
  await mkdir(file + ".lock");
  await assert.rejects(run("sync", apply), { code: "EEXIST" });
  assert.deepEqual(await readdir(target), [dll + ".lock"]);
});

test("concurrent sync calls publish once and preserve the original rollback point", async t => {
  const { target, file, run } = await fixture(t);
  await mkdir(target);
  await writeFile(file, "original");
  const results = await Promise.allSettled([run("sync", apply), run("sync", apply)]);
  const writes = results.filter(result => result.value?.applied);
  assert.equal(writes.length, 1);
  assert.equal(await readFile(file, "utf8"), "new");
  await run("rollback", { ...apply, backup: writes[0].value.backup });
  assert.equal(await readFile(file, "utf8"), "original");
  assert.deepEqual(await readdir(target), [dll]);
});

test("backup is bound to the project's identity even for the same DLL name", async t => {
  const { project, file, run } = await fixture(t);
  const { backup } = await run("sync", apply);
  for (const change of [{ name: "Foreign" }, { serverProject: "Other.csproj" }]) {
    await assert.rejects(deploy("rollback", project, { ...config, ...change }, { ...apply, backup }), /mismatch/);
  }
  assert.equal(await readFile(file, "utf8"), "new");
  await deploy("rollback", project, { ...config, version: "2.0.0.0" }, { ...apply, backup });
  await assert.rejects(readFile(file), { code: "ENOENT" });
});
