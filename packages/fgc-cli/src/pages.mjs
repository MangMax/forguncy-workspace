import { Script } from "node:vm";
import { pathToFileURL } from "node:url";
import { cellCode, compile, extensionEntry, profile, storeBytes } from "./batch.mjs";
import { safe } from "../workspace.mjs";

// Let esbuild distinguish free variables from strings, object keys and imports.
const locals = ["useDataSource", "DataSourceCompareType", "DataSourceRelationType", "antd", "dayjs"];
const markers = Object.fromEntries(locals.map(name => [name, "__fgcMissingHost_" + name]));

// Build a candidate side by side with the original Cells. The caller still
// verifies the ZIP and rejects identity changes or same-version replacements.
export async function pageBundle(ctx, manifest, pages) {
  const { id, version, globalName } = manifest;
  if (!pages || typeof pages !== "object" || Array.isArray(pages) || !Object.keys(pages).length)
    throw Error("Expected pages mapping page names to target ids");
  if (typeof globalName !== "string" || !/^[A-Za-z_$][\w$]*$/.test(globalName) || ["App", "props", "entry"].includes(globalName))
    throw Error("Invalid page runtime global");
  for (const [targetId, item] of Object.entries(ctx.spec.targets)) {
    if (item?.kind === "extension" && item.library === id && pages[item.page] !== targetId)
      throw Error("Missing page mapping for " + targetId);
  }
  for (const row of ctx.catalog) {
    if (row.libraryId !== id && row.globalName === globalName) throw Error("Global already in use");
  }
  for (const [other, recipe] of Object.entries(ctx.spec.extensions)) {
    if (other !== id && recipe?.pages && recipe.global === globalName) throw Error("Global already in use");
  }
  if (ctx.libraries.has(globalName) && ctx.libraries.get(globalName).libraryId !== id)
    throw Error("Global already in use");
  const config = (await import(pathToFileURL(safe(ctx.root, "forguncy.config.mjs")).href)).default;
  const candidate = {
    spec: { libraries: { [id]: { global: globalName } } },
    libraries: new Map(ctx.libraries).set(globalName, { libraryId: id, version }),
  };
  const platforms = new Set();
  const targets = new Set();
  const factories = new Map();
  const entries = [];
  const adapters = [];
  for (const [name, targetId] of Object.entries(pages)) {
    if (!/^[\w.-]+$/.test(name) || typeof targetId !== "string" || !Object.hasOwn(ctx.spec.targets, targetId))
      throw Error("Invalid page or target " + name);
    const target = config.cells?.[targetId]?.target;
    if (!target?.pageName?.trim() || !/^[A-Z]+[1-9]\d*$/i.test(target.cell))
      throw Error("Invalid target mapping " + targetId);
    const key = JSON.stringify([target.pageName, target.cell]).toLowerCase();
    if (targets.has(key)) throw Error("Duplicate page and cell " + targetId);
    targets.add(key);
    const item = ctx.spec.targets[targetId];
    const switched = item.kind === "extension" && item.library === id && item.page === name;
    if (!switched && !["source", "shared"].includes(item.kind)) throw Error("Not a source target " + targetId);
    const source = switched ? item.runtime : item;
    if (!source?.entry || source.adapter) throw Error("Expected a source entry for " + targetId);
    const options = profile(ctx.spec, source);
    platforms.add(options.platform);
    if (platforms.size > 1) throw Error("Use separate page runtimes for different platforms");
    const compiled = await compile(ctx, source);
    const requires = compiled.refs.map(ref => ref.libraryId);
    if (requires.includes(id)) throw Error("Extension cannot depend on itself");
    if (switched && ctx.libraries.get(globalName)?.libraryId !== id)
      throw Error("Register the runtime before switching " + targetId);
    if (switched && requires.some(ref => !item.requires?.includes(ref)))
      throw Error("Missing frontend library on switched target " + targetId);
    const code = await cellCode(compiled, "__fgcDefaults()", markers);
    const local = locals.find(name => code.includes(markers[name]));
    if (local) throw Error(targetId + " needs a host adapter for " + local);
    if (!factories.has(code)) factories.set(code, factories.size);
    entries.push("[" + JSON.stringify(name) + ",factories[" + factories.get(code) +
      "](() => (" + JSON.stringify(options.props ?? {}) + "))]");
    const declaration = { kind: "extension", library: id, page: name, requires };
    const adapter = extensionEntry(candidate, {
      ...declaration, maxBytes: switched ? item.maxBytes : options.maxBytes,
    });
    adapters.push({
      id: targetId, target, declaration,
      artifact: { ...storeBytes(ctx.root, adapter.code, ".js"), frontendLibraries: adapter.frontendLibraries },
    });
  }
  const functions = [...factories.keys()].map(code => "__fgcDefaults => " + code).join(",\n");
  const bundle = `((factories) => {
    const id=${JSON.stringify(id)}, version=${JSON.stringify(version)}, key=${JSON.stringify(globalName)};
    const existing=globalThis[key];
    if (existing !== undefined) {
      if (existing?.id === id && existing.version === version && typeof existing.render === "function") return;
      throw Error("Page runtime conflict " + key);
    }
    const pages=new Map([${entries.join(",\n")}]);
    globalThis[key]=Object.freeze({ id,version,render(name, props) {
      if (!pages.has(name)) throw Error("Unknown page " + name);
      return globalThis.React.createElement(pages.get(name), props);
    }});
  })([${functions}]);`;
  new Script(bundle);
  const names = Object.keys(pages).map(name => JSON.stringify(name)).join(" | ");
  const types = `declare namespace ${globalName} { function render(name: ${names}, props: Record<string, unknown>): any; }\n`;
  return { bundle, types, adapters, implementations: factories.size };
}
