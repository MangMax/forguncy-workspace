import * as fs from "node:fs";
import { basename, dirname, relative } from "node:path";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Script } from "node:vm";
import { safe, cellUrl } from "../workspace.mjs";
import { pageBundle } from "./pages.mjs";
import { hasBatch, definitions, context, compile, sha, storeBytes } from "./batch.mjs";

async function fromDirectory(root, dir) {
  const { specialistFiles } = await import(cellUrl("skill-files"));
  const script = (await specialistFiles())[
    "skills/forguncy-frontend-library/scripts/pack_package.mjs"
  ];
  const tmp = fs.mkdtempSync(join(tmpdir(), "fgc-pack-"));
  try {
    const pack = join(tmp, "pack.mjs"),
      out = join(tmp, "candidate.zip");
    fs.writeFileSync(pack, Buffer.from(script, "base64"));
    for (const file of ["manifest.json", "bundle.js", "types.d.ts"]) {
      const input = safe(root, dir + "/" + file);
      if (!fs.statSync(input).isFile() || fs.statSync(input).size > 16 * 1024 * 1024)
        throw Error("Invalid extension input " + file);
      fs.copyFileSync(input, join(tmp, file));
    }
    new Script(fs.readFileSync(join(tmp, "bundle.js"), "utf8"));
    execFileSync(process.execPath, [pack, "--dist", tmp, "--out", out], { cwd: tmp });
    return fs.readFileSync(out);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
export function pageAsset(ctx, id) {
  if (!/^[a-z][a-z0-9-]{0,62}$/.test(id)) throw Error("Invalid page runtime id " + id);
  const existing = ctx.catalog.find(row => row.libraryId.toLowerCase() === id);
  if (existing && (existing.ownership !== "managed" || existing.libraryId !== id))
    throw Error("Cannot replace another extension " + id);
  return existing ?? { libraryId: id, globalName: ctx.spec.extensions[id].global };
}

export async function managed(root, asset, candidate, ctx) {
  const { verifyZip, packExtensionCandidate, exactExtensionVersion } = await import(cellUrl("extension-assets"));
  const spec = ctx?.spec ?? (hasBatch(root) ? definitions(root) : null);
  const recipe = spec?.extensions?.[asset.libraryId];
  let bytes;
  let details;
  let version = asset.version;
  if (candidate) {
    const path = safe(root, candidate);
    if (!path.endsWith(".zip") || fs.statSync(path).size > 16 * 1024 * 1024)
      throw Error("Expected a project-relative candidate ZIP under 16 MiB");
    if (!relative(safe(root, "extensions"), path).startsWith(".."))
      throw Error("Candidate must be outside the registered extensions directory");
    bytes = fs.readFileSync(path);
  } else if (recipe && Object.hasOwn(recipe, "pages")) {
    if (recipe.directory || recipe.entry) throw Error("Choose one extension input");
    version = recipe.version;
    if (typeof version !== "string" || !exactExtensionVersion.test(version))
      throw Error("Expected exact extension version");
    const id = asset.libraryId;
    const globalName = recipe.global ?? asset.globalName;
    const manifest = { schemaVersion: 1, id, globalName, version, name: recipe.name ?? id, description: recipe.description ?? id };
    const { bundle, types, adapters, implementations } = await pageBundle(ctx ?? await context(root, spec), manifest, recipe.pages);
    bytes = packExtensionCandidate(manifest, bundle, types);
    details = { adapters, implementations, bundleBytes: Buffer.byteLength(bundle) };
  } else if (recipe?.directory) {
    if (recipe.entry) throw Error("Choose one extension input");
    version = recipe.version;
    if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version))
      throw Error("Expected exact extension version");
    bytes = await fromDirectory(root, recipe.directory);
  } else if (recipe) {
    const ctx = await context(root, spec);
    const { js, css, member, refs } = await compile(ctx, recipe);
    if (refs.some((ref) => ref.libraryId === asset.libraryId))
      throw Error("Extension cannot depend on itself");
    version = recipe.version;
    if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version))
      throw Error("Expected exact extension version");
    const id = asset.libraryId,
      globalName = asset.globalName;
    const manifest = {
      schemaVersion: 1,
      id,
      globalName,
      name: recipe.name ?? id,
      description: recipe.description ?? id,
      version,
    };
    const bundle =
      "(()=>{const key=" +
      JSON.stringify(globalName) +
      ",version=" +
      JSON.stringify(version) +
      ';if(globalThis[key]){if(globalThis[key].version!==version)throw Error(key+" version conflict");return}let initialized;function load(){if(initialized)return initialized;' +
      js +
      '\nconst style=document.createElement("style");style.textContent=' +
      JSON.stringify(css) +
      ";document.head.appendChild(style);return initialized=entry." +
      member +
      "}globalThis[key]=Object.freeze({id:" +
      JSON.stringify(id) +
      ',version,render(name,props){if(name!=="page")throw Error("Unknown page");return globalThis.React.createElement(load(),props)}})})();';
    new Script(bundle);
    bytes = packExtensionCandidate(
      manifest,
      bundle,
      "declare namespace " +
        globalName +
        ' { function render(name: "page", props: Record<string, unknown>): any; }\n',
    );
  } else {
    throw Error(
      "Managed source " +
        asset.source +
        " needs an extensions declaration in fgc.build.json or --candidate <project-relative.zip>. No script executed.",
    );
  }
  const digest = sha(bytes);
  const artifact = storeBytes(root, bytes, ".zip");
  const path = safe(root, artifact.file);
  const meta = verifyZip(dirname(path), basename(path), digest, asset.libraryId, version);
  if (meta.globalName !== asset.globalName) throw Error("Extension global identity changed");
  if (version === asset.version && digest !== asset.sha256) {
    throw Error(
      "Version collision " +
        asset.libraryId +
        "@" +
        version +
        ": " +
        (meta.bundleIntegrity === asset.bundleIntegrity ? "archive differs" : "bundle.js differs") +
        ". Registered ZIP preserved. Review " +
        artifact.file +
        " and bump the version.",
    );
  }
  return {
    input: candidate ? "archive" : details ? "pages" : recipe.directory ? "directory" : "source",
    ...details,
    libraryId: asset.libraryId,
    version,
    status: version === asset.version ? "verified" : "candidate",
    artifact,
    registeredSha256: asset.sha256,
  };
}
