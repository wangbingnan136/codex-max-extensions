import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../extensions/session-delete/session-delete.js", import.meta.url), "utf8");
const mainSource = readFileSync(new URL("../extensions/session-delete/main.js", import.meta.url), "utf8");
const uuid = "11111111-1111-4111-8111-111111111111";
const otherUuid = "22222222-2222-4222-8222-222222222222";

class Element {
  nodeType = 1;
  attributes = new Map<string, string>();
  parentElement: Element | null = null;
  // 有 parentElement 时所在区域：侧栏列表（aside）或导航栏（nav rail）。
  region: "aside" | "rail" = "aside";
  visible = true;
  disabled = false;
  removed = false;
  style: Record<string, string> = {};
  clicks = 0;
  textContent = "";
  __reactFiber$fixture: any = null;
  constructor(attributes: Record<string, string> = {}) { for (const [key, value] of Object.entries(attributes)) this.attributes.set(key, value); }
  getAttribute(key: string) { return this.attributes.get(key) ?? null; }
  setAttribute(key: string, value: string) { this.attributes.set(key, value); }
  removeAttribute(key: string) { this.attributes.delete(key); }
  querySelector() { return null; }
  querySelectorAll(_selector?: string): Element[] { return []; }
  get isConnected() { return !this.removed; }
  closest(selector: string): Element | null {
    if (selector === "[data-app-action-sidebar-thread-id]" && this.getAttribute("data-app-action-sidebar-thread-id") !== null) return this;
    if (selector.includes("data-codex-plus-ext") && this.getAttribute("data-codex-plus-ext")) return this;
    if (!this.parentElement) return null;
    if (selector.includes("aside") && this.region === "aside") return this.parentElement;
    if (selector.includes("nav") && this.region === "rail") return this.parentElement;
    return null;
  }
  contains() { return false; }
  blur() {}
  remove() { this.removed = true; }
  click() { this.clicks += 1; }
}

function row(id = uuid, host: string | null = null, props: any = null) {
  const element = new Element({ "data-app-action-sidebar-thread-id": id, href: `/thread/${id}` });
  if (host !== null) element.setAttribute("data-app-action-sidebar-thread-host-id", host);
  element.__reactFiber$fixture = { pendingProps: props, memoizedProps: null, return: null };
  return element;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}
const flush = () => new Promise<void>((done) => setImmediate(done));

/** 包内代码使用的宿主会话身份解析；测试只覆盖包需要的形状，身份算法本身归宿主。 */
function sessionRefFromRow(element: Element) {
  const href = element.getAttribute("href") || "";
  const idMatch = href.match(/(?:session|conversation|thread)[=/:-]([A-Za-z0-9_.-]+)/i);
  const canonicalHrefId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idMatch?.[1] || "")
    ? idMatch![1]
    : "";
  const rawId = (element.getAttribute("data-app-action-sidebar-thread-id") || "").replace(/^local:/i, "");
  const placeholder = /^(?:local:)?client-new-thread:/i.test(element.getAttribute("data-app-action-sidebar-thread-id") || "");
  const session_id = placeholder ? canonicalHrefId : rawId;
  return {
    session_id,
    title: element.getAttribute("title") || "",
    host_id: element.getAttribute("data-app-action-sidebar-thread-host-id"),
  };
}

function deleteFixture() {
  const rows = [row(uuid, "local"), row(otherUuid, "local")];
  const button = new Element();
  const native = new Element({ "aria-label": "New chat" }); native.parentElement = new Element();
  const outside = new Element({ "aria-label": "New chat" });
  const extension = new Element({ "aria-label": "New chat", "data-codex-plus-ext": "fixture" }); extension.parentElement = new Element();
  const buttons = [native, outside, extension];
  const request = deferred<any>();
  const confirmations: any[] = [], requests: any[] = [], routes: string[] = [], diagnostics: any[] = [];
  const toasts: Array<{ text: string; options: any }> = [], refreshes: any[] = [];
  const hidden = (element = rows[0]) => element.getAttribute("data-codex-local-delete-hidden") === "true";
  let reloads = 0;
  let confirmHandler: (title: string, hostId: string, uncreated: boolean) => Promise<boolean>
    = () => Promise.resolve(true);
  const settings: Record<string, unknown> = {};
  const location: any = { href: "", pathname: "", search: "", hash: "", reload: () => { reloads += 1; } };
  const setLocation = (href: string) => { const url = new URL(href); Object.assign(location, { href: url.href, pathname: url.pathname, search: url.search, hash: url.hash }); };
  const activate = (id: string) => {
    setLocation(`app://-/thread/${id}`);
    rows.forEach((element) => element.setAttribute("data-app-action-sidebar-thread-active", String(element.getAttribute("data-app-action-sidebar-thread-id") === id)));
  };
  activate(uuid);
  const listeners = new Map<string, Function>();
  const context = vm.createContext({ Element, HTMLElement: Element, URL, window: { location },
    document: {
      activeElement: null, querySelectorAll: () => buttons,
      addEventListener: (name: string, callback: Function) => listeners.set(name, callback),
      removeEventListener: (name: string, callback: Function) => { if (listeners.get(name) === callback) listeners.delete(name); },
    },
  });
  const stubs = {
    buttonClass: "codex-delete-button",
    sessionRows: () => rows.filter((element) => element.isConnected),
    sessionRefFromRow,
    sessionHostEvidenceFromRow: () => ({ reason: "unresolved", hostCount: 0, matchingMetadata: 0 }),
    isCurrentSessionRow: (element: Element) => element.getAttribute("data-app-action-sidebar-thread-active") === "true",
    isClientNewThreadId: (value: string) => /^(?:local:)?client-new-thread:/i.test(String(value || "").trim()),
    isExtensionUiNode: (element: Element) => !!element.getAttribute("data-codex-plus-ext"),
    visibleElement: (element: Element) => element.visible && element.isConnected,
    releaseDeleteFocus: (_row: Element, target: Element) => target.blur(),
    confirmDelete: (title: string, hostId: string, uncreated: boolean) => {
      confirmations.push({ title, hostId, uncreated });
      return confirmHandler(title, hostId, uncreated);
    },
    sessionDeleteSkipsConfirm: (hostId: string) => hostId === "local" && settings.sessionDeleteSkipConfirm === true,
    refreshRecentConversations: () => { refreshes.push(true); return Promise.resolve({}); },
    diagnostic: (event: string, details: any) => { diagnostics.push({ event, details }); },
    postJson: (route: string, ref: any) => { routes.push(route); requests.push(ref); return request.promise; },
    runScanStep: (fn: () => void) => fn(),
    toasts,
  };
  context.__stubs = stubs;
  context.__sideChat = { deleted: [] as string[], undone: [] as string[] };
  vm.runInContext(`${source}
    buttonClass = __stubs.buttonClass;
    sessionRows = __stubs.sessionRows;
    sessionRefFromRow = __stubs.sessionRefFromRow;
    sessionHostEvidenceFromRow = __stubs.sessionHostEvidenceFromRow;
    isCurrentSessionRow = __stubs.isCurrentSessionRow;
    isClientNewThreadId = __stubs.isClientNewThreadId;
    isExtensionUiNode = __stubs.isExtensionUiNode;
    visibleElement = __stubs.visibleElement;
    releaseDeleteFocus = __stubs.releaseDeleteFocus;
    confirmDelete = __stubs.confirmDelete;
    sessionDeleteSkipsConfirm = __stubs.sessionDeleteSkipsConfirm;
    refreshRecentConversationsForHost = __stubs.refreshRecentConversations;
    sendCodexPlusDiagnostic = __stubs.diagnostic;
    postJson = __stubs.postJson;
    showToast = (message, options) => { __stubs.toasts.push({ text: message, options }); };
    __codexPlusSideChatOnDeleted = (id) => __sideChat.deleted.push(id);
    __codexPlusSideChatOnUndone = (id) => __sideChat.undone.push(id);
    globalThis.__api = { openDeleteConfirmForRow, installDeleteButtonEventDelegation, uncreatedSessionActionFromRow, deleteUncreatedSession };`, context);
  const api = context.__api as any;
  const begin = async (element = rows[0]) => { api.openDeleteConfirmForRow(element, button, sessionRefFromRow(element), { preventDefault() {}, stopPropagation() {}, stopImmediatePropagation() {} }); await flush(); };
  const finish = async (result: any = { status: "local_deleted", session_id: requests[0]?.session_id, message: "deleted" }) => { request.resolve(result); await flush(); };
  return { context, api, stubs, settings, rows, native, buttons, button, listeners, requests, routes, confirmations, diagnostics, toasts, refreshes, hidden, begin, finish, activate, setLocation, setConfirm: (fn: typeof confirmHandler) => { confirmHandler = fn; }, reloads: () => reloads, sideChat: () => context.__sideChat };
}

function uncreatedFixture(prefix = "local:") {
  const f = deleteFixture();
  const clientId = `client-new-thread:${uuid}`;
  const rawId = `${prefix}${clientId}`;
  const pending = { clientThreadId: clientId, hostId: "local", status: "failed" };
  const calls: string[] = [];
  const binding: any = {
    dataAttributes: { "data-app-action-sidebar-thread-id": rawId },
    onArchive: () => { calls.push(clientId); },
  };
  const owner = { pending };
  const element = row(rawId, "local");
  element.__reactFiber$fixture.return = {
    memoizedProps: binding,
    return: { memoizedProps: owner, return: null },
  };
  f.rows[0] = element;
  return { ...f, element, binding, owner, pending, calls, clientId, rawId };
}

// Codex 26.1215 保留临时行号，正式会话的 conversationId 在第 22 层。
function createdWithTemporaryRow(hostId = "local") {
  const f = deleteFixture();
  const rawId = `local:client-new-thread:${otherUuid}`;
  const element = row(rawId, hostId);
  element.removeAttribute("href");
  element.setAttribute("data-sidebar-archive-thread-id", uuid);
  element.setAttribute("data-app-action-sidebar-thread-active", "true");
  const dataAttributes = Object.fromEntries(element.attributes);
  const binding = { dataAttributes, conversationId: uuid, hostId };
  let fiber = element.__reactFiber$fixture;
  for (let depth = 1; depth < 22; depth++) {
    fiber = fiber.return = { memoizedProps: depth === 20 ? { dataAttributes, hostId } : {} };
  }
  fiber.return = { memoizedProps: binding, return: null };
  f.rows[0] = element;
  return { ...f, element, binding, rawId };
}

test("created conversation with a deep temporary row deletes only its confirmed canonical ID", async () => {
  for (const host of ["local", "ssh:fixture"]) {
    const f = createdWithTemporaryRow(host);
    await f.begin();
    assert.deepEqual(f.toasts, [], "正式会话不应提示未找到待创建会话的原生关闭入口");
    assert.equal(f.confirmations.length, 1);
    assert.equal(f.confirmations[0].hostId, host);
    assert.ok(!f.confirmations[0].uncreated);
    assert.deepEqual(f.routes, ["/delete"]);
    assert.equal(f.requests[0].session_id, uuid);
    assert.equal(f.requests[0].host_id, host);
    await f.finish({ status: host === "local" ? "local_deleted" : "server_deleted", session_id: uuid, message: "deleted" });
    assert.equal(f.element.removed, host === "local");
    assert.equal(f.native.clicks, host === "local" ? 1 : 0);
    if (host === "local") {
      assert.equal(f.hidden(), true);
      f.toasts.at(-1)!.options.onUndone();
      assert.deepEqual(f.sideChat().undone, [uuid]);
    }
  }
});

test("temporary rows reject unmatched IDs, hosts, pending state and unbound ancestor metadata", async () => {
  const changes: Array<(f: ReturnType<typeof createdWithTemporaryRow>) => void> = [
    (f) => { f.binding.conversationId = otherUuid; },
    (f) => { f.binding.hostId = "ssh:other"; },
    (f) => { f.binding.dataAttributes["data-app-action-sidebar-thread-id"] = "local:client-new-thread:other"; },
    (f) => { f.binding.dataAttributes["data-app-action-sidebar-thread-host-id"] = "ssh:other"; },
    (f) => { f.binding.dataAttributes["data-sidebar-archive-thread-id"] = otherUuid; },
    (f) => { f.element.setAttribute("href", `/thread/${otherUuid}`); },
    (f) => { f.element.removeAttribute("data-app-action-sidebar-thread-host-id"); },
    (f) => { f.element.removeAttribute("data-sidebar-archive-thread-id"); },
    (f) => { f.element.__reactFiber$fixture.return = null; },
    (f) => { f.element.__reactFiber$fixture.memoizedProps = { pending: {} }; },
    (f) => { f.element.__reactFiber$fixture.memoizedProps = { orderedItemIds: [] }; },
    (f) => { f.element.__reactFiber$fixture.memoizedProps = { threadKey: "another-row" }; },
    (f) => { f.element.__reactFiber$fixture.memoizedProps = { threadKey: f.rawId, conversationId: otherUuid }; },
    (f) => { f.element.__reactFiber$fixture.memoizedProps = { task: { clientThreadId: f.rawId } }; },
    (f) => { f.element.setAttribute("href", `/thread/${uuid}`); f.binding.hostId = "ssh:other"; },
    (f) => { f.element.setAttribute("href", `/thread/${uuid}`); f.element.__reactFiber$fixture.memoizedProps = { pending: {} }; },
    (f) => { f.element.removeAttribute("data-sidebar-archive-thread-id"); f.element.setAttribute("href", `/thread/${otherUuid}`); },
    (f) => {
      f.element.setAttribute("data-sidebar-archive-thread-id", otherUuid);
      f.binding.dataAttributes["data-sidebar-archive-thread-id"] = f.binding.conversationId = otherUuid;
    },
  ];
  for (const change of changes) {
    const f = createdWithTemporaryRow();
    change(f);
    await f.begin();
    assert.equal(f.confirmations.length, 0);
    assert.equal(f.requests.length, 0);
    assert.equal(f.element.removed, false);
  }
});

test("temporary row cancellation and rebinding cannot delete the wrong conversation", async () => {
  for (const phase of ["cancel", "confirm", "response"]) {
    const f = createdWithTemporaryRow();
    const confirmation = deferred<boolean>();
    f.setConfirm(() => confirmation.promise);
    await f.begin();
    assert.equal(f.confirmations.length, 1);
    if (phase === "confirm") f.binding.hostId = "ssh:other";
    confirmation.resolve(phase !== "cancel");
    await flush();
    assert.equal(f.requests.length, phase === "response" ? 1 : 0);
    if (phase === "response") {
      f.element.setAttribute("data-sidebar-archive-thread-id", otherUuid);
      await f.finish();
    }
    assert.equal(f.element.removed, false);
    assert.equal(f.native.clicks, 0);
  }
});

test("uncreated deletion invokes the native pending action without deleting its UUID suffix", async () => {
  for (const prefix of ["", "local:"]) {
    const f = uncreatedFixture(prefix);
    // 草稿没有撤销备份，即使普通本机会话启用快速删除也仍要确认。
    f.settings.sessionDeleteSkipConfirm = true;
    await f.begin();
    assert.deepEqual(f.calls, [f.clientId]);
    assert.equal(f.confirmations.length, 1);
    assert.equal(f.requests.length, 0, "临时 id 及其 UUID 后缀都不能发给 /delete");
    assert.equal(f.refreshes.length, 0);
    assert.equal(f.hidden(), false, "草稿不能写入按正式 UUID 匹配的隐藏表");
    assert.equal(f.element.removed, false, "清理交给原生状态操作，不直接移除 DOM");
    assert.match(f.toasts.map((entry) => entry.text).join(" "), /已关闭未创建成功/);
  }
});

test("deep pending rows still use native dismissal and stop if creation completes during confirmation", async () => {
  for (const created of [false, true]) {
    const f = uncreatedFixture();
    const fiber = f.element.__reactFiber$fixture;
    for (let i = 0; i < 20; i++) fiber.return = { memoizedProps: {}, return: fiber.return };
    const confirmation = deferred<boolean>();
    f.setConfirm(() => confirmation.promise);
    await f.begin();
    assert.equal(f.confirmations[0]?.uncreated, true);
    if (created) f.element.setAttribute("data-sidebar-archive-thread-id", otherUuid);
    confirmation.resolve(true);
    await flush();
    assert.deepEqual(f.calls, created ? [] : [f.clientId]);
    assert.equal(f.requests.length, 0);
  }
});

test("uncreated deletion cancellation leaves the native pending state untouched", async () => {
  const f = uncreatedFixture();
  f.setConfirm(() => Promise.resolve(false));
  await f.begin();
  assert.equal(f.calls.length, 0);
  assert.equal(f.requests.length, 0);
  assert.equal(f.element.removed, false);
  assert.equal(f.toasts.length, 0);
});

test("uncreated deletion rechecks identity after confirmation", async () => {
  const changes: Array<(f: ReturnType<typeof uncreatedFixture>) => void> = [
    (f) => { f.element.setAttribute("href", `/thread/${uuid}`); },
    (f) => { f.element.setAttribute("data-app-action-sidebar-thread-id", uuid); },
    (f) => { f.owner.pending = { ...f.pending }; },
    (f) => { f.element.setAttribute("data-app-action-sidebar-thread-host-id", "ssh:fixture"); },
    (f) => { f.element.removed = true; },
  ];
  for (const change of changes) {
    const f = uncreatedFixture();
    const confirmation = deferred<boolean>();
    f.setConfirm(() => confirmation.promise);
    await f.begin();
    assert.equal(f.calls.length, 0);
    change(f);
    confirmation.resolve(true);
    await flush();
    assert.equal(f.calls.length, 0);
    assert.equal(f.requests.length, 0, "不能把确认期间生成的正式会话当作原草稿删除");
    assert.match(f.toasts.map((entry) => entry.text).join(" "), /会话已变化/);
  }
});

test("uncreated deletion refuses callbacks without a matching pending row identity", async () => {
  const changes: Array<(f: ReturnType<typeof uncreatedFixture>) => void> = [
    (f) => { f.owner.pending = { ...f.pending, clientThreadId: `client-new-thread:${otherUuid}` }; },
    (f) => { f.owner.pending = { ...f.pending, hostId: "ssh:fixture" }; },
    (f) => { f.owner.pending = { ...f.pending, hostId: "" }; },
    (f) => { f.binding.dataAttributes["data-app-action-sidebar-thread-id"] = `local:client-new-thread:${otherUuid}`; },
    (f) => { f.binding.onArchive = undefined; },
    (f) => { f.element.__reactFiber$fixture.return = null; },
  ];
  for (const change of changes) {
    const f = uncreatedFixture();
    change(f);
    await f.begin();
    assert.equal(f.calls.length, 0);
    assert.equal(f.requests.length, 0);
    assert.equal(f.confirmations.length, 0);
    assert.match(f.toasts.map((entry) => entry.text).join(" "), /未找到.*原生关闭入口/);
  }
});

test("uncreated deletion reports native callback failures explicitly", async () => {
  const f = uncreatedFixture();
  f.binding.onArchive = () => { throw new Error("pending dismiss failed"); };
  await f.begin();
  const toasts = f.toasts.map((entry) => entry.text).join(" ");
  assert.match(toasts, /关闭待创建会话失败：pending dismiss failed/);
  assert.doesNotMatch(toasts, /已关闭/);
  assert.equal(f.requests.length, 0);
  assert.equal(f.element.removed, false);
});

test("delete button document delegation reaches the uncreated native action", async () => {
  const f = uncreatedFixture();
  const stopped: string[] = [];
  const event = {
    target: { closest: (selector: string) => selector === ".codex-delete-button" ? f.button : null },
    preventDefault() { stopped.push("default"); },
    stopPropagation() { stopped.push("propagation"); },
    stopImmediatePropagation() { stopped.push("immediate"); },
  };
  f.button.closest = ((selector: string) => selector === "[data-app-action-sidebar-thread-id]" ? f.element : null) as Element["closest"];
  f.api.installDeleteButtonEventDelegation();
  f.listeners.get("click")!(event);
  await flush();
  assert.deepEqual(f.calls, [f.clientId]);
  assert.deepEqual(stopped, ["default", "propagation", "immediate"]);
  assert.equal(f.requests.length, 0);
});

test("local current deletion uses native navigation and refresh without a page reload", async () => {
  const f = deleteFixture(); await f.begin(); await f.finish();
  assert.equal(f.native.clicks, 1);
  assert.equal(f.rows[0].removed, true);
  assert.equal(f.refreshes.length, 1);
  assert.equal(f.reloads(), 0);
  assert.deepEqual(f.routes, ["/delete"]);
});

test("local deletion hides raw and canonical row IDs until undo", async () => {
  const f = deleteFixture();
  f.rows[0].setAttribute("data-app-action-sidebar-thread-id", `local:${uuid}`);
  const duplicate = row(uuid, "local");
  f.rows.push(duplicate);
  await f.begin(); await f.finish();
  assert.equal(f.hidden(), true);
  assert.equal(f.hidden(duplicate), true);
  assert.deepEqual(f.sideChat().deleted, [uuid]);
  const toast = f.toasts.at(-1)!;
  assert.equal(toast.options?.undoToken, undefined);
  toast.options.onUndone();
  assert.equal(f.hidden(duplicate), false);
  assert.deepEqual(f.sideChat().undone, [uuid]);
});

test("local deletion shows undo before refresh and survives refresh rejection", async () => {
  for (const refresh of ["rejected", "pending"]) {
    const f = deleteFixture();
    vm.runInContext(`refreshRecentConversationsForHost = ${refresh === "rejected"
      ? 'async()=>{throw new Error("refresh rejected")}'
      : '()=>new Promise(()=>{})'}`, f.context);
    const pending = f.api.openDeleteConfirmForRow(f.rows[0], f.button, sessionRefFromRow(f.rows[0]), undefined);
    await flush();
    await f.finish({ status: "local_deleted", session_id: uuid, message: "deleted", undo_token: "undo-token" });
    assert.equal(f.toasts.length, 1, `${refresh}: 撤销提示不能依赖列表刷新`);
    assert.equal(f.toasts[0].options.undoToken, "undo-token");
    f.toasts[0].options.onUndone();
    assert.deepEqual(f.sideChat().undone, [uuid]);
    assert.equal(f.rows[0].removed, true);
    if (refresh === "rejected") { await pending; await flush(); }
    else assert.equal(f.diagnostics.some((entry: any) => entry.event === "delete_session_list_refresh_unavailable"), false);
    assert.equal(f.diagnostics.filter((entry: any) => entry.event === "delete_session_list_refresh_failed").length, refresh === "rejected" ? 1 : 0);
    assert.equal(f.diagnostics.some((entry: any) => entry.event === "delete_session_list_refresh_unavailable"), false);
  }
});

test("host may omit the optional click event", async () => {
  const f = deleteFixture();
  const pending = f.api.openDeleteConfirmForRow(f.rows[0], f.button, sessionRefFromRow(f.rows[0]), undefined);
  await flush();
  assert.equal(f.requests.length, 1);
  await f.finish();
  await pending;
  assert.equal(f.rows[0].removed, true);
});

test("async deletion cannot navigate away from a conversation selected in the meantime", async () => {
  const f = deleteFixture(); await f.begin(); f.activate(otherUuid); await f.finish();
  assert.equal(f.native.clicks, 0);
  assert.equal(f.rows[0].removed, true);
  assert.equal(f.rows[1].removed, false);
});

test("async deletion cannot remove a DOM row reused for another thread or host", async () => {
  for (const changeHost of [false, true]) {
    const f = deleteFixture(); await f.begin();
    f.rows[0].setAttribute(changeHost ? "data-app-action-sidebar-thread-host-id" : "data-app-action-sidebar-thread-id", changeHost ? "ssh:fixture" : otherUuid);
    await f.finish();
    assert.equal(f.rows[0].removed, false);
    assert.equal(f.native.clicks, 0);
  }
});

test("native navigation cannot remove a row synchronously repurposed by React", async () => {
  const f = deleteFixture();
  f.native.click = () => { f.native.clicks += 1; f.rows[0].setAttribute("data-app-action-sidebar-thread-id", otherUuid); };
  await f.begin(); await f.finish();
  assert.equal(f.native.clicks, 1); assert.equal(f.rows[0].removed, false);
});

test("a row changing host while confirmation is pending is rejected before deletion", async () => {
  const f = deleteFixture(), confirmation = deferred<boolean>();
  f.setConfirm(() => confirmation.promise);
  await f.begin(); f.rows[0].setAttribute("data-app-action-sidebar-thread-host-id", "ssh:fixture");
  confirmation.resolve(true); await flush();
  assert.equal(f.requests.length, 0); assert.equal(f.rows[0].removed, false);
  assert.match(f.toasts[0].text, /会话已变化/);
});

test("remote deletion continues to rely on native host notifications", async () => {
  const f = deleteFixture(); f.rows[0].setAttribute("data-app-action-sidebar-thread-host-id", "ssh:fixture");
  await f.begin(); await f.finish({ status: "server_deleted", session_id: uuid, message: "deleted" });
  assert.equal(f.requests[0].host_id, "ssh:fixture");
  assert.equal(f.native.clicks, 0); assert.equal(f.rows[0].removed, false);
  assert.equal(f.refreshes.length, 0); assert.equal(f.hidden(), false);
});

test("a mismatched deletion result does not mutate the requested conversation view", async () => {
  const f = deleteFixture(); await f.begin(); await f.finish({ status: "local_deleted", session_id: otherUuid, message: "deleted" });
  assert.equal(f.rows[0].removed, false); assert.equal(f.native.clicks, 0);
  assert.equal(f.hidden(), false, "先隐藏的行要放回来");
  assert.match(f.toasts[0].text, /结果与请求会话不一致/);
});

test("local row hides before the backend answers and comes back when deletion fails", async () => {
  const f = deleteFixture(); await f.begin();
  assert.equal(f.hidden(), true);
  assert.equal(f.toasts.length, 0);
  await f.finish({ status: "failed", session_id: uuid, message: "forked history still references it" });
  assert.equal(f.hidden(), false);
  assert.equal(f.rows[0].removed, false); assert.equal(f.native.clicks, 0);
  assert.match(f.toasts[0].text, /still references/);
});

test("remote row only dims while the server is deleting, never enters the uuid hide list", async () => {
  const f = deleteFixture(); f.rows[0].setAttribute("data-app-action-sidebar-thread-host-id", "ssh:fixture");
  await f.begin();
  assert.equal(f.rows[0].style.opacity, "0.4");
  await f.finish({ status: "failed", session_id: uuid, message: "远端删除结果未确认" });
  assert.equal(f.rows[0].style.opacity, "");
  assert.equal(f.hidden(), false);
  assert.match(f.toasts[0].text, /未确认/);
});

test("failed local cleanup keeps the matching backup available without removing the row", async () => {
  const f = deleteFixture(); await f.begin();
  await f.finish({ status: "failed", session_id: uuid, message: "删除未完成", undo_token: "backup" });
  assert.equal(f.toasts[0].options?.undoToken, "backup");
  assert.match(f.toasts[0].text, /未完成/);
  assert.equal(f.rows[0].removed, false);
  assert.deepEqual(f.sideChat().deleted, []);
});

test("empty, rejected or unverified responses restore the row without accepting an undo token", async () => {
  for (const result of [null, new Error("offline"), { status: "local_deleted" },
    { status: "local_deleted", session_id: uuid, host_id: "ssh:other" },
    { status: "failed", session_id: otherUuid, undo_token: "other" }]) {
    const f = deleteFixture();
    if (result instanceof Error) vm.runInContext('postJson = async () => { throw new Error("offline"); }', f.context);
    await f.begin(); await f.finish(result);
    assert.equal(f.rows[0].removed, false);
    assert.equal(f.native.clicks, 0);
    assert.equal(f.toasts.length, 1);
    assert.equal(f.toasts[0].options?.undoToken, undefined);
    assert.deepEqual(f.sideChat().deleted, []);
    assert.equal(f.hidden(), false);
  }
});

test("pending deletes are deduplicated by host and conversation, not the DOM node", async () => {
  const f = deleteFixture();
  await f.begin();
  await f.begin(row(uuid, "local"));
  assert.equal(f.requests.length, 1);
  await f.begin(row(uuid, "ssh:fixture"));
  assert.deepEqual(f.requests.map(r => r.host_id), ["local", "ssh:fixture"]);
  await f.finish({ status: "failed", message: "retry" });
  await f.begin();
  assert.equal(f.requests.length, 3, "失败后可重试");
});

test("remote deletion preserves preexisting or replaced opacity and never offers local undo", async () => {
  for (const reused of [false, true]) {
    const f = deleteFixture(), remote = f.rows[0];
    remote.setAttribute("data-app-action-sidebar-thread-host-id", "ssh:fixture");
    remote.style.opacity = "0.7";
    await f.begin();
    if (reused) {
      remote.setAttribute("data-app-action-sidebar-thread-id", otherUuid);
      remote.style.opacity = "0.9";
    }
    await f.finish({ status: "server_deleted", session_id: uuid, undo_token: "invalid" });
    assert.equal(remote.style.opacity, reused ? "0.9" : "0.7");
    assert.equal(f.toasts[0].options?.undoToken, undefined);
    assert.equal(f.hidden(), false);
  }
});

test("non-current deletion refreshes the list without changing the selected thread", async () => {
  const f = deleteFixture(); await f.begin(f.rows[1]); await f.finish();
  assert.equal(f.native.clicks, 0);
  assert.equal(f.rows[1].removed, true);
  assert.equal(f.rows[0].removed, false);
  assert.equal(f.refreshes.length, 1);
});

test("unknown hosts retain the safe refusal and emit metadata-only evidence", async () => {
  const f = deleteFixture(); f.rows[0].attributes.delete("data-app-action-sidebar-thread-host-id"); await f.begin();
  assert.equal(f.requests.length, 0); assert.equal(f.confirmations.length, 0);
  assert.match(f.toasts[0].text, /无法确定会话主机归属/);
  assert.equal(f.diagnostics.length, 1);
  assert.ok(!JSON.stringify(f.diagnostics).includes(uuid));
});

test("native new-chat affordances never trigger a reload", async () => {
  for (const ambiguous of [false, true]) {
    const f = deleteFixture();
    const duplicate = new Element({ "aria-label": "New chat" }); duplicate.parentElement = new Element();
    if (ambiguous) f.buttons.push(duplicate);
    else f.native.visible = false;
    await f.begin(); await f.finish();
    // 不可见但唯一时照常跳转；多个候选时按固定优先级挑第一个（#2671）。两种情况都不能整页刷新。
    assert.equal(f.native.clicks, 1);
    assert.equal(duplicate.clicks, 0);
    assert.equal(f.reloads(), 0);
  }
});

test("deletion still navigates when the new chat button is not visible (#2671)", async () => {
  const f = deleteFixture();
  f.native.visible = false;
  await f.begin(); await f.finish();
  assert.equal(f.native.clicks, 1, "侧栏折叠时也要能跳到新会话");
  assert.doesNotMatch(f.toasts.map((entry) => entry.text).join(" "), /请点击新聊天/, "跳转成功就不再提示手动点击");
  assert.ok(f.diagnostics.some((entry: any) => entry.event === "delete_session_new_chat_fallback"));
});

test("multiple invisible new chat candidates still navigate deterministically (#2671)", async () => {
  const f = deleteFixture();
  f.native.visible = false;
  const twin = new Element({ "aria-label": "新聊天" });
  twin.parentElement = new Element();
  twin.visible = false;
  f.buttons.push(twin);
  await f.begin(); await f.finish();
  assert.equal(f.native.clicks, 1, "同等候选按 DOM 顺序取第一个");
  assert.equal(twin.clicks, 0);
  assert.doesNotMatch(f.toasts.map((entry) => entry.text).join(" "), /请点击新聊天/);
  const entry = f.diagnostics.find((item: any) => item.event === "delete_session_new_chat_multiple");
  assert.ok(entry, "多候选要写诊断");
  assert.equal(entry.details.candidateCount, 2);
  assert.equal(entry.details.visibleCount, 0);
  assert.ok(!JSON.stringify(f.diagnostics).includes(uuid), "诊断不带会话 id");
});

test("new chat prefers a visible sidebar button over the navigation rail (#2671)", async () => {
  for (const sidebarVisible of [true, false]) {
    const f = deleteFixture();
    const rail = new Element({ "aria-label": "New chat" });
    rail.parentElement = new Element(); rail.region = "rail";
    // 导航栏按钮排在 DOM 前面，验证挑选不是简单取第一个。
    f.buttons.unshift(rail);
    f.native.visible = sidebarVisible;
    await f.begin(); await f.finish();
    // 侧栏按钮可见时选侧栏；侧栏按钮不可见时选可见的导航栏按钮。
    assert.equal(f.native.clicks, sidebarVisible ? 1 : 0);
    assert.equal(rail.clicks, sidebarVisible ? 0 : 1);
    const entry = f.diagnostics.find((item: any) => item.event === "delete_session_new_chat_multiple");
    assert.equal(entry?.details.chosenInNavigationRail, !sidebarVisible);
  }
});

test("missing new chat buttons keep the manual hint and log a diagnostic (#2671)", async () => {
  const f = deleteFixture();
  f.buttons.splice(0, f.buttons.length);
  await f.begin(); await f.finish();
  assert.match(f.toasts.map((entry) => entry.text).join(" "), /请点击新聊天/);
  assert.ok(f.diagnostics.some((entry: any) => entry.event === "delete_session_new_chat_missing"));
});

test("quick delete skips confirmation only for local sessions (#48)", async () => {
  // 默认关闭：本机会话照常弹确认。
  const off = deleteFixture(); await off.begin();
  assert.equal(off.confirmations.length, 1);
  // 打开后本机会话直接删除，仍带撤销提示。
  const local = deleteFixture(); local.settings.sessionDeleteSkipConfirm = true;
  await local.begin();
  assert.equal(local.confirmations.length, 0, "本机会话不再弹确认");
  assert.equal(local.requests.length, 1);
  assert.equal(local.requests[0].host_id, "local");
  await local.finish();
  assert.equal(local.rows[0].removed, true);
  // 远端 / SSH 会话无法撤销，开关打开也必须确认。
  const remote = deleteFixture(); remote.settings.sessionDeleteSkipConfirm = true;
  remote.rows[0].setAttribute("data-app-action-sidebar-thread-host-id", "ssh:fixture");
  await remote.begin();
  assert.equal(remote.confirmations.length, 1, "远端会话仍需确认");
});

/** 按清单顺序执行两个 renderer 文件，模拟宿主把包拼进同一函数作用域。 */
function lifecycleFixture(enhancements = true) {
  const documentListeners = new Map<string, Function>();
  const ctxHandlers = new Map<string, Function[]>();
  const registered: Array<{ definition: any; options: any }> = [];
  const disposers: Array<() => void> = [];
  let effectCleanup: (() => void) | null = null;
  let disposed = false;
  const rows = [row(uuid, "local"), row(uuid, "ssh:fixture")];
  const deletion = deferred<any>();
  const toasts: any[] = [];
  const native = {
    buttonClass: "codex-delete-button",
    sessionRows: () => rows,
    sessionRefFromRow,
    sessionHostEvidenceFromRow: () => ({ reason: "unresolved", hostCount: 0, matchingMetadata: 0 }),
    isCurrentSessionRow: () => false,
    isClientNewThreadId: () => false,
    isExtensionUiNode: () => false,
    visibleElement: () => true,
    releaseDeleteFocus: () => {},
    confirmDelete: () => Promise.resolve(true),
    sessionDeleteSkipsConfirm: () => false,
    onMutations: (handler: Function) => ctxHandlers.set("mutations", [handler]),
    refreshRecentConversations: () => Promise.resolve(true),
    diagnostic: () => {},
    postJson: () => deletion.promise,
    runScanStep: (fn: () => void) => fn(),
  };
  const ctx: any = {
    native,
    enhancementsEnabled: enhancements,
    on(name: string, handler: Function) {
      const list = ctxHandlers.get(name) ?? [];
      list.push(handler);
      ctxHandlers.set(name, list);
      return () => { const index = list.indexOf(handler); if (index >= 0) list.splice(index, 1); };
    },
    effect(fn: () => void | (() => void)) {
      effectCleanup = fn() || null;
      return () => { effectCleanup?.(); effectCleanup = null; };
    },
    registerRowAction(definition: any, options: any) {
      const entry = { definition, options };
      registered.push(entry);
      const dispose = () => { const index = registered.indexOf(entry); if (index >= 0) registered.splice(index, 1); };
      disposers.push(dispose);
      return dispose;
    },
    toast(text: string, options: any) { toasts.push({ text, options }); return { ok: true }; },
  };
  const context = vm.createContext({
    Element, HTMLElement: Element, URL,
    window: { location: { href: "app://-/", reload() {} }, __codexSessionDeleteDocumentDeleteHandler: null },
    document: {
      activeElement: null,
      head: { appendChild() {} },
      createElement: () => new Element(),
      addEventListener: (name: string, callback: Function) => documentListeners.set(name, callback),
      removeEventListener: (name: string, callback: Function) => { if (documentListeners.get(name) === callback) documentListeners.delete(name); },
      querySelectorAll: () => [],
    },
    codexPlus: { extension(apply: Function) { apply(ctx); return ctx; } },
  });
  vm.runInContext(`${source}\n${mainSource}`, context);
  const emit = (name: string, payload?: unknown) => {
    for (const handler of [...(ctxHandlers.get(name) ?? [])]) handler(payload);
  };
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    for (const entry of [...disposers].reverse()) entry();
    effectCleanup?.(); effectCleanup = null;
    ctxHandlers.clear();
  };
  return { ctx, context, documentListeners, registered, emit, dispose, rows, deletion, toasts };
}

test("同号 SSH 行不随本机隐藏，侧栏重建后仍可撤销，停用时清理等待中的标记", async () => {
  for (const stop of [false, true]) {
    const f = lifecycleFixture(), action = f.registered[0].definition;
    const [local, remote] = f.rows;
    const pending = action.onActivate({ row: local, button: new Element() });
    await flush();
    const hidden = (node: Element) => node.getAttribute("data-codex-local-delete-hidden");
    assert.equal(hidden(local), "true");
    assert.equal(hidden(remote), null);
    const rebuilt = row(`local:${uuid}`, "local");
    f.rows.push(rebuilt);
    const subtree = { nodeType: 1, matches: () => false, querySelectorAll: () => [rebuilt, remote] };
    f.emit("mutations", [{ type: "childList", target: new Element(), addedNodes: [subtree] }]);
    assert.equal(hidden(rebuilt), "true", "重建行应在首帧绘制前隐藏");
    assert.equal(hidden(remote), null);
    rebuilt.setAttribute("data-app-action-sidebar-thread-id", otherUuid);
    f.emit("mutations", [{ type: "attributes", target: rebuilt, attributeName: "data-app-action-sidebar-thread-id" }]);
    assert.equal(hidden(rebuilt), null, "复用行必须恢复显示");
    rebuilt.setAttribute("data-app-action-sidebar-thread-id", `local:${uuid}`);
    action.onMount({ button: { dataset: {} }, row: rebuilt, session_id: uuid });
    assert.equal(hidden(rebuilt), "true");
    if (stop) f.dispose();
    f.deletion.resolve({ status: "local_deleted", session_id: uuid, undo_token: "token" });
    await pending;
    if (stop) {
      assert.equal(f.toasts.length, 0);
      assert.equal(local.removed, false);
    } else {
      assert.equal(hidden(rebuilt), "true");
      f.toasts[0].options.onUndone();
    }
    assert.equal(hidden(rebuilt), null);
    assert.equal(hidden(remote), null);
    f.dispose();
  }
});

test("总开关关掉撤下行操作，重新打开恢复", () => {
  const f = lifecycleFixture(true);
  assert.equal(f.registered.length, 1);
  assert.equal(f.registered[0].definition.id, "session-delete");
  assert.equal(f.registered[0].options.id, "session-delete");
  assert.equal(f.registered[0].definition.placement, "inline");
  assert.equal(f.registered[0].definition.uncreated, true, "宿主按声明在待创建会话行上画删除按钮");
  assert.match(f.registered[0].definition.icon, /^<svg /);
  const button: any = { dataset: {} };
  f.registered[0].definition.onMount({ button });
  assert.equal(button.dataset.codexDeleteVersion, "7");

  f.emit("settings/changed", { key: "enhancementsEnabled", value: true });
  assert.equal(f.registered.length, 1, "重复的设置事件不会重复注册");

  f.ctx.enhancementsEnabled = false;
  f.emit("settings/changed", { key: "enhancementsEnabled", value: false });
  assert.equal(f.registered.length, 0, "总开关关掉后撤下删除行操作");

  f.ctx.enhancementsEnabled = true;
  f.emit("settings/loaded", { reason: "startup" });
  assert.equal(f.registered.length, 1, "重新打开后恢复删除行操作");
});

test("卸载后没有残留的行操作、文档委托和处理器", () => {
  const f = lifecycleFixture(true);
  assert.equal(f.registered.length, 1);
  assert.ok(f.documentListeners.get("click"), "卸载前安装文档级点击委托");

  f.dispose();
  assert.equal(f.registered.length, 0, "行内删除按钮随实例撤销");
  assert.equal(f.documentListeners.has("click"), false, "文档级点击委托要移除");
  assert.equal(f.context.window.__codexSessionDeleteDocumentDeleteHandler, null, "文档委托处理器要清空");
});
