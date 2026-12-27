// 容量不足自动重试官方拓展包：直接执行真实 main.js，覆盖点击、等待、上限、
// 对话框隔离、卸载清理与重装不叠加。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const packageDir = path.resolve(import.meta.dirname, "../extensions/capacity-auto-retry");
const manifest = JSON.parse(readFileSync(path.join(packageDir, "codexpp.json"), "utf8"));
const mainSource = readFileSync(path.join(packageDir, "main.js"), "utf8");

type FakeElement = {
  tagName: string;
  attributes: Record<string, string>;
  children: FakeElement[];
  parent: FakeElement | null;
  style: Record<string, unknown>;
  disabled: boolean;
  hidden: boolean;
  isConnected: boolean;
  clickCount: number;
  listeners: Record<string, Array<(event: unknown) => void>>;
  id: string;
  _text: string;
  textContent: string;
  setAttribute(name: string, value: unknown): void;
  getAttribute(name: string): string | null;
  addEventListener(type: string, handler: (event: unknown) => void): void;
  removeEventListener(type: string, handler: (event: unknown) => void): void;
  appendChild(node: FakeElement): FakeElement;
  click(): void;
  closest(selector: string): FakeElement | null;
  getBoundingClientRect(): { width: number; height: number };
  querySelector(selector: string): FakeElement | null;
  querySelectorAll(selector: string): FakeElement[];
  remove(): void;
};

function matchesSimple(element: FakeElement, selector: string): boolean {
  const text = selector.trim();
  if (!text) return false;
  const attrPattern = /\[([\w-]+)(?:=("([^"]*)"|'([^']*)'))?\]/g;
  let rest = text;
  let match = attrPattern.exec(text);
  while (match) {
    const name = match[1];
    const expected = match[3] ?? match[4];
    const actual = element.attributes[name];
    if (expected === undefined ? actual === undefined : actual !== expected) return false;
    match = attrPattern.exec(text);
  }
  rest = rest.replace(attrPattern, "");
  const idMatch = rest.match(/#([\w-]+)/);
  if (idMatch && element.attributes.id !== idMatch[1]) return false;
  rest = rest.replace(/#[\w-]+/, "");
  const tag = rest.trim();
  if (tag && element.tagName !== tag.toUpperCase()) return false;
  return true;
}

function matchesSelector(element: FakeElement, selector: string): boolean {
  return selector.split(",").some((part) => matchesSimple(element, part));
}

function descendants(element: FakeElement): FakeElement[] {
  const out: FakeElement[] = [];
  for (const child of element.children) out.push(child, ...descendants(child));
  return out;
}

function createElement(tag: string): FakeElement {
  const element: FakeElement = {
    tagName: tag.toUpperCase(),
    attributes: {},
    children: [],
    parent: null,
    style: {},
    id: "",
    disabled: false,
    hidden: false,
    get isConnected() {
      return !this.parent || this.parent.tagName === "BODY" || this.parent.isConnected;
    },
    clickCount: 0,
    listeners: {},
    _text: "",
    get textContent() {
      if (this.children.length) return this.children.map((child) => child.textContent).join("");
      return this._text;
    },
    set textContent(value) {
      this._text = String(value ?? "");
      this.children = [];
    },
    setAttribute(name: string, value: unknown) {
      this.attributes[name] = String(value);
      if (name === "id") this.id = String(value);
    },
    getAttribute(name: string) {
      return Object.hasOwn(this.attributes, name) ? this.attributes[name] : null;
    },
    addEventListener(type: string, handler: (event: unknown) => void) {
      (this.listeners[type] ||= []).push(handler);
    },
    removeEventListener(type: string, handler: (event: unknown) => void) {
      this.listeners[type] = (this.listeners[type] || []).filter((item) => item !== handler);
    },
    appendChild(node: FakeElement) {
      node.parent = this;
      this.children.push(node);
      return node;
    },
    click() {
      this.clickCount += 1;
      for (const handler of [...(this.listeners.click || [])]) {
        handler({ currentTarget: this, preventDefault() {} });
      }
    },
    closest(selector: string): FakeElement | null {
      let node: FakeElement | null = this;
      while (node) {
        if (matchesSelector(node, selector)) return node;
        node = node.parent;
      }
      return null;
    },
    getBoundingClientRect() {
      return this.attributes.rect === "hidden" ? { width: 0, height: 0 } : { width: 100, height: 30 };
    },
    querySelector(selector: string): FakeElement | null {
      return this.querySelectorAll(selector)[0] ?? null;
    },
    querySelectorAll(selector: string): FakeElement[] {
      return descendants(this).filter((node) => matchesSelector(node, selector));
    },
    remove() {
      if (!this.parent) return;
      this.parent.children = this.parent.children.filter((child) => child !== this);
      this.parent = null;
    },
  };
  return element;
}

type Config = Record<string, unknown>;

function createEnvironment() {
  const body = createElement("body");
  const main = createElement("main");
  body.appendChild(main);
  let now = 1_000_000;
  let timerSeq = 0;
  const timers = new Map<number, { handler: () => void; at: number }>();
  const window: Record<string, any> = {
    setTimeout(handler: () => void, delay?: number) {
      timerSeq += 1;
      timers.set(timerSeq, { handler, at: now + Math.max(0, Number(delay) || 0) });
      return timerSeq;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
  };
  const document = {
    body,
    documentElement: body,
    getElementById(id: string): FakeElement | null {
      return descendants(body).find((node) => node.id === id) || null;
    },
    querySelector(selector: string): FakeElement | null {
      if (selector === "main") return main;
      return descendants(body).find((node) => matchesSelector(node, selector)) || null;
    },
    querySelectorAll(selector: string): FakeElement[] {
      return descendants(body).filter((node) => matchesSelector(node, selector));
    },
    createElement(tag: string): FakeElement {
      return createElement(tag);
    },
  };
  return {
    body,
    main,
    document,
    window,
    DateStub: { now: () => now },
    advance(ms: number) {
      const target = now + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, timer]) => timer.at <= target)
          .sort((a, b) => a[1].at - b[1].at);
        if (!due.length) break;
        const [id, timer] = due[0];
        timers.delete(id);
        now = Math.max(now, timer.at);
        timer.handler();
      }
      now = target;
    },
    get now() {
      return now;
    },
    get timerCount() {
      return timers.size;
    },
  };
}

function applyPackage(
  environment: ReturnType<typeof createEnvironment>,
  config: Config = {},
) {
  const toasts: Array<{ message: string; options?: unknown }> = [];
  let cleanup: (() => void) | void;
  let cleaned = false;
  const runCleanup = () => {
    if (cleaned) return;
    cleaned = true;
    cleanup?.();
  };
  const listeners = new Map<string, () => void>();
  const ctx = {
    enhancementsEnabled: true,
    currentSessionId: () => "session-current",
    on(event: string, handler: () => void) { listeners.set(event, handler); },
    config: { ...config },
    toast(message: string, options?: unknown) {
      toasts.push({ message, options });
      return true;
    },
    effect(fn: () => (() => void) | void) {
      cleanup = fn();
      return runCleanup;
    },
  };
  const codexPlus = {
    extension(definition: ((value: typeof ctx) => void) | { apply(value: typeof ctx): void }) {
      if (typeof definition === "function") definition(ctx);
      else definition.apply(ctx);
    },
  };
  new Function(
    "codexPlus",
    "document",
    "window",
    "Date",
    mainSource,
  )(codexPlus, environment.document, environment.window, environment.DateStub);
  const api = environment.window.__codexPlusCapacityAutoRetry;
  assert.ok(api, "真实包应当登记调试入口");
  return { api, toasts, dispose: runCleanup,
    select(id: string) { ctx.currentSessionId = () => id; },
    setMaster(enabled: boolean) {
    ctx.enhancementsEnabled = enabled;
    listeners.get("settings/changed")?.();
  } };
}

function createHarness(config: Config = {}) {
  const environment = createEnvironment();
  const runtime = applyPackage(environment, config);
  return {
    ...environment,
    ...runtime,
    activeTimerCount() {
      return environment.timerCount;
    },
    mountAgain(nextConfig: Config = config) {
      return applyPackage(environment, nextConfig);
    },
  };
}

function addCapacityBanner(
  harness: ReturnType<typeof createHarness> | ReturnType<typeof createEnvironment>,
  { label = "重试", disabled = false, extraText = "", message = "Selected model is at capacity. Please try a different model.", sessionId = "session-current", rect = "visible" } = {},
) {
  const aside = createElement("aside");
  if (sessionId) aside.setAttribute("data-thread-id", sessionId);
  if (rect === "hidden") aside.setAttribute("rect", "hidden");
  const text = createElement("span");
  text.textContent = message + extraText;
  const button = createElement("button");
  button.textContent = label;
  button.disabled = disabled;
  aside.appendChild(text);
  aside.appendChild(button);
  harness.main.appendChild(aside);
  return { aside, button };
}

function baseConfig(overrides: Config = {}): Config {
  return {
    intervalSeconds: 0,
    maxAttempts: 3,
    ...overrides,
  };
}

test("清单与默认配置符合独立包契约", () => {
  assert.equal(manifest.id, "capacity-auto-retry");
  assert.equal(manifest.version, "1.0.2");
  assert.deepEqual(manifest.renderer, ["main.js"]);
  assert.equal(manifest.config.intervalSeconds.default, 0);
  assert.equal(manifest.config.intervalSeconds.min, 0);
  assert.equal(manifest.config.intervalSeconds.max, 600);
  assert.equal(manifest.config.maxAttempts.default, 15);
  assert.equal(manifest.config.maxAttempts.min, 1);
  assert.equal(manifest.config.maxAttempts.max, 200);
});

test("容量横幅出现后按一次按钮，且只按一次", () => {
  const harness = createHarness(baseConfig());
  const { button } = addCapacityBanner(harness);
  harness.api.tick();
  assert.equal(button.clickCount, 1);
  assert.equal(harness.api.state.attempts, 1);
  harness.api.tick();
  assert.equal(button.clickCount, 1, "间隔没到之前不能重复点");
});

test("间隔 0 秒仍有一秒地板值，配置范围被安全收窄", () => {
  const harness = createHarness(baseConfig({ intervalSeconds: 999, maxAttempts: 0 }));
  const { button } = addCapacityBanner(harness);
  assert.equal(harness.api.intervalSeconds(), 600);
  assert.equal(harness.api.maxAttempts(), 1);

  const floor = createHarness();
  addCapacityBanner(floor);
  assert.equal(floor.api.intervalSeconds(), 0);
  assert.equal(floor.api.maxAttempts(), 15);
  assert.equal(floor.api.waitMs(), 1000);

  harness.api.tick();
  const firstAttemptAt = harness.api.state.nextAttemptAt;
  assert.equal(firstAttemptAt - harness.now, 600_000);
  harness.advance(599_999);
  assert.equal(button.clickCount, 1);
  harness.advance(1);
  assert.equal(button.clickCount, 1, "达到上限 1 次后不再点");
});

test("原生倒计时在跑时也立刻接管", () => {
  const harness = createHarness(baseConfig());
  const { button } = addCapacityBanner(harness, { extraText: " 10 秒后重试" });
  harness.api.tick();
  assert.equal(button.clickCount, 1);
  assert.equal(harness.api.state.nativeCountdown, true);
  const chip = harness.body.children.find((node) => node.id === "codex-plus-capacity-auto-retry");
  const label = chip?.querySelector("[data-codex-plus-capacity-retry-text]");
  assert.match(String(label?.textContent), /已接管原生倒计时/);
  harness.advance(1100);
  assert.equal(button.clickCount, 2);
});

test("达到次数上限后停手并提示", () => {
  const harness = createHarness(baseConfig({ maxAttempts: 2 }));
  const { button } = addCapacityBanner(harness);
  harness.api.tick();
  harness.advance(1500);
  assert.equal(button.clickCount, 2);
  harness.advance(60_000);
  assert.equal(button.clickCount, 2);
  assert.equal(harness.api.state.exhausted, true);
  assert.equal(harness.toasts.length, 1);
  assert.match(harness.toasts[0].message, /已达上限 2 次/);
});

test("按钮在重试途中被禁用时不点", () => {
  const harness = createHarness(baseConfig());
  const { button } = addCapacityBanner(harness, { disabled: true });
  harness.api.tick();
  assert.equal(button.clickCount, 0);
  button.disabled = false;
  harness.advance(2500);
  assert.equal(button.clickCount, 1);
});

test("横幅消失后计数复位、浮标隐藏", () => {
  const harness = createHarness(baseConfig());
  const { aside } = addCapacityBanner(harness);
  harness.api.tick();
  assert.equal(harness.api.state.attempts, 1);
  aside.remove();
  for (let i = 0; i < 4; i += 1) harness.advance(2500);
  assert.equal(harness.api.state.attempts, 0);
  const chip = harness.body.children.find((node) => node.id === "codex-plus-capacity-auto-retry");
  assert.equal(chip?.style.display, "none");
});

test("对话框和其它按钮不会被误点", () => {
  const harness = createHarness(baseConfig());
  const dialog = harness.main.appendChild(createElement("div"));
  dialog.setAttribute("role", "dialog");
  const aside = createElement("aside");
  const dialogButton = createElement("button");
  dialogButton.textContent = "重试";
  aside.appendChild(dialogButton);
  dialog.appendChild(aside);
  const unrelated = createElement("button");
  unrelated.textContent = "重试";
  harness.body.appendChild(unrelated);
  harness.api.tick();
  assert.equal(dialogButton.clickCount, 0);
  assert.equal(unrelated.clickCount, 0);
});

test("普通错误、其他会话和隐藏横幅都不会自动重试", () => {
  const harness = createHarness(baseConfig());
  const fixtures = [
    addCapacityBanner(harness, { message: "文件同步失败" }),
    addCapacityBanner(harness, { message: "权限不足" }),
    addCapacityBanner(harness, { message: "网络错误" }),
    addCapacityBanner(harness, { sessionId: "session-background" }),
    addCapacityBanner(harness, { rect: "hidden" }),
    addCapacityBanner(harness, { sessionId: "" }),
  ];
  harness.advance(4000);
  for (const { button } of fixtures) assert.equal(button.clickCount, 0);
});

test("新横幅与当前会话一致才重试，切换会话后旧横幅立即停用", () => {
  const harness = createHarness(baseConfig());
  const current = addCapacityBanner(harness, { message: "模型容量不足，请稍后重试" });
  harness.api.tick();
  assert.equal(current.button.clickCount, 1);
  current.aside.setAttribute("data-thread-id", "session-background");
  harness.advance(4000);
  assert.equal(current.button.clickCount, 1);
});

test("同会话较新的普通错误会阻止点击较旧的容量横幅", () => {
  const harness = createHarness(baseConfig());
  const capacity = addCapacityBanner(harness);
  const latest = addCapacityBanner(harness, { message: "文件同步失败" });
  harness.advance(4000);
  assert.equal(capacity.button.clickCount, 0);
  assert.equal(latest.button.clickCount, 0);
});

test("卸载清除 timer、chip、监听和调试入口，之后不再运行", () => {
  const harness = createHarness(baseConfig());
  const { button } = addCapacityBanner(harness);
  harness.advance(2100);
  assert.equal(button.clickCount, 1);
  const chip = harness.document.getElementById("codex-plus-capacity-auto-retry");
  const resume = chip?.querySelector("[data-codex-plus-capacity-retry-resume]");
  const stop = chip?.querySelector("[data-codex-plus-capacity-retry-stop]");
  assert.equal(resume?.listeners.click?.length, 1);
  assert.equal(stop?.listeners.click?.length, 1);

  harness.dispose();
  assert.equal(harness.api.state.timer, null);
  assert.equal(harness.activeTimerCount(), 0);
  assert.equal(harness.document.getElementById("codex-plus-capacity-auto-retry"), null);
  assert.equal(resume?.listeners.click?.length, 0);
  assert.equal(stop?.listeners.click?.length, 0);
  assert.equal(harness.window.__codexPlusCapacityAutoRetry, undefined);
  const clickedBefore = button.clickCount;
  harness.advance(120_000);
  assert.equal(button.clickCount, clickedBefore);
});

test("卸载后重装只有一个运行实例，定时器与状态不叠加", () => {
  const harness = createHarness(baseConfig());
  const { button } = addCapacityBanner(harness);
  harness.advance(2100);
  assert.equal(button.clickCount, 1);
  harness.dispose();
  const second = harness.mountAgain();
  assert.notEqual(second.api, harness.api, "重装应创建新的实例状态");
  assert.equal(second.api.state.attempts, 0);
  harness.advance(2100);
  assert.equal(button.clickCount, 2, "重装后只允许新实例点一次");
  assert.equal(second.api.state.attempts, 1);
  second.dispose();
});

test("总开关关闭后停止重试，重新启用只创建一个计时器", () => {
  const h = createHarness();
  h.setMaster(false);
  assert.equal(h.activeTimerCount(), 0);
  h.api.tick();
  assert.equal(h.activeTimerCount(), 0);
  h.setMaster(true);
  h.setMaster(true);
  assert.equal(h.activeTimerCount(), 1);
  h.dispose();
  assert.equal(h.activeTimerCount(), 0);
});

test("切换会话时重试间隔和上限独立，切回不会重置已用次数", () => {
  const h = createHarness(baseConfig({ maxAttempts: 1 }));
  const a = addCapacityBanner(h);
  const b = addCapacityBanner(h, { sessionId: "second" });
  h.api.tick();
  h.advance(1200);
  assert.equal(h.api.state.exhausted, true);
  h.select("second");
  h.api.tick();
  assert.equal(b.button.clickCount, 1);
  h.select("local:session-current");
  h.api.tick();
  h.advance(5000);
  assert.equal(a.button.clickCount, 1);
  assert.equal(h.api.state.exhausted, true);
});

test("暂停只作用于本会话，在其他会话等待后返回仍然暂停", () => {
  const h = createHarness(baseConfig());
  const a = addCapacityBanner(h);
  h.api.tick();
  const chip = h.document.getElementById("codex-plus-capacity-auto-retry")!;
  chip.querySelector("[data-codex-plus-capacity-retry-stop]")!.click();
  h.select("empty");
  h.api.tick();
  assert.equal(chip.style.display, "none");
  h.advance(10000);
  h.select("session-current");
  h.api.tick();
  assert.equal(a.button.clickCount, 1);
  assert.equal(h.api.state.userPaused, true);
  chip.querySelector("[data-codex-plus-capacity-retry-resume]")!.click();
  assert.equal(a.button.clickCount, 2);
});

test("切换会话瞬间点击旧浮标不能触发新对话重试或清空旧对话上限", () => {
  const h = createHarness(baseConfig({ maxAttempts: 1 }));
  const a = addCapacityBanner(h);
  const b = addCapacityBanner(h, { sessionId: "second" });
  h.api.tick();
  h.advance(1500);
  h.select("second");
  h.document.querySelector("[data-codex-plus-capacity-retry-resume]")!.click();
  assert.equal(b.button.clickCount, 0);
  h.select("session-current");
  h.api.tick();
  assert.equal(a.button.clickCount, 1);
});
