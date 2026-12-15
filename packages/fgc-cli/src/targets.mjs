import * as fs from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { safe, json } from "../workspace.mjs";
import { definitions, context, renderCell, sha, storeBytes } from "./batch.mjs";

export function auditAssets(root, spec, ids) {
  return Object.entries(spec.assets ?? {}).map(([id, asset]) => {
    try {
      if (asset.status === "retired") {
        if (
          !asset.reason?.trim() ||
          !Array.isArray(asset.replacedBy) ||
          !asset.replacedBy.length ||
          asset.replacedBy.some((key) => !ids.has(key))
        )
          throw Error("Missing inline replacement evidence");
        return { id, status: "retired", reason: asset.reason };
      }
      if (asset.manifest && asset.status === "active") {
        if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw Error("Invalid asset id");
        const data = JSON.parse(fs.readFileSync(safe(root, asset.manifest), "utf8"));
        if (
          !data.version ||
          data.version !== asset.version ||
          !/^\d+(\.\d+){2}$/.test(data.version)
        )
          throw Error("Asset version mismatch");
        const dir = safe(dirname(root), "UserFile/fgc-cell/assets/" + id + "/" + data.version);
        if (!data.files?.length) throw Error("Empty asset manifest");
        const seen = new Set();
        for (const file of data.files) {
          if (seen.has(file.path) || sha(fs.readFileSync(safe(dir, file.path))) !== file.sha256)
            throw Error("Duplicate or changed asset " + file.path);
          seen.add(file.path);
        }
        return { id, status: "verified", files: seen.size, version: data.version };
      }
      if (asset.status !== "active" || !asset.files?.length)
        throw Error("Declare active files or retired replacements");
      if (asset.root !== undefined && asset.root !== "UserFile") throw Error("Invalid asset root");
      const directory = asset.root === "UserFile" ? safe(dirname(root), "UserFile") : root;
      for (const file of asset.files) {
        const bytes = fs.readFileSync(safe(directory, file.path));
        if (sha(bytes) !== file.sha256) throw Error("Digest mismatch " + file.path);
      }
      return { id, status: "verified", files: asset.files.length };
    } catch (e) {
      return { id, status: "rejected", reason: e.message };
    }
  });
}
export async function buildTargets(root, args) {
  const { values } = parseArgs({ args, options: { json: { type: "boolean" } } });
  const spec = definitions(root);
  const config = (await import(pathToFileURL(safe(root, "forguncy.config.mjs")).href)).default;
  if (!config?.cells || !Object.keys(config.cells).length)
    throw Error("Missing configured targets");
  const ctx = await context(root, spec);
  const cells = [],
    seen = new Set(),
    built = new Set();
  for (const id of new Set([...Object.keys(config.cells), ...Object.keys(spec.targets)])) {
    const { target } = config.cells[id] ?? {};
    const item = Object.hasOwn(spec.targets, id) ? spec.targets[id] : null;
    try {
      if (!target?.pageName?.trim() || !/^[A-Z]+[1-9]\d*$/i.test(target.cell))
        throw Error("Invalid target mapping");
      const key = JSON.stringify([target.pageName, target.cell]).toLowerCase();
      if (seen.has(key)) throw Error("Duplicate page and cell");
      seen.add(key);
      if (item?.kind === "registered") {
        if (!item.reason?.trim() || item.entry)
          throw Error("Registration requires a reason and no entry");
        cells.push({ id, target, status: "registered", reason: item.reason });
        continue;
      }
      if (!["source", "shared", "extension"].includes(item?.kind))
        throw Error("Missing explicit source, shared, extension or registered declaration");
      const artifact = await renderCell(ctx, item);
      cells.push({ id, target, status: "compiled", kind: item.kind, artifact });
      built.add(id);
    } catch (e) {
      cells.push({ id, target, status: "rejected", reason: e.message });
    }
  }
  const assets = auditAssets(root, spec, built);
  const rejected = [...cells, ...assets].filter((row) => row.status === "rejected").length;
  const report = {
    schema: 1,
    ok: !rejected,
    compiled: built.size,
    registered: cells.filter((row) => row.status === "registered").length,
    rejected,
    cells,
    assets,
  };
  const manifest = storeBytes(root, json(report), ".json");
  if (values.json) console.log(json({ ...report, manifest }));
  else {
    for (const row of [...cells, ...assets])
      console.log(row.id, row.status, row.reason ?? row.artifact?.file ?? "");
    console.log(
      "compiled",
      report.compiled,
      "registered",
      report.registered,
      "rejected",
      rejected,
      "manifest",
      manifest.file,
    );
  }
  if (rejected) process.exitCode = 1;
}
