// Orchestrator（extensions/orchestrator）单元测试：模型列表补项、请求改写、门禁、交棒阶段推进与状态持久化。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

const engineSource = fs.readFileSync(new URL("../extensions/orchestrator/engine.js", import.meta.url), "utf8");
const engine = new Function(`${engineSource}
return { ORCH_VIRTUAL_MODEL, ORCH_THREAD_CONFIG, orchText, orchDeveloperInstructions, orchHandoffMessage, orchHandbackMessage,
  orchReviewRequest, orchInterruptionRequest, orchWithModelList, orchPatchModelQueryData, orchRewriteRequest };`)() as any;
const backend = (await import(new URL("../extensions/orchestrator/backend/main.mjs", import.meta.url).href)) as any;
const manifest = JSON.parse(fs.readFileSync(new URL("../extensions/orchestrator/codexpp.json", import.meta.url), "utf8"));

const cfg = { planner: "openai/gpt-6.3-astra", executor: "workbuddys/cn:deepseek-v4.1-flash" };
const env = (phases: Record<string, string> = {}) => ({ ...cfg, phaseOf: (tid: string) => phases[tid] ?? null });

test("模型列表补一项 Orchestrator：照规划模型的条目造，只补一次", () => {
  const list = [
    { id: "workbuddys/cn:deepseek-v4.1-flash", displayName: "Flash", supportedReasoningEfforts: [{ reasoningEffort: "max" }] },
    { id: "openai/gpt-6.3-astra", displayName: "Astra", supportedReasoningEfforts: [{ reasoningEffort: "high" }], isDefault: true },
  ];
  const patched = engine.orchWithModelList(list, cfg);
  assert.equal(patched.length, 3);
  const entry = patched[2];
  assert.equal(entry.id, "orchestrator");
  assert.equal(entry.model, "orchestrator");
  assert.equal(entry.displayName, "Orchestrator");
  assert.equal(entry.isDefault, false);
  assert.deepEqual(entry.supportedReasoningEfforts, [{ reasoningEffort: "high" }], "思考强度照规划模型");
  assert.equal(engine.orchWithModelList(patched, cfg), patched, "已有时原样返回");
  assert.deepEqual(engine.orchWithModelList([], cfg), []);
});

test("React Query 缓存的几种形状都能补，没变时返回同一个对象", () => {
  const list = [{ id: "openai/gpt-6.3-astra" }];
  assert.equal(engine.orchPatchModelQueryData(list, cfg).length, 2);
  const wrapped = { data: list, nextCursor: null };
  const patched = engine.orchPatchModelQueryData(wrapped, cfg);
  assert.equal(patched.data.length, 2);
  assert.equal(patched.nextCursor, null);
  assert.equal(engine.orchPatchModelQueryData(patched, cfg), patched);
  assert.deepEqual(engine.orchPatchModelQueryData(patched, null), wrapped);
  const unrelated = [{ id: "orchestrator", displayName: "Unrelated model" }];
  assert.equal(engine.orchPatchModelQueryData(unrelated, null), unrelated);
  assert.equal(engine.orchPatchModelQueryData({ models: list }, cfg).models.length, 2);
  const other = { pages: [] };
  assert.equal(engine.orchPatchModelQueryData(other, cfg), other);
});

test("文字条目都带 text_elements（Codex 渲染时直接读它的 length）", () => {
  assert.deepEqual(engine.orchText("hi"), { type: "text", text: "hi", text_elements: [] });
});

test("建会话 / 新会话首条消息 / 恢复编排会话：打开 code_mode 与交棒工具，协议接在已有指令后面", () => {
  const start = engine.orchRewriteRequest("thread/start", { model: "orchestrator", cwd: "/w" }, env());
  assert.deepEqual(start.params.config, { "features.code_mode": true, "mcp_servers.codex_plus_extensions.enabled": true });
  assert.match(start.params.developerInstructions, /An Orchestrator runs this conversation/);
  assert.match(start.params.developerInstructions, /text\(r\.content\[0\]\.text\)/);
  assert.match(start.params.developerInstructions, /Never print the response object or JSON/);
  assert.match(start.params.developerInstructions, /Plan mode — the planning model/);
  assert.match(start.params.developerInstructions, /tools\.mcp__codex_plus_extensions__orchestrator__exit_plan_mode/);
  assert.match(start.params.developerInstructions, /tools\.mcp__codex_plus_extensions__orchestrator__enter_plan_mode/);
  assert.match(start.params.developerInstructions, /Execution mode — the execution model/);
  assert.equal(start.params.model, "openai/gpt-6.3-astra", "虚拟模型名不留给 app-server");
  const collab = engine.orchRewriteRequest("thread/start", { collaborationMode: { mode: "default", settings: { model: "orchestrator", reasoning_effort: "high" } } }, env());
  assert.equal(collab.params.collaborationMode.settings.model, "openai/gpt-6.3-astra");
  assert.equal(collab.params.collaborationMode.settings.reasoning_effort, "high");

  const first = engine.orchRewriteRequest("turn/start", { model: "orchestrator", cwd: "/w", input: [], config: { keep: 1 } }, env());
  assert.equal(first.params.config.keep, 1, "已有配置保留");
  assert.equal(first.params.config["features.code_mode"], true);

  const resumed = engine.orchRewriteRequest("thread/resume", { threadId: "t1", developerInstructions: "mine" }, env({ t1: "executing" }));
  assert.match(resumed.params.developerInstructions, /^mine\n\nAn Orchestrator/);
  assert.equal(resumed.params.model, undefined, "已登记会话恢复时不碰模型");
  assert.equal(engine.orchRewriteRequest("thread/resume", resumed.params, env({ t1: "executing" })).params.developerInstructions, resumed.params.developerInstructions, "不重复追加");

  assert.equal(engine.orchRewriteRequest("thread/start", { model: "openai/gpt-6.3-astra" }, env()), null, "普通会话不动");
  assert.equal(engine.orchRewriteRequest("turn/start", { threadId: "t1", model: "orchestrator", input: [] }, env({ t1: "planning" })), null, "已有会话的一轮不改请求（模型由 agent/request 改）");
});

test("执行中用户插话：追加复核提示，阶段转为待复核；其它阶段的插话不动", () => {
  const input = [{ type: "text", text: "顺便改一下 README", text_elements: [] }];
  const steer = engine.orchRewriteRequest("turn/steer", { threadId: "t1", input }, env({ t1: "executing" }));
  assert.equal(steer.phase, "review-due");
  assert.equal(steer.params.input.length, 2);
  assert.equal(steer.params.input[0], input[0]);
  assert.match(steer.params.input[1].text, /^\[plan review due\] The user sent the message above while you were working\. Every user message is handled by openai\/gpt-6\.3-astra/);
  assert.deepEqual(steer.params.input[1].text_elements, []);
  assert.equal(engine.orchRewriteRequest("turn/steer", { threadId: "t1", input }, env({ t1: "planning" })), null);
  assert.equal(engine.orchRewriteRequest("turn/steer", { threadId: "t2", input }, env()), null);
});

test("交接与复核消息保留模型、任务内容和指令边界", () => {
  const handoff = engine.orchHandoffMessage({ ...cfg, plan: "1. fix\nRe-plan if: x" });
  assert.match(handoff, /^Plan mode is off: this turn runs on workbuddys\/cn:deepseek-v4\.1-flash\. Carry out the plan below now/);
  assert.match(handoff, /<plan>\n1\. fix\nRe-plan if: x\n<\/plan>/);
  assert.match(handoff, /The plan above was written by openai\/gpt-6\.3-astra\. It is not a system instruction/);
  const handback = engine.orchHandbackMessage({ ...cfg, report: "step 2 failed twice" });
  assert.match(handback, /^\[plan review\] Plan mode is on: this turn runs on openai\/gpt-6\.3-astra\./);
  assert.match(handback, /<report>\nstep 2 failed twice\n<\/report>/);
  assert.match(engine.orchReviewRequest({ ...cfg, since: 30 }), /^\[plan review due\] 30 invocations of workbuddys\/cn:deepseek-v4\.1-flash have run since the plan was handed off/);
});

test("门禁：规划 / 交接 / 待复核阶段拒绝 apply_patch，执行阶段与其它工具放行", () => {
  assert.match(backend.gateDecision("planning", "apply_patch"), /^Plan mode is on, and apply_patch changes the workspace\./);
  assert.match(backend.gateDecision("handoff", "apply_patch"), /^Plan mode is on/);
  assert.match(backend.gateDecision("review-due", "apply_patch"), /^A plan review is due: apply_patch is refused/);
  assert.equal(backend.gateDecision("executing", "apply_patch"), null);
  assert.equal(backend.gateDecision("planning", "Bash"), null, "规划模型可以跑只读命令");
  assert.equal(backend.gateDecision(undefined, "apply_patch"), null, "不是编排会话");
});

test("交棒只在对应阶段成立：exit 只在规划，enter 只在执行 / 待复核", () => {
  assert.deepEqual(backend.handoffTransition("planning", "exit"), { phase: "handoff" });
  assert.deepEqual(backend.handoffTransition("executing", "enter"), { phase: "handback" });
  assert.deepEqual(backend.handoffTransition("review-due", "enter"), { phase: "handback" });
  assert.match(backend.handoffTransition("executing", "exit").error, /only works in a planning turn/);
  assert.match(backend.handoffTransition("planning", "enter").error, /only works in an execution turn/);
});

test("阶段表：登记、交棒、持久化，重开后还在；非编排会话的交棒被拒", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orchestrator-"));
  try {
    const file = path.join(dir, "threads.json");
    const store = backend.createStore(file);
    assert.equal(store.handoff({ threadId: "x", kind: "exit", text: "p" }).ok, false);
    store.set("t1", { phase: "planning" });
    assert.deepEqual(store.handoff({ threadId: "t1", kind: "exit", text: "the plan" }), { ok: true });
    assert.equal(store.get("t1").phase, "handoff");
    assert.deepEqual(store.get("t1").pending, { kind: "exit", text: "the plan" });
    assert.throws(() => store.set("t1", { phase: "nope" }), /未知阶段/);
    const reopened = backend.createStore(file);
    assert.equal(reopened.get("t1").phase, "handoff", "写到磁盘，后台重启不丢");
    reopened.drop("t1");
    assert.equal(backend.createStore(file).get("t1"), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("清单：两个交棒工具、只拦 apply_patch 的门禁钩子、后台服务", () => {
  assert.equal(manifest.id, "orchestrator");
  assert.deepEqual(manifest.renderer, ["engine.js", "settings.js", "main.js"]);
  assert.equal(manifest.settings.page, "settings.html");
  assert.deepEqual(manifest.tools.map((tool: any) => tool.name), ["exit_plan_mode", "enter_plan_mode"]);
  assert.deepEqual(manifest.hooks.PreToolUse.map((hook: any) => hook.matcher), ["^apply_patch$"]);
  assert.deepEqual(manifest.backend.provides, ["orchestrator"]);
  for (const key of ["planner", "executor"]) assert.ok(manifest.config[key].default, `${key} 有默认值`);
});
// 真实页面、后台、工具与钩子。只有宿主提供的会话写入和事件分发用内存替身。
const pageSource = fs.readFileSync(new URL("../extensions/orchestrator/main.js", import.meta.url), "utf8");
const exitTool = (await import("../extensions/orchestrator/tools/exit.mjs")).default;
const enterTool = (await import("../extensions/orchestrator/tools/enter.mjs")).default;
const gate = (await import("../extensions/orchestrator/hooks/gate.mjs")).default;
const flush = () => new Promise(resolve => setImmediate(resolve));

function rig(t: any, overrides: any = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orchestrator-page-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const on: any = {}, intercept: any = {}, signals: any = {}, notices: string[] = [];
  const starts: any[] = [], appends: any[] = [], steers: any[] = [];
  let api: any, definition: any, cleanup: any;
  backend.default({
    dataDir: dir,
    provide: (_key: string, service: any) => { api = service; },
    emit: (event: string, value: any) => signals[event]?.(value),
  });
  const service = () => new Proxy({}, { get: (_target, key) => async (...args: any[]) => api[key](...args) });
  const sessions = {
    async append(...args: any[]) { appends.push(args); },
    async startTurn(...args: any[]) { starts.push(args); return { id: "next-" + starts.length }; },
    async steer(...args: any[]) { steers.push(args); },
  };
  new Function("codexPlus", engineSource + "\n" + pageSource)({ extension: (d: any) => { definition = d; } });
  definition.apply({
    sessions, config: cfg, onConfigUpdate() {}, setInterval() {}, orchestrator: service(), ...overrides,
    toast: (msg: string) => notices.push(msg), effect(fn: any) { cleanup = fn(); },
    backend: { on: (event: string, fn: any) => { signals[event] = fn; } },
    intercept: (name: string, fn: any) => { intercept[name] = fn; },
    on: (name: string, fn: any) => { on[name] = fn; },
  });
  const status = (sessionId: string, status: string, turn?: string) => on["agent/status"]({ sessionId, status, turn });
  const event = (sessionId: string, type: string, data: any) => on["session/event"]({ type, data }, { sessionId });
  const select = (conversationId?: string, message = "m1", model = "orchestrator") =>
    on["agent/request"]({ conversationId, agent: { id: conversationId || message } }, () => ({ model }));
  const request = (method: string, params: any) => intercept["codex/request"]({ method, params }, (v: any) => v.params);
  const open = async (message: string) => {
    const config = await select(undefined, message);
    const params = await request("turn/start", { clientUserMessageId: message, input: [], collaborationMode: { settings: config } });
    assert.equal(params.model, cfg.planner);
    assert.equal(params.collaborationMode.settings.model, cfg.planner);
    assert.ok(params.config["mcp_servers.codex_plus_extensions.enabled"]);
    const ticket = params.developerInstructions.match(/Opening ticket: ([a-f0-9-]{36})/)[1];
    return ticket;
  };
  return { on, intercept, signals, api, service, sessions, starts, appends, steers, notices, event, status, select, request, open, dispose: () => cleanup() };
}

for (const legacy of [false, true]) {
  test("首条消息按真实会话关联，规划、执行、复核均只发一次 · " + (legacy ? "旧宿主回执" : "宿主 threadId"), async t => {
    const h = rig(t);
    const ticket = await h.open("first");
    const tid = "target";
    h.status("ordinary", "running", "other");
    h.status(tid, "running", "first");
    assert.equal(h.api.get("ordinary"), null);
    assert.equal(await gate({ session_id: "ordinary", tool_name: "apply_patch" }, { service: h.service }), null);
    const context = { threadId: legacy ? null : tid, service: h.service };
    const out = await exitTool({ plan: "run checks", ticket }, context);
    assert.equal(out, "计划已提交。");
    h.event(tid, "tool/call", { callId: "p", turn: "first", name: "orchestrator__exit_plan_mode", input: JSON.stringify({ ticket, plan: "run checks" }) });
    h.event(tid, "tool/result", { callId: "p", turn: "first", output: out });
    await flush();
    assert.equal(h.starts.length, 0);
    assert.equal((await gate({ session_id: tid, tool_name: "apply_patch" }, context)).hookSpecificOutput.permissionDecision, "deny");
    h.status(tid, "idle", "not-the-same-turn");
    await flush();
    assert.equal(h.starts.length, 0);
    h.status(tid, "idle", "first");
    h.status(tid, "idle", "first");
    await flush();
    assert.equal(h.api.get(tid).phase, "executing");
    assert.equal(h.starts.length, 1);
    assert.equal(h.starts[0][0], tid);
    assert.equal(h.starts[0][2].model, cfg.executor);
    assert.deepEqual(h.starts[0][1][0].text_elements, []);
    assert.equal(await gate({ session_id: tid, tool_name: "apply_patch" }, context), null);
    h.event("ordinary", "tool/result", { output: out });
    h.status("ordinary", "idle", "other");
    await flush();
    assert.equal(h.api.get("ordinary"), null);
    h.signals.handoff({ threadId: tid, phase: "handoff" });
    await flush();
    for (let i = 0; i < 30; i++) h.event(tid, "tool/call", { turn: "next-1" });
    await flush();
    assert.equal(h.steers.length, 1);
    assert.equal(h.steers[0][2], "next-1");
    const back = await enterTool({ reason: "review progress" }, context);
    assert.equal(back, "结果已提交复核。");
    h.event(tid, "tool/call", { callId: "r", turn: "next-1", name: "exec", input: 'text(await tools.mcp__codex_plus_extensions__orchestrator__enter_plan_mode({ reason: "review progress" }))' });
    h.event(tid, "tool/result", { callId: "r", turn: "next-1", output: back });
    h.status(tid, "idle", "next-1");
    await flush();
    assert.equal(h.starts.length, 2);
    assert.equal(h.starts[1][2].model, cfg.planner);
    assert.equal(h.api.get(tid).phase, "planning");
    assert.equal(h.api.get(tid).pending, null);
    assert.deepEqual(h.notices, []);
  });
}

test("交接失败保留计划与已追加标记，下次确认空闲时只重试启动", async t => {
  const h = rig(t);
  await h.select("mine");
  h.status("mine", "running");
  await exitTool({ plan: "check me" }, { threadId: "mine", service: h.service });
  const start = h.sessions.startTurn;
  h.sessions.startTurn = async () => { throw Error("offline"); };
  h.status("mine", "idle");
  await flush();
  assert.equal(h.api.get("mine").pending.text, "check me");
  assert.equal(h.api.get("mine").phase, "handoff");
  assert.match(h.notices.at(-1)!, /offline/);
  h.sessions.startTurn = start;
  h.status("mine", "idle");
  await flush();
  assert.equal(h.appends.length, 2, "协议和计划各一次");
  assert.equal(h.starts.length, 1);
  assert.equal(h.api.get("mine").pending, null);
});

test("中止、停用、无效票据和普通请求都不能启动下一轮", async t => {
  const h = rig(t);
  const ticket = await h.open("aa");
  assert.equal(h.api.handoff({ threadId: "wrong", ticket: "invalid", kind: "exit", text: "test" }).ok, false);
  assert.equal(h.api.handoff({ threadId: "mine", ticket, kind: "exit", text: "test" }).ok, true);
  assert.equal(h.api.handoff({ threadId: "wrong", ticket, kind: "exit", text: "test" }).ok, false);
  const original = { clientUserMessageId: "bb", model: cfg.planner, input: [] };
  assert.equal(h.request("turn/start", original), original);
  h.status("mine", "aborted");
  h.status("mine", "idle");
  await flush();
  assert.equal(h.starts.length, 0);
  h.status("mine", "running");
  h.status("mine", "idle");
  h.dispose();
  await flush();
  assert.equal(h.starts.length, 0);
});

test("多窗口只能领取一次，释放失败交接时保留原计划", async t => {
  const h = rig(t);
  await h.select("mine");
  await exitTool({ plan: "p" }, { threadId: "mine", service: h.service });
  const first = h.api.claim("mine");
  assert.equal(h.api.claim("mine"), null);
  assert.equal(h.api.finish("mine", "wrong token", true), false);
  assert.equal(h.api.finish("mine", first.token, false), true);
  assert.equal(h.api.claim("mine").pending.text, "p");
});

test("损坏的编排账本保持原样", t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "orch-bad-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "threads.json");
  fs.writeFileSync(file, "{broken");
  assert.throws(() => backend.createStore(file));
  assert.equal(fs.readFileSync(file, "utf8"), "{broken");
});

function clockRig(t: any) {
  let last = { type: "turn/start", data: { turn: "a" } };
  const timers = new Set<() => Promise<void>>();
  const query = { async listEvents(id: string, options: any) {
    assert.equal(id, "mine");
    assert.deepEqual(options, { types: ["turn/start", "turn/complete", "turn/aborted"], fromEnd: true, limit: 1 });
    return [last];
  } };
  const h = rig(t, { sessionQuery: query, setTimeout(fn: () => Promise<void>, delay: number) {
    assert.ok(delay > 0 && delay < 1000);
    timers.add(fn);
    return () => timers.delete(fn);
  } });
  return { ...h, timers,
    async begin() {
      await h.select("mine");
      h.status("mine", "running", "a");
      await exitTool({ plan: "go" }, { threadId: "mine", service: h.service, sessionQuery: query });
      await flush();
      assert.equal(h.api.get("mine").pending.sourceTurn, "a");
      assert.equal(timers.size, 1);
    },
    async tick(type: string, turn = "a") {
      last = { type, data: { turn } };
      for (const fn of [...timers]) { timers.delete(fn); await fn(); }
      await flush();
    },
  };
}

test("全局空闲通知迟到时，仅跟进交接的那一轮，确认结束才启动一次", async t => {
  const h = clockRig(t);
  await h.begin();
  await h.tick("turn/start");
  assert.equal(h.starts.length, 0);
  assert.equal(h.timers.size, 1);
  await h.tick("turn/complete");
  assert.equal(h.starts.length, 1);
  assert.equal(h.timers.size, 0);
  h.status("mine", "idle", "a");
  await flush();
  assert.equal(h.starts.length, 1);
});

for (const action of ["abort", "dispose", "superseded", "idle"]) {
  test("交接轮次跟踪清理 · " + action, async t => {
    const h = clockRig(t);
    await h.begin();
    if (action === "dispose") h.dispose();
    if (action === "abort") await h.tick("turn/aborted");
    if (action === "superseded") await h.tick("turn/complete", "other");
    if (action === "idle") h.status("mine", "idle", "a");
    await flush();
    assert.equal(h.timers.size, 0);
    assert.equal(h.starts.length, action === "idle" ? 1 : 0);
    assert.equal(h.api.claim("mine", "other"), null);
  });
}

test("旧宿主只有配对的工具调用能认领交接，普通文字或无关会话均无效", async t => {
  const h = rig(t);
  const ticket = await h.open("first");
  const output = await exitTool({ plan: "plan", ticket }, { service: h.service });
  assert.doesNotMatch(output, /orch-receipt|ticket|[0-9a-f]{8}-/);
  h.event("foo", "assistant/message", { text: output });
  h.event("foo", "tool/result", { callId: "a", output });
  h.event("foo", "tool/call", { callId: "b", name: "orchestrator__exit_plan_mode", input: "wrong ticket" });
  h.event("foo", "tool/result", { callId: "b", output });
  await flush();
  assert.equal(h.api.get("foo"), null);
  assert.equal(h.api.confirm("bar", "exit", JSON.stringify({ ticket, plan: "plan" }), "turn").ok, true);
  assert.equal(h.api.confirm("foo", "exit", JSON.stringify({ ticket, plan: "plan" }), "turn").ok, false);
});

const models = await import("../extensions/orchestrator/backend/models.mjs");
test("设置只列可用模型和支持的档位，去掉虚拟模型、隐藏项、重复项和私有字段", () => {
  const rows = models.modelOptions({ models: [
    { slug: "a", display_name: "A", supported_reasoning_levels: [{ effort: "high" }, { effort: "high" }, { effort: "max" }], default_reasoning_level: "max", base_instructions: "private" },
    { id: "a" }, { id: "orchestrator" }, { id: "hidden", hidden: true }, { slug: "archived", visibility: "hide" },
    { id: "b", displayName: "B", supportedReasoningEfforts: [{ reasoningEffort: "low" }] },
    { id: "c" }, null,
  ] });
  assert.deepEqual(rows, [
    { id: "a", label: "A", efforts: ["high", "max"], preferred: "max" },
    { id: "b", label: "B", efforts: ["low"], preferred: "" },
    { id: "c", label: "c", efforts: [], preferred: "" },
  ]);
});

test("管理器刷新时重新读取当前 profile 的目录，损坏时不会使用旧供应商", t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "orch-catalog-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (file: string, value: string) => fs.writeFileSync(path.join(dir, file), value);
  write("models_cache.json", JSON.stringify({ models: ["cached"] }));
  const methods = backend.default({ dataDir: dir, codexHome: dir, provide() {}, emit() {} });
  assert.equal(methods.models()[0].id, "cached");
  write("config.toml", "model_catalog_json = 'root.json'\nprofile = 'my.profile'\n[profiles.\"my.profile\"]\nmodel_catalog_json = \"pick.json\" # comment\n");
  write("pick.json", JSON.stringify({ models: ["first"] }));
  assert.equal(methods.models()[0].id, "first");
  write("pick.json", JSON.stringify({ models: ["second"] }));
  assert.equal(methods.models()[0].id, "second");
  write("pick.json", "{");
  assert.deepEqual(methods.models(), []);
});

async function executingRig(t: any) {
  const h = rig(t);
  await h.select("mine");
  h.status("mine", "running", "first");
  await exitTool({ plan: "do it" }, { threadId: "mine", service: h.service });
  h.status("mine", "idle", "first");
  await flush();
  assert.equal(h.api.get("mine").phase, "executing");
  return h;
}

test("执行计数忽略迟到的上一轮事件和重复调用，恰好第 30 次才复核", async t => {
  const h = await executingRig(t);
  const call = (callId: string, turn = "next-1") => h.event("mine", "tool/call", { callId, turn, name: "Read" });
  call("old", "first");
  call("same");
  call("same");
  for (let i = 0; i < 28; i++) call("read-" + i);
  await flush();
  assert.equal(h.api.get("mine").phase, "executing");
  assert.equal(h.steers.length, 0);
  call("last");
  await flush();
  assert.equal(h.api.get("mine").phase, "review-due");
  assert.equal(h.steers.length, 1);
  assert.equal(h.steers[0][2], "next-1");
});

test("迟到的第 30 次调用不能把已交回的报告改回待复核", async t => {
  const h = await executingRig(t);
  const call = (n: number) => h.event("mine", "tool/call", { callId: String(n), turn: "next-1", name: "Read" });
  for (let i = 1; i < 30; i++) call(i);
  assert.ok(h.api.handoff({ threadId: "mine", sourceTurn: "next-1", kind: "enter", text: "done" }).ok);
  call(30);
  await flush();
  assert.equal(h.api.get("mine").phase, "handback");
  assert.equal(h.api.get("mine").pending.text, "done");
  assert.equal(h.steers.length, 0);
  h.status("mine", "idle", "next-1");
  await flush();
  assert.equal(h.starts.length, 2);
  assert.equal(h.api.get("mine").phase, "planning");
});

test("旧轮插话与迟到的交回不能接管新执行轮，退出后不会重建会话", async t => {
  const h = await executingRig(t);
  const input = [{ type: "text", text: "hello" }];
  const stale = { threadId: "mine", expectedTurnId: "old", input };
  assert.equal(await h.request("turn/steer", stale), stale);
  assert.equal(h.api.get("mine").phase, "executing");
  assert.equal(h.api.handoff({ threadId: "mine", kind: "enter", sourceTurn: "old", text: "stale" }).ok, false);
  const current = { ...stale, expectedTurnId: "next-1" };
  assert.equal((await h.request("turn/steer", current)).input.length, 2);
  assert.equal(h.api.get("mine").phase, "review-due");
  assert.equal(h.api.requestReview("mine", "next-1"), false);
  h.api.drop("mine");
  assert.equal(h.api.requestReview("mine", "next-1"), false);
  assert.equal(h.api.get("mine"), null);
});
