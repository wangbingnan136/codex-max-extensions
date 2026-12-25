// 闪电加速官方拓展包（extensions/relay-fast）单元测试：
// 验证GPT 系列模型可配置默认 Fast、排除带 gpt 渠道名的非 GPT 模型、对话中途中断切到非 GPT 模型时
// 闪电按钮 0ms 立即隐藏并主动清掉会话粘性 serviceTier，以及套餐不支持 Ultrafast 时自动降级为 Fast。
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const { patchCatalogPayload, parseCodexConfigSummary, syncRelayFastCatalog, cleanupRelayFastCatalog } = (await import(
  new URL("../extensions/relay-fast/lib/catalog-sync.mjs", import.meta.url).href
)) as {
  patchCatalogPayload: (payload: any, options?: Record<string, unknown>) => { changed: boolean; patchedModels: string[] };
  parseCodexConfigSummary: (tomlText: string) => { isRelay: boolean; modelProvider: string; model: string; modelCatalogJson: string };
  syncRelayFastCatalog: (options?: Record<string, unknown>) => { ok: boolean; isRelay: boolean; patchedModels: string[]; catalogPath: string };
  cleanupRelayFastCatalog: (options?: Record<string, unknown>) => { ok: boolean; removed: string[]; kept: string[]; changed?: boolean; reason?: string };
};

const manifest = JSON.parse(
  fs.readFileSync(new URL("../extensions/relay-fast/codexpp.json", import.meta.url), "utf8"),
);
const engineSource = fs.readFileSync(
  new URL("../extensions/relay-fast/engine.js", import.meta.url),
  "utf8",
);
const mainSource = fs.readFileSync(
  new URL("../extensions/relay-fast/main.js", import.meta.url),
  "utf8",
);

function fakeNode(tag = "div") {
  const observers = new Set<() => void>();
  const node: any = {
    tag,
    style: {},
    dataset: {},
    attributes: {} as Record<string, string>,
    handlers: {} as Record<string, Function>,
    className: "",
    title: "",
    type: "",
    innerHTML: "",
    children: [] as any[],
    parentElement: null,
    isConnected: true,
    __observers: observers,
    appendChild(child: any) {
      node.children.push(child);
      child.parentElement = node;
      return child;
    },
    setAttribute(name: string, value: string) {
      node.attributes[name] = value;
      for (const notify of [...observers]) notify();
    },
    getAttribute(name: string) {
      return Object.hasOwn(node.attributes, name) ? node.attributes[name] : null;
    },
    addEventListener(name: string, handler: Function) {
      node.handlers[name] = handler;
    },
    remove() {},
    closest() {
      return node.parentElement;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
  let text = "";
  Object.defineProperty(node, "textContent", {
    configurable: true,
    get: () => text || node.children.map((c: any) => c.textContent || "").join(""),
    set: (value: string) => {
      text = value;
      if (value === "") node.children.length = 0;
      for (const notify of [...observers]) notify();
    },
  });
  return node;
}

function createHarness({
  isRelay = true,
  provider = "magpie",
  catalogModel = "codex-aeon/gpt-6.2-sol",
  buttonLabel = "GPT-6.2 Sol 高",
  config = {},
  initialStorage = {},
}: {
  isRelay?: boolean;
  provider?: string;
  catalogModel?: string;
  buttonLabel?: string;
  config?: Record<string, unknown>;
  initialStorage?: Record<string, unknown>;
} = {}) {
  const store = new Map<string, unknown>(Object.entries(initialStorage));
  const intercepts = new Map<string, Function>();
  const listeners = new Map<string, Function[]>();
  const slots = new Map<string, { render: Function; container: any; cleanup?: (() => void) | void }>();
  const toasts: string[] = [];
  const startedTurns: Array<{ id: string; input: any[]; options: Record<string, unknown> }> = [];
  let sessionId = "local:01a25bb7-1111-7222-8333-444455556666";

  const modelButtons: any[] = [];
  const composerRoots: any[] = [];
  const anchors: any[] = [];
  const captures = new Map<string, Function[]>();
  const composerEntries: Array<{ render: Function; container: any; cleanup?: (() => void) | void }> = [];
  const makeComposer = (id: string, label: string, placement = "thread") => {
    const modelButton = fakeNode("button");
    modelButton.textContent = label;
    modelButton.getBoundingClientRect = () => ({ width: 220, height: 28 });
    modelButtons.push(modelButton);
    const root = fakeNode("main");
    root.setAttribute("data-codex-composer-root", "true");
    root.setAttribute("data-composer-placement", placement);
    const identity = fakeNode("div");
    identity.setAttribute("data-above-composer-conversation-id", id);
    root.appendChild(identity);
    root.querySelector = (sel: string) => sel === "[data-above-composer-conversation-id]" ? identity
      : sel === '[data-composer-navigation-target="reasoning"]' ? modelButton : null;
    root.querySelectorAll = (sel: string) => sel === "[data-codex-composer-root]" ? [root] : [];
    composerRoots.push(root);
    const composerRow = fakeNode("div");
    composerRow.parentElement = root;
    composerRow.querySelector = (sel: string) =>
      sel === '[data-composer-navigation-target="reasoning"]' ? modelButton : null;
    composerRow.querySelectorAll = () => [];
    composerRow.closest = (sel: string) => sel === "div.flex" ? composerRow : root;
    modelButton.parentElement = composerRow;
    const container = fakeNode("div");
    container.parentElement = composerRow;
    container.closest = (sel: string) => sel === "[data-codex-composer-root]" ? root : composerRow.closest(sel);
    return { root, modelButton, composerRow, container };
  };
  const primary = makeComposer("local:01a25bb7-1111-7222-8333-444455556666", buttonLabel);
  const modelButton = primary.modelButton;
  const composerRow = primary.composerRow;

  class FakeMutationObserver {
    cb: () => void;
    targets: any[] = [];
    constructor(cb: () => void) {
      this.cb = cb;
    }
    observe(target: any) {
      if (target?.__observers) {
        target.__observers.add(this.cb);
        this.targets.push(target);
      }
    }
    disconnect() {
      for (const t of this.targets) t.__observers?.delete(this.cb);
      this.targets = [];
    }
  }

  const document = {
    head: { appendChild: () => {} },
    activeElement: null as any,
    getElementById: () => null,
    createElement: (tag: string) => fakeNode(tag),
    querySelectorAll: (sel: string) => sel === '[data-composer-navigation-target="reasoning"]'
      ? modelButtons : sel === "[data-codex-composer-root]" ? composerRoots
      : sel === "[data-local-conversation-user-anchor]" ? anchors : [],
  };

  const ctx = {
    config: {
      defaultTier: manifest.config.defaultTier.default,
      autoDowngradeToFast: true,
      modelPattern: manifest.config.modelPattern.default,
      ...config,
    },
    storage: {
      get: (key: string, fallback?: unknown) => (store.has(key) ? structuredClone(store.get(key)) : fallback),
      set: (key: string, value: unknown) => {
        store.set(key, structuredClone(value));
      },
      remove: (key: string) => store.delete(key),
      keys: () => [...store.keys()],
    },
    sessions: {
      async startTurn(id: string, input: any[], options: Record<string, unknown> = {}) {
        startedTurns.push({ id, input, options });
        return { id: "turn-retry-1", status: "inProgress" };
      },
    },
    backend: {
      call: async (method: string) => {
        if (method === "sync") {
          return { isRelay, modelProvider: provider, model: catalogModel, patchedModels: [] };
        }
        return {};
      },
      on: () => () => {},
    },
    call: async (route: string) => {
      if (route === "/model-catalog/public") {
        return {
          model: catalogModel,
          default_model: catalogModel,
          model_provider: provider,
          provider_name: provider,
          models: [
            "codex-aeon/gpt-6.2-sol",
            "auto/gpt-6.2-sol",
            "group/deepseek-v4.1-flash",
            "gpt-relay/claude-sonnet-4-5",
          ],
          modelMetadata: {
            "codex-aeon/gpt-6.2-sol": { displayName: "GPT-6.2 Sol" },
            "auto/gpt-6.2-sol": { displayName: "Auto GPT-6.2 Sol" },
            "group/deepseek-v4.1-flash": { displayName: "Deepseek-V4.1-Flash · routing group" },
            "gpt-relay/claude-sonnet-4-5": { displayName: "Claude Sonnet 4.5" },
          },
        };
      }
      return {};
    },
    currentSessionId: () => sessionId,
    effect: (fn: Function) => {
      fn();
      return () => {};
    },
    listen: (_target: any, name: string, fn: Function) => {
      const list = captures.get(name) || [];
      list.push(fn);
      captures.set(name, list);
      return () => {};
    },
    registerSlot: (def: any) => {
      const container = primary.container;
      const entry: { render: Function; container: any; cleanup?: (() => void) | void } = { render: def.render, container };
      slots.set(def.slot, entry);
      if (def.slot === "composer.model") composerEntries.push(entry);
      const refresh = () => composerEntries.forEach(item => {
        if (typeof item.cleanup === "function") item.cleanup();
        item.cleanup = item.render({ container: item.container, slot: def.slot });
      });
      if (def.slot !== "composer.model") entry.cleanup = def.render({ container, slot: def.slot });
      else { entry.render = def.render; refresh(); }
      return Object.assign(() => {
        if (typeof entry.cleanup === "function") entry.cleanup();
      }, { refresh });
    },
    onScan: (fn: Function) => {
      captures.set("scan", [fn]);
      return Object.assign(() => {}, { run: fn });
    },
    intercept: (name: string, fn: Function) => {
      intercepts.set(name, fn);
      return () => {};
    },
    on: (event: string, fn: Function) => {
      const list = listeners.get(event) || [];
      list.push(fn);
      listeners.set(event, list);
      return () => {};
    },
    onConfigUpdate: () => () => {},
    toast: (msg: string) => {
      toasts.push(msg);
      return { ok: true };
    },
  };

  new Function("codexPlus", "document", "MutationObserver", `${engineSource}\n${mainSource}`)(
    {
      extension: (def: any) => def.apply(ctx),
    },
    document,
    FakeMutationObserver,
  );

  const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

  return {
    ctx,
    listeners,
    store,
    slots,
    toasts,
    startedTurns,
    modelButton,
    composerRow,
    primary,
    anchors,
    fire(name: string, event: any = {}) {
      for (const fn of captures.get(name) || []) fn(event);
    },
    addComposer(id: string, label = "GPT-6.2 Sol 高", placement = "thread") {
      const composer = makeComposer(id, label, placement);
      const entry = { render: slots.get("composer.model")!.render, container: composer.container, cleanup: undefined as any };
      composerEntries.push(entry);
      entry.cleanup = entry.render({ container: entry.container, slot: "composer.model" });
      return { ...composer, entry };
    },
    refreshComposers() { composerEntries.forEach(item => {
      if (typeof item.cleanup === "function") item.cleanup();
      item.cleanup = item.render({ container: item.container, slot: "composer.model" });
    }); },
    setSessionId(id: string) {
      sessionId = id;
    },
    runRequest(method: string, params: Record<string, unknown>) {
      const fn = intercepts.get("codex/request");
      assert.ok(fn, "codex/request interceptor registered");
      let out: any;
      fn({ method, params }, (nextValue: any) => {
        out = nextValue;
        return nextValue;
      });
      return out.params;
    },
    emitActivityError(text: string, id = `turn-error-${Date.now()}`) {
      const act = slots.get("activity.after");
      assert.ok(act, "activity.after slot registered");
      act.render({ container: act.container, kind: "error", itemIds: [id], text });
    },
    emitCodexError(text: string, threadId = "") {
      for (const cb of listeners.get("codex/error") || []) cb({ threadId, error: { message: text } });
    },
    emitSessionEvent(event: Record<string, unknown>, sessionId: string) {
      for (const cb of listeners.get("session/event") || []) cb(event, { sessionId });
    },
    settle,
  };
}

test("闪电加速目录同步：只给真正的 GPT 系列模型补齐加速档位，即使渠道前缀带 gpt 也不会误伤非 GPT 模型", () => {
  const catalog = {
    models: [
      {
        slug: "any-weird-relay/gpt-5.4-turbo",
        base_instructions: "sys",
        service_tiers: [],
      },
      {
        slug: "gpt-relay/deepseek-v4.1-flash",
        base_instructions: "sys",
        service_tiers: [],
      },
      {
        slug: "chatgpt-proxy/claude-sonnet-4-5",
        base_instructions: "sys",
        service_tiers: [],
      },
      {
        slug: "local-ollama/7.0-instruct",
        base_instructions: "sys",
        service_tiers: [],
      },
    ],
  };

  const first = patchCatalogPayload(catalog);
  assert.equal(first.changed, true);
  assert.deepEqual(first.patchedModels, ["any-weird-relay/gpt-5.4-turbo"]);
  assert.deepEqual(
    catalog.models[0].service_tiers.map((t: any) => t.id),
    ["priority", "ultrafast"],
  );
  assert.deepEqual(catalog.models[1].service_tiers, []);
  assert.deepEqual(catalog.models[2].service_tiers, []);
  assert.deepEqual(catalog.models[3].service_tiers, []);

  const second = patchCatalogPayload(catalog);
  assert.equal(second.changed, false);
});

test("旧的全局点击不再开遍所有对话，主聊、侧聊和切换后的按钮跟随各自 ID", async () => {
  const h = createHarness({ initialStorage: { manualOverride: true, desiredTier: "ultrafast" } });
  await h.settle();
  const a = h.primary;
  const b = h.addComposer("local:thread-b", "6.3 Astra · 鹊桥 极高");
  const id = h.ctx.currentSessionId().slice(6);
  const click = (button: any) => button.handlers.click({ preventDefault() {}, stopPropagation() {} });
  const tier = (threadId: string) => h.runRequest("turn/start", { threadId, input: [] }).serviceTier;
  assert.equal(a.container.children[0].dataset.tier, "off");
  assert.equal(b.container.children[0].dataset.tier, "off");
  click(a.container.children[0]);
  assert.equal(tier(id), "priority");
  assert.equal(tier("thread-b"), undefined);
  assert.equal(b.container.children[0].dataset.tier, "off");
  for (const method of ["thread/start", "turn/start"]) {
    assert.equal(h.runRequest(method, { model: "gpt-6.3-astra", input: [] }).serviceTier, undefined);
  }
  const stale = a.container.children[0];
  a.root.children[0].setAttribute("data-above-composer-conversation-id", "thread-c");
  click(stale);
  h.refreshComposers();
  assert.equal(a.container.children[0].dataset.tier, "off");
  assert.equal(tier(id), "priority");
  assert.equal(tier("thread-c"), undefined);
  assert.equal(h.addComposer("").container.children.length, 0);
  assert.equal(h.addComposer("local:client-new-thread:temp").container.children[0].dataset.tier, "off");
  assert.equal(h.store.get("desiredTier"), "ultrafast", "不改写旧值");
});

const astraLabel = "6.3 Astra · OpenAI 极高";
const opening = (clientUserMessageId: string) => ({
  clientUserMessageId, cwd: "/work", workspaceRoots: ["/work"], input: [{ type: "text", text: "hello" }],
  collaborationMode: { settings: { model: "openai/gpt-6.3-astra" } },
  serviceTier: null, serviceTierForTurn: "default",
});
function toggle(composer: any) {
  composer.container.children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
}

test("新对话首页能选 Fast，首条消息直接申请，只有匹配消息编号的会话继承", async () => {
  const h = createHarness();
  await h.settle();
  const home = h.addComposer("", astraLabel, "home");
  assert.equal(home.container.children.length, 1);
  assert.equal(home.container.children[0].dataset.tier, "off");
  toggle(home);
  h.refreshComposers();
  assert.equal(home.container.children[0].dataset.tier, "fast");
  assert.equal(h.primary.container.children[0].dataset.tier, "off");
  const params = opening("first");
  assert.deepEqual(h.runRequest("turn/start", params), { ...params, serviceTier: "priority", serviceTierForTurn: "priority" });
  assert.equal(h.runRequest("turn/start", params).serviceTier, "priority", "同一消息的重复候选保持原档位");
  h.emitSessionEvent({ type: "turn/start", data: { clientUserMessageId: "other" } }, "local:other");
  assert.equal(h.store.has("tier:other"), false);
  assert.equal([...h.store.keys()].some(key => /^(tier|injected):/.test(key)), false);
  h.emitSessionEvent({ type: "turn/start", data: { clientUserMessageId: "first", turn: "t" } }, "local:new");
  assert.equal(h.addComposer("local:new", astraLabel).container.children[0].dataset.tier, "fast");
  assert.equal(h.runRequest("turn/start", { threadId: "new", model: "gpt-6.3-astra" }).serviceTier, "priority");
  assert.equal(h.runRequest("turn/start", { threadId: "new", model: "deepseek-v4" }).serviceTier, "default");
  assert.equal(h.addComposer("", astraLabel, "home").container.children[0].dataset.tier, "off");
});

test("新对话草稿相互隔离，临时编号不落盘，缺少归属的请求、侧聊及非 GPT 原样通过", () => {
  const h = createHarness();
  const a = h.addComposer("local:client-new-thread:a", astraLabel);
  const b = h.addComposer("local:client-new-thread:b", astraLabel, "home");
  toggle(a);
  toggle(b);
  toggle(b);
  assert.equal(a.container.children[0].dataset.tier, "fast");
  assert.equal(b.container.children[0].dataset.tier, "ultrafast");
  for (const params of [opening("ambiguous"), { ...opening("side"), sideConversation: {} },
    { ...opening("wrong"), clientThreadId: "client-new-thread:c" }]) {
    assert.equal(h.runRequest("turn/start", params), params);
  }
  const params = { ...opening("b"), conversationId: "local:client-new-thread:b" };
  assert.equal(h.runRequest("thread/start", params), params);
  assert.equal(h.runRequest("turn/start", params).serviceTier, "ultrafast");
  const other = { ...opening("nongpt"), clientThreadId: "client-new-thread:a", collaborationMode: { settings: { model: "deepseek-v4" } } };
  assert.equal(h.runRequest("turn/start", other), other);
  assert.equal([...h.store.keys()].some(key => key.includes("client-new-thread")), false);
  a.modelButton.textContent = "Claude Sonnet 4.5";
  assert.equal(a.container.children.length, 0);
  a.modelButton.textContent = astraLabel;
  assert.equal(a.container.children.length, 1);
});

test("新对话发送后首页已卸载仍能按消息编号接续，旧会话和原生速度按钮不受影响", () => {
  const h = createHarness();
  const home = h.addComposer("local:stale", astraLabel, "home");
  toggle(home);
  h.fire("keydown", { key: "Enter", target: { closest: () => home.root } });
  home.root.isConnected = false;
  const existing = { threadId: "stale", model: "gpt-6.3-astra" };
  assert.equal(h.runRequest("turn/start", existing), existing);
  const side = { ...opening("side"), sideConversation: {} };
  assert.equal(h.runRequest("turn/start", side), side);
  const first = opening("first");
  assert.equal(h.runRequest("turn/start", first).serviceTier, "priority");
  h.anchors.push({ __reactFiber$mock: { memoizedProps: { conversationId: "local:created", mcpTurn: { params: first } } } });
  h.fire("scan");
  assert.equal(h.store.get("tier:created"), "fast");
  assert.equal(h.store.has("tier:stale"), false);
  const next = h.addComposer("", astraLabel, "home");
  toggle(next);
  next.composerRow.querySelectorAll = () => [{ getAttribute: (k: string) => k === "data-composer-navigation-target" ? "speed" : null }];
  h.refreshComposers();
  assert.equal(next.container.children.length, 0);
  const native = { ...opening("native"), serviceTier: "default" };
  assert.equal(h.runRequest("turn/start", native), native);
});

test("新对话 Ultra 仅在消息与会话配对后降档，重发不带建会话字段", async () => {
  const h = createHarness();
  await h.settle();
  const home = h.addComposer("", astraLabel, "home");
  toggle(home);
  toggle(home);
  const request = { ...opening("ultra"), effort: "high", outputSchema: { type: "object" } };
  assert.equal(h.runRequest("turn/start", request).serviceTier, "ultrafast");
  const error = "service_tier ultrafast is not supported on your ChatGPT Pro plan";
  h.emitCodexError(error, "B");
  h.emitSessionEvent({ type: "turn/start", data: { clientUserMessageId: "ultra", turn: "t1" } }, "local:A");
  h.emitCodexError(error, "B");
  h.emitCodexError(error, "A");
  h.emitCodexError(error, "A");
  await h.settle();
  assert.equal(h.startedTurns.length, 1);
  const retry = h.startedTurns[0];
  assert.equal(retry.id, "A");
  assert.deepEqual(retry.input, request.input);
  assert.equal(retry.options.serviceTier, "priority");
  assert.equal(retry.options.serviceTierForTurn, "priority");
  assert.equal(retry.options.effort, "high");
  assert.deepEqual(retry.options.outputSchema, request.outputSchema);
  assert.deepEqual(retry.options.collaborationMode, request.collaborationMode);
  for (const name of ["workspaceRoots", "cwd", "clientUserMessageId", "turnId"]) assert.ok(!(name in retry.options));
});

test("新对话可单独关闭默认 Fast，迟到的首轮绑定不能覆盖正式会话的新选择", () => {
  const h = createHarness({ config: { defaultTier: "fast" } });
  const home = h.addComposer("", astraLabel, "home");
  toggle(home);
  toggle(home);
  const off = opening("off");
  assert.equal(h.runRequest("turn/start", off), off);
  h.emitSessionEvent({ type: "turn/start", data: { clientUserMessageId: "off" } }, "local:A");
  assert.equal(h.store.get("tier:A"), "off");
  assert.equal(h.store.has("injected:A"), false);
  assert.equal(h.runRequest("turn/start", opening("late")).serviceTier, "priority");
  const created = h.addComposer("local:B", astraLabel);
  toggle(created);
  toggle(created);
  h.emitSessionEvent({ type: "turn/start", data: { clientUserMessageId: "late" } }, "local:B");
  assert.equal(h.store.get("tier:B"), "off");
  assert.equal(h.runRequest("turn/start", { threadId: "B", model: "gpt-6.3-astra" }).serviceTier, "default");
});

test("关闭当前会话后即使热重载也清掉原有加速，未操作的会话保持原样", () => {
  const h = createHarness();
  const threadId = h.ctx.currentSessionId().slice(6);
  const click = () => h.primary.container.children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  click();
  assert.equal(h.runRequest("turn/start", { threadId, input: [] }).serviceTier, "priority");
  click();
  click();
  const reload = createHarness({ initialStorage: Object.fromEntries(h.store) });
  const params = { conversationId: "local:" + threadId, model: "gpt-6.3-astra", input: [] };
  assert.equal(reload.runRequest("turn/start", params).serviceTier, "default");
  const other = { ...params, conversationId: "other" };
  assert.equal(reload.runRequest("turn/start", other), other);
});

test("并排对话拒绝无归属的错误，只重发标明会话的那一轮", async () => {
  const h = createHarness({ config: { defaultTier: "ultrafast" } });
  const id = h.ctx.currentSessionId().slice(6);
  h.addComposer("B");
  for (const threadId of [id, "B"]) {
    h.runRequest("turn/start", { threadId, model: "gpt-6.3-astra", input: [{ type: "text", text: threadId }] });
  }
  const text = "service_tier ultrafast is not supported on your ChatGPT Pro plan";
  h.emitActivityError(text);
  assert.equal(h.startedTurns.length, 0);
  const owner = fakeNode();
  owner.setAttribute("data-response-annotation-conversation", "local:B");
  const container = { closest: (sel: string) => sel.includes("annotation-conversation") ? owner : null };
  h.slots.get("activity.after")!.render({ container, kind: "error", text, itemIds: ["turn-error-B"] });
  await h.settle();
  assert.deepEqual(h.startedTurns.map(t => [t.id, t.input[0].text]), [["B", "B"]]);
});

test("同一渠道下 A 的 Ultra 被拒或出现原生速度控件不会改变 B", async () => {
  const h = createHarness({ config: { defaultTier: "ultrafast" } });
  await h.settle();
  const a = h.primary;
  const b = h.addComposer("B");
  const id = h.ctx.currentSessionId().slice(6);
  const send = (threadId: string) => h.runRequest("turn/start", { threadId, model: "codex-aeon/gpt-6.2-sol", input: [{ type: "text", text: threadId }] });
  send(id);
  h.emitCodexError("service_tier ultrafast is not supported on your ChatGPT Pro plan", id);
  await h.settle();
  assert.equal(a.container.children[0].dataset.tier, "fast");
  assert.equal(b.container.children[0].dataset.tier, "ultrafast");
  assert.equal(send("B").serviceTier, "ultrafast");
  a.composerRow.querySelectorAll = () => [{ getAttribute: (k: string) => k === "data-composer-navigation-target" ? "speed" : null }];
  h.refreshComposers();
  assert.equal(send(id).serviceTier, undefined);
  assert.equal(send("B").serviceTier, "ultrafast");
});

test("每个输入框的 Fast 档位独立保存，只修改对应会话的按钮和请求", () => {
  const h = createHarness({ config: { defaultTier: "fast" } });
  const threadA = "01a25bb7-1111-7222-8333-444455556666";
  const threadB = "0b000000-2222-7333-8444-555566667777";
  const a = h.slots.get("composer.model")!;
  const b = h.addComposer("local:" + threadB);
  assert.equal(a.container.children[0].dataset.tier, "fast");
  assert.equal(b.container.children[0].dataset.tier, "fast");

  a.container.children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(a.container.children[0].dataset.tier, "ultrafast");
  assert.equal(b.container.children[0].dataset.tier, "fast", "会话 B 的 Fast 状态不随 A 改变");
  assert.equal(h.runRequest("turn/start", { threadId: threadA, model: "codex-aeon/gpt-6.2-sol", input: [] }).serviceTier, "ultrafast");
  assert.equal(h.runRequest("turn/start", { threadId: threadB, model: "codex-aeon/gpt-6.2-sol", input: [] }).serviceTier, "priority");

  b.container.children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(b.container.children[0].dataset.tier, "ultrafast");
  assert.equal(a.container.children[0].dataset.tier, "ultrafast");
  b.container.children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(b.container.children[0].dataset.tier, "off");
  assert.equal(a.container.children[0].dataset.tier, "ultrafast");
  assert.equal(h.runRequest("turn/start", { threadId: threadB, model: "codex-aeon/gpt-6.2-sol", input: [] }).serviceTier, "default");
  const reload = createHarness({ initialStorage: Object.fromEntries(h.store) });
  assert.equal(reload.slots.get("composer.model")!.container.children[0].dataset.tier, "ultrafast");
  assert.equal(reload.addComposer(threadB).container.children[0].dataset.tier, "off");
});

test("闪电加速目录同步：无目录配置的纯官方登录不改文件，配置了目录的反代模式原地补齐", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "relay-fast-test-"));
  try {
    const catalogPath = path.join(tmp, "magpie-models.json");
    fs.writeFileSync(
      catalogPath,
      JSON.stringify({
        models: [
          { slug: "openai/gpt-6.2-astra", base_instructions: "x", service_tiers: [{ id: "priority", name: "Fast", description: "" }] },
        ],
      }),
    );

    fs.writeFileSync(path.join(tmp, "config.toml"), `model_provider = "openai"\n`);
    assert.equal(parseCodexConfigSummary(fs.readFileSync(path.join(tmp, "config.toml"), "utf8")).isRelay, false);
    const officialRes = syncRelayFastCatalog({ codexHome: tmp });
    assert.equal(officialRes.isRelay, false);

    // 反代但没配目录：config.toml 归用户 / magpie 所有，一个字节都不能改，也不另建目录文件。
    const bareRelay = `model_provider = "magpie"\n`;
    fs.writeFileSync(path.join(tmp, "config.toml"), bareRelay);
    fs.writeFileSync(path.join(tmp, "models_cache.json"), JSON.stringify({ models: [{ slug: "gpt-6.2", base_instructions: "x" }] }));
    const bareRes = syncRelayFastCatalog({ codexHome: tmp, dataDir: path.join(tmp, "data") });
    assert.equal(bareRes.isRelay, true);
    assert.deepEqual(bareRes.patchedModels, []);
    assert.equal(fs.readFileSync(path.join(tmp, "config.toml"), "utf8"), bareRelay);
    assert.deepEqual(fs.readdirSync(tmp).sort(), ["config.toml", "magpie-models.json", "models_cache.json"]);

    fs.writeFileSync(path.join(tmp, "config.toml"), `model_provider = "magpie"\nmodel_catalog_json = ${JSON.stringify(catalogPath)}\n`);
    const relayRes = syncRelayFastCatalog({ codexHome: tmp, dataDir: path.join(tmp, "data") });
    assert.equal(relayRes.isRelay, true);
    assert.deepEqual(relayRes.patchedModels, ["openai/gpt-6.2-astra"]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("GPT 对话开 Fast 到一半断开后切换非 GPT 模型：UI 闪电按钮 0ms 立即消失，且下一轮主动清除会话粘性 serviceTier", async () => {
  const h = createHarness({ config: { defaultTier: "fast" } });
  await h.settle();

  const modelSlot = h.slots.get("composer.model")!;
  assert.equal(modelSlot.container.children.length, 1);
  assert.equal(modelSlot.container.children[0].dataset.tier, "fast", "GPT 系列模型可配置默认 Fast");

  // 1. 第一轮用 GPT 发送（注入 serviceTier="priority"，threadModels 记录了当前会话为 GPT）
  const gptTurn = h.runRequest("turn/start", {
    threadId: "01a25bb7-1111-7222-8333-444455556666",
    model: "codex-aeon/gpt-6.2-sol",
    input: [{ type: "text", text: "写到一半断开了" }],
  });
  assert.equal(gptTurn.serviceTier, "priority");

  // 2. 对话半途断开，用户在输入框下拉框将模型改成 DeepSeek（尚未发消息！此时 threadModels 里仍是旧的 GPT）
  h.modelButton.textContent = "Deepseek-V4.1-Flash · routing group 极高";
  assert.equal(
    modelSlot.container.children.length,
    0,
    "即使尚未发新消息、threadModel 仍记着上一轮 GPT，只要下拉框切到非 GPT，闪电按钮必须立刻消失",
  );

  // 3. 用户用 DeepSeek 发出下一条消息：必须显式下发 serviceTier="default" 彻底清掉会话残留的粘性加速！
  const firstNonGptTurn = h.runRequest("turn/start", {
    threadId: "01a25bb7-1111-7222-8333-444455556666",
    model: "group/deepseek-v4.1-flash",
    input: [{ type: "text", text: "换 DeepSeek 继续" }],
  });
  assert.equal(firstNonGptTurn.serviceTier, "default", "必须清除上一轮 GPT 留在该会话上的粘性 serviceTier");
  assert.equal(firstNonGptTurn.serviceTierForTurn, "default");

  // 4. 继续用非 GPT（包括带 gpt 渠道名前缀的 Claude）发消息：不再携带任何加速字段
  const secondNonGptTurn = h.runRequest("turn/start", {
    threadId: "01a25bb7-1111-7222-8333-444455556666",
    model: "gpt-relay/claude-sonnet-4-5",
    input: [{ type: "text", text: "再换 Claude" }],
  });
  assert.equal(secondNonGptTurn.serviceTier, undefined);

  // 5. 用户在下拉框重新切回 GPT 系列模型：闪电按钮 0ms 立即重新出现并恢复 Fast 注入
  h.modelButton.textContent = "Auto GPT-6.2 Sol 极高";
  assert.equal(modelSlot.container.children.length, 1);
  assert.equal(modelSlot.container.children[0].dataset.tier, "fast");
});

test("点击切换到 Ultrafast 后遇到套餐不支持报错，自动降级为 Fast（serviceTier=priority）重发，绝不退回普通模式", async () => {
  const h = createHarness({ config: { defaultTier: "fast" } });
  await h.settle();

  const slot = h.slots.get("composer.model")!;
  // 默认 Fast -> 点一下切到 Ultrafast
  slot.container.children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(slot.container.children[0].dataset.tier, "ultrafast");

  const firstParams = h.runRequest("turn/start", {
    threadId: "01a25bb7-1111-7222-8333-444455556666",
    model: "codex-aeon/gpt-6.2-sol",
    effort: "high",
    input: [
      { type: "text", text: "帮我查个 bug" },
      { type: "text", text: "\n[[codex-max-next-instruction]] hidden" },
    ],
  });
  assert.equal(firstParams.serviceTier, "ultrafast");

  // 429 限流不误降级
  h.emitActivityError("429 Too Many Requests: Selected model is at capacity", "turn-error-429");
  await h.settle();
  assert.equal(h.startedTurns.length, 0);

  // 非 Pro100/Pro200 套餐拒绝 ultrafast -> 自动降级到 Fast（priority）重发
  h.emitActivityError(
    '{"error":{"message":"service_tier ultrafast is only available on ChatGPT Pro coding plans"}}',
    "turn-error-plan",
  );
  await h.settle();

  assert.equal(h.startedTurns.length, 1);
  assert.equal(h.startedTurns[0].options.serviceTier, "priority");
  assert.deepEqual(h.startedTurns[0].input, [{ type: "text", text: "帮我查个 bug" }]);

  const btn = slot.container.children[0];
  assert.equal(btn.dataset.tier, "fast");
  assert.equal(btn.dataset.downgraded, "true");
});

test("Ultrafast 被拒后永久记住降级，过多久都不再自动试 Ultra", async () => {
  const h = createHarness({
    config: { defaultTier: "ultrafast" },
    initialStorage: {
      "downgradedScopes:01a25bb7-1111-7222-8333-444455557777": { "codex-aeon": Date.now() - 30 * 24 * 60 * 60 * 1000 },
    },
  });
  await h.settle();
  const params = h.runRequest("turn/start", {
    threadId: "01a25bb7-1111-7222-8333-444455557777",
    model: "codex-aeon/gpt-6.2-sol",
    input: [{ type: "text", text: "hi" }],
  });
  assert.equal(params.serviceTier, "priority");
});

test("别的对话里出现的套餐报错不会把这一轮的输入重发进当前对话", async () => {
  const h = createHarness({ config: { defaultTier: "fast" } });
  await h.settle();
  const slot = h.slots.get("composer.model")!;
  slot.container.children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  h.runRequest("turn/start", {
    threadId: "01a25bb7-1111-7222-8333-444455556666",
    model: "codex-aeon/gpt-6.2-sol",
    input: [{ type: "text", text: "A 对话里的问题" }],
  });

  h.setSessionId("local:0b000000-2222-7333-8444-555566667777");
  h.emitActivityError("service_tier ultrafast is only available on ChatGPT Pro coding plans", "turn-error-other-chat");
  await h.settle();
  assert.equal(h.startedTurns.length, 0, "切到 B 对话后看到的报错不能消费 A 的探测");

  h.setSessionId("local:01a25bb7-1111-7222-8333-444455556666");
  h.emitActivityError("service_tier ultrafast is only available on ChatGPT Pro coding plans", "turn-error-own-chat");
  await h.settle();
  assert.equal(h.startedTurns.length, 1);
  assert.equal(h.startedTurns[0].id, "01a25bb7-1111-7222-8333-444455556666");
});

test("无关的 HTTP 400（如 invalid output schema）不会触发降级重发", async () => {
  const h = createHarness({ config: { defaultTier: "fast" } });
  await h.settle();
  const slot = h.slots.get("composer.model")!;
  slot.container.children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  h.runRequest("turn/start", {
    threadId: "01a25bb7-1111-7222-8333-444455556666",
    model: "codex-aeon/gpt-6.2-sol",
    input: [{ type: "text", text: "有 outputSchema 的请求" }],
  });
  for (const text of [
    "HTTP 400: invalid output schema",
    "HTTP 422: tool calling is not supported on this plan",
    "invalid_request_error: invalid output schema",
  ]) {
    h.emitActivityError(text);
    await h.settle();
  }
  assert.equal(h.startedTurns.length, 0);
  assert.equal(slot.container.children[0].dataset.downgraded, undefined, "无关 400 不能把渠道标成已降级");
});

test("套餐明确拒绝 Ultra 时重发保留 outputSchema、effort 与 collaborationMode", async () => {
  const h = createHarness({ config: { defaultTier: "fast" } });
  await h.settle();
  h.slots.get("composer.model")!.container.children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  const outputSchema = { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] };
  const collaborationMode = { settings: { model: "codex-aeon/gpt-6.2-sol" } };
  h.runRequest("turn/start", {
    threadId: "01a25bb7-1111-7222-8333-444455556666",
    model: "codex-aeon/gpt-6.2-sol",
    effort: "high",
    outputSchema,
    collaborationMode,
    input: [{ type: "text", text: "统计匹配项" }],
  });
  h.emitActivityError("service_tier ultrafast is not supported on your ChatGPT Pro plan");
  await h.settle();
  assert.equal(h.startedTurns.length, 1);
  const options = h.startedTurns[0].options;
  assert.equal(options.serviceTier, "priority");
  assert.equal(options.model, "codex-aeon/gpt-6.2-sol");
  assert.equal(options.effort, "high");
  assert.deepEqual(options.outputSchema, outputSchema);
  assert.deepEqual(options.collaborationMode, collaborationMode);
});

test("并行会话各自重发一次，别的会话发消息、完成或结束事件互不干扰", async () => {
  const h = createHarness({ config: { defaultTier: "ultrafast" } });
  await h.settle();
  const turnA = "01a25bb7-1111-7222-8333-444455556666";
  const turnB = "0b000000-2222-7333-8444-555566667777";
  h.runRequest("turn/start", { threadId: turnA, model: "codex-aeon/gpt-6.2-sol", input: [{ type: "text", text: "A 问题" }] });
  h.setSessionId(`local:${turnB}`);
  h.runRequest("turn/start", { threadId: turnB, model: "codex-aeon/gpt-6.2-sol", input: [{ type: "text", text: "B 问题" }] });

  // 第三个会话的完成事件和非 GPT 请求都不能清掉 A、B 的探测。
  const turnC = "bbbbbbbb-1111-7222-8333-444455556666";
  h.emitSessionEvent({ type: "turn/complete" }, `local:${turnC}`);
  h.runRequest("turn/start", { threadId: turnC, model: "group/deepseek-v4.1-flash", input: [{ type: "text", text: "B 的非 GPT 消息" }] });
  h.emitCodexError("service_tier ultrafast is not supported on your ChatGPT Pro plan", turnB);
  await h.settle();
  assert.deepEqual(h.startedTurns.map((item) => item.id), [turnB]);

  h.emitCodexError("service_tier ultrafast is not supported on your ChatGPT Pro plan", turnA);
  await h.settle();
  assert.deepEqual(h.startedTurns.map((item) => item.id), [turnB, turnA]);
  // 同一会话的重复报错不能再次重发。
  h.emitCodexError("service_tier ultrafast is not supported on your ChatGPT Pro plan", turnA);
  await h.settle();
  assert.equal(h.startedTurns.length, 2);
});

test("session/event 必须带匹配的会话元数据，缺少元数据时不清除探测", async () => {
  const h = createHarness({ config: { defaultTier: "ultrafast" } });
  await h.settle();
  h.runRequest("turn/start", {
    threadId: "01a25bb7-1111-7222-8333-444455556666",
    model: "codex-aeon/gpt-6.2-sol",
    input: [{ type: "text", text: "等待中" }],
  });
  h.emitSessionEvent({ type: "turn/complete" }, "bbbbbbbb-1111-7222-8333-444455556666");
  h.emitSessionEvent({ type: "turn/complete" }, "");
  h.emitActivityError("service_tier ultrafast is not supported on your ChatGPT Pro plan");
  await h.settle();
  assert.equal(h.startedTurns.length, 1, "缺少会话元数据的事件不能把待处理探测清掉");
});

test("Codex 自带速度控件出现时，GPT 请求的档位以原生菜单的选择为准", async () => {
  const h = createHarness({ config: { defaultTier: "fast" } });
  await h.settle();
  const native = { classList: { contains: () => false }, getAttribute: (name: string) => (name === "data-composer-navigation-target" ? "speed" : null) };
  h.composerRow.querySelectorAll = (sel: string) => (sel === "button" ? [native] : []);
  const entry = h.slots.get("composer.model")!;
  if (typeof entry.cleanup === "function") entry.cleanup();
  entry.cleanup = entry.render({ container: entry.container, slot: "composer.model" });
  assert.equal(entry.container.children.length, 0, "原生控件在时不画第二个闪电");

  const standard = h.runRequest("turn/start", { threadId: "01a25bb7-1111-7222-8333-444455556666", model: "codex-aeon/gpt-6.2-sol", input: [] });
  assert.equal(standard.serviceTier, undefined, "原生选了标准速度时不能被改成 priority");
  const chosen = h.runRequest("turn/start", { threadId: "01a25bb7-1111-7222-8333-444455556666", model: "codex-aeon/gpt-6.2-sol", serviceTier: "ultrafast", input: [] });
  assert.equal(chosen.serviceTier, "ultrafast");
});

test("config.toml 读不了时目录同步只报错不抛异常，后台进程不会因此退出", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "relay-fast-unreadable-"));
  try {
    fs.mkdirSync(path.join(tmp, "config.toml")); // 读目录在各平台都会抛 EISDIR
    const result = syncRelayFastCatalog({ codexHome: tmp }) as any;
    assert.equal(result.ok, false);
    assert.match(String(result.error), /EISDIR|illegal operation/i);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("首帧零延迟渲染：任意 GPT 系列显示名（含空格、中圆点以及 Codex 裁掉 GPT- 前缀后的 6.2 Sol 文案）在第 0 毫秒即可显示 Fast", async () => {
  const prewarmed = createHarness({
    buttonLabel: "Codex Aeon · GPT-6.2-Astra · CodexDots 极高",
  });
  const slot = prewarmed.slots.get("composer.model")!;
  assert.equal(slot.container.children.length, 1);
  assert.equal(slot.container.children[0].dataset.tier, "off");

  // Codex 原生 stripGptPrefix 会把 "GPT-6.2 Sol · routing group" 渲染成 "6.2 Sol · routing group 极高"
  const stripped = createHarness({
    buttonLabel: "6.2 Sol · routing group 极高",
    catalogModel: "auto/gpt-6.2-sol",
  });
  const strippedSlot = stripped.slots.get("composer.model")!;
  assert.equal(strippedSlot.container.children.length, 1, "首帧未读目录时也能识别 6.2 Sol");
  await stripped.settle();
  assert.equal(strippedSlot.container.children.length, 1, "目录返回后反查回 auto/gpt-6.2-sol 仍正常显示");
});

// ---------------------------------------------------------------------------
// 可逆补丁：清理只移除拓展自己新增且未被改动的值，用户原有的与手改的一律保留。
// 全程使用临时目录，绝不碰真实 ~/.codex。
// ---------------------------------------------------------------------------

function createRelayWorkspace() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "relay-fast-reversible-"));
  const codexHome = path.join(tmp, "codex-home");
  const dataDir = path.join(tmp, "extension-data", "relay-fast");
  fs.mkdirSync(codexHome, { recursive: true });
  fs.mkdirSync(dataDir, { recursive: true });
  const catalogPath = path.join(codexHome, "magpie-models.json");
  const patchRecordPath = path.join(dataDir, "catalog-patch.json");
  return { tmp, codexHome, dataDir, catalogPath, patchRecordPath };
}

function writeRelayConfig(workspace: ReturnType<typeof createRelayWorkspace>, extra = "") {
  fs.writeFileSync(
    path.join(workspace.codexHome, "config.toml"),
    `model_provider = "magpie"\nmodel = "auto/gpt-6.2-sol"\nmodel_catalog_json = ${JSON.stringify(workspace.catalogPath)}\n${extra}`,
  );
}

test("可逆补丁：清理只删自己新增且未改动的值，用户手改的档位与其它字段原样保留", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    const original = {
      models: [
        {
          slug: "auto/gpt-6.2-sol",
          base_instructions: "x",
          service_tiers: [{ id: "priority", name: "Fast", description: "1.5x speed, increased usage" }],
          description: "用户的模型描述",
        },
      ],
    };
    fs.writeFileSync(ws.catalogPath, `${JSON.stringify(original, null, 2)}\n`);

    const synced = syncRelayFastCatalog({ codexHome: ws.codexHome, dataDir: ws.dataDir }) as any;
    assert.equal(synced.ok, true);
    assert.deepEqual(synced.patchedModels, ["auto/gpt-6.2-sol"]);

    const patched = JSON.parse(fs.readFileSync(ws.catalogPath, "utf8"));
    assert.deepEqual(patched.models[0].service_tiers.map((t: any) => t.id), ["priority", "ultrafast"]);
    assert.deepEqual(patched.models[0].additional_speed_tiers, ["fast"]);
    assert.equal(patched.models[0].description, "用户的模型描述");

    // 记录里只有 ultrafast 与 fast：原本就有的 priority 不记，清理时也不许动。
    const record = JSON.parse(fs.readFileSync(ws.patchRecordPath, "utf8"));
    const catalogRecord = record.catalogs[ws.catalogPath];
    assert.deepEqual(catalogRecord.record.models["auto/gpt-6.2-sol"].addedTiers, ["ultrafast"]);
    assert.equal(catalogRecord.record.models["auto/gpt-6.2-sol"].addedFastFlag, true);

    // 用户手动把拓展新增的 ultrafast 描述改掉：这是用户改过的值，清理时必须保留。
    patched.models[0].service_tiers[1].description = "用户改过的描述";
    // 用户后来又添加了一个同名 fast：只能撤回拓展写入的那一个。
    patched.models[0].additional_speed_tiers.push("fast");
    fs.writeFileSync(ws.catalogPath, `${JSON.stringify(patched, null, 2)}\n`);

    const cleaned = cleanupRelayFastCatalog({ codexHome: ws.codexHome, dataDir: ws.dataDir }) as any;
    assert.equal(cleaned.ok, true);
    assert.ok(cleaned.removed.includes("auto/gpt-6.2-sol"), "fast 旗标属于自己新增，清理时应移除");
    // fast 旗标仍与写入时一致会被移除；手改过的 ultrafast 留在文件里，所以同时出现在 removed 与 kept。
    assert.ok(cleaned.kept.includes("auto/gpt-6.2-sol"), "手改过的 ultrafast 必须保留");

    const after = JSON.parse(fs.readFileSync(ws.catalogPath, "utf8"));
    assert.deepEqual(after.models[0].service_tiers, [
      { id: "priority", name: "Fast", description: "1.5x speed, increased usage" },
      { id: "ultrafast", name: "Ultrafast", description: "用户改过的描述" },
    ], "用户原有的 priority 与手改过的 ultrafast 都保留");
    assert.deepEqual(after.models[0].additional_speed_tiers, ["fast"], "拓展新增的 fast 已清掉，用户后来添加的同名值保留");
    assert.equal(after.models[0].description, "用户的模型描述");

    // 幂等：再清一次不再改文件，也不报错。
    const before = fs.readFileSync(ws.catalogPath, "utf8");
    const again = cleanupRelayFastCatalog({ codexHome: ws.codexHome, dataDir: ws.dataDir }) as any;
    assert.equal(again.ok, true);
    assert.deepEqual(again.removed, []);
    assert.equal(fs.readFileSync(ws.catalogPath, "utf8"), before);
    assert.equal(fs.existsSync(ws.patchRecordPath), false, "清空后记录文件一并删除");
  } finally {
    fs.rmSync(ws.tmp, { recursive: true, force: true });
  }
});

test("可逆补丁：用户在清理前把拓展新增的档位删了，清理不重复删、也不误删同名的其它模型", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    fs.writeFileSync(
      ws.catalogPath,
      JSON.stringify({
        models: [
          { slug: "auto/gpt-6.2-sol", base_instructions: "x" },
          { slug: "gpt-relay/claude-sonnet-4-5", base_instructions: "x", service_tiers: [{ id: "priority", name: "Fast", description: "user" }] },
        ],
      }),
    );
    const first = syncRelayFastCatalog({ codexHome: ws.codexHome, dataDir: ws.dataDir }) as any;
    assert.equal(first.ok, true);

    // 用户自己把 gpt 模型的 ultrafast 删了、又手写了 priority 的描述。
    const patched = JSON.parse(fs.readFileSync(ws.catalogPath, "utf8"));
    const gpt = patched.models[0];
    gpt.service_tiers = [{ id: "priority", name: "Fast", description: "用户自己写的" }];
    delete gpt.additional_speed_tiers;
    fs.writeFileSync(ws.catalogPath, JSON.stringify(patched));

    const cleaned = cleanupRelayFastCatalog({ codexHome: ws.codexHome, dataDir: ws.dataDir }) as any;
    assert.equal(cleaned.ok, true);
    const after = JSON.parse(fs.readFileSync(ws.catalogPath, "utf8"));
    assert.deepEqual(after.models[0].service_tiers, [{ id: "priority", name: "Fast", description: "用户自己写的" }]);
    assert.equal("additional_speed_tiers" in after.models[0], false);
    // 非 GPT 模型即使带 priority 也一字不动。
    assert.deepEqual(after.models[1].service_tiers, [{ id: "priority", name: "Fast", description: "user" }]);
  } finally {
    fs.rmSync(ws.tmp, { recursive: true, force: true });
  }
});

test("可逆补丁：多目录分别记账，切换 config.toml 后两个已记录目录都清理，未记录文件不扫描", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    const otherCatalog = path.join(ws.codexHome, "other-models.json");
    const untouchedCatalog = path.join(ws.codexHome, "unrecorded-models.json");
    const otherRaw = JSON.stringify({ models: [{ slug: "auto/gpt-6.2-sol", base_instructions: "x", service_tiers: [] }] });
    const untouchedRaw = JSON.stringify({
      models: [{
        slug: "auto/gpt-6.2-sol",
        base_instructions: "x",
        service_tiers: [{ id: "priority", name: "Fast", description: "1.5x speed, increased usage" }, { id: "ultrafast" }],
      }],
    });
    fs.writeFileSync(ws.catalogPath, JSON.stringify({ models: [{ slug: "auto/gpt-6.2-sol", base_instructions: "x" }] }));
    fs.writeFileSync(otherCatalog, otherRaw);
    fs.writeFileSync(untouchedCatalog, untouchedRaw);

    syncRelayFastCatalog({ codexHome: ws.codexHome, dataDir: ws.dataDir });
    // 用户切换 config.toml 到另一个目录文件，第二个目录也要独立记账。
    fs.writeFileSync(
      path.join(ws.codexHome, "config.toml"),
      `model_provider = "magpie"\nmodel = "auto/gpt-6.2-sol"\nmodel_catalog_json = ${JSON.stringify(otherCatalog)}\n`,
    );
    syncRelayFastCatalog({ codexHome: ws.codexHome, dataDir: ws.dataDir });
    assert.match(fs.readFileSync(ws.catalogPath, "utf8"), /ultrafast/);
    assert.match(fs.readFileSync(otherCatalog, "utf8"), /ultrafast/);

    const cleaned = cleanupRelayFastCatalog({ codexHome: ws.codexHome, dataDir: ws.dataDir }) as any;
    assert.equal(cleaned.ok, true);
    assert.equal(cleaned.catalogs.length, 2);
    assert.doesNotMatch(fs.readFileSync(ws.catalogPath, "utf8"), /ultrafast/);
    assert.doesNotMatch(fs.readFileSync(otherCatalog, "utf8"), /ultrafast/);
    assert.deepEqual(JSON.parse(fs.readFileSync(otherCatalog, "utf8")), {
      models: [{ slug: "auto/gpt-6.2-sol", base_instructions: "x", service_tiers: [] }],
    }, "清理后恢复用户原有空数组");
    assert.equal(fs.readFileSync(untouchedCatalog, "utf8"), untouchedRaw, "未记账文件即使内容相似也不得访问或修改");
    assert.equal(fs.existsSync(ws.patchRecordPath), false);
  } finally {
    fs.rmSync(ws.tmp, { recursive: true, force: true });
  }
});

test("cleanup.mjs 入口：通过 CODEX_MAX_EXTENSION_DATA_DIR 定位记录，CODEX_HOME 保持原始值且幂等", async () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    fs.writeFileSync(ws.catalogPath, JSON.stringify({ models: [{ slug: "auto/gpt-6.2-sol", base_instructions: "x" }] }));
    syncRelayFastCatalog({ codexHome: ws.codexHome, dataDir: ws.dataDir });

    const cleanupScript = new URL("../extensions/relay-fast/cleanup.mjs", import.meta.url);
    const run = () =>
      new Promise<{ code: number; stdout: string }>((resolve, reject) => {
        const child = spawn(process.execPath, [fileURLToPath(cleanupScript)], {
          env: { ...process.env, CODEX_HOME: ws.codexHome, CODEX_MAX_EXTENSION_DATA_DIR: ws.dataDir },
          stdio: ["ignore", "pipe", "pipe"],
        });
        let stdout = "";
        child.stdout.on("data", (chunk) => (stdout += chunk));
        child.on("error", reject);
        child.on("exit", (code) => resolve({ code: code ?? -1, stdout }));
      });

    const first = await run();
    assert.equal(first.code, 0, first.stdout);
    const parsed = JSON.parse(first.stdout.trim());
    assert.equal(parsed.ok, true);
    assert.ok(parsed.removed.includes("auto/gpt-6.2-sol"));
    assert.equal(fs.existsSync(ws.patchRecordPath), false);

    const before = fs.readFileSync(ws.catalogPath, "utf8");
    const second = await run();
    assert.equal(second.code, 0, second.stdout);
    assert.deepEqual(JSON.parse(second.stdout.trim()).removed, []);
    assert.equal(fs.readFileSync(ws.catalogPath, "utf8"), before, "第二次清理不改文件");
  } finally {
    fs.rmSync(ws.tmp, { recursive: true, force: true });
  }
});

test("撤回只新增了 fast 的补丁时保留两个已有档位", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    const original = { models: [{ slug: "auto/gpt-6.2-sol", service_tiers: ["priority", "ultrafast"], additional_speed_tiers: [] }] };
    fs.writeFileSync(ws.catalogPath, JSON.stringify(original));
    syncRelayFastCatalog(ws);
    const result = cleanupRelayFastCatalog(ws) as any;
    assert.equal(result.ok, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(ws.catalogPath, "utf8")), original);
  } finally { fs.rmSync(ws.tmp, { recursive: true, force: true }); }
});

test("用户改过拓展生成的模型后，撤回不能删除该模型", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    fs.writeFileSync(ws.catalogPath, JSON.stringify({ models: [{ slug: "other", base_instructions: "seed" }] }));
    syncRelayFastCatalog(ws);
    const edited = JSON.parse(fs.readFileSync(ws.catalogPath, "utf8"));
    assert.equal(edited.models[0].slug, "auto/gpt-6.2-sol");
    edited.models[0].display_name = "自定义";
    fs.writeFileSync(ws.catalogPath, JSON.stringify(edited));
    cleanupRelayFastCatalog(ws);
    assert.deepEqual(JSON.parse(fs.readFileSync(ws.catalogPath, "utf8")), edited);
  } finally { fs.rmSync(ws.tmp, { recursive: true, force: true }); }
});

test("补齐当前模型时只记整条新增，第二次同步与清理都能读回记录并原样撤回", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    const original = { models: [{ slug: "other", base_instructions: "seed" }] };
    fs.writeFileSync(ws.catalogPath, JSON.stringify(original));
    assert.equal((syncRelayFastCatalog(ws) as any).ok, true);
    assert.equal((syncRelayFastCatalog(ws) as any).ok, true, "记录不能把自己写坏");
    const cleaned = cleanupRelayFastCatalog(ws) as any;
    assert.equal(cleaned.ok, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(ws.catalogPath, "utf8")), original);
  } finally { fs.rmSync(ws.tmp, { recursive: true, force: true }); }
});

test("拓展补的模型被配置工具重写后，新的档位补丁取代旧的整条归属，清理只撤档位", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    fs.writeFileSync(ws.catalogPath, JSON.stringify({ models: [{ slug: "other", base_instructions: "seed" }] }));
    syncRelayFastCatalog(ws);
    const regenerated = { models: [{ slug: "auto/gpt-6.2-sol", base_instructions: "magpie", service_tiers: [{ id: "priority", name: "P" }], additional_speed_tiers: ["fast"] }] };
    fs.writeFileSync(ws.catalogPath, JSON.stringify(regenerated));
    assert.equal((syncRelayFastCatalog(ws) as any).ok, true);
    assert.equal((syncRelayFastCatalog(ws) as any).ok, true);
    assert.equal(cleanupRelayFastCatalog(ws).ok, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(ws.catalogPath, "utf8")), regenerated);
  } finally { fs.rmSync(ws.tmp, { recursive: true, force: true }); }
});

test("旧版写坏的混合记录（整条新增又带档位）读取时自愈，同步不再永久失败", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    const catalog = { models: [{ slug: "auto/gpt-6.2-sol", base_instructions: "magpie", service_tiers: [{ id: "priority", name: "P" }], additional_speed_tiers: ["fast"] }] };
    fs.writeFileSync(ws.catalogPath, JSON.stringify(catalog));
    fs.writeFileSync(ws.patchRecordPath, JSON.stringify({
      schema: 2,
      owner: "relay-fast",
      catalogs: { [ws.catalogPath]: { realPath: fs.realpathSync(ws.catalogPath), record: { models: { "auto/gpt-6.2-sol": {
        addedTiers: ["priority", "ultrafast"], addedFastFlag: true, createdSpeed: true,
        addedModel: "auto/gpt-6.2-sol", createdDigest: "d".repeat(64),
      } } } } },
    }));
    assert.equal((syncRelayFastCatalog(ws) as any).ok, true);
    assert.match(fs.readFileSync(ws.catalogPath, "utf8"), /ultrafast/);
    assert.equal(cleanupRelayFastCatalog(ws).ok, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(ws.catalogPath, "utf8")), catalog);
  } finally { fs.rmSync(ws.tmp, { recursive: true, force: true }); }
});

test("切换模型目录时，同名且同值的用户档位也不可删除", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    fs.writeFileSync(ws.catalogPath, JSON.stringify({ models: [{ slug: "auto/gpt-6.2-sol" }] }));
    syncRelayFastCatalog(ws);
    const alt = { ...ws, catalogPath: path.join(ws.codexHome, "new-catalog.json") };
    writeRelayConfig(alt);
    fs.copyFileSync(ws.catalogPath, alt.catalogPath);
    const before = fs.readFileSync(alt.catalogPath, "utf8");
    cleanupRelayFastCatalog(alt);
    assert.equal(fs.readFileSync(alt.catalogPath, "utf8"), before);
  } finally { fs.rmSync(ws.tmp, { recursive: true, force: true }); }
});

test("旧版单目录补丁记录仍可安全清理并自动兼容", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    const original = { models: [{ slug: "auto/gpt-6.2-sol", base_instructions: "x", service_tiers: [] }] };
    fs.writeFileSync(ws.catalogPath, JSON.stringify(original));
    syncRelayFastCatalog(ws);

    const current = JSON.parse(fs.readFileSync(ws.patchRecordPath, "utf8"));
    const entry = current.catalogs[ws.catalogPath];
    fs.writeFileSync(ws.patchRecordPath, JSON.stringify({
      schema: 1,
      catalog: ws.catalogPath,
      record: entry.record,
    }));

    const cleaned = cleanupRelayFastCatalog(ws) as any;
    assert.equal(cleaned.ok, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(ws.catalogPath, "utf8")), original);
    assert.equal(fs.existsSync(ws.patchRecordPath), false);
  } finally {
    fs.rmSync(ws.tmp, { recursive: true, force: true });
  }
});

test("清理拒绝符号链接，保留数据与记录；链接移除后同一记录可重试完成", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    fs.writeFileSync(ws.catalogPath, JSON.stringify({ models: [{ slug: "auto/gpt-6.2-sol", base_instructions: "x" }] }));
    syncRelayFastCatalog(ws);

    const patched = fs.readFileSync(ws.catalogPath, "utf8");
    const linkedTarget = path.join(ws.codexHome, "linked-target.json");
    fs.writeFileSync(linkedTarget, patched);
    fs.unlinkSync(ws.catalogPath);
    fs.symlinkSync(linkedTarget, ws.catalogPath);

    const blocked = cleanupRelayFastCatalog(ws) as any;
    assert.equal(blocked.ok, false);
    assert.equal(blocked.complete, false);
    assert.match(blocked.failures[0].reason, /链接/);
    assert.equal(fs.readFileSync(linkedTarget, "utf8"), patched, "拒绝通过链接修改目标");
    assert.equal(fs.existsSync(ws.patchRecordPath), true, "未完成记录保留以便重试");

    fs.unlinkSync(ws.catalogPath);
    fs.renameSync(linkedTarget, ws.catalogPath);
    const retried = cleanupRelayFastCatalog(ws) as any;
    assert.equal(retried.ok, true);
    assert.doesNotMatch(fs.readFileSync(ws.catalogPath, "utf8"), /ultrafast/);
    assert.equal(fs.existsSync(ws.patchRecordPath), false);
  } finally {
    fs.rmSync(ws.tmp, { recursive: true, force: true });
  }
});

test("非法补丁记录不访问目录内容、不删除任何数据，并明确报错", () => {
  const ws = createRelayWorkspace();
  try {
    const catalogRaw = JSON.stringify({ models: [{ slug: "auto/gpt-6.2-sol", service_tiers: [{ id: "ultrafast" }] }] });
    fs.writeFileSync(ws.catalogPath, catalogRaw);
    fs.writeFileSync(ws.patchRecordPath, JSON.stringify({
      schema: 2,
      owner: "relay-fast",
      catalogs: {
        [ws.catalogPath]: {
          realPath: ws.catalogPath,
          record: { models: {}, unexpected: true },
        },
      },
      extra: "unknown",
    }));

    const result = cleanupRelayFastCatalog(ws) as any;
    assert.equal(result.ok, false);
    assert.match(result.error, /未知字段|没有模型目录|补丁记录/);
    assert.equal(fs.readFileSync(ws.catalogPath, "utf8"), catalogRaw);
    assert.equal(fs.existsSync(ws.patchRecordPath), true);
  } finally {
    fs.rmSync(ws.tmp, { recursive: true, force: true });
  }
});

test("档位字段为 null 的目录同步时整条跳过，清理后原字段类型保持不变", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    const original = {
      models: [{
        slug: "auto/gpt-6.2-sol",
        base_instructions: "x",
        service_tiers: null,
        additional_speed_tiers: null,
      }],
    };
    fs.writeFileSync(ws.catalogPath, JSON.stringify(original));

    const synced = syncRelayFastCatalog({ codexHome: ws.codexHome, dataDir: ws.dataDir }) as any;
    assert.equal(synced.ok, true);
    assert.deepEqual(synced.patchedModels, [], "无法识别的字段不应被改写");
    assert.deepEqual(JSON.parse(fs.readFileSync(ws.catalogPath, "utf8")), original);

    const cleaned = cleanupRelayFastCatalog({ codexHome: ws.codexHome, dataDir: ws.dataDir }) as any;
    assert.equal(cleaned.ok, true);
    assert.deepEqual(JSON.parse(fs.readFileSync(ws.catalogPath, "utf8")), original);
    assert.equal(fs.existsSync(ws.patchRecordPath), false);
  } finally {
    fs.rmSync(ws.tmp, { recursive: true, force: true });
  }
});

test("service_tiers 为 null 但 additional_speed_tiers 可识别时也整条跳过", () => {
  const ws = createRelayWorkspace();
  try {
    writeRelayConfig(ws);
    const original = {
      models: [{ slug: "auto/gpt-6.2-sol", base_instructions: "x", service_tiers: null }],
    };
    fs.writeFileSync(ws.catalogPath, JSON.stringify(original));

    const synced = syncRelayFastCatalog({ codexHome: ws.codexHome, dataDir: ws.dataDir }) as any;
    assert.equal(synced.ok, true);
    assert.deepEqual(synced.patchedModels, []);
    assert.deepEqual(JSON.parse(fs.readFileSync(ws.catalogPath, "utf8")), original);
  } finally {
    fs.rmSync(ws.tmp, { recursive: true, force: true });
  }
});

test("同一外部目录从 A.json 切到 B.json 后，后续写入 B 仍会自动同步", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "relay-fast-watch-"));
  const backendModule = await import(new URL("../extensions/relay-fast/backend/main.mjs", import.meta.url).href);
  const codexHome = path.join(root, "codex-home");
  const external = path.join(root, "external");
  fs.mkdirSync(codexHome, { recursive: true });
  fs.mkdirSync(external, { recursive: true });
  const catalogPath = (name: string) => path.join(external, `${name}.json`);
  const writeCatalog = (name: string, models: unknown[]) =>
    fs.writeFileSync(catalogPath(name), JSON.stringify({ models }));
  const writeConfig = (name: string) =>
    fs.writeFileSync(
      path.join(codexHome, "config.toml"),
      `model_provider = "relay"\nmodel_catalog_json = ${JSON.stringify(catalogPath(name))}\n`,
    );
  const tierCount = (name: string) =>
    (JSON.parse(fs.readFileSync(catalogPath(name), "utf8")).models[0].service_tiers || []).length;
  const wait = () => new Promise((resolve) => setTimeout(resolve, 970));

  let backend;
  try {
    writeCatalog("A", [{ slug: "gpt-6.2-sol" }]);
    writeCatalog("B", [{ slug: "gpt-6.2-sol" }]);
    writeConfig("A");
    backend = (backendModule as any).default({
      codexHome,
      dataDir: path.join(root, "data"),
      emit: () => {},
    });
    assert.equal(tierCount("A"), 2);
    await wait();
    writeCatalog("A", [{ slug: "gpt-6.2-sol" }]);
    await wait();
    assert.equal(tierCount("A"), 2, "A 被重写后应自动补回档位");

    writeConfig("B");
    await wait();
    assert.equal(tierCount("B"), 2, "切换到 B 后应自动补齐");
    writeCatalog("B", [{ slug: "gpt-6.2-sol" }]);
    await wait();
    assert.equal(tierCount("B"), 2, "切换后再次写入 B 也应自动生效");
  } finally {
    backend?.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("旧轮次的完成或拒绝事件不会影响正在执行的新轮次", async () => {
  const h = createHarness({ config: { defaultTier: "ultrafast" } });
  await h.settle();
  const threadId = "01a25bb7-1111-7222-8333-444455556666";
  const message = "service_tier ultrafast is only available on ChatGPT Pro coding plans";
  const notify = (name: string, params: any) => {
    for (const cb of h.listeners.get(name) || []) cb({ threadId, ...params });
  };
  h.runRequest("turn/start", { threadId, model: "codex-aeon/gpt-6.2-sol", input: [{ type: "text", text: "当前请求" }] });
  notify("codex/turn/started", { turn: { id: "new" } });
  notify("codex/turn/completed", { turn: { id: "old", status: "completed" } });
  notify("codex/error", { turnId: "old", message });
  assert.equal(h.startedTurns.length, 0);
  notify("codex/error", { turnId: "new", message });
  await h.settle();
  assert.equal(h.startedTurns.length, 1);
  assert.equal(h.startedTurns[0].input[0].text, "当前请求");
});

const receiptThread = "01a25bb7-1111-7222-8333-444455556666";
const receiptModel = "openai/gpt-6.3-astra";
const receiptRequest = { threadId: receiptThread, model: receiptModel, tier: "priority", since: Date.now() - 5000 };
const receiptRow = {
  agent: "codex", session: receiptThread, native_session: receiptThread, req: receiptModel,
  t: new Date().toISOString(), status: 200, tier_asked: "priority", tier_sent: "priority", tier_served: "default",
};

test("只认当前会话、渠道模型、时间与服务回执，不把请求档当成实际档", async () => {
  const { readTierReceipt } = await import(new URL("../extensions/relay-fast/backend/main.mjs", import.meta.url).href);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "relay-fast-receipt-"));
  try {
    const file = path.join(root, "usage.jsonl");
    const read = () => readTierReceipt(receiptRequest, file);
    assert.equal(read(), null);
    const write = (items: any[]) => fs.writeFileSync(file, items.map(i => JSON.stringify(i)).join("\n") + '\n{"partial":');
    write([{ ...receiptRow, tier_served: "priority", t: new Date(receiptRequest.since - 1).toISOString() },
      { ...receiptRow, native_session: "other" }, { ...receiptRow, req: "other/gpt-6.3-astra" },
      { ...receiptRow, status: 500 }, { ...receiptRow, agent: "other" }]);
    assert.equal(read(), null);
    write([{ ...receiptRow, tier_served: "priority" }, { ...receiptRow, tier_served: undefined }]);
    assert.equal(read(), null);
    write([{ ...receiptRow, tier_served: "priority" }, { ...receiptRow, tier_asked: "ultrafast" }]);
    assert.equal(read(), null);
    for (const [served, expected] of [["default","default"],["priority","priority"],["fast","priority"],["ultrafast","ultrafast"],["unknown",null]]) {
      write([{ ...receiptRow, tier_served: served, unrelated: "private" }]);
      assert.equal(read(), expected);
    }
    write([receiptRow, { ...receiptRow, tier_served: "priority", t: new Date(receiptRequest.since + 1).toISOString() }]);
    assert.equal(read(), "default", "晚结束的旧请求不覆盖新轮次");
    fs.appendFileSync(file, "\n" + "x".repeat(300000));
    assert.equal(read(), null, "只读有界尾部");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("Fast 收到 default 时保留选择，注明无法判断，不误报或重发", async () => {
  const h = createHarness({catalogModel:receiptModel,buttonLabel:receiptModel});
  await h.settle();
  const btn = () => h.primary.container.children[0];
  btn().handlers.click({preventDefault(){},stopPropagation(){}});
  assert.match(h.toasts.at(-1)!, /下一轮/);
  assert.equal(btn().dataset.delivery, "selected");
  const calls: any[] = [];
  h.ctx.backend.call = (async (method: string, p: any) => { calls.push([method,p]); return "default"; }) as any;
  const req=h.runRequest("turn/start",{threadId:receiptThread,model:receiptModel,input:[],serviceTierForTurn:"default"});
  assert.equal(req.serviceTier, "priority");
  assert.equal(req.serviceTierForTurn, "priority");
  assert.equal(btn().dataset.delivery,"pending");
  h.emitSessionEvent({type:"turn/complete"}, "local:other");
  assert.equal(calls.length,0);
  h.emitSessionEvent({type:"turn/complete"}, "local:"+receiptThread);
  await h.settle();
  assert.equal(calls.length,1);
  assert.equal(calls[0][0],"tierReceipt");
  assert.equal(calls[0][1].threadId,receiptThread);
  assert.equal(calls[0][1].model,receiptModel);
  assert.equal(calls[0][1].tier,"priority");
  assert.equal(btn().dataset.delivery,"default");
  assert.equal(btn().textContent,"Fast");
  assert.match(btn().title,/default.*无法判断/);
  assert.equal(btn().attributes["aria-pressed"],"true");
  assert.equal(btn().attributes["aria-label"],btn().title);
  assert.equal(h.toasts.length,1);
  assert.doesNotMatch(h.toasts[0],/以.*回执为准/);
  assert.equal(h.runRequest("turn/start",{threadId:receiptThread,model:receiptModel,input:[]}).serviceTier,"priority");
  assert.equal(h.startedTurns.length,0);
  assert.equal(h.store.get("tier:"+receiptThread),"fast");
});

test("回执只影响提示，过期回复和未知回执不能覆盖选择", async () => {
  const h=createHarness({catalogModel:receiptModel,buttonLabel:receiptModel,config:{defaultTier:"fast"}});
  await h.settle();
  const btn=()=>h.primary.container.children[0];
  const start=()=>h.runRequest("turn/start",{threadId:receiptThread,model:receiptModel,input:[]});
  const finish=()=>h.emitSessionEvent({type:"turn/complete"}, receiptThread);
  let resolve: any;
  h.ctx.backend.call=(()=>new Promise(ok=>{resolve=ok})) as any;
  start();finish();
  start();resolve("priority");await h.settle();
  assert.equal(btn().dataset.delivery,"pending");
  finish();resolve(null);await h.settle();
  assert.equal(btn().dataset.delivery,"unknown");
  start();finish();resolve("priority");await h.settle();
  assert.equal(btn().dataset.delivery,"priority");
  assert.equal(btn().textContent,"Fast");
  assert.match(btn().title,/回执.*priority/);
  btn().handlers.click({preventDefault(){},stopPropagation(){}});
  assert.equal(btn().dataset.delivery,"selected");
});

test("打开旧对话只回查一次，长任务不轮询，切换渠道不沿用回执", async () => {
  const h = createHarness({ catalogModel:receiptModel, buttonLabel:receiptModel, initialStorage: {
    ["tier:"+receiptThread]:"fast", ["injected:"+receiptThread]:true,
    lastRelayState: { isRelay:true, modelProvider:"magpie", model:receiptModel }
  } });
  await h.settle();
  const btn = () => h.primary.container.children[0];
  const callbacks: Function[] = [];
  let calls = 0;
  h.ctx.backend.call = (async () => { calls++; return "priority"; }) as any;
  (h.ctx as any).setTimeout = (fn:Function) => {callbacks.push(fn); return () => {};};
  for (let i=0;i<25;i++) h.refreshComposers();
  assert.equal(calls,0);
  h.runRequest("turn/start",{threadId:receiptThread,model:receiptModel,input:[]});
  assert.equal(callbacks.length,0);
  h.emitSessionEvent({type:"turn/complete"},receiptThread);
  h.emitSessionEvent({type:"turn/complete"},receiptThread);
  await h.settle();
  assert.equal(btn().dataset.delivery,"priority");
  assert.equal(calls,1);
  h.modelButton.textContent="another/gpt-6.3-astra";
  assert.notEqual(btn().dataset.delivery,"priority");
  assert.doesNotMatch(btn().textContent,/✓/);
});

test("选择关闭后不再读取回执，延迟到达的旧结果不能覆盖选择", async () => {
  const h = createHarness({ catalogModel:receiptModel,buttonLabel:receiptModel,config:{defaultTier:"fast"} });
  await h.settle();
  const btn = () => h.primary.container.children[0];
  const click = () => btn().handlers.click({ preventDefault(){},stopPropagation(){} });
  let calls=0;
  let resolve:any;
  h.ctx.backend.call=(()=>{calls++;return new Promise(ok=>{resolve=ok;});}) as any;
  h.runRequest("turn/start",{threadId:receiptThread,model:receiptModel,input:[]});
  h.emitSessionEvent({type:"turn/complete"},receiptThread);
  click();click();
  resolve("priority");await h.settle();
  assert.equal(btn().dataset.delivery,"off");
  assert.equal(h.runRequest("turn/start",{threadId:receiptThread,model:receiptModel,input:[]}).serviceTier,"default");
  h.emitSessionEvent({type:"turn/complete"},receiptThread);
  assert.equal(calls,1);
  assert.equal(h.startedTurns.length,0);
});

test("Ultra 回执不能触发降级或宣称提速，延迟落盘至多补查一次", async () => {
  const h = createHarness({catalogModel:receiptModel,buttonLabel:receiptModel,config:{defaultTier:"ultrafast"}});
  await h.settle();
  const pending:Function[]=[];
  (h.ctx as any).setTimeout=(f:Function)=>{pending.push(f);return ()=>{};};
  let calls=0;
  h.ctx.backend.call=(async ()=>++calls===1?null:"default") as any;
  const request=()=>h.runRequest("turn/start",{threadId:receiptThread,model:receiptModel,input:[{type:"text",text:"test"}]});
  assert.equal(request().serviceTier,"ultrafast");
  h.emitSessionEvent({type:"turn/complete"},receiptThread);
  await h.settle();
  assert.equal(pending.length,1);
  pending.shift()!();
  await h.settle();
  const b=h.primary.container.children[0];
  assert.equal(b.textContent,"Ultra");
  assert.match(b.title,/default.*无法判断/);
  assert.equal(h.toasts.length,0);
  assert.equal(h.startedTurns.length,0);
  assert.equal(pending.length,0);
  assert.equal(calls,2);
  assert.equal(request().serviceTier,"ultrafast");
});

test("宿主会话事件按 data.turn 隔离旧轮，旧消息不能提前查询或清除新轮降档", async () => {
  const h = createHarness({ catalogModel: receiptModel, buttonLabel: receiptModel, config: { defaultTier: "ultrafast" } });
  await h.settle();
  let calls = 0;
  h.ctx.backend.call = (async () => { calls++; return "priority"; }) as any;
  h.runRequest("turn/start", { threadId: receiptThread, model: receiptModel, turnId: "new", input: [{ type: "text", text: "current" }] });
  for (const type of ["assistant/message", "turn/complete", "turn/aborted"])
    h.emitSessionEvent({ type, data: { turn: "old" } }, receiptThread);
  await h.settle();
  assert.equal(calls, 0);
  assert.equal(h.primary.container.children[0].dataset.delivery, "pending");
  h.emitCodexError("service_tier ultrafast is not supported on your ChatGPT Pro plan", receiptThread);
  await h.settle();
  assert.equal(h.startedTurns.length, 1);
});

test("宿主仅发送会话事件时绑定当前轮，中止后不重发、不悬挂回执", async () => {
  const h = createHarness({ catalogModel: receiptModel, buttonLabel: receiptModel, config: { defaultTier: "ultrafast" } });
  await h.settle();
  let calls = 0;
  h.ctx.backend.call = (async () => { calls++; return "priority"; }) as any;
  h.runRequest("turn/start", { threadId: receiptThread, model: receiptModel, input: [{ type: "text", text: "cancel" }] });
  h.emitSessionEvent({ type: "turn/start", data: { turn: "current" } }, receiptThread);
  h.emitSessionEvent({ type: "turn/complete", data: { turn: "previous" } }, receiptThread);
  h.emitSessionEvent({ type: "turn/aborted", data: { turn: "current" } }, receiptThread);
  h.emitCodexError("service_tier ultrafast is not supported on your ChatGPT Pro plan", receiptThread);
  await h.settle();
  assert.equal(h.startedTurns.length, 0);
  assert.equal(calls, 0);
  assert.notEqual(h.primary.container.children[0].dataset.delivery, "pending");
});

test("新对话交叉发送：等待期间按消息号保留首轮档位，反序返回和输入框卸载也不串档", async () => {
  for (const order of [["a", "b"], ["b", "a"]]) {
    const h = createHarness();
    const a = h.addComposer("local:client-new-thread:a", astraLabel, "home");
    const b = h.addComposer("local:client-new-thread:b", astraLabel, "home");
    toggle(a);
    toggle(b);
    toggle(b);
    const begin = async (root: any, id: string) => {
      h.fire("keydown", { key: "Enter", target: { closest: () => root } });
      h.fire("submit", { target: { closest: () => root } });
      const decision = { kind: "enter", messages: [{ id, role: "user" }] };
      for (const handler of h.listeners.get("agent/pre-step") || []) {
        assert.equal(await handler({ messages: decision.messages }, async () => decision), decision);
      }
    };
    const first = begin(a.root, "a");
    const second = begin(b.root, "b");
    a.root.isConnected = b.root.isConnected = false;
    await Promise.all([first, second]);
    for (const id of order) {
      const params = opening(id);
      const tier = id === "a" ? "priority" : "ultrafast";
      assert.equal(h.runRequest("turn/start", params).serviceTier, tier);
      assert.equal(h.runRequest("turn/start", params).serviceTierForTurn, tier);
      h.emitSessionEvent({ type: "turn/start", data: { clientUserMessageId: id } }, "local:created-" + id);
    }
    assert.equal(h.store.get("tier:created-a"), "fast");
    assert.equal(h.store.get("tier:created-b"), "ultrafast");
  }
});

test("同时待发却无消息归属时不猜档位，明确指定临时会话号仍可准确匹配", () => {
  const h = createHarness();
  const a = h.addComposer("local:client-new-thread:a", astraLabel);
  const b = h.addComposer("local:client-new-thread:b", astraLabel);
  toggle(a);
  toggle(b);
  toggle(b);
  for (const root of [a.root, b.root]) {
    h.fire("submit", { target: { closest: () => root } });
    root.isConnected = false;
  }
  const unknown = opening("unknown");
  assert.equal(h.runRequest("turn/start", unknown), unknown);
  const send = (id: string) => h.runRequest("turn/start", { ...opening(id), clientThreadId: "client-new-thread:" + id });
  assert.equal(send("b").serviceTier, "ultrafast");
  assert.equal(send("a").serviceTier, "priority");
});

test("未收到 DOM 提交事件时先记住唯一草稿，迟到的旧请求不能清除新选择", async () => {
  const h = createHarness();
  const home = h.addComposer("", astraLabel, "home");
  toggle(home);
  const listener = h.listeners.get("agent/pre-step")![0];
  await listener({ messages: [{ id: "old" }] }, async () => ({ kind: "enter" }));
  toggle(home);
  h.fire("submit", { target: { closest: () => home.root } });
  assert.equal(h.runRequest("turn/start", opening("old")).serviceTier, "priority");
  assert.equal(h.runRequest("turn/start", opening("new")).serviceTier, "ultrafast");
});

test("并发时缺少归属的消息即使重复到达也不拿走后续新选择", async () => {
  const h = createHarness();
  const a = h.addComposer("", astraLabel, "home");
  const b = h.addComposer("", astraLabel, "home");
  const listener = h.listeners.get("agent/pre-step")![0];
  await listener({ messages: [{ id: "unknown" }] }, async () => ({ kind: "enter" }));
  toggle(b);
  h.fire("submit", { target: { closest: () => b.root } });
  a.root.isConnected = false;
  const unknown = opening("unknown");
  for (let i = 0; i < 2; i++) assert.equal(h.runRequest("turn/start", unknown), unknown);
  assert.equal(h.runRequest("turn/start", opening("real")).serviceTier, "priority");
});
