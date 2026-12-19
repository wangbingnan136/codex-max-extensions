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
  assert.match(start.params.developerInstructions, /Plan mode — the planning model/);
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

test("执行中用户插话：后面接原版 interruption_request，阶段转为待复核；其它阶段的插话不动", () => {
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

test("交棒与复核消息用原版模板", () => {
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
  assert.deepEqual(manifest.renderer, ["engine.js", "main.js"]);
  assert.deepEqual(manifest.tools.map((tool: any) => tool.name), ["exit_plan_mode", "enter_plan_mode"]);
  assert.deepEqual(manifest.hooks.PreToolUse.map((hook: any) => hook.matcher), ["^apply_patch$"]);
  assert.deepEqual(manifest.backend.provides, ["orchestrator"]);
  for (const key of ["planner", "executor"]) assert.ok(manifest.config[key].default, `${key} 有默认值`);
});
