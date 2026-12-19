import { execFileSync } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { build } from "esbuild";

const { entries, ...metadata } = JSON.parse(await readFile("page-runtime.json", "utf8"));
const manifest = { ...metadata, schemaVersion: 1 };
const names = Object.keys(entries);
if (!names.length || names.some(name => !/^[A-Za-z][A-Za-z0-9_]*$/.test(name))) {
  throw new Error("Each entry needs a unique alphanumeric name starting with a letter.");
}
// The facade registers synchronously. Page modules and their extension dependencies
// are evaluated on first render, once the host has loaded the Cell's libraries.
const result = await build({
  stdin: {
    // Static require calls let esbuild share code without evaluating sibling
    // pages (and their extension dependencies) on the first render.
    contents: names.map((name, i) => "const page" + i + " = () => require('fgc-page:" + i + "').App; export {page" + i + " as " + name + "};").join("\n"),
    resolveDir: process.cwd(),
  },
  format: "iife", globalName: "compiledPages", platform: "browser",
  bundle: true, minify: true, write: false, outfile: "pages.js",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [{
    name: "host-react",
    setup(builder) {
      // Named re-exports keep the missing-App check at build time.
      builder.onResolve({ filter: /^fgc-page:\d+$/ }, ({ path }) => ({ path, namespace: "fgc-page" }));
      builder.onLoad({ filter: /.*/, namespace: "fgc-page" }, ({ path }) => ({
        contents: "export { App } from " + JSON.stringify(entries[names[Number(path.split(":")[1])]]),
        resolveDir: process.cwd(),
      }));
      builder.onResolve({ filter: /^react(?:-dom)?(?:\/|$)/ }, ({ path }) => {
        if (!["react", "react-dom", "react-dom/client"].includes(path)) {
          return { errors: [{ text: "Unsupported host React subpath: " + path }] };
        }
        return { path, namespace: "host-react" };
      });
      builder.onLoad({ filter: /.*/, namespace: "host-react" }, ({ path }) => ({
        contents: "module.exports = globalThis." + (path === "react" ? "React" : "ReactDOM"),
      }));
    },
  }],
});
const js = result.outputFiles.find(file => file.path.endsWith(".js")).text;
const css = result.outputFiles.find(file => file.path.endsWith(".css"))?.text ?? "";
const key = JSON.stringify(manifest.globalName);
const version = JSON.stringify(manifest.version);
const bundle = `(function () {
  const existing = globalThis[${key}];
  if (existing !== undefined) {
    if (existing.id === ${JSON.stringify(manifest.id)} && existing.version === ${version}) return;
    throw new Error("Page runtime global or version conflict");
  }
  let pages, style;
  globalThis[${key}] = Object.freeze({ id: ${JSON.stringify(manifest.id)}, version: ${version}, render(name, props) {
    if (!${JSON.stringify(names)}.includes(name)) throw new Error("Unknown page: " + name);
    if (!pages) {
      ${js}
      pages = compiledPages;
    }
    if (${Boolean(css)} && !style?.isConnected) {
      style = document.createElement("style");
      style.textContent = ${JSON.stringify(css)};
      document.head.appendChild(style);
    }
    const Page = pages[name]();
    if (!Page) throw new Error("Missing App export for " + name);
    return globalThis.React.createElement(Page, props);
  }});
})();`;
const declarations = "declare namespace " + manifest.globalName + " { function render(name: " +
  names.map(name => JSON.stringify(name)).join(" | ") + ", props: Record<string, unknown>): any; }\n";
await mkdir("dist", { recursive: true });
await Promise.all([
  writeFile("dist/bundle.js", bundle), writeFile("dist/types.d.ts", declarations),
  writeFile("dist/manifest.json", JSON.stringify(manifest, null, 2)),
]);
execFileSync(process.execPath, ["tooling/validate_package.mjs", "--dist", "dist"], { stdio: "inherit" });
execFileSync(process.execPath, ["tooling/pack_package.mjs", "--dist", "dist", "--out", resolve(manifest.id + "-" + manifest.version + ".zip")], { stdio: "inherit" });
await mkdir("adapters", { recursive: true });
for (const name of names) {
  await writeFile("adapters/" + name + ".cell.js", "function App(props) { return globalThis[" + key +
    "].render(" + JSON.stringify(name) + ", props); }\n");
}
