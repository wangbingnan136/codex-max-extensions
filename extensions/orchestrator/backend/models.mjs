// 只提取活动配置的模型目录路径。路径、指令、凭据等字段不返回给设置页。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function catalogPath(home) {
  let text = "";
  try { text = fs.readFileSync(path.join(home, "config.toml"), "utf8"); } catch { return ""; }
  const root = {}, profiles = new Map();
  let section = root;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) {
      const entry = line.match(/^\s*\[\s*profiles\s*\.\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*\]/);
      section = entry ? {} : null;
      if (entry) profiles.set(entry[1] || entry[2] || entry[3], section);
    }
    if (!section) continue;
    const kv = line.match(/^\s*(profile|model_catalog_json)\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')\s*(?:#.*)?$/);
    if (kv) {
      try { section[kv[1]] = kv[2][0] === "'" ? kv[2].slice(1, -1) : JSON.parse(kv[2]); } catch {}
    }
  }
  return profiles.get(root.profile)?.model_catalog_json ?? root.model_catalog_json ?? "";
}

export function modelOptions(data) {
  const choices = new Map();
  for (const item of Array.isArray(data) ? data : (Array.isArray(data?.models) ? data.models : [])) {
    const id = typeof item === "string" ? item : item?.slug ?? item?.id ?? item?.model;
    if (typeof id !== "string" || !id.trim() || id === "orchestrator" || item.hidden || item.visibility === "hide" || item.visibility === "hidden" || choices.has(id)) continue;
    const meta = data?.modelMetadata?.[id] ?? item;
    const raw = meta.supportedReasoningEfforts ?? meta.supported_reasoning_levels ?? [];
    const efforts = [...new Set((Array.isArray(raw) ? raw : []).map(level =>
      typeof level === "string" ? level : level?.effort ?? level?.reasoningEffort
    ).filter(value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,40}$/.test(value)))];
    const label = meta.displayName ?? meta.display_name;
    const preferred = meta.defaultReasoningEffort ?? meta.default_reasoning_level;
    choices.set(id, { id, label: typeof label === "string" && label.trim() ? label : id,
      efforts, preferred: efforts.includes(preferred) ? preferred : "" });
  }
  return [...choices.values()];
}

export function readModels(home = process.env.CODEX_HOME || path.join(os.homedir(), ".codex")) {
  const configured = catalogPath(home);
  const file = configured.startsWith("~/") ? path.join(os.homedir(), configured.slice(2)) :
    path.resolve(home, configured || "models_cache.json");
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024) return [];
    return modelOptions(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch { return []; }
}
