import * as fs from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { hasBatch, definitions, context } from "./src/batch.mjs";
import { managed, pageAsset } from "./src/managed.mjs";
import { cellUrl, json, safe } from "./workspace.mjs";

export async function extension(ws, action, args, cell) {
  const string = { type: "string" };
  const { values: o } = parseArgs({
    args,
    options: {
      library: string,
      candidate: string,
      port: string,
      "expected-project": string,
      "replace-version": string,
      apply: { type: "boolean" },
    },
  });
  const id = o.library ?? "workbench-pages";
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(id)) throw Error("Expected --library <lowercase-id>");
  const dir = safe(ws.cell, "extensions/" + id);
  const spec = join(dir, "page-runtime.json");
  const catalog = safe(ws.cell, "extensions/assets.json");
  const { readExtensionAssets } = await import(cellUrl("extension-assets"));
  if (o.candidate && action !== "build") throw Error("--candidate is only valid for build");
  if (action === "init") {
    if (await cell(["init-page-runtime", "--project", dir]))
      throw Error("Failed to scaffold extension");
    const metadata = JSON.parse(fs.readFileSync(spec));
    if (id !== metadata.id) {
      metadata.id = id;
      metadata.globalName = "Fgc" + id.replace(/-/g, "_");
      metadata.name = id;
      fs.writeFileSync(spec, json(metadata));
    }
    return { dir, install: "npm install --prefix " + dir };
  }
  const batch = hasBatch(ws.cell) && definitions(ws.cell);
  const declared = batch?.extensions?.[id];
  if (action === "build") {
    if (declared || o.candidate || !fs.existsSync(spec)) {
      if (declared && Object.hasOwn(declared, "pages") && !o.candidate) {
        const ctx = await context(ws.cell, batch);
        return managed(ws.cell, pageAsset(ctx, id), undefined, ctx);
      }
      const asset = readExtensionAssets(ws.cell).find((row) => row.libraryId === id);
      if (asset?.ownership !== "managed") throw Error("No managed extension " + id);
      return managed(ws.cell, asset, o.candidate);
    }
    const metadata = JSON.parse(fs.readFileSync(spec));
    if (metadata.id !== id || !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(metadata.version))
      throw Error("Invalid extension id/version");
    const file = id + "-" + metadata.version + ".zip";
    const before = fs.existsSync(catalog) ? fs.readFileSync(catalog) : null;
    const manifest = before ? JSON.parse(before) : { assets: [] };
    const old = manifest.assets.find((a) => a.libraryId === id);
    if (old && (old.ownership !== "managed" || old.source !== id + "/build.mjs"))
      throw Error("Refusing to replace another extension source");
    const zip = safe(dir, file);
    const previous = fs.existsSync(zip) ? fs.readFileSync(zip) : null;
    if (previous && old?.zip !== id + "/" + file) throw Error("Unmanaged ZIP exists");
    try {
      execFileSync(process.execPath, ["build.mjs"], { cwd: dir, stdio: "inherit" });
      const sha256 = createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
      if (old?.version === metadata.version && old.sha256 !== sha256)
        throw Error("Content changed. Bump the extension version first.");
      const row = {
        libraryId: id,
        version: metadata.version,
        ownership: "managed",
        zip: id + "/" + file,
        source: id + "/build.mjs",
        sha256,
      };
      if (old) Object.assign(old, row);
      else manifest.assets.push(row);
      fs.writeFileSync(catalog, json(manifest));
      readExtensionAssets(ws.cell);
      return row;
    } catch (error) {
      if (previous) fs.writeFileSync(zip, previous);
      else fs.rmSync(zip, { force: true });
      if (before) fs.writeFileSync(catalog, before);
      else fs.rmSync(catalog, { force: true });
      throw error;
    }
  }
  if (action !== "publish") throw Error("Use extension init, build or publish");
  const asset = readExtensionAssets(ws.cell).find((a) => a.libraryId === id);
  if (asset?.ownership !== "managed") throw Error("Build the managed extension first");
  if (declared) {
    const result = await managed(ws.cell, asset);
    if (result.status !== "verified")
      throw Error("Register and review the new version before publishing");
  } else if (hasBatch(ws.cell) && !fs.existsSync(spec))
    throw Error("Declare the managed source before publishing");
  if (!o.apply) return { preview: true, asset };
  if (!o.port || !o["expected-project"])
    throw Error("Publication requires --port and --expected-project");
  const module = await import(pathToFileURL(resolve(ws.cell, o.port)).href);
  const port = module.port ?? module.default;
  const { sameDesignerProject } = await import(cellUrl("designer-path"));
  const check = async (clean = true) => {
    const status = await port.getProjectSaveStatus({});
    if (
      !sameDesignerProject(o["expected-project"], status.currentFilePath) ||
      (clean && status.containsUnsavedChanges !== false)
    )
      throw Error("Designer mismatch or pending changes");
    return status;
  };
  await check();
  const { restoreExtension } = await import(cellUrl("restore-extension"));
  const result = await restoreExtension(
    ws.cell,
    id,
    {
      getProjectSaveStatus: () => check(false),
      listFrontendLibraries: (input) => port.listFrontendLibraries(input),
      uploadFrontendLibrary: async (input) => {
        await check();
        return port.uploadFrontendLibrary(input);
      },
      saveProject: async (input) => {
        await check(false);
        return port.saveProject(input);
      },
    },
    o["replace-version"],
  );
  await check();
  return result;
}
