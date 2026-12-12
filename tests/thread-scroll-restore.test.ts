import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const scrollSource = readFileSync(new URL("../extensions/thread-scroll-restore/scroll.js", import.meta.url), "utf8");
const mainSource = readFileSync(new URL("../extensions/thread-scroll-restore/main.js", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../extensions/thread-scroll-restore/codexpp.json", import.meta.url), "utf8"));

const sessionId = "thread-12345678";
type Anchor = { key: string; block: number; offset: number };
type Entry = { top: number; scrollHeight: number; clientHeight: number; at: number; atBottom?: boolean; anchor?: Anchor };

function createEventTarget() {
  const listeners = new Map<string, Set<(event: any) => void>>();
  return {
    listeners,
    addEventListener(type: string, handler: (event: any) => void) {
      if (typeof handler !== "function") return;
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(handler);
    },
    removeEventListener(type: string, handler: (event: any) => void) {
      listeners.get(type)?.delete(handler);
    },
    count(type: string) {
      return listeners.get(type)?.size ?? 0;
    },
    emit(type: string, event: any) {
      for (const handler of [...(listeners.get(type) ?? [])]) handler(event);
    },
  };
}

function fixture(entry?: Entry) {
  const stored = new Map<string, string>();
  if (entry) stored.set("codexThreadScroll", JSON.stringify({ version: "1", entries: { [sessionId]: entry } }));
  const timers = new Map<number, { delay: number; run: () => void }>();
  const scrollListeners = new Set<() => void>();
  let nextTimer = 0;
  let enhancements = true;
  let sessionRefId = sessionId;
  let nativeCurrentId = sessionId;

  const scroller = {
    scrollHeight: 20000, clientHeight: 1000, clientWidth: 900, scrollTop: 19000, direction: "column",
    scrollTo({ top }: { top: number }) { this.scrollTop = top; },
    getBoundingClientRect() { return { top: 0, left: 0, width: this.clientWidth, height: this.clientHeight }; },
    offsetHeight: 1000,
    querySelector(selector: string): object | null { return selector === "[data-above-composer-conversation-id]" ? null : {}; },
    closest(_selector: string): object | null { return null; },
    contains(node: unknown) { return node === this; },
    addEventListener(_name: string, listener: () => void) { scrollListeners.add(listener); },
    removeEventListener(_name: string, listener: () => void) { scrollListeners.delete(listener); },
  };

  class FakeElement {}
  const elementScrollTo = function elementScrollTo() {};
  const elementScroll = function elementScroll() {};
  const elementScrollBy = function elementScrollBy() {};
  const elementScrollIntoView = function elementScrollIntoView() {};
  FakeElement.prototype.scrollTo = elementScrollTo;
  FakeElement.prototype.scroll = elementScroll;
  FakeElement.prototype.scrollBy = elementScrollBy;
  FakeElement.prototype.scrollIntoView = elementScrollIntoView;

  const windowScrollTo = function windowScrollTo() {};
  const windowScroll = function windowScroll() {};
  const windowScrollBy = function windowScrollBy() {};
  const windowObject = Object.assign(createEventTarget(), {
    scrollTo: windowScrollTo,
    scroll: windowScroll,
    scrollBy: windowScrollBy,
  });
  const documentTarget = Object.assign(createEventTarget(), {
    scrollingElement: {}, documentElement: {}, body: {},
    visibilityState: "visible",
    elementFromPoint: () => null,
    querySelectorAll: () => [],
  });
  const history = {
    pushState: function originalPushState() {},
    replaceState: function originalReplaceState() {},
  };

  const context = vm.createContext({
    window: windowObject,
    document: documentTarget,
    Element: FakeElement,
    HTMLElement: FakeElement,
    history,
    CSS: { escape: (value: string) => value },
    innerWidth: 1920, innerHeight: 1080,
    localStorage: {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => stored.set(key, value),
      removeItem: (key: string) => stored.delete(key),
    },
    getComputedStyle: () => ({ flexDirection: scroller.direction }),
    setTimeout: (run: () => void, delay: number) => {
      const id = ++nextTimer;
      timers.set(id, { delay, run });
      return id;
    },
    clearTimeout: (id: number) => timers.delete(id),
    codexPlus: { extension(fn: (ctx: any) => void) { applyExtension = fn; } },
    console,
  });
  let applyExtension: ((ctx: any) => void) | null = null;
  vm.runInContext(`${scrollSource}\n${mainSource}`, context);
  context.currentThreadScroller = () => scroller;
  assert.ok(applyExtension);

  const scans = { light: [] as Array<() => void>, deferred: [] as Array<() => void> };
  const settingsHandlers = new Map<string, Array<() => void>>();
  const mutationHandlers: Array<() => void> = [];
  const undos: Array<() => void> = [];
  const nativeApi = {
    sessionRows: () => [],
    sessionRefFromRow: (row: any) => ({ session_id: row?.id ?? "" }),
    isCurrentSessionRow: () => false,
    sessionKey: (id: any) => id,
    locationThreadId: () => sessionRefId,
    normalizedThreadUuid: (value: any) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value ?? "")) ? String(value) : "",
    currentSessionId: () => nativeCurrentId,
    currentSessionRef: () => ({ session_id: sessionRefId, title: "" }),
    conversationRoot: () => null,
    nearestScrollableAncestor: () => null,
    scrollerViewportTop: () => 0,
    selectors: { sidebarThread: "[data-sidebar-thread]" },
    scheduleDeferredScan: () => {},
    runScanStep: (fn: () => void) => fn(),
    onMutations: (handler: () => void) => {
      mutationHandlers.push(handler);
      return () => {
        const index = mutationHandlers.indexOf(handler);
        if (index >= 0) mutationHandlers.splice(index, 1);
      };
    },
  };
  const ctx = {
    get enhancementsEnabled() { return enhancements; },
    native: nativeApi,
    onScan(handler: () => void, options: { phase?: "light" | "deferred" } = {}) {
      const list = options.phase === "light" ? scans.light : scans.deferred;
      list.push(handler);
      const undo = () => { const index = list.indexOf(handler); if (index >= 0) list.splice(index, 1); };
      undos.push(undo);
      return undo;
    },
    on(name: string, handler: () => void) {
      if (!settingsHandlers.has(name)) settingsHandlers.set(name, []);
      settingsHandlers.get(name)!.push(handler);
      const undo = () => {
        const list = settingsHandlers.get(name) ?? [];
        const index = list.indexOf(handler);
        if (index >= 0) list.splice(index, 1);
      };
      undos.push(undo);
      return undo;
    },
    effect(fn: () => void | (() => void)) {
      const cleanup = fn();
      if (typeof cleanup === "function") undos.push(cleanup);
      return () => {};
    },
  };
  applyExtension(ctx);

  const flushTimers = () => {
    while (timers.size) {
      const [id, timer] = [...timers.entries()].sort((a, b) => a[1].delay - b[1].delay || a[0] - b[0])[0];
      timers.delete(id);
      timer.run();
    }
  };
  const emit = (name: string) => { for (const handler of [...(settingsHandlers.get(name) ?? [])]) handler(); };
  const runLightScan = () => { for (const handler of [...scans.light]) handler(); };
  const runDeferredScan = () => { for (const handler of [...scans.deferred]) handler(); };
  return {
    context, scroller, stored, timers, scrollListeners, windowObject, documentTarget, history,
    scans, settingsHandlers, mutationHandlers, undos, nativeApi, ctx,
    flushTimers, emit, runLightScan, runDeferredScan,
    dispose: () => { while (undos.length) undos.pop()!(); },
    setSessionId: (value: string) => { sessionRefId = value; nativeCurrentId = value; },
    setNativeCurrentId: (value: string) => { nativeCurrentId = value; },
    setSessionRefId: (value: string) => { sessionRefId = value; },
    setEnhancements: (value: boolean) => { enhancements = value; },
    enhancements: () => enhancements,
    elementScrollTo, windowScrollTo, pushState: history.pushState,
  };
}

const reading: Entry = { top: 2000, scrollHeight: 6000, clientHeight: 1000, at: 1 };
const bottom: Entry = { top: 5000, scrollHeight: 6000, clientHeight: 1000, at: 1 };

test("manifest declares the native permission, both renderer files and the used name", () => {
  assert.equal(manifest.id, "thread-scroll-restore");
  assert.equal(manifest.name, "切换对话保留位置");
  assert.equal(manifest.version, "1.0.0");
  assert.deepEqual(manifest.engines, { codexpp: 1 });
  assert.deepEqual(manifest.permissions, { native: true });
  assert.deepEqual(manifest.renderer, ["scroll.js", "main.js"]);
});

test("package follows the enhancements switch and keeps the retired scroll setting out", () => {
  assert.doesNotMatch(scrollSource, /codexAppThreadScrollRestore|codexPlusSettings|\.threadScrollRestore\b/);
  assert.match(scrollSource, /extensionCtx\.enhancementsEnabled/);
  assert.match(mainSource, /ctx\.native/);
});

test("package registers a light scan for hooks and a deferred scan for positions", () => {
  const { scans } = fixture(reading);
  assert.equal(scans.light.length, 1);
  assert.equal(scans.deferred.length, 1);
  assert.deepEqual(Object.keys(scans).sort(), ["deferred", "light"]);
});

test("mounted conversation identity wins while the sidebar still selects the previous thread", () => {
  const { context, scroller } = fixture(reading);
  const mounted = "11111111-1111-4111-8111-111111111111";
  scroller.querySelector = (selector) => selector === "[data-above-composer-conversation-id]"
    ? { getAttribute: () => mounted } : null;
  assert.equal(context.currentThreadScrollSessionId(), mounted);
});

test("a newly mounted thread restores synchronously, before timer-driven scans", () => {
  const { context, scroller, flushTimers } = fixture(reading);
  context.syncThreadScrollState();
  assert.equal(scroller.scrollTop, reading.top);
  flushTimers();
  assert.equal(scroller.scrollTop, reading.top);
});

test("native middle-position compensation is corrected in the scroll frame, but user intent wins", () => {
  const { context, scroller, scrollListeners, flushTimers } = fixture(reading);
  context.syncThreadScrollState();
  flushTimers();
  scroller.scrollTop = reading.top - 189;
  for (const listener of scrollListeners) listener();
  assert.equal(scroller.scrollTop, reading.top, "no delayed second visible position");
  context.cancelThreadScrollRestoreForUserIntent(sessionId);
  scroller.scrollTop = reading.top - 120;
  for (const listener of scrollListeners) listener();
  assert.equal(scroller.scrollTop, reading.top - 120);
});

test("post-scroll correction is scoped to the active scroller and preserves native return values", () => {
  const { context, scroller, flushTimers } = fixture(reading);
  context.syncThreadScrollState();
  flushTimers();
  scroller.scrollTop = 1811;
  context.restoreThreadScrollAfterProgrammaticScroll({});
  assert.equal(scroller.scrollTop, 1811);
  context.restoreThreadScrollAfterProgrammaticScroll(scroller);
  assert.equal(scroller.scrollTop, reading.top);
  context.threadScrollRuntime().applyingRestore = true;
  scroller.scrollTop = 1811;
  context.restoreThreadScrollAfterProgrammaticScroll(scroller);
  assert.equal(scroller.scrollTop, 1811, "our own scrollTo must not recurse");
  assert.match(scrollSource, /const result = originals\.elementScrollTo\.apply\(this, args\);\s*if \(top != null\) window\.__codexThreadScrollHandlers\?\.didScroll\?\.\(this\);\s*return result;/);
});

function anchorFixture(entry?: Entry) {
  const result = fixture(entry);
  const { context, scroller } = result;
  const geometry = { top: 2050, scale: 1, mounted: true };
  const block = {
    getBoundingClientRect: () => ({ top: (geometry.top - scroller.scrollTop) * geometry.scale, height: 100 * geometry.scale }),
  };
  const unit = {
    getAttribute: () => "message-123",
    querySelectorAll: () => [block],
    contains: (element: unknown) => element === block,
    getBoundingClientRect: block.getBoundingClientRect,
  };
  const hit = { closest: (selector: string) => selector === "[data-content-search-unit-key]" ? unit : block };
  scroller.contains = (element) => element === scroller || element === unit;
  scroller.querySelector = (selector) => selector === "[data-above-composer-conversation-id]"
    ? null : geometry.mounted ? unit : null;
  scroller.getBoundingClientRect = () => ({ top: 0, left: 0, width: 900 * geometry.scale, height: 1000 * geometry.scale });
  context.document.elementFromPoint = () => geometry.mounted ? hit : null;
  return { ...result, geometry };
}

test("reading anchor survives storage, lock creation and content growth above the paragraph", () => {
  const { context, scroller, geometry, flushTimers } = anchorFixture({
    ...reading, anchor: { key: "message-123", block: 0, offset: 50 },
  });
  geometry.top += 1200;
  context.syncThreadScrollState();
  flushTimers();
  assert.equal(scroller.scrollTop, 3200);
  geometry.top += 430;
  context.restoreThreadScrollPosition(sessionId);
  assert.equal(scroller.scrollTop, 3630, "later reflow inside the same message preserves its paragraph");
});

test("DOM synchronization corrects an active anchor without renewing its restore lock", () => {
  const { context, scroller, geometry, flushTimers } = anchorFixture({
    ...reading, anchor: { key: "message-123", block: 0, offset: 50 },
  });
  context.syncThreadScrollState();
  flushTimers();
  const lock = context.threadScrollRuntime().restoreLock;
  geometry.top += 136;
  context.syncThreadScrollState();
  assert.equal(scroller.scrollTop, 2136);
  assert.equal(context.threadScrollRuntime().restoreLock, lock);
});

test("resume captures the current paragraph and accounts for window zoom", () => {
  for (const scale of [1, 1.25]) {
    const { context, scroller, geometry, stored, flushTimers } = anchorFixture();
    geometry.scale = scale;
    context.syncThreadScrollState();
    context.cancelThreadScrollRestoreForUserIntent(sessionId);
    scroller.scrollTop = 2000;
    context.document.visibilityState = "hidden";
    context.handleThreadScrollVisibilityChange();
    const saved = JSON.parse(stored.get("codexThreadScroll")!).entries[sessionId];
    assert.deepEqual(saved.anchor, { key: "message-123", block: 0, offset: 50 });
    geometry.top += 700;
    scroller.scrollTop = 0;
    context.document.visibilityState = "visible";
    context.handleThreadScrollVisibilityChange();
    flushTimers();
    assert.equal(scroller.scrollTop, 2700);
    context.cancelThreadScrollRestoreForUserIntent(sessionId);
    scroller.scrollTop = 2600;
    geometry.top += 500;
    context.restoreThreadScrollPosition(sessionId);
    assert.equal(scroller.scrollTop, 2600, "manual scrolling cancels content correction too");
  }
});

test("bottom alignment takes priority over an anchor", () => {
  const { context, scroller, flushTimers } = anchorFixture({
    ...bottom, atBottom: true, anchor: { key: "message-123", block: 0, offset: 50 },
  });
  context.syncThreadScrollState();
  flushTimers();
  assert.equal(scroller.scrollTop, 19000);
});

test("an unmounted anchor uses saved pixels until its message returns", () => {
  const { context, scroller, geometry, flushTimers } = anchorFixture({
    ...reading, anchor: { key: "message-123", block: 0, offset: 50 },
  });
  geometry.mounted = false;
  context.syncThreadScrollState();
  flushTimers();
  assert.equal(scroller.scrollTop, 2000);
  geometry.mounted = true;
  geometry.top += 700;
  context.restoreThreadScrollPosition(sessionId);
  assert.equal(scroller.scrollTop, 2700);
});

test("unchanged scroll geometry still refreshes a moved reading anchor", () => {
  const { context, scroller, geometry, stored } = anchorFixture();
  scroller.scrollTop = 2000;
  context.saveThreadScrollPositionNow(sessionId, scroller);
  geometry.top += 30;
  context.saveThreadScrollPositionNow(sessionId, scroller);
  assert.equal(JSON.parse(stored.get("codexThreadScroll")!).entries[sessionId].anchor.offset, 80);
});

test("invalid persisted anchors do not discard valid legacy positions", () => {
  for (const anchor of [null, {}, { key: "message-123", block: -2, offset: 50 },
    { key: "message-123", block: 0, offset: "50" }]) {
    const { context, scroller, flushTimers } = anchorFixture({ ...reading, anchor } as Entry);
    context.syncThreadScrollState();
    flushTimers();
    assert.equal(scroller.scrollTop, 2000);
  }
});

test("resume preserves the pre-hide position across the observed zero-width collapse", () => {
  for (const top of [66699, 12000]) {
    const { context, scroller, stored, flushTimers } = fixture();
    context.syncThreadScrollState();
    context.cancelThreadScrollRestoreForUserIntent(sessionId);
    Object.assign(scroller, { scrollHeight: 67631, clientHeight: 932, scrollTop: top });
    context.document.visibilityState = "hidden";
    context.handleThreadScrollVisibilityChange();
    Object.assign(scroller, { scrollHeight: 32, clientHeight: 32, clientWidth: 0, scrollTop: 0 });
    context.saveThreadScrollPositionNow();
    context.document.visibilityState = "visible";
    context.currentThreadScroller = () => null;
    context.handleThreadScrollVisibilityChange();
    flushTimers();
    assert.equal(JSON.parse(stored.get("codexThreadScroll")!).entries[sessionId].top, top);
    Object.assign(scroller, { scrollHeight: 124844, clientHeight: 932, clientWidth: 1531 });
    context.currentThreadScroller = () => scroller;
    context.saveThreadScrollPositionNow();
    context.syncThreadScrollState();
    flushTimers();
    assert.equal(scroller.scrollTop, top === 66699 ? 123912 : top);
    assert.equal(context.threadScrollRuntime().resumeSessionId, "");
  }
});

test("new user intent cancels pending resume recovery", () => {
  const { context, scroller, flushTimers } = fixture();
  context.syncThreadScrollState();
  context.document.visibilityState = "hidden";
  context.handleThreadScrollVisibilityChange();
  context.document.visibilityState = "visible";
  context.currentThreadScroller = () => null;
  context.handleThreadScrollVisibilityChange();
  context.cancelThreadScrollRestoreForUserIntent(sessionId);
  context.currentThreadScroller = () => scroller;
  scroller.scrollTop = 1234;
  flushTimers();
  context.syncThreadScrollState();
  assert.equal(scroller.scrollTop, 1234);
});

test("resume does not restore another session or run while disabled", () => {
  for (const mode of ["navigate", "disabled"]) {
    const h = fixture();
    const { context, scroller, setSessionId, flushTimers } = h;
    context.syncThreadScrollState();
    context.document.visibilityState = "hidden";
    context.handleThreadScrollVisibilityChange();
    if (mode === "navigate") setSessionId("thread-87654321");
    else h.setEnhancements(false);
    context.document.visibilityState = "visible";
    scroller.scrollTop = 1234;
    context.handleThreadScrollVisibilityChange();
    context.syncThreadScrollState();
    flushTimers();
    assert.equal(scroller.scrollTop, 1234);
    assert.equal(context.threadScrollRuntime().resumeSessionId, "");
  }
});

test("navigation waits for a visible scroller even when it mounts after restore retries", () => {
  const { context, scroller, flushTimers } = fixture(reading);
  context.currentThreadScroller = () => null;
  context.syncThreadScrollState();
  flushTimers();
  context.currentThreadScroller = () => scroller;
  context.syncThreadScrollState();
  flushTimers();
  assert.equal(scroller.scrollTop, reading.top);
});

test("temporarily hiding the active scroller does not create another navigation", () => {
  const { context, scroller, flushTimers } = fixture(reading);
  context.syncThreadScrollState();
  flushTimers();
  context.clearThreadScrollRestoreLock();
  scroller.scrollTop = 17000;
  context.currentThreadScroller = () => null;
  context.syncThreadScrollState();
  context.currentThreadScroller = () => scroller;
  context.syncThreadScrollState();
  flushTimers();
  assert.equal(scroller.scrollTop, 17000);
  assert.equal(context.threadScrollRuntime().restoreLock, null);
});

test("a resume light scan does not replay an old position or renew its restore lock", () => {
  const { context, scroller, stored, flushTimers, runLightScan } = fixture(reading);
  let now = 10000;
  context.Date = { now: () => now };
  runLightScan();
  flushTimers();
  assert.equal(scroller.scrollTop, reading.top, "initial navigation still restores");
  const expiresAt = context.threadScrollRuntime().restoreLock.expiresAt;
  now += 1000;
  runLightScan();
  flushTimers();
  assert.equal(context.threadScrollRuntime().restoreLock.expiresAt, expiresAt, "scans cannot extend navigation ownership");
  now += 5000;
  scroller.scrollTop = 17000;
  // A resume scan can run before the throttled scroll save.
  runLightScan();
  flushTimers();
  assert.equal(scroller.scrollTop, 17000);
  context.saveThreadScrollPositionNow();
  assert.equal(JSON.parse(stored.get("codexThreadScroll")!).entries[sessionId].top, 17000);
});

function scrollClickFixture(h: ReturnType<typeof fixture>) {
  const root = {};
  const otherRoot = {};
  const footer = {};
  h.scroller.closest = (selector: string) => selector === "[data-request-input-activity-root]" ? root : null;
  h.runLightScan();
  const target = ({ sameRoot = true, inFooter = true, arrow = true, dialog = false, icon = false } = {}) => {
    const button = {
      classList: { contains: (name: string) => arrow && name === "group/scroll-to-bottom" },
      closest: (selector: string) => {
        if (selector === "[data-request-input-activity-root]") return sameRoot ? root : otherRoot;
        if (selector === "[data-thread-scroll-footer], .conversation-footer") return inFooter ? footer : null;
        if (selector === "dialog, [role='dialog']") return dialog ? {} : null;
        if (selector === "button") return button;
        return null;
      },
    };
    return icon ? { closest: (selector: string) => selector === "button" ? button : null } : button;
  };
  return {
    click: (element: object) => h.documentTarget.emit("click", { type: "click", target: element }),
    target,
  };
}

test("native bottom-button clicks cancel pending restores and persist the bottom", () => {
  for (const icon of [false, true]) {
    const h = fixture(reading);
    const { context, scroller, stored, scrollListeners, flushTimers } = h;
    const { click, target } = scrollClickFixture(h);
    context.syncThreadScrollState();
    assert.ok(context.threadScrollRuntime().restoreLock);
    click(target({ icon }));
    assert.equal(context.threadScrollRuntime().restoreLock, null);
    assert.equal(context.shouldBlockThreadScrollAutobottom(scroller, 19000), false);
    scroller.scrollTo({ top: 19000 });
    for (const listener of scrollListeners) listener();
    flushTimers();
    context.syncThreadScrollState(true);
    flushTimers();
    assert.equal(scroller.scrollTop, 19000);
    assert.equal(JSON.parse(stored.get("codexThreadScroll")!).entries[sessionId].atBottom, true);
  }
});

test("clicks on unrelated controls or another pane leave the pending restore intact", () => {
  for (const options of [{ arrow: false }, { inFooter: false }, { sameRoot: false }, { dialog: true }]) {
    const h = fixture(reading);
    const { context, scroller, flushTimers } = h;
    const { click, target } = scrollClickFixture(h);
    context.syncThreadScrollState();
    click(target(options));
    assert.ok(context.threadScrollRuntime().restoreLock, JSON.stringify(options));
    flushTimers();
    assert.equal(scroller.scrollTop, reading.top, JSON.stringify(options));
  }
});

test("a bottom-button click cancels the visible session even while the previous session is active", () => {
  const nextId = "thread-87654321";
  const h = fixture(reading);
  const { context, scroller, stored, setSessionId, flushTimers } = h;
  stored.set("codexThreadScroll", JSON.stringify({ version: "1", entries: {
    [sessionId]: reading, [nextId]: reading,
  } }));
  const { click, target } = scrollClickFixture(h);
  context.syncThreadScrollState();
  setSessionId(nextId);
  click(target({ icon: true }));
  scroller.scrollTo({ top: 19000 });
  context.syncThreadScrollState();
  flushTimers();
  assert.equal(scroller.scrollTop, 19000);
  assert.equal(context.threadScrollRuntime().userCancelledRestoreSessionId, nextId);
});

test("bottom-button clicks respect the enhancements switch", () => {
  for (const state of ["enabled", "disabled"]) {
    const h = fixture(reading);
    if (state === "disabled") h.setEnhancements(false);
    const { context, scroller, flushTimers } = h;
    const { click, target } = scrollClickFixture(h);
    context.syncThreadScrollState();
    click(target({ icon: true }));
    if (state === "disabled") {
      assert.equal(context.threadScrollRuntime().userScrollIntentUntil, 0, state);
      continue;
    }
    assert.equal(context.threadScrollRuntime().userCancelledRestoreSessionId, sessionId, state);
    scroller.scrollTo({ top: 19000 });
    context.syncThreadScrollState(true);
    flushTimers();
    assert.equal(scroller.scrollTop, 19000, state);
  }
});

test("selects the visible thread scroller when a hidden conversation remains mounted", () => {
  const hidden = { isConnected: true, clientWidth: 0, clientHeight: 0 };
  const visible = { isConnected: true, clientWidth: 900, clientHeight: 720 };
  const document = {
    querySelector: () => hidden,
    querySelectorAll: () => [hidden, visible],
  };
  const context = vm.createContext({ document, window: {}, Date: { now: () => 1000 }, clearTimeout: () => {} });
  vm.runInContext(scrollSource, context);
  assert.equal(context.currentThreadScroller(), visible);
  document.querySelectorAll = () => [hidden];
  assert.equal(context.currentThreadScroller(), null);
});

test("identifies the conversation from the host's current session when its sidebar row is absent", () => {
  const h = fixture(reading);
  const { context, scroller, flushTimers } = h;
  const visibleId = "01a18420-78e4-79c1-8ef2-9e0ce9fc61aa";
  h.setEnhancements(false);
  h.setSessionRefId("");
  h.setNativeCurrentId(visibleId);
  scroller.scrollTop = 2000;
  context.syncThreadScrollState();
  flushTimers();
  assert.equal(context.threadScrollRuntime().activeSessionId, visibleId);
  assert.equal(scroller.scrollTop, 2000);
});

test("restores a saved reading position when the host identifies the conversation", () => {
  const h = fixture();
  const { context, scroller, stored, flushTimers } = h;
  const visibleId = "01a18420-78e4-79c1-8ef2-9e0ce9fc61aa";
  stored.set("codexThreadScroll", JSON.stringify({ version: "1", entries: { [visibleId]: reading } }));
  h.setSessionRefId("");
  h.setNativeCurrentId(visibleId);
  context.syncThreadScrollState();
  flushTimers();
  assert.equal(context.threadScrollRuntime().activeSessionId, visibleId);
  assert.equal(scroller.scrollTop, reading.top);
});

test("missing host identity keeps the active session empty", () => {
  const h = fixture(reading);
  const { context } = h;
  h.setSessionRefId("");
  h.setNativeCurrentId("");
  context.syncThreadScrollState();
  assert.equal(context.threadScrollRuntime().activeSessionId, "");
});

test("disabled enhancements cannot restore, save, or block native scrolling", () => {
  const h = fixture(reading);
  const { context, scroller, stored, flushTimers } = h;
  h.setEnhancements(false);
  context.syncThreadScrollState(true);
  flushTimers();
  assert.equal(scroller.scrollTop, 19000);
  context.startThreadScrollRestoreLock(sessionId, reading);
  assert.equal(context.shouldBlockThreadScrollAutobottom(scroller, 19000), false);
  scroller.scrollTop = 1234;
  context.saveThreadScrollPositionNow(sessionId, scroller);
  assert.equal(JSON.parse(stored.get("codexThreadScroll")!).entries[sessionId].top, reading.top);
});

test("disabled restoration leaves positions unchanged when switching conversations", () => {
  const h = fixture(reading);
  const { context, scroller, flushTimers } = h;
  h.setEnhancements(false);
  scroller.scrollTop = 2000;
  context.syncThreadScrollState();
  flushTimers();
  assert.equal(scroller.scrollTop, 2000);

  context.captureThreadScrollNavigation("thread-87654321");
  h.setSessionId("thread-87654321");
  scroller.scrollTop = 1500;
  context.syncThreadScrollState(true);
  flushTimers();
  assert.equal(scroller.scrollTop, 1500);
});

test("disabling restoration cancels a pending restore", () => {
  const h = fixture(reading);
  const { context, scroller, flushTimers } = h;
  context.syncThreadScrollState();
  h.setEnhancements(false);
  context.syncThreadScrollState();
  scroller.scrollTop = 1500;
  flushTimers();
  assert.equal(scroller.scrollTop, 1500);
  assert.equal(context.shouldBlockThreadScrollAutobottom(scroller, 19000), false);
});

test("a delayed restore cannot move the previous session's position into a new conversation", () => {
  const h = fixture(reading);
  const { context, scroller, setSessionId } = h;
  context.syncThreadScrollState();
  setSessionId("thread-87654321");
  scroller.scrollTop = 1500;
  context.restoreThreadScrollPosition(sessionId);
  assert.equal(scroller.scrollTop, 1500);
});

test("disabled enhancements do not restore a position", () => {
  const h = fixture(reading);
  const { context, scroller, flushTimers } = h;
  h.setEnhancements(false);
  scroller.scrollTop = 2000;
  context.syncThreadScrollState();
  flushTimers();
  assert.equal(scroller.scrollTop, 2000);
});

test("user input does not activate scroll handling when restoration is disabled", () => {
  const h = fixture(reading);
  const { context, scroller } = h;
  h.setEnhancements(false);
  context.eventTargetsActiveThreadScroller = () => true;
  context.markThreadScrollUserIntent({ target: scroller });
  assert.equal(context.threadScrollRuntime().userScrollIntentUntil, 0);
});

test("enabled restoration preserves an actual reading position", () => {
  const { context, scroller, flushTimers } = fixture(reading);
  context.syncThreadScrollState(true);
  flushTimers();
  assert.equal(scroller.scrollTop, 2000);
  assert.equal(context.shouldBlockThreadScrollAutobottom(scroller, 19000), true);
});

test("a formerly bottom-aligned legacy or new record follows a growing bottom", () => {
  for (const entry of [bottom, { ...bottom, atBottom: true }]) {
    const { context, scroller, flushTimers } = fixture(entry);
    context.syncThreadScrollState(true);
    flushTimers();
    assert.equal(scroller.scrollTop, 19000);
    assert.equal(context.shouldBlockThreadScrollAutobottom(scroller, 19000), false);
    scroller.scrollHeight = 24000;
    context.restoreThreadScrollPosition(sessionId);
    assert.equal(scroller.scrollTop, 23000);
  }
});

test("a reversed scroller records and restores its bottom", () => {
  const { context, scroller, stored, flushTimers } = fixture();
  scroller.direction = "column-reverse";
  scroller.scrollTop = 0;
  context.saveThreadScrollPositionNow(sessionId, scroller);
  assert.equal(JSON.parse(stored.get("codexThreadScroll")!).entries[sessionId].atBottom, true);
  scroller.scrollTop = -5000;
  context.syncThreadScrollState(true);
  flushTimers();
  assert.equal(scroller.scrollTop, 0);
});

test("zero-size measurements neither replace good entries nor restore stale ones", () => {
  const { context, scroller, stored } = fixture(reading);
  scroller.scrollHeight = 0;
  scroller.clientHeight = 0;
  scroller.scrollTop = 0;
  context.saveThreadScrollPositionNow(sessionId, scroller);
  assert.equal(JSON.parse(stored.get("codexThreadScroll")!).entries[sessionId].top, reading.top);
  const invalid = { top: 0, scrollHeight: 0, clientHeight: 0, at: 2 };
  context.window.__codexThreadScrollEntries = { [sessionId]: invalid };
  assert.equal(context.readThreadScrollEntries()[sessionId], undefined, "cached entries survive reinjection");
  context.window.__codexThreadScrollEntries = null;
  stored.set("codexThreadScroll", JSON.stringify({ version: "1", entries: { [sessionId]: invalid } }));
  assert.equal(context.readThreadScrollEntries()[sessionId], undefined, "persisted entries are also ignored");
});

test("an unloaded non-scrollable conversation does not overwrite a saved reading position", () => {
  const { context, scroller, stored } = fixture(reading);
  scroller.scrollHeight = 1000;
  scroller.clientHeight = 1000;
  scroller.scrollTop = 0;
  scroller.querySelector = () => null;
  context.saveThreadScrollPositionNow(sessionId, scroller);
  assert.deepEqual(JSON.parse(stored.get("codexThreadScroll")!).entries[sessionId], reading);
});

test("a loaded short conversation can replace an older saved position", () => {
  const { context, scroller, stored } = fixture(reading);
  scroller.scrollHeight = 1000;
  scroller.clientHeight = 1000;
  scroller.scrollTop = 0;
  context.saveThreadScrollPositionNow(sessionId, scroller);
  const entry = JSON.parse(stored.get("codexThreadScroll")!).entries[sessionId];
  assert.equal(entry.top, 0);
  assert.equal(entry.atBottom, true);
});

test("disabling restoration removes the active scroll listener", () => {
  const { context, scrollListeners } = fixture(reading);
  context.syncThreadScrollState(true);
  assert.equal(scrollListeners.size, 1);
  context.stopThreadScrollRestore();
  assert.equal(scrollListeners.size, 0);
});

test("settings events only follow the enhancements switch and never replay the reading position", () => {
  const h = fixture(reading);
  const { context, scroller, flushTimers, emit } = h;
  context.syncThreadScrollState();
  flushTimers();
  context.cancelThreadScrollRestoreForUserIntent(sessionId);
  scroller.scrollTop = 1500;
  emit("settings/loaded");
  emit("settings/loaded");
  flushTimers();
  assert.equal(scroller.scrollTop, 1500);
  h.setEnhancements(false);
  emit("settings/loaded");
  assert.equal(h.scrollListeners.size, 0);
  h.setEnhancements(true);
  emit("settings/changed");
  flushTimers();
  assert.equal(scroller.scrollTop, 1500, "re-enabling does not restore over the current reading position");
  assert.equal(h.scrollListeners.size, 1);
});

test("enabling restoration after it was disabled does not move the reader", () => {
  for (const scanned of [false, true]) {
    const h = fixture(reading);
    const { context, scroller, flushTimers, emit } = h;
    h.setEnhancements(false);
    emit("settings/loaded");
    if (scanned) context.syncThreadScrollState();
    scroller.scrollTop = 1500;
    h.setEnhancements(true);
    emit("settings/changed");
    flushTimers();
    assert.equal(scroller.scrollTop, 1500);
    assert.equal(h.scrollListeners.size, 1);
  }
});

test("a user scroll before settings load is not overwritten by late restoration", () => {
  const h = fixture(reading);
  const { context, scroller, flushTimers, emit } = h;
  context.syncThreadScrollState();
  scroller.scrollTop = 1500;
  context.eventTargetsActiveThreadScroller = () => true;
  context.markThreadScrollUserIntent({ target: scroller });
  emit("settings/loaded");
  flushTimers();
  assert.equal(scroller.scrollTop, 1500);
  assert.equal(h.scrollListeners.size, 1);
});

test("steady state on the same thread skips the second scroller lookup", () => {
  const { context, scroller, flushTimers } = fixture(reading);
  Object.assign(scroller, { isConnected: true, matches: (selector: string) => selector === ".thread-scroll-container" });
  let lookups = 0;
  context.currentThreadScroller = () => { lookups += 1; return scroller; };
  context.syncThreadScrollState();
  flushTimers();
  context.window.__codexThreadScrollRuntime.restoreLock = null;
  const settled = lookups;
  for (let index = 0; index < 20; index += 1) context.syncThreadScrollState();
  // 每次只剩认会话 id 那一次（它本身走缓存），不再为绑定滚动区再找一遍。
  assert.equal(lookups, settled + 20);
  context.syncThreadScrollState(true);
  assert.ok(lookups >= settled + 22, "强制恢复仍会重新找滚动区");
});

test("scroller lookup reuses the visible container for a short window while the containers stay the same", () => {
  let reads = 0;
  let now = 1000;
  const node = (width: number) => ({
    isConnected: true,
    get clientWidth() { reads += 1; return width; },
    get clientHeight() { return width ? 900 : 0; },
  });
  let nodes = [node(0), node(1200)];
  const context = vm.createContext({
    window: {} as Record<string, unknown>,
    document: { querySelectorAll: () => nodes },
    Date: { now: () => now },
    clearTimeout: () => {},
  });
  vm.runInContext(scrollSource, context);
  assert.equal(context.currentThreadScroller(), nodes[1]);
  const measured = reads;
  for (let index = 0; index < 10; index += 1) assert.equal(context.currentThreadScroller(), nodes[1]);
  assert.equal(reads, measured, "窗口内、容器没变时不再量尺寸");
  now += 250;
  context.currentThreadScroller();
  assert.ok(reads > measured, "超过窗口重新量");
  const settled = reads;
  nodes = [node(0), node(0), node(1200)];
  assert.equal(context.currentThreadScroller(), nodes[2], "容器集合变了立即重新找");
  assert.ok(reads > settled);
});

test("dispose removes every listener, timer, prototype patch and thread-scroll global", () => {
  const h = fixture(reading);
  const { context, scroller, stored, timers, scrollListeners, windowObject, documentTarget, dispose } = h;
  h.runLightScan();
  context.syncThreadScrollState(true);
  h.flushTimers();
  assert.equal(h.mutationHandlers.length, 1);
  assert.ok(scrollListeners.size > 0);
  assert.equal(documentTarget.count("wheel"), 1);
  assert.equal(windowObject.count("popstate"), 1);
  assert.notEqual(FakePrototypeOf(context).scrollTo, h.elementScrollTo);
  assert.notEqual(windowObject.scrollTo, h.windowScrollTo);
  assert.notEqual(h.history.pushState, h.pushState);

  dispose();

  assert.equal(scrollListeners.size, 0);
  assert.equal(h.mutationHandlers.length, 0);
  for (const type of ["wheel", "touchmove", "keydown", "pointerdown", "click", "visibilitychange"]) {
    assert.equal(documentTarget.count(type), 0, type);
  }
  for (const type of ["popstate", "hashchange"]) assert.equal(windowObject.count(type), 0, type);
  assert.equal(FakePrototypeOf(context).scrollTo, h.elementScrollTo);
  assert.equal(windowObject.scrollTo, h.windowScrollTo);
  assert.equal(h.history.pushState, h.pushState);
  assert.equal(timers.size, 0);
  for (const key of Object.keys(windowObject)) {
    if (key.startsWith("__codexThreadScroll")) assert.fail(`residual global ${key}`);
  }
  assert.equal(windowObject.__codexThreadScrollRuntime, undefined);
  assert.ok(stored.has("codexThreadScroll"), "saved positions stay for the host's data-clear flow");
});

function FakePrototypeOf(context: vm.Context) {
  return context.Element.prototype;
}
