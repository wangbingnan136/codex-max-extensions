// 只读 Codex 的本地 rollout。仅返回当前轮的计数和时间，不保存正文或调用第三方服务。
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
function usage(value) {
  const input = count(value?.input_tokens);
  const output = count(value?.output_tokens);
  const cached = count(value?.cached_input_tokens);
  if (input == null || output == null || (!input && !output)) return null;
  return { input, output, cached: cached != null && cached <= input ? cached : null };
}
function add(sum, u) {
  sum.input += u.input;
  sum.output += u.output;
  sum.cached = sum.cached == null || u.cached == null ? null : sum.cached + u.cached;
}
function begin(turnId, start) {
  return {
    turnId, start, ids: new Set(), texts: new Set(), textTokens: 0, textMs: 0,
    receipts: { input: 0, cached: 0, output: 0 },
    snapshots: { input: 0, cached: 0, output: 0 },
    firstTokenMs: null, compacted: false, done: false,
  };
}
function apply(state, row) {
  const { type, payload: p, timestamp } = row;
  if (!p || (p.thread_id && p.thread_id !== state.id)) return;
  const kind = type === "event_msg" ? p.type : "";
  const start = kind === "task_started" || kind === "turn_started";
  const turnId = p.turn_id;
  // 已经有明确轮次时，仅开始标记能切轮，迟到的旧回执必须丢弃。
  const firstReceipt = !state.turn && type === "token_usage_record" && p.thread_id === state.id;
  if (turnId && (start || type === "turn_context" || firstReceipt)) {
    if (state.turn?.turnId !== turnId) state.turn = begin(turnId, start ? Date.parse(timestamp) : null);
  }
  const turn = state.turn;
  if (!turn || (turnId && turn.turnId !== turnId)) return;
  if (type === "token_usage_record") {
    const u = usage(p.usage);
    if (!u || !turnId || p.thread_id !== state.id || typeof p.response_id !== "string"
        || !p.response_id || turn.ids.has(p.response_id)) return;
    turn.ids.add(p.response_id);
    // 新版的本轮累计值可跨文件续写。缺失时在本轮内按 response_id 加一次。
    const total = usage(p.turn_token_usage);
    if (total && total.input >= u.input && total.output >= u.output
        && total.input >= turn.receipts.input && total.output >= turn.receipts.output) {
      turn.receipts = total;
    } else add(turn.receipts, u);
    turn.lastRequestAt = timestamp;
  } else if (kind === "token_count") {
    // 同一累计值可因为限额刷新等原因重复上报，甚至跨轮重放。
    const total = p.info?.total_token_usage;
    const key = total && (count(total.input_tokens) != null || count(total.total_tokens) != null)
      ? JSON.stringify([total.input_tokens, total.cached_input_tokens, total.output_tokens, total.total_tokens]) : null;
    if (key && key === state.lastTotal) return;
    if (key) state.lastTotal = key;
    const u = usage(p.info?.last_token_usage);
    if (turn.ids.size || !u || turn.done) return;
    if (!key) {
      // 无累计值时无法区分同样大小的请求和重放，仅保留最近一次，明确标注估计。
      turn.partial = true;
      turn.snapshots = { input: 0, cached: 0, output: 0 };
    }
    add(turn.snapshots, u);
    turn.lastRequestAt = timestamp;
  } else if (type === "compacted" || kind === "context_compacted") {
    turn.compacted = true;
  } else if (kind === "item_completed" && p.item?.type === "AgentMessage") {
    const tokens = count(p.content_token_count);
    const ms = p.completed_at_ms - p.started_at_ms;
    if (count(p.started_at_ms) == null || count(p.completed_at_ms) == null) return;
    if (turn.start != null && p.started_at_ms >= turn.start) turn.firstTextMs ??= p.started_at_ms - turn.start;
    if (!tokens || ms < 50 || tokens * 1000 > 5000 * ms || turn.texts.has(p.item.id)) return;
    if (p.item.id) turn.texts.add(p.item.id);
    turn.textTokens += tokens;
    turn.textMs += ms;
  } else if (["task_complete","turn_complete","turn_completed","turn_aborted","task_aborted","task_failed"].includes(kind)) {
    turn.firstTokenMs = count(p.time_to_first_token_ms);
    turn.duration = count(p.duration_ms);
    turn.done = true;
  }
}
function summary(state) {
  const t = state.turn;
  if (!t) return null;
  const elapsed = t.start == null ? null : Date.parse(t.lastRequestAt) - t.start;
  return {
    threadId: state.id, turnId: t.turnId,
    ...(t.ids.size ? t.receipts : t.snapshots),
    partial: !t.ids.size && !!t.partial,
    lastRequestAt: t.lastRequestAt || "",
    elapsedMs: t.duration ?? (elapsed > 0 ? elapsed : null),
    firstTokenMs: t.firstTokenMs, firstTextMs: t.firstTextMs ?? null,
    textRate: t.textMs ? t.textTokens * 1000 / t.textMs : null,
    compacted: t.compacted, done: t.done,
  };
}

// 逐块读到快照末尾，断行留到下次读取。忽略大段工具输出，内存不随会话文件大小增长。
function scan(fd, state, size) {
  const chunk = Buffer.allocUnsafe(128 * 1024);
  let start = state.offset, pos = start;
  const pieces = [];
  const limit = 4 * 1024 * 1024;
  while (pos < size) {
    const n = fs.readSync(fd, chunk, 0, Math.min(size - pos, chunk.length), pos);
    if (!n) throw Error("rollout changed");
    const bytes = chunk.subarray(0, n);
    let from = 0;
    while (from < n) {
      const end = bytes.indexOf(10, from);
      if (end < 0) {
        if (pos + n - start <= limit) pieces.push(Buffer.from(bytes.subarray(from)));
        break;
      }
      if (pos + end - start <= limit) {
        const tail = bytes.subarray(from, end);
        const line = pieces.length ? Buffer.concat([...pieces, tail]) : tail;
        const head = line.toString("utf8", 0, 256);
        if (!start || /"type"\s*:\s*"(event_msg|token_usage_record|turn_context|compacted)"/.test(head)) {
          let row;
          try { row = JSON.parse(line.toString("utf8")); } catch {}
          if (!start) {
            if (row?.type !== "session_meta" || row.payload?.id !== state.id) throw Error("wrong thread");
          } else if (row) apply(state, row);
        }
      } else if (!start) throw Error("invalid header");
      pieces.length = 0;
      from = end + 1;
      start = pos + from;
    }
    pos += n;
  }
  state.offset = start;
}

export default function createUsageBackend({ codexHome } = {}) {
  const home = codexHome || process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  const cache = new Map();
  return {
    summary({ threadId: id, rolloutPath: file } = {}) {
      if (typeof id !== "string" || !uuid.test(id) || typeof file !== "string" || !path.isAbsolute(file)) return null;
      let fd;
      try {
        const real = fs.realpathSync(file);
        const rel = path.relative(fs.realpathSync(home), real).split(path.sep);
        if (!["sessions", "archived_sessions"].includes(rel[0]) || rel.includes("..")
          || !rel.at(-1).startsWith("rollout-") || !rel.at(-1).endsWith(".jsonl") || !rel.at(-1).includes(id)) return null;
        if (!fs.lstatSync(real).isFile()) return null;
        fd = fs.openSync(real, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
        const stat = fs.fstatSync(fd);
        if (!stat.isFile()) return null;
        const key = [real, stat.dev, stat.ino, stat.birthtimeMs].join("|");
        let state = cache.get(id);
        if (!state || state.key !== key || stat.size < state.size ||
          (stat.size === state.size && stat.mtimeMs !== state.mtime)) state = { key, id, offset: 0 };
        if (stat.size !== state.size) scan(fd, state, stat.size);
        state.size = stat.size;
        state.mtime = stat.mtimeMs;
        cache.delete(id);
        cache.set(id, state);
        if (cache.size > 8) cache.delete(cache.keys().next().value);
        return summary(state);
      } catch {
        cache.delete(id);
        return null;
      } finally {
        if (fd != null) fs.closeSync(fd);
      }
    },
  };
}
