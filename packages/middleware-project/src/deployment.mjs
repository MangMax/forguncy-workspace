import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");

async function stat(file) {
  try {
    return await lstat(file);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return null;
  }
}

function absolute(value) {
  if (typeof value !== "string" || !path.isAbsolute(value) ||
      /^(?:[\\/]{2})/.test(value) || /(^|[\\/])\.\.([\\/]|$)/.test(value) ||
      (process.platform === "win32" && (!/^[a-z]:[\\/]/i.test(value) || /:|[. ]([\\/]|$)/.test(value.slice(2))))) {
    throw new Error(`Expected a safe absolute local path: ${value}`);
  }
  return path.resolve(value);
}

async function directory(dir, optional = false) {
  const parent = path.dirname(dir);
  if (parent !== dir) await directory(parent);
  const info = await stat(dir);
  if (!info && optional) return false;
  if (!info?.isDirectory() || info.isSymbolicLink()) throw new Error(`Missing or unsafe directory: ${dir}`);
  return true;
}

async function snapshot(file) {
  const info = await stat(file);
  if (!info) return { bytes: null, hash: null };
  if (!info.isFile() || info.nlink !== 1) throw new Error(`Unsafe file or link: ${file}`);
  const bytes = await readFile(file);
  return { bytes, hash: sha256(bytes) };
}

async function verifiedWrite(file, bytes) {
  await writeFile(file, bytes, { flag: "wx" });
  if ((await snapshot(file)).hash !== sha256(bytes)) throw new Error(`Verification failed: ${file}`);
}

function outside(parent, child) {
  const relative = path.relative(parent, child);
  return path.isAbsolute(relative) || relative === ".." || relative.startsWith(".." + path.sep);
}

export function workspaceMiddleware(project) {
  return path.basename(project) === "middleware" && path.basename(path.dirname(project)) === ".fgc";
}

export function applicationRoot(project) {
  return workspaceMiddleware(project) ? path.dirname(path.dirname(project)) : path.dirname(project);
}

async function checkTarget(project, target) {
  if (path.dirname(target) === target || !outside(project, target) || !outside(target, project)) {
    throw new Error("Target must be outside .fgc-middleware and cannot contain it");
  }
  const exists = await directory(target, true);
  for (let dir = target; ; dir = path.dirname(dir)) {
    if ([".fgc-middleware", ".fgc"].includes(path.basename(dir).toLowerCase())) throw new Error("Unsafe middleware target");
    const owner = path.join(dir, ".fgc-middleware");
    const nested = path.join(dir, ".fgc", "middleware");
    if (!path.relative(dir, applicationRoot(project))) break;
    if (await stat(nested)) throw new Error(`Target belongs to another project: ${nested}`);
    if (await stat(owner)) throw new Error(`Target belongs to another project: ${owner}`);
    if (dir === path.dirname(dir)) break;
  }
  return exists;
}

async function saveBackup(root, identity, version, current, next) {
  if (!await directory(root, true)) await mkdir(root);
  const manifest = Buffer.from(JSON.stringify({
    ...identity, version, previous: current.hash, installed: next.hash, nonce: randomUUID(),
  }));
  const dir = path.join(root, sha256(manifest));
  await mkdir(dir);
  if (current.bytes !== null) await verifiedWrite(path.join(dir, "previous.dll"), current.bytes);
  await verifiedWrite(path.join(dir, "manifest.json"), manifest);
  return dir;
}

async function loadBackup(root, backup, identity, current) {
  if (typeof backup !== "string" || !backup) throw new Error("Rollback requires --backup");
  const dir = /^[a-f0-9]{64}$/.test(backup) ? path.join(root, backup) : absolute(backup);
  if (path.relative(root, path.dirname(dir)) || !/^[a-f0-9]{64}$/.test(path.basename(dir))) {
    throw new Error("Backup must be a deployment backup from this project");
  }
  await directory(dir);
  const manifest = await snapshot(path.join(dir, "manifest.json"));
  if (manifest.hash !== path.basename(dir)) throw new Error("Invalid backup manifest checksum");
  const record = JSON.parse(manifest.bytes.toString());
  if (Object.keys(identity).some(key => identity[key] !== record[key])) {
    throw new Error("Backup project or target mismatch");
  }
  if (!current.hash || current.hash !== record.installed) throw new Error("Target changed since deployment");
  const next = await snapshot(path.join(dir, "previous.dll"));
  if (next.hash !== record.previous) throw new Error("Backup DLL checksum mismatch");
  return next;
}

// Claim the old file and verify what we actually moved. link publishes only
// into a vacant name, so a concurrent writer can never be overwritten.
async function replace(file, current, next) {
  const temp = file + "." + randomUUID();
  const old = temp + ".old";
  const staged = temp + ".new";
  let moved = false;
  let published = false;
  let stagedFile = false;
  try {
    if (next.bytes !== null) {
      await writeFile(staged, next.bytes, { flag: "wx" });
      stagedFile = true;
      if ((await snapshot(staged)).hash !== next.hash) throw new Error("Staged DLL checksum mismatch");
    }
    if (current.hash !== null) {
      await rename(file, old);
      moved = true;
      if ((await snapshot(old)).hash !== current.hash) throw new Error("Target changed during deployment");
    }
    if (next.bytes !== null) {
      await link(staged, file);
      published = true;
      await unlink(staged);
      stagedFile = false;
    }
    if ((await snapshot(file)).hash !== next.hash) throw new Error("Deployment verification failed");
    if (moved) await unlink(old);
  } catch (error) {
    if (moved && !published) {
      try {
        await link(old, file);
        await unlink(old);
      } catch (restoreError) {
        throw new AggregateError([error, restoreError], `Concurrent change or restore failure. Check ${old}`);
      }
    }
    if (moved && published) throw new Error(`Check deployed DLL and retained file ${old}`, { cause: error });
    throw error;
  } finally {
    if (stagedFile) await unlink(staged);
  }
}

export async function deploy(action, projectDir, config, options = {}) {
  if (!["inspect-deployment", "sync", "rollback"].includes(action)) throw new Error("Unknown deployment action");
  const project = absolute(projectDir);
  const { name, assemblyName, version } = config;
  if ((!workspaceMiddleware(project) && path.basename(project) !== ".fgc-middleware") || typeof assemblyName !== "string" ||
      !/^[\p{L}\p{N}_][\p{L}\p{N}_.-]*$/u.test(assemblyName) ||
      /\.dll$|\.$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(assemblyName)) {
    throw new Error("Invalid middleware project or assemblyName");
  }
  await directory(project);
  const target = options.target === undefined ? path.join(applicationRoot(project), "CustomApi") : absolute(options.target);
  const exists = await checkTarget(project, target);
  const dll = assemblyName + ".dll";
  const file = path.join(target, dll);
  const artifacts = path.join(project, "artifacts");
  const source = path.join(artifacts, dll);
  const root = path.join(project, "backups");
  const identity = { project, name, assemblyName, serverProject: config.serverProject, target };
  const current = await snapshot(file);
  const rollback = action === "rollback";
  if (!rollback) await directory(artifacts, true);
  const next = rollback ? await loadBackup(root, options.backup, identity, current) : await snapshot(source);
  if (action === "sync" && !next.bytes?.length) throw new Error(`Missing or empty artifact: ${source}`);
  const status = !rollback && !next.bytes?.length ? "missing-artifact" :
    current.hash === next.hash ? "unchanged" : !current.hash ? "install" : !next.hash ? "remove" : "replace";
  const result = {
    action, ...identity, version, file, source: rollback ? null : source, status,
    currentSha256: current.hash, nextSha256: next.hash,
    applied: false, backup: rollback ? options.backup : null,
  };
  if (action === "inspect-deployment" || options.apply !== true || status === "unchanged") return result;

  if (!rollback) await directory(root, true);
  if (!exists) await mkdir(target);
  const lock = file + ".lock";
  await mkdir(lock);
  try {
    await checkTarget(project, target);
    if ((await snapshot(file)).hash !== current.hash) throw new Error("Target changed during deployment");
    if (!rollback) result.backup = await saveBackup(root, identity, version, current, next);
    await replace(file, current, next);
    result.applied = true;
    return result;
  } finally {
    await rmdir(lock);
  }
}
