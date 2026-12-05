"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);
var install_exports = {};
__export(install_exports, {
  install: () => install,
  install_linux: () => install_linux,
  install_macos: () => install_macos,
  install_windows: () => install_windows
});
module.exports = __toCommonJS(install_exports);
var import_node_child_process = require("node:child_process");
var import_node_crypto = require("node:crypto");
var import_node_fs = __toESM(require("node:fs"));
var import_node_https = __toESM(require("node:https"));
var import_node_os = require("node:os");
var import_node_path = __toESM(require("node:path"));
var import_node_perf_hooks = require("node:perf_hooks");
var import_node_stream = require("node:stream");
var import_node_util = require("node:util");
var import_constants = require("./constants");
var import_error = require("./error");
const exec = (0, import_node_util.promisify)(import_node_child_process.execFile);
const VERSION_TIMEOUT = 5e3;
const LOCK_TIMEOUT = 6e3;
const LOCK_HOST = (0, import_node_os.hostname)();
const LINUX_URL = {
  arm64: "cloudflared-linux-arm64",
  arm: "cloudflared-linux-arm",
  x64: "cloudflared-linux-amd64",
  ia32: "cloudflared-linux-386"
};
const MACOS_URL = {
  arm64: "cloudflared-darwin-arm64.tgz",
  x64: "cloudflared-darwin-amd64.tgz"
};
const WINDOWS_URL = {
  x64: "cloudflared-windows-amd64.exe",
  ia32: "cloudflared-windows-386.exe"
};
function resolve_base(version) {
  if (version === "latest") {
    return `${import_constants.RELEASE_BASE}latest/download/`;
  }
  return `${import_constants.RELEASE_BASE}download/${version}/`;
}
async function install(to, version = import_constants.CLOUDFLARED_VERSION) {
  if (typeof version === "string") {
    return installExact(to, version, platformDownload());
  }
  const { minimumVersion, checkInterval } = version;
  if (checkInterval !== void 0 && (!Number.isFinite(checkInterval) || checkInterval <= 0)) {
    throw new Error("checkInterval must be a finite, positive number");
  }
  const pinned = import_constants.CLOUDFLARED_VERSION !== "latest" ? import_constants.CLOUDFLARED_VERSION : void 0;
  if (minimumVersion !== void 0) validateVersion(minimumVersion);
  if (pinned) {
    validateVersion(pinned);
    if (minimumVersion && compareVersions(pinned, minimumVersion) < 0) {
      throw new Error("CLOUDFLARED_VERSION is older than minimumVersion");
    }
  }
  const target = import_node_path.default.resolve(to);
  const current = await binaryVersion(target).catch(() => void 0);
  const required = !current || pinned !== void 0 && current !== pinned || minimumVersion !== void 0 && compareVersions(current, minimumVersion) < 0;
  try {
    if (!required && (pinned || checkInterval === void 0)) return to;
    const download2 = platformDownload();
    const destination = prepareDestination(target, download2);
    if (!required && checkInterval !== void 0 && Date.now() - lastCheckTime(destination) < checkInterval)
      return to;
    import_node_fs.default.writeFileSync(`${destination}.last-check`, "");
    await withDownloadedBinary(destination, pinned || "latest", download2, async (candidate) => {
      const downloaded = await binaryVersion(candidate);
      if (pinned && downloaded !== pinned || minimumVersion && compareVersions(downloaded, minimumVersion) < 0) {
        throw new Error(
          `Downloaded cloudflared ${downloaded} does not meet the requested version`
        );
      }
      await withInstallLock(destination, candidate, async () => {
        const installed = await binaryVersion(destination).catch(() => void 0);
        if (installed && (pinned ? downloaded === installed : compareVersions(downloaded, installed) <= 0)) {
          return;
        }
        import_node_fs.default.renameSync(candidate, destination);
      });
    });
  } catch (error) {
    if (required) throw error;
    if (process.env.VERBOSE) console.warn("Could not refresh cloudflared:", error);
  }
  return to;
}
function lastCheckTime(target) {
  try {
    return import_node_fs.default.statSync(`${target}.last-check`).mtimeMs;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return import_node_fs.default.statSync(target).mtimeMs;
  }
}
function platformDownload() {
  if (process.platform === "linux") {
    return downloadLinux;
  } else if (process.platform === "darwin") {
    return downloadMacOS;
  } else if (process.platform === "win32") {
    return downloadWindows;
  } else {
    throw new import_error.UnsupportedError("Unsupported platform: " + process.platform);
  }
}
function prepareDestination(to, download2) {
  const directory = import_node_path.default.dirname(to);
  import_node_fs.default.mkdirSync(directory, { recursive: true });
  let destination = import_node_path.default.join(import_node_fs.default.realpathSync(directory), import_node_path.default.basename(to));
  if (download2 === downloadMacOS) return destination;
  const visited = /* @__PURE__ */ new Set();
  for (; ; ) {
    let link;
    try {
      link = import_node_fs.default.lstatSync(destination);
    } catch (error) {
      if (error.code === "ENOENT") return destination;
      throw error;
    }
    if (!link.isSymbolicLink()) return destination;
    if (visited.has(destination)) throw new Error(`Symlink loop at ${destination}`);
    visited.add(destination);
    const target = import_node_path.default.resolve(import_node_path.default.dirname(destination), import_node_fs.default.readlinkSync(destination));
    destination = import_node_path.default.join(import_node_fs.default.realpathSync(import_node_path.default.dirname(target)), import_node_path.default.basename(target));
  }
}
async function installExact(to, version, download2) {
  const destination = prepareDestination(to, download2);
  await withDownloadedBinary(destination, version, download2, async (candidate) => {
    await withInstallLock(destination, candidate, () => import_node_fs.default.renameSync(candidate, destination));
  });
  return to;
}
async function withDownloadedBinary(destination, version, download2, useCandidate) {
  const directory = import_node_fs.default.mkdtempSync(import_node_path.default.join(import_node_path.default.dirname(destination), ".cloudflared-"));
  const candidate = import_node_path.default.join(
    directory,
    download2 === downloadWindows ? "cloudflared.exe" : "cloudflared"
  );
  try {
    await download2(candidate, version);
    await useCandidate(candidate);
  } finally {
    cleanUp(() => import_node_fs.default.rmSync(directory, { recursive: true, force: true }));
  }
}
async function withInstallLock(destination, candidate, commit) {
  const lock = `${destination}.install-lock`;
  const pending = import_node_path.default.join(import_node_path.default.dirname(candidate), "install-lock");
  const owner = `owner-${process.pid}-${(0, import_node_crypto.randomBytes)(16).toString("hex")}`;
  import_node_fs.default.mkdirSync(pending);
  import_node_fs.default.writeFileSync(import_node_path.default.join(pending, owner), LOCK_HOST);
  const deadline = import_node_perf_hooks.performance.now() + LOCK_TIMEOUT;
  for (; ; ) {
    try {
      import_node_fs.default.renameSync(pending, lock);
      break;
    } catch (error) {
      const { code } = error;
      const occupiedOnWindows = process.platform === "win32" && (code === "EPERM" || code === "EACCES") && import_node_fs.default.existsSync(lock);
      if (code !== "EEXIST" && code !== "ENOTEMPTY" && !occupiedOnWindows) throw error;
    }
    const recovered = recoverAbandonedLock(lock);
    if (import_node_perf_hooks.performance.now() >= deadline) {
      throw new Error(
        `Timed out acquiring ${lock}. Remove it only after confirming no installer is running.`
      );
    }
    if (!recovered) await new Promise((resolve) => setTimeout(resolve, 50));
  }
  try {
    await commit();
  } finally {
    cleanUp(() => removeLockOwner(lock, owner));
  }
}
function recoverAbandonedLock(lock) {
  let owner;
  let pid;
  try {
    if (!import_node_fs.default.lstatSync(lock).isDirectory()) return false;
    const entries = import_node_fs.default.readdirSync(lock);
    if (!entries.length) return removeEmptyLock(lock);
    if (entries.length !== 1) return false;
    [owner] = entries;
    const match = /^owner-([1-9]\d*)-[a-f0-9]{32}$/.exec(owner);
    if (!match || !import_node_fs.default.lstatSync(import_node_path.default.join(lock, owner)).isFile()) return false;
    if (import_node_fs.default.readFileSync(import_node_path.default.join(lock, owner), "utf8") !== LOCK_HOST) return false;
    pid = Number(match[1]);
  } catch (error) {
    if (error.code === "ENOENT") return true;
    throw error;
  }
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    if (error.code !== "ESRCH") return false;
  }
  return removeLockOwner(lock, owner);
}
function removeLockOwner(lock, owner) {
  try {
    import_node_fs.default.unlinkSync(import_node_path.default.join(lock, owner));
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
  return removeEmptyLock(lock);
}
function removeEmptyLock(lock) {
  try {
    import_node_fs.default.rmdirSync(lock);
    return true;
  } catch (error) {
    const { code } = error;
    if (code === "ENOENT") return true;
    if (code === "ENOTEMPTY" || code === "EEXIST") return false;
    throw error;
  }
}
function cleanUp(remove) {
  try {
    remove();
  } catch (error) {
    if (process.env.VERBOSE)
      console.warn("Could not clean up cloudflared installation:", error);
  }
}
async function install_linux(to, version = import_constants.CLOUDFLARED_VERSION) {
  return installExact(to, version, downloadLinux);
}
async function downloadLinux(to, version) {
  const file = LINUX_URL[process.arch];
  if (file === void 0) {
    throw new import_error.UnsupportedError("Unsupported architecture: " + process.arch);
  }
  await download(resolve_base(version) + file, to);
  import_node_fs.default.chmodSync(to, "755");
}
async function install_macos(to, version = import_constants.CLOUDFLARED_VERSION) {
  return installExact(to, version, downloadMacOS);
}
async function downloadMacOS(to, version) {
  let arch = process.arch;
  if (version !== "latest" && compareVersions(version, "2024.8.2") < 0) {
    arch = "x64";
  }
  const file = MACOS_URL[arch];
  if (file === void 0) {
    throw new import_error.UnsupportedError("Unsupported architecture: " + arch);
  }
  await download(resolve_base(version) + file, `${to}.tgz`);
  if (process.env.VERBOSE) console.log(`Extracting to ${to}`);
  (0, import_node_child_process.execSync)(`tar -xzf ${import_node_path.default.basename(`${to}.tgz`)}`, { cwd: import_node_path.default.dirname(to) });
  import_node_fs.default.unlinkSync(`${to}.tgz`);
}
async function install_windows(to, version = import_constants.CLOUDFLARED_VERSION) {
  return installExact(to, version, downloadWindows);
}
async function downloadWindows(to, version) {
  const file = WINDOWS_URL[process.arch];
  if (file === void 0) {
    throw new import_error.UnsupportedError("Unsupported architecture: " + process.arch);
  }
  await download(resolve_base(version) + file, to);
}
function download(url, to, redirect = 0) {
  if (process.env.VERBOSE) {
    console.log(redirect === 0 ? `Downloading ${url} to ${to}` : `Redirecting to ${url}`);
  }
  if (!import_node_fs.default.existsSync(import_node_path.default.dirname(to))) {
    import_node_fs.default.mkdirSync(import_node_path.default.dirname(to), { recursive: true });
  }
  return new Promise((resolve, reject) => {
    const request = import_node_https.default.get(url, (res) => {
      const redirect_code = [301, 302, 303, 307, 308];
      if (redirect_code.includes(res.statusCode) && res.headers.location !== void 0) {
        request.destroy();
        const redirection = res.headers.location;
        resolve(download(redirection, to, redirect + 1));
        return;
      }
      if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
        const file = import_node_fs.default.createWriteStream(to);
        (0, import_node_stream.pipeline)(res, file, (err) => {
          if (err) {
            import_node_fs.default.unlink(to, () => reject(err));
          } else {
            resolve(to);
          }
        });
      } else {
        request.destroy();
        reject(new Error(`HTTP response with status code: ${res.statusCode}`));
      }
    });
    request.on("error", (err) => {
      reject(err);
    });
    request.setTimeout(
      3e4,
      () => request.destroy(new Error("cloudflared download timed out"))
    );
    request.end();
  });
}
async function binaryVersion(file) {
  const { stdout } = await exec(file, ["--version"], {
    timeout: VERSION_TIMEOUT,
    killSignal: "SIGKILL",
    windowsHide: true
  });
  const match = /^cloudflared version (\d+\.\d+\.\d+)(?:\s|$)/.exec(stdout);
  if (!match) throw new Error(`Cannot read cloudflared version from ${file}`);
  return match[1];
}
function validateVersion(version) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(`Invalid cloudflared version: ${version}`);
  }
}
function compareVersions(left, right) {
  validateVersion(left);
  validateVersion(right);
  const a = left.split(".").map(Number);
  const b = right.split(".").map(Number);
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  install,
  install_linux,
  install_macos,
  install_windows
});
