// 模型目录加速档位同步工具（供 launch/before.mjs、backend/main.mjs 与 cleanup.mjs 共用）。
//
// 只要模型名（去掉 `<provider>/` 渠道前缀后）属于 GPT 系列，就在目录里幂等补齐
// priority（Fast）与 ultrafast 两档声明；非 GPT 模型一律不碰。
//
// 所有改动都可撤销：真正写进目录的新增内容记在 <dataDir>/catalog-patch.json，
// cleanup 只移除「自己新增且用户没改过」的值，用户原有的声明与后续手改一律保留。

import fs from "node:fs";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_MODEL_PATTERN =
  "(?:^|[^a-z0-9])(?:chat)?gpt(?:$|[^a-z0-9]|\\d)|^(?:5\\.[2-9]|6(?:\\.[0-9])?)(?:\\s+(?:sol|astra|terra|luna|codex|mini)|\\s*·|$)|(?:^|[\\s/:_·.-])codex-auto-review(?:$|[\\s/:_·.-])";

const NON_GPT_FAMILY_REGEX =
  /(?:^|[\s/:_·.-])(?:claude|anthropic|deepseek|gemini|gemma|kimi|moonshot|qwen|tongyi|glm|chatglm|zhipu|minimax|abab|doubao|ernie|hunyuan|hy\d+|grok|llama|mistral|mixtral|baichuan|step)(?:$|[\s/:_·.\d-])/i;

const RESERVED_OFFICIAL_PROVIDERS = new Set(["", "openai", "amazon-bedrock", "amazonbedrock"]);

const FAST_TIER = { id: "priority", name: "Fast", description: "1.5x speed, increased usage" };
const ULTRA_TIER = { id: "ultrafast", name: "Ultrafast", description: "Ultrafast coding tier" };
const PATCH_RECORD_NAME = "catalog-patch.json";
const PATCH_SCHEMA = 1;

export function stripProviderPrefix(modelId) {
  const value = String(modelId || "").trim();
  if (!value || /\s/.test(value)) return value;
  const slash = value.lastIndexOf("/");
  return slash >= 0 ? value.slice(slash + 1) : value;
}

export function compileModelRegex(pattern) {
  const source = typeof pattern === "string" && pattern.trim() ? pattern.trim() : DEFAULT_MODEL_PATTERN;
  try {
    return new RegExp(source, "i");
  } catch {
    return new RegExp(DEFAULT_MODEL_PATTERN, "i");
  }
}

export function matchesTargetModel(slugOrLabel, pattern) {
  const base = stripProviderPrefix(slugOrLabel);
  if (!base) return false;
  if (NON_GPT_FAMILY_REGEX.test(base)) return false;
  return compileModelRegex(pattern).test(base);
}

/** 轻量解析 config.toml 顶层与当前生效 profile 的 model / model_provider / model_catalog_json。 */
export function parseCodexConfigSummary(tomlText) {
  const root = {};
  const profiles = new Map();
  const providers = new Map();
  let section = { kind: "root", name: "" };

  for (const rawLine of String(tomlText || "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const header = /^\[([^\[\]]+)\]\s*(?:#.*)?$/.exec(line);
    if (header) {
      const parts = splitTomlPath(header[1]);
      if (parts.length === 2 && parts[0] === "profiles") {
        section = { kind: "profile", name: parts[1] };
      } else if (parts.length === 2 && parts[0] === "model_providers") {
        section = { kind: "provider", name: parts[1] };
      } else {
        section = { kind: "other", name: header[1] };
      }
      continue;
    }
    const kv = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line);
    if (!kv) continue;
    const key = kv[1];
    const parsed = parseTomlScalar(kv[2]);
    if (parsed === undefined) continue;
    if (section.kind === "root") {
      root[key] = parsed;
    } else if (section.kind === "profile") {
      if (!profiles.has(section.name)) profiles.set(section.name, {});
      profiles.get(section.name)[key] = parsed;
    } else if (section.kind === "provider") {
      if (!providers.has(section.name)) providers.set(section.name, {});
      providers.get(section.name)[key] = parsed;
    }
  }

  const activeProfileName = typeof root.profile === "string" ? root.profile.trim() : "";
  const activeProfile = activeProfileName ? profiles.get(activeProfileName) || {} : {};
  const modelProvider = String(activeProfile.model_provider ?? root.model_provider ?? "").trim();
  const model = String(activeProfile.model ?? root.model ?? "").trim();
  const catalogRaw = String(activeProfile.model_catalog_json ?? root.model_catalog_json ?? "").trim();
  const providerConfig = modelProvider ? providers.get(modelProvider) || {} : {};
  const hasCustomBaseUrl = typeof providerConfig.base_url === "string" && providerConfig.base_url.trim().length > 0;
  const isRelay = !RESERVED_OFFICIAL_PROVIDERS.has(modelProvider.toLowerCase()) || hasCustomBaseUrl || Boolean(catalogRaw);

  return {
    activeProfile: activeProfileName,
    modelProvider,
    model,
    modelCatalogJson: catalogRaw,
    providerWireApi: String(providerConfig.wire_api ?? "responses").trim(),
    isRelay,
  };
}

function splitTomlPath(raw) {
  const parts = [];
  const token = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^']*)'|([^.\s]+)/g;
  let match;
  while ((match = token.exec(raw))) {
    parts.push(match[1] ?? match[2] ?? match[3] ?? "");
  }
  return parts.filter(Boolean);
}

function parseTomlScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed.startsWith('"')) {
    const end = findClosingQuote(trimmed, '"');
    if (end > 0) {
      try {
        return JSON.parse(trimmed.slice(0, end + 1));
      } catch {
        return trimmed.slice(1, end);
      }
    }
  }
  if (trimmed.startsWith("'")) {
    const end = trimmed.indexOf("'", 1);
    if (end > 0) return trimmed.slice(1, end);
  }
  const bare = trimmed.replace(/\s+#.*$/, "").trim();
  if (bare === "true") return true;
  if (bare === "false") return false;
  return undefined;
}

function findClosingQuote(text, quote) {
  let escaped = false;
  for (let i = 1; i < text.length; i += 1) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (text[i] === "\\") {
      escaped = true;
      continue;
    }
    if (text[i] === quote) return i;
  }
  return -1;
}

function tierId(tier) {
  return String(typeof tier === "string" ? tier : tier?.id || "").trim().toLowerCase();
}

function stableStringify(value) {
  return JSON.stringify(value, (_key, item) => {
    if (item && typeof item === "object" && !Array.isArray(item)) {
      return Object.keys(item)
        .sort()
        .reduce((sorted, key) => {
          sorted[key] = item[key];
          return sorted;
        }, {});
    }
    return item;
  });
}

/** 找回当前对象里、由拓展补进去的那一条声明；同 id 出现多条时只认与记录值完全一致的那条。 */
function findOwnedTierIndex(tiers, ownedValue) {
  if (!Array.isArray(tiers)) return -1;
  const wanted = stableStringify(ownedValue);
  for (let index = 0; index < tiers.length; index += 1) {
    if (stableStringify(tiers[index]) === wanted) return index;
  }
  return -1;
}

function ownedTierValue(id) {
  return id === "priority" ? FAST_TIER : ULTRA_TIER;
}

/**
 * 幂等补齐单个目录对象里 GPT 系列模型的 priority + ultrafast 与 additional_speed_tiers=["fast"]。
 * 返回 changed / patchedModels，同时经由 onAddition 回调把「这次真正新增」的内容报给调用方记账。
 */
export function patchCatalogPayload(payload, { modelPattern, extraModelSlug = "", onAddition } = {}) {
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.models)) {
    return { changed: false, patchedModels: [] };
  }
  let changed = false;
  const patchedModels = [];

  const normalizedExtra = String(extraModelSlug || "").trim();
  if (
    normalizedExtra &&
    matchesTargetModel(normalizedExtra, modelPattern) &&
    !payload.models.some((item) => String(item?.slug || "").trim().toLowerCase() === normalizedExtra.toLowerCase())
  ) {
    const template =
      payload.models.find(
        (item) => item && typeof item === "object" && matchesTargetModel(String(item.slug || ""), modelPattern) && typeof item.base_instructions === "string",
      ) || payload.models.find((item) => item && typeof item === "object" && typeof item.base_instructions === "string");
    if (template) {
      payload.models.unshift({
        ...structuredClone(template),
        slug: normalizedExtra,
        display_name: normalizedExtra,
        supported_in_api: true,
        visibility: "list",
      });
      changed = true;
      patchedModels.push(normalizedExtra);
      onAddition?.({ addedModel: normalizedExtra });
    }
  }

  for (const entry of payload.models) {
    if (!entry || typeof entry !== "object") continue;
    const slug = String(entry.slug || "").trim();
    if (!slug || !matchesTargetModel(slug, modelPattern)) continue;

    let entryChanged = false;
    const tiers = Array.isArray(entry.service_tiers) ? [...entry.service_tiers] : [];
    const hasTier = (id) => tiers.some((tier) => tierId(tier) === id);

    if (!hasTier("priority")) {
      tiers.push({ ...FAST_TIER });
      entryChanged = true;
      onAddition?.({ slug, addedTiers: ["priority"] });
    }
    if (!hasTier("ultrafast")) {
      tiers.push({ ...ULTRA_TIER });
      entryChanged = true;
      onAddition?.({ slug, addedTiers: ["ultrafast"] });
    }
    if (entryChanged) {
      entry.service_tiers = tiers;
    }

    const speedTiers = Array.isArray(entry.additional_speed_tiers) ? [...entry.additional_speed_tiers] : [];
    if (!speedTiers.some((tier) => String(tier || "").trim().toLowerCase() === "fast")) {
      speedTiers.push("fast");
      entry.additional_speed_tiers = speedTiers;
      entryChanged = true;
      onAddition?.({ slug, addedFastFlag: true });
    }

    if (entryChanged) {
      changed = true;
      patchedModels.push(slug);
    }
  }

  return { changed, patchedModels };
}

function normalizeAdditions(record) {
  const out = { models: {} };
  const models = record?.models && typeof record.models === "object" ? record.models : {};
  for (const slug of Object.keys(models)) {
    const entry = models[slug];
    if (!entry || typeof entry !== "object") continue;
    const next = {};
    if (Array.isArray(entry.addedTiers)) {
      const tiers = entry.addedTiers.filter((id) => id === "priority" || id === "ultrafast");
      if (tiers.length > 0) next.addedTiers = [...new Set(tiers)];
    }
    if (entry.addedFastFlag === true) next.addedFastFlag = true;
    if (typeof entry.addedModel === "string" && entry.addedModel) next.addedModel = entry.addedModel;
    if (typeof entry.createdDigest === "string") next.createdDigest = entry.createdDigest;
    if (entry.createdTiers) next.createdTiers = true;
    if (entry.createdSpeed) next.createdSpeed = true;
    if (Object.keys(next).length === 0) continue;
    out.models[slug] = next;
  }
  return out;
}

function mergeAdditions(target, source) {
  for (const slug of Object.keys(source.models)) {
    const entry = source.models[slug];
    const current = target.models[slug] || {};
    const next = { ...current };
    if (entry.addedTiers?.length) next.addedTiers = [...new Set([...(current.addedTiers || []), ...entry.addedTiers])];
    if (entry.addedFastFlag) next.addedFastFlag = true;
    if (entry.addedModel) next.addedModel = entry.addedModel;
    if (entry.createdDigest) next.createdDigest = entry.createdDigest;
    if (entry.createdTiers) next.createdTiers = true;
    if (entry.createdSpeed) next.createdSpeed = true;
    target.models[slug] = next;
  }
}

function emptyAdditions() {
  return { models: {} };
}

function atomicWriteText(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = path.join(dir, `.${path.basename(targetPath)}.relay-fast-${process.pid}-${Date.now()}.tmp`);
  fs.writeFileSync(tempPath, content, "utf8");
  fs.renameSync(tempPath, targetPath);
}

function resolveCatalogPath(codexHome, rawPath) {
  if (!rawPath) return "";
  if (rawPath.startsWith("~/") || rawPath === "~") {
    return path.join(os.homedir(), rawPath.slice(1));
  }
  return path.isAbsolute(rawPath) ? rawPath : path.join(codexHome, rawPath);
}

/** 清理入口的数据目录由宿主通过 CODEX_MAX_EXTENSION_DATA_DIR 注入；launch / 后台按已安装拓展位置推导。 */
export function resolveRelayFastDataDir(moduleUrl = import.meta.url) {
  const fromEnv = String(process.env.CODEX_MAX_EXTENSION_DATA_DIR || "").trim();
  if (fromEnv) return fromEnv;
  const extensionDir = path.dirname(path.dirname(fileURLToPathSafely(moduleUrl)));
  const parent = path.dirname(extensionDir);
  const baseName = path.basename(parent);
  if (baseName === "installed_extensions" || baseName === "bundled_extensions" || baseName === "user_scripts" || baseName === "bundled") {
    return path.join(path.dirname(parent), "extension-data", "relay-fast");
  }
  return "";
}

function fileURLToPathSafely(moduleUrl) {
  try {
    return fileURLToPath(moduleUrl);
  } catch {
    return String(moduleUrl || "").replace(/^file:\/\//, "");
  }
}

// 不跨模型目录复用归属记录。更换目录后即使有相同的模型和档位也不能误删。
function readPatchRecord(dataDir, catalogPath) {
  if (!dataDir || !catalogPath) return emptyAdditions();
  const file = path.join(dataDir, PATCH_RECORD_NAME);
  if (!fs.existsSync(file)) return emptyAdditions();
  const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  if (parsed.schema !== PATCH_SCHEMA || parsed.catalog !== path.resolve(catalogPath)) return emptyAdditions();
  return normalizeAdditions(parsed.record);
}

function writePatchRecord(dataDir, additions, catalogPath) {
  if (!dataDir) return;
  const file = path.join(dataDir, PATCH_RECORD_NAME);
  if (Object.keys(additions.models).length === 0) {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    return;
  }
  const entry = { schema: PATCH_SCHEMA, catalog: path.resolve(catalogPath), record: additions };
  atomicWriteText(file, JSON.stringify(entry, null, 2) + "\n");
}

function modelDigest(model) {
  return createHash("sha256").update(stableStringify(model)).digest("hex");
}

/** 只移除记录在案、且值仍与当初写入时一致的拓展新增内容；用户改过的值原样保留。 */
export function removeCatalogPatch(payload, additions) {
  const removed = [];
  const kept = [];
  if (!payload || typeof payload !== "object" || !Array.isArray(payload.models)) {
    return { removed, kept };
  }
  const record = normalizeAdditions(additions);
  for (const slug of Object.keys(record.models)) {
    const owned = record.models[slug];
    const index = payload.models.findIndex((item) => String(item?.slug || "") === slug);
    if (index < 0) continue;
    const entry = payload.models[index];
    if (!entry || typeof entry !== "object") continue;

    if (owned.addedModel === slug) {
      if (owned.createdDigest && modelDigest(entry) === owned.createdDigest) {
        payload.models.splice(index, 1);
        removed.push(slug);
      } else {
        kept.push(slug);
      }
      continue;
    }

    let entryRemoved = false;
    let entryKept = false;
    const tiers = Array.isArray(entry.service_tiers) ? entry.service_tiers : null;
    if (tiers && owned.addedTiers?.length) {
      for (const id of owned.addedTiers) {
        const at = findOwnedTierIndex(tiers, ownedTierValue(id));
        if (at >= 0) {
          tiers.splice(at, 1);
          entryRemoved = true;
        } else if (tiers.some((tier) => tierId(tier) === id)) {
          entryKept = true;
        }
      }
    }
    if (entryRemoved) {
      entry.service_tiers = tiers;
      if (owned.createdTiers && entry.service_tiers.length === 0) delete entry.service_tiers;
    }
    if (owned.addedFastFlag) {
      const speedTiers = entry.additional_speed_tiers;
      if (Array.isArray(speedTiers) && speedTiers.includes("fast")) {
        entry.additional_speed_tiers = speedTiers.filter((value) => value !== "fast");
        if (owned.createdSpeed && entry.additional_speed_tiers.length === 0) delete entry.additional_speed_tiers;
        entryRemoved = true;
      }
    }
    if (entryRemoved) removed.push(slug);
    if (entryKept) kept.push(slug);
  }
  return { removed, kept };
}

function catalogFormatting(raw) {
  return raw.includes("\n  ") ? (payload) => `${JSON.stringify(payload, null, 2)}\n` : (payload) => JSON.stringify(payload);
}

// config.toml 归用户（或 magpie 等配置工具）所有：只读不写，没配 model_catalog_json 时不补加速档位。
export function syncRelayFastCatalog({ codexHome, config = {}, dataDir } = {}) {
  const home = codexHome || process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  const effectiveDataDir = dataDir ?? resolveRelayFastDataDir();
  const configPath = path.join(home, "config.toml");
  if (!fs.existsSync(configPath)) {
    return { ok: true, isRelay: false, modelProvider: "", model: "", catalogPath: "", patchedModels: [] };
  }

  let tomlText;
  try {
    tomlText = fs.readFileSync(configPath, "utf8");
  } catch (error) {
    // 读不了（权限、被占用）时只报告不抛：后台文件监听回调里抛出会让整个后台进程退出。
    return { ok: false, isRelay: false, modelProvider: "", model: "", catalogPath: "", patchedModels: [], error: String(error?.message || error) };
  }
  const summary = parseCodexConfigSummary(tomlText);
  const modelPattern = typeof config?.modelPattern === "string" ? config.modelPattern : DEFAULT_MODEL_PATTERN;

  const catalogPath = resolveCatalogPath(home, summary.modelCatalogJson);

  if (!summary.isRelay) {
    return {
      ok: true,
      isRelay: false,
      modelProvider: summary.modelProvider,
      model: summary.model,
      catalogPath,
      patchedModels: [],
    };
  }

  if (!catalogPath || !fs.existsSync(catalogPath)) {
    return {
      ok: true,
      isRelay: true,
      modelProvider: summary.modelProvider,
      model: summary.model,
      catalogPath,
      patchedModels: [],
    };
  }

  try {
    const raw = fs.readFileSync(catalogPath, "utf8");
    const payload = JSON.parse(raw);
    const record = readPatchRecord(effectiveDataDir, catalogPath);
    const before = new Map((payload.models || []).filter(Boolean).map((item) => [item.slug, {
      createdTiers: !Object.hasOwn(item, "service_tiers"),
      createdSpeed: !Object.hasOwn(item, "additional_speed_tiers"),
    }]));
    const fresh = emptyAdditions();
    const { changed, patchedModels } = patchCatalogPayload(payload, {
      modelPattern,
      extraModelSlug: summary.model,
      onAddition: (addition) => {
        if (addition.addedModel) {
          mergeAdditions(fresh, { models: { [addition.addedModel]: { addedModel: addition.addedModel } } });
          return;
        }
        mergeAdditions(fresh, { models: { [addition.slug]: addition } });
      },
    });
    if (changed) {
      for (const [slug, entry] of Object.entries(fresh.models)) {
        if (entry.addedModel) entry.createdDigest = modelDigest(payload.models.find((model) => model.slug === slug));
        else Object.assign(entry, before.get(slug));
      }
      mergeAdditions(record, fresh);
      // 先保证记录可写，避免写了共享文件却无法撤回。
      writePatchRecord(effectiveDataDir, record, catalogPath);
      atomicWriteText(catalogPath, catalogFormatting(raw)(payload));
    }
    return {
      ok: true,
      isRelay: true,
      modelProvider: summary.modelProvider,
      model: summary.model,
      catalogPath,
      patchedModels,
    };
  } catch (error) {
    return {
      ok: false,
      isRelay: true,
      modelProvider: summary.modelProvider,
      model: summary.model,
      catalogPath,
      patchedModels: [],
      error: String(error?.message || error),
    };
  }
}

/** 卸载 / 停用清理：只碰 config.toml 当前生效的 model_catalog_json，幂等，不遍历其它文件。 */
export function cleanupRelayFastCatalog({ codexHome, dataDir } = {}) {
  const home = codexHome || process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  const effectiveDataDir = dataDir ?? resolveRelayFastDataDir();
  const configPath = path.join(home, "config.toml");
  if (!fs.existsSync(configPath)) {
    return { ok: true, removed: [], kept: [], reason: "config.toml 不存在" };
  }

  let summary;
  try {
    summary = parseCodexConfigSummary(fs.readFileSync(configPath, "utf8"));
  } catch (error) {
    return { ok: false, removed: [], kept: [], error: String(error?.message || error) };
  }

  const catalogPath = resolveCatalogPath(home, summary.modelCatalogJson);
  if (!catalogPath || !fs.existsSync(catalogPath)) {
    return { ok: true, removed: [], kept: [], reason: "当前生效的模型目录不存在", catalogPath };
  }

  try {
    const record = readPatchRecord(effectiveDataDir, catalogPath);
    if (Object.keys(record.models).length === 0) {
      return { ok: true, removed: [], kept: [], catalogPath, reason: "没有需要撤销的补丁记录" };
    }
    const raw = fs.readFileSync(catalogPath, "utf8");
    const payload = JSON.parse(raw);
    const { removed, kept } = removeCatalogPatch(payload, record);
    const changed = removed.length > 0;
    if (changed) {
      atomicWriteText(catalogPath, catalogFormatting(raw)(payload));
    }
    writePatchRecord(effectiveDataDir, emptyAdditions(), catalogPath);
    return { ok: true, removed, kept, catalogPath, changed };
  } catch (error) {
    return { ok: false, removed: [], kept: [], catalogPath, error: String(error?.message || error) };
  }
}
