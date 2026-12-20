// Orchestrator 后台：编排会话的阶段表与门禁判定。页面登记 / 推进阶段，交棒工具登记交接内容，
// 门禁钩子按阶段拒绝改文件。状态写在 dataDir/threads.json，后台重启不丢。
//
// 阶段：planning（A 在规划）→ handoff（A 已交棒，等这一轮结束）→ executing（B 在执行）
//       → handback（B 已交回，等这一轮结束）→ planning；review-due 是 B 被要求交回、尚未交回。
import { readModels } from "./models.mjs";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const PHASES = Object.freeze(["planning", "handoff", "executing", "handback", "review-due"]);
const EDIT_TOOLS = new Set(["apply_patch"]);
const EXIT_TOOL = "exit_plan_mode";
const ENTER_TOOL = "enter_plan_mode";

/** 门禁：返回拒绝理由（原版 plan_mode_gate 文案），或 null 放行。 */
export function gateDecision(phase, toolName) {
  const tool = String(toolName || "");
  if (!EDIT_TOOLS.has(tool)) return null;
  if (phase === "planning" || phase === "handoff" || phase === "handback") {
    return `Plan mode is on, and ${tool} changes the workspace. Plan mode is read-only: finish the plan and call ${EXIT_TOOL} with it; the execution model makes the changes.`;
  }
  if (phase === "review-due") {
    return `A plan review is due: ${tool} is refused until you hand back. Call ${ENTER_TOOL} now with a status report (what is done, what was verified, what remains); the planning model returns a plan to continue from.`;
  }
  return null;
}

/** 交棒是否成立：exit 只在规划阶段，enter 只在执行或待复核阶段。返回新阶段，或拒绝理由。 */
export function handoffTransition(phase, kind) {
  if (kind === "exit") return phase === "planning" ? { phase: "handoff" } : { error: `${EXIT_TOOL} only works in a planning turn (current phase: ${phase}).` };
  if (kind === "enter") return phase === "executing" || phase === "review-due" ? { phase: "handback" } : { error: `${ENTER_TOOL} only works in an execution turn (current phase: ${phase}).` };
  return { error: `unknown hand-off ${kind}` };
}

export function createStore(file) {
  let threads = Object.create(null);
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)
        || Object.values(parsed).some(row => !PHASES.includes(row?.phase))) {
      throw new Error("编排记录无效，请检查 threads.json");
    }
    Object.assign(threads, parsed);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const save = (id, row) => {
    const copy = Object.assign(Object.create(null), threads);
    if (row) copy[id] = row;
    else delete copy[id];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = file + "." + randomUUID() + ".tmp";
    try {
      fs.writeFileSync(temp, JSON.stringify(copy), { mode: 0o600, flag: "wx" });
      fs.renameSync(temp, file);
    } finally {
      fs.rmSync(temp, { force: true });
    }
    threads = copy;
  };
  const get = id => threads[String(id || "")] ?? null;
  const set = (id, patch) => {
    const tid = String(id || "");
    if (!tid) throw new Error("缺少会话 id");
    const next = { phase: "planning", pending: null, steps: 0, ...get(tid), ...patch, updatedAt: Date.now() };
    if (!PHASES.includes(next.phase)) throw new Error("未知阶段 " + next.phase);
    save(tid, next);
    return next;
  };
  return {
    get, set,
    list: () => ({ ...threads }),
    drop: id => save(id, null),
    handoff({ threadId, kind, text, sourceTurn }) {
      const current = get(threadId);
      if (!current) return { ok: false, reason: "This conversation is not registered for Orchestrator." };
      if (!String(text ?? "").trim()) return { ok: false, reason: "The hand-off cannot be empty." };
      if (kind === "enter" && sourceTurn && current.executionTurn && current.executionTurn !== sourceTurn)
        return { ok: false, reason: "This report belongs to a different execution turn." };
      const step = handoffTransition(current.phase, kind);
      if (step.error) return { ok: false, reason: step.error };
      set(threadId, { phase: step.phase, pending: { kind, text: String(text), ...(sourceTurn ? { sourceTurn } : {}) } });
      return { ok: true };
    },
  };
}

export default ({ dataDir, provide, emit, codexHome }) => {
  const store = createStore(path.join(dataDir, "threads.json"));
  // 新对话在选模型时没有会话 ID。仅接受本次发送获得的一次性凭据，不能用最近活跃的会话代替。
  const openings = new Map();
  const legacy = new Map();
  const claims = new Map();
  function issue(map, value) {
    for (const [key, item] of map) if (item.until < Date.now()) map.delete(key);
    if (map.size >= 128) map.delete(map.keys().next().value);
    const key = randomUUID();
    map.set(key, { until: Date.now() + 3600000, value });
    return key;
  }
  function handoff({ threadId, kind, text, ticket, sourceTurn }) {
    if (!threadId || !String(text ?? "").trim()) return { ok: false, reason: "Missing session or content." };
    const opening = kind === "exit" && openings.get(ticket)?.until > Date.now();
    if (!store.get(threadId) && opening) store.set(threadId, { phase: "planning" });
    const result = store.handoff({ threadId, kind, text, sourceTurn });
    if (result.ok) {
      if (opening) openings.delete(ticket);
      emit("handoff", { threadId, sourceTurn });
    }
    return result;
  }
  provide("orchestrator", {
    get: store.get,
    list: store.list,
    set(id, patch) {
      if (claims.has(id)) throw new Error("会话正在交接");
      return store.set(id, patch);
    },
    // 复核提示可能来自另一扇窗口或延迟的事件，不能覆盖已交回的报告或重建已退出的会话。
    requestReview(id, turn) {
      const row = store.get(id);
      if (row?.phase !== "executing" || row.pending || claims.has(id)) return false;
      if (turn && row.executionTurn && turn !== row.executionTurn) return false;
      store.set(id, { phase: "review-due" });
      return true;
    },
    drop(id) { claims.delete(id); store.drop(id); },
    gate: ({ threadId, tool }) => gateDecision(store.get(threadId)?.phase, tool),
    prepare: () => issue(openings, true),
    handoff(args) {
      if (!String(args?.text || "").trim()) return { ok: false, reason: "Missing hand-off content." };
      if (args.threadId) return handoff(args);
      // 老宿主缺少 threadId。只在真实工具结果与同一调用的入参匹配后认领，编号不进入模型输出。
      issue(legacy, args);
      return { ok: true };
    },
    confirm(id, kind, input, sourceTurn) {
      if (!id || typeof input !== "string" || !input) return { ok: false };
      const matches = [...legacy].filter(([, { value, until }]) => {
        if (until <= Date.now() || value.kind !== kind) return false;
        if (value.ticket) return input.includes(value.ticket);
        if (!store.get(id)) return false;
        // 匹配完整参数，避免把短词（如 ok）误认成另一份报告的一部分。
        const key = kind === "exit" ? "plan" : "reason";
        try { return JSON.parse(input)?.[key] === value.text; } catch {}
        return input.includes(JSON.stringify(value.text)) ||
          (!/['\\\n\r]/.test(value.text) && input.includes("'" + value.text + "'"));
      });
      if (matches.length !== 1) return { ok: false };
      const [key, entry] = matches[0];
      const result = handoff({ ...entry.value, threadId: id, sourceTurn });
      if (result.ok) legacy.delete(key);
      return result;
    },
    claim(id, completedTurn) {
      const pending = store.get(id)?.pending;
      if (!pending || claims.has(id) || (pending.sourceTurn && pending.sourceTurn !== completedTurn)) return null;
      const token = randomUUID();
      claims.set(id, token);
      return { pending, token };
    },
    appended(id, token) {
      if (claims.get(id) !== token) throw new Error("交接已取消");
      store.set(id, { pending: { ...store.get(id).pending, appended: true } });
    },
    finish(id, token, started, turn) {
      if (claims.get(id) !== token) return false;
      try {
        if (started) {
          const phase = store.get(id).pending.kind === "exit" ? "executing" : "planning";
          store.set(id, { phase, pending: null, steps: 0, executionTurn: phase === "executing" ? turn || null : null });
        }
        return true;
      } finally {
        claims.delete(id);
      }
    },
  });
  return { models: () => readModels(codexHome) };
};
