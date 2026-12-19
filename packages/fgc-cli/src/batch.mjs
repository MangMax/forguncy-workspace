import * as fs from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import { Script } from "node:vm";
import { safe, cellUrl } from "../workspace.mjs";

export const sha = (data) => createHash("sha256").update(data).digest("hex");
const read = (path) => fs.readFileSync(path, "utf8");
const load = (path) => JSON.parse(read(path));
const plain = (x) => x && typeof x === "object" && !Array.isArray(x);
const identifier = (s) => typeof s === "string" && /^[A-Za-z_$][\w$]*$/.test(s);
export const hasBatch = (root) => fs.existsSync(safe(root, "fgc.build.json"));
function check(ok, message) {
  if (!ok) throw Error(message);
}
export function definitions(root) {
  const spec = load(safe(root, "fgc.build.json"));
  for (const [name, value] of Object.entries(spec))
    if (name !== "schema") check(plain(value), "Expected object for " + name);
  for (const [name, paths] of Object.entries(spec.platforms ?? {})) {
    check(Array.isArray(paths) && paths.length, "Invalid platform " + name);
    for (const path of paths)
      check(
        relative(root, safe(root, path)).replaceAll("\\", "/") === path,
        "Use normalized platform paths",
      );
  }
  check(
    spec.schema === 1 && plain(spec.targets),
    "Expected schema 1 and targets in fgc.build.json",
  );
  for (const key of Object.keys(spec))
    check(
      [
        "schema",
        "targets",
        "profiles",
        "platforms",
        "libraries",
        "inline",
        "assets",
        "extensions",
      ].includes(key),
      "Unknown build field " + key,
    );
  return spec;
}
export function storeBytes(root, data, suffix) {
  const hash = sha(data);
  const file = ".fgc/artifacts/" + hash + suffix;
  const path = safe(root, file);
  fs.mkdirSync(dirname(path), { recursive: true });
  if (!fs.existsSync(path)) fs.writeFileSync(path, data, { flag: "wx" });
  check(sha(fs.readFileSync(path)) === hash, "Artifact readback mismatch " + file);
  return { file, sha256: hash, bytes: Buffer.byteLength(data) };
}
const suffix = cellUrl("cli").pathname.endsWith(".js") ? ".js" : ".ts";
const compiler = (key) =>
  import(new URL("../../cell-compiler/src/" + key + suffix, import.meta.url));
export async function context(root, spec) {
  const catalog = fs.existsSync(safe(root, "extensions/assets.json"))
    ? (await import(cellUrl("extension-assets"))).readExtensionAssets(root)
    : [];
  const libraries = new Map();
  for (const [id, ref] of Object.entries(spec.libraries ?? {})) {
    const row = catalog.find((a) => a.libraryId === id);
    check(
      row &&
        row.version === ref.version &&
        identifier(ref.global) &&
        (!row.globalName || row.globalName === ref.global),
      "Missing or incompatible extension " + id,
    );
    check(!libraries.has(ref.global), "Duplicate extension global " + ref.global);
    libraries.set(ref.global, row);
  }
  let workspace;
  if (fs.existsSync(safe(root, "pnpm-workspace.yaml"))) {
    const { loadPnpmWorkspaceGraph } = await compiler("workspace-graph");
    const { traceWorkspaceSourceClosure } = await compiler("workspace-source-audit");
    const { index } = await loadPnpmWorkspaceGraph({ root });
    workspace = { index, traceWorkspaceSourceClosure };
  }
  return {
    root,
    spec,
    catalog,
    libraries,
    workspace,
    require: createRequire(join(root, "package.json")),
    cache: new Map(),
  };
}
const host = {
  react: "module.exports=globalThis.React",
  "react-dom": "module.exports=globalThis.ReactDOM",
  "react-dom/client":
    "module.exports={createRoot:globalThis.ReactDOM.createRoot,hydrateRoot:globalThis.ReactDOM.hydrateRoot}",
  "react/jsx-runtime":
    "const r=globalThis.React;function jsx(t,p,k){return r.createElement(t,k===undefined?p:Object.assign({},p,{key:k}))}function jsxs(t,p,k){return r.createElement(t,k===undefined?p:Object.assign({},p,{key:k}),...p.children)}module.exports={jsx,jsxs,Fragment:r.Fragment}",
};
function externalCode(ctx, ref) {
  const row = ctx.libraries.get(ref.global);
  check(row, "Undeclared extension " + ref.global);
  let expr = "globalThis." + ref.global;
  if (ref.factory) {
    check(identifier(ref.factory), "Invalid extension factory");
    expr += "." + ref.factory + "()";
  }
  if (!ref.member) return "module.exports=" + expr;
  check(identifier(ref.member), "Invalid member");
  return "export const " + ref.member + "=" + expr + "." + ref.member;
}
export function profile(spec, item) {
  const base = item.profile ? spec.profiles?.[item.profile] : {};
  check(plain(base), "Unknown profile " + item.profile);
  return {
    ...base,
    ...item,
    select: { ...base.select, ...item.select },
    flags: { ...base.flags, ...item.flags },
    aliases: { ...base.aliases, ...item.aliases },
    imports: { ...base.imports, ...item.imports },
    css: [...(base.css ?? []), ...(item.css ?? [])],
  };
}
function validatePlatform(ctx, p, path) {
  const dirs = ctx.spec.platforms ?? {};
  if (Object.keys(dirs).length) check(Object.hasOwn(dirs, p), "Unknown platform " + p);
  for (const [platform, paths] of Object.entries(dirs))
    if (platform !== p && paths.some((x) => path === x || path.startsWith(x + "/")))
      throw Error("Cross-platform import " + path + " in " + p);
}
function verifyDependency(ctx, name) {
  const pin = ctx.spec.inline?.[name];
  check(typeof pin === "string" && pin.length > 0, "Unresolved dependency decision " + name);
  check(/^(?:@[\w.-]+\/)?[\w-][\w.-]*$/.test(name), "Invalid package " + name);
  const version = load(join(ctx.root, "node_modules", name, "package.json")).version;
  check(pin === version, "Stale dependency decision " + name + "@" + version);
}
export async function compile(ctx, item) {
  const { root, require } = ctx;
  const o = profile(ctx.spec, item);
  check(typeof o.entry === "string" && o.entry.length, "Missing source entry");
  const entry = safe(root, o.entry);
  check(
    /\.[cm]?[jt]sx?$/.test(entry) && fs.statSync(entry).isFile(),
    "Expected source file " + o.entry,
  );
  const es = await import("esbuild");
  const rules = new Map();
  const used = new Set(),
    sources = new Set();
  const selected = new Set();
  const cssCompiler = o.stylex ? require("@stylexjs/babel-plugin") : null;
  const normalize = (path) => relative(root, path).replaceAll("\\", "/");
  const adapter = {
    name: "fgc",
    setup(b) {
      b.onResolve({ filter: /.*/ }, (a) => {
        if (a.kind === "entry-point") return;
        const local = /^\.{1,2}\//.test(a.path);
        const key = local ? normalize(resolve(a.resolveDir, a.path)) : a.path;
        check(
          !/^(?:react-router(?:-dom)?)(?:\/|$)/.test(key),
          "Application routing belongs to Forguncy",
        );
        if (!local) {
          const id = a.path
            .split("/")
            .slice(0, a.path.startsWith("@") ? 2 : 1)
            .join("/");
          if (ctx.workspace?.index.byName.has(id)) {
            check(
              !Object.hasOwn(o.imports, key) && !Object.hasOwn(o.aliases, key),
              "Workspace package must remain source " + id,
            );
            sources.add(id);
            return;
          }
        }
        if (Object.hasOwn(o.aliases, key)) {
          check(local, "Only local source files can be aliased");
          return { path: safe(root, o.aliases[key]) };
        }
        if (Object.hasOwn(host, key)) return { path: key, namespace: "host" };
        if (Object.hasOwn(o.imports, key)) return { path: key, namespace: "extension" };
        if (!local && !a.importer.includes("node_modules")) {
          const id = a.path
            .split("/")
            .slice(0, a.path.startsWith("@") ? 2 : 1)
            .join("/");
          if (!used.has(id)) verifyDependency(ctx, id);
          used.add(id);
        }
      });
      b.onLoad({ filter: /.*/, namespace: "host" }, (a) => ({ contents: host[a.path] }));
      b.onLoad({ filter: /.*/, namespace: "extension" }, (a) => ({
        contents: externalCode(ctx, o.imports[a.path]),
      }));
      b.onLoad({ filter: /\.[cm]?[jt]sx?$/, namespace: "file" }, async ({ path }) => {
        const key = normalize(path);
        if (key.split("/").includes("node_modules")) return;
        safe(root, key);
        validatePlatform(ctx, o.platform, key);
        if (Object.hasOwn(o.select, key)) {
          check(/\.[jt]s$/.test(key), "Data modules require .ts or .js");
          const { selectData } = await compiler("select-data");
          const contents = selectData(read(path), o.select[key]);
          selected.add(key);
          return { contents, loader: key.endsWith(".ts") ? "ts" : "js" };
        }
        if (!cssCompiler || !/\.[jt]sx?$/.test(path)) return;
        if (!ctx.cache.has(path)) {
          const result = await require("@babel/core").transformFileAsync(path, {
            babelrc: false,
            configFile: false,
            presets: [
              require.resolve("@babel/preset-typescript"),
              [
                require.resolve("@babel/preset-react"),
                { runtime: "automatic", development: false },
              ],
            ],
            plugins: [
              [cssCompiler, { dev: false, runtimeInjection: false, genConditionalClasses: true }],
            ],
          });
          ctx.cache.set(path, { code: result.code, rules: result.metadata.stylex ?? [] });
        }
        const value = ctx.cache.get(path);
        rules.set(key, value.rules);
        return { contents: value.code, loader: "js" };
      });
    },
  };
  const member = o.export ?? "App";
  check(identifier(member), "Invalid export name");
  const flags = {};
  for (const [name, value] of Object.entries(o.flags)) {
    check(
      /^[A-Z][A-Z0-9_]{0,63}$/.test(name) && typeof value === "boolean",
      "Invalid boolean feature flag " + name,
    );
    flags["__FGC_" + name + "__"] = String(value);
  }
  const result = await es.build({
    absWorkingDir: root,
    stdin: {
      resolveDir: root,
      contents: "export {" + member + "} from " + JSON.stringify("./" + normalize(entry)),
    },
    bundle: true,
    platform: "browser",
    format: "iife",
    globalName: "entry",
    jsx: "automatic",
    target: "es2020",
    supported: { "template-literal": false },
    charset: "utf8",
    write: false,
    outdir: "out",
    minify: true,
    metafile: true,
    logLevel: "silent",
    legalComments: "inline",
    plugins: [adapter],
    define: { ...flags, "process.env.NODE_ENV": '"production"' },
  });
  for (const key of Object.keys(o.select)) check(selected.has(key), "Unused data selection " + key);
  const closure = ctx.workspace?.traceWorkspaceSourceClosure(ctx.workspace.index, [...sources]);
  check(
    !closure?.cycles.length,
    "Circular workspace dependency " + JSON.stringify(closure?.cycles),
  );
  const live = Object.values(result.metafile.outputs).flatMap((out) =>
    Object.entries(out.inputs)
      .filter(([, v]) => v.bytesInOutput)
      .map(([name]) => name),
  );
  check(
    !live.some((x) =>
      /(^|\/)node_modules\/(react|react-dom|react-router|react-router-dom)\//.test(x),
    ),
    "Host runtime or application router bundled",
  );
  for (const input of Object.keys(result.metafile.inputs)) {
    if (/^(host:|extension:|<stdin>)/.test(input) || input.split("/").includes("node_modules"))
      continue;
    safe(root, input);
    validatePlatform(ctx, o.platform, input);
  }
  const styles = o.css.map((file) => {
    const path = safe(root, file);
    validatePlatform(ctx, o.platform, normalize(path));
    return read(path);
  });
  if (cssCompiler)
    styles.push(
      cssCompiler.processStylexRules([...new Set(live)].sort().flatMap((k) => rules.get(k) ?? [])),
    );
  for (const file of result.outputFiles) if (file.path.endsWith(".css")) styles.push(file.text);
  const css = (
    await es.transform(styles.join("\n"), { loader: "css", minify: true, charset: "utf8" })
  ).code;
  const js = result.outputFiles.find((f) => f.path.endsWith(".js")).text;
  const refs = [...ctx.libraries]
    .filter(([g]) => new RegExp("\\bglobalThis\\." + g.replaceAll("$", "\\$") + "\\b").test(js))
    .map(([, row]) => ({ libraryId: row.libraryId, version: row.version }));
  for (const id of o.requires ?? []) {
    const row = [...ctx.libraries.values()].find((r) => r.libraryId === id);
    check(row, "Missing required reference " + id);
    if (!refs.some((ref) => ref.libraryId === id))
      refs.push({ libraryId: id, version: row.version });
  }
  return {
    js,
    css,
    member,
    refs,
    workspace: closure?.packages ?? [],
    inline: [...used].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  };
}
export function extensionEntry(ctx, item) {
  const { library, page } = item;
  check(
    !item.entry && typeof page === "string" && /^[\w.-]+$/.test(page),
    "Invalid extension page",
  );
  const ids = new Set([...(item.requires ?? []), library]);
  const frontendLibraries = [...ids].map((id) => {
    const row = [...ctx.libraries.values()].find((r) => r.libraryId === id);
    check(row, "Missing required reference " + id);
    return { libraryId: id, version: row.version };
  });
  const name = ctx.spec.libraries[library].global;
  const code = "function App(props) { return " + name + ".render('" + page + "', props) }\n";
  new Script(code);
  const cap = item.maxBytes ?? 131072;
  check(
    Number.isSafeInteger(cap) && Buffer.byteLength(code) <= cap,
    "Extension entry exceeds byte budget",
  );
  return { code, frontendLibraries };
}
export async function renderCell(ctx, item, onCompiled) {
  if (item.kind === "extension") {
    const { code, frontendLibraries } = extensionEntry(ctx, item);
    return { ...storeBytes(ctx.root, code, ".js"), frontendLibraries, inline: [], workspace: [] };
  }
  const compiled = await compile(ctx, item);
  const { js, css, member, refs, inline, workspace } = compiled;
  onCompiled?.(sha(JSON.stringify([js, css, member])));
  const options = profile(ctx.spec, item);
  const code = await cellCode(compiled, JSON.stringify(options.props ?? {}));
  const cap = options.maxBytes ?? 131072;
  check(
    Number.isSafeInteger(cap) && cap > 0 && Buffer.byteLength(code) <= cap,
    "Cell exceeds byte budget " + cap + " (" + Buffer.byteLength(code) + ")",
  );
  return { ...storeBytes(ctx.root, code, ".js"), frontendLibraries: refs, inline, workspace };
}

// The same component runs in a Cell or a precompiled factory. State and style
// cleanup belong to each mount, even when the component definition is shared.
export async function cellCode({ js, css, member }, props, define = {}) {
  const style = css
    ? 'React.useLayoutEffect(()=>{const id="fgc-' +
      sha(css).slice(0, 20) +
      '";let style=document.getElementById(id);if(!style){style=document.createElement("style");style.id=id;style.textContent=' +
      JSON.stringify(css) +
      ";document.head.appendChild(style);style.fgcUsers=0}style.fgcUsers++;return ()=>{if(--style.fgcUsers===0)style.remove()}},[]);"
    : "";
  const body =
    "function App(props){const [view]=React.useState(()=>{" +
    js +
    "\nreturn entry});" +
    style +
    "return React.createElement(view." +
    member +
    ",Object.assign({},props," +
    props +
    "))}";
  let code = (
    await (
      await import("esbuild")
    ).transform(body, {
      define,
      target: "es2020",
      charset: "utf8",
      supported: { "template-literal": false },
      minifyWhitespace: true,
    })
  ).code.replace(/\x60/g, "\\x60");
  // Escape the dollar in a regexp escape-helper character class. It is not a template expression.
  code = code.replaceAll("^$\u007b}", "^\\x24{}");
  const unsafe =
    /__DIGEST__|\$\{|\beval\(|new Function\(|document\.currentScript|\/page\.js\b|<\/script|\bimport\s*\(/i.exec(
      code,
    );
  check(!unsafe, "Unsafe or unresolved inline code " + unsafe?.[0]);
  new Script(code);
  return code;
}
