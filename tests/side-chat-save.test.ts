import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const packageDir = path.resolve(import.meta.dirname, "../extensions/side-chat-save");
const manifest = JSON.parse(readFileSync(path.join(packageDir, "codexpp.json"), "utf8"));
const source = manifest.renderer
  .map((file: string) => readFileSync(path.join(packageDir, file), "utf8"))
  .join("\n");

const uuid = (value: unknown) => {
  const id = String(value || "").trim().replace(/^local:/i, "");
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : "";
};

type AnyFunction = (...args: any[]) => any;

function harness(options: {
  source?: string;
  post?: (path: string, body: any) => Promise<any>;
  document?: any;
  enhancementsEnabled?: boolean;
} = {}) {
  const calls: any[] = [];
  const registrations: string[] = [];
  const listeners = new Map<string, Set<AnyFunction>>();
  const interceptors: Array<{ name: string; handler: AnyFunction }> = [];
  const scanHandlers: Array<{ handler: AnyFunction; options: any }> = [];
  const cleanups: AnyFunction[] = [];
  const scanErrors: unknown[] = [];
  let disposed = false;

  const context: any = {
    window: {
      __CODEX_PLUS_TEST_SIDE_CHAT__: true,
      // 预先记为已加载，避免装上时再去后端读一次树；各测试自行填 links。
      __codexPlusSideChatSaveState: {
        entries: new Map(), manager: null, resolving: null, scanning: false,
        timers: new Map(), subscriptions: new Map(),
        tree: { loaded: true, loading: null, links: new Map(), folded: new Set(), removedBackup: new Map() },
        desktop: null,
      },
    },
    WeakRef, Map, Set, Date, JSON, Math, Object, Array, String, Number, Boolean, RegExp, Error, Promise,
    setTimeout, clearTimeout, setImmediate, queueMicrotask,
    crypto: { randomUUID: () => "22222222-2222-4222-8222-222222222222" },
    enhancementsEnabled: options.enhancementsEnabled ?? true,
    document: options.document ?? { querySelectorAll: () => [] },
    postJson: async (route: string, body: any) => {
      calls.push({ path: route, body });
      return options.post?.(route, body) ?? { status: "ok", source_id: body.source_id, content: options.source || "" };
    },
    showToast: (...args: any[]) => calls.push({ toast: args }),
    loadOptionalCodexAppModule: async () => ({}),
    refreshRecentConversationsForHost: async () => true,
    codexServiceTierDispatcherFromModule: () => null,
    registerCodexPlusExtensionSelector: (selector: string) => { registrations.push(selector); },
    runScanStep: (step: AnyFunction) => {
      try { step(); } catch (error) { scanErrors.push(error); }
    },
    confirmDelete: async () => true,
    sessionDeleteSkipsConfirm: () => false,
    hideDeletedSessionRows: () => [],
    unhideDeletedSessionRows: () => {},
    installActionButtonEvents: (_tab: unknown, button: any, activate: AnyFunction) => {
      if (typeof button?.addEventListener === "function") button.addEventListener("click", activate);
    },
    locationThreadId: () => "",
    normalizedCodexThreadUuid: uuid,
  };

  const native = Object.freeze({
    services: (...args: any[]) => context.codexHostServices?.(...args),
    loadModule: (...args: any[]) => context.loadCodexAppModule?.(...args),
    loadOptionalModule: (...args: any[]) => context.loadOptionalCodexAppModule?.(...args),
    serviceTierDispatcherFromModule: (...args: any[]) => context.codexServiceTierDispatcherFromModule?.(...args),
    findQueryClient: () => context.findCodexQueryClient?.(),
    locationThreadId: () => context.locationThreadId?.(),
    normalizedThreadUuid: (value: unknown) => (context.normalizedCodexThreadUuid ?? uuid)(value),
    confirmDelete: (...args: any[]) => context.confirmDelete?.(...args),
    sessionDeleteSkipsConfirm: (...args: any[]) => context.sessionDeleteSkipsConfirm?.(...args),
    hideDeletedSessionRows: (...args: any[]) => context.hideDeletedSessionRows?.(...args),
    unhideDeletedSessionRows: (...args: any[]) => context.unhideDeletedSessionRows?.(...args),
    refreshRecentConversations: (...args: any[]) => context.refreshRecentConversationsForHost?.(...args),
    installActionButtonEvents: (...args: any[]) => context.installActionButtonEvents?.(...args),
    registerSelector: (selector: string) => context.registerCodexPlusExtensionSelector(selector),
    runScanStep: (step: AnyFunction) => context.runScanStep(step),
    postJson: (...args: any[]) => context.postJson(...args),
  });

  const ctx: any = {
    native,
    backend: {
      call: async (method: string, params: any) => {
        const route = `/side-chat/${method}`;
        calls.push({ path: route, body: params });
        return options.post?.(route, params)
          ?? { status: "ok", source_id: params?.source_id, content: options.source || "" };
      },
    },
    get enhancementsEnabled() { return context.enhancementsEnabled !== false; },
    get disposed() { return disposed; },
    toast(message: string, toastOptions?: any) {
      return toastOptions === undefined ? context.showToast(message) : context.showToast(message, toastOptions);
    },
    on(event: string, handler: AnyFunction) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(handler);
      return () => listeners.get(event)!.delete(handler);
    },
    intercept(name: string, handler: AnyFunction) {
      const entry = { name, handler };
      interceptors.push(entry);
      return () => {
        const index = interceptors.indexOf(entry);
        if (index >= 0) interceptors.splice(index, 1);
      };
    },
    effect(fn: AnyFunction) {
      const cleanup = fn();
      if (typeof cleanup === "function") cleanups.push(cleanup);
      return () => {
        if (typeof cleanup !== "function") return;
        const index = cleanups.indexOf(cleanup);
        if (index >= 0) cleanups.splice(index, 1);
        cleanup();
      };
    },
    onScan(handler: AnyFunction, scanOptions: any) {
      const entry = { handler, options: scanOptions };
      scanHandlers.push(entry);
      return () => {
        const index = scanHandlers.indexOf(entry);
        if (index >= 0) scanHandlers.splice(index, 1);
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      [...cleanups].reverse().forEach((cleanup) => cleanup());
      cleanups.length = 0;
      interceptors.length = 0;
      scanHandlers.length = 0;
      listeners.clear();
    },
  };

  context.codexPlus = { extension: (apply: AnyFunction) => apply(ctx) };
  vm.runInNewContext(source, context);
  const emit = (event: string, ...args: unknown[]) => {
    for (const handler of [...(listeners.get(event) || [])]) handler(...args);
  };
  return {
    api: context.window.__codexPlusSideChatTest,
    calls, context, ctx, registrations, listeners, interceptors, scanHandlers, scanErrors, emit,
    dispose: () => ctx.dispose(),
  };
}

function setEnabled(h: ReturnType<typeof harness>, enabled: boolean) {
  h.context.enhancementsEnabled = enabled;
  h.emit("settings/changed", { key: "enhancementsEnabled", value: enabled, persisted: true });
}

function conversation() {
  return { id: "side", hostId: "local", ephemeral: true, sideConversation: true, forkedFromId: "parent", createdAt: 2000,
    requests: [], turns: [{ turnId: "t1", status: "completed", items: [{ id: "u1", type: "userMessage", content: [{ type: "text", text: "hello" }] }] }] };
}

test("save mounts only on the native tab header, not its controller or content panel", () => {
  const { api, context } = harness();
  const close = {};
  const header = { querySelector: (selector: string) =>
    selector === ':scope > [data-app-shell-tab-close-button]' || selector === 'button[aria-label]' ? close : null };
  const controller = { querySelector: (selector: string) =>
    selector === '[data-tab-id^="sidechat:"]' ? header : selector === 'button[aria-label]' ? close : null };
  // 内容区有菜单按钮；错误挂载的保存按钮也有 aria-label，不能据此认成标签头。
  const panel = { querySelector: (selector: string) =>
    selector === 'button[aria-label]' || selector.includes('side-chat-save') ? {} : null };
  context.document.querySelectorAll = () => [controller, header, panel];
  const tabs = api.tabs();
  assert.equal(tabs.length, 1);
  assert.equal(tabs[0], header);
});

test("saving keeps its text and exactly one spinner across repeated scans", async () => {
  const { api, context } = harness();
  const children: any[] = [], attributes = new Map<string, string>();
  let label = "";
  const button: any = {
    dataset: {},
    get textContent() { return label; },
    set textContent(value: string) { label = value; children.length = 0; },
    getAttribute: (key: string) => attributes.get(key),
    setAttribute: (key: string, value: string) => attributes.set(key, value),
    removeAttribute: (key: string) => attributes.delete(key),
    appendChild: (child: any) => children.push(child),
  };
  const tab = { getAttribute: () => "sidechat:side", querySelector: (selector: string) =>
    selector.includes("side-chat-save") ? button : selector === ':scope > [data-app-shell-tab-close-button]' ? {} : null };
  context.document.querySelectorAll = () => [tab];
  context.document.createElement = () => ({ setAttribute() {} });
  const manager = { requestClient: {}, getConversation: () => conversation() };
  api.state.manager = new WeakRef(manager);
  const entry = { busy: true };
  api.state.entries.set("side", entry);
  for (let scan = 0; scan < 3; scan++) {
    api.refresh();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(button.textContent, "保存中");
    assert.equal(children.length, 1);
    assert.equal(children[0].className, "codex-plus-side-chat-save-spinner");
    assert.equal(button.disabled, true);
  }
  entry.busy = false;
  api.refresh();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(button.textContent, "保存");
  assert.equal(children.length, 0);
  assert.equal(button.disabled, false);
});

test("captures parent history before creating the side, without adding later parent changes", async () => {
  const reference = { byte_length: 160000000, sha256: "captured-prefix", last_turn_id: "t0" };
  const { api, calls } = harness({ post: async () => ({ status: "ok", source_id: "parent", source_ref: reference }) });
  let sends = 0;
  const result = await api.send({ hostId: "local" }, "thread/fork", { threadId: "parent", ephemeral: true, lastTurnId: "t0" }, async () => {
    sends++; assert.equal(calls[0].path, "/side-chat/source"); return { thread: { id: "side" } };
  });
  assert.equal(result.thread.id, "side");
  assert.equal(sends, 1);
  assert.deepEqual(api.state.entries.get("side").source.source_ref, reference);
  assert.equal(api.state.entries.get("side").source.content, undefined);
  assert.equal(calls[0].body.last_turn_id, "t0");
});

test("source capture failure keeps native creation working and blocks an inaccurate save", async () => {
  const { api } = harness({ post: async () => { throw Error("source unavailable"); } });
  await api.send({ hostId: "local" }, "thread/fork", { threadId: "parent", ephemeral: true }, async () => ({ thread: { id: "side" } }));
  await assert.rejects(api.source(conversation(), api.state.entries.get("side")), /source unavailable/);
});

test("does not capture remote forks or ordinary provider requests", async () => {
  const { api, calls } = harness();
  let sends = 0;
  for (const [hostId, method] of [["remote", "thread/fork"], ["local", "turn/start"]]) {
    await api.send({ hostId }, method, { threadId: "parent", ephemeral: true }, async () => { sends++; return {}; });
  }
  assert.equal(sends, 2); assert.equal(calls.length, 0);
});

test("closing a side releases its snapshot only after native success, including when disabled", async () => {
  const h = harness();
  const { api } = h;
  setEnabled(h, false);
  for (const method of ["thread/stop", "thread/unsubscribe"]) {
    api.state.entries.set("side", { source: "snapshot" });
    await assert.rejects(api.send({ hostId: "local" }, method, { threadId: "side" }, async () => { throw Error("close failed"); }));
    assert.ok(api.state.entries.has("side"));
    await api.send({ hostId: "local" }, method, { threadId: "side" }, async () => ({}));
    assert.equal(api.state.entries.has("side"), false);
  }
});

test("blocks active turns, approval requests, running tools, and incomplete paginated history", () => {
  const { api } = harness();
  const active = conversation(); active.turns[0].status = "inProgress";
  assert.throws(() => api.ready(active), /等待/);
  const approval: any = conversation(); approval.requests = [{}];
  assert.throws(() => api.ready(approval), /等待/);
  const tool: any = conversation(); tool.turns[0].items.push({ status: "inProgress" });
  assert.throws(() => api.ready(tool), /等待/);
  assert.throws(() => api.ready({ ...conversation(), turnsPagination: { hasLoadedOldest: false } }), /完整加载/);
});

test("uses canonical island order and deduplicates live turn overlays", () => {
  const { api } = harness();
  const c: any = conversation();
  c.turnHistory = { kind: "canonical", history: { isComplete: true, entitiesByKey: { z: { turnId: "t0" }, a: { turnId: "t1" } }, islands: [{ entries: [{ value: "z" }, { value: "a" }] }] } };
  assert.equal(JSON.stringify(api.turns(c).map((t: any) => t.turnId)), '["t0","t1"]');
});

test("an existing side can only use unchanged parent history", async () => {
  const { api } = harness({ source: '{"timestamp":"1970-01-01T00:00:01.000Z"}\n' });
  const entry: any = {};
  await api.source(conversation(), entry);
  assert.ok(entry.source);
  const changed = harness({ source: '{"timestamp":"1970-01-01T00:00:03.000Z"}\n' });
  await assert.rejects(changed.api.source(conversation(), {}), /主历史已有变化/);
});

test("old size failures recover only when the parent still predates the side", async () => {
  for (const error of ["会话文件超过分享大小限制", "主会话历史超过 16 MiB 上限"]) {
    for (const changed of [false, true]) {
      const reference = { byte_length: 160000000, sha256: "captured-prefix" };
      const { api, calls } = harness({ post: async () => ({ status: "ok", source_id: "parent", source_ref: reference,
        timestamps: [changed ? "1970-01-01T00:00:03.000Z" : "1970-01-01T00:00:01.000Z"],
      }) });
      const entry: any = { error };
      if (changed) await assert.rejects(api.source(conversation(), entry), /主历史已有变化/);
      else assert.deepEqual((await api.source(conversation(), entry)).source_ref, reference);
      assert.equal(calls[0].body.check_timestamps, true);
    }
  }
});

test("missing saved tools or a remaining ephemeral thread fail verification", () => {
  const { api } = harness();
  const turns = [{ turnId: "t1", status: "completed", items: [{ id: "cmd1" }] }];
  const thread: any = { id: "saved", path: "/saved.jsonl", ephemeral: false, turns: [{ id: "t1", status: "completed", items: [] }] };
  assert.throws(() => api.verify(thread, "saved", turns), /不完整/);
  thread.turns[0].items.push({ id: "cmd1" });
  assert.doesNotThrow(() => api.verify(thread, "saved", turns));
  thread.ephemeral = true;
  assert.throws(() => api.verify(thread, "saved", turns), /校验失败/);
});

test("fork naming numbers the same family and preserves intentional suffixes", () => {
  const { api } = harness();
  const parent = { id: "parent", title: "需求讨论" };
  const fork = { id: "fork", forkedFromId: "parent", title: "需求讨论 (2)" };
  const threads = [parent, fork,
    { id: "descendant", forkedFromId: "fork", title: "需求讨论 (5)" },
    { id: "unrelated", title: "需求讨论 (99)" },
  ];
  assert.equal(api.title(parent, []), "需求讨论 (2)");
  assert.equal(api.title(parent, threads), "需求讨论 (6)");
  assert.equal(api.title(fork, threads), "需求讨论 (6)");
  assert.equal(api.title({ id: "report", title: "报告 (2026)" }, threads), "报告 (2026) (2)");
  assert.equal(api.title({ id: "lost", forkedFromId: "missing", title: "需求讨论 (2)" }, []), "需求讨论 (3)");
  assert.equal(api.title({ ...fork, title: "另一个任务" }, threads), "另一个任务 (2)");
  assert.equal(api.title({ id: "empty", title: "  " }, threads), null);
  const long = { id: "long", title: "长".repeat(80) };
  const next = api.title(long, []);
  assert.equal(next, `${"长".repeat(55)}… (2)`);
  assert.equal(api.title(long, [long, { id: "long-fork", forkedFromId: long.id, title: next }]), `${"长".repeat(55)}… (3)`);
});

test("failed verification retains the original side and reuses the written file on retry", async () => {
  let writes = 0, resumes = 0;
  const { api, context } = harness({ post: async path => {
    assert.equal(path, "/side-chat/save"); writes++;
    return { status: "ok", session_id: "saved", path: "/saved.jsonl" };
  } });
  api.state.entries.set("side", { source: { source_id: "parent", content: "fixed source" } });
  const manager = { requestClient: {}, getConversation: () => conversation(), getRecentConversations: () => [], getThreadProjectAssignment: async () => null, sendRequest: async (method: string) => {
    if (method === "thread/resume") { resumes++; return {}; }
    if (method === "thread/read") return { thread: { id: "saved", path: "/saved.jsonl", ephemeral: false, turns: [] } };
    throw Error(`unexpected native write: ${method}`);
  } };
  api.state.manager = new WeakRef(manager);
  await Promise.all([api.save("side"), api.save("side")]);
  await api.save("side");
  assert.equal(writes, 1); assert.equal(resumes, 2);
  assert.ok(context.window.__codexPlusSideChatSaveState.entries.has("side"));
});

test("failed naming retains the side and retries the same saved conversation", async () => {
  let writes = 0, names = 0;
  const { api, calls, context } = harness({ post: async (path) => {
    if (path === "/side-chat/tree") return { status: "ok", links: {}, foldedParents: [] };
    writes++; return { status: "ok", session_id: "saved", path: "/saved.jsonl" };
  } });
  let refreshed = false;
  context.refreshRecentConversationsForHost = async () => { refreshed = true; };
  const manager = {
    requestClient: {}, getConversation: (id: string) => id === "parent" ? { id, title: "需求讨论" } : conversation(),
    getRecentConversations: () => [], getThreadProjectAssignment: async () => null,
    setThreadTitle: async (id: string, title: string) => {
      assert.equal(id, "saved"); assert.equal(title, "hello");
      if (++names === 1) throw Error("title service unavailable");
    },
    sendRequest: async (method: string) => method === "thread/read" ? { thread: {
      id: "saved", ephemeral: false, path: "/saved.jsonl",
      turns: [{ id: "t1", status: "completed", items: [{ id: "u1" }] }],
    } } : {},
  };
  api.state.manager = new WeakRef(manager);
  api.state.entries.set("side", { source: { source_id: "parent", content: "fixed parent" } });
  await api.save("side");
  assert.equal(calls.at(-1).toast[0], "title service unavailable");
  assert.equal(refreshed, false);
  await api.save("side");
  assert.equal(writes, 1); assert.equal(names, 2); assert.equal(refreshed, true);
  assert.match(calls.at(-1).toast[0], /^已保存侧边对话/);
});

test("successful save opens the ordinary thread and only closes an unchanged side", async () => {
  for (const changedDuringSave of [false, true]) {
    const savedId = "22222222-2222-4222-8222-222222222222";
    let closes = 0;
    const nativeCalls: string[] = [];
    const treeCalls: any[] = [];
    const c = conversation();
    const reference = { byte_length: 160000000, sha256: "captured-prefix" };
    const { api, calls, context } = harness({ post: async (path, body) => {
      if (path === "/side-chat/tree") {
        treeCalls.push(body);
        return { status: "ok", links: {}, foldedParents: [] };
      }
      assert.equal(path, "/side-chat/save");
      assert.deepEqual(body.source_ref, reference);
      assert.equal(Object.hasOwn(body, "source_content"), false);
      assert.ok(JSON.stringify(body).length < 4096);
      return { status: "ok", session_id: savedId, path: "/saved.jsonl" };
    } });
    context.document.querySelectorAll = () => [{
      getAttribute: () => "sidechat:side",
      querySelector: (selector: string) => selector.startsWith("[data-tab-id") ? null : {},
      querySelectorAll: () => [{ getAttribute: () => "Close tab", click: () => { closes++; } }],
    }];
    // 本测试关注保存完成后的行为，按钮刷新由扫描负责。
    api.state.scanning = true;
    context.codexServiceTierDispatcherFromModule = () => ({ dispatchHostMessage: async (message: any) => {
      assert.equal(message.path, "/local/" + savedId);
      context.locationThreadId = () => savedId;
      if (changedDuringSave) c.turns.push({ turnId: "new-turn", status: "inProgress", items: [] });
    } });
    const manager = { requestClient: {}, getConversation: (id: string) => id === "parent" ? { id, title: "需求讨论" } : c,
      getRecentConversations: () => [], getThreadProjectAssignment: async () => null,
      setThreadTitle: async (id: string, title: string) => {
        assert.equal(id, savedId); assert.equal(title, "hello"); nativeCalls.push("setThreadTitle");
      }, sendRequest: async (method: string) => {
      nativeCalls.push(method);
      if (method === "thread/read") return { thread: { id: savedId, ephemeral: false, path: "/saved.jsonl", turns: [{ id: "t1", status: "completed", items: [{ id: "u1" }] }] } };
      return {};
    } };
    api.state.manager = new WeakRef(manager);
    api.state.entries.set("side", { source: { source_id: "parent", source_ref: reference } });
    await api.save("side");
    assert.deepEqual(nativeCalls, ["thread/resume", "thread/read", "setThreadTitle"]);
    assert.equal(treeCalls.some(body => body.action === "link" && body.child_id === savedId && body.parent_id === "parent"), true);
    assert.equal(closes, changedDuringSave ? 0 : 1);
    assert.equal(calls.at(-1).toast[0], "已保存侧边对话「hello」");
  }
});

test("inherits the parent project ID even when two projects have the same name and directory", async () => {
  const projects = [
    { id: "old-chat", name: "chat", rootPaths: ["D:\\projects\\chat"] },
    { id: "current-chat", name: "chat", rootPaths: ["D:\\projects\\chat"] },
  ];
  for (const project of projects) {
    const assignment = { projectKind: "local", projectId: project.id };
    const assignments = new Map<string, any>([["parent", assignment]]);
    const order: string[] = [];
    const { api, calls, context } = harness({ post: async (path) => {
      if (path === "/side-chat/tree") return { status: "ok", links: {}, foldedParents: [] };
      return { status: "ok", session_id: "saved", path: "/saved.jsonl" };
    } });
    context.refreshRecentConversationsForHost = async () => { order.push("refresh"); };
    const manager = {
      requestClient: {}, getConversation: () => conversation(), getRecentConversations: () => [],
      getThreadProjectAssignment: async (id: string) => assignments.get(id) ?? null,
      runtimeSettings: { saveThreadProjectAssignment: async ({ threadId, assignment }: any) => {
        order.push("assign"); assignments.set(threadId, assignment);
      } },
      sendRequest: async (method: string) => method === "thread/read" ? { thread: {
        id: "saved", ephemeral: false, path: "/saved.jsonl",
        turns: [{ id: "t1", status: "completed", items: [{ id: "u1" }] }],
      } } : {},
    };
    api.state.manager = new WeakRef(manager);
    api.state.entries.set("side", { source: { source_id: "parent", content: "fixed parent" } });
    await api.save("side");
    assert.deepEqual(assignments.get("saved"), assignment);
    assert.deepEqual(order, ["assign", "refresh"]);
    assert.equal(calls.filter((entry: any) => entry.toast).at(-1).toast.length, 1);
    assert.match(calls.filter((entry: any) => entry.toast).at(-1).toast[0], /^已保存侧边对话/);
  }
});

test("failed or mismatched project assignment retains the side and reuses the saved file", async () => {
  for (const mode of ["reject", "mismatch", "unavailable"]) {
    let writes = 0, attempt = 0;
    const assignment = { projectKind: "local", projectId: "parent-project" };
    let savedAssignment: any = null;
    const { api, calls, context } = harness({ post: async () => {
      writes++; return { status: "ok", session_id: "saved", path: "/saved.jsonl" };
    } });
    context.refreshRecentConversationsForHost = async () => assert.fail("must not open an unassigned thread");
    const manager: any = {
      requestClient: {}, getConversation: () => conversation(), getRecentConversations: () => [],
      getThreadProjectAssignment: async (id: string) => id === "parent" ? assignment : savedAssignment,
      threadWorkspaceStorage: { setProjectAssignment: async (_id: string, value: any) => {
        attempt++;
        if (mode === "reject") throw Error("project service unavailable");
        savedAssignment = { ...value, projectId: "other-project" };
      } },
      sendRequest: async (method: string) => method === "thread/read" ? { thread: {
        id: "saved", ephemeral: false, path: "/saved.jsonl",
        turns: [{ id: "t1", status: "completed", items: [{ id: "u1" }] }],
      } } : {},
    };
    if (mode === "unavailable") delete manager.threadWorkspaceStorage;
    api.state.manager = new WeakRef(manager);
    api.state.entries.set("side", { source: { source_id: "parent", content: "fixed parent" } });
    await api.save("side");
    await api.save("side");
    assert.equal(writes, 1);
    assert.equal(attempt, mode === "unavailable" ? 0 : 2);
    assert.equal(calls.filter((entry: any) => entry.toast).at(-1).toast.length, 1);
    assert.match(calls.filter((entry: any) => entry.toast).at(-1).toast[0], /project service unavailable|项目归属校验失败|无法登记项目归属/);
    assert.ok(api.state.entries.has("side"));
  }
});

test("auto-save persists silently without closing tab and updates the same save_id across turns", async () => {
  const savePayloads: any[] = [];
  const treePayloads: any[] = [];
  const nativeCalls: string[] = [];
  let closes = 0;
  let navigated = 0;
  const c = conversation();
  const { api, calls, context } = harness({ post: async (path, body) => {
    if (path === "/side-chat/save") {
      savePayloads.push(body);
      return { status: "ok", session_id: body.save_id, path: "/saved.jsonl", sha256: "a".repeat(64) };
    }
    if (path === "/side-chat/tree") {
      treePayloads.push(body);
      return { status: "ok", links: {}, foldedParents: [] };
    }
    return { status: "ok" };
  } });
  context.document.querySelectorAll = () => [{
    getAttribute: () => "sidechat:side",
    querySelector: (selector: string) => selector.startsWith("[data-tab-id") ? null : {},
    querySelectorAll: () => [{ getAttribute: () => "Close tab", click: () => { closes++; } }],
  }];
  context.codexServiceTierDispatcherFromModule = () => ({ dispatchHostMessage: async () => { navigated++; } });
  api.state.scanning = true;
  const manager = {
    requestClient: {},
    getConversation: (id: string) => id === "parent" ? { id, title: "主对话" } : c,
    getRecentConversations: () => [],
    getThreadProjectAssignment: async () => null,
    setThreadTitle: async () => { nativeCalls.push("setThreadTitle"); },
    sendRequest: async (method: string) => {
      nativeCalls.push(method);
      if (method === "thread/read") {
        return { thread: {
          id: "22222222-2222-4222-8222-222222222222", ephemeral: false, path: "/saved.jsonl",
          turns: c.turns.map(t => ({ id: t.turnId, status: t.status, items: t.items.map(i => ({ id: i.id })) })),
        } };
      }
      return {};
    },
  };
  api.state.manager = new WeakRef(manager);
  api.state.entries.set("side", { isSideChat: true, source: { source_id: "parent", content: "fixed" } });

  // 第一轮自动保存：不跳转、不关标签、不弹 toast，写入父子链接。
  assert.equal(await api.save("side", { mode: "auto" }), true);
  assert.equal(savePayloads.length, 1);
  assert.equal(savePayloads[0].allow_update, undefined);
  assert.equal(closes, 0);
  assert.equal(navigated, 0);
  assert.equal(calls.some(entry => entry.toast), false);
  assert.equal(treePayloads[0].action, "link");
  assert.equal(treePayloads[0].child_id, "22222222-2222-4222-8222-222222222222");

  // 同轮次重复自动保存直接幂等跳过。
  assert.equal(await api.save("side", { mode: "auto" }), true);
  assert.equal(savePayloads.length, 1);

  // 追加第二轮后自动更新：沿用同一个 save_id + saved_at，带 allow_update: true，先退订再恢复校验。
  c.turns.push({ turnId: "t2", status: "completed", items: [{ id: "u2", type: "userMessage", content: [{ type: "text", text: "follow-up" }] }] });
  assert.equal(await api.save("side", { mode: "auto" }), true);
  assert.equal(savePayloads.length, 2);
  assert.equal(savePayloads[1].save_id, savePayloads[0].save_id);
  assert.equal(savePayloads[1].saved_at, savePayloads[0].saved_at);
  assert.equal(savePayloads[1].allow_update, true);
  assert.equal(savePayloads[1].expected_sha256, "a".repeat(64));
  assert.equal(savePayloads[1].require_link, true);
  assert.ok(nativeCalls.includes("thread/unsubscribe"));
  assert.equal(treePayloads.at(-1).action, "update_meta");
});

const attachedParent = "11111111-1111-4111-8111-111111111111";
const attachedChild = "22222222-2222-4222-8222-222222222222";
const attachedOther = "33333333-3333-4333-8333-333333333333";

function attachedFixture() {
  const links: Record<string, any> = {};
  const h = harness({ post: async (path, p) => {
    assert.equal(path, "/side-chat/tree");
    if (p.action === "link") links[p.child_id] = {
      parentId: p.parent_id, sideId: p.side_id, title: p.title, createdAt: p.created_at, updatedAt: p.updated_at,
    };
    if (p.action === "update_meta") Object.assign(links[p.child_id], { title: p.title, updatedAt: p.updated_at });
    return { status: "ok", links: { ...links } };
  } });
  const children = [attachedChild, attachedOther].map(id => ({ id, title: "侧聊", isResponseInProgress: false }));
  const snapshot = { hostId: "local", parentId: attachedParent, children };
  const query = { queryKey: ["attached-side-chats", "local", attachedParent], state: { data: snapshot, dataUpdatedAt: 1, status: "success" } };
  const threads = children.map(({ id }) => ({
    id, attachedToThreadId: attachedParent, ephemeral: false, path: "/native/" + id, name: id === attachedChild ? "第一条" : "第二条",
    createdAt: 1797656411, updatedAt: 1797656430, status: { type: "idle" }, preview: "原生对话",
  }));
  const requests: any[] = [];
  const manager = {
    sendRequest: async (method: string, params: any) => {
      requests.push({ method, params });
      return { data: threads, nextCursor: null };
    },
  };
  h.context.findCodexQueryClient = () => ({ getQueryCache: () => ({ getAll: () => [query] }) });
  h.api.state.manager = new WeakRef(manager);
  const scan = async () => {
    h.scanHandlers[0].handler();
    await new Promise(resolve => setImmediate(resolve));
  };
  return { ...h, scan, manager, requests, links, query, threads };
}

test("native attached chats recover after a reload without a tab header or any copied history", async () => {
  const h = attachedFixture();
  await h.scan();
  assert.equal(h.api.state.tree.links.size, 2);
  assert.equal(h.links[attachedChild].parentId, attachedParent);
  assert.equal(h.links[attachedChild].sideId, attachedChild);
  assert.equal(h.links[attachedChild].createdAt, 1797656411000);
  assert.equal(h.links[attachedChild].updatedAt, 1797656430000);
  assert.equal(h.links[attachedChild].title, "第一条");
  await h.scan();
  assert.deepEqual(h.calls.map(c => [c.path, c.body?.action]), [["/side-chat/tree", "link"], ["/side-chat/tree", "link"]]);
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].method, "thread/list");
  assert.equal(h.requests[0].params.attachedToThreadId, attachedParent);
  assert.equal(h.requests[0].params.archived, false);
  assert.equal(h.requests[0].params.useStateDbOnly, true);
  assert.equal(h.api.state.entries.size, 0);
});

test("native reply completion links once and subsequent turns only refresh metadata", async () => {
  const h = attachedFixture();
  h.threads.length = 1;
  h.threads[0].status.type = "active";
  await h.scan();
  assert.equal(h.calls.length, 0);
  h.threads[0].status.type = "idle";
  h.emit("codex/turn/completed", { threadId: attachedChild });
  await h.scan();
  assert.equal(h.calls.length, 1);
  h.threads[0].updatedAt += 60;
  h.threads[0].name = "新标题";
  h.query.state.dataUpdatedAt++;
  await h.scan();
  await h.scan();
  assert.deepEqual(h.calls.map(c => c.body?.action), ["link", "update_meta"]);
  assert.equal(h.links[attachedChild].title, "新标题");
  assert.equal(h.api.state.tree.links.size, 1);
  assert.equal(h.api.state.timers.size, 0);
});

test("native discovery ignores remote, unrelated, ephemeral, detached, archived and deleted chats", async () => {
  const h = attachedFixture();
  h.query.queryKey[1] = "ssh";
  await h.scan();
  h.query.queryKey[1] = "local";
  h.query.state.data.hostId = "ssh";
  await h.scan();
  assert.equal(h.requests.length, 0);
  h.query.state.data.hostId = "local";
  h.threads[0].ephemeral = true;
  h.threads[1].attachedToThreadId = attachedOther;
  await h.scan();
  assert.equal(h.calls.length, 0);
  h.threads[0].ephemeral = false;
  h.threads[1].attachedToThreadId = attachedParent;
  h.api.state.tree.links.set(attachedChild, { parentId: attachedParent, sideId: attachedChild, detached: true });
  h.api.state.tree.links.set(attachedOther, { parentId: attachedParent, sideId: attachedOther, archived: true });
  h.query.state.dataUpdatedAt++;
  await h.scan();
  assert.equal(h.calls.length, 0);
  h.api.state.tree.links.clear();
  h.api.state.tree.removedBackup.set(attachedChild, {});
  h.context.window.__codexPlusDeletedSessionRowIds = new Set([attachedOther]);
  h.query.state.dataUpdatedAt++;
  await h.scan();
  assert.equal(h.calls.length, 0);
});

test("native discovery recovers a visible parent's closed chats from the local index", async () => {
  const h = attachedFixture();
  h.context.findCodexQueryClient = () => null;
  const parentRow = { getAttribute: (name: string) => name === "data-app-action-sidebar-thread-id" ? "local:" + attachedParent : null };
  h.context.document.querySelectorAll = (s: string) => s === "[data-app-action-sidebar-thread-id]" ? [parentRow] : [];
  const post = h.ctx.backend.call;
  h.ctx.backend.call = async (method: string, params: any) => params.action === "get"
    ? { status: "ok", links: {}, nativeParents: [attachedParent, attachedOther] }
    : post(method, params);
  await h.api.hydrateTree(true);
  await h.scan();
  await h.scan();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].params.attachedToThreadId, attachedParent);
  assert.equal(h.api.state.tree.links.size, 2);
});

test("native discovery reads the next page once and stops on disposal", async () => {
  const h = attachedFixture();
  let resume!: () => void;
  h.manager.sendRequest = async (_method, params) => {
    h.requests.push(params);
    if (!params.cursor) return { data: [h.threads[0]], nextCursor: "next" as any };
    await new Promise<void>(resolve => { resume = resolve; });
    return { data: [h.threads[1]], nextCursor: null };
  };
  await h.scan();
  await h.scan();
  assert.equal(h.requests.length, 2);
  assert.equal(h.requests[1].cursor, "next");
  assert.equal(h.calls.length, 1);
  h.dispose();
  resume();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.calls.length, 1);
});

test("native attached fork still refreshes on completion when its parent tab was closed", async () => {
  const h = attachedFixture();
  h.context.findCodexQueryClient = () => null;
  let sent = 0;
  const response = { thread: h.threads[0] };
  assert.equal(await h.api.send({ hostId: "local" }, "thread/fork", {
    threadId: attachedParent, attachToSource: true,
  }, async () => { sent++; return response; }), response);
  assert.equal(sent, 1);
  h.emit("codex/turn/completed", { threadId: attachedChild });
  await h.scan();
  assert.equal(h.links[attachedChild]?.parentId, attachedParent);
  assert.equal(h.requests.length, 1);
  assert.equal(h.api.state.timers.size, 0);
  h.threads[0].updatedAt += 60;
  h.emit("codex/turn/completed", { threadId: attachedChild });
  await h.scan();
  assert.equal(h.links[attachedChild].updatedAt, h.threads[0].updatedAt * 1000);
  assert.ok(h.calls.every(c => c.path === "/side-chat/tree"));
});

test("derives clean title from first user prompt and formats relative time", () => {
  const { api } = harness();
  assert.equal(api.promptTitle([{ items: [{ type: "userMessage", content: [{ type: "text", text: "/btw  部分数据，索引进度\n49/2321" }] }] }]), "部分数据，索引进度 49/2321");
  const longText = "查".repeat(80);
  assert.equal(api.promptTitle([{ items: [{ type: "userMessage", content: [{ type: "text", text: longText }] }] }]), `${"查".repeat(55)}…`);
  assert.equal(api.derivedTitle([{ items: [] }], { id: "p", title: "主对话" }, []), "主对话 (2)");
  const now = 1_700_000_000_000;
  assert.equal(api.relativeTime(now - 15_000, now), "now");
  assert.equal(api.relativeTime(now - 5 * 60_000, now), "5m");
  assert.equal(api.relativeTime(now - 3 * 3600_000, now), "3h");
  assert.equal(api.relativeTime(now - 2 * 86400_000, now), "2d");
});

test("opening a saved side chat reaches the desktop when the legacy dispatcher is absent", async () => {
  const { api, context } = harness();
  const childId = "22222222-2222-4222-8222-222222222222";
  const desktopWindow = context.window;
  const origin = "app://-";
  const openedPaths: string[] = [];
  const receive = (event: Pick<MessageEvent, "source" | "origin" | "data">) => {
    if (event.source === desktopWindow && event.origin === origin && event.data?.type === "navigate-to-route") {
      openedPaths.push(event.data.path);
      context.locationThreadId = () => childId;
    }
  };
  context.MessageEvent = MessageEvent;
  context.loadOptionalCodexAppModule = async () => null;
  desktopWindow.dispatchEvent = receive;
  desktopWindow.postMessage = (data: unknown, targetOrigin: string) => {
    assert.equal(targetOrigin, "/");
    queueMicrotask(() => receive({ data, origin, source: desktopWindow }));
  };

  assert.equal(await api.openChild(childId), true);
  assert.deepEqual(openedPaths, [`/local/${childId}`]);
});

test("opening a saved side chat does not post a fallback when the legacy dispatcher succeeds", async () => {
  const { api, context } = harness();
  const childId = "22222222-2222-4222-8222-222222222222";
  const dispatched: unknown[][] = [];
  const fallback: unknown[][] = [];
  context.codexServiceTierDispatcherFromModule = () => ({
    dispatchHostMessage: async ({ type, path }: { type: string; path: string }) => {
      dispatched.push([type, path]);
      context.locationThreadId = () => childId;
    },
  });
  context.window.postMessage = (...args: unknown[]) => fallback.push(args);

  assert.equal(await api.openChild(childId), true);
  assert.deepEqual(dispatched, [["navigate-to-route", `/local/${childId}`]]);
  assert.deepEqual(fallback, []);
});

for (const failure of ["module load rejects", "legacy dispatcher throws", "legacy dispatcher rejects"]) {
  test(`opening a saved side chat posts exactly once when the ${failure}`, async () => {
    const { api, context } = harness();
    const childId = "22222222-2222-4222-8222-222222222222";
    const attempts: unknown[][] = [];
    const error = new Error(failure);
    context.loadOptionalCodexAppModule = async () => {
      attempts.push(["load"]);
      if (failure === "module load rejects") throw error;
      return {};
    };
    context.codexServiceTierDispatcherFromModule = () => ({
      dispatchHostMessage: ({ type, path }: { type: string; path: string }) => {
        attempts.push(["dispatch", type, path]);
        if (failure === "legacy dispatcher throws") throw error;
        return Promise.reject(error);
      },
    });
    context.window.postMessage = ({ type, path }: { type: string; path: string }, targetOrigin: string) => {
      attempts.push(["post", type, path, targetOrigin]);
      context.locationThreadId = () => childId;
    };

    assert.equal(await api.openChild(childId), true);
    const route = `/local/${childId}`;
    const expected = [["load"]];
    if (failure !== "module load rejects") expected.push(["dispatch", "navigate-to-route", route]);
    expected.push(["post", "navigate-to-route", route, "/"]);
    assert.deepEqual(attempts, expected);
  });
}

test("opening a saved side chat returns false when neither navigation channel is available", async () => {
  const { api } = harness();
  assert.equal(await api.openChild("22222222-2222-4222-8222-222222222222"), false);
});

test("opening a saved side chat returns false without retrying when both channels throw", async () => {
  const { api, context } = harness();
  const childId = "22222222-2222-4222-8222-222222222222";
  const attempts: unknown[][] = [];
  context.codexServiceTierDispatcherFromModule = () => ({
    dispatchHostMessage: ({ type, path }: { type: string; path: string }) => {
      attempts.push(["dispatch", type, path]);
      throw new Error("legacy dispatch failed");
    },
  });
  context.window.postMessage = ({ type, path }: { type: string; path: string }, targetOrigin: string) => {
    attempts.push(["post", type, path, targetOrigin]);
    throw new Error("postMessage failed");
  };

  assert.equal(await api.openChild(childId), false);
  const route = `/local/${childId}`;
  assert.deepEqual(attempts, [
    ["dispatch", "navigate-to-route", route],
    ["post", "navigate-to-route", route, "/"],
  ]);
});

test("an acknowledged legacy send without a route change falls back and confirms the destination", async () => {
  const { api, context, calls } = harness();
  const childId = "22222222-2222-4222-8222-222222222222";
  const attempts: string[] = [];
  context.setTimeout = (callback: () => void) => setTimeout(callback, 0);
  context.codexServiceTierDispatcherFromModule = () => ({
    dispatchHostMessage: async () => { attempts.push("legacy"); },
  });
  context.window.postMessage = () => {
    attempts.push("fallback");
    context.locationThreadId = () => childId;
  };

  assert.equal(await api.openChild(childId), true);
  assert.deepEqual(attempts, ["legacy", "fallback"]);
  assert.deepEqual(calls, []);
});

test("opening confirms the native selection when the desktop uses an in-memory route", async () => {
  const { api, context, calls } = harness();
  const childId = "22222222-2222-4222-8222-222222222222";
  const otherId = "33333333-3333-4333-8333-333333333333";
  let selectedId = otherId;
  let dispatches = 0;
  let fallbacks = 0;
  context.document.querySelector = (selector: string) =>
    selector.includes('data-app-action-sidebar-thread-selected="true"')
      ? { getAttribute: () => selectedId }
      : null;
  context.codexServiceTierDispatcherFromModule = () => ({
    dispatchHostMessage: async ({ path }: { path: string }) => {
      dispatches++;
      assert.equal(path, `/local/${childId}`);
      selectedId = childId;
    },
  });
  context.window.postMessage = () => { fallbacks++; };

  assert.equal(await api.openChild(childId), true);
  assert.equal(dispatches, 1);
  assert.equal(fallbacks, 0);
  assert.deepEqual(calls, []);
});

test("a pending host dispatch never sends a duplicate and reports an unconfirmed open once", async () => {
  const { api, context, calls } = harness();
  const childId = "22222222-2222-4222-8222-222222222222";
  let fallbackCount = 0;
  context.setTimeout = (callback: () => void) => setTimeout(callback, 0);
  context.codexServiceTierDispatcherFromModule = () => ({
    dispatchHostMessage: () => new Promise(() => {}),
  });
  context.window.postMessage = () => { fallbackCount++; };

  assert.equal(await api.openChild(childId), false);
  assert.equal(fallbackCount, 0);
  assert.deepEqual(calls, [{ toast: ["未能打开侧边对话，请重试"] }]);
});

test("a late failure from the previous side chat cannot send a fallback after a newer click", async () => {
  const { api, context, calls } = harness();
  const firstId = "22222222-2222-4222-8222-222222222222";
  const secondId = "33333333-3333-4333-8333-333333333333";
  let announceFirst!: () => void;
  let rejectFirst!: (error: Error) => void;
  const started = new Promise<void>(resolve => { announceFirst = resolve; });
  const attemptedFallbacks: unknown[] = [];
  context.codexServiceTierDispatcherFromModule = () => ({
    dispatchHostMessage: ({ path }: { path: string }) => {
      if (path.endsWith(firstId)) {
        return new Promise<void>((_, reject) => {
          rejectFirst = reject;
          announceFirst();
        });
      }
      context.locationThreadId = () => secondId;
      return Promise.resolve();
    },
  });
  context.window.postMessage = (message: unknown) => { attemptedFallbacks.push(message); };

  const first = api.openChild(firstId);
  await started;
  assert.equal(await api.openChild(secondId), true);
  rejectFirst(new Error("late failure"));
  assert.equal(await first, false);
  assert.deepEqual(attemptedFallbacks, []);
  assert.deepEqual(calls, []);
});

test("a known-deleted side chat reports that it is unavailable without navigating", async () => {
  const { api, context, calls } = harness();
  const childId = "22222222-2222-4222-8222-222222222222";
  let attempts = 0;
  context.window.__codexPlusDeletedSessionRowIds = new Set([childId]);
  context.loadOptionalCodexAppModule = async () => { attempts++; };
  context.window.postMessage = () => { attempts++; };

  assert.equal(await api.openChild(childId), false);
  assert.equal(attempts, 0);
  assert.deepEqual(calls, [{ toast: ["侧边对话已归档或删除，无法打开"] }]);
});

test("sidebar pocket renders nested children, falls back when parent absent, and supports fold/detach/archive/delete+undo", async () => {
  const parentId = "11111111-1111-4111-8111-111111111111";
  const childId = "22222222-2222-4222-8222-222222222222";
  const sideId = "33333333-3333-4333-8333-333333333333";
  const treeCalls: any[] = [];
  const deleteCalls: any[] = [];
  const archiveCalls: any[] = [];
  const navigated: string[] = [];
  let closedTabs = 0;

  // 最小 DOM 桩：支持父宿主、子行、style 标签与事件派发。
  class MiniEl {
    tagName: string;
    className = "";
    id = "";
    textContent = "";
    innerHTML = "";
    dataset: Record<string, string> = {};
    attributes = new Map<string, string>();
    children: MiniEl[] = [];
    parentElement: MiniEl | null = null;
    listeners = new Map<string, Array<(ev: any) => void>>();
    constructor(tag: string) { this.tagName = tag.toUpperCase(); }
    setAttribute(k: string, v: string) { this.attributes.set(k, String(v)); if (k === "id") this.id = String(v); }
    getAttribute(k: string) { return this.attributes.get(k) ?? null; }
    removeAttribute(k: string) { this.attributes.delete(k); }
    appendChild(child: MiniEl) { child.parentElement = this; this.children.push(child); return child; }
    append(...nodes: MiniEl[]) { nodes.forEach(n => this.appendChild(n)); }
    get nextElementSibling(): MiniEl | null {
      const siblings = this.parentElement?.children;
      return siblings?.[siblings.indexOf(this) + 1] ?? null;
    }
    after(node: MiniEl) {
      if (!this.parentElement) return;
      node.remove();
      node.parentElement = this.parentElement;
      this.parentElement.children.splice(this.parentElement.children.indexOf(this) + 1, 0, node);
    }
    remove() {
      if (!this.parentElement) return;
      this.parentElement.children = this.parentElement.children.filter(c => c !== this);
      this.parentElement = null;
    }
    addEventListener(type: string, fn: (ev: any) => void) {
      this.listeners.set(type, [...(this.listeners.get(type) || []), fn]);
    }
    trigger(type: string) {
      const ev = { preventDefault() {}, stopPropagation() {} };
      (this.listeners.get(type) || []).forEach(fn => fn(ev));
    }
    closest(sel: string): MiniEl | null {
      for (let cur: MiniEl | null = this; cur; cur = cur.parentElement) {
        if (sel === "[data-codex-tab-conversation-drop-target]" && cur.attributes.has("data-codex-tab-conversation-drop-target")) return cur;
      }
      return null;
    }
    querySelector(sel: string): MiniEl | null {
      const clean = sel.replace(/^:scope\s*>\s*/, "");
      for (const child of this.children) {
        if (clean === '[data-codex-plus-ext="side-chat-fold"]' && child.getAttribute("data-codex-plus-ext") === "side-chat-fold") return child;
        if (clean === '[data-codex-plus-ext="side-chat-pocket"]' && child.getAttribute("data-codex-plus-ext") === "side-chat-pocket") return child;
        if (clean === '[data-sidebar-sticky-heading="true"]' && child.getAttribute("data-sidebar-sticky-heading") === "true") return child;
        if (clean === 'button[aria-haspopup="menu"]' && child.tagName === "BUTTON" && child.getAttribute("aria-haspopup") === "menu") return child;
        const nested = child.querySelector(clean);
        if (nested) return nested;
      }
      return null;
    }
  }

  const head = new MiniEl("head");
  const parentHost = new MiniEl("div");
  parentHost.setAttribute("data-codex-tab-conversation-drop-target", "");
  const parentRow = new MiniEl("div");
  parentRow.setAttribute("data-app-action-sidebar-thread-id", `local:${parentId}`);
  parentRow.setAttribute("data-app-action-sidebar-thread-title", "用量统计UI红包优化方案");
  parentRow.setAttribute("data-app-action-sidebar-thread-selected", "true");
  parentHost.appendChild(parentRow);

  const childHost = new MiniEl("div");
  childHost.setAttribute("data-codex-tab-conversation-drop-target", "");
  const childNativeRow = new MiniEl("div");
  childNativeRow.setAttribute("data-app-action-sidebar-thread-id", `local:${childId}`);
  childNativeRow.setAttribute("data-app-action-sidebar-thread-title", "部分数据，索引进度 49/2321");
  childHost.appendChild(childNativeRow);

  let sidebarRows: MiniEl[] = [parentRow, childNativeRow];
  let priorityListRef: MiniEl | null = null;
  const priorityAttr = "data-codex-side-chat-priority-section";
  const openTabs = [{
    getAttribute: () => `sidechat:${sideId}`,
    querySelector: (s: string) => s === ':scope > [data-app-shell-tab-close-button]' ? {} : null,
    querySelectorAll: () => [{ getAttribute: () => "Close tab", click: () => { closedTabs++; } }],
  }];
  let undoCb: (() => void) | null = null;

  const { api, context } = harness({ post: async (path, body) => {
    if (path === "/side-chat/tree") {
      treeCalls.push(body);
      return { status: "ok" };
    }
    if (path === "/delete") {
      deleteCalls.push(body);
      return { status: "local_deleted", session_id: body.session_id, undo_token: "tok-1", message: "删除成功" };
    }
    return { status: "ok" };
  } });
  context.head = head;
  context.document = {
    head,
    createElement: (tag: string) => new MiniEl(tag),
    getElementById: (id: string) => head.children.find(c => c.id === id) || null,
    querySelector: (sel: string) => {
      if (sel.includes("selected")) return sidebarRows.find(r => r.getAttribute("data-app-action-sidebar-thread-selected") === "true") || null;
      return null;
    },
    querySelectorAll: (sel: string) => {
      if (sel === "[data-app-action-sidebar-thread-id]") return sidebarRows;
      if (sel === '[data-codex-side-chat-parent="true"]') return parentHost.getAttribute("data-codex-side-chat-parent") === "true" ? [parentHost] : [];
      if (sel === '[data-tab-id^="sidechat:"]') return openTabs;
      if (sel === '[role="list"][class*="priority-list"] > *') return priorityListRef?.children || [];
      if (sel === `[${priorityAttr}]`) return (priorityListRef?.children || []).filter(c => c.getAttribute(priorityAttr) !== null);
      return [];
    },
  };
  context.codexServiceTierDispatcherFromModule = () => ({
    dispatchHostMessage: async (msg: any) => {
      navigated.push(msg.path);
      context.locationThreadId = () => msg.path.split("/").at(-1);
    },
  });
  context.showToast = (_msg: string, opts?: any) => { if (opts?.onUndone) undoCb = opts.onUndone; };
  context.sessionDeleteSkipsConfirm = () => true;
  api.state.manager = new WeakRef({
    requestClient: {},
    sendRequest: async (method: string, params: any) => { archiveCalls.push({ method, params }); return {}; },
  });

  // 注入树状态并渲染侧栏口袋卡片。
  const side = conversation();
  side.id = sideId;
  api.state.manager.deref().getConversation = () => side;
  api.state.entries.set(sideId, { savedSessionId: childId, lastSavedFingerprint: JSON.stringify(side.turns) });
  api.state.tree.loaded = true;
  api.state.tree.links.set(childId, {
    parentId, sideId, title: "部分数据，索引进度 49/2321",
    createdAt: Date.now() - 5000, updatedAt: Date.now() - 5000, detached: false, archived: false,
  });
  api.refreshTree();

  assert.equal(parentHost.getAttribute("data-codex-side-chat-parent"), "true");
  assert.equal(parentHost.getAttribute("data-codex-side-chat-folded"), "false");
  assert.equal(parentHost.getAttribute("data-codex-side-chat-active"), "true");
  const hiddenStyle = head.children.find(c => c.id === "codex-plus-side-chat-tree-hidden-rows");
  assert.ok(hiddenStyle?.textContent.includes(childId), "父对话可见时隐藏子对话原生平级行");
  assert.match(hiddenStyle?.textContent || "", /:not\(\[data-codex-side-chat-priority-section\] \*\)/, "隐藏规则靠区块标记放行优先事项区块");
  assert.doesNotMatch(hiddenStyle?.textContent || "", /:not\([^)]*:has\(/, "规则的 :not() 里不能带 :has()：那会让页面任何变动都整页重算样式");
  assert.equal(childNativeRow.getAttribute("inert"), "");
  assert.equal(parentRow.getAttribute("inert"), null);

  // 「优先事项」区块里的子侧聊行不设 inert，下方日期分组里的同行仍设 inert。
  const priorityList = new MiniEl("div");
  priorityList.setAttribute("role", "list");
  priorityList.className = "@container/priority-list flex flex-col";
  const prioritySection = new MiniEl("div");
  const priorityHeading = new MiniEl("div");
  priorityHeading.setAttribute("data-sidebar-sticky-heading", "true");
  const priorityMenuBtn = new MiniEl("button");
  priorityMenuBtn.setAttribute("aria-haspopup", "menu");
  priorityHeading.appendChild(priorityMenuBtn);
  prioritySection.appendChild(priorityHeading);
  const priorityChildRow = new MiniEl("div");
  priorityChildRow.setAttribute("data-app-action-sidebar-thread-id", `local:${childId}`);
  prioritySection.appendChild(priorityChildRow);
  priorityList.appendChild(prioritySection);
  const todaySection = new MiniEl("div");
  const todayHeading = new MiniEl("div");
  todayHeading.setAttribute("data-sidebar-sticky-heading", "true");
  todaySection.appendChild(todayHeading);
  const todayChildRow = new MiniEl("div");
  todayChildRow.setAttribute("data-app-action-sidebar-thread-id", `local:${childId}`);
  todaySection.appendChild(todayChildRow);
  priorityList.appendChild(todaySection);
  sidebarRows = [parentRow, priorityChildRow, todayChildRow];
  priorityListRef = priorityList;
  api.refreshTree();
  assert.equal(prioritySection.getAttribute(priorityAttr), "", "优先事项区块打上放行标记");
  assert.equal(todaySection.getAttribute(priorityAttr), null, "日期分组不能被标成优先事项");
  assert.equal(priorityChildRow.getAttribute("inert"), null, "优先事项里的子侧聊行不能被设 inert");
  assert.equal(todayChildRow.getAttribute("inert"), "", "日期分组里的子侧聊行仍应设 inert");
  sidebarRows = [parentRow, childNativeRow];
  api.refreshTree();
  const firstPocket = parentHost.querySelector('[data-codex-plus-ext="side-chat-pocket"]');
  assert.equal(firstPocket?.children.length, 1);
  firstPocket?.remove();
  api.refreshTree();
  const pocket = parentHost.querySelector('[data-codex-plus-ext="side-chat-pocket"]');
  assert.notEqual(pocket, firstPocket);
  assert.equal(pocket?.children.length, 1, "只移除子列表时，父行未变也要补回入口");
  pocket?.children[0].remove();
  api.refreshTree();
  api.refreshTree();
  assert.equal(pocket?.children.length, 1);
  assert.equal(pocket?.children[0].getAttribute("data-side-chat-child-id"), childId);
  // Codex 切换会话后可能只重新挂载原生行，把它插在原来的侧聊列表后面。
  const originalChild = pocket?.children[0];
  parentRow.remove();
  parentHost.appendChild(parentRow);
  assert.equal(parentHost.children.at(-1), parentRow);
  api.refreshTree();
  api.refreshTree();
  assert.equal(parentRow.nextElementSibling === pocket, true, "原生行重挂后子列表仍须紧跟主对话");
  assert.equal(pocket?.children[0] === originalChild, true, "只移动列表，不重建行或丢失焦点");
  assert.equal(parentHost.children.filter(n => n === pocket).length, 1);
  assert.equal(pocket?.children[0].children[0].textContent, "部分数据，索引进度 49/2321");
  assert.equal(pocket?.children[0].children[1].textContent, "now");

  // 点击子对话行：确认导航成功后再关闭原临时 sidechat 标签。
  pocket?.children[0].trigger("click");
  await new Promise(r => setImmediate(r));
  assert.equal(closedTabs, 1);
  assert.deepEqual(navigated, [`/local/${childId}`]);

  // 折叠与展开。
  await api.toggleFolded(parentId);
  assert.equal(parentHost.getAttribute("data-codex-side-chat-folded"), "true");
  assert.equal(treeCalls.at(-1).action, "set_folded");
  assert.equal(treeCalls.at(-1).folded, true);
  await api.toggleFolded(parentId, false);
  assert.equal(parentHost.getAttribute("data-codex-side-chat-folded"), "false");

  // 父对话不在侧栏时，子对话原生行立即取消隐藏，永不丢失。
  sidebarRows = [childNativeRow];
  api.refreshTree();
  assert.equal(head.children.find(c => c.id === "codex-plus-side-chat-tree-hidden-rows"), undefined);
  assert.equal(prioritySection.getAttribute(priorityAttr), null, "没有要隐藏的行时摘掉区块标记");
  assert.equal(childNativeRow.getAttribute("inert"), null);
  sidebarRows = [parentRow, childNativeRow];
  api.refreshTree();
  assert.ok(head.children.find(c => c.id === "codex-plus-side-chat-tree-hidden-rows"));

  // 独立为主对话。
  assert.equal(await api.detach(childId), true);
  assert.equal(api.state.tree.links.get(childId).detached, true);
  assert.equal(head.children.find(c => c.id === "codex-plus-side-chat-tree-hidden-rows"), undefined);

  // 重新挂回并测试归档（归档瞬间即使原生行还没从 DOM 移除，也保持归档并隐藏）。
  api.state.tree.links.get(childId).detached = false;
  api.refreshTree();
  assert.equal(await api.archive(childId), true);
  assert.equal(archiveCalls.length, 1);
  assert.equal(archiveCalls[0].method, "thread/archive");
  assert.equal(archiveCalls[0].params.threadId, childId);
  assert.equal(api.state.tree.links.get(childId).archived, true);

  // 原生侧栏移除归档行后清除 pending 标记，后续取消归档重新出现时自动恢复挂回父卡片。
  sidebarRows = [parentRow];
  api.refreshTree();
  assert.equal(api.state.tree.links.get(childId).archived, true);
  sidebarRows = [parentRow, childNativeRow];
  api.refreshTree();
  assert.equal(api.state.tree.links.get(childId).archived, false);

  // 删除与撤销恢复。
  assert.equal(await api.remove(childId, "部分数据，索引进度 49/2321"), true);
  assert.equal(deleteCalls.length, 1);
  assert.equal(api.state.tree.links.has(childId), false);
  assert.ok(typeof undoCb === "function");
  (undoCb as () => void)();
  await new Promise(r => setImmediate(r));
  assert.equal(api.state.tree.links.has(childId), true);
  assert.equal(treeCalls.at(-1).action, "restore");
});

test("清单声明 native 权限与删除路由、自带后台，并登记侧聊选择器", () => {
  assert.deepEqual(manifest.permissions, {
    native: true,
    routes: ["/delete"],
  });
  assert.deepEqual(manifest.backend, { script: "backend/main.mjs" });
  assert.equal(manifest.version, "1.1.6");
  const h = harness();
  assert.deepEqual(h.registrations, [
    '[data-codex-plus-ext="side-chat-save"]',
    '[data-codex-plus-ext="side-chat-fold"]',
    '[data-codex-plus-ext="side-chat-pocket"]',
    "#codex-plus-side-chat-tree-hidden-rows",
  ]);
  assert.deepEqual(h.scanErrors, [], "对齐步骤不应抛错");
});

test("侧聊保存挂在公开的 codex/exchange 中间件上，总开关关掉撤下，dispose 后无残留", async () => {
  const styleNodes: any[] = [];
  const saveButtons: any[] = [];
  const foldButtons: any[] = [];
  const pockets: any[] = [];
  const parents: any[] = [];
  const clickListeners: AnyFunction[] = [];
  const treeStyle = { removed: false, remove() { this.removed = true; } };
  const element = (tag: string) => ({
    tagName: tag,
    removed: false,
    textContent: "",
    attrs: new Map<string, string>(),
    setAttribute(name: string, value: string) { this.attrs.set(name, String(value)); },
    getAttribute(name: string) { return this.attrs.get(name) ?? null; },
    remove() { this.removed = true; },
  });
  const documentStub: any = {
    head: { appendChild(node: any) { styleNodes.push(node); } },
    createElement: (tag: string) => element(tag),
    getElementById: () => treeStyle,
    addEventListener(type: string, handler: AnyFunction) {
      if (type === "click") clickListeners.push(handler);
    },
    removeEventListener(type: string, handler: AnyFunction) {
      if (type !== "click") return;
      const index = clickListeners.indexOf(handler);
      if (index >= 0) clickListeners.splice(index, 1);
    },
    querySelectorAll(selector: string) {
      if (selector === '[data-codex-plus-ext="side-chat-save"]') return saveButtons;
      if (selector === '[data-codex-plus-ext="side-chat-fold"]') return foldButtons;
      if (selector === '[data-codex-plus-ext="side-chat-pocket"]') return pockets;
      if (selector === '[data-codex-side-chat-parent="true"]') return parents;
      if (selector === 'style[data-codex-plus-ext="side-chat-save"]') {
        return styleNodes.filter((node) => node.getAttribute?.("data-codex-plus-ext") === "side-chat-save");
      }
      return [];
    },
  };
  const h = harness({ document: documentStub });
  assert.equal(h.interceptors.length, 1, "装上即挂 codex/exchange 中间件");
  assert.equal(styleNodes.length, 1);
  assert.equal(styleNodes[0].getAttribute("data-codex-plus-ext"), "side-chat-save");
  const css = styleNodes[0].textContent;
  const parentRule = css.match(/\[data-codex-side-chat-parent="true"\]\s*\{([^}]+)\}/)?.[1];
  assert.ok(parentRule);
  assert.doesNotMatch(parentRule, /(?:padding|margin)[\w-]*\s*:/, "主对话沿用原生间距，不能为折叠按钮整行缩进");
  assert.match(css, /\.codex-side-chat-pocket\s*\{[^}]*margin-inline-start:/, "仅子列表增加缩进");

  const wrapped = h.interceptors[0].handler({ hostId: "local", method: "turn/start", params: {}, send: async () => "sent" }, (value: any) => value);
  assert.equal(await wrapped.send(), "sent");

  const button = { removed: false, remove() { this.removed = true; } };
  const fold = { removed: false, remove() { this.removed = true; } };
  const pocket = { removed: false, remove() { this.removed = true; } };
  const parent = {
    attrs: new Map<string, string>([["data-codex-side-chat-parent", "true"], ["data-codex-side-chat-folded", "false"], ["data-codex-side-chat-active", "true"]]),
    dataset: { codexSidePocketSig: "sig" },
    removeAttribute(name: string) { this.attrs.delete(name); },
    getAttribute(name: string) { return this.attrs.get(name) ?? null; },
  };
  saveButtons.push(button);
  foldButtons.push(fold);
  pockets.push(pocket);
  parents.push(parent);
  let unsubscribed = 0;
  h.api.state.subscriptions.set("side", () => { unsubscribed += 1; });
  h.api.scheduleAutoSave("side", 60_000);

  setEnabled(h, false);
  assert.equal(h.interceptors.length, 0, "总开关关掉后中间件撤下");
  assert.equal(button.removed, true, "保存按钮撤下");
  assert.equal(fold.removed, true);
  assert.equal(pocket.removed, true);
  assert.equal(parent.attrs.has("data-codex-side-chat-parent"), false);
  assert.equal(parent.attrs.has("data-codex-side-chat-active"), false);
  assert.equal(parent.dataset.codexSidePocketSig, undefined);

  setEnabled(h, true);
  assert.equal(h.interceptors.length, 1, "重新开启后恢复中间件");
  h.dispose();

  assert.equal(h.interceptors.length, 0);
  assert.equal(h.context.__codexPlusSideChatOnDeleted, null);
  assert.equal(h.context.__codexPlusSideChatOnUndone, null);
  assert.equal(Object.hasOwn(h.context.window, "__codexPlusSideChatSaveState"), false);
  assert.equal(Object.hasOwn(h.context.window, "__codexPlusSideChatTest"), false);
  assert.equal(styleNodes[0].removed, true, "样式随包移除");
  assert.equal(treeStyle.removed, true, "动态隐藏行样式也撤掉");
  assert.equal(clickListeners.length, 0, "文档监听撤掉");
  assert.equal(h.api.state.timers.size, 0, "自动保存计时器清空");
  assert.equal(unsubscribed, 1, "轮次订阅释放");
});

const savedChild = "22222222-2222-4222-8222-222222222222";
const otherChild = "33333333-3333-4333-8333-333333333333";
function linkedSide() {
  const h = harness();
  const { api, context } = h;
  const c = conversation();
  const entry = { savedSessionId: savedChild, lastSavedFingerprint: JSON.stringify(c.turns), busy: false };
  const link = { parentId: otherChild, sideId: c.id, archived: false, detached: false };
  api.state.tree.links.set(savedChild, link);
  api.state.entries.set(c.id, entry);
  api.state.scanning = true;
  const manager = { requestClient: {}, getConversation: () => c };
  api.state.manager = new WeakRef(manager);
  let closed = 0;
  context.document.querySelectorAll = (s: string) => s.startsWith("[data-tab-id") ? [{
    getAttribute: () => "sidechat:side", querySelector: () => ({}),
    querySelectorAll: () => [{ getAttribute: () => "Close tab", click: () => { closed++; } }],
  }] : [];
  context.codexServiceTierDispatcherFromModule = () => ({
    dispatchHostMessage: async () => { context.locationThreadId = () => savedChild; },
  });
  return { ...h, c, link, entry, manager, closed: () => closed };
}

test("sidebar confirms a clean idle original before closing it", async () => {
  for (const mode of ["dirty", "running", "busy", "unknown", "clean"]) {
    const h = linkedSide();
    if (mode === "busy") h.entry.busy = true;
    if (mode === "unknown") h.api.state.entries.clear();
    if (mode === "dirty" || mode === "running") {
      h.c.turns.push({ turnId: "new", items: [], status: mode === "dirty" ? "completed" : "inProgress" });
    }
    assert.equal(await h.api.openChild(savedChild), true);
    assert.equal(h.closed(), mode === "clean" ? 1 : 0, mode);
    h.dispose();
  }
});

test("manual open with no confirmed route and pending navigations interrupted by a different chat or disposal keep the tab", async () => {
  for (const mode of ["manual", "switch", "archived", "detached", "rebound", "disabled", "disposed"]) {
    const h = linkedSide();
    let fallback = 0;
    let start!: () => void;
    const dispatch = new Promise<void>(resolve => { start = resolve; });
    h.context.codexServiceTierDispatcherFromModule = () => ({
      dispatchHostMessage: () => { start(); return mode === "manual" ? undefined : new Promise(() => {}); },
    });
    if (mode === "manual") h.context.setTimeout = (fn: any) => setTimeout(fn, 0);
    else h.context.window.postMessage = () => { fallback++; };
    const open = mode === "manual" ? h.api.save("side") : h.api.openChild(savedChild);
    await dispatch;
    if (mode === "disabled") setEnabled(h, false);
    if (mode === "disposed") h.dispose();
    if (mode === "switch") h.context.locationThreadId = () => otherChild;
    if (["archived", "detached", "rebound"].includes(mode)) {
      if (mode === "rebound") h.link.sideId = "other";
      else h.link[mode] = true;
      h.context.locationThreadId = () => savedChild;
    }
    assert.equal(await open, false, mode);
    assert.equal(fallback, 0, mode);
    assert.equal(h.closed(), 0, mode);
    h.dispose();
  }
});

test("a real 520ms dispatch does not send a second navigation; a missing module can fall back", async () => {
  for (const pending of ["module", "dispatch"]) {
    const h = linkedSide();
    let fallback = 0;
    h.context.window.postMessage = () => { fallback++; h.context.locationThreadId = () => savedChild; };
    if (pending === "module") h.context.loadOptionalCodexAppModule = () => new Promise(() => {});
    else h.context.codexServiceTierDispatcherFromModule = () => ({
      async dispatchHostMessage() {
        await new Promise(resolve => setTimeout(resolve, 520));
        h.context.locationThreadId = () => savedChild;
      },
    });
    assert.equal(await h.api.openChild(savedChild), true);
    assert.equal(fallback, pending === "module" ? 1 : 0);
    assert.equal(h.closed(), 1);
    h.dispose();
  }
});

test("resume timeout, external divergence and detachment all permit saving a later turn safely", async () => {
  const c = conversation();
  const writes: any[] = [], links: any[] = [];
  const h = harness({ post: async (route, body) => {
    if (route === "/side-chat/tree") { links.push(body); return { status: "ok" }; }
    writes.push(body);
    if (writes.length === 3) return { status: "conflict" };
    return { status: "ok", session_id: body.save_id, path: "/saved", sha256: "f".repeat(64) };
  } });
  const ids = [savedChild, otherChild, "44444444-4444-4444-8444-444444444444"];
  h.context.crypto.randomUUID = () => ids.shift();
  let resumes = 0;
  const manager = {
    requestClient: {}, getConversation: () => c, getThreadProjectAssignment: async () => null,
    setThreadTitle: async () => {}, sendRequest: async (method: string, args: any) => {
      if (method === "thread/resume" && ++resumes === 1) throw Error("resume timeout");
      if (method === "thread/read") return { thread: {
        id: args.threadId, path: "/saved", ephemeral: false, turns: c.turns.map(t => ({ ...t, id: t.turnId })),
      } };
      return {};
    },
  };
  h.api.state.manager = new WeakRef(manager);
  h.api.state.entries.set("side", { source: { source_id: "parent", content: "fixed" } });
  const save = () => h.api.save("side", { mode: "auto" });
  const append = () => c.turns.push({ turnId: "t" + (1 + c.turns.length), status: "completed", items: [] });
  assert.equal(await save(), false);
  append();
  assert.equal(await save(), true);
  assert.equal(writes[1].expected_sha256, "f".repeat(64));
  assert.equal(writes[1].save_id, savedChild);
  assert.equal(links.at(-1).action, "link");
  append();
  assert.equal(await save(), true);
  assert.equal(writes[2].save_id, savedChild);
  assert.equal(writes[3].save_id, otherChild);
  assert.equal(writes[3].allow_update, undefined);
  assert.equal(await h.api.detach(otherChild), true);
  await save();
  assert.equal(writes.length, 4);
  append();
  assert.equal(await save(), true);
  assert.notEqual(writes[4].save_id, otherChild);
  assert.equal(writes[4].allow_update, undefined);
  h.dispose();
});
