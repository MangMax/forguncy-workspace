import * as fs from "node:fs";
import { join, resolve, relative, sep, dirname, basename, isAbsolute } from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

export const here = dirname(fileURLToPath(import.meta.url));
export const version = JSON.parse(fs.readFileSync(join(here, "package.json"))).version;
const packed = fs.existsSync(join(here, "../cell-project/src/cli.js"));
export const cellUrl = (name) =>
  new URL("../cell-project/src/" + name + (packed ? ".js" : ".ts"), import.meta.url);
const digest = (data) => createHash("sha256").update(data).digest("hex");
export const json = (value) => JSON.stringify(value, null, 2) + "\n";
const stateName = ".fgc/workspace.json";
const journal = ".fgc/migrations/adopt-v1.json";
const entry = ".agents/skills/using-fgc/SKILL.md";
const stats = (file) => fs.lstatSync(file, { throwIfNoEntry: false });
export function safe(root, name) {
  const file = resolve(root, name);
  const rel = relative(root, file);
  if (!rel || isAbsolute(rel) || rel.split(sep).some((p) => p === ".." || /[:]|[. ]$/.test(p)))
    throw Error("Outside project: " + name);
  for (let dir = file; dir !== root; dir = dirname(dir))
    if (stats(dir)?.isSymbolicLink()) throw Error("Refusing linked path: " + dir);
  return file;
}
const read = (file) => (stats(file) ? fs.readFileSync(file) : null);
const parse = (file) => JSON.parse(fs.readFileSync(file, "utf8"));
export function layout(input) {
  const dir = resolve(input);
  const root = [".fgc", ".fgc-cell", ".fgc-middleware"].includes(basename(dir))
    ? dirname(dir)
    : dir;
  if (stats(root)?.isSymbolicLink()) throw Error("Linked project root");
  const file = safe(root, stateName);
  const state = stats(file) ? parse(file) : null;
  if (
    stats(file) &&
    (!state ||
      typeof state.files !== "object" ||
      !state.files ||
      Array.isArray(state.files) ||
      typeof state.version !== "string" ||
      state.schema !== 1 ||
      ![".fgc", ".fgc-cell"].includes(state.cell) ||
      ![".fgc/middleware", ".fgc-middleware"].includes(state.middleware))
  )
    throw Error("Unknown workspace format");
  const cell = state?.cell ?? (stats(safe(root, ".fgc-cell")) ? ".fgc-cell" : ".fgc");
  const middleware =
    state?.middleware ??
    (stats(safe(root, ".fgc-middleware")) ? ".fgc-middleware" : ".fgc/middleware");
  return {
    root,
    state,
    cell: safe(root, cell),
    middleware: safe(root, middleware),
    legacy: cell !== ".fgc" || middleware !== ".fgc/middleware",
  };
}

async function guides() {
  const result = new Map([[entry, fs.readFileSync(join(here, "SKILL.md"))]]);
  const add = (key, value) => result.set(".fgc/" + key.replace(/\/SKILL\.md$/, "/GUIDE.md"), value);
  const { specialistFiles } = await import(cellUrl("skill-files"));
  for (const [key, value] of Object.entries(await specialistFiles()))
    if (!key.includes("/evals/")) add(key, Buffer.from(value, "base64"));
  for (const directory of [
    packed ? join(here, "../skills") : join(here, "../../skills"),
    join(here, "../middleware-project/skills"),
  ]) {
    for (const path of fs.readdirSync(directory, { recursive: true, withFileTypes: true })) {
      if (
        path.parentPath.split(sep).includes("evals") ||
        !path.isFile() ||
        path.name === "specialists.json"
      )
        continue;
      const full = join(path.parentPath, path.name);
      add("skills/" + relative(directory, full).split(sep).join("/"), fs.readFileSync(full));
    }
  }
  add(
    "skills/host/GUIDE.md",
    Buffer.from(
      "# 活字格宿主\n先只读确认工程全路径、未保存状态和原有权限。原生页面、母版、命令、数据、权限由活字格管理。用 api.app.getProjectSaveStatus 核实唯一目标。修改前确认范围，保存后回读，运行时另验。按需读取 ../using-forguncy-react/references/designer-target-and-baseline.md 及 permissions-and-delivery.md。\n",
    ),
  );
  return result;
}
function store(root, key, data, expected = null) {
  const file = safe(root, key);
  const current = read(file);
  if (expected === null ? current !== null : !current?.equals(expected))
    throw Error("Changed during operation: " + key);
  fs.mkdirSync(dirname(file), { recursive: true });
  if (data === null) fs.unlinkSync(file);
  else fs.writeFileSync(file, data, { flag: stats(file) ? "w" : "wx" });
}
const configFile = ".fgc/forguncy.config.mjs";
const indexFile = ".fgc/cells/index.json";
const managed = (key) =>
  key === configFile ||
  key === indexFile ||
  key === stateName ||
  key === entry ||
  (key.startsWith(".fgc/skills/") && !key.split("/").includes(".."));
export async function manage(ws, action, apply = false, rollback = false) {
  const { root, state, cell, middleware, legacy } = ws;
  const planned = await guides();
  const hashes = Object.fromEntries([...planned].map(([k, v]) => [k, digest(v)]));
  const config = {
    schema: 1,
    version,
    cell: relative(root, cell),
    middleware: relative(root, middleware).split(sep).join("/"),
    files: hashes,
  };
  planned.set(stateName, Buffer.from(json(config)));
  const unified = cell === join(root, ".fgc");
  const dirs = [
    safe(cell, "extensions"),
    middleware,
    ...(unified ? [safe(root, ".fgc/cells")] : []),
  ];
  if (!state && unified && !rollback) {
    const { cellStarter } = await import(cellUrl("cli"));
    planned.set(
      configFile,
      Buffer.from(
        `import cells from "./cells/index.json" with { type: "json" };\nexport default { runtime: ${JSON.stringify(cellStarter().config.runtime)}, cells };\n`,
      ),
    );
    planned.set(indexFile, Buffer.from("{}\n"));
  }
  const record = action === "upgrade" ? ".fgc/migrations/upgrade-" + version + ".json" : journal;
  const backup = safe(root, record);
  const changes = [];
  for (const dir of dirs)
    if (stats(dir) && !stats(dir).isDirectory()) throw Error("Not a directory: " + dir);
  if (rollback) {
    if (!stats(backup)) return { action: "rollback", status: "nothing-to-restore" };
    const saved = parse(backup);
    if (
      saved.schema !== 1 ||
      !Array.isArray(saved.entries) ||
      !Array.isArray(saved.existing) ||
      !Array.isArray(saved.dirs)
    )
      throw Error("Invalid migration backup");
    for (const { key, after, before } of saved.entries) {
      if (!managed(key) || relative(root, safe(root, key)).split(sep).join("/") !== key)
        throw Error("Invalid restore path");
      const now = read(safe(root, key));
      if (
        (before === null && !now) ||
        (now && before !== null && now.equals(Buffer.from(before, "base64")))
      )
        continue;
      if (!now || digest(now) !== after) throw Error("Changed since migration: " + key);
      changes.push({ key, now, next: before === null ? null : Buffer.from(before, "base64") });
    }
    if (apply) {
      const created = saved.dirs.map((d) => safe(root, d));
      if (created.some((d) => !dirs.includes(d))) throw Error("Invalid backup directory");
      for (const change of changes.reverse()) store(root, change.key, change.next, change.now);
      fs.unlinkSync(backup);
      for (const dir of new Set([
        ...created,
        ...changes.map((c) => dirname(safe(root, c.key))),
        dirname(backup),
      ])) {
        for (
          let path = dir;
          path !== root && !saved.existing.includes(relative(root, path));
          path = dirname(path)
        ) {
          if (!stats(path) || fs.readdirSync(path).length) break;
          fs.rmdirSync(path);
        }
      }
    }
    return { action: "rollback", applied: apply, files: changes.length };
  }
  const conflicts = [];
  for (const [key, next] of planned) {
    const now = read(safe(root, key));
    if (now?.equals(next)) continue;
    if (now && key !== stateName && state?.files?.[key] !== digest(now)) conflicts.push(key);
    changes.push({ key, now, next });
  }
  const paths = { root, cell, extensions: join(cell, "extensions"), middleware };
  if (action === "doctor") {
    const issues = changes.map((c) => c.key);
    if (!state) issues.unshift("not initialized");
    if (state?.version !== version) issues.unshift("version mismatch");
    if (unified)
      for (const file of [configFile, indexFile])
        if (!stats(safe(root, file))?.isFile()) issues.push("missing " + file);
    for (const dir of [cell, ...dirs])
      if (!stats(dir)?.isDirectory()) issues.push("missing " + dir);
    return {
      ok: !issues.length,
      version,
      installed: state?.version ?? null,
      paths,
      legacy,
      issues,
      conflicts,
    };
  }
  if (action === "init" && legacy && !state)
    throw Error("Legacy project found. Preview fgc migrate first.");
  if (action === "upgrade" && !state) throw Error("Initialize or migrate before upgrade.");
  if (action === "migrate" && !legacy) throw Error("No legacy project found.");
  if (conflicts.length) throw Error("Preserve modified files: " + conflicts.join(", "));
  const report = { action, paths, version, changes: changes.map((c) => c.key), applied: apply };
  const missing = dirs.filter((dir) => !stats(dir));
  report.createDirectories = missing;
  if (!apply || (!changes.length && !missing.length)) return report;
  if (action === "migrate" && stats(backup))
    throw Error("Migration exists. Use upgrade or roll back first.");
  if (state && action !== "upgrade")
    throw Error("Use fgc upgrade to repair or update the workspace.");
  if (action === "migrate" || action === "upgrade") {
    const existing = new Set();
    for (const key of [...planned.keys(), record])
      for (let dir = dirname(safe(root, key)); dir !== root; dir = dirname(dir))
        if (stats(dir)) existing.add(relative(root, dir));
    store(
      root,
      record,
      json({
        schema: 1,
        dirs: missing.map((d) => relative(root, d)),
        existing: [...existing],
        entries: changes.map(({ key, next, now }) => ({
          key,
          after: digest(next),
          before: now?.toString("base64") ?? null,
        })),
      }),
    );
    report.backup = backup;
  }
  for (const dir of dirs) fs.mkdirSync(dir, { recursive: true });
  for (const { key, next, now } of changes) store(root, key, next, now);
  return report;
}
