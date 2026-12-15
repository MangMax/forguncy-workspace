#!/usr/bin/env node
import * as fs from "node:fs";
import { join, resolve, basename } from "node:path";
import { parseArgs } from "node:util";
import { spawnSync } from "node:child_process";
import { layout, manage, cellUrl, json, safe, here, version } from "./workspace.mjs";
import { extension } from "./extension.mjs";
import { hasBatch, definitions, context, extensionEntry } from "./src/batch.mjs";
import { buildTargets } from "./src/targets.mjs";
import { route } from "./src/route.mjs";

const help = `FGC — Forguncy development tools
  fgc init | doctor | upgrade [--dry-run] [--rollback] | migrate [--rollback] [--apply]
  fgc cell init [--name hello] | build | plan | sync --port <module> | ...fgc-cell commands
  fgc extension init | build | publish [--library id] [--apply --expected-project path --port module]
  fgc middleware init | import | dev | build | test | pack | inspect-deployment | sync | rollback
  fgc route "request" [--file path]
Use --project <application-root> for grouped commands. Original fgc-cell commands retain their paths.`;
const emit = (value) => process.stdout.write(json(value));
async function main([command, ...args]) {
  if (!command || ["help", "-h", "--help"].includes(command)) return console.log(help);
  if (command === "--version" || command === "-v") return console.log(version);
  const cell = async (argv) => (await import(cellUrl("cli"))).main(argv);
  if (
    !["init", "doctor", "upgrade", "migrate", "cell", "middleware", "extension", "route"].includes(
      command,
    )
  ) {
    process.exitCode = await cell([command, ...args]);
    return;
  }
  let project = process.cwd();
  const idx = args.indexOf("--project");
  if (idx >= 0) {
    const value = args.splice(idx, 2)[1];
    if (!value || value.startsWith("-")) throw Error("Missing project path");
    project = resolve(value);
  }
  if (args.some((a) => a === "--project" || a.startsWith("--project=")))
    throw Error("Use --project <directory> once");
  const ws = layout(project);
  if (command === "route") {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { file: { type: "string", multiple: true } },
    });
    return emit(
      route(
        positionals.join(" "),
        values.file,
        !!ws.state || ws.legacy || fs.existsSync(join(ws.root, "Pages")),
      ),
    );
  }
  if (["init", "doctor", "upgrade", "migrate"].includes(command)) {
    const flag = { type: "boolean" };
    const { values: o } = parseArgs({
      args,
      options: {
        json: flag,
        ...(command === "migrate" ? { rollback: flag, apply: flag } : {}),
        ...(command === "upgrade" ? { "dry-run": flag, rollback: flag } : {}),
      },
    });
    const result = await manage(
      ws,
      command,
      command === "migrate" ? !!o.apply : command !== "doctor" && !o["dry-run"],
      o.rollback,
    );
    if (command === "doctor" && hasBatch(ws.cell)) {
      try {
        const spec = definitions(ws.cell);
        const ctx = await context(ws.cell, spec);
        for (const [id, o] of Object.entries(spec.targets)) {
          if (o.kind === "extension") {
            extensionEntry(ctx, o);
            continue;
          }
          if (o.kind === "registered" && o.reason?.trim() && !o.entry) continue;
          if (
            !["source", "shared"].includes(o.kind) ||
            !o.entry ||
            !fs.existsSync(safe(ws.cell, o.entry))
          )
            result.issues.push("Invalid batch target " + id);
        }
        result.batchTargets = Object.keys(spec.targets).length;
      } catch (e) {
        result.issues.push(e.message);
      }
      result.ok = !result.issues.length;
    }
    if (result.ok === false) process.exitCode = 1;
    return emit(result);
  }
  const action = args.shift();
  if (!action || action === "--help") return console.log(help);
  if (
    !ws.state &&
    !ws.legacy &&
    ["init", "import"].includes(action) &&
    ["extension", "middleware"].includes(command)
  )
    await manage(ws, "init", true);
  if (command === "middleware") {
    const dir =
      basename(project) === "middleware" && basename(resolve(project, "..")) === ".fgc"
        ? project
        : ws.middleware;
    const child = spawnSync(
      process.execPath,
      [
        join(here, "../middleware-project/bin/fgc-middleware.mjs"),
        action,
        ...args,
        "--project",
        dir,
      ],
      { stdio: "inherit" },
    );
    if (child.error) throw child.error;
    process.exitCode = child.status ?? 1;
    return;
  }
  if (command === "extension") return emit(await extension(ws, action, args, cell));
  if (hasBatch(ws.cell)) {
    if (action === "build") return buildTargets(ws.cell, args);
    if (["sync", "plan", "init"].includes(action))
      throw Error("Batch targets are build-only. Do not sync or edit legacy entries.");
  }
  if (action !== "init" || basename(ws.cell) === ".fgc-cell") {
    if (
      action === "build" &&
      basename(ws.cell) === ".fgc" &&
      !args.some((a) => a === "--out" || a.startsWith("--out="))
    )
      args.push("--out", join(ws.cell, "build"));
    process.exitCode = await cell([action, ...args, "--project", ws.cell]);
    return;
  }
  const str = { type: "string" };
  const { values: o } = parseArgs({ args, options: { name: str, page: str, address: str } });
  const name = o.name ?? "hello";
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(name)) throw Error("Invalid cell name");
  if (!ws.state) await manage(ws, "init", true);
  const index = safe(ws.cell, "cells/index.json");
  const cells = JSON.parse(fs.readFileSync(index));
  const dir = safe(ws.cell, "cells/" + name);
  if (Object.hasOwn(cells, name) || fs.existsSync(dir)) throw Error("Cell already exists");
  const { cellStarter } = await import(cellUrl("cli"));
  const { source, config } = cellStarter();
  const target = config.cells.hello.target;
  fs.mkdirSync(dir);
  fs.writeFileSync(join(dir, "App.tsx"), source, { flag: "wx" });
  cells[name] = {
    entry: "./cells/" + name + "/App.tsx",
    target: { pageName: o.page ?? target.pageName, cell: o.address ?? target.cell },
  };
  fs.writeFileSync(index, json(cells));
  emit(cells[name]);
}
try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
