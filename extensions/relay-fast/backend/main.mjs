import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { syncRelayFastCatalog } from "../lib/catalog-sync.mjs";

export default function createRelayFastBackend({ config = {}, dataDir, emit }) {
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  let lastState = syncRelayFastCatalog({ codexHome, config, dataDir });
  let watchTimer = null;
  let catalogDirWatcher = null;
  let watchedCatalogDir = "";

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
    if (!dir || dir === codexHome || dir === watchedCatalogDir || !fs.existsSync(dir)) return;
    try {
      catalogDirWatcher?.close?.();
    } catch {}
    watchedCatalogDir = dir;
    const base = path.basename(catalogPath);
    try {
      catalogDirWatcher = fs.watch(dir, (_event, filename) => {
        if (!filename || filename === base) scheduleSync();
      });
    } catch {}
  }

  if (fs.existsSync(codexHome)) {
    try {
      fs.watch(codexHome, (_event, filename) => {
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
    sync() {
      return runSync(false);
    },
    status() {
      return lastState;
    },
  };
}
