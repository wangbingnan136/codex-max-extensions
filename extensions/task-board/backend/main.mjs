// 任务面板拓展的后台：任务文件读写、Codex 对话关联、项目列表与系统对话框。
//
// 数据是纯文件，一个任务一个 Markdown 文件：
//
//   <dataDir>/tasks/.tasks.json   # {"next": 13}，下一个编号
//   <dataDir>/tasks/12.md         # frontmatter（每行 `键: JSON 值`）+ 正文
//
// 编号对外写作 `T-12`。frontmatter 里不认识的键原样保留，以后加字段不会被旧版本抹掉。
// 手改文件写坏了也不报错：状态不认识时归到「收集」，没有 frontmatter 时第一行当标题。
//
// 任务可以交给 Codex 去做：打开 `codex://threads/new?prompt=…&path=…`，对话按首条消息里的
// `[T-12]` 认回任务，运行状态读 rollout 末尾的 `task_started` / `task_complete` / `turn_aborted`。

import fs from "node:fs";
import { randomUUID } from "node:crypto";
import * as zlib from "node:zlib";
import os from "node:os";
import path from "node:path";
import { execFile, spawn, spawnSync } from "node:child_process";
// 旧版 Node 没有 node:sqlite 时只少「最近项目」，任务读写照常（下面的用法都在 try 里）。
const { DatabaseSync } = await import("node:sqlite").catch(() => ({}));

const INDEX_FILE = ".tasks.json";
/** 单个任务文件的上限，超过的跳过（防止误把大文件放进目录拖慢列表）。 */
const MAX_TASK_FILE_BYTES = 1024 * 1024;
const MAX_TITLE_CHARS = 200;
/** rollout 只读末尾这么多字节找最近一次回合事件。 */
const ROLLOUT_TAIL_BYTES = 256 * 1024;
/** 首条消息里只在开头这么多字符内找 `[T-N]`（前面可能有 Codex 拼进去的附件说明）。 */
const MARKER_SCAN_CHARS = 4000;
/** 最多认这么多条带编号的对话。 */
const MAX_LINKED_THREADS = 500;
const LAST_MESSAGE_CHARS = 240;
/** 最多列这么多个最近项目。 */
const MAX_RECENT_PROJECTS = 20;
/** 往回扫这么多条对话找工作目录。 */
const RECENT_PROJECT_SCAN_THREADS = 2000;
const TO_MS_THRESHOLD = 100_000_000_000;

export const TASK_STATUSES = ["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"];
const TASK_STATUS_SET = new Set(TASK_STATUSES);

const nowMs = () => Date.now();
const takeChars = (text, limit) => [...String(text)].slice(0, limit).join("");

function cleanTitle(title) {
  const line = String(title)
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part.length > 0) ?? "";
  return takeChars(line, MAX_TITLE_CHARS);
}

function cleanProject(project) {
  if (project == null) return null;
  const value = String(project).trim();
  return value === "" ? null : value;
}

function taskPath(dir, id) {
  return path.join(dir, `${id}.md`);
}

/** 先写临时文件再改名，写到一半断电也不会留下半个文件。 */
function writeAtomic(file, content) {
  const tmp = `${file}.${randomUUID()}.tmp`;
  const fd = fs.openSync(tmp, "wx");
  try {
    try {
      fs.writeFileSync(fd, content);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch {}
    throw error;
  }
}

function assertTaskFileSize(content) {
  const bytes = Buffer.byteLength(content, "utf8");
  if (bytes > MAX_TASK_FILE_BYTES) {
    throw new Error(`任务内容过大：完整任务文件为 ${bytes} 字节，不能超过 1 MiB（${MAX_TASK_FILE_BYTES} 字节）`);
  }
}

function isDirectory(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

// ---------- 文件格式 ----------

function extraEntries(extra) {
  if (!extra) return [];
  const entries = extra instanceof Map ? [...extra.entries()] : Object.entries(extra);
  // Rust 的 BTreeMap 按 UTF-8 字节排序。
  return entries.sort(([a], [b]) => Buffer.compare(Buffer.from(a, "utf8"), Buffer.from(b, "utf8")));
}

export function renderTask(task) {
  const lines = ["---"];
  const push = (key, value) => lines.push(`${key}: ${JSON.stringify(value)}`);
  push("title", task.title);
  push("status", task.status);
  if (task.project != null) push("project", task.project);
  push("createdAt", task.createdAt);
  push("updatedAt", task.updatedAt);
  push("statusAt", task.statusAt);
  for (const [key, value] of extraEntries(task.extra)) push(key, value);
  lines.push("---");
  let out = `${lines.join("\n")}\n`;
  if (task.body !== "") {
    out += `\n${task.body.trimEnd()}\n`;
  }
  return out;
}

/** 解析任务文件。`fallbackTime` 用于缺时间字段的手写文件（取文件修改时间）。 */
export function parseTask(id, text, fallbackTime) {
  const input = text.startsWith("\uFEFF") ? text.slice(1) : text;
  const fields = new Map();
  let body = input;
  let rest = null;
  if (input.startsWith("---\n")) rest = input.slice(4);
  else if (input.startsWith("---\r\n")) rest = input.slice(5);
  if (rest != null) {
    let offset = 0;
    let closed = -1;
    while (offset <= rest.length) {
      const newline = rest.indexOf("\n", offset);
      const end = newline === -1 ? rest.length : newline + 1;
      const trimmed = rest.slice(offset, end).replace(/[\r\n]+$/, "");
      if (trimmed === "---") {
        closed = end;
        break;
      }
      const colon = trimmed.indexOf(":");
      if (colon !== -1) {
        const key = trimmed.slice(0, colon).trim();
        const raw = trimmed.slice(colon + 1).trim();
        if (key !== "") {
          // 值按 JSON 解析；手写的裸字符串（title: 修登录）也认。
          let parsed;
          try {
            parsed = JSON.parse(raw);
          } catch {
            parsed = raw;
          }
          fields.set(key, parsed);
        }
      }
      if (newline === -1) break;
      offset = end;
    }
    if (closed === -1) fields.clear();
    else body = rest.slice(closed);
  }
  body = body.replace(/^[\r\n]+/, "").trimEnd();

  const takeStr = (key) => {
    if (!fields.has(key)) return null;
    const value = fields.get(key);
    fields.delete(key);
    if (value === null) return null;
    return typeof value === "string" ? value : JSON.stringify(value);
  };
  const takeTime = (key) => {
    if (!fields.has(key)) return null;
    const value = fields.get(key);
    fields.delete(key);
    return typeof value === "number" && Number.isInteger(value) ? value : null;
  };

  let title = cleanTitle(takeStr("title") ?? "");
  if (title === "") title = cleanTitle(body.replace(/^#+/, ""));
  const rawStatus = takeStr("status");
  const status = rawStatus != null && TASK_STATUS_SET.has(rawStatus.trim()) ? rawStatus.trim() : "backlog";
  const project = cleanProject(takeStr("project"));
  const createdAt = takeTime("createdAt") ?? fallbackTime;
  const updatedAt = takeTime("updatedAt") ?? Math.max(createdAt, fallbackTime);
  const statusAt = takeTime("statusAt") ?? createdAt;
  return { id, title, status, project, body, createdAt, updatedAt, statusAt, extra: fields };
}

// ---------- 目录操作 ----------

function readNext(dir) {
  try {
    const value = JSON.parse(fs.readFileSync(path.join(dir, INDEX_FILE), "utf8"));
    if (!Number.isSafeInteger(value?.next) || value.next < 1) throw new Error("无效的 next");
    return value.next;
  } catch (error) {
    if (error?.code !== "ENOENT") throw new Error("任务编号索引 .tasks.json 无法读取或已损坏，请先修复索引");
    // 导入只有 Markdown 的目录时，不能把旧编号的空缺分给新任务。
    let next = 1;
    for (const name of fs.readdirSync(dir)) {
      const id = taskIdFromFile(name);
      if (id != null) next = Math.max(next, id + 1);
    }
    return next;
  }
}

function taskIdFromFile(name) {
  if (!name.endsWith(".md")) return null;
  const stem = name.slice(0, -3);
  if (!/^[1-9][0-9]*$/.test(stem)) return null;
  const id = Number(stem);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function modifiedMs(stat) {
  return Number.isFinite(stat.mtimeMs) ? Math.trunc(stat.mtimeMs) : 0;
}

/** 列出全部任务，编号大的（新的）在前。目录不存在时为空。 */
export function listTasks(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const tasks = [];
  for (const entry of entries) {
    const id = taskIdFromFile(entry.name);
    if (id == null) continue;
    const file = path.join(dir, entry.name);
    let stat;
    try {
      stat = fs.lstatSync(file);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > MAX_TASK_FILE_BYTES) continue;
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    tasks.push(parseTask(id, text, modifiedMs(stat)));
  }
  tasks.sort((a, b) => b.id - a.id);
  return tasks;
}

export function readTask(dir, id) {
  const file = taskPath(dir, id);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new Error(`任务 T-${id} 不存在`);
  }
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    throw new Error(`读取 T-${id} 失败`);
  }
  return parseTask(id, text, modifiedMs(stat));
}

/** 新建任务。编号取 `.tasks.json` 的 `next`，并跳过已被占用的编号（手动放进来的文件）。 */
export function createTask(dir, input) {
  const body = String(input.body ?? "").trimEnd();
  let title = cleanTitle(input.title ?? "");
  if (title === "") title = cleanTitle(body.replace(/^#+/, ""));
  if (title === "") throw new Error("任务标题不能为空");
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch {
    throw new Error(`创建任务目录 ${dir} 失败`);
  }
  let id = readNext(dir);
  while (id < Number.MAX_SAFE_INTEGER && fs.existsSync(taskPath(dir, id))) id += 1;
  if (id >= Number.MAX_SAFE_INTEGER) throw new Error("任务编号已超出可用范围");
  const now = nowMs();
  const task = {
    id,
    title,
    status: input.status ?? "backlog",
    project: cleanProject(input.project),
    body,
    createdAt: now,
    updatedAt: now,
    statusAt: now,
    extra: new Map(),
  };
  const content = renderTask(task);
  assertTaskFileSize(content);
  // 先预留编号。索引写入失败时不留下一个用户以为没有创建成功的任务。
  try {
    writeAtomic(path.join(dir, INDEX_FILE), JSON.stringify({ next: id + 1 }));
  } catch {
    throw new Error("更新任务编号失败");
  }
  // wx：并发新建时撞号直接失败，不会互相覆盖。
  try {
    const fd = fs.openSync(taskPath(dir, id), "wx");
    try {
      fs.writeFileSync(fd, content);
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    throw new Error(`新建 T-${id} 失败：${error?.message ?? error}`);
  }
  return task;
}

function taskSnapshot(task) {
  return JSON.stringify({
    id: task.id,
    title: task.title,
    status: task.status,
    project: task.project ?? null,
    body: task.body,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    statusAt: task.statusAt,
    extra: extraEntries(task.extra),
  });
}

export function updateTask(dir, id, patch) {
  return patchTask(dir, readTask(dir, id), patch);
}

function patchTask(dir, task, patch) {
  const before = taskSnapshot(task);
  if (patch?.title != null) {
    const title = cleanTitle(patch.title);
    if (title === "") throw new Error("任务标题不能为空");
    task.title = title;
  }
  if (patch?.body != null) task.body = String(patch.body).trimEnd();
  if (patch?.project != null) task.project = cleanProject(patch.project);
  if (patch?.linkedThreads) {
    if (patch.linkedThreads.size) task.extra.set("linkedThreads", Object.fromEntries(patch.linkedThreads));
    else task.extra.delete("linkedThreads");
  }
  const now = nowMs();
  if (patch?.status != null && patch.status !== task.status) {
    task.status = patch.status;
    task.statusAt = now;
  }
  if (taskSnapshot(task) === before) return task;
  task.updatedAt = now;
  const content = renderTask(task);
  assertTaskFileSize(content);
  writeAtomic(taskPath(dir, task.id), content);
  return task;
}

/** 删除一个任务文件。编号不回收，免得以后的 `T-12` 指到另一件事。 */
export function deleteTask(dir, id) {
  const file = taskPath(dir, id);
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new Error(`任务 T-${id} 不存在`);
  }
  if (!stat.isFile()) throw new Error(`任务 T-${id} 不存在`);
  try {
    fs.unlinkSync(file);
  } catch {
    throw new Error(`删除 T-${id} 失败`);
  }
}

// ---------- 交给 Codex ----------

/** 交给 Codex 的提示词：`[T-12] 标题`，有正文时空一行接正文。 */
export function taskPrompt(task) {
  let prompt = `[T-${task.id}] ${task.title}`;
  const body = task.body.trim();
  if (body !== "") prompt += `\n\n${body}`;
  return prompt;
}

function percentEncode(value) {
  let out = "";
  for (const byte of Buffer.from(value, "utf8")) {
    const keep =
      (byte >= 0x30 && byte <= 0x39) ||
      (byte >= 0x41 && byte <= 0x5a) ||
      (byte >= 0x61 && byte <= 0x7a) ||
      byte === 0x2d ||
      byte === 0x5f ||
      byte === 0x2e ||
      byte === 0x7e;
    out += keep ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

/** 新对话链接。项目目录存在时带上 `path`，Codex 会切到（或新建）这个项目；不存在就用当前项目。 */
export function newThreadLink(task) {
  let link = `codex://threads/new?prompt=${percentEncode(taskPrompt(task))}`;
  if (task.project && path.isAbsolute(task.project) && isDirectory(task.project)) {
    link += `&path=${percentEncode(task.project)}`;
  }
  return link;
}

/** 消息里第一个 `[T-数字]` 的编号。 */
export function taskMarkerId(text) {
  const head = takeChars(text, MARKER_SCAN_CHARS);
  let rest = head;
  while (true) {
    const start = rest.indexOf("[T-");
    if (start === -1) return null;
    const after = rest.slice(start + 3);
    const digits = /^[0-9]*/.exec(after)[0];
    if (digits !== "" && !digits.startsWith("0") && after[digits.length] === "]") {
      const id = Number(digits);
      if (Number.isInteger(id)) return id;
    }
    rest = after;
  }
}

function daysFromCivil(year, month, day) {
  const adjustedYear = month <= 2 ? year - 1 : year;
  const era = Math.floor(adjustedYear / 400);
  const yoe = adjustedYear - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146_097 + doe - 719_468;
}

function parseI64(part) {
  if (!/^[+-]?[0-9]+$/.test(part)) return null;
  const value = Number(part);
  return Number.isSafeInteger(value) ? value : null;
}

/** rollout 每行的 `timestamp`（`2026-11-02T10:08:57.450Z`，UTC）转毫秒。 */
export function parseRolloutTimestamp(text) {
  if (typeof text !== "string" || !text.endsWith("Z")) return null;
  const stripped = text.slice(0, -1);
  const separator = stripped.indexOf("T");
  if (separator === -1) return null;
  const dateParts = stripped.slice(0, separator).split("-");
  if (dateParts.length < 3) return null;
  const year = parseI64(dateParts[0]);
  const month = parseI64(dateParts[1]);
  const day = parseI64(dateParts[2]);
  if (year == null || month == null || day == null) return null;
  const time = stripped.slice(separator + 1);
  const dot = time.indexOf(".");
  const clock = dot === -1 ? time : time.slice(0, dot);
  const fraction = dot === -1 ? "" : time.slice(dot + 1);
  const clockParts = clock.split(":");
  if (clockParts.length < 3) return null;
  const hour = parseI64(clockParts[0]);
  const minute = parseI64(clockParts[1]);
  const second = parseI64(clockParts[2]);
  if (hour == null || minute == null || second == null) return null;
  if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= 31) || hour > 23 || minute > 59 || second > 60) {
    return null;
  }
  const millis = parseI64(`${fraction}000`.slice(0, 3));
  if (millis == null) return null;
  return ((daysFromCivil(year, month, day) * 24 + hour) * 60 + minute) * 60_000 + second * 1000 + millis;
}

const IDLE_RUN = { state: "idle", startedAt: null, finishedAt: null, lastMessage: null };

/** 从 rollout 末尾倒着找最近的回合事件：运行状态、开始 / 结束时间、最后一句话。 */
export function rolloutRunState(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, "r");
  } catch {
    return IDLE_RUN;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return IDLE_RUN;
    if (filePath.endsWith(".zst")) {
      const cached = compressedStates.get(filePath);
      if (cached && cached.size === stat.size && cached.mtimeMs === stat.mtimeMs) return cached.state;
      // shortcut: 超大压缩记录保持未知状态，宿主提供流式读取接口后再处理。
      if (!zlib.zstdDecompressSync || stat.size > 16 * 1024 * 1024) return IDLE_RUN;
      const bytes = zlib.zstdDecompressSync(fs.readFileSync(fd), { maxOutputLength: 64 * 1024 * 1024 });
      const state = parseRolloutTail(bytes.subarray(-ROLLOUT_TAIL_BYTES), bytes.length > ROLLOUT_TAIL_BYTES);
      if (compressedStates.size >= MAX_LINKED_THREADS) compressedStates.delete(compressedStates.keys().next().value);
      compressedStates.set(filePath, { size: stat.size, mtimeMs: stat.mtimeMs, state });
      return state;
    }
    const size = stat.size;
    const start = Math.max(0, size - ROLLOUT_TAIL_BYTES);
    const length = size - start;
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const count = fs.readSync(fd, buffer, read, length - read, start + read);
      if (count <= 0) break;
      read += count;
    }
    return parseRolloutTail(buffer.subarray(0, read), start > 0);
  } catch {
    return IDLE_RUN;
  } finally {
    try {
      fs.closeSync(fd);
    } catch {}
  }
}

const compressedStates = new Map();

function parseRolloutTail(buffer, truncated) {
  const text = buffer.toString("utf8");
  const lines = text.split("\n").map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
  if (truncated && lines.length > 0) lines.shift(); // 从中间开始读，第一行不完整。
  let state = null;
  let finishedAt = null;
  let lastMessage = null;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (
      !line.includes('"event_msg"') ||
      !(line.includes("task_started") || line.includes("task_complete") || line.includes("turn_aborted"))
    ) {
      continue;
    }
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      continue;
    }
    const at = typeof event?.timestamp === "string" ? parseRolloutTimestamp(event.timestamp) : null;
    const payload = event?.payload ?? null;
    const type = payload && typeof payload === "object" ? payload.type : null;
    if (event?.type !== "event_msg") continue;
    if (type === "task_started") {
      return { state: state ?? "running", startedAt: at, finishedAt, lastMessage };
    }
    if (type === "task_complete" && state == null) {
      const failed = payload.error != null;
      state = failed ? "failed" : "finished";
      finishedAt = at;
      if (!failed) {
        const message = payload.last_agent_message;
        lastMessage =
          typeof message === "string" && message.trim() !== "" ? takeChars(message.trim(), LAST_MESSAGE_CHARS) : null;
      }
    } else if (type === "turn_aborted" && state == null) {
      state = "aborted";
      finishedAt = at;
    }
  }
  if (state != null) return { state, startedAt: null, finishedAt, lastMessage };
  return IDLE_RUN;
}

/** 秒或毫秒都转成毫秒（线程表的时间列在不同版本里单位不一样）。 */
function toMs(value) {
  return Math.abs(value) < TO_MS_THRESHOLD ? value * 1000 : value;
}

// ---------- Codex 会话数据库 ----------

function hasTable(file, table) {
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
  } catch {
    return false;
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

function resolveSqliteHome(home) {
  const value = process.env.CODEX_SQLITE_HOME;
  if (value && value.trim() !== "" && isDirectory(value)) return value;
  return home;
}

/** Codex 会话数据库候选路径，与 core 的 codex_sqlite 顺序一致。 */
export function sessionDbPaths(home) {
  const sqliteHome = resolveSqliteHome(home);
  const candidates = [];
  let entries = [];
  try {
    entries = fs.readdirSync(path.join(sqliteHome, "sqlite"), { withFileTypes: true });
  } catch {}
  for (const entry of entries) {
    if (!entry.isFile() || !/\.(?:db|sqlite|sqlite3)$/.test(entry.name)) continue;
    const file = path.join(sqliteHome, "sqlite", entry.name);
    if (["threads", "automation_runs", "inbox_items"].some((table) => hasTable(file, table))) candidates.push(file);
  }
  candidates.sort((a, b) => {
    const nameA = path.basename(a);
    const nameB = path.basename(b);
    const devA = nameA === "codex-dev.db" ? 0 : 1;
    const devB = nameB === "codex-dev.db" ? 0 : 1;
    if (devA !== devB) return devA - devB;
    return nameA < nameB ? -1 : nameA > nameB ? 1 : 0;
  });
  const paths = [...candidates];
  const legacy = path.join(sqliteHome, "state_5.sqlite");
  if (!paths.includes(legacy)) paths.push(legacy);
  return paths;
}

function openReadOnly(file) {
  let db = null;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    db.prepare("SELECT count(*) FROM threads").get();
    return db;
  } catch {
    try {
      db?.close();
    } catch {}
  }
  // WAL 模式下只读连接可能因为写不了 -shm 而打不开：退到 immutable（读到的是已落盘的内容）。
  try {
    return new DatabaseSync(`file:${file}?mode=ro&immutable=1`, { readOnly: true });
  } catch {
    return null;
  }
}

function openThreadDb(home) {
  for (const file of sessionDbPaths(home)) {
    if (!fs.existsSync(file)) continue;
    const db = openReadOnly(file);
    if (!db) continue;
    try {
      const columns = db.prepare("PRAGMA table_info(threads)").all().map((row) => String(row.name));
      if (columns.includes("id") && columns.includes("rollout_path")) return { db, columns };
    } catch {}
    try {
      db.close();
    } catch {}
  }
  return null;
}

const validThreadId = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);

function manualLinks(task) {
  const raw = task.extra?.get("linkedThreads");
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return new Map();
  return new Map(Object.entries(raw).filter(([id, at]) => validThreadId(id) && Number.isSafeInteger(at) && at >= 0));
}

// 侧栏改名追加在索引末尾。同一名称索引在轮询期间复用，避免每次遍历全部会话。
let nameIndex;
function threadNames(home) {
  const file = path.join(home, "session_index.jsonl");
  try {
    const { size, mtimeMs } = fs.statSync(file);
    if (nameIndex?.file === file && nameIndex.size === size && nameIndex.mtimeMs === mtimeMs) return nameIndex.names;
    const names = new Map();
    for (const line of fs.readFileSync(file, "utf8").split("\n")) {
      try {
        const { id, thread_name } = JSON.parse(line);
        if (validThreadId(id) && typeof thread_name === "string" && thread_name.trim()) names.set(id, cleanTitle(thread_name));
      } catch {}
    }
    nameIndex = { file, size, mtimeMs, names };
    return names;
  } catch {
    return new Map();
  }
}

function threadQuery(columns) {
  const column = (name) => columns.includes(name) ? name : `NULL AS ${name}`;
  const active = columns.includes("archived") ? "(archived = 0 OR archived IS NULL)" : "1";
  const fields = ["title", "cwd", "updated_at", "rollout_path", "first_user_message"].map(column);
  return `SELECT id, ${fields.join(", ")} FROM threads WHERE ${active}`;
}

function threadInfo(row, names) {
  return {
    threadId: row.id,
    title: names.get(row.id) || cleanTitle(row.title || row.first_user_message || "") || row.id,
    cwd: String(row.cwd ?? ""),
    updatedAt: toMs(Number(row.updated_at) || 0),
  };
}

function matchesThread(row, names, words) {
  if (!words.length) return true;
  const fields = [names.get(row.id), row.title, row.first_user_message, row.cwd, row.id]
    .filter(Boolean).map((value) => String(value).toLowerCase());
  return words.every((word) => fields.some((field) => {
    let from = 0;
    for (const char of word) {
      const pos = field.indexOf(char, from);
      if (pos < 0) return false;
      from = pos + char.length;
    }
    return true;
  }));
}

function searchThreads(home, task, { query = "", page = 0 }) {
  if (typeof query !== "string" || query.length > 200 || !Number.isSafeInteger(page) || page < 0) {
    throw new Error("会话搜索参数无效");
  }
  const opened = openThreadDb(home);
  if (!opened) throw new Error("暂时无法读取本机会话，请打开 Codex 后重试");
  const { db, columns } = opened;
  try {
    const names = threadNames(home);
    const links = manualLinks(task);
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const rows = db.prepare(threadQuery(columns) + " ORDER BY updated_at DESC, id DESC");
    const threads = [];
    let offset = page * 20;
    for (const row of rows.iterate()) {
      if (!validThreadId(row.id) || !matchesThread(row, names, words)) continue;
      if (offset-- > 0) continue;
      if (threads.length === 20) return { threads, hasMore: true };
      const linked = links.has(row.id) || taskMarkerId(row.first_user_message ?? "") === task.id;
      threads.push({ ...threadInfo(row, names), linked });
    }
    return { threads, hasMore: false };
  } finally {
    db.close();
  }
}

function changeLinks(dir, home, id, ids, remove) {
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_LINKED_THREADS || !ids.every(validThreadId)) {
    throw new Error("请选择 1 至 500 个有效会话");
  }
  const task = readTask(dir, id);
  const links = manualLinks(task);
  if (remove) {
    for (const key of ids) links.delete(key);
  } else {
    const opened = openThreadDb(home);
    if (!opened) throw new Error("暂时无法读取本机会话");
    const { db, columns } = opened;
    try {
      const find = db.prepare(threadQuery(columns) + " AND id = ?");
      const now = nowMs();
      for (const key of ids) {
        const row = find.get(key);
        if (!row) throw new Error("所选会话已归档或不存在，请重新选择");
        if (!links.has(key) && taskMarkerId(row.first_user_message ?? "") !== id) links.set(key, now);
      }
    } finally {
      db.close();
    }
    if (links.size > MAX_LINKED_THREADS) throw new Error("每个任务最多手动关联 500 个会话");
  }
  if (taskSnapshot(readTask(dir, id)) !== taskSnapshot(task)) throw new Error("任务已更改，请刷新后重新选择");
  patchTask(dir, task, { linkedThreads: links });
}

/** 手动关联不受最近 500 条带编号会话的限制。读不到的关联仍可解除，也不能算作完成。 */
export function linkedRuns(home, tasks = []) {
  const manual = new Map(tasks.map((task) => [task.id, manualLinks(task)]));
  const runs = [];
  const opened = openThreadDb(home);
  const names = threadNames(home);
  const byId = new Map();
  function readRun(row) {
    if (!byId.has(row.id)) {
      const state = row.rollout_path ? rolloutRunState(row.rollout_path) : IDLE_RUN;
      byId.set(row.id, { ...threadInfo(row, names), ...state });
    }
    return byId.get(row.id);
  }
  try {
    let find;
    if (opened) {
      const { db, columns } = opened;
      const sql = threadQuery(columns);
      find = db.prepare(sql + " AND id = ?");
      if (columns.includes("first_user_message")) {
        const rows = db.prepare(sql + " AND instr(first_user_message, '[T-') > 0 ORDER BY updated_at DESC, id DESC LIMIT ?");
        for (const row of rows.iterate(MAX_LINKED_THREADS)) {
          const taskId = taskMarkerId(row.first_user_message);
          if (!validThreadId(row.id) || !taskId || manual.get(taskId)?.has(row.id)) continue;
          runs.push({ taskId, ...readRun(row) });
        }
      }
    }
    for (const [taskId, links] of manual) {
      for (const [threadId, linkedAt] of links) {
        const row = byId.has(threadId) ? null : find?.get(threadId);
        const run = byId.get(threadId) ?? (row ? readRun(row) : null);
        runs.push({ taskId, threadId, linkedAt, ...(run ?? { ...IDLE_RUN, state: "unavailable", title: names.get(threadId) || threadId }) });
      }
    }
    return runs;
  } finally {
    opened?.db.close();
  }
}

// ---------- 项目 ----------

/**
 * 不当作项目的工作目录：系统临时目录、Codex 给无项目对话建的 `Documents/Codex/<日期>/…`、Codex 的 worktree。
 */
export function isScratchDir(value) {
  const normalized = String(value).replace(/\\/g, "/");
  const lower = normalized.toLowerCase();
  const temp = os.tmpdir().replace(/\\/g, "/").toLowerCase();
  const inDir = (root) => {
    const trimmed = root.replace(/\/+$/, "");
    return trimmed !== "" && (lower === trimmed || lower.startsWith(`${trimmed}/`));
  };
  if (
    inDir("/tmp") ||
    inDir("/private/tmp") ||
    inDir("/var/folders") ||
    inDir("/private/var/folders") ||
    inDir(temp)
  ) {
    return true;
  }
  if (lower.includes("/.codex/worktrees/")) return true;
  const parts = normalized.split("/").filter((part) => part !== "");
  for (let index = 0; index + 1 < parts.length; index += 1) {
    if (parts[index].toLowerCase() !== "codex" || parts[index + 1].length !== 10) continue;
    let dateLike = true;
    for (let offset = 0; offset < 10; offset += 1) {
      const char = parts[index + 1][offset];
      const isDash = offset === 4 || offset === 7;
      if (isDash ? char !== "-" : !(char >= "0" && char <= "9")) {
        dateLike = false;
        break;
      }
    }
    if (dateLike) return true;
  }
  return false;
}

/** 最近在 Codex 里用过的项目目录，最近的在前；目录已经不存在的、临时目录不算。读不到数据库时为空。 */
export function recentProjects(home) {
  const opened = openThreadDb(home);
  if (!opened) return [];
  const { db, columns } = opened;
  try {
    const has = (column) => columns.includes(column);
    if (!has("cwd")) return [];
    const archived = has("archived") ? " AND (archived = 0 OR archived IS NULL)" : "";
    const order = has("updated_at") ? " ORDER BY updated_at DESC" : "";
    const sql = `SELECT cwd FROM threads WHERE cwd IS NOT NULL AND cwd != ''${archived}${order} LIMIT ${RECENT_PROJECT_SCAN_THREADS}`;
    let rows;
    try {
      rows = db.prepare(sql).all();
    } catch {
      return [];
    }
    const seen = new Set();
    const projects = [];
    for (const row of rows) {
      const cwd = String(row.cwd ?? "")
        .trim()
        .replace(/[/\\]+$/, "");
      if (cwd === "" || seen.has(cwd) || isScratchDir(cwd) || !isDirectory(cwd)) continue;
      seen.add(cwd);
      projects.push(cwd);
      if (projects.length >= MAX_RECENT_PROJECTS) break;
    }
    return projects;
  } finally {
    try {
      db.close();
    } catch {}
  }
}

// ---------- 系统窗口 ----------

// 选文件夹的窗口可能开很久：异步等，不挡住同一后台里的其它调用（面板轮询）。结果形状同 spawnSync。
function run(program, args, options = {}) {
  return new Promise((resolve) => {
    execFile(program, args, { encoding: "utf8", ...options }, (error, stdout, stderr) => {
      const exitCode = typeof error?.code === "number" ? error.code : error ? 1 : 0;
      resolve({ error: typeof error?.code === "string" ? error : null, status: exitCode, stdout, stderr });
    });
  });
}

/** 用系统自己的窗口选一个文件夹；用户取消时为 null。 */
async function pickFolder(initial) {
  const base = initial && isDirectory(initial) ? initial : null;
  if (process.platform === "darwin") {
    // 先 activate：osascript 自己到前台，窗口才不会被 Codex 挡在后面。
    let script = 'activate\nset chosen to choose folder with prompt "选择任务的项目目录"';
    if (base) script += ` default location (POSIX file ${JSON.stringify(base)})`;
    script += "\nPOSIX path of chosen";
    const result = await run("osascript", ["-e", script]);
    if (result.error) throw new Error(`打开选择文件夹窗口失败：${result.error.message}`);
    if (result.status !== 0) {
      const message = String(result.stderr ?? "");
      // -128：用户点了取消。
      if (message.includes("-128")) return null;
      throw new Error(`选择文件夹失败：${message.trim()}`);
    }
    const chosen = String(result.stdout ?? "")
      .trim()
      .replace(/\/+$/, "");
    return chosen === "" ? null : chosen;
  }
  if (process.platform === "win32") {
    let script =
      "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = '选择任务的项目目录'; $d.UseDescriptionForTitle = $true;";
    if (base) script += ` $d.SelectedPath = '${base.replace(/'/g, "''")}';`;
    script +=
      " $owner = New-Object System.Windows.Forms.Form -Property @{TopMost=$true}; if ($d.ShowDialog($owner) -eq 'OK') { [Console]::OutputEncoding = [Text.Encoding]::UTF8; Write-Output $d.SelectedPath }";
    const result = await run("powershell.exe", ["-NoProfile", "-STA", "-Command", script], { windowsHide: true });
    if (result.error) throw new Error(`打开选择文件夹窗口失败：${result.error.message}`);
    const chosen = String(result.stdout ?? "").trim();
    return chosen === "" ? null : chosen;
  }
  if (process.platform === "linux") {
    const start = base ? `${base}/` : "";
    const attempts = [
      ["zenity", ["--file-selection", "--directory", "--title=选择任务的项目目录", `--filename=${start}`]],
      ["kdialog", ["--getexistingdirectory", start === "" ? "." : start]],
    ];
    for (const [program, args] of attempts) {
      const result = await run(program, args);
      if (result.error) continue;
      const chosen = String(result.stdout ?? "")
        .trim()
        .replace(/\/+$/, "");
      return result.status === 0 && chosen !== "" ? chosen : null;
    }
    throw new Error("没有找到 zenity 或 kdialog，没法弹出选择文件夹窗口");
  }
  throw new Error("当前平台不支持选择文件夹");
}

async function openLink(url) {
  if (process.platform === "darwin") {
    const result = spawnSync("open", [url], { encoding: "utf8" });
    if (result.error) throw new Error(`打开 Codex 链接失败：${result.error.message}`);
    if (result.status !== 0) throw new Error(`打开 Codex 链接失败（open 退出码 ${result.status}）`);
    return;
  }
  if (process.platform === "linux") {
    // 只等 spawn 成功，不等浏览器退出（与 Rust 的 .spawn() 一致）。
    await new Promise((resolve, reject) => {
      const child = spawn("xdg-open", [url], { stdio: "ignore" });
      child.once("error", reject);
      child.once("spawn", () => {
        child.unref();
        resolve();
      });
    }).catch((error) => {
      throw new Error(`打开 Codex 链接失败：${error?.message ?? error}`);
    });
    return;
  }
  if (process.platform === "win32") {
    // Node 没有 ShellExecuteW。不用 cmd start：链接里的 & 会被 cmd 当成命令分隔符。失败再用 explorer.exe（Rust 的兜底）。
    const started = spawnSync("rundll32.exe", ["url.dll,FileProtocolHandler", url], { windowsHide: true });
    if (!started.error && started.status === 0) return;
    const fallback = spawnSync("explorer.exe", [url], { windowsHide: true });
    if (fallback.error) throw new Error(`打开 Codex 链接失败：${fallback.error.message}`);
    return;
  }
  throw new Error("当前平台不支持打开 Codex 链接");
}

// ---------- 自动状态 ----------

/**
 * 按对话的进展推任务状态。只看「进入当前状态之后」发生的事，手动挪过的状态不会被旧事件拽回去：
 * - 有回合在跑，且开始于进入当前状态之后：收集 / 待办 / 待验收 → 进行中。
 * - 没有回合在跑，手动关联都已正常完成，且有完成事件晚于关联和当前状态：收集 / 待办 / 进行中 → 待验收。
 *
 * 卡住、完成、已取消不自动动。
 */
export function autoStatus(task, runs) {
  const linked = runs.filter((run) => run.taskId === task.id);
  const running = linked.filter((run) => run.state === "running");
  if (running.length > 0) {
    const fresh = running.some((run) => Math.max(run.startedAt ?? 0, run.linkedAt ?? 0) > task.statusAt);
    return fresh && ["backlog", "todo", "in_review"].includes(task.status) ? "in_progress" : null;
  }
  if (linked.some((run) => run.linkedAt != null && run.state !== "finished")) return null;
  const fresh = linked.some((run) => run.state === "finished" && run.finishedAt > Math.max(task.statusAt, run.linkedAt ?? 0));
  return fresh && ["backlog", "todo", "in_progress"].includes(task.status) ? "in_review" : null;
}

/** 把对话进展写回任务文件，返回改了几个。 */
export function applyAutoStatus(dir, tasks, runs) {
  let changed = 0;
  for (const task of tasks) {
    const status = autoStatus(task, runs);
    if (status == null) continue;
    try {
      // 列表生成后用户可能已经移动了任务，按写回前的最新状态重新判断。
      const latest = readTask(dir, task.id);
      if (taskSnapshot(latest) !== taskSnapshot(task)) continue;
      patchTask(dir, latest, { status });
      changed += 1;
    } catch {}
  }
  return changed;
}

// ---------- 前端分发 ----------

/** 回给页面的任务字段：与 Rust `Task` 的序列化一致，内部 `extra` 不外传。 */
function taskJson(task) {
  return {
    id: task.id,
    title: task.title,
    status: task.status,
    project: task.project ?? null,
    body: task.body,
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    statusAt: task.statusAt,
  };
}

function boardPayload(dir, codexHome) {
  let tasks = listTasks(dir);
  const runs = tasks.length ? linkedRuns(codexHome, tasks) : [];
  if (applyAutoStatus(dir, tasks, runs) > 0) tasks = listTasks(dir);
  // 只回传认得出任务的对话。
  const taskIds = new Set(tasks.map((task) => task.id));
  const linked = runs.filter((run) => taskIds.has(run.taskId));
  return { dir, tasks: tasks.map(taskJson), runs: linked, projects: recentProjects(codexHome) };
}

function requireId(params) {
  const id = params?.id;
  if (!Number.isSafeInteger(id) || id < 1) throw new Error("缺少任务编号");
  return id;
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function decodeNewTask(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("任务内容格式不对");
  const title = hasOwn(value, "title") ? value.title : "";
  const body = hasOwn(value, "body") ? value.body : "";
  if (typeof title !== "string" || typeof body !== "string") throw new Error("任务内容格式不对");
  let status = null;
  if (hasOwn(value, "status") && value.status !== null) {
    if (typeof value.status !== "string" || !TASK_STATUS_SET.has(value.status)) throw new Error("任务内容格式不对");
    status = value.status;
  }
  let project = null;
  if (hasOwn(value, "project") && value.project !== null) {
    if (typeof value.project !== "string") throw new Error("任务内容格式不对");
    project = value.project;
  }
  return { title, body, status, project };
}

function decodePatch(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("修改内容格式不对");
  const patch = { title: null, body: null, status: null, project: null };
  for (const key of ["title", "body"]) {
    if (!hasOwn(value, key)) continue;
    if (value[key] !== null && typeof value[key] !== "string") throw new Error("修改内容格式不对");
    patch[key] = value[key];
  }
  if (hasOwn(value, "status") && value.status !== null) {
    if (typeof value.status !== "string" || !TASK_STATUS_SET.has(value.status)) throw new Error("修改内容格式不对");
    patch.status = value.status;
  }
  if (hasOwn(value, "project")) {
    if (value.project !== null && typeof value.project !== "string") throw new Error("修改内容格式不对");
    patch.project = value.project;
  }
  return patch;
}

function ok(payload) {
  return { ...payload, status: "ok" };
}

/** 后台把异常的 stack 直接回给页面；只保留消息，错误提示才不会被堆栈淹没。 */
function cleanError(error) {
  const message = String(error?.message ?? error);
  const cleaned = new Error(message);
  cleaned.stack = message;
  return cleaned;
}

function method(fn) {
  return (...args) => {
    try {
      const result = fn(...args);
      if (result && typeof result.then === "function") {
        return result.catch((error) => {
          throw cleanError(error);
        });
      }
      return result;
    } catch (error) {
      throw cleanError(error);
    }
  };
}

/**
 * 后台工厂。测试用 `codexHome` / `tasksDir` / `openLink` / `pickFolder` 注入隔离环境，
 * 不碰真实 Codex 数据，也不弹窗、不打开链接。
 */
export default function createTaskBoardBackend({
  config = {},
  dataDir,
  emit,
  codexHome,
  tasksDir,
  openLink: openLinkOption,
  pickFolder: pickFolderOption,
} = {}) {
  const home = codexHome ?? (process.env.CODEX_HOME || path.join(os.homedir(), ".codex"));
  const dir = tasksDir ?? path.join(dataDir ?? process.cwd(), "tasks");
  const open = openLinkOption ?? openLink;
  const pick = pickFolderOption ?? pickFolder;

  return {
    list: method(() => ok(boardPayload(dir, home))),
    create: method((params = {}) => {
      const rawTask = hasOwn(params, "task") ? params.task : {};
      const input = decodeNewTask(rawTask);
      const task = createTask(dir, input);
      const payload = boardPayload(dir, home);
      payload.created = task.id;
      return ok(payload);
    }),
    update: method((params = {}) => {
      const rawPatch = hasOwn(params, "patch") ? params.patch : {};
      const patch = decodePatch(rawPatch);
      const id = requireId(params);
      updateTask(dir, id, patch);
      return ok(boardPayload(dir, home));
    }),
    searchThreads: method((params = {}) => ok(searchThreads(home, readTask(dir, requireId(params)), params))),
    linkThreads: method((params = {}) => {
      changeLinks(dir, home, requireId(params), params.threadIds, false);
      return ok(boardPayload(dir, home));
    }),
    unlinkThread: method((params = {}) => {
      changeLinks(dir, home, requireId(params), [params.threadId], true);
      return ok(boardPayload(dir, home));
    }),
    delete: method((params = {}) => {
      deleteTask(dir, requireId(params));
      return ok(boardPayload(dir, home));
    }),
    start: method(async (params = {}) => {
      const task = readTask(dir, requireId(params));
      await open(newThreadLink(task));
      return ok(boardPayload(dir, home));
    }),
    // 用系统窗口给任务选项目目录，选好直接写进任务；取消时什么都不改。
    pickProject: method(async (params = {}) => {
      const id = requireId(params);
      const task = readTask(dir, id);
      const picked = await pick(task.project ?? null);
      if (picked != null) updateTask(dir, id, { project: picked });
      const payload = boardPayload(dir, home);
      payload.picked = picked;
      return ok(payload);
    }),
  };
}
