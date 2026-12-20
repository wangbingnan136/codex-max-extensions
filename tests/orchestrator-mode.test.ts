import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import gate, { readOnly } from "../extensions/orchestrator-mode/hooks/phase.mjs";
import review from "../extensions/orchestrator-mode/backend/review.mjs";
import original from "../extensions/orchestrator/backend/main.mjs";

const thread = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const up = "mcp__codex_plus_extensions__orchestrator__enter_plan_mode";
const down = "mcp__codex_plus_extensions__orchestrator__exit_plan_mode";
const source = (file: string) => fs.readFileSync(new URL("../extensions/" + file, import.meta.url), "utf8");
const manifest = JSON.parse(source("orchestrator-mode/codexpp.json"));

function fixture(context: TestContext) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "orch-mode-"));
  context.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));
  const services: Record<string, any> = {};
  const receipts: any[] = [];
  const env = {
    dataDir,
    provide(name: string, service: unknown) {
      services[name] = service;
    },
    emit(name: string, payload: unknown) {
      receipts.push({ name, payload });
    },
  };
  original(env);
  review(env);
  const origin = services.orchestrator;
  const service = (name: string) => services[name];
  let latest = { type: "turn/start", data: { turn: "first" } };
  const sessionQuery = { listEvents: async () => [latest] };
  const invoke = (event: string, payload: object) =>
    gate({ session_id: thread, turn_id: "first", ...payload }, { event, service, sessionQuery });
  const use = (tool_name: string, tool_input = {}, extra = {}) =>
    invoke("PreToolUse", { tool_name, tool_input, ...extra });
  return {
    origin,
    use,
    receipts,
    services,
    restart: () => review(env),
    counts: path.join(dataDir, "review-counts.json"),
    setTurn(turn: string, type = "turn/start") {
      latest = { type, data: { turn } };
    },
    stop: (active = false) => invoke("Stop", { stop_hook_active: active }),
  };
}

test("只声明设置目录、两项钩子和本地计数服务，模型配置留给原版", () => {
  assert.deepEqual(manifest.permissions.routes, ["/user-scripts/list"]);
  assert.deepEqual(Object.keys(manifest.hooks).sort(), ["PreToolUse", "Stop"]);
  assert.deepEqual(manifest.backend.provides, ["orchModeReview"]);
  assert.equal(manifest.config, undefined);
  assert.equal(manifest.tools, undefined);
});

test("规划阶段允许简单只读查询，拒绝写入、组合副作用、提权与未知工具", async (context) => {
  const { origin, use, stop } = fixture(context);
  origin.set(thread, { phase: "planning" });
  const allow = [
    "cat readme.txt",
    'rg -n "a|b" ./lib',
    "rg --glob=src --files",
    "head -n 2 main.js",
    "git status --short",
    "git diff -- a",
    "git log --oneline -5",
    "git log --pretty=short",
    'find . -name "*.js"',
    "sed -n '3,4p' src",
    "pwd; ls -al | head",
    "wc -l a && cat b",
  ];
  for (const cmd of allow) assert.equal(await use("exec_command", { cmd }), null, cmd);
  for (const command of [
    "cat a >x",
    "echo a | tee b",
    "cp a b",
    "rm a",
    "sed -i a b",
    'sed -n "1w bad" a',
    "git add .",
    "git diff --output=bad",
    "git log --ext-diff",
    "git grep --open-files-in-pager=x x",
    "find . -delete",
    "find . -exec sh",
    "rg --pre=x a",
    "rg -z foo",
    "ls;sh -c x",
    "cat $(echo file)",
    'cat "$(echo file)"',
    "ls\ntouch x",
    "/tmp/cat abc",
    "cat <(touch x)",
    "cat f | xargs rm",
    "ls & touch z",
    "git -c core.pager=bad log",
    "ls\u0000",
    "cat 'unclosed",
  ])
    assert.equal(readOnly(command), false, command);
  for (const extra of [
    { login: true },
    { tty: true },
    { shell: "/tmp/custom" },
    { additional_permissions: {} },
    { sandbox_permissions: "require_escalated" },
    { sandbox_permissions: "with_additional_permissions" },
    { command: "pwd", cmd: "rm file" },
  ])
    assert.equal(
      (await use("exec_command", { cmd: "pwd", ...extra }))?.hookSpecificOutput.permissionDecision,
      "deny",
    );
  for (const name of [
    up,
    "apply_patch",
    "Edit",
    "write_stdin",
    "spawn_agent",
    "unknown",
    "mcp__other__orchestrator__exit_plan_mode",
  ])
    assert.equal((await use(name))?.hookSpecificOutput.permissionDecision, "deny", name);
  for (const name of ["Read", "update_plan", down, "orchestrator__exit_plan_mode"])
    assert.equal(await use(name), null);
  assert.equal(await use("apply_patch", {}, { session_id: other }), null);
  assert.equal(await stop(), null);
});

test("执行计数跨重启去重，第 31 次拒绝，Stop 只自动交回一次", async (context) => {
  const { origin, use, stop, receipts, restart, counts } = fixture(context);
  origin.set(thread, { phase: "executing" });
  for (let index = 1; index <= 30; index++) {
    const call = { tool_use_id: "call-" + index };
    assert.equal(await use("Write", { content: "private text" }, call), null);
    if (index === 4) assert.equal(await use("Write", {}, call), null);
    if (index === 21) restart();
  }
  const raw = fs.readFileSync(counts, "utf8");
  assert.ok(!raw.includes("private text"));
  assert.equal(JSON.parse(raw)[thread + ":first"].calls.length, 30);
  for (const tool of ["Read", "apply_patch", down])
    assert.equal((await use(tool))?.hookSpecificOutput.permissionDecision, "deny");
  assert.equal(await use(up), null);
  assert.equal(await use("Write", {}, { turn_id: "other" }), null);
  assert.equal((await stop())?.decision, "block");
  restart();
  assert.equal(await stop(true), null);
  assert.equal(origin.get(thread).phase, "handback");
  assert.equal(origin.get(thread).pending.sourceTurn, "first");
  assert.match(origin.get(thread).pending.text, /No completion or verification is assumed/);
  assert.equal(await stop(true), null);
  assert.equal(receipts.length, 1);
  assert.equal(origin.claim(thread, "late"), null);
  assert.ok(origin.claim(thread, "first"));
});

test("插话后只准交回，迟到或取消的 Stop 不消耗重试机会", async (context) => {
  const { origin, use, stop, setTurn, receipts } = fixture(context);
  origin.set(thread, { phase: "review-due" });
  assert.equal((await use("Read"))?.hookSpecificOutput.permissionDecision, "deny");
  assert.equal(await use(up), null);
  setTurn("first", "turn/aborted");
  assert.equal(await stop(), null);
  setTurn("next");
  assert.equal(await stop(true), null);
  setTurn("first");
  assert.equal((await stop(true))?.decision, "block");
  assert.equal(receipts.length, 0);
  origin.set(thread, { phase: "handoff" });
  assert.equal((await use(up))?.hookSpecificOutput.permissionDecision, "deny");
  assert.equal(await stop(true), null);
});

test("升级保留旧计数，计数服务出错时已确认的编排对话暂停，普通对话不受影响", async (context) => {
  const { origin, services, use, stop, counts, restart } = fixture(context);
  origin.set(thread, { phase: "executing" });
  fs.writeFileSync(
    counts,
    JSON.stringify({ [thread + ":first"]: Array.from({ length: 30 }, (_, index) => String(index)) }),
  );
  restart();
  assert.equal((await use("Read"))?.hookSpecificOutput.permissionDecision, "deny");
  services.orchModeReview = null;
  assert.equal((await use("Write"))?.hookSpecificOutput.permissionDecision, "deny");
  assert.equal((await stop())?.decision, "block");
  assert.equal(await use("Write", {}, { session_id: other }), null);
  assert.equal(await use(up), null);
});

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const config = {
  planner: "provider/plan",
  executor: "provider/run",
  plannerEffort: "high",
  executorEffort: "max",
};

function page(origin: any, storage = new Map(), reverse = false) {
  const events = new Map<string, Set<Function>>();
  const interceptors: { handler: Function; order: number }[] = [];
  const cleanup: Function[] = [];
  const alerts: string[] = [];
  const settings = { ...config };
  const picker = {
    model: config.planner,
    models: [{ model: config.planner }, { model: config.executor }],
    onSelectModel: (model: string) => {
      picker.model = model;
      return true;
    },
  };
  function element() {
    const children: any[] = [];
    return {
      children,
      dataset: {},
      isConnected: true,
      style: {},
      parentNode: null,
      textContent: "",
      setAttribute() {},
      removeAttribute() {},
      focus() {},
      remove() {
        this.isConnected = false;
      },
      append(...nodes: any[]) {
        children.push(...nodes);
      },
      get firstElementChild() {
        return children[0];
      },
      get lastElementChild() {
        return children.at(-1);
      },
      getBoundingClientRect: () => ({ width: 250, height: 100, right: 320, top: 200 }),
    };
  }
  const root = {
    ...element(),
    getAttribute: () => "thread",
    querySelector: () => ({ getAttribute: () => thread }),
  };
  let trigger: any;
  const native = {
    ...element(),
    parentNode: root,
    closest: () => root,
    __reactFiber$test: { memoizedProps: picker },
    before(button: any) {
      trigger = button;
      button.parentNode = root;
    },
  };
  const document = {
    head: element(),
    body: element(),
    createElement: element,
    querySelectorAll: (selector: string) => (selector.startsWith("button") ? [native] : []),
  };
  const emit = (name: string, ...args: any[]) => {
    for (const handler of events.get(name) || []) handler(...args);
  };
  const api = new Proxy(
    {},
    {
      get:
        (_, name) =>
        async (...args: any[]) =>
          origin[name](...args),
    },
  );
  const ctx = {
    orchestrator: api,
    config: settings,
    backend: { on() {} },
    sessions: { append: async () => {} },
    call: async () => ({
      scripts: [
        { enabled: true, package: { id: "orchestrator", services: ["orchestrator"], config: settings } },
      ],
    }),
    storage: {
      get: (key: string, fallback: any) => storage.get(key) ?? fallback,
      set: (key: string, value: any) => storage.set(key, value),
      remove: (key: string) => storage.delete(key),
    },
    on(name: string, handler: Function) {
      if (!events.has(name)) events.set(name, new Set());
      events.get(name)!.add(handler);
      return () => events.get(name)!.delete(handler);
    },
    intercept(name: string, handler: Function, { order = 0 } = {}) {
      if (name === "codex/request") interceptors.push({ handler, order });
    },
    onConfigUpdate() {},
    listen() {},
    setInterval() {},
    onScan() {},
    effect: (start: Function) => cleanup.push(start()),
    toast: (text: string) => alerts.push(text),
  };
  const apply = (script: string) =>
    new Function(
      "codexPlus",
      "document",
      "window",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "innerWidth",
      "innerHeight",
      script,
    )(
      { extension: (extension: any) => extension.apply(ctx) },
      document,
      {},
      setImmediate,
      clearImmediate,
      800,
      600,
    );
  const companion = source("orchestrator-mode/renderer.js");
  if (reverse) apply(companion);
  apply(source("orchestrator/engine.js") + "\n" + source("orchestrator/main.js"));
  emit("extension/apply", { id: "orchestrator" });
  if (!reverse) apply(companion);
  const chain = interceptors.sort((left, right) => left.order - right.order);
  const rpc = async (method: string, params: any) => {
    const dispatch = (value: any, index = 0): any =>
      chain[index] ? chain[index].handler(value, (next: any) => dispatch(next, index + 1)) : value;
    return (await dispatch({ method, params })).params;
  };
  const request = async (conversationId: string, model: string, message = "message") => {
    const listeners = [...events.get("agent/request")!];
    const dispatch = (index = 0): any =>
      listeners[index]
        ? listeners[index]({ conversationId, agent: { id: message } }, () => dispatch(index + 1))
        : { model, reasoningEffort: "low" };
    return dispatch();
  };
  const click = { preventDefault() {}, stopPropagation() {} };
  return {
    emit,
    rpc,
    request,
    picker,
    settings,
    alerts,
    storage,
    stage: () => (trigger?.isConnected ? trigger.children[1].textContent : null),
    status: (status: string, turn: string) => emit("agent/status", { sessionId: thread, status, turn }),
    async selectPlanner() {
      trigger.onclick(click);
      document.body.lastElementChild.children[2].onclick(click);
      await settle();
      await settle();
    },
    close() {
      cleanup.reverse().forEach((dispose) => dispose?.());
    },
  };
}

for (const reverse of [false, true])
  test("首条消息精确绑定，保留原版模型与交棒协议，逆序加载=" + reverse, async (context) => {
    const { origin } = fixture(context);
    const client = page(origin, new Map(), reverse);
    context.after(() => client.close());
    await settle();
    const request = await client.request("", "orchestrator", "opening");
    const first = await client.rpc("turn/start", {
      model: request.model,
      clientUserMessageId: "opening",
      collaborationMode: { settings: { model: request.model, reasoning_effort: "low" } },
      additionalDeveloperInstructions: "keep",
    });
    assert.equal(first.model, config.planner);
    assert.equal(first.collaborationMode.settings.reasoning_effort, "high");
    assert.match(first.additionalDeveloperInstructions, /^keep\n\nAn Orchestrator runs/);
    assert.match(first.additionalDeveloperInstructions, /Opening ticket: /);
    assert.match(first.additionalDeveloperInstructions, /Re-plan if:/);
    for (const [sessionId, clientUserMessageId] of [
      [other, "unrelated"],
      [thread, "opening"],
    ])
      client.emit("session/event", { type: "turn/start", data: { clientUserMessageId } }, { sessionId });
    await settle();
    assert.equal(origin.get(thread).phase, "planning");
    assert.equal(origin.get(other), null);
    const automatic = { threadId: thread, model: config.executor, effort: "max", input: [] };
    assert.deepEqual(await client.rpc("turn/start", automatic), automatic);
    const inject = async (role: string, text: string) =>
      (
        await client.rpc("thread/inject_items", {
          threadId: thread,
          items: [{ role, content: [{ type: "input_text", text }] }],
        })
      ).items[0].content[0].text;
    const plan = "Plan mode is off: this turn runs on provider/run.\n<plan>\nverify\n</plan>";
    assert.equal(await inject("user", plan), plan);
    assert.match(await inject("developer", plan), /second is the planning model/);
    assert.match(
      await inject("developer", "[plan review] Plan mode is on:\n<report>\nfailed\n</report>"),
      /Review the execution so far/,
    );
    client.settings.planner = "provider/changed";
    client.settings.plannerEffort = "";
    const follow = await client.request(thread, config.planner);
    assert.equal(follow.model, "provider/changed");
    assert.equal(follow.reasoningEffort, undefined);
    assert.deepEqual(await client.request(other, config.planner), {
      model: config.planner,
      reasoningEffort: "low",
    });
  });

test("迟到的空闲事件不解锁新轮，退出到相同模型后不改用户消息或重建门禁", async (context) => {
  const { origin, use } = fixture(context);
  origin.set(thread, { phase: "executing" });
  const client = page(origin);
  context.after(() => client.close());
  await settle();
  await settle();
  assert.equal(client.stage(), "执行");
  client.status("running", "current");
  client.status("idle", "old");
  await client.selectPlanner();
  assert.equal(origin.get(thread).phase, "executing");
  assert.equal(client.alerts.length, 1);
  client.status("idle", "current");
  await settle();
  client.picker.onSelectModel = () => false;
  await client.selectPlanner();
  assert.ok(origin.get(thread));
  client.picker.onSelectModel = () => true;
  await client.selectPlanner();
  assert.equal(client.stage(), null);
  assert.equal(origin.get(thread), null);
  await client.request(thread, config.planner);
  const resume = { threadId: thread, developerInstructions: "keep", config: { "features.code_mode": false } };
  assert.deepEqual(await client.rpc("thread/resume", resume), resume);
  for (const text of ["实际插话", "[plan review due] 30 invocations of my own text"]) {
    const steer = { threadId: thread, input: [{ type: "text", text }] };
    assert.deepEqual(await client.rpc("turn/steer", steer), steer);
    assert.equal(origin.get(thread), null);
  }
  assert.equal(await use("apply_patch"), null);
  await client.request(thread, "orchestrator");
  assert.equal(origin.get(thread).phase, "planning");
});

test("待复核、交回和复核阶段按会话区分，热重载后清除过期标签", async (context) => {
  context.mock.method(Date, "now", () => 1717680000000);
  const { origin } = fixture(context);
  origin.set(thread, { phase: "executing" });
  const client = page(origin);
  await settle();
  await settle();
  const input = [{ type: "text", text: "用户补充" }];
  const steer = await client.rpc("turn/steer", { threadId: thread, input });
  assert.equal(steer.input[0].text, "用户补充");
  assert.match(steer.input[1].text, /do not act on the message yourself/);
  client.status("running", "run");
  await settle();
  await settle();
  assert.equal(client.stage(), "待复核");
  origin.set(thread, { phase: "handback" });
  client.status("idle", "run");
  await settle();
  await settle();
  assert.equal(client.stage(), "交回复核");
  origin.set(thread, { phase: "planning" });
  client.status("running", "review");
  await settle();
  await settle();
  assert.equal(client.stage(), "复核");
  client.close();
  assert.equal(client.stage(), null);
  const reloaded = page(origin, client.storage);
  context.after(() => reloaded.close());
  await settle();
  await settle();
  assert.equal(reloaded.stage(), "复核");
  reloaded.status("idle", "review");
  await settle();
  await settle();
  assert.equal(reloaded.stage(), "规划");
});

test("普通会话引用协议说明时不添加角色指令、不改模型或绑定首轮", async context => {
  const { origin } = fixture(context);
  const client = page(origin);
  context.after(() => client.close());
  await settle();
  const note = "An Orchestrator runs this conversation. Example: Opening ticket: 123";
  for (const method of ["thread/start", "turn/start", "thread/resume"]) {
    const input = { model: config.planner, developerInstructions: note, clientUserMessageId: "sample" };
    assert.deepEqual(await client.rpc(method, input), input);
  }
  const injection = { threadId: other, items: [{ role: "developer", content: [{ type: "input_text", text: note }] }] };
  assert.deepEqual(await client.rpc("thread/inject_items", injection), injection);
  client.emit("session/event", { type: "turn/start", data: { clientUserMessageId: "sample" } }, { sessionId: other });
  await settle();
  assert.equal(origin.get(other), null);
});

test("计数文件结构损坏不能静默清空，首次运行可创建独立数据目录", async context => {
  const { counts, restart } = fixture(context);
  for (const data of [[], { sample: { calls: [1] } }, { sample: { calls: [], requested: "false" } }]) {
    fs.writeFileSync(counts, JSON.stringify(data));
    assert.throws(restart, /review-counts/);
    assert.equal(fs.readFileSync(counts, "utf8"), JSON.stringify(data));
  }
  let counter: any;
  review({ dataDir: path.join(path.dirname(counts), "fresh"), provide: (_: string, api: any) => { counter = api; } });
  for (let i = 0; i < 260; i++) counter.check({ id: thread, turn: "turn-" + i, call: "call" });
  const saved = JSON.parse(fs.readFileSync(path.join(path.dirname(counts), "fresh", "review-counts.json"), "utf8"));
  assert.equal(Object.keys(saved).length, 256);
  assert.ok(!saved[thread + ":turn-0"]);
  assert.deepEqual(saved[thread + ":turn-259"].calls, ["call"]);
});

test("会话日志尚未刷新时，旧轮 Stop 不能替新轮消耗复核机会", async context => {
  const { origin, stop, counts } = fixture(context);
  origin.set(thread, { phase: "review-due", executionTurn: "second" });
  assert.equal(await stop(), null);
  assert.equal(await stop(true), null);
  assert.equal(origin.get(thread).phase, "review-due");
  assert.equal(fs.existsSync(counts), false);
});
