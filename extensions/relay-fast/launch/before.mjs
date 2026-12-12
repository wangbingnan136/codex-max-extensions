import { syncRelayFastCatalog } from "../lib/catalog-sync.mjs";

export default function beforeLaunch(context = {}) {
  return syncRelayFastCatalog({
    codexHome: context.codexHome,
    config: context.config || {},
    dataDir: context.dataDir,
  });
}
