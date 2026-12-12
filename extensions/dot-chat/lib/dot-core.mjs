// Shared zero-dependency core for the dot-chat bundled extension
// (used by both backend/main.mjs for OAuth login & mcp/server.mjs for Dot room calls).

import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

export const API_BASE = "https://chatgpt.com/backend-api";
export const DOTS_WEB_URL = "https://chatgpt.com/dots";
export const ASB_GRPC_URL = "https://codex-cloud-backend.chatgpt.com/grpc";
export const OAUTH_ISSUER = "https://auth.openai.com";
export const OAUTH_AUTHORIZE_URL = `${OAUTH_ISSUER}/oauth/authorize`;
export const OAUTH_TOKEN_URL = `${OAUTH_ISSUER}/oauth/token`;
export const OAUTH_DEVICE_USERCODE_URL = `${OAUTH_ISSUER}/api/accounts/deviceauth/usercode`;
export const OAUTH_DEVICE_TOKEN_URL = `${OAUTH_ISSUER}/api/accounts/deviceauth/token`;
export const OAUTH_DEVICE_VERIFY_URL = `${OAUTH_ISSUER}/codex/device`;
export const OAUTH_DEVICE_REDIRECT_URI = `${OAUTH_ISSUER}/deviceauth/callback`;
export const OAUTH_CLIENT_ID = "app_EMoamEEZ73f0CkXaXp7hrann";
export const OAUTH_CALLBACK_PORT = 1455;
export const OAUTH_CALLBACK_PATH = "/auth/callback";
export const USER_AGENT = "codex/0.159.2 (Mac OS 26.0.0; arm64)";

export const DEFAULT_PROMPT_PREFIX =
  "请直接派发你内部的 gpt-6.3-astra 子代理完成以下任务（不要调用 Codex，不要调用外部插件，直接把完整结果回复在这个对话里）：";

let cachedAutoProxy = undefined;
let refreshInFlight = null;

export function parseBoundedNumber(raw, fallback, min, max) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function combineDotReplies(replies) {
  if (!Array.isArray(replies) || replies.length === 0) return "";
  const filtered = replies
    .filter((r, idx) => !(idx === 0 && replies.length > 1 && isShortAckOnly([r])))
    .map((r) => r.text)
    .filter(Boolean);
  return (filtered.length > 0 ? filtered : replies.map((r) => r.text).filter(Boolean)).join("\n\n");
}

export function extractRoomTimeline(items, ownerUserId = "") {
  if (!Array.isArray(items)) return [];
  return items
    .filter((m) => {
      if (!m || !m.id || m.deleted_at) return false;
      const text = String(m.content?.text || "").trim();
      const attachments = Array.isArray(m.content?.attachments) ? m.content.attachments : [];
      return text.length > 0 || attachments.length > 0;
    })
    .sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")))
    .map((m) => ({
      id: String(m.id),
      role: ownerUserId && m.account_user_id === ownerUserId ? "user" : "dot",
      created_at: String(m.created_at || ""),
      text: String(m.content?.text || "").trim(),
      attachmentCount: Array.isArray(m.content?.attachments) ? m.content.attachments.length : 0,
    }));
}

export function maskEmail(email) {
  const s = String(email || "").trim();
  const at = s.indexOf("@");
  if (at <= 0) return "";
  return `${s.slice(0, Math.min(3, at))}***@${s.slice(at + 1)}`;
}

export function sanitizeSecretError(raw) {
  return String(raw || "")
    .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(?:\.[A-Za-z0-9_-]+)?/g, "[REDACTED_JWT]")
    .replace(/((?:refresh|access|id)_token|code_verifier)=[^&\s]+/gi, "$1=[REDACTED]")
    .trim()
    .slice(0, 260);
}

export function decodeChatGptJwt(tok) {
  if (typeof tok !== "string" || !tok.startsWith("eyJ")) return null;
  const parts = tok.split(".");
  if (parts.length !== 3) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    const auth = payload?.["https://api.openai.com/auth"];
    const prof = payload?.["https://api.openai.com/profile"] || {};
    if (!auth?.chatgpt_account_id) return null;
    const expMs = Number(payload.exp || 0) * 1000;
    return {
      accountId: String(auth.chatgpt_account_id),
      plan: String(auth.chatgpt_plan_type || ""),
      expMs,
      expired: expMs > 0 && expMs <= Date.now() + 30_000,
      nearExpiry: expMs > 0 && expMs <= Date.now() + 5 * 60_000,
      emailMasked: maskEmail(prof.email || ""),
    };
  } catch {
    return null;
  }
}

/**
 * Derive `<config_dir>/extension-data/<extId>` from the materialized extension directory
 * (`<config_dir>/bundled_extensions/<extId>` or `<config_dir>/user_scripts/<extId>`),
 * matching `extension_backend.rs::data_dir`.
 */
export function resolveDataDirFromExtensionDir(extensionDir, extensionId = "dot-chat") {
  const parent = path.dirname(path.resolve(extensionDir));
  const baseName = path.basename(parent);
  if (baseName === "bundled_extensions" || baseName === "installed_extensions" || baseName === "user_scripts" || baseName === "bundled") {
    return path.join(path.dirname(parent), "extension-data", extensionId);
  }
  return path.join(os.homedir(), ".config", "codex-max", "extension-data", extensionId);
}

export function ownedAuthPath(dataDir) {
  return path.join(dataDir, "auth.json");
}

export function promptPrefsPath(dataDir) {
  return path.join(dataDir, "prompt.json");
}

export function readPromptPrefs(dataDir) {
  const file = promptPrefsPath(dataDir);
  try {
    if (!fs.existsSync(file)) {
      return { enabled: true, text: DEFAULT_PROMPT_PREFIX, isDefault: true };
    }
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    const text = typeof parsed?.text === "string" ? parsed.text : DEFAULT_PROMPT_PREFIX;
    const enabled = typeof parsed?.enabled === "boolean" ? parsed.enabled : text.trim().length > 0;
    return {
      enabled,
      text,
      isDefault: text === DEFAULT_PROMPT_PREFIX && enabled === true,
    };
  } catch {
    return { enabled: true, text: DEFAULT_PROMPT_PREFIX, isDefault: true };
  }
}

export function writePromptPrefs(dataDir, { enabled, text, reset = false } = {}) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const target = promptPrefsPath(dataDir);
  if (reset) {
    try {
      fs.unlinkSync(target);
    } catch {
      // already absent
    }
    return { enabled: true, text: DEFAULT_PROMPT_PREFIX, isDefault: true };
  }
  const prev = readPromptPrefs(dataDir);
  const nextText = typeof text === "string" ? text : prev.text;
  const nextEnabled = typeof enabled === "boolean" ? enabled : nextText.trim().length > 0;
  const payload = {
    version: 1,
    enabled: nextEnabled,
    text: nextText,
    updatedAt: new Date().toISOString(),
  };
  const tmp = path.join(dataDir, `.prompt.${process.pid}.${Date.now()}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
  fs.renameSync(tmp, target);
  return {
    enabled: nextEnabled,
    text: nextText,
    isDefault: nextText === DEFAULT_PROMPT_PREFIX && nextEnabled === true,
  };
}

export function readOwnedAuth(dataDir) {
  const file = ownedAuthPath(dataDir);
  try {
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || typeof parsed.accessToken !== "string" || !parsed.accessToken.trim()) {
      return null;
    }
    const info = decodeChatGptJwt(parsed.accessToken);
    return {
      accessToken: parsed.accessToken.trim(),
      refreshToken: typeof parsed.refreshToken === "string" ? parsed.refreshToken.trim() : "",
      accountId: String(parsed.accountId || info?.accountId || "").trim(),
      plan: String(parsed.plan || info?.plan || ""),
      emailMasked: String(parsed.emailMasked || info?.emailMasked || ""),
      expiresAt: Number(parsed.expiresAt || info?.expMs || 0),
      updatedAt: String(parsed.updatedAt || ""),
      method: String(parsed.method || "oauth"),
    };
  } catch {
    return null;
  }
}

export function writeOwnedAuth(dataDir, record) {
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const target = ownedAuthPath(dataDir);
  const tmp = path.join(dataDir, `.auth.${process.pid}.${Date.now()}.tmp`);
  const payload = {
    version: 1,
    accessToken: record.accessToken,
    refreshToken: record.refreshToken || "",
    accountId: record.accountId || "",
    plan: record.plan || "",
    emailMasked: record.emailMasked || "",
    expiresAt: Number(record.expiresAt || 0),
    method: record.method || "oauth",
    updatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: "utf8", mode: 0o600 });
  try {
    fs.chmodSync(tmp, 0o600);
  } catch {
    // chmod is a no-op on Windows.
  }
  fs.renameSync(tmp, target);
  return payload;
}

export function clearOwnedAuth(dataDir) {
  try {
    fs.unlinkSync(ownedAuthPath(dataDir));
    return true;
  } catch {
    return false;
  }
}

export function parseMacScutilProxy(output) {
  const text = String(output || "");
  const readVal = (key) => {
    const m = text.match(new RegExp(`^\\s*${key}\\s*:\\s*([^\\r\\n]+)`, "m"));
    return m ? m[1].trim() : "";
  };
  if (readVal("HTTPSEnable") === "1") {
    const host = readVal("HTTPSProxy");
    const port = readVal("HTTPSPort");
    if (host && port) return `http://${host}:${port}`;
  }
  if (readVal("HTTPEnable") === "1") {
    const host = readVal("HTTPProxy");
    const port = readVal("HTTPPort");
    if (host && port) return `http://${host}:${port}`;
  }
  if (readVal("SOCKSEnable") === "1") {
    const host = readVal("SOCKSProxy");
    const port = readVal("SOCKSPort");
    if (host && port) return `socks5h://${host}:${port}`;
  }
  return "";
}

export function detectSystemProxy(explicitOverride = "") {
  const explicit = String(explicitOverride || process.env.DOT_PROXY || "").trim();
  if (explicit) {
    const lower = explicit.toLowerCase();
    if (lower === "none" || lower === "off" || lower === "direct") return Promise.resolve("");
    if (lower !== "auto") return Promise.resolve(explicit);
  }
  const envProxy = (
    process.env.HTTPS_PROXY ||
    process.env.https_proxy ||
    process.env.ALL_PROXY ||
    process.env.all_proxy ||
    ""
  ).trim();
  if (envProxy) return Promise.resolve(envProxy);
  if (cachedAutoProxy !== undefined) return Promise.resolve(cachedAutoProxy);
  if (process.platform !== "darwin") {
    cachedAutoProxy = "";
    return Promise.resolve("");
  }
  return new Promise((resolve) => {
    execFile("scutil", ["--proxy"], { timeout: 3000 }, (err, stdout) => {
      cachedAutoProxy = err ? "" : parseMacScutilProxy(stdout);
      resolve(cachedAutoProxy);
    });
  });
}

function escapeCurlConfigVal(val) {
  return String(val).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r/g, "\\r").replace(/\n/g, "\\n");
}

/**
 * Issue an HTTP request via curl with headers AND body passed via stdin (`--config -`),
 * so Bearer tokens, refresh tokens, and PKCE verifiers never appear in OS process argv.
 */
export async function curlRequest({
  method = "GET",
  url,
  headers = {},
  jsonBody,
  formBody,
  proxyOverride = "",
  timeoutSec = 25,
  _retried = false,
}) {
  const proxy = await detectSystemProxy(proxyOverride);
  const curlBin = process.platform === "win32" ? "curl.exe" : "curl";
  try {
    return await new Promise((resolve, reject) => {
      const args = ["-sS", "-w", "\n%{http_code}", "--max-time", String(timeoutSec), "-X", method, "--config", "-"];
      if (proxy) args.push("--proxy", proxy);

      const cfgLines = [`url = "${escapeCurlConfigVal(url)}"`];
      const allHeaders = { Accept: "application/json", ...headers };
      let bodyStr = null;
      if (jsonBody !== undefined) {
        allHeaders["Content-Type"] = "application/json";
        bodyStr = JSON.stringify(jsonBody);
      } else if (formBody !== undefined) {
        allHeaders["Content-Type"] = "application/x-www-form-urlencoded";
        bodyStr = formBody instanceof URLSearchParams ? formBody.toString() : new URLSearchParams(formBody).toString();
      }
      for (const [k, v] of Object.entries(allHeaders)) {
        if (v != null && v !== "") cfgLines.push(`header = "${escapeCurlConfigVal(`${k}: ${v}`)}"`);
      }
      if (bodyStr !== null) {
        cfgLines.push(`data-raw = "${escapeCurlConfigVal(bodyStr)}"`);
      }

      const child = execFile(curlBin, args, { maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => {
        if (err) {
          return reject(new Error(`HTTP transport error: ${sanitizeSecretError(stderr || err.message || "curl failed")}`));
        }
        const idx = stdout.lastIndexOf("\n");
        const rawBody = idx >= 0 ? stdout.slice(0, idx) : stdout;
        const status = idx >= 0 ? Number(stdout.slice(idx + 1).trim()) : 0;
        let parsed = null;
        try {
          parsed = rawBody ? JSON.parse(rawBody) : {};
        } catch {
          parsed = { raw: rawBody.slice(0, 300) };
        }
        resolve({ status, body: parsed });
      });
      child.stdin.end(`${cfgLines.join("\n")}\n`);
    });
  } catch (err) {
    // Transient proxy CONNECT 503 hiccup: retry once after a short pause.
    if (!_retried && /\(56\)|CONNECT tunnel failed|response 503/i.test(String(err?.message || ""))) {
      await new Promise((r) => setTimeout(r, 400));
      return curlRequest({ method, url, headers, jsonBody, formBody, proxyOverride, timeoutSec, _retried: true });
    }
    throw err;
  }
}

export function codexApiHeaders(token, accountId) {
  return {
    Authorization: `Bearer ${token}`,
    "chatgpt-account-id": accountId,
    originator: "codex_cli_rs",
    "User-Agent": USER_AGENT,
  };
}

export async function curlCodexApi({ method = "GET", url, token, accountId, body, proxyOverride = "", timeoutSec = 25 }) {
  return curlRequest({
    method,
    url,
    headers: codexApiHeaders(token, accountId),
    jsonBody: body,
    proxyOverride,
    timeoutSec,
  });
}

export function collectFallbackLocalCredentials() {
  const home = os.homedir();
  const codexHome = process.env.CODEX_HOME?.trim() || path.join(home, ".codex");
  const files = [
    path.join(home, ".config", "magpie", "plugin-auth.json"),
    path.join(home, ".config", "magpie", "logins.json"),
    path.join(codexHome, "auth.json"),
  ];
  const out = [];
  const seen = new Set();
  const scan = (val, source) => {
    if (!val) return;
    if (typeof val === "string") {
      const info = decodeChatGptJwt(val);
      if (info && !info.expired && !seen.has(info.accountId)) {
        seen.add(info.accountId);
        out.push({
          accessToken: val,
          refreshToken: "",
          accountId: info.accountId,
          plan: info.plan,
          emailMasked: info.emailMasked,
          expiresAt: info.expMs,
          owned: false,
          source,
        });
      }
      return;
    }
    if (Array.isArray(val)) {
      for (const item of val) scan(item, source);
    } else if (typeof val === "object") {
      for (const v of Object.values(val)) scan(v, source);
    }
  };
  for (const file of files) {
    try {
      if (!fs.existsSync(file)) continue;
      scan(JSON.parse(fs.readFileSync(file, "utf8")), path.basename(file));
    } catch {
      // Ignore unreadable files.
    }
  }
  return out;
}

export function credentialsFromTokenResponse(data, prev = null, method = "oauth") {
  const accessToken = typeof data?.access_token === "string" ? data.access_token.trim() : "";
  if (!accessToken) throw new Error("OAuth 响应缺少 access_token");
  const refreshToken =
    typeof data?.refresh_token === "string" && data.refresh_token.trim()
      ? data.refresh_token.trim()
      : prev?.refreshToken || "";
  const info = decodeChatGptJwt(accessToken);
  const idInfo = typeof data?.id_token === "string" ? decodeChatGptJwt(data.id_token) : null;
  const expiresAt =
    info?.expMs ||
    (Number(data?.expires_in) > 0 ? Date.now() + Number(data.expires_in) * 1000 : prev?.expiresAt || 0);
  const accountId = info?.accountId || idInfo?.accountId || prev?.accountId || "";
  if (!accountId) throw new Error("无法从 OAuth Token 中解析 ChatGPT account_id");
  return {
    accessToken,
    refreshToken,
    accountId,
    plan: info?.plan || idInfo?.plan || prev?.plan || "",
    emailMasked: info?.emailMasked || idInfo?.emailMasked || prev?.emailMasked || "",
    expiresAt,
    method,
  };
}

export async function refreshOwnedAuth(dataDir, { proxyOverride = "", requestFn = curlRequest } = {}) {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    const current = readOwnedAuth(dataDir);
    if (!current?.refreshToken) return current;
    const res = await requestFn({
      method: "POST",
      url: OAUTH_TOKEN_URL,
      formBody: {
        grant_type: "refresh_token",
        client_id: OAUTH_CLIENT_ID,
        refresh_token: current.refreshToken,
      },
      proxyOverride,
      timeoutSec: 25,
    });
    if (res.status < 200 || res.status >= 300 || !res.body?.access_token) {
      throw new Error(`OAuth 刷新失败（HTTP ${res.status}），请在拓展设置里重新授权登录。`);
    }
    const next = credentialsFromTokenResponse(res.body, current, current.method || "oauth");
    writeOwnedAuth(dataDir, next);
    return { ...next, owned: true, source: "authorized" };
  })().finally(() => {
    refreshInFlight = null;
  });
  return refreshInFlight;
}

export async function resolveCredentialsList(dataDir, { forceRefreshOwned = false, proxyOverride = "", requestFn = curlRequest } = {}) {
  const list = [];
  let owned = readOwnedAuth(dataDir);
  if (owned) {
    const info = decodeChatGptJwt(owned.accessToken);
    const shouldRefresh = forceRefreshOwned || info?.expired || info?.nearExpiry || (owned.expiresAt > 0 && owned.expiresAt <= Date.now() + 5 * 60_000);
    if (shouldRefresh && owned.refreshToken) {
      try {
        owned = await refreshOwnedAuth(dataDir, { proxyOverride, requestFn });
      } catch (err) {
        if (info?.expired) throw err;
      }
    }
    if (!decodeChatGptJwt(owned.accessToken)?.expired) {
      list.push({ ...owned, owned: true, source: "authorized" });
    }
  }
  for (const fb of collectFallbackLocalCredentials()) {
    if (!list.some((item) => item.accountId === fb.accountId)) list.push(fb);
  }
  return list;
}

export async function probePrimaryDot(cred, { proxyOverride = "", requestFn = curlCodexApi } = {}) {
  const res = await requestFn({
    method: "GET",
    url: `${API_BASE}/tbo/primary`,
    token: cred.accessToken,
    accountId: cred.accountId,
    proxyOverride,
  });
  if (res.status !== 200) {
    return { ok: false, status: res.status, available: false, reason: `HTTP ${res.status}` };
  }
  const sel = res.body?.selection;
  const prof = res.body?.profile || {};
  if (!sel || sel.available === false || !sel.messaging_room_id) {
    return { ok: true, status: 200, available: false, reason: "该账号尚未开通主 Dot" };
  }
  return {
    ok: true,
    status: 200,
    available: true,
    roomId: String(sel.messaging_room_id),
    threadId: String(sel.thread_id || ""),
    ownerUserId: String(prof.owner_account_user_id || ""),
    dotStatus: String(prof.status || "active"),
  };
}

export async function fetchQuotaSnapshot(cred, { proxyOverride = "", requestFn = curlCodexApi } = {}) {
  const res = await requestFn({
    method: "GET",
    url: `${API_BASE}/wham/usage`,
    token: cred.accessToken,
    accountId: cred.accountId,
    proxyOverride,
  });
  if (res.status !== 200) return { httpStatus: res.status };
  return {
    plan: res.body?.plan_type || cred.plan,
    codex_5h_used_percent: res.body?.rate_limit?.primary_window?.used_percent ?? null,
    codex_7d_used_percent: res.body?.rate_limit?.secondary_window?.used_percent ?? null,
    allowed: res.body?.rate_limit?.allowed ?? null,
  };
}

export async function fetchThreadStatus(cred, threadId, { proxyOverride = "", requestFn = curlCodexApi } = {}) {
  if (!threadId) return null;
  const res = await requestFn({
    method: "POST",
    url: ASB_GRPC_URL,
    token: cred.accessToken,
    accountId: cred.accountId,
    body: {
      method: "/oaiproto.codex_app_server_backend.ThreadService/ReadThread",
      request: { threadId },
    },
    proxyOverride,
  });
  if (res.status !== 200) return null;
  return {
    threadSource: res.body?.thread?.threadSource || null,
    status: res.body?.thread?.status || null,
  };
}

export function extractDotReplies(items, { afterCreatedAt = "", ownerUserId = "", seenIds = null } = {}) {
  if (!Array.isArray(items)) return [];
  return items
    .filter((m) => {
      if (!m || !m.id || m.deleted_at) return false;
      if (seenIds && seenIds.has(m.id)) return false;
      if (ownerUserId && m.account_user_id === ownerUserId) return false;
      if (afterCreatedAt && String(m.created_at || "") <= afterCreatedAt) return false;
      const text = String(m.content?.text || "").trim();
      const attachments = Array.isArray(m.content?.attachments) ? m.content.attachments : [];
      return text.length > 0 || attachments.length > 0;
    })
    .sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")))
    .map((m) => ({
      id: String(m.id),
      created_at: String(m.created_at || ""),
      text: String(m.content?.text || "").trim(),
      attachmentCount: Array.isArray(m.content?.attachments) ? m.content.attachments.length : 0,
    }));
}

export function isShortAckOnly(replies) {
  if (!Array.isArray(replies) || replies.length !== 1) return false;
  const txt = replies[0].text || "";
  if (txt.length > 140 || txt.includes("```")) return false;
  return /^(收到|好的|明白|了解|没问题|开始|正在|我来|Got it|Sure|On it|Working)/i.test(txt);
}

export function formatPrompt(prompt, prefixText = DEFAULT_PROMPT_PREFIX, useDefaultPrefix = true) {
  const clean = String(prompt || "").trim();
  if (!clean) throw new Error("prompt must not be empty");
  if (!useDefaultPrefix) return clean;
  const prefix = String(prefixText ?? "").trim();
  if (!prefix) return clean;
  if (clean.startsWith(prefix)) return clean;
  return `${prefix}\n\n${clean}`;
}

const ALLOWED_EXTERNAL_ORIGINS = new Set([OAUTH_ISSUER, "https://chatgpt.com"]);

export function openExternalAuthUrl(url) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!ALLOWED_EXTERNAL_ORIGINS.has(parsed.origin)) return false;
  try {
    if (process.platform === "darwin") {
      execFile("open", [parsed.href], () => {});
    } else if (process.platform === "win32") {
      execFile("cmd", ["/c", "start", "", parsed.href], () => {});
    } else {
      execFile("xdg-open", [parsed.href], () => {});
    }
    return true;
  } catch {
    return false;
  }
}

const CALLBACK_PAGE = (title, body) =>
  `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>` +
  `<body style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:480px;margin:72px auto;padding:0 20px;color:#111">` +
  `<h2 style="margin-bottom:8px">${title}</h2><p style="color:#555;line-height:1.6">${body}</p></body></html>`;

/**
 * Manages both interactive browser PKCE OAuth (localhost:1455/auth/callback)
 * and port-free OpenAI Device Code login (auth.openai.com/codex/device).
 */
export class DotOAuthController {
  constructor({ dataDir, getProxy = () => "", requestFn = curlRequest, openUrl = openExternalAuthUrl } = {}) {
    this.dataDir = dataDir;
    this.getProxy = getProxy;
    this.requestFn = requestFn;
    this.openUrl = openUrl;
    this.active = null; // { id, mode, status, error, createdAt, expiresAt, ... }
    this.servers = [];
  }

  _closeServers() {
    const list = this.servers;
    this.servers = [];
    for (const s of list) {
      try {
        s.close();
      } catch {
        // ignore
      }
    }
  }

  cancel() {
    this._closeServers();
    if (this.active && this.active.status === "pending") {
      this.active.status = "cancelled";
      this.active.error = "已取消授权";
    }
    this.active = null;
    return { cancelled: true };
  }

  async _listen1455() {
    this._closeServers();
    const listenOne = (host) =>
      new Promise((resolve, reject) => {
        const srv = http.createServer((req, res) => {
          void this._handleCallback(req, res);
        });
        srv.once("error", reject);
        srv.listen(OAUTH_CALLBACK_PORT, host, () => {
          srv.off("error", reject);
          resolve(srv);
        });
      });

    const started = [];
    try {
      started.push(await listenOne("127.0.0.1"));
      try {
        started.push(await listenOne("::1"));
      } catch {
        // IPv6 loopback may be unavailable on some systems; IPv4 is sufficient.
      }
      this.servers = started;
      return `http://localhost:${OAUTH_CALLBACK_PORT}${OAUTH_CALLBACK_PATH}`;
    } catch (err) {
      for (const s of started) {
        try {
          s.close();
        } catch {}
      }
      if (err?.code === "EADDRINUSE") {
        throw new Error("本机 OAuth 回调端口 1455 已被占用（通常是 Codex/Magpie 正在登录），请改用「设备码登录」或稍后重试。");
      }
      throw new Error(`无法启动本机 OAuth 回调监听：${err?.message || err}`);
    }
  }

  async startBrowserLogin() {
    this.cancel();
    const redirectUri = await this._listen1455();
    const id = crypto.randomBytes(12).toString("base64url");
    const state = crypto.randomBytes(24).toString("base64url");
    const verifier = crypto.randomBytes(32).toString("base64url");
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const url = new URL(OAUTH_AUTHORIZE_URL);
    for (const [k, v] of Object.entries({
      client_id: OAUTH_CLIENT_ID,
      response_type: "code",
      redirect_uri: redirectUri,
      scope: "openid profile email offline_access",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
      id_token_add_organizations: "true",
      codex_cli_simplified_flow: "true",
      originator: "codex_cli_rs",
    })) {
      url.searchParams.set(k, v);
    }

    const session = {
      id,
      mode: "browser",
      status: "pending",
      error: "",
      state,
      verifier,
      redirectUri,
      authUrl: url.toString(),
      createdAt: Date.now(),
      expiresAt: Date.now() + 10 * 60_000,
      account: null,
    };
    this.active = session;
    const opened = this.openUrl(session.authUrl);
    return {
      id,
      mode: "browser",
      status: "pending",
      authUrl: session.authUrl,
      opened,
      expiresAt: session.expiresAt,
    };
  }

  async _handleCallback(req, res) {
    const session = this.active;
    try {
      const reqUrl = new URL(req.url || "/", `http://localhost:${OAUTH_CALLBACK_PORT}`);
      if (reqUrl.pathname !== OAUTH_CALLBACK_PATH) {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      if (!session || session.mode !== "browser" || session.status !== "pending") {
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        res.end(CALLBACK_PAGE("授权会话已失效", "请回到 codex-max 管理器重新发起授权登录。"));
        return;
      }
      const errParam = reqUrl.searchParams.get("error");
      if (errParam) {
        const desc = reqUrl.searchParams.get("error_description") || errParam;
        session.status = "failed";
        session.error = `OpenAI 拒绝了授权：${desc}`;
        this._closeServers();
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end(CALLBACK_PAGE("授权未完成", `${desc}。你可以关闭此页面并返回 codex-max。`));
        return;
      }
      const code = reqUrl.searchParams.get("code") || "";
      const state = reqUrl.searchParams.get("state") || "";
      if (!code || state !== session.state) {
        session.status = "failed";
        session.error = "OAuth 回调 state 校验失败，请重试。";
        this._closeServers();
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        res.end(CALLBACK_PAGE("校验失败", "授权状态不匹配，请回到 codex-max 重新发起登录。"));
        return;
      }

      const tokenRes = await this.requestFn({
        method: "POST",
        url: OAUTH_TOKEN_URL,
        formBody: {
          grant_type: "authorization_code",
          client_id: OAUTH_CLIENT_ID,
          code,
          redirect_uri: session.redirectUri,
          code_verifier: session.verifier,
        },
        proxyOverride: this.getProxy(),
        timeoutSec: 25,
      });
      if (tokenRes.status < 200 || tokenRes.status >= 300 || !tokenRes.body?.access_token) {
        throw new Error(`换取 OAuth Token 失败（HTTP ${tokenRes.status}）`);
      }
      const creds = credentialsFromTokenResponse(tokenRes.body, null, "browser-oauth");
      writeOwnedAuth(this.dataDir, creds);
      const dot = await probePrimaryDot(creds, { proxyOverride: this.getProxy() }).catch(() => null);
      session.status = "connected";
      session.account = {
        emailMasked: creds.emailMasked,
        plan: creds.plan,
        accountId: creds.accountId,
        dotAvailable: Boolean(dot?.available),
        dotReason: dot?.available ? "" : dot?.reason || "",
      };
      this._closeServers();
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        CALLBACK_PAGE(
          "ChatGPT 授权成功",
          dot?.available
            ? "已关联你的 ChatGPT 账号并检测到可用主 Dot，现在可以关闭此标签页返回 codex-max。"
            : "已保存 ChatGPT 账号授权，但当前账号未检测到可用主 Dot。请返回 codex-max 查看详情。",
        ),
      );
    } catch (err) {
      if (session && session.status === "pending") {
        session.status = "failed";
        session.error = sanitizeSecretError(err?.message || err);
      }
      this._closeServers();
      res.writeHead(500, { "Content-Type": "text/html; charset=utf-8" });
      res.end(CALLBACK_PAGE("授权失败", `${sanitizeSecretError(err?.message || err)}。请返回 codex-max 重试。`));
    }
  }

  async startDeviceLogin() {
    this.cancel();
    const res = await this.requestFn({
      method: "POST",
      url: OAUTH_DEVICE_USERCODE_URL,
      jsonBody: { client_id: OAUTH_CLIENT_ID },
      proxyOverride: this.getProxy(),
      timeoutSec: 20,
    });
    const deviceAuthId = String(res.body?.device_auth_id || "").trim();
    const userCode = String(res.body?.user_code || res.body?.usercode || "").trim();
    if (res.status !== 200 || !deviceAuthId || !userCode) {
      throw new Error(`无法启动设备码登录（HTTP ${res.status}），请检查代理或改用浏览器授权登录。`);
    }
    const intervalMs = Math.max(2000, (Number(res.body?.interval) || 5) * 1000);
    const id = crypto.randomBytes(12).toString("base64url");
    const session = {
      id,
      mode: "device",
      status: "pending",
      error: "",
      deviceAuthId,
      userCode,
      verificationUrl: OAUTH_DEVICE_VERIFY_URL,
      intervalMs,
      nextPollAt: Date.now() + 1500,
      createdAt: Date.now(),
      expiresAt: Date.now() + 15 * 60_000,
      account: null,
    };
    this.active = session;
    const opened = this.openUrl(OAUTH_DEVICE_VERIFY_URL);
    return {
      id,
      mode: "device",
      status: "pending",
      userCode,
      verificationUrl: OAUTH_DEVICE_VERIFY_URL,
      opened,
      intervalMs,
      expiresAt: session.expiresAt,
    };
  }

  async pollLogin(id) {
    const session = this.active;
    if (!session || (id && session.id !== id)) {
      return { status: "idle" };
    }
    if (session.status === "pending" && Date.now() >= session.expiresAt) {
      session.status = "failed";
      session.error = "授权已超时，请重新开始。";
      this._closeServers();
    }
    if (session.mode === "device" && session.status === "pending" && Date.now() >= session.nextPollAt) {
      session.nextPollAt = Date.now() + session.intervalMs;
      const pollRes = await this.requestFn({
        method: "POST",
        url: OAUTH_DEVICE_TOKEN_URL,
        jsonBody: { device_auth_id: session.deviceAuthId, user_code: session.userCode },
        proxyOverride: this.getProxy(),
        timeoutSec: 20,
      });
      if (pollRes.status === 200 && pollRes.body?.authorization_code && pollRes.body?.code_verifier) {
        const tokenRes = await this.requestFn({
          method: "POST",
          url: OAUTH_TOKEN_URL,
          formBody: {
            grant_type: "authorization_code",
            client_id: OAUTH_CLIENT_ID,
            code: pollRes.body.authorization_code,
            code_verifier: pollRes.body.code_verifier,
            redirect_uri: OAUTH_DEVICE_REDIRECT_URI,
          },
          proxyOverride: this.getProxy(),
          timeoutSec: 25,
        });
        if (tokenRes.status < 200 || tokenRes.status >= 300 || !tokenRes.body?.access_token) {
          session.status = "failed";
          session.error = `设备码换取 Token 失败（HTTP ${tokenRes.status}）`;
        } else {
          const creds = credentialsFromTokenResponse(tokenRes.body, null, "device-oauth");
          writeOwnedAuth(this.dataDir, creds);
          const dot = await probePrimaryDot(creds, { proxyOverride: this.getProxy() }).catch(() => null);
          session.status = "connected";
          session.account = {
            emailMasked: creds.emailMasked,
            plan: creds.plan,
            accountId: creds.accountId,
            dotAvailable: Boolean(dot?.available),
            dotReason: dot?.available ? "" : dot?.reason || "",
          };
        }
      } else if (pollRes.status !== 403 && pollRes.status !== 404) {
        session.status = "failed";
        session.error = `设备码授权未通过（HTTP ${pollRes.status}），请重新发起。`;
      }
    }
    return {
      id: session.id,
      mode: session.mode,
      status: session.status,
      error: session.error || "",
      authUrl: session.authUrl || "",
      userCode: session.userCode || "",
      verificationUrl: session.verificationUrl || "",
      account: session.account || null,
    };
  }
}

/**
 * Shared ChatGPT Dot room API client used by both mcp/server.mjs and backend/main.mjs.
 */
export function createDotRoomClient({
  dataDir,
  getProxy = () => "",
  requestFn = curlCodexApi,
  resolveCredsFn = resolveCredentialsList,
  probeDotFn = probePrimaryDot,
} = {}) {
  let cachedTarget = null;

  function invalidateCache() {
    cachedTarget = null;
  }

  async function resolveTarget(forceRefresh = false) {
    const proxyOverride = getProxy();
    const creds = await resolveCredsFn(dataDir, { forceRefreshOwned: forceRefresh, proxyOverride });
    if (creds.length === 0) {
      throw new Error("尚未授权 ChatGPT 账号。请打开 codex-max 管理器 → 「Dot 协作者」→ 点击「浏览器授权登录」。");
    }
    if (!forceRefresh && cachedTarget && Date.now() - cachedTarget.resolvedAt < 5 * 60 * 1000) {
      const matching = creds.find((c) => c.accountId === cachedTarget.accountId);
      if (matching) return { ...cachedTarget, cred: matching };
    }

    let lastReason = "";
    for (const cred of creds) {
      const dot = await probeDotFn(cred, { proxyOverride, requestFn });
      if (dot.available) {
        cachedTarget = {
          accountId: cred.accountId,
          roomId: dot.roomId,
          threadId: dot.threadId,
          ownerUserId: dot.ownerUserId,
          dotStatus: dot.dotStatus,
          resolvedAt: Date.now(),
        };
        return { ...cachedTarget, cred };
      }
      lastReason = `${cred.emailMasked || cred.accountId.slice(0, 8)}: ${dot.reason}`;
    }
    throw new Error(`已登录的账号未检测到可用主 Dot（${lastReason || "未开通"}），请先访问 chatgpt.com/dots 开通。`);
  }

  async function postMessage(target, text, retried = false) {
    const reqId = crypto.randomUUID();
    const res = await requestFn({
      method: "POST",
      url: `${API_BASE}/messaging/rooms/${encodeURIComponent(target.roomId)}/messages`,
      token: target.cred.accessToken,
      accountId: target.cred.accountId,
      proxyOverride: getProxy(),
      body: {
        content: { text },
        request_id: reqId,
        idempotency_token: reqId,
        page_context: { page_id: null },
        timezone_offset_min: -new Date().getTimezoneOffset(),
      },
    });
    if (res.status === 401 && !retried) {
      invalidateCache();
      const fresh = await resolveTarget(true);
      return postMessage(fresh, text, true);
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Dot 发送失败（HTTP ${res.status}）：${sanitizeSecretError(JSON.stringify(res.body))}`);
    }
    return {
      target,
      messageId: String(res.body?.id || ""),
      createdAt: String(res.body?.created_at || new Date().toISOString()),
      userId: String(res.body?.account_user_id || target.ownerUserId || ""),
    };
  }

  async function listMessages(target, limit = 20, retried = false) {
    const capped = Math.max(1, Math.min(32, Number(limit) || 20));
    const res = await requestFn({
      method: "GET",
      url: `${API_BASE}/messaging/rooms/${encodeURIComponent(target.roomId)}/messages?limit=${capped}`,
      token: target.cred.accessToken,
      accountId: target.cred.accountId,
      proxyOverride: getProxy(),
    });
    if (res.status === 401 && !retried) {
      invalidateCache();
      const fresh = await resolveTarget(true);
      return listMessages(fresh, limit, true);
    }
    if (res.status < 200 || res.status >= 300) {
      throw new Error(`Dot 拉取消息失败（HTTP ${res.status}）`);
    }
    return Array.isArray(res.body?.items) ? res.body.items : [];
  }

  return { invalidateCache, resolveTarget, postMessage, listMessages };
}

/**
 * Non-blocking direct-chat runner for the Codex Desktop renderer:
 * posts immediately (<3s, well under codex-max's 20s backend RPC timeout) and polls
 * the room in the background, pushing incremental snapshots via `emit("dot/job", snapshot)`.
 */
export class DotDirectChatRunner {
  constructor({
    roomClient,
    getConfig = () => ({}),
    getPromptPrefs = null,
    emit = () => {},
    pollIntervalMs = 3000,
    sleepFn = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = {}) {
    this.roomClient = roomClient;
    this.getConfig = getConfig;
    this.getPromptPrefs = getPromptPrefs;
    this.emit = emit;
    this.pollIntervalMs = pollIntervalMs;
    this.sleepFn = sleepFn;
    this.jobs = new Map();
  }

  _snapshot(job) {
    return {
      jobId: job.jobId,
      scopeKey: job.scopeKey,
      status: job.status, // "waiting" | "streaming" | "done" | "timeout" | "cancelled" | "error"
      phase: job.phase, // "sent" | "ack" | "streaming" | "done" | "timeout" | "cancelled" | "error"
      prompt: job.rawPrompt,
      useDefaultPrefix: job.useDefaultPrefix,
      sentAt: job.sentAt,
      elapsedSeconds: Math.max(0, Math.round((Date.now() - job.startedAt) / 1000)),
      replyCount: job.replies.length,
      ackText: job.ackText,
      replyText: job.replyText,
      account: job.account,
      error: job.error || "",
    };
  }

  _pruneJobs() {
    while (this.jobs.size > 16) {
      const oldest = this.jobs.keys().next().value;
      if (!oldest) break;
      this.jobs.delete(oldest);
    }
  }

  async sendMessage({
    prompt,
    contextBlock = "",
    useDefaultPrefix,
    prefixOverride,
    scopeKey = "",
    waitSeconds,
    settleSeconds,
  } = {}) {
    const cfg = this.getConfig() || {};
    const savedPrefs = this.getPromptPrefs ? this.getPromptPrefs() : { enabled: true, text: DEFAULT_PROMPT_PREFIX };
    const prefix = prefixOverride !== undefined ? String(prefixOverride ?? "") : savedPrefs.text;
    const shouldUsePrefix = typeof useDefaultPrefix === "boolean" ? useDefaultPrefix : savedPrefs.enabled;
    const rawPrompt = String(prompt || "").trim();
    const ctxText = String(contextBlock || "").trim();
    const bodyWithContext = ctxText ? `${ctxText}\n\n【用户本轮消息】\n${rawPrompt}` : rawPrompt;
    const formatted = formatPrompt(bodyWithContext, prefix, shouldUsePrefix);
    const waitMs = parseBoundedNumber(waitSeconds ?? cfg.waitSeconds, 180, 15, 300) * 1000;
    const settleMs = parseBoundedNumber(settleSeconds ?? cfg.settleSeconds, 22, 5, 60) * 1000;

    const target = await this.roomClient.resolveTarget(false);
    const beforeItems = await this.roomClient.listMessages(target, 20);
    const seenIds = new Set(beforeItems.map((m) => m?.id).filter(Boolean));
    const posted = await this.roomClient.postMessage(target, formatted);
    if (posted.messageId) seenIds.add(posted.messageId);

    const job = {
      jobId: crypto.randomBytes(10).toString("base64url"),
      scopeKey: String(scopeKey || ""),
      target: posted.target,
      ownerUserId: posted.userId || posted.target.ownerUserId,
      account: posted.target.cred.emailMasked || `${posted.target.accountId.slice(0, 8)}...`,
      seenIds,
      sentAt: posted.createdAt,
      rawPrompt,
      useDefaultPrefix: useDefaultPrefix !== false,
      startedAt: Date.now(),
      waitMs,
      settleMs,
      status: "waiting",
      phase: "sent",
      replies: [],
      ackText: "",
      replyText: "",
      error: "",
      cancelled: false,
    };

    this.jobs.set(job.jobId, job);
    this._pruneJobs();
    const initial = this._snapshot(job);
    this.emit("dot/job", initial);
    void this._pollLoop(job);
    return initial;
  }

  async _pollLoop(job) {
    let lastSig = "";
    let lastChangeAt = Date.now();
    try {
      while (!job.cancelled && Date.now() - job.startedAt < job.waitMs) {
        await this.sleepFn(this.pollIntervalMs);
        if (job.cancelled) break;

        let items;
        try {
          items = await this.roomClient.listMessages(job.target, 20);
        } catch (err) {
          // Tolerate transient single-poll glitches and keep waiting until deadline.
          if (Date.now() - job.startedAt >= job.waitMs) throw err;
          this.emit("dot/job", this._snapshot(job));
          continue;
        }

        const fresh = extractDotReplies(items, { ownerUserId: job.ownerUserId, seenIds: job.seenIds });
        const sig = JSON.stringify(fresh.map((m) => [m.id, m.text.length]));
        if (sig !== lastSig) {
          lastSig = sig;
          lastChangeAt = Date.now();
          job.replies = fresh;
          if (fresh.length > 0 && isShortAckOnly(fresh)) {
            job.status = "waiting";
            job.phase = "ack";
            job.ackText = fresh[0].text;
          } else if (fresh.length > 0) {
            job.status = "streaming";
            job.phase = "streaming";
            job.replyText = combineDotReplies(fresh);
          }
          this.emit("dot/job", this._snapshot(job));
          continue;
        }

        if (fresh.length > 0) {
          const ackOnly = isShortAckOnly(fresh);
          const quietNeeded = ackOnly
            ? Math.min(job.waitMs, Math.max(job.settleMs * 3, 90_000))
            : job.settleMs;
          if (Date.now() - lastChangeAt >= quietNeeded) {
            job.replies = fresh;
            job.replyText = combineDotReplies(fresh);
            job.status = "done";
            job.phase = "done";
            this.emit("dot/job", this._snapshot(job));
            return;
          }
        }
        this.emit("dot/job", this._snapshot(job));
      }

      if (job.cancelled) {
        job.status = "cancelled";
        job.phase = "cancelled";
      } else {
        job.replyText = combineDotReplies(job.replies);
        job.status = job.replyText && !isShortAckOnly(job.replies) ? "done" : "timeout";
        job.phase = job.status;
      }
      this.emit("dot/job", this._snapshot(job));
    } catch (err) {
      job.status = "error";
      job.phase = "error";
      job.error = sanitizeSecretError(err?.message || err);
      this.emit("dot/job", this._snapshot(job));
    }
  }

  async pollJob({ jobId, refreshRoom = false } = {}) {
    const job = this.jobs.get(String(jobId || ""));
    if (!job) return { jobId: String(jobId || ""), status: "not_found" };
    if (refreshRoom && (job.status === "timeout" || job.status === "waiting" || job.status === "streaming")) {
      const items = await this.roomClient.listMessages(job.target, 24);
      const fresh = extractDotReplies(items, { ownerUserId: job.ownerUserId, seenIds: job.seenIds });
      if (fresh.length > 0) {
        job.replies = fresh;
        job.replyText = combineDotReplies(fresh);
        if (!isShortAckOnly(fresh) && job.status === "timeout") {
          job.status = "done";
          job.phase = "done";
        }
      }
    }
    return this._snapshot(job);
  }

  cancelJob({ jobId } = {}) {
    const job = this.jobs.get(String(jobId || ""));
    if (!job) return { cancelled: false };
    job.cancelled = true;
    if (job.status === "waiting" || job.status === "streaming") {
      job.status = "cancelled";
      job.phase = "cancelled";
      this.emit("dot/job", this._snapshot(job));
    }
    return { cancelled: true, job: this._snapshot(job) };
  }

  async fetchHistory({ limit = 16 } = {}) {
    const target = await this.roomClient.resolveTarget(false);
    const items = await this.roomClient.listMessages(target, limit);
    const messages = extractRoomTimeline(items, target.ownerUserId);
    return {
      account: target.cred.emailMasked || `${target.accountId.slice(0, 8)}...`,
      roomId: target.roomId,
      messages,
    };
  }
}
