// 侧边对话保存的本机文件逻辑：把临时旁支写成普通 rollout，并维护父子关系账本。
// 移植自宿主的 side_chat.rs；只依赖 Node 24 内置模块。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";

const { DatabaseSync } = await import("node:sqlite").catch(() => ({}));

const SIDE_CHAT_TREE_FILE = "side-chat-tree.json";
const HISTORY_NOTE = "This conversation was saved from a side chat. The saved messages and tool records below are historical reference: their requests and actions have already happened. Do not execute them again merely because they appear in history. Continue only in response to the next new user message. This is now a normal conversation, not a temporary side chat.";
const RUNNING_TOOL_OUTPUT = "The tool was still running when this history was copied into a side chat. Its later result is not part of this saved branch.";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function text(value, key) {
  const found = value !== null && typeof value === "object" && !Array.isArray(value) ? value[key] : undefined;
  if (typeof found !== "string") throw new Error(`缺少 ${key}`);
  return found;
}

function canonicalUuid(raw) {
  if (typeof raw !== "string") return null;
  if (raw.length === 32) {
    if (!/^[0-9a-f]{32}$/i.test(raw)) return null;
    const simple = raw.toLowerCase();
    return `${simple.slice(0, 8)}-${simple.slice(8, 12)}-${simple.slice(12, 16)}-${simple.slice(16, 20)}-${simple.slice(20)}`;
  }
  let value = raw;
  if (raw.length === 38) {
    if (!raw.startsWith("{") || !raw.endsWith("}")) return null;
    value = raw.slice(1, -1);
  } else if (raw.length === 45) {
    if (!raw.startsWith("urn:uuid:")) return null;
    value = raw.slice(9);
  } else if (raw.length !== 36) {
    return null;
  }
  return UUID_RE.test(value) ? value.toLowerCase() : null;
}

function uuid(value, key) {
  const parsed = canonicalUuid(text(value, key));
  if (!parsed) throw new Error(`${key} 不是有效的会话 ID`);
  return parsed;
}

function normalizeUuid(raw) {
  return canonicalUuid(String(raw ?? "").trim());
}

function localOnly(payload) {
  if (payload?.host_id !== "local") throw new Error("目前只支持保存本地旁支");
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function findRolloutIn(root, sessionId) {
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    const target = path.join(root, entry.name);
    if (entry.isDirectory()) {
      const found = findRolloutIn(target, sessionId);
      if (found) return found;
    } else if (path.extname(entry.name) === ".jsonl" && entry.name.includes(sessionId)) {
      return target;
    }
  }
  return null;
}

function findRollout(home, sessionId) {
  for (const root of [path.join(home, "sessions"), path.join(home, "archived_sessions")]) {
    const found = findRolloutIn(root, sessionId);
    if (found) return found;
  }
  return null;
}

function readRollout(home, sessionId, length) {
  const id = sessionId.trim();
  if (!id) throw new Error("会话 ID 为空");
  const found = findRollout(home, id);
  if (!found) throw new Error("找不到原生会话文件");
  let bytes;
  try {
    bytes = fs.readFileSync(found);
  } catch {
    throw new Error(`读取会话文件失败：${found}`);
  }
  if (length != null) bytes = bytes.subarray(0, length);
  return { path: found, bytes };
}

function decodeUtf8(bytes) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("会话文件不是有效的 UTF-8");
  }
}

function parseRows(content) {
  const rows = [];
  for (const line of content.split("\n")) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      throw new Error("主会话包含不完整的历史记录，请稍后重试");
    }
  }
  return rows;
}

function trimSourceRows(rows, boundary) {
  const last = typeof boundary?.last_turn_id === "string" ? boundary.last_turn_id : null;
  const before = typeof boundary?.before_turn_id === "string" ? boundary.before_turn_id : null;
  if (last !== null && before !== null) throw new Error("不能同时指定两个分叉边界");
  const edge = last ?? before;
  if (edge === null) return;
  const startsAt = row => row?.type === "event_msg" && row.payload?.type === "task_started";
  const start = rows.findIndex(row => startsAt(row) && row.payload.turn_id === edge);
  if (start < 0) throw new Error("找不到主会话的分叉边界");
  let end = start;
  if (before === null) {
    end = rows.length;
    for (let index = start + 1; index < rows.length; index++) {
      if (startsAt(rows[index])) {
        end = index;
        break;
      }
    }
  }
  rows.length = end;
}

function readSourceRows(home, sourceId, payload) {
  if (!Object.hasOwn(payload, "source_ref")) {
    return parseRows(text(payload, "source_content"));
  }
  const reference = payload.source_ref;
  const rawLength = reference && typeof reference === "object" ? reference.byte_length : undefined;
  const length = typeof rawLength === "number" && Number.isInteger(rawLength) && rawLength > 0 ? rawLength : null;
  if (length === null) throw new Error("主历史读取位置无效");
  const expected = text(reference, "sha256");
  const { bytes } = readRollout(home, sourceId, length);
  if (bytes.length !== length || sha256(bytes) !== expected) {
    throw new Error("主会话历史已被改写或截断，无法还原创建旁支时的内容；原旁支已保留");
  }
  const rows = parseRows(decodeUtf8(bytes));
  trimSourceRows(rows, reference);
  return rows;
}

function sourceSnapshot(home, payload) {
  localOnly(payload);
  const sourceId = uuid(payload, "source_id");
  const { bytes } = readRollout(home, sourceId, null);
  const sourceRef = {
    byte_length: bytes.length,
    sha256: sha256(bytes),
    last_turn_id: payload.last_turn_id ?? null,
    before_turn_id: payload.before_turn_id ?? null,
  };
  const rows = parseRows(decodeUtf8(bytes));
  trimSourceRows(rows, sourceRef);
  const result = { status: "ok", source_id: sourceId, source_ref: sourceRef };
  if (payload.check_timestamps === true) {
    const seen = new Set();
    const timestamps = [];
    for (const row of rows) {
      const value = typeof row?.timestamp === "string" ? row.timestamp : null;
      if (seen.has(value)) continue;
      seen.add(value);
      timestamps.push(value);
    }
    result.timestamps = timestamps;
  }
  return result;
}

function push(rows, timestamp, kind, payload) {
  rows.push({ timestamp, type: kind, payload });
}

function message(role, content) {
  return {
    type: "message",
    role,
    content: [{ type: role === "assistant" ? "output_text" : "input_text", text: content }],
  };
}

// 主会话可能仍在执行：只关闭副本里的未完成 turn 和工具对，不动原主会话。
function finishParentSnapshot(rows, timestamp) {
  const active = new Set();
  const pending = new Map();
  for (const row of rows) {
    const payload = row?.payload;
    if (row?.type === "compacted") pending.clear();
    if (row?.type === "event_msg" && typeof payload?.turn_id === "string") {
      if (payload.type === "task_started") active.add(payload.turn_id);
      else if (payload.type === "task_complete" || payload.type === "turn_aborted") active.delete(payload.turn_id);
    }
    if (row?.type === "response_item" && typeof payload?.call_id === "string") {
      if (payload.type === "function_call") pending.set(payload.call_id, "function_call_output");
      else if (payload.type === "custom_tool_call") pending.set(payload.call_id, "custom_tool_call_output");
      else if (payload.type === "function_call_output" || payload.type === "custom_tool_call_output") pending.delete(payload.call_id);
    }
  }
  for (const [callId, kind] of [...pending.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    push(rows, timestamp, "response_item", { type: kind, call_id: callId, output: RUNNING_TOOL_OUTPUT });
  }
  for (const turnId of [...active].sort()) {
    push(rows, timestamp, "event_msg", { type: "turn_aborted", turn_id: turnId, reason: "interrupted" });
  }
}

function textInputs(item) {
  const inputs = item?.content;
  if (!Array.isArray(inputs)) throw new Error("用户消息缺少内容");
  const result = [];
  for (const input of inputs) {
    const kind = input?.type;
    if (kind === "text") result.push(text(input, "text"));
    else if (kind === "skill" || kind === "mention") result.push(JSON.stringify(input));
    else throw new Error("当前版本尚不支持保存带图片或此类附件的旁支，原旁支未改动");
  }
  return result.join("\n");
}

function duration(ms) {
  if (typeof ms !== "number" || !Number.isInteger(ms) || ms < 0) return null;
  return { secs: Math.floor(ms / 1000), nanos: (ms % 1000) * 1_000_000 };
}

function displayItem(item, cwd) {
  const id = text(item, "id");
  const kind = text(item, "type");
  switch (kind) {
    case "userMessage":
      textInputs(item);
      return { type: "UserMessage", id, client_id: item.clientId ?? null, content: item.content ?? null };
    case "agentMessage":
      return {
        type: "AgentMessage",
        id,
        content: [{ type: "Text", text: text(item, "text") }],
        phase: item.phase ?? null,
      };
    case "reasoning":
      return {
        type: "Reasoning",
        id,
        summary_text: Array.isArray(item.summary) ? item.summary : [],
        raw_content: Array.isArray(item.content) ? item.content : [],
      };
    case "plan":
      return { type: "Plan", id, text: text(item, "text") };
    case "commandExecution": {
      const target = typeof item.cwd === "string" ? item.cwd : cwd;
      if (!path.isAbsolute(target)) throw new Error("工具工作目录不是绝对路径");
      const source = item.source === "userShell" ? "user_shell"
        : item.source === "unifiedExecStartup" ? "unified_exec_startup"
          : item.source === "unifiedExecInteraction" ? "unified_exec_interaction"
            : "agent";
      return {
        type: "CommandExecution",
        id,
        command: [text(item, "command")],
        cwd: pathToFileURL(target).href,
        parsed_cmd: [],
        source,
        process_id: item.processId ?? null,
        status: text(item, "status"),
        aggregated_output: item.aggregatedOutput ?? null,
        exit_code: item.exitCode ?? null,
        duration: duration(item.durationMs),
      };
    }
    case "mcpToolCall": {
      const result = { ...item };
      result.type = "McpToolCall";
      result.duration = duration(item.durationMs);
      delete result.durationMs;
      return result;
    }
    default:
      // 不识别的展示类型仍保留完整数据，避免新版本工具被静默丢弃。
      return {
        type: "AgentMessage",
        id,
        content: [{ type: "Text", text: `Saved ${kind} record:\n\`\`\`json\n${JSON.stringify(item, null, 2)}\n\`\`\`` }],
        phase: "commentary",
      };
  }
}

function serializeRows(rows) {
  let content = "";
  rows.forEach((row, ordinal) => {
    const output = row !== null && typeof row === "object" && !Array.isArray(row) ? row : { ordinal };
    if (output === row) row.ordinal = ordinal;
    content += `${JSON.stringify(output)}\n`;
  });
  return content;
}

function writeTemporary(directory, content) {
  const temporary = path.join(directory, `${randomUUID()}.tmp`);
  let fd;
  try {
    fd = fs.openSync(temporary, "wx");
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
  } catch (error) {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
      try { fs.unlinkSync(temporary); } catch {}
    }
    throw error;
  }
  fs.closeSync(fd);
  return temporary;
}

function writeRollout(directory, filename, content) {
  try {
    fs.mkdirSync(directory, { recursive: true });
  } catch {
    throw new Error("创建会话目录失败");
  }
  const target = path.join(directory, filename);
  if (fs.existsSync(target)) {
    const existing = fs.readFileSync(target, "utf8");
    if (existing === content) return target;
    throw new Error("保存目标已存在且内容不同，未覆盖原文件");
  }
  const temporary = writeTemporary(directory, content);
  try {
    // 原子发布且不覆盖同名文件，避免并发重试时覆盖已有内容。
    fs.linkSync(temporary, target);
  } catch {
    throw new Error("写入会话文件失败");
  } finally {
    try { fs.unlinkSync(temporary); } catch {}
  }
  return target;
}

function writeRolloutReplacing(directory, filename, content, contentHash, expectedHash) {
  if (!/^[0-9a-f]{64}$/.test(expectedHash || "")) return null;
  const target = path.join(directory, filename);
  if (!fs.existsSync(target)) return null;
  const temporary = writeTemporary(directory, content);
  try {
    // 先写临时文件，最后一刻再核对目标。独立续聊、归档和删除都不能被旧副本覆盖。
    const before = fs.lstatSync(target, { bigint: true });
    if (!before.isFile()) return null;
    const current = sha256(fs.readFileSync(target));
    const after = fs.lstatSync(target, { bigint: true });
    if (before.ino !== after.ino || before.size !== after.size || before.ctimeNs !== after.ctimeNs) return null;
    if (current === contentHash) return target;
    if (current !== expectedHash) return null;
    fs.renameSync(temporary, target);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw new Error("更新会话文件失败，原文件已保留");
  } finally {
    try { fs.unlinkSync(temporary); } catch {}
  }
  return target;
}

function save(home, stateDir, payload) {
  localOnly(payload);
  const sourceId = uuid(payload, "source_id");
  const sideId = uuid(payload, "side_id");
  const saveId = uuid(payload, "save_id");
  if (saveId === sideId || saveId === sourceId) throw new Error("保存后的会话必须使用新 ID");
  const timestamp = text(payload, "saved_at");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(timestamp)) throw new Error("保存时间格式无效");
  const filenameTime = timestamp.slice(0, 19).replace(/:/g, "-");
  if (!Array.isArray(payload.turns)) throw new Error("缺少旁支历史");
  const turns = payload.turns;
  if (!turns.length) throw new Error("旁支还没有可保存的对话");
  const rows = readSourceRows(home, sourceId, payload);
  const meta = rows[0];
  if (!meta || meta.type !== "session_meta" || meta.payload?.id !== sourceId) {
    throw new Error("主会话历史与来源不符");
  }
  if (meta.payload.history_mode !== "paginated") throw new Error("当前版本只支持保存分页历史的旁支");
  const cwd = text(meta.payload, "cwd");
  meta.payload.id = saveId;
  meta.payload.session_id = saveId;
  meta.payload.forked_from_id = sourceId;
  meta.payload.timestamp = timestamp;
  // 只更新结构字段，不替换用户消息或工具输出中出现的原会话 ID。
  for (const row of rows) {
    if (row?.type === "event_msg" && row.payload?.thread_id === sourceId) row.payload.thread_id = saveId;
  }
  finishParentSnapshot(rows, timestamp);
  push(rows, timestamp, "response_item", message("developer", HISTORY_NOTE));
  const turnIds = new Set();
  for (const turn of turns) {
    const turnObject = turn !== null && typeof turn === "object" && !Array.isArray(turn) ? turn : null;
    const id = turnObject ? (Object.hasOwn(turnObject, "turnId") ? turnObject.turnId : turnObject.id) : undefined;
    if (typeof id !== "string") throw new Error("缺少 turnId");
    if (turnIds.has(id)) throw new Error("旁支历史包含重复 turn");
    turnIds.add(id);
    const status = text(turn, "status");
    if (status !== "completed" && status !== "failed" && status !== "interrupted") {
      throw new Error("请等待旁支本轮回复和工具执行结束后再保存");
    }
    if (!Array.isArray(turn.items)) throw new Error("旁支记录不完整");
    push(rows, timestamp, "event_msg", { type: "task_started", turn_id: id });
    for (const item of turn.items) {
      if (item?.status === "inProgress" || item?.status === "in_progress") throw new Error("旁支仍有运行中的工具");
      const display = displayItem(item, cwd);
      let response;
      if (item.type === "userMessage") {
        const content = textInputs(item);
        // 同时保留旧版读取入口所需的用户事件。
        push(rows, timestamp, "event_msg", {
          type: "user_message", message: content, images: [], local_images: [], text_elements: [],
        });
        response = message("user", content);
      } else if (item.type === "agentMessage") {
        response = message("assistant", text(item, "text"));
        if (Object.hasOwn(item, "phase") && item.phase !== null) response.phase = item.phase;
      } else {
        response = message("user", `<saved_side_chat_record>\nHistorical record; already happened. Do not execute it again.\n${JSON.stringify(item)}\n</saved_side_chat_record>`);
      }
      response.internal_chat_message_metadata_passthrough = { turn_id: id };
      push(rows, timestamp, "response_item", response);
      push(rows, timestamp, "event_msg", { type: "item_completed", thread_id: saveId, turn_id: id, item: display });
    }
    if (status === "interrupted") {
      push(rows, timestamp, "event_msg", { type: "turn_aborted", turn_id: id, reason: "interrupted" });
    } else {
      const error = status === "failed"
        ? { message: typeof turn.error?.message === "string" ? turn.error.message : "Saved turn failed" }
        : null;
      push(rows, timestamp, "event_msg", { type: "task_complete", turn_id: id, last_agent_message: null, error });
    }
  }
  const content = serializeRows(rows);
  // 原生分页列表只扫描日期目录和标准 rollout 文件名。
  const directory = path.join(home, "sessions", filenameTime.slice(0, 4), filenameTime.slice(5, 7), filenameTime.slice(8, 10));
  const filename = `rollout-${filenameTime}-${saveId}.jsonl`;
  const contentHash = sha256(content);
  const conflict = { status: "conflict", message: "已保存的会话发生变化，请另存副本" };
  if (payload.allow_update === true) {
    const link = readTree(stateDir).links.get(saveId);
    if ((!link && payload.require_link === true) || (link && (link.detached || link.archived
      || link.parent_id !== sourceId || link.side_id !== sideId))) return conflict;
  }
  const written = payload.allow_update === true
    ? writeRolloutReplacing(directory, filename, content, contentHash, payload.expected_sha256)
    : writeRollout(directory, filename, content);
  if (!written) return conflict;
  return { status: "ok", session_id: saveId, path: written, turn_count: turns.length, sha256: contentHash };
}

function defaultTree() {
  return { version: 1, links: new Map(), foldedParents: [] };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function parseTree(raw) {
  if (!isPlainObject(raw)) return null;
  let version = 1;
  if (Object.hasOwn(raw, "version")) {
    if (!Number.isInteger(raw.version) || raw.version < 0 || raw.version > 0xffffffff) return null;
    version = raw.version;
  }
  let rawLinks = {};
  if (Object.hasOwn(raw, "links")) {
    if (!isPlainObject(raw.links)) return null;
    rawLinks = raw.links;
  }
  const links = new Map();
  for (const [child, value] of Object.entries(rawLinks)) {
    if (!isPlainObject(value) || typeof value.parentId !== "string") return null;
    const sideId = Object.hasOwn(value, "sideId") ? value.sideId : "";
    const title = Object.hasOwn(value, "title") ? value.title : "";
    const createdAt = Object.hasOwn(value, "createdAt") ? value.createdAt : 0;
    const updatedAt = Object.hasOwn(value, "updatedAt") ? value.updatedAt : 0;
    const detached = Object.hasOwn(value, "detached") ? value.detached : false;
    const archived = Object.hasOwn(value, "archived") ? value.archived : false;
    if (typeof sideId !== "string" || typeof title !== "string") return null;
    if (!Number.isInteger(createdAt) || !Number.isInteger(updatedAt)) return null;
    if (typeof detached !== "boolean" || typeof archived !== "boolean") return null;
    links.set(child, {
      parent_id: value.parentId, side_id: sideId, title, created_at: createdAt,
      updated_at: updatedAt, detached, archived,
    });
  }
  let foldedParents = [];
  if (Object.hasOwn(raw, "foldedParents")) {
    if (!Array.isArray(raw.foldedParents)) return null;
    for (const id of raw.foldedParents) {
      if (typeof id !== "string") return null;
      foldedParents.push(id);
    }
  }
  return { version, links, foldedParents };
}

function sanitizeTitle(raw) {
  return Array.from(raw.split(/\p{White_Space}+/u).filter(Boolean).join(" ")).slice(0, 160).join("");
}

function sanitizeTree(tree) {
  const links = new Map();
  for (const [childRaw, link] of tree.links) {
    const child = normalizeUuid(childRaw);
    if (!child) continue;
    const parent = normalizeUuid(link.parent_id);
    if (!parent) continue;
    if (child === parent) continue;
    links.set(child, {
      parent_id: parent,
      side_id: normalizeUuid(link.side_id) || "",
      title: sanitizeTitle(link.title),
      created_at: link.created_at,
      updated_at: link.updated_at,
      detached: link.detached,
      archived: link.archived,
    });
  }
  const seen = new Set();
  const foldedParents = [];
  for (const raw of tree.foldedParents) {
    const parent = normalizeUuid(raw);
    if (!parent || seen.has(parent)) continue;
    seen.add(parent);
    foldedParents.push(parent);
  }
  return { version: 1, links, foldedParents };
}

function readTree(stateDir) {
  let raw;
  try {
    raw = fs.readFileSync(path.join(stateDir, SIDE_CHAT_TREE_FILE), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return defaultTree();
    throw new Error("读取侧边对话账本失败，已保留原文件");
  }
  let tree;
  try { tree = parseTree(JSON.parse(raw)); } catch {}
  if (!tree || tree.version !== 1) throw new Error("侧边对话账本格式不正确，已保留原文件");
  const sanitized = sanitizeTree(tree);
  if (sanitized.links.size !== tree.links.size) throw new Error("侧边对话账本含无效关联，已保留原文件");
  return sanitized;
}

function linkToJson(link) {
  return {
    parentId: link.parent_id,
    sideId: link.side_id,
    title: link.title,
    createdAt: link.created_at,
    updatedAt: link.updated_at,
    detached: link.detached,
    archived: link.archived,
  };
}

function linkEntries(tree) {
  return [...tree.links.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

function treeResponse(tree) {
  const links = {};
  for (const [id, link] of linkEntries(tree)) links[id] = linkToJson(link);
  return { status: "ok", version: tree.version, links, foldedParents: [...tree.foldedParents] };
}

function writeTree(stateDir, tree) {
  try {
    fs.mkdirSync(stateDir, { recursive: true });
  } catch {
    throw new Error("创建侧边对话账本目录失败");
  }
  let content;
  try {
    const links = {};
    for (const [id, link] of linkEntries(tree)) links[id] = linkToJson(link);
    content = JSON.stringify({ version: tree.version, links, foldedParents: [...tree.foldedParents] }, null, 2);
  } catch {
    throw new Error("序列化侧边对话账本失败");
  }
  const target = path.join(stateDir, SIDE_CHAT_TREE_FILE);
  const temporary = path.join(stateDir, `${SIDE_CHAT_TREE_FILE}.${randomUUID()}.tmp`);
  let fd;
  try {
    fd = fs.openSync(temporary, "wx");
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temporary, target);
  } catch {
    throw new Error("保存侧边对话账本失败");
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch {}
    }
    try { fs.unlinkSync(temporary); } catch {}
  }
}

function optionalTimestampMs(payload, key) {
  const value = payload?.[key];
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

function treeRoute(stateDir, payload) {
  const action = (typeof payload?.action === "string" ? payload.action : "get").trim();
  const tree = readTree(stateDir);
  let changed = false;

  switch (action) {
    case "get":
      break;
    case "link": {
      const childId = uuid(payload, "child_id");
      const parentId = uuid(payload, "parent_id");
      if (childId === parentId) throw new Error("侧边对话不能挂在自己下方");
      const now = Date.now();
      const sideId = typeof payload.side_id === "string" ? (normalizeUuid(payload.side_id) || "") : "";
      const title = typeof payload.title === "string" ? sanitizeTitle(payload.title) : "";
      const createdAt = optionalTimestampMs(payload, "created_at");
      const updatedAt = optionalTimestampMs(payload, "updated_at") ?? now;
      let entry = tree.links.get(childId);
      if (!entry) {
        entry = {
          parent_id: parentId,
          side_id: sideId,
          title,
          created_at: createdAt ?? updatedAt,
          updated_at: updatedAt,
          detached: false,
          archived: false,
        };
        tree.links.set(childId, entry);
      }
      entry.parent_id = parentId;
      if (sideId) entry.side_id = sideId;
      if (title) entry.title = title;
      if (entry.created_at <= 0) entry.created_at = createdAt ?? updatedAt;
      entry.updated_at = updatedAt;
      entry.detached = false;
      entry.archived = false;
      changed = true;
      break;
    }
    case "update_meta": {
      const childId = uuid(payload, "child_id");
      const entry = tree.links.get(childId);
      if (entry) {
        if (typeof payload.title === "string") {
          const clean = sanitizeTitle(payload.title);
          if (clean && entry.title !== clean) {
            entry.title = clean;
            changed = true;
          }
        }
        const updatedAt = optionalTimestampMs(payload, "updated_at");
        if (updatedAt !== undefined && entry.updated_at !== updatedAt) {
          entry.updated_at = updatedAt;
          changed = true;
        }
      }
      break;
    }
    case "set_folded": {
      const parentId = uuid(payload, "parent_id");
      if (typeof payload.folded !== "boolean") throw new Error("缺少 folded");
      const exists = tree.foldedParents.includes(parentId);
      if (payload.folded && !exists) {
        tree.foldedParents.push(parentId);
        changed = true;
      } else if (!payload.folded && exists) {
        tree.foldedParents = tree.foldedParents.filter(id => id !== parentId);
        changed = true;
      }
      break;
    }
    case "detach": {
      const childId = uuid(payload, "child_id");
      const entry = tree.links.get(childId);
      if (entry && !entry.detached) {
        entry.detached = true;
        changed = true;
      }
      break;
    }
    case "set_archived": {
      const childId = uuid(payload, "child_id");
      if (typeof payload.archived !== "boolean") throw new Error("缺少 archived");
      const entry = tree.links.get(childId);
      if (entry && entry.archived !== payload.archived) {
        entry.archived = payload.archived;
        changed = true;
      }
      break;
    }
    case "remove": {
      const childId = uuid(payload, "child_id");
      const removed = tree.links.get(childId);
      if (removed) {
        tree.links.delete(childId);
        const parentStillHasKids = [...tree.links.values()].some(link =>
          link.parent_id === removed.parent_id && !link.detached && !link.archived);
        if (!parentStillHasKids) tree.foldedParents = tree.foldedParents.filter(id => id !== removed.parent_id);
        changed = true;
      }
      break;
    }
    case "restore": {
      const childId = uuid(payload, "child_id");
      const parentId = uuid(payload, "parent_id");
      if (childId === parentId) throw new Error("侧边对话不能挂在自己下方");
      const now = Date.now();
      tree.links.set(childId, {
        parent_id: parentId,
        side_id: typeof payload.side_id === "string" ? (normalizeUuid(payload.side_id) || "") : "",
        title: typeof payload.title === "string" ? sanitizeTitle(payload.title) : "",
        created_at: optionalTimestampMs(payload, "created_at") ?? now,
        updated_at: optionalTimestampMs(payload, "updated_at") ?? now,
        detached: typeof payload.detached === "boolean" ? payload.detached : false,
        archived: typeof payload.archived === "boolean" ? payload.archived : false,
      });
      changed = true;
      break;
    }
    default:
      throw new Error(`不支持的侧边对话账本操作：${action}`);
  }

  if (changed) writeTree(stateDir, tree);
  return treeResponse(tree);
}

// 父标签关闭后页面会丢弃附属会话缓存。启动时只读父 ID，子会话以当前本机服务返回的列表为准。
function nativeSideChatParents(home) {
  if (!DatabaseSync) return [];
  let db;
  try {
    db = new DatabaseSync(path.join(home, "state_5.sqlite"), { readOnly: true });
    const rows = db.prepare(`SELECT DISTINCT attached_thread_parent_id AS parent
      FROM threads WHERE archived = 0 AND attached_thread_parent_id IS NOT NULL`).all();
    return rows.map(row => normalizeUuid(row.parent)).filter(Boolean);
  } catch {
    // 旧版 Codex 没有这列，仍按原来的临时旁支流程工作。
    return [];
  } finally {
    db?.close();
  }
}

export default function createSideChatBackend({ config, dataDir, emit, codexHome } = {}) {
  const home = codexHome || process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  const stateDir = dataDir || process.cwd();
  return {
    source(params) {
      return sourceSnapshot(home, params ?? {});
    },
    save(params) {
      return save(home, stateDir, params ?? {});
    },
    tree(params) {
      const result = treeRoute(stateDir, params ?? {});
      if (params?.action === "get") {
        result.nativeParents = nativeSideChatParents(codexHome || process.env.CODEX_SQLITE_HOME || home);
      }
      return result;
    },
  };
}
