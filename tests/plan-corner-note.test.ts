// 角落计划便签（extensions/plan-corner-note）单元测试与生命周期验收：
// 覆盖清单契约、步骤规范化、轮次隔离、右上角「更改」卡片下方挂载与 overlay 回退、
// 原生待办精准隐藏（不误伤兄弟 fixed-content portal）、折叠与关闭交互、
// 以及停用撤销 / 两轮启停无残留重复节点。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const manifest = JSON.parse(
  readFileSync(new URL("../extensions/plan-corner-note/codexpp.json", import.meta.url), "utf8"),
) as {
  id: string;
  name: string;
  version: string;
  engines: { codexpp: number };
  renderer: string[];
  permissions?: { routes?: string[]; native?: boolean };
  config?: Record<string, { type: string; default?: unknown }>;
};
const source = readFileSync(new URL("../extensions/plan-corner-note/main.js", import.meta.url), "utf8");

class FakeElement {
  tagName: string;
  nodeType = 1;
  attrs = new Map<string, string>();
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  listeners = new Map<string, Array<(e: any) => void>>();
  rect = { x: 0, y: 0, width: 300, height: 60, top: 0, left: 0, right: 300, bottom: 60 };
  _text = "";
  _innerHTML = "";
  scrollTop = 0;
  scrollHeight = 0;
  clientHeight = 0;
  offsetTop = 0;
  offsetHeight = 24;
  isConnected = true;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get id() {
    return this.attrs.get("id") || "";
  }
  set id(v: string) {
    this.attrs.set("id", v);
  }
  get className() {
    return this.attrs.get("class") || "";
  }
  set className(v: string) {
    this.attrs.set("class", v);
  }
  get childElementCount() {
    return this.children.length;
  }
  get firstElementChild() {
    return this.children[0] || null;
  }
  get textContent(): string {
    if (this.children.length) return this.children.map((c) => c.textContent).join("");
    return this._text;
  }
  set textContent(v: string) {
    this.children = [];
    this._innerHTML = "";
    this._text = String(v ?? "");
  }
  get innerHTML() {
    return this._innerHTML;
  }
  set innerHTML(v: string) {
    this.children = [];
    this._innerHTML = String(v ?? "");
  }

  setAttribute(name: string, value: string) {
    const str = String(value);
    this.attrs.set(name, str);
    if (name.startsWith("data-")) {
      const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = str;
    }
  }
  getAttribute(name: string) {
    return this.attrs.has(name) ? this.attrs.get(name)! : null;
  }
  hasAttribute(name: string) {
    return this.attrs.has(name);
  }
  removeAttribute(name: string) {
    this.attrs.delete(name);
    if (name.startsWith("data-")) {
      const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      delete this.dataset[camel];
    }
  }
  appendChild(child: FakeElement) {
    if (child.parentElement) child.remove();
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  append(...nodes: FakeElement[]) {
    for (const n of nodes) this.appendChild(n);
  }
  remove() {
    if (!this.parentElement) return;
    this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
    this.parentElement = null;
  }
  contains(node: FakeElement | null): boolean {
    let cur: FakeElement | null = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentElement;
    }
    return false;
  }
  getBoundingClientRect() {
    return this.rect;
  }
  addEventListener(type: string, fn: (e: any) => void) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type)!.push(fn);
  }
  dispatch(type: string, event: any = {}) {
    const payload = { target: this, button: 0, stopPropagation() {}, preventDefault() {}, ...event };
    for (const fn of this.listeners.get(type) || []) fn(payload);
  }
  click() {
    this.dispatch("click");
  }
  matches(selector: string): boolean {
    return selector.split(",").some((part) => matchesSimpleSelector(this, part.trim()));
  }
  closest(selector: string): FakeElement | null {
    let cur: FakeElement | null = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector: string): FakeElement[] {
    const out: FakeElement[] = [];
    const walk = (node: FakeElement) => {
      for (const child of node.children) {
        if (child.matches(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function matchesSimpleSelector(el: FakeElement, sel: string): boolean {
  if (!sel) return false;
  // 支持标签 + 类 + 属性 + 简单后代（如 "svg circle"）
  const parts = sel.split(/\s+/).filter(Boolean);
  if (parts.length > 1) {
    const last = parts[parts.length - 1];
    if (!matchesAtom(el, last)) return false;
    let anc = el.parentElement;
    let idx = parts.length - 2;
    while (anc && idx >= 0) {
      if (matchesAtom(anc, parts[idx])) idx -= 1;
      anc = anc.parentElement;
    }
    return idx < 0;
  }
  return matchesAtom(el, parts[0]);
}

function matchesAtom(el: FakeElement, atom: string): boolean {
  let rest = atom;
  const tagMatch = /^[a-zA-Z0-9_-]+/.exec(rest);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  const classMatches = rest.match(/\.[a-zA-Z0-9_-]+/g) || [];
  const elClasses = new Set(el.className.split(/\s+/).filter(Boolean));
  for (const cls of classMatches) {
    if (!elClasses.has(cls.slice(1))) return false;
  }
  const attrRegex = /\[([^\]=]+)(?:="([^"]*)")?\]/g;
  let m: RegExpExecArray | null;
  while ((m = attrRegex.exec(rest))) {
    const [, attrName, attrVal] = m;
    if (attrVal === undefined) {
      if (!el.hasAttribute(attrName)) return false;
    } else if (el.getAttribute(attrName) !== attrVal) {
      return false;
    }
  }
  return true;
}

function createFakeDom() {
  const root = new FakeElement("html");
  const head = new FakeElement("head");
  const body = new FakeElement("body");
  root.append(head, body);
  root.setAttribute("lang", "zh-CN");

  const doc = {
    documentElement: root,
    head,
    body,
    hidden: false,
    createElement: (tag: string) => new FakeElement(tag),
    getElementById: (id: string) => root.querySelectorAll("*").find((n) => n.id === id) || null,
    querySelectorAll: (sel: string) => root.querySelectorAll(sel),
    querySelector: (sel: string) => root.querySelector(sel),
  };

  const winListeners = new Map<string, Set<(e: any) => void>>();
  const win = {
    innerWidth: 1440,
    innerHeight: 900,
    navigator: { language: "zh-CN" },
    requestAnimationFrame: (fn: () => void) => {
      fn();
      return 1;
    },
    addEventListener(type: string, fn: (e: any) => void) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type)!.add(fn);
    },
    removeEventListener(type: string, fn: (e: any) => void) {
      winListeners.get(type)?.delete(fn);
    },
    dispatch(type: string, event: any = {}) {
      for (const fn of [...(winListeners.get(type) || [])]) {
        fn({ preventDefault() {}, stopPropagation() {}, ...event });
      }
    },
  };

  return { doc, win, body, head };
}

function loadExtension(options: { doc?: any; win?: any; codexPlus?: any } = {}) {
  const sandbox: any = {
    globalThis: {},
    document: options.doc,
    window: options.win,
    navigator: options.win?.navigator || { language: "zh-CN" },
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    codexPlus: options.codexPlus,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: "extensions/plan-corner-note/main.js" });
  return sandbox.__codexPlusPlanCornerNoteCore;
}

function createFakeHost(doc: any, options: { sessionId?: string; config?: Record<string, unknown> } = {}) {
  const storageMap = new Map<string, unknown>();
  const cleanups: Array<() => void> = [];
  const listeners = new Map<string, Set<(...args: any[]) => void>>();
  let overlayRender: ((ctx: { container: FakeElement }) => void | (() => void)) | null = null;
  let configUpdateHandler: ((next: Record<string, unknown>) => boolean) | null = null;
  let scanHandler: (() => void) | null = null;
  let sessionId = options.sessionId ?? "sess-1";

  const overlayContainer = new FakeElement("div");
  doc.body.appendChild(overlayContainer);

  const ctx = {
    id: "plan-corner-note",
    disposed: false,
    enhancementsEnabled: true,
    config: { hideNative: true, keepAfterComplete: true, defaultExpanded: true, ...(options.config || {}) },
    locale: { current: "zh-CN" },
    storage: {
      get: (k: string, fallback: unknown) => (storageMap.has(k) ? storageMap.get(k) : fallback),
      set: (k: string, v: unknown) => storageMap.set(k, v),
      remove: (k: string) => storageMap.delete(k),
    },
    currentSessionId: () => sessionId,
    effect(fn: () => void | (() => void)) {
      const cleanup = fn();
      if (typeof cleanup === "function") cleanups.push(cleanup);
      return () => {
        if (typeof cleanup === "function") cleanup();
      };
    },
    registerSlot(def: { slot: string; render: (arg: { container: FakeElement }) => void | (() => void) }) {
      if (def.slot === "overlay") {
        overlayRender = def.render;
        const c = overlayRender({ container: overlayContainer });
        if (typeof c === "function") cleanups.push(c);
      }
      const dispose: any = () => {};
      dispose.refresh = () => {};
      return dispose;
    },
    onConfigUpdate(fn: (next: Record<string, unknown>) => boolean) {
      configUpdateHandler = fn;
      return () => {
        configUpdateHandler = null;
      };
    },
    on(event: string, fn: (...args: any[]) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(fn);
      return () => listeners.get(event)?.delete(fn);
    },
    listen() {
      return () => {};
    },
    setInterval() {
      return () => {};
    },
    onScan(fn: () => void) {
      scanHandler = fn;
      const dispose: any = () => {
        scanHandler = null;
      };
      dispose.run = () => fn();
      return dispose;
    },
  };

  const codexPlus = {
    extension(apply: (c: typeof ctx) => void) {
      apply(ctx);
      return ctx;
    },
  };

  return {
    ctx,
    codexPlus,
    overlayContainer,
    storageMap,
    setSessionId(next: string) {
      sessionId = next;
    },
    runScan() {
      scanHandler?.();
    },
    updateConfig(next: Record<string, unknown>) {
      ctx.config = { ...ctx.config, ...next };
      return configUpdateHandler?.(ctx.config);
    },
    disposeAll() {
      ctx.disposed = true;
      for (let i = cleanups.length - 1; i >= 0; i -= 1) cleanups[i]();
      cleanups.length = 0;
    },
  };
}

function attachNativePlanFixtures(doc: any, opts: {
  sessionId: string;
  plan: Array<{ step: string; status: string }>;
  explanation?: string | null;
  withSummaryCard?: boolean;
  withSiblingPortalContent?: boolean;
  inProgress?: boolean;
  turnId?: string;
}) {
  const { body } = doc;
  const scroller = new FakeElement("div");
  scroller.className = "thread-scroll-container";
  scroller.rect = { x: 240, y: 44, width: 1180, height: 840, top: 44, left: 240, right: 1420, bottom: 884 };
  body.appendChild(scroller);

  const turnEl = new FakeElement("div");
  turnEl.setAttribute("data-content-search-turn-key", opts.turnId || "turn-1");
  (turnEl as any).__reactFiber$test = {
    memoizedProps: {
      conversationId: opts.sessionId,
      turnId: opts.turnId || "turn-1",
      turn: {
        status: opts.inProgress === false ? "completed" : "in_progress",
        items: [{ type: "todo-list", explanation: opts.explanation ?? null, plan: opts.plan }],
      },
    },
  };
  scroller.appendChild(turnEl);

  let summaryStack: FakeElement | null = null;
  if (opts.withSummaryCard !== false) {
    summaryStack = new FakeElement("div");
    summaryStack.className = "flex max-h-full min-h-0 max-w-full flex-col gap-3 pointer-events-auto";
    summaryStack.rect = { x: 1120, y: 50, width: 300, height: 78, top: 50, left: 1120, right: 1420, bottom: 128 };
    const contentsWrap = new FakeElement("div");
    contentsWrap.className = "contents";
    const summaryPanel = new FakeElement("div");
    summaryPanel.setAttribute("data-summary-panel-variant", "summary");
    summaryPanel.rect = { x: 1120, y: 50, width: 300, height: 78, top: 50, left: 1120, right: 1420, bottom: 128 };
    contentsWrap.appendChild(summaryPanel);
    summaryStack.appendChild(contentsWrap);
    body.appendChild(summaryStack);
  }

  let nativeBar: FakeElement | null = null;
  let triggerWrap: FakeElement | null = null;
  let siblingPortal: FakeElement | null = null;
  if (opts.inProgress !== false) {
    const abovePortal = new FakeElement("div");
    abovePortal.setAttribute("data-above-composer-portal", "true");
    abovePortal.setAttribute("data-above-composer-conversation-id", opts.sessionId);

    nativeBar = new FakeElement("div");
    nativeBar.setAttribute("data-in-progress-fixed-content", "true");
    nativeBar.rect = { x: 500, y: 800, width: 220, height: 32, top: 800, left: 500, right: 720, bottom: 832 };
    (nativeBar as any).__reactFiber$test = {
      memoizedProps: {},
      return: {
        memoizedProps: {
          conversationId: opts.sessionId,
          turnId: opts.turnId || "turn-1",
          isTurnInProgress: true,
          isTurnCancelled: false,
          todoListItem: { type: "todo-list", explanation: opts.explanation ?? null, plan: opts.plan },
        },
      },
    };

    const capsuleRow = new FakeElement("div");
    triggerWrap = new FakeElement("div");
    triggerWrap.className = "max-w-full min-w-0 shrink-0";
    const triggerSpan = new FakeElement("span");
    triggerSpan.setAttribute("data-state", "closed");
    const svg = new FakeElement("svg");
    svg.appendChild(new FakeElement("circle"));
    const label = new FakeElement("span");
    label.textContent = `第 ${opts.plan.filter((s) => s.status === "completed").length + 1} / ${opts.plan.length} 步`;
    triggerSpan.append(svg, label);
    triggerWrap.appendChild(triggerSpan);

    siblingPortal = new FakeElement("div");
    siblingPortal.setAttribute("data-above-composer-fixed-content-portal", "true");
    if (opts.withSiblingPortalContent) {
      const badge = new FakeElement("span");
      badge.textContent = "后台子任务运行中";
      siblingPortal.appendChild(badge);
    }

    capsuleRow.append(triggerWrap, siblingPortal);
    nativeBar.appendChild(capsuleRow);
    abovePortal.appendChild(nativeBar);
    body.appendChild(abovePortal);
  }

  return { scroller, turnEl, summaryStack, nativeBar, triggerWrap, siblingPortal };
}

function attachComposer(doc: any, sessionId: string, placement = "thread") {
  const root = new FakeElement("div");
  root.setAttribute("data-codex-composer-root", "");
  root.setAttribute("data-composer-placement", placement);
  const portal = new FakeElement("div");
  portal.setAttribute("data-above-composer-conversation-id", sessionId);
  root.appendChild(portal);
  doc.body.appendChild(root);
  return root;
}

test("manifest declares plan-corner-note cleanly with zero host privileges", () => {
  assert.equal(manifest.id, "plan-corner-note");
  assert.equal(manifest.version, "1.1.4");
  assert.equal(manifest.engines.codexpp, 1);
  assert.deepEqual(manifest.renderer, ["main.js"]);
  assert.deepEqual(manifest.permissions?.routes || [], []);
  assert.equal(manifest.permissions?.native, undefined);
  assert.equal(manifest.config?.hideNative?.default, true);
  assert.equal(manifest.config?.keepAfterComplete?.default, true);
  assert.equal(manifest.config?.defaultExpanded?.default, true);
  assert.equal(manifest.config?.showStepDuration?.default, true);
});

test("tracks real per-step elapsed durations without fabricating unseen completed steps", () => {
  const core = loadExtension();
  assert.equal(core.formatStepDuration(0), "0.0s");
  assert.equal(core.formatStepDuration(5240), "5.2s");
  assert.equal(core.formatStepDuration(65000), "1m 05s");

  let clock = 10_000;
  const tracker = core.createStepTimingTracker(() => clock);

  // 初始观测：第 1 步早就完成（未见过开始），第 2 步正在跑，第 3 步未开始
  const snap1 = core.normalizePlanSnapshot(
    {
      plan: [
        { step: "历史已完成步骤", status: "completed" },
        { step: "正在执行的步骤", status: "in_progress" },
        { step: "待执行步骤", status: "pending" },
      ],
    },
    { sessionId: "s-time", turnId: "t-1", isTurnInProgress: true },
  );
  const t1 = tracker.observe(snap1);
  assert.equal(t1[0].durationMs, null, "unseen completed step must not fabricate duration");
  assert.equal(t1[1].running, true);
  assert.equal(t1[1].durationMs, 0);
  assert.equal(t1[2].durationMs, null);

  // 过 5.2 秒：第 2 步完成、第 3 步开始
  clock += 5200;
  const snap2 = core.normalizePlanSnapshot(
    {
      plan: [
        { step: "历史已完成步骤", status: "completed" },
        { step: "正在执行的步骤", status: "completed" },
        { step: "待执行步骤", status: "in_progress" },
      ],
    },
    { sessionId: "s-time", turnId: "t-1", isTurnInProgress: true },
  );
  const t2 = tracker.observe(snap2);
  assert.equal(t2[1].running, false);
  assert.equal(t2[1].durationMs, 5200);
  assert.equal(t2[2].running, true);
  assert.equal(t2[2].durationMs, 0);

  // 再过 3.4 秒：第 2 步耗时保持定格 5200ms，第 3 步实时读秒 3400ms
  clock += 3400;
  const t3 = tracker.observe(snap2);
  assert.equal(t3[1].durationMs, 5200);
  assert.equal(t3[2].durationMs, 3400);
});

test("normalizes plan steps, computes counts/progress and handles dismissal rules", () => {
  const core = loadExtension();
  const snap = core.normalizePlanSnapshot(
    {
      explanation: "按步完成 5 轮计时",
      plan: [
        { step: "第 1 步", status: "completed" },
        { step: "第 2 步", status: "in-progress" },
        { step: "第 3 步", status: "pending" },
        { step: "   ", status: "pending" },
      ],
    },
    { sessionId: "s1", turnId: "t1", isTurnInProgress: true },
  );

  assert.equal(snap.total, 3);
  assert.equal(snap.doneCount, 1);
  assert.equal(snap.pct, 33);
  assert.equal(snap.allDone, false);
  assert.equal(snap.inProgressStep.step, "第 2 步");
  assert.equal(core.canDismissPlanSnapshot(snap), false);

  const doneSnap = core.normalizePlanSnapshot(
    {
      plan: [
        { step: "第 1 步", status: "completed" },
        { step: "第 2 步", status: "completed" },
      ],
    },
    { sessionId: "s1", turnId: "t1", isTurnInProgress: false },
  );
  assert.equal(doneSnap.allDone, true);
  assert.equal(doneSnap.pct, 100);
  assert.equal(core.canDismissPlanSnapshot(doneSnap), true);
  assert.equal(core.shouldShowPlanSnapshot(doneSnap, { keepAfterComplete: false }, new Set()), false);
  assert.equal(core.shouldShowPlanSnapshot(doneSnap, { keepAfterComplete: true }, new Set()), true);
  assert.equal(core.shouldShowPlanSnapshot(doneSnap, { keepAfterComplete: true }, new Set([doneSnap.dismissKey])), false);
});

test("计时超过一分钟后，同一秒内多次刷新只写一次文字，跨秒正常更新", () => {
  const { doc, win } = createFakeDom();
  const host = createFakeHost(doc);
  attachNativePlanFixtures(doc, {
    sessionId: "sess-1",
    plan: [{ step: "运行测试", status: "in_progress" }],
  });
  let now = 10_000;
  let tick: (() => void) | undefined;
  const ctx = {
    ...host.ctx,
    setInterval(handler: () => void, delay: number) {
      if (delay === 200) tick = handler;
      return () => {};
    },
  };
  const controller = loadExtension({ doc, win }).createPlanCornerController(ctx, {
    document: doc, window: win, now: () => now,
  });
  controller.syncNow();
  const timer = doc.querySelector('[data-cpn-step-timer="running"]');
  assert.ok(timer && tick);
  const writes: string[] = [];
  const text = {
    nodeType: 3, nextSibling: null as object | null,
    get data() { return timer._text; },
    set data(value: string) { writes.push(value); timer._text = value; },
  };
  Object.defineProperty(timer, "firstChild", { value: text });
  for (now = 70_100; now < 71_000; now += 200) tick();
  assert.deepEqual(writes, ["1m 00s"]);
  tick();
  assert.equal(timer.textContent, "1m 01s");
  text.nextSibling = {};
  now += 1000;
  tick();
  assert.equal(timer.textContent, "1m 02s");
  assert.deepEqual(writes, ["1m 00s", "1m 01s"]);
  controller.dispose();
});

test("mounts directly below the Changes card, hides native pill cleanly, and restores on dispose", () => {
  const { doc, win } = createFakeDom();
  const host = createFakeHost(doc, { sessionId: "sess-a" });
  const fixtures = attachNativePlanFixtures(doc, {
    sessionId: "sess-a",
    explanation: "每隔 5 秒推进一步",
    plan: [
      { step: "完成第 1 轮计时（5 秒）", status: "completed" },
      { step: "完成第 2 轮计时（5 秒）", status: "in_progress" },
      { step: "完成第 3 轮计时（5 秒）", status: "pending" },
    ],
  });

  const core = loadExtension({ doc, win, codexPlus: host.codexPlus });

  // 便签已挂在「更改」卡片所在 flex-col 容器末尾，且带防自喂标记
  const cardHosts = fixtures.summaryStack!.querySelectorAll(`[${core.CARD_ATTR}="true"]`);
  assert.equal(cardHosts.length, 1);
  assert.equal(cardHosts[0].getAttribute(core.EXT_ATTR), core.EXT_ID);
  assert.equal(cardHosts[0].dataset.placement, "summary");
  assert.equal(doc.getElementById(core.STYLE_ID)?.getAttribute(core.EXT_ATTR), core.EXT_ID);
  assert.equal(cardHosts[0].querySelectorAll(".codex-plus-plan-corner-duration").length, 1);

  // 关闭单步耗时开关后，右侧耗时节点立即消失；重新开启后恢复
  host.updateConfig({ showStepDuration: false });
  assert.equal(cardHosts[0].querySelectorAll(".codex-plus-plan-corner-duration").length, 0);
  host.updateConfig({ showStepDuration: true });
  assert.equal(cardHosts[0].querySelectorAll(".codex-plus-plan-corner-duration").length, 1);

  // 原生触发条和空外层胶囊已被精准隐藏
  assert.equal(fixtures.triggerWrap!.getAttribute(core.NATIVE_HIDDEN_ATTR), "true");
  assert.equal(fixtures.nativeBar!.getAttribute(core.NATIVE_HIDDEN_ATTR), "true");

  // 点击折叠并持久化，再切回展开
  const toggleBtn = cardHosts[0].querySelector(".codex-plus-plan-corner-toggle")!;
  toggleBtn.click();
  assert.equal(host.storageMap.get("expanded"), false);
  assert.ok(cardHosts[0].querySelector(".codex-plus-plan-corner-collapsed")?.textContent.includes("完成第 2 轮计时"));

  // 关闭 hideNative 配置，立即恢复原生显示而保留便签
  host.updateConfig({ hideNative: false });
  assert.equal(fixtures.triggerWrap!.getAttribute(core.NATIVE_HIDDEN_ATTR), null);
  assert.equal(fixtures.nativeBar!.getAttribute(core.NATIVE_HIDDEN_ATTR), null);
  assert.equal(fixtures.summaryStack!.querySelectorAll(`[${core.CARD_ATTR}="true"]`).length, 1);

  // 拔掉（停用/卸载）：便签、样式全部移除，原生 100% 恢复
  host.updateConfig({ hideNative: true });
  assert.equal(fixtures.triggerWrap!.getAttribute(core.NATIVE_HIDDEN_ATTR), "true");
  host.disposeAll();
  assert.equal(doc.querySelectorAll(`[${core.CARD_ATTR}="true"]`).length, 0);
  assert.equal(doc.getElementById(core.STYLE_ID), null);
  assert.equal(fixtures.triggerWrap!.getAttribute(core.NATIVE_HIDDEN_ATTR), null);
  assert.equal(fixtures.nativeBar!.getAttribute(core.NATIVE_HIDDEN_ATTR), null);
});

test("keeps outer native capsule visible when sibling fixed-content portal has other content", () => {
  const { doc, win } = createFakeDom();
  const host = createFakeHost(doc, { sessionId: "sess-b" });
  const fixtures = attachNativePlanFixtures(doc, {
    sessionId: "sess-b",
    withSiblingPortalContent: true,
    plan: [
      { step: "第一步", status: "in_progress" },
      { step: "第二步", status: "pending" },
    ],
  });

  const core = loadExtension({ doc, win, codexPlus: host.codexPlus });
  assert.equal(fixtures.triggerWrap!.getAttribute(core.NATIVE_HIDDEN_ATTR), "true");
  assert.equal(fixtures.nativeBar!.getAttribute(core.NATIVE_HIDDEN_ATTR), null, "outer bar must remain visible for sibling portal");
  host.disposeAll();
});

test("falls back to overlay top-right when no Changes card exists and hides stale plan on newer non-plan turn", () => {
  const { doc, win } = createFakeDom();
  const host = createFakeHost(doc, { sessionId: "sess-c" });
  const fixtures = attachNativePlanFixtures(doc, {
    sessionId: "sess-c",
    withSummaryCard: false,
    inProgress: false,
    turnId: "turn-plan",
    plan: [
      { step: "已完成的步骤 1", status: "completed" },
      { step: "已完成的步骤 2", status: "completed" },
    ],
  });

  const core = loadExtension({ doc, win, codexPlus: host.codexPlus });

  // 挂到了 overlay 容器且带右上角定位
  const card = host.overlayContainer.querySelector(`[${core.CARD_ATTR}="true"]`);
  assert.ok(card, "should mount into overlay slot when summary card is absent");
  assert.equal(card!.dataset.placement, "overlay");
  assert.ok(card!.style.top.endsWith("px") && card!.style.right.endsWith("px"));

  // 已完成态有手动关闭按钮
  const closeBtn = card!.querySelector(".codex-plus-plan-corner-close");
  assert.ok(closeBtn, "completed note should expose dismiss button");

  // 模拟用户发了新一轮普通消息（不含 todo-list），旧计划便签应自动消失
  const newerTurn = new FakeElement("div");
  newerTurn.setAttribute("data-content-search-turn-key", "turn-chat");
  newerTurn.textContent = "继续聊聊别的话题";
  (newerTurn as any).__reactFiber$test = {
    memoizedProps: {
      conversationId: "sess-c",
      turnId: "turn-chat",
      turn: { status: "completed", items: [{ type: "assistant-message", content: "好的" }] },
    },
  };
  fixtures.scroller.appendChild(newerTurn);
  host.runScan();
  assert.equal(doc.querySelectorAll(`[${core.CARD_ATTR}="true"]`).length, 0);

  host.disposeAll();
});

test("switching to a planless thread or new chat releases the hidden native pill and restores A on return", () => {
  const { doc, win } = createFakeDom();
  const host = createFakeHost(doc, { sessionId: "sess-a" });
  const a = attachNativePlanFixtures(doc, {
    sessionId: "sess-a", withSummaryCard: false,
    plan: [{ step: "Windows v0.2.3", status: "in_progress" }],
  });
  const core = loadExtension({ doc, win, codexPlus: host.codexPlus });
  const cards = () => doc.querySelectorAll(`[${core.CARD_ATTR}="true"]`);
  assert.equal(cards().length, 1);
  // 切换标签只隐藏旧 DOM。便签自己加过的隐藏标记不能作为当前会话的证据。
  a.scroller.rect.width = a.nativeBar!.rect.width = 0;
  for (const next of ["sess-b", ""]) {
    host.setSessionId(next);
    host.runScan();
    assert.equal(cards().length, 0);
    assert.equal(a.nativeBar!.getAttribute(core.NATIVE_HIDDEN_ATTR), null);
    assert.equal(a.triggerWrap!.getAttribute(core.NATIVE_HIDDEN_ATTR), null);
    host.setSessionId("sess-a");
    a.scroller.rect.width = a.nativeBar!.rect.width = 300;
    host.runScan();
    assert.match(cards()[0].textContent, /Windows v0\.2\.3/);
    assert.equal(cards().length, 1);
    a.scroller.rect.width = a.nativeBar!.rect.width = 0;
  }
  host.disposeAll();
});

test("home, draft and mismatched composers block a stale sidebar session even with a mounted plan", () => {
  const { doc, win } = createFakeDom();
  const host = createFakeHost(doc, { sessionId: "sess-a" });
  const a = attachNativePlanFixtures(doc, {
    sessionId: "sess-a", plan: [{ step: "A", status: "in_progress" }],
  });
  const core = loadExtension({ doc, win, codexPlus: host.codexPlus });
  for (const [placement, marker] of [["home", ""], ["thread", "local:client-new-thread:new"], ["thread", "sess-b"]]) {
    const composer = attachComposer(doc, marker, placement);
    host.runScan();
    assert.equal(doc.querySelector(`[${core.CARD_ATTR}="true"]`), null, placement + marker);
    assert.equal(a.nativeBar!.getAttribute(core.NATIVE_HIDDEN_ATTR), null);
    composer.remove();
  }
  host.disposeAll();
});

test("two running plans use only the matching portal, including local-prefixed IDs", () => {
  const { doc, win } = createFakeDom();
  const host = createFakeHost(doc, { sessionId: "sess-a" });
  const [a, b] = ["a", "b"].map((id) => attachNativePlanFixtures(doc, {
    sessionId: "local:sess-" + id, withSummaryCard: false,
    plan: [{ step: "plan-" + id, status: "in_progress" }],
  }));
  const core = loadExtension({ doc, win, codexPlus: host.codexPlus });
  for (const id of ["b", "a"]) {
    host.setSessionId("sess-" + id);
    host.runScan();
    const steps = doc.querySelectorAll(".codex-plus-plan-corner-step");
    assert.deepEqual(steps.map((el) => el.textContent), ["plan-" + id]);
    assert.equal(a.nativeBar!.getAttribute(core.NATIVE_HIDDEN_ATTR), id === "a" ? "true" : null);
    assert.equal(b.nativeBar!.getAttribute(core.NATIVE_HIDDEN_ATTR), id === "b" ? "true" : null);
  }
  host.disposeAll();
});

test("stale or unowned fibers cannot supply a plan for the new thread", () => {
  const { doc } = createFakeDom();
  const core = loadExtension();
  const a = attachNativePlanFixtures(doc, {
    sessionId: "sess-a", plan: [{ step: "stale", status: "in_progress" }],
  });
  const portal = a.nativeBar!.parentElement!;
  portal.setAttribute("data-above-composer-conversation-id", "sess-b");
  const resolve = () => core.resolveCurrentPlanFromDom(doc, "sess-b");
  assert.equal(resolve().snapshot, null, "portal reused before the plan fiber updated");
  portal.remove();
  assert.equal(resolve().snapshot, null, "previous chat's last turn is still visible");
  delete (a.turnEl as any).__reactFiber$test.memoizedProps.conversationId;
  assert.equal(resolve().snapshot, null, "unidentified turn cannot inherit the active id");
  a.scroller.appendChild(attachComposer(doc, "local:sess-b"));
  assert.equal(resolve().snapshot?.sessionId, "sess-b", "scroller's own composer can identify a turn");
});

test("changing threads during a drag releases the old plan and allows a completed plan in the new thread", () => {
  const { doc, win } = createFakeDom();
  const host = createFakeHost(doc, { sessionId: "sess-a" });
  const a = attachNativePlanFixtures(doc, {
    sessionId: "sess-a", withSummaryCard: false,
    plan: [{ step: "running A", status: "in_progress" }],
  });
  const core = loadExtension({ doc, win, codexPlus: host.codexPlus });
  const head = doc.querySelector(".codex-plus-plan-corner-head")!;
  head.dispatch("pointerdown", { clientX: 50, clientY: 30 });
  win.dispatch("pointermove", { clientX: 70, clientY: 60 });
  a.scroller.rect.width = a.nativeBar!.rect.width = 0;
  attachNativePlanFixtures(doc, {
    sessionId: "sess-b", inProgress: false, withSummaryCard: false,
    plan: [{ step: "finished B", status: "completed" }],
  });
  host.setSessionId("sess-b");
  host.runScan();
  win.dispatch("pointerup");
  assert.equal(host.storageMap.has("position"), false);
  assert.equal(a.nativeBar!.getAttribute(core.NATIVE_HIDDEN_ATTR), null);
  assert.equal(doc.querySelector(".codex-plus-plan-corner-step")?.textContent, "finished B");
  doc.querySelector(".codex-plus-plan-corner-close")!.click();
  assert.equal(doc.querySelectorAll(`[${core.CARD_ATTR}="true"]`).length, 0);
  host.disposeAll();
});

test("two mount-dispose cycles leave no duplicate cards or leaked native-hidden attributes", () => {
  const { doc, win } = createFakeDom();
  const fixtures = attachNativePlanFixtures(doc, {
    sessionId: "sess-cycle",
    plan: [{ step: "步骤 1", status: "in_progress" }],
  });

  for (let round = 0; round < 2; round += 1) {
    const host = createFakeHost(doc, { sessionId: "sess-cycle" });
    const core = loadExtension({ doc, win, codexPlus: host.codexPlus });
    assert.equal(doc.querySelectorAll(`[${core.CARD_ATTR}="true"]`).length, 1);
    assert.equal(fixtures.triggerWrap!.getAttribute(core.NATIVE_HIDDEN_ATTR), "true");
    host.disposeAll();
    assert.equal(doc.querySelectorAll(`[${core.CARD_ATTR}="true"]`).length, 0);
    assert.equal(fixtures.triggerWrap!.getAttribute(core.NATIVE_HIDDEN_ATTR), null);
  }
});

test("supports dragging the note to a clamped custom position, remembers it, and snaps back on reset", () => {
  const { doc, win } = createFakeDom();
  const host = createFakeHost(doc, { sessionId: "sess-drag" });
  const fixtures = attachNativePlanFixtures(doc, {
    sessionId: "sess-drag",
    plan: [
      { step: "拖拽测试步 1", status: "completed" },
      { step: "拖拽测试步 2", status: "in_progress" },
    ],
  });

  const core = loadExtension({ doc, win, codexPlus: host.codexPlus });

  // 边界夹紧纯函数测试（防拖出视口）
  assert.deepEqual({ ...core.clampFloatingPosition(-40, -10, 300, 200, 1440, 900) }, { left: 8, top: 8 });
  assert.deepEqual({ ...core.clampFloatingPosition(2000, 1500, 300, 200, 1440, 900) }, { left: 1132, top: 692 });

  const cardHost = fixtures.summaryStack!.querySelector(`[${core.CARD_ATTR}="true"]`)!;
  cardHost.rect = { x: 1120, y: 140, width: 300, height: 180, top: 140, left: 1120, right: 1420, bottom: 320 };
  const head = cardHost.querySelector(".codex-plus-plan-corner-head")!;

  // 初始吸附在「更改」卡片下，没有归位按钮
  assert.equal(cardHost.dataset.placement, "summary");
  assert.equal(cardHost.querySelector(".codex-plus-plan-corner-reset"), null);

  // 按住标题栏向左下拖动（dx=-420, dy=+120）
  head.dispatch("pointerdown", { clientX: 1200, clientY: 160, button: 0 });
  win.dispatch("pointermove", { clientX: 780, clientY: 280 });
  assert.equal(cardHost.dataset.placement, "custom");
  assert.equal(cardHost.getAttribute("data-dragging"), "true");
  assert.equal(cardHost.style.left, "700px");
  assert.equal(cardHost.style.top, "260px");

  win.dispatch("pointerup", { clientX: 780, clientY: 280 });
  assert.equal(cardHost.getAttribute("data-dragging"), null);
  assert.deepEqual({ ...(host.storageMap.get("position") as any) }, { left: 700, top: 260 });

  // 松手伴随的 click 不应误触发折叠
  const toggleBtn = cardHost.querySelector(".codex-plus-plan-corner-toggle")!;
  toggleBtn.click();
  assert.equal(host.storageMap.get("expanded"), undefined, "drag release click must not collapse card");

  // 头部出现「贴回右上角」归位按钮，点击后立刻回到「更改」卡片下方并清除记忆坐标
  const resetBtn = cardHost.querySelector(".codex-plus-plan-corner-reset");
  assert.ok(resetBtn, "custom placement should render snap-back button");
  resetBtn!.click();
  assert.equal(host.storageMap.has("position"), false);
  assert.equal(cardHost.dataset.placement, "summary");
  assert.equal(fixtures.summaryStack!.querySelectorAll(`[${core.CARD_ATTR}="true"]`).length, 1);

  host.disposeAll();
});

test("计划心跳与同一帧的其它同步请求合并，隐藏后不再排队", () => {
  const { doc, win } = createFakeDom();
  const host = createFakeHost(doc, { sessionId: "sess-a" });
  attachNativePlanFixtures(doc, { sessionId: "sess-a", plan: [{ step: "准备", status: "in_progress" }] });
  let heartbeat: (() => void) | undefined;
  const controller = loadExtension({ doc, win }).createPlanCornerController({
    ...host.ctx,
    setInterval(fn: () => void, ms: number) { if (ms === 600) heartbeat = fn; return () => {}; },
  }, { document: doc, window: win });
  controller.syncNow();
  assert.ok(heartbeat);
  const queue: (() => void)[] = [];
  win.requestAnimationFrame = (fn) => queue.push(fn);
  heartbeat();
  assert.equal(queue.length, 1);
  heartbeat();
  controller.scheduleSync();
  assert.equal(queue.length, 1);
  queue.shift()!();
  doc.hidden = true;
  heartbeat();
  assert.equal(queue.length, 0);
  controller.dispose();
});
