#!/usr/bin/env node
// Independent codex-max extension MCP server (JSON-RPC 2.0 over stdio, zero runtime deps).
// Bridges Codex chats (DeepSeek or any model) to the user's official ChatGPT Dot room.

import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_PROMPT_PREFIX,
  combineDotReplies,
  createDotRoomClient,
  detectSystemProxy,
  extractDotReplies,
  fetchQuotaSnapshot,
  fetchThreadStatus,
  formatPrompt,
  isShortAckOnly,
  parseBoundedNumber,
  parseMacScutilProxy,
  readPromptPrefs,
  resolveDataDirFromExtensionDir,
  sanitizeSecretError,
} from "../lib/dot-core.mjs";

export { DEFAULT_PROMPT_PREFIX, extractDotReplies, formatPrompt, isShortAckOnly, parseMacScutilProxy };

const SERVER_NAME = "codex-max-dot-chat";
const SERVER_VERSION = "1.4.1";
const THIS_FILE = fileURLToPath(import.meta.url);
const EXTENSION_DIR = path.resolve(path.dirname(THIS_FILE), "..");
const DATA_DIR = process.env.DOT_DATA_DIR?.trim() || resolveDataDirFromExtensionDir(EXTENSION_DIR, "dot-chat");

const roomClient = createDotRoomClient({ dataDir: DATA_DIR });

function getConfiguredPromptPrefs() {
  // Single source of truth: prompt.json edited in Codex main UI; falls back to env / default.
  const prefs = readPromptPrefs(DATA_DIR);
  if (!prefs.isDefault) return prefs;
  if (Object.prototype.hasOwnProperty.call(process.env, "DOT_PROMPT_PREFIX")) {
    const envText = String(process.env.DOT_PROMPT_PREFIX ?? "");
    return { enabled: envText.trim().length > 0, text: envText };
  }
  return prefs;
}

function resolveUsePrefixFlag(args, defaultEnabled = true) {
  if (typeof args?.use_default_prefix === "boolean") return args.use_default_prefix;
  if (typeof args?.use_astra_subagent === "boolean") return args.use_astra_subagent;
  return defaultEnabled;
}

const TOOLS = [
  {
    name: "dot_ask",
    description:
      "Send a task/question to the user's official ChatGPT Dot (which can delegate to internal subagents without spending Codex quota) and wait for its multi-part reply. Include relevant code/context in prompt because Dot cannot see local files directly.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: {
          type: "string",
          description: "Self-contained task prompt with relevant code/error context.",
        },
        use_default_prefix: {
          type: "boolean",
          description: "Prepend the user's configured default prompt prefix from extension settings (default true; pass false for raw prompt).",
          default: true,
        },
        wait_seconds: {
          type: "number",
          description: "Max seconds to wait for Dot's reply (15-300; defaults to extension config).",
        },
        settle_seconds: {
          type: "number",
          description: "Quiet seconds after the last non-ack reply before considering multi-part output finished (5-60).",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "dot_send",
    description:
      "Send a message to the user's official ChatGPT Dot and return immediately without waiting (for very long jobs). Follow up with dot_read using after_created_at=sent_at.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Message to send to Dot." },
        use_default_prefix: {
          type: "boolean",
          description: "Prepend the user's configured default prompt prefix (default true; pass false for raw messages).",
          default: true,
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "dot_read",
    description:
      "Read recent replies from the user's ChatGPT Dot room. Use after dot_send or when dot_ask returned early before Dot finished streaming all message chunks.",
    inputSchema: {
      type: "object",
      properties: {
        after_created_at: {
          type: "string",
          description: "ISO timestamp (sent_at from dot_send/dot_ask); only return Dot replies newer than this.",
        },
        limit: {
          type: "number",
          description: "Max room messages to inspect (1-32, default 12).",
          default: 12,
        },
      },
    },
  },
  {
    name: "dot_status",
    description:
      "Check official Dot room connectivity, authorization source, threadSource (aeon), active proxy, and current Codex 5h/7d quota percentages (read-only).",
    inputSchema: { type: "object", properties: {} },
  },
];

async function handleToolCall(name, args = {}) {
  const promptPrefs = getConfiguredPromptPrefs();
  const defaultPrefix = promptPrefs.text;
  const defaultWaitSec = parseBoundedNumber(process.env.DOT_WAIT_SECONDS, 180, 15, 300);
  const defaultSettleSec = parseBoundedNumber(process.env.DOT_SETTLE_SECONDS, 22, 5, 60);

  if (name === "dot_status") {
    const target = await roomClient.resolveTarget(false);
    const [quota, thread, proxy] = await Promise.all([
      fetchQuotaSnapshot(target.cred),
      fetchThreadStatus(target.cred, target.threadId).catch(() => null),
      detectSystemProxy(),
    ]);
    return {
      ok: true,
      account: target.cred.emailMasked || `${target.accountId.slice(0, 8)}...`,
      source: target.cred.source,
      proxy: proxy || "direct",
      dotStatus: target.dotStatus,
      roomId: target.roomId,
      thread,
      codexQuota: quota,
      defaultPromptPrefixPreview: promptPrefs.enabled && defaultPrefix.trim() ? `${defaultPrefix.trim().slice(0, 80)}...` : "(disabled/empty)",
    };
  }

  if (name === "dot_send") {
    const text = formatPrompt(args.prompt, defaultPrefix, resolveUsePrefixFlag(args, promptPrefs.enabled));
    const target = await roomClient.resolveTarget(false);
    const posted = await roomClient.postMessage(target, text);
    return {
      sent: true,
      message_id: posted.messageId,
      sent_at: posted.createdAt,
      hint: "Call dot_read with after_created_at set to sent_at after ~30-90s to collect Dot's reply.",
    };
  }

  if (name === "dot_read") {
    const target = await roomClient.resolveTarget(false);
    const [items, thread] = await Promise.all([
      roomClient.listMessages(target, args.limit ?? 12),
      fetchThreadStatus(target.cred, target.threadId).catch(() => null),
    ]);
    const replies = extractDotReplies(items, {
      afterCreatedAt: String(args.after_created_at || ""),
      ownerUserId: target.ownerUserId,
    });
    return {
      reply_count: replies.length,
      thread_status: thread?.status || null,
      latest_created_at: replies.at(-1)?.created_at || null,
      reply_text: replies.map((r) => r.text).filter(Boolean).join("\n\n---\n\n"),
      replies: replies.map((r) => ({ id: r.id, created_at: r.created_at, chars: r.text.length, attachments: r.attachmentCount })),
    };
  }

  if (name === "dot_ask") {
    const text = formatPrompt(args.prompt, defaultPrefix, resolveUsePrefixFlag(args, promptPrefs.enabled));
    const waitMs = parseBoundedNumber(args.wait_seconds, defaultWaitSec, 15, 300) * 1000;
    const settleMs = parseBoundedNumber(args.settle_seconds, defaultSettleSec, 5, 60) * 1000;

    const target = await roomClient.resolveTarget(false);
    const beforeItems = await roomClient.listMessages(target, 20);
    const seenIds = new Set(beforeItems.map((m) => m?.id).filter(Boolean));
    const startedAt = Date.now();
    const posted = await roomClient.postMessage(target, text);
    if (posted.messageId) seenIds.add(posted.messageId);

    let lastSig = "";
    let lastChangeAt = Date.now();
    let replies = [];
    let settled = false;

    while (Date.now() - startedAt < waitMs) {
      await new Promise((r) => setTimeout(r, 3000));
      const items = await roomClient.listMessages(posted.target, 20);
      const fresh = extractDotReplies(items, {
        ownerUserId: posted.userId || posted.target.ownerUserId,
        seenIds,
      });
      const sig = JSON.stringify(fresh.map((m) => [m.id, m.text.length]));
      if (sig !== lastSig) {
        lastSig = sig;
        lastChangeAt = Date.now();
        replies = fresh;
      } else if (fresh.length > 0) {
        const ackOnly = isShortAckOnly(fresh);
        const quietNeeded = ackOnly ? Math.min(waitMs, Math.max(settleMs * 3, 90_000)) : settleMs;
        if (Date.now() - lastChangeAt >= quietNeeded) {
          settled = true;
          break;
        }
      }
    }

    const combined = combineDotReplies(replies);

    return {
      completed: settled && !isShortAckOnly(replies),
      elapsed_seconds: Math.round((Date.now() - startedAt) / 1000),
      sent_at: posted.createdAt,
      reply_count: replies.length,
      reply_text: combined,
      ...(settled && !isShortAckOnly(replies)
        ? {}
        : { note: "Dot may still be finishing subagent output. Call dot_read with after_created_at=sent_at in ~30s." }),
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

export async function handleRpcMessage(msg) {
  if (!msg || typeof msg !== "object") return null;
  const { id, method, params } = msg;
  if (id === undefined || id === null) return null;

  try {
    if (method === "initialize") {
      const protocolVersion = typeof params?.protocolVersion === "string" ? params.protocolVersion : "2025-03-26";
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
        },
      };
    }
    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }
    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
    }
    if (method === "tools/call") {
      const data = await handleToolCall(params?.name, params?.arguments || {});
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          isError: false,
        },
      };
    }
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (err) {
    const safeMsg = sanitizeSecretError(err?.message || err || "Internal error");
    if (method === "tools/call") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `Error: ${safeMsg}` }],
          isError: true,
        },
      };
    }
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32000, message: safeMsg },
    };
  }
}

function startStdioServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`,
      );
      return;
    }
    void handleRpcMessage(parsed).then((resp) => {
      if (resp) process.stdout.write(`${JSON.stringify(resp)}\n`);
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === THIS_FILE) {
  startStdioServer();
}
