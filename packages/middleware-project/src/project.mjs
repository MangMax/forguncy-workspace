import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  copyFile,
  cp,
  lstat,
  rmdir,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  matchesGlob,
  relative,
  resolve,
  sep,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const configFile = "forguncy.config.mjs";
const template = fileURLToPath(new URL("../template/", import.meta.url));
const ignore = [
  ".git",
  ".vs",
  ".fgc-middleware",
  ".fgc",
  ".ruff_cache",
  ".venv",
  "__pycache__",
  "node_modules",
  "bin",
  "obj",
  "artifacts",
  "backups",
  "publish",
  "dist",
  "customapi",
  "*.log",
  "*.user",
  "*.suo",
  "*.http",
  "*.zip",
  "*.7z",
  "*.tar",
  "*.gz",
  "*.nupkg",
  "*.dll",
  "*.exe",
  "*.pdb",
  "*.deps.json",
  "*.runtimeconfig.json",
  "*.pubxml",
  ".env*",
  "*.env",
  "*.pfx",
  "*.p12",
  "*.key",
  "*.pem",
  "*.snk",
  "*.jks",
  "*.ppk",
  "*.pkcs8",
  "*.pvk",
  "id_ecdsa*",
  "id_dsa*",
  "id_rsa*",
  ".ssh",
  "keys",
  "DataProtection-Keys",
  "*.publishsettings",
  "*.bak",
  "*.tgz",
  "*.sha256",
  "*-middleware.*.json",
  "middleware.*.json",
  "secrets.*",
  "*.secrets.*",
  "id_ed25519*",
  "secrets",
  ".secrets",
  "*secret*.json",
  "*credential*.json",
  "*key*.json",
  "key-*.xml",
  "appsettings*.json",
  "middleware.json",
  "*-middleware.json",
  "*.local.json",
  ".npmrc",
  "nuget.config",
];

function excluded(name) {
  return ignore.some((pattern) => matchesGlob(name.toLowerCase(), pattern.toLowerCase()));
}

function inside(root, file) {
  const path = relative(root, file);
  return path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path);
}

function localFile(dir, path, suffix) {
  if (
    typeof path !== "string" ||
    isAbsolute(path) ||
    !path.toLowerCase().endsWith(suffix) ||
    !inside(dir, resolve(dir, path))
  ) {
    throw new Error("Expected a relative " + suffix + " path inside project: " + path);
  }
  return resolve(dir, path);
}

function validate(dir, config) {
  if (typeof config?.name !== "string" || !config.name.trim()) throw new Error("Missing name");
  const { assemblyName, version, serverProject, buildScript, testProject } = config;
  if (
    typeof assemblyName !== "string" ||
    !/^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(assemblyName) ||
    /\.dll$|\.$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(assemblyName)
  )
    throw new Error("Invalid assemblyName (omit .dll)");
  if (
    typeof version !== "string" ||
    !/^\d+(\.\d+){3}$/.test(version) ||
    version.split(".").some((n) => Number(n) > 65534)
  )
    throw new Error("Expected four-part assembly version");
  localFile(dir, serverProject, ".csproj");
  if (buildScript !== undefined) localFile(dir, buildScript, ".ps1");
  if (testProject !== undefined) localFile(dir, testProject, ".csproj");
  return config;
}

export async function loadConfig(dir) {
  const module = await import(pathToFileURL(join(dir, configFile)).href);
  return validate(dir, module.default);
}

function run(cwd, command, args, capture = false) {
  const result = spawnSync(command, args, {
    cwd,
    stdio: capture ? "pipe" : "inherit",
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(
      command +
        " failed (" +
        (result.signal ?? result.status) +
        ") " +
        (result.stderr || result.stdout || ""),
    );
  return result.stdout;
}

async function findProjects(dir) {
  const projects = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory() && !excluded(entry.name)) projects.push(...(await findProjects(path)));
    if (entry.isFile() && /\.csproj$/i.test(entry.name)) projects.push(path);
  }
  return projects;
}

async function importSource(dir, source, options) {
  const path = resolve(source);
  const folder = (await stat(path)).isDirectory();
  const root = folder ? path : dirname(path);
  if (inside(root, dir) || inside(dir, root))
    throw new Error("Source and destination must be separate directories");
  const projects = folder && !options["server-project"] ? await findProjects(root) : [];
  const project = folder
    ? (options["server-project"] ??
      (projects.length === 1 ? relative(root, projects[0]) : undefined))
    : basename(path);
  if (!project)
    throw new Error("Select a .csproj with --server-project relative to the source directory");
  const server = localFile(root, project, ".csproj");
  const script = options["build-script"];
  if (script) await stat(localFile(root, script, ".ps1"));
  await cp(root, dir, {
    recursive: true,
    filter: async (file) => {
      if (file === root) return true;
      if (excluded(basename(file))) return false;
      const info = await lstat(file);
      if (info.isSymbolicLink()) throw new Error("Cannot import symbolic link: " + file);
      if (
        info.isFile() &&
        info.size <= 1024 * 1024 &&
        /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/.test(await readFile(file, "latin1"))
      )
        return false;
      return true;
    },
  });
  const serverProject = relative(root, server).split(sep).join("/");
  const properties = JSON.parse(
    run(
      dir,
      "dotnet",
      ["msbuild", serverProject, "-nologo", "-getProperty:AssemblyName,AssemblyVersion,Version"],
      true,
    ),
  ).Properties;
  const version = (properties.AssemblyVersion || properties.Version).split(/[-+]/)[0].split(".");
  while (version.length < 4) version.push("0");
  const assemblyName = options["assembly-name"] ?? properties.AssemblyName;
  return {
    name: options.name ?? assemblyName,
    serverProject,
    assemblyName,
    version: options.version ?? version.join("."),
    buildScript: script,
  };
}

async function scaffold(dir, options) {
  const assemblyName = options["assembly-name"] ?? options.name ?? "MyMiddleware.Server";
  const config = validate(dir, {
    name: options.name ?? assemblyName,
    assemblyName,
    version: options.version ?? "1.0.0.0",
    serverProject: "Server/Server.csproj",
    testProject: "Tests/Tests.csproj",
  });
  await cp(template, dir, { recursive: true });
  for (const file of ["Server/Server.csproj", "Server/Injector.cs"]) {
    const path = join(dir, file);
    const content = await readFile(path, "utf8");
    await writeFile(
      path,
      content.replaceAll("__ASSEMBLY__", assemblyName).replace("__ID__", randomUUID()),
    );
  }

  return config;
}

export async function createProject(dir, source, options) {
  if (existsSync(dir) && (await readdir(dir)).length)
    throw new Error("Project directory is not empty: " + dir);
  await mkdir(dirname(dir), { recursive: true });
  const stage = await mkdtemp(dir + "-");
  try {
    const config = source
      ? await importSource(stage, source, options)
      : await scaffold(stage, options);
    validate(stage, config);
    await stat(resolve(stage, config.serverProject));
    if (config.buildScript) await stat(resolve(stage, config.buildScript));
    await writeFile(join(stage, ".gitignore"), "\n" + ignore.join("\n") + "\n", { flag: "a" });
    await writeFile(
      join(stage, configFile),
      "export default " + JSON.stringify(config, null, 2) + ";\n",
      { flag: "wx" },
    );
    if (existsSync(dir)) await rmdir(dir);
    await rename(stage, dir);
    return config;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

export async function build(action, dir, config) {
  const { serverProject, buildScript, assemblyName, version, testProject } = config;
  const release = ["-c", "Release", "-p:Version=" + version, "-p:AssemblyVersion=" + version];
  if (buildScript) {
    run(dir, "pwsh", ["-NoProfile", "-File", resolve(dir, buildScript), action]);
  } else if (action === "dev") {
    run(dir, "dotnet", ["watch", "--project", serverProject, "--no-hot-reload", "build"]);
  } else if (action === "test") {
    if (!testProject)
      throw new Error(
        "No testProject configured. Set an executable testProject or provide a buildScript for test.",
      );
    run(dir, "dotnet", ["run", "--project", testProject, ...release]);
  } else {
    run(dir, "dotnet", ["build", serverProject, ...release]);
  }
  if (action !== "build" && action !== "pack") return;
  const file = assemblyName + ".dll";
  const output = join(dir, "artifacts");
  await mkdir(output, { recursive: true });
  const dll = join(output, file);
  await copyFile(join(dir, dirname(serverProject), "bin/Release/net8.0", file), dll);
  if (action === "pack" && !buildScript) {
    const zip = join(output, assemblyName + "-" + version + ".zip");
    run(output, "pwsh", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Compress-Archive -LiteralPath '" +
        file +
        "' -DestinationPath '" +
        basename(zip) +
        "' -Force -ErrorAction Stop",
    ]);
    return { dll, zip };
  }
  return { dll };
}
