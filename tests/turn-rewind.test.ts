import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../extensions/turn-rewind/", import.meta.url);
const manifest = JSON.parse(readFileSync(new URL("codexpp.json", root), "utf8"));
const source = (manifest.renderer as string[])
  .map((name) => readFileSync(new URL(name, root), "utf8"))
  .join("\n");

const MARK = "turn-rewind-menu";
const PANEL = "turn-rewind-panel";
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

function matches(element: any, selector: string) {
  if (selector === '[role="menu"]') return element.getAttribute("role") === "menu";
  if (selector === '[role="menuitem"]') return element.getAttribute("role") === "menuitem";
  if (selector === "[aria-haspopup]") return element.hasAttribute("aria-haspopup");
  if (selector === "[data-codex-plus-ext]") return element.hasAttribute("data-codex-plus-ext");
  const marked = selector.match(/^\[data-codex-plus-ext="(.*)"\]$/);
  if (marked) return element.getAttribute("data-codex-plus-ext") === marked[1];
  return false;
}

function descendants(element: any): any[] {
  const list: any[] = [];
  for (const child of element.children) list.push(child, ...descendants(child));
  return list;
}

function createElement(tagName: string) {
  const element: any = {
    nodeType: 1,
    tagName: tagName.toUpperCase(),
    className: "",
    textContent: "",
    hidden: false,
    disabled: false,
    title: "",
    type: "",
    style: {},
    attributes: new Map<string, string>(),
    children: [] as any[],
    parentElement: null as any,
    previousElementSibling: null as any,
    listeners: new Map<string, Function[]>(),
    setAttribute(name: string, value: unknown) { this.attributes.set(name, String(value)); },
    getAttribute(name: string) { return this.attributes.has(name) ? this.attributes.get(name) : null; },
    hasAttribute(name: string) { return this.attributes.has(name); },
    addEventListener(type: string, handler: Function) {
      this.listeners.set(type, [...(this.listeners.get(type) || []), handler]);
    },
    dispatchEvent(event: any) {
      for (const handler of this.listeners.get(event.type) || []) handler(event);
      return true;
    },
    append(...nodes: any[]) {
      for (const node of nodes) {
        node.parentElement = this;
        this.children.push(node);
      }
    },
    remove() {
      if (!this.parentElement) return;
      const index = this.parentElement.children.indexOf(this);
      if (index >= 0) this.parentElement.children.splice(index, 1);
      this.parentElement = null;
    },
    insertAdjacentElement(position: string, node: any) {
      if (position !== "afterend" || !this.parentElement) return null;
      const siblings = this.parentElement.children;
      const index = siblings.indexOf(this);
      siblings.splice(index + 1, 0, node);
      node.parentElement = this.parentElement;
      node.previousElementSibling = this;
      if (siblings[index + 2]) siblings[index + 2].previousElementSibling = node;
      return node;
    },
    closest(selector: string) {
      for (let node: any = this; node; node = node.parentElement) if (matches(node, selector)) return node;
      return null;
    },
    querySelectorAll(selector: string) { return descendants(this).filter((node) => matches(node, selector)); },
    querySelector(selector: string) { return this.querySelectorAll(selector)[0] || null; },
    matches(selector: string) { return matches(this, selector); },
    click() {
      this.dispatchEvent({ type: "click", preventDefault() {}, stopPropagation() {} });
    },
  };
  return element;
}

function harness(options: { enhancements?: boolean; menus?: boolean } = {}) {
  const body = createElement("body");
  const document: any = {
    body,
    createElement,
    querySelectorAll: (selector: string) => [body, ...descendants(body)].filter((node) => matches(node, selector)),
  };
  const listeners = new Map<string, Set<Function>>();
  const cleanups: Array<() => void> = [];
  const scans: Array<{ handler: () => void; phase: string }> = [];
  const observers: any[] = [];
  const timers = new Map<number, Function>();
  const toasts: string[] = [];
  const diagnostics: Array<[string, any]> = [];
  let timerId = 1;
  let enhancements = options.enhancements !== false;

  const setTimeoutFake = (handler: Function, delay?: number) => {
    const id = timerId++;
    timers.set(id, handler);
    return id;
  };
  const clearTimeoutFake = (id?: number) => { if (id) timers.delete(id); };

  class MutationObserverFake {
    callback: Function;
    connected = false;
    disconnects = 0;
    constructor(callback: Function) { this.callback = callback; observers.push(this); }
    observe() { this.connected = true; }
    disconnect() { this.connected = false; this.disconnects += 1; }
  }
  class KeyboardEventFake {
    type: string;
    constructor(type: string, init: any = {}) { this.type = type; Object.assign(this, init); }
  }

  const ctx: any = {
    get enhancementsEnabled() { return enhancements; },
    native: {
      services: async () => ({}),
      loadModule: () => new Promise(() => {}),
      diagnostic: (event: string, detail: any) => diagnostics.push([event, detail]),
    },
    toast(message: string) { toasts.push(message); return { ok: true }; },
    on(event: string, handler: Function) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(handler);
      const dispose = () => {
        listeners.get(event)!.delete(handler);
        if (!listeners.get(event)!.size) listeners.delete(event);
      };
      cleanups.push(dispose);
      return dispose;
    },
    onScan(handler: () => void, scanOptions: { phase?: string } = {}) {
      const entry = { handler, phase: scanOptions.phase || "deferred" };
      scans.push(entry);
      const dispose: any = () => {
        const index = scans.indexOf(entry);
        if (index >= 0) scans.splice(index, 1);
      };
      dispose.run = () => handler();
      cleanups.push(dispose);
      return dispose;
    },
    effect(fn: () => void | (() => void)) {
      const cleanup = fn();
      if (typeof cleanup === "function") cleanups.push(cleanup);
      return cleanup;
    },
  };

  let branch: any = null;
  let menu: any = null;
  if (options.menus !== false) {
    menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    branch = document.createElement("button");
    branch.setAttribute("role", "menuitem");
    branch.className = "native-item";
    branch.textContent = "分支到新聊天";
    menu.append(branch);
    body.append(menu);
  }

  const window: any = {
    document,
    setTimeout: setTimeoutFake,
    clearTimeout: clearTimeoutFake,
    crypto: { randomUUID: () => "test-uuid" },
  };

  const factory = new Function(
    "codexPlus", "window", "document", "MutationObserver", "KeyboardEvent", "setTimeout", "clearTimeout",
    `${source}\nreturn { controller: () => codexPlusTurnRewind, enabled: codexPlusTurnRewindEnabled };`,
  );
  const api = factory(
    { extension: (apply: (value: any) => void) => apply(ctx) },
    window, document, MutationObserverFake, KeyboardEventFake, setTimeoutFake, clearTimeoutFake,
  );

  const emit = (event: string, ...args: any[]) => [...(listeners.get(event) || [])].forEach((handler) => handler(...args));
  const dispose = () => { while (cleanups.length) cleanups.pop()!(); };
  return {
    window, document, ctx, api, observers, timers, scans, listeners, toasts, diagnostics,
    menu, branch, emit, dispose, setEnhancements: (value: boolean) => { enhancements = value; },
  };
}

function menuItems(env: ReturnType<typeof harness>) {
  return env.document.querySelectorAll(`[data-codex-plus-ext="${MARK}"]`);
}

test("清单声明 native 权限，按清单顺序加载，扫描步骤为轻量扫描", () => {
  const env = harness();
  assert.equal(manifest.id, "turn-rewind");
  assert.deepEqual(manifest.renderer, ["controller.js", "main.js"]);
  assert.deepEqual(manifest.permissions, { native: true });
  assert.deepEqual(manifest.privateData, { indexedDB: ["codex-plus-turn-rewind"] });
  assert.equal(manifest.permissions.routes, undefined, "没有后端路由");
  assert.deepEqual(env.scans.map((scan) => scan.phase), ["light"], "轮次回退跟着轻量扫描");
  assert.equal(menuItems(env).length, 1, "装上即补菜单项");
});

test("扫描补菜单，设置变更立即对齐，心跳不叫醒未变的总开关", () => {
  const env = harness({ enhancements: false });
  assert.equal(menuItems(env).length, 0);

  // 总开关没变：心跳不叫醒这个只跟改动走的功能。
  env.emit("settings/loaded", { reason: "heartbeat" });
  assert.equal(env.observers.length, 0, "心跳不重建观察器");

  // 页面外把总开关打开：心跳发现变化后也要对齐。
  env.setEnhancements(true);
  env.emit("settings/loaded", { reason: "heartbeat" });
  const first = menuItems(env)[0];
  assert.ok(first);
  assert.equal(first.previousElementSibling, env.branch);
  assert.equal(first.getAttribute("role"), "menuitem");
  assert.equal(first.getAttribute("aria-disabled"), "true", "无法识别消息时保留点击并标注不可用");
  assert.match(first.title, /无法唯一识别/);
  assert.equal(env.observers.length, 1);

  env.setEnhancements(false);
  env.emit("settings/changed", { key: "codexAppEnhancementsEnabled", value: false });
  assert.equal(menuItems(env).length, 0, "页面里关掉总开关立即撤下");
  assert.equal(env.observers.at(-1)?.connected, false, "观察器断开");

  env.setEnhancements(true);
  env.emit("settings/changed", { key: "codexAppEnhancementsEnabled", value: true });
  assert.equal(menuItems(env).length, 1, "再打开后恢复");
  assert.equal(env.observers.at(-1)?.connected, true, "观察器重新监听");

  env.setEnhancements(false);
  env.emit("settings/loaded", { reason: "startup" });
  assert.equal(menuItems(env).length, 0, "启动读到设置时也对齐");
});

test("总开关关闭时装上不建观察器，开启后按扫描补菜单", () => {
  const env = harness({ enhancements: false });
  assert.equal(menuItems(env).length, 0);
  assert.equal(env.observers.length, 0);

  env.setEnhancements(true);
  env.scans[0].handler();
  assert.equal(menuItems(env).length, 1, "轻量扫描补上菜单");
  assert.equal(env.observers.length, 1);
});

test("卸载撤掉菜单、观察器、定时器、监听、状态面板和 window 全局", () => {
  const env = harness();
  assert.equal(menuItems(env).length, 1);
  const panel = env.document.createElement("section");
  panel.setAttribute("data-codex-plus-ext", PANEL);
  env.document.body.append(panel);

  // 菜单变化会排一次刷新；卸载时这个定时器也必须撤掉。
  env.observers[0].callback([{ target: env.menu, addedNodes: [] }]);
  assert.ok(env.timers.size > 0, "菜单变化排了刷新定时器");
  const scan = env.scans[0].handler;

  env.dispose();

  assert.equal(menuItems(env).length, 0, "菜单项移除");
  assert.equal(env.document.querySelectorAll(`[data-codex-plus-ext="${PANEL}"]`).length, 0, "状态面板移除");
  assert.equal(env.observers.every((observer) => !observer.connected), true, "观察器断开");
  assert.equal(env.timers.size, 0, "定时器清除");
  assert.equal(env.listeners.size, 0, "settings 监听撤销");
  assert.equal(env.scans.length, 0, "扫描步骤撤销");
  assert.equal(env.window.__codexPlusTurnRewind, undefined, "控制器全局删除");
  assert.equal(env.window.__codexPlusTurnRewindMenuCleanup, undefined, "清理函数全局删除");
  assert.equal(env.api.controller(), null);

  scan();
  env.emit("settings/changed", { key: "codexAppEnhancementsEnabled", value: true });
  assert.equal(menuItems(env).length, 0, "卸载后不再注入");
  assert.equal(env.observers.every((observer) => !observer.connected), true);
});

test("包启用即开启，不再读旧 turnRewind 设置；只服从功能总开关", () => {
  const env = harness();
  const controller = env.api.controller();
  const manager = {
    getHostId: () => "local",
    getConversation: () => ({ historyMode: "paginated", resumeState: "resumed" }),
  };
  controller.registerManager("thread-1", manager);
  assert.equal(controller.canRun("thread-1", "turn-1"), true, "没有旧设置也能用");

  env.setEnhancements(false);
  env.emit("settings/changed", { key: "codexAppEnhancementsEnabled", value: false });
  assert.equal(controller.canRun("thread-1", "turn-1"), false, "总开关关闭后不可用");

  controller.registerManager("thread-2", { ...manager, getHostId: () => "remote" });
  env.setEnhancements(true);
  env.emit("settings/changed", { key: "codexAppEnhancementsEnabled", value: true });
  assert.equal(controller.canRun("thread-2", "turn-1"), false, "只支持本地聊天");
});

test("旧内置开关与停用集合已从包中移除", () => {
  assert.ok(!source.includes("codexAppTurnRewind"));
  assert.ok(!source.includes("codexPlusSettings"));
  assert.ok(!source.includes("__codexPlusBuiltinInactive"));
});

test("回退提示词与结果解析保持宿主版行为", () => {
  const env = harness();
  const controller = env.api.controller();
  const record = {
    items: [
      { type: "userMessage", content: [{ type: "text", text: "改一下" }, { type: "image" }] },
      { type: "assistant", text: "已修改" },
      { type: "agentMessage", content: "完成" },
    ],
  };
  assert.equal(controller.inputText(record), "改一下");
  assert.equal(controller.assistantText(record), "已修改\n完成");

  const prompt = controller.buildPrompt("thread-1", "turn-1", "token1", [{ turnId: "turn-1" }]);
  assert.match(prompt, /【Codex 回退执行请求 token1】/);
  assert.match(prompt, /会话 ID：thread-1/);
  assert.match(prompt, /目标轮次 ID：turn-1/);
  assert.match(prompt, /\[\{"turnId":"turn-1"\}\]/);

  const valid = `CODEX_REWIND_RESULT_token1={"status":"complete","undone":[],"unresolved":[],"verification":[]}`;
  assert.deepEqual(controller.parseResult(valid, "token1"), { status: "complete", undone: [], unresolved: [], verification: [] });
  assert.throws(() => controller.parseResult(`${valid}\n${valid}`, "token1"), /唯一的回滚结果/);
  assert.throws(() => controller.parseResult("CODEX_REWIND_RESULT_token1={\"status\":\"complete\"}", "token1"), /格式不完整/);
});

test("接口不可用时点击菜单给出原因，不启动回退", async () => {
  const env = harness();
  const button = menuItems(env)[0];
  button.click();
  await flush();
  assert.equal(env.toasts.length, 1);
  assert.match(env.toasts[0], /无法唯一识别此消息的聊天和轮次/);
  assert.equal(env.diagnostics.length, 1);
  assert.equal(env.diagnostics[0][0], "turn_rewind_unavailable");
  assert.equal(button.disabled, false, "点击结束恢复按钮");
});

// 从主仓迁移的三份渲染测试保持独立进程，和原先的 spawn 运行方式一致。
for (const name of ["turn-rewind-controller.cjs", "turn-rewind-export.cjs", "turn-rewind-menu.cjs"]) {
  test(`迁移的渲染测试：${name}`, () => {
    const file = new URL(name, import.meta.url).pathname;
    const output = execFileSync(process.execPath, [file], { encoding: "utf8" });
    assert.match(output, /^PASS:/m);
  });
}
