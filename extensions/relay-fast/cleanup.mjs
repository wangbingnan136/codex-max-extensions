#!/usr/bin/env node
// 卸载 / 停用清理入口：`node cleanup.mjs`。
//
// 宿主通过环境变量 CODEX_MAX_EXTENSION_DATA_DIR 指向 <config>/extension-data/relay-fast，
// CODEX_HOME 保持原始值。只读取 config.toml 当前生效的 model_catalog_json，不遍历其它文件。

import { cleanupRelayFastCatalog } from "./lib/catalog-sync.mjs";

const result = cleanupRelayFastCatalog({ codexHome: process.env.CODEX_HOME });
const output = JSON.stringify(result);
if (result?.ok) {
  process.stdout.write(`${output}\n`);
} else {
  process.stderr.write(`${output}\n`);
  process.exitCode = 1;
}
