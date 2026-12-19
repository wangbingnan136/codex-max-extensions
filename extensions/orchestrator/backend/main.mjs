// Orchestrator 后台：编排会话的阶段表与门禁判定。页面登记 / 推进阶段，交棒工具登记交接内容，
// 门禁钩子按阶段拒绝改文件。状态写在 dataDir/threads.json，后台重启不丢。
//
// 阶段：planning（A 在规划）→ handoff（A 已交棒，等这一轮结束）→ executing（B 在执行）
//       → handback（B 已交回，等这一轮结束）→ planning；review-due 是 B 被要求交回、尚未交回。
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
  let threads = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (parsed && typeof parsed === "object") threads = parsed;
  } catch {}
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(threads));
    fs.renameSync(`${file}.tmp`, file);
  };
  const get = (id) => threads[String(id || "")] ?? null;
  const set = (id, patch) => {
    const tid = String(id || "");
    if (!tid) throw new Error("缺少会话 id");
    const next = { phase: "planning", pending: null, steps: 0, ...threads[tid], ...patch, updatedAt: Date.now() };
    if (!PHASES.includes(next.phase)) throw new Error(`未知阶段 ${next.phase}`);
    threads[tid] = next;
    save();
    return next;
  };
  return {
    get,
    set,
    list: () => ({ ...threads }),
    drop: (id) => { delete threads[String(id || "")]; save(); },
    /** 交棒工具调用：登记交接内容并推进阶段；不是编排会话或阶段不对时返回 { ok: false, reason }。 */
    handoff({ threadId, kind, text }) {
      const current = get(threadId);
      if (!current) return { ok: false, reason: "This conversation is not running in Orchestrator mode, so nothing was handed off. Carry on with the task yourself." };
      const step = handoffTransition(current.phase, kind);
      if (step.error) return { ok: false, reason: step.error };
      set(threadId, { phase: step.phase, pending: { kind, text: String(text ?? "") } });
      return { ok: true };
    },
  };
}

export default ({ dataDir, provide, emit }) => {
  const store = createStore(path.join(dataDir, "threads.json"));
  provide("orchestrator", {
    get: (id) => store.get(id),
    list: () => store.list(),
    set: (id, patch) => store.set(id, patch),
    drop: (id) => store.drop(id),
    gate: ({ threadId, tool }) => gateDecision(store.get(threadId)?.phase, tool),
    handoff: (args) => {
      const result = store.handoff(args || {});
      if (result.ok) emit("handoff", { threadId: String(args.threadId) });
      return result;
    },
  });
  return {};
};
