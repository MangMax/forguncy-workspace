#!/usr/bin/env node
import { basename, resolve } from "node:path";
import { parseArgs } from "node:util";
import { build, createProject, loadConfig } from "../src/project.mjs";
import { deploy } from "../src/deployment.mjs";

const usage = `fgc-middleware <command> [--project <.fgc-middleware directory>]
  init [--name NAME] [--assembly-name NAME] [--version A.B.C.D]
  import <directory|file.csproj> [--server-project RELATIVE.csproj] [--build-script RELATIVE.ps1]
  dev | build | test | pack
  inspect-deployment [--target DIRECTORY]
  sync [--target DIRECTORY] [--apply]
  rollback --backup PATH_OR_ID [--target DIRECTORY] [--apply]`;

async function main() {
  const string = { type: "string" };
  const {
    values,
    positionals: [action, source, ...extra],
  } = parseArgs({
    allowPositionals: true,
    options: {
      project: string,
      name: string,
      "assembly-name": string,
      version: string,
      "server-project": string,
      "build-script": string,
      target: string,
      backup: string,
      apply: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
  if (values.help || !action) return console.log(usage);
  if (extra.length || (action === "import" ? !source : source !== undefined))
    throw new Error(usage);
  const allowed = new Set(["project"]);
  if (["init", "import"].includes(action))
    for (const key of ["name", "assembly-name", "version"]) allowed.add(key);
  if (action === "import") allowed.add("server-project").add("build-script");
  if (["inspect-deployment", "sync", "rollback"].includes(action)) allowed.add("target");
  if (["sync", "rollback"].includes(action)) allowed.add("apply");
  if (action === "rollback") allowed.add("backup");
  for (const [key, value] of Object.entries(values)) {
    if (!allowed.has(key) || value === "")
      throw new Error("Invalid option for " + action + ": --" + key);
  }
  const dir = resolve(
    values.project ?? (basename(process.cwd()) === ".fgc-middleware" ? "." : ".fgc-middleware"),
  );
  if (action === "init" || action === "import") return createProject(dir, source, values);
  if (["dev", "build", "test", "pack"].includes(action))
    return build(action, dir, await loadConfig(dir));
  if (["inspect-deployment", "sync", "rollback"].includes(action)) {
    return deploy(action, dir, await loadConfig(dir), {
      apply: values.apply === true,
      target: values.target,
      backup: values.backup,
    });
  }
  throw new Error(usage);
}

try {
  const result = await main();
  if (result !== undefined) console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
