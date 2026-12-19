// 用量状态栏改成了官方拓展包（extensions/usage-statusline）。
// 这里按拓展内核加载包的方式（各 renderer 文件拼进同一作用域）把包放进沙箱，给一个最小的 codexPlus / ctx，
// 验证只经公开接口工作：插槽、服务、清单里声明的路由，以及停用时撤干净。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const packageSource = (dir: string, files: string[]) =>
  files.map((file) => readFileSync(new URL(`../extensions/${dir}/${file}`, import.meta.url), "utf8")).join("\n");

function environment() {
  const styles = new Map<string, { id: string; dataset: Record<string, string>; remove(): void }>();
  const timers = new Map<number, () => void>();
  let timerId = 0;
  const schedule = (handler: () => void) => { timers.set(++timerId, handler); return timerId; };
  const clear = (id: number) => { timers.delete(id); };
  const document = {
    hidden: false,
    head: { appendChild: (node: any) => styles.set(node.id, node) },
    body: {},
    getElementById: (id: string) => styles.get(id) || null,
    createElement: (tag: string) => {
      const node: any = { tag, id: "", dataset: {}, textContent: "", remove: () => styles.delete(node.id) };
      return node;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  class FakeMutationObserver {
    observed = false;
    observe() { this.observed = true; }
    disconnect() { this.observed = false; }
  }
  // 旧版注入（拆包前）留在页面里的内置运行时：拓展包装上时要先停掉它们。
  const legacyDisposed: string[] = [];
  const window = {
    setTimeout: schedule, setInterval: schedule, clearInterval: clear, clearTimeout: clear,
    __codexPlusUsageStatusLineRuntime: { dispose: () => legacyDisposed.push("usage") },
  };
  return { document, window, styles, timers, FakeMutationObserver, clear, legacyDisposed };
}

/** 一个最小的拓展实例：只有这两个包会用到的 ctx 接口；dispose 按登记逆序撤销。 */
function harness(dir: string, files: string[], exportNames: string[], callImpl: (route: string, payload: unknown, options?: unknown) => Promise<unknown>) {
  const env = environment();
  const calls: Array<{ route: string; payload: unknown; options?: unknown }> = [];
  const slots: Array<{ slot: string; render: (args: { container: unknown }) => (() => void) | void }> = [];
  const services = new Map<string, any>();
  const disposers: Array<() => void> = [];
  const listeners = new Map<string, Array<(...args: any[]) => void>>();
  const scans: Array<() => void> = [];
  const ctx = {
    call: (route: string, payload: unknown, options?: unknown) => {
      calls.push({ route, payload, options });
      return callImpl(route, payload, options);
    },
    registerSlot: (definition: any) => { slots.push(definition); },
    effect: (fn: () => (() => void) | void) => { const dispose = fn(); if (typeof dispose === "function") disposers.push(dispose); },
    provide: (name: string, value: unknown) => { services.set(name, value); disposers.push(() => services.delete(name)); },
    on: (event: string, handler: (...args: any[]) => void) => {
      const handlers = listeners.get(event) || [];
      handlers.push(handler);
      listeners.set(event, handlers);
      return () => {
        const current = listeners.get(event) || [];
        listeners.set(event, current.filter((item) => item !== handler));
      };
    },
    onScan: (handler: () => void) => {
      scans.push(handler);
      return () => {
        const index = scans.indexOf(handler);
        if (index >= 0) scans.splice(index, 1);
      };
    },
  };
  const codexPlus = {
    extension: (definition: ((value: typeof ctx) => void) | { apply: (value: typeof ctx) => void }) =>
      (typeof definition === "function" ? definition(ctx) : definition.apply(ctx)),
    currentSession: () => ({ id: "thread-current-1" }),
    currentSessionId: () => "thread-current-1",
  };
  const scope = new Function(
    "codexPlus", "document", "window", "navigator", "MutationObserver", "clearTimeout", "Element", "requestAnimationFrame", "cancelAnimationFrame",
    `${packageSource(dir, files)}\nreturn { ${exportNames.join(", ")} };`,
  )(codexPlus, env.document, env.window, { language: "zh-CN" }, env.FakeMutationObserver, env.clear, class {}, env.window.setTimeout, env.clear);
  const dispose = () => disposers.splice(0).reverse().forEach((fn) => fn());
  return { ...env, calls, slots, services, listeners, scans, scope, dispose };
}

test("用量状态栏：经 composer.below 插槽挂载、提供 codexpp.usage，取数只走清单里的只读路由", async () => {
  const live = { status: "ok", events: [] };
  const h = harness("usage-statusline", ["statusline.js", "main.js"], ["codexPlusUsageState", "codexPlusUsageHost"], async () => live);
  assert.deepEqual(h.slots.map((slot) => slot.slot), ["composer.below"]);
  assert.equal(h.scope.codexPlusUsageState.running, true, "拓展装上即开始");
  assert.deepEqual(h.legacyDisposed, ["usage"], "先停掉旧版注入里的内置用量状态栏");
  assert.deepEqual([...h.listeners.keys()].sort(), ["agent/status", "codex/item/agentMessage/delta", "codex/turn/completed", "codex/turn/started"]);
  assert.equal(h.scans.length, 1, "消息节点重建时只走公开的轻量扫描");
  assert.ok(h.styles.has("codex-plus-usage-statusline-style"));
  assert.equal(h.styles.get("codex-plus-usage-statusline-style")!.dataset.codexPlusExt, "usage-statusline", "插入的节点带归属标记");

  // 后端调用、诊断、当前会话都走公开接口。
  await h.scope.codexPlusUsageHost.call("/thread-usage-live", { session_id: "t1" });
  await h.scope.codexPlusUsageHost.diagnose("usage_statusline_probe", { a: 1 });
  assert.deepEqual(h.calls.map((item) => item.route), ["/thread-usage-live", "/diagnostics/log"]);
  assert.deepEqual(h.calls[1].payload, { event: "usage_statusline_probe", detail: { a: 1 } });
  assert.equal(h.scope.codexPlusUsageHost.legacySessionId(), "thread-current-1");

  // 插槽容器登记后状态栏放进去；撤销时移出。
  const container = {};
  const cleanup = h.slots[0].render({ container });
  assert.ok(h.scope.codexPlusUsageState.slotHosts.has(container));
  (cleanup as () => void)();
  assert.equal(h.scope.codexPlusUsageState.slotHosts.size, 0);

  // 服务：默认取当前会话，读的是状态栏缓存的事件。
  const usage = h.services.get("codexpp.usage");
  assert.equal(usage.cached(), null);
  h.scope.codexPlusUsageState.cache.set("thread-current-1", [{ t: new Date().toISOString(), total_tokens: 500, context_window: 1000 }]);
  assert.equal(usage.cached().context, 50);
  assert.equal(usage.cached("other"), null);

  // 停用：停掉轮询、摘掉样式、撤回服务。
  h.dispose();
  assert.equal(h.scope.codexPlusUsageState.running, false);
  assert.equal(h.scope.codexPlusUsageState.timer, 0);
  assert.equal(h.styles.size, 0);
  assert.equal(h.services.has("codexpp.usage"), false);
  assert.equal([...h.listeners.values()].reduce((sum, list) => sum + list.length, 0), 0);
  assert.equal(h.scans.length, 0);
});

test("状态栏只用 Codex 计时，首字和首 token 分开，压缩后的上下文单独显示", () => {
  const h = harness("usage-statusline", ["statusline.js", "main.js"],
    ["codexPlusUsageState", "codexPlusUsageHost", "codexPlusUsageRender", "codexPlusUsageSnapshot"], async () => ({}));
  const { codexPlusUsageState: state, codexPlusUsageHost: host, codexPlusUsageRender: render,
    codexPlusUsageSnapshot: snapshot } = h.scope;
  const threadId = "thread-current-1";
  const turnId = "turn-one";
  const notify = (method: string, params: any) => h.listeners.get("codex/" + method)![0]({threadId, ...params});
  const field = () => ({item:{dataset:{}, setAttribute() {}}, value:{textContent:""}});
  const parts = {auto:{}, speed:field(), ttft:field(), cache:field(), heat:field(), context:field()};
  state.parts = parts;
  state.node = {isConnected:true, dataset:{}, setAttribute() {}, remove() {}};
  host.autoPrefs = () => null;
  notify("turn/started", {turn:{id:turnId}});
  notify("item/agentMessage/delta", {turnId:"old", delta:"x"});
  assert.equal(host.timing(threadId).firstTextMs, undefined);
  notify("item/agentMessage/delta", {turnId, delta:"x"});
  const timing = host.timing(threadId);
  render(snapshot({threadId, timing, events:[]}));
  assert.match(parts.ttft.value.textContent, /首字 ≈/);
  const summary = {threadId, turnId, input:352636, cached:352397, output:2101, elapsedMs:53624,
    compacted:true, lastRequestAt:new Date().toISOString()};
  const events = [{turn_id:turnId, input_tokens:0, output_tokens:0, total_tokens:30421, context_window:828400}];
  render(snapshot({threadId, summary, events}));
  assert.equal(parts.speed.value.textContent, "吞吐 ≈39 tok/s");
  assert.equal(parts.ttft.value.textContent, "首 token --");
  assert.equal(parts.cache.value.textContent, "压缩轮命中 99.9%");
  assert.equal(parts.heat.value.textContent, "预计热");
  assert.equal(parts.context.value.textContent, "4%");
  render(snapshot({threadId, events, timing, summary:{...summary, firstTokenMs:9380, textRate:55}}));
  assert.equal(parts.ttft.value.textContent, "首 token 9.4s");
  assert.equal(parts.speed.value.textContent, "≈55 tok/s");
  h.dispose();
  assert.equal(host.timing(threadId), null);
});

test("用量状态栏包不申请代理日志权限，后台和页面均不读取第三方日志", () => {
  const manifest = JSON.parse(packageSource("usage-statusline", ["codexpp.json"]));
  assert.deepEqual(manifest.permissions.routes, ["/thread-usage-live", "/thread-usage-history", "/diagnostics/log"]);
  const source = packageSource("usage-statusline", [...manifest.renderer, manifest.backend.script]);
  assert.doesNotMatch(source, /request-log|magpie|usage\.jsonl|\bfetch\s*\(/i);
});

test("状态栏连续扫描只排一帧，停用后不再读取布局", () => {
  const h = harness("usage-statusline", ["statusline.js", "main.js"], [], async () => ({}));
  const before = h.timers.size;
  for (let i = 0; i < 12; i++) h.scans[0]();
  assert.equal(h.timers.size, before + 1);
  h.dispose();
  assert.equal(h.timers.size, 0);
});
