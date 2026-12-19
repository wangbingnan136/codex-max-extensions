import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { syncRelayFastCatalog } from "../lib/catalog-sync.mjs";

// 只在 Magpie 对话请求过加速时查本机回执。限定文件和读取量，不把用量行、账号或请求正文送回页面。
export function readTierReceipt({ threadId, model, tier, since } = {}, file = path.join(os.homedir(), ".config", "magpie", "usage.jsonl")) {
  if (!threadId || !model || !Number.isFinite(since) || !["priority", "ultrafast"].includes(tier)) return null;
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const info = fs.fstatSync(fd);
    if (!info.isFile() || !info.size) return null;
    const size = Math.min(info.size, 256 * 1024);
    const buf = Buffer.alloc(size);
    const n = fs.readSync(fd, buf, 0, size, info.size - size);
    const lines = buf.toString("utf8", 0, n).split("\n");
    let latest = null;
    let latestAt = since;
    for (let i = info.size > size ? 1 : 0; i < lines.length; i++) {
      if (!lines[i].includes(threadId)) continue;
      let row;
      try { row = JSON.parse(lines[i]); } catch { continue; }
      if (row?.agent !== "codex" || row.status !== 200 || row.req !== model) continue;
      const id = String(row.native_session || row.session || "").replace(/^local:/, "");
      if (id !== threadId) continue;
      const at = Date.parse(row.t);
      if (at >= latestAt) {
        latest = row;
        latestAt = at;
      }
    }
    // 仅返回响应字段。它无法证明实际速度，同一会话的后续请求使旧记录失效。
    if (!latest || latest.tier_asked !== tier) return null;
    if (latest.tier_served === "fast") return "priority";
    return ["priority", "ultrafast", "default"].includes(latest.tier_served) ? latest.tier_served : null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

export default function createRelayFastBackend({ config = {}, dataDir, emit, codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex") }) {
  let homeWatcher = null;
  let lastState = syncRelayFastCatalog({ codexHome, config, dataDir });
  let watchTimer = null;
  let catalogDirWatcher = null;
  let watchedCatalogDir = "";
  let watchedCatalogBase = "";

  function runSync(notify = false) {
    lastState = syncRelayFastCatalog({ codexHome, config, dataDir });
    ensureCatalogDirWatch(lastState.catalogPath);
    if (notify) {
      emit("catalog/synced", lastState);
    }
    return lastState;
  }

  function scheduleSync() {
    clearTimeout(watchTimer);
    watchTimer = setTimeout(() => {
      watchTimer = null;
      const result = syncRelayFastCatalog({ codexHome, config, dataDir });
      ensureCatalogDirWatch(result.catalogPath);
      const changed =
        result.isRelay !== lastState.isRelay ||
        result.modelProvider !== lastState.modelProvider ||
        result.model !== lastState.model ||
        result.patchedModels.length > 0;
      lastState = result;
      if (changed) emit("catalog/synced", result);
    }, 250);
  }

  function ensureCatalogDirWatch(catalogPath) {
    const dir = catalogPath ? path.dirname(catalogPath) : "";
    const base = catalogPath ? path.basename(catalogPath) : "";

    // 同一目录里切换模型文件时也要重建监听，否则仍会盯着旧文件名。
    if (catalogDirWatcher && dir === watchedCatalogDir && base === watchedCatalogBase) return;
    try {
      catalogDirWatcher?.close?.();
    } catch {}
    catalogDirWatcher = null;
    if (!dir || !base || dir === codexHome || !fs.existsSync(dir)) return;
    watchedCatalogDir = dir;
    watchedCatalogBase = base;
    try {
      catalogDirWatcher = fs.watch(dir, (_event, filename) => {
        if (!filename || filename === base) scheduleSync();
      });
    } catch {}
  }

  if (fs.existsSync(codexHome)) {
    try {
      homeWatcher = fs.watch(codexHome, (_event, filename) => {
        if (!filename) {
          scheduleSync();
          return;
        }
        const name = String(filename);
        if (name.includes(".relay-fast-")) return;
        const catalogBase = lastState.catalogPath ? path.basename(lastState.catalogPath) : "";
        if (name === "config.toml" || name === catalogBase || name.endsWith("-models.json") || name.endsWith("catalog.json")) {
          scheduleSync();
        }
      });
    } catch {}
  }
  ensureCatalogDirWatch(lastState.catalogPath);

  return {
    dispose() {
      clearTimeout(watchTimer);
      homeWatcher?.close();
      catalogDirWatcher?.close();
    },
    tierReceipt(params) {
      if (lastState.modelProvider?.toLowerCase() !== "magpie" || !lastState.isRelay) return null;
      return readTierReceipt(params);
    },
    sync() {
      return runSync(false);
    },
    status() {
      return lastState;
    },
  };
}
