import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("../extensions/sidebar-env-filter/main.js", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../extensions/sidebar-env-filter/codexpp.json", import.meta.url), "utf8"));

function pureFunctions() {
  return new Function(`${source.match(/  function codexPlusSidebarEnvShortHost[\s\S]*?(?=\n  function codexPlusSidebarEnvFilterExtension)/)?.[0]}
    return {
      classifyProject: classifyCodexSidebarProject,
      classifyThread: classifyCodexSidebarThread,
      matches: codexPlusSidebarEnvMatches,
      normalize: normalizeCodexPlusSidebarEnv,
      hostGone: codexPlusSidebarEnvHostGone,
      describeStatus: describeCodexSidebarHostStatus,
      partitionHosts: partitionCodexSidebarHosts,
    };`)();
}

test("侧栏环境切换器准确识别本地与远程项目并按环境匹配过滤", () => {
  const { classifyProject, classifyThread, matches, normalize, hostGone } = pureFunctions();
  const A = "remote-ssh-codex-managed:alpha";
  const B = "remote-ssh-discovered:beta";
  const present = new Map([["remote-ssh-discovered:gpu", {}]]);
  assert.equal(hostGone("host:remote-ssh-discovered:old", 1, present), true);
  assert.equal(hostGone("host:remote-ssh-discovered:gpu", 1, present), false);
  assert.equal(hostGone("host:remote-ssh-discovered:old", 0, new Map()), false);
  assert.equal(hostGone("remote", 1, present), false);
  const makeEl = (attrs: Record<string, string>, fiberGroup?: any) => {
    const el: any = { getAttribute: (name: string) => attrs[name] ?? null, querySelector: () => null };
    if (fiberGroup) el.__reactFiber$test = { memoizedProps: { group: fiberGroup }, return: null };
    return el;
  };
  const localProj = classifyProject(makeEl({ "data-sidebar-project-kind": "local" }, { projectKind: "local" }));
  assert.deepEqual(localProj, { kind: "local", hostId: "local", hostLabel: null });
  const remoteProj = classifyProject(makeEl({ "data-sidebar-project-kind": "remote" },
    { projectKind: "remote", hostId: A, hostDisplayName: "alpha-gpu" }));
  assert.deepEqual(remoteProj, { kind: "remote", hostId: A, hostLabel: "alpha-gpu" });
  const remoteThread = classifyThread(makeEl({ "data-app-action-sidebar-thread-host-id": B,
    "data-app-action-sidebar-thread-kind": "remote" }));
  assert.deepEqual(remoteThread, { kind: "remote", hostId: B, hostLabel: "beta" });
  assert.equal(normalize("local"), "local");
  assert.equal(normalize("remote"), "remote");
  assert.equal(normalize(`host:${A}`), `host:${A}`);
  assert.equal(normalize("invalid"), "all");
  assert.equal(matches("all", localProj), true);
  assert.equal(matches("local", localProj), true);
  assert.equal(matches("local", remoteProj), false);
  assert.equal(matches("remote", remoteProj), true);
  assert.equal(matches(`host:${A}`, remoteProj), true);
  assert.equal(matches(`host:${A}`, remoteThread), false);
  assert.equal(matches(`host:${B}`, remoteThread), true);
});

test("主机状态徽章与可见/隐藏分区规则准确覆盖在线、异常、暂停和手动隐藏", () => {
  const { describeStatus, partitionHosts } = pureFunctions();
  assert.deepEqual(describeStatus({ state: "connected", connected: true, autoConnect: true, failures: 0 }),
    { dot: "online", text: "已连接", badge: null });
  assert.deepEqual(describeStatus({ state: "connecting", connected: false, autoConnect: true, failures: 0 }),
    { dot: "connecting", text: "连接中…", badge: null });
  assert.deepEqual(describeStatus({ state: "error", connected: false, autoConnect: true, failures: 2 }),
    { dot: "error", text: "连接异常", badge: { text: "失败 ×2", tone: "danger" } });
  assert.deepEqual(describeStatus({ state: "disconnected", connected: false, autoConnect: false, failures: 3 }),
    { dot: "offline", text: "未连接", badge: { text: "已暂停", tone: "warn" } });

  const hosts = [
    { hostId: "remote-ssh:vps", connected: true, state: "connected", projectCount: 1, threadCount: 0 },
    { hostId: "remote-ssh:idle-a", connected: false, state: "disconnected", projectCount: 0, threadCount: 0 },
    { hostId: "remote-ssh:idle-b", connected: false, state: "disconnected", projectCount: 0, threadCount: 0 },
    { hostId: "remote-ssh:active-idle", connected: false, state: "disconnected", projectCount: 0, threadCount: 0 },
  ];

  // 空闲离线主机默认进 hiddenHosts，当前激活主机和手动取消隐藏的主机保留在 visibleHosts。
  const part1 = partitionHosts(hosts, {
    activeHostId: "remote-ssh:active-idle",
    manualHidden: new Set(["remote-ssh:vps"]),
    manualShown: new Set(["remote-ssh:idle-b"]),
  });
  assert.deepEqual(part1.visibleHosts.map((h: any) => h.hostId), ["remote-ssh:idle-b", "remote-ssh:active-idle"]);
  assert.deepEqual(part1.hiddenHosts.map((h: any) => h.hostId), ["remote-ssh:vps", "remote-ssh:idle-a"]);

  // 所有主机都离线无项目且未手动隐藏时，不隐藏成空白。
  const allIdle = [
    { hostId: "remote-ssh:off-1", connected: false, state: "disconnected", projectCount: 0, threadCount: 0 },
    { hostId: "remote-ssh:off-2", connected: false, state: "disconnected", projectCount: 0, threadCount: 0 },
  ];
  const part2 = partitionHosts(allIdle, {});
  assert.equal(part2.visibleHosts.length, 2);
  assert.equal(part2.hiddenHosts.length, 0);
});

function lifecycleHarness(initialStorage: Record<string, any> = {}) {
  const attributes = new Map<any, Map<string, string>>();
  const listeners = new Map<string, Set<Function>>();
  const eventListeners = new Map<string, Set<Function>>();
  const scans = new Set<Function>();
  const connectionListeners = new Set<Function>();
  const disposers: Function[] = [];
  const settingsReads: Array<[string, any]> = [];
  const settingsWrites: Array<[string, any]> = [];
  let settingsOpened = 0;
  let snapshot: any = { hosts: {} };

  const node = (id?: string) => {
    const nodeListeners = new Map<string, Set<Function>>();
    return {
      id,
      attrs: new Map<string, string>(),
      parentElement: null as any,
      innerHTML: "",
      isConnected: true,
      nodeListeners,
      setAttribute(key: string, value: string) { this.attrs.set(key, value); attributes.set(this, this.attrs); },
      getAttribute(key: string) { return this.attrs.get(key) ?? null; },
      removeAttribute(key: string) { this.attrs.delete(key); },
      hasAttribute(key: string) { return this.attrs.has(key); },
      addEventListener(type: string, fn: Function) {
        if (!nodeListeners.has(type)) nodeListeners.set(type, new Set());
        nodeListeners.get(type)!.add(fn);
      },
      dispatch(type: string, event: any) {
        for (const fn of [...(nodeListeners.get(type) || [])]) fn(event);
      },
      remove() { this.isConnected = false; if (this.id) { roots.delete(this.id); styles.delete(this.id); } },
      querySelector() { return null; },
      contains() { return false; },
    };
  };

  const roots = new Map<string, any>();
  const header = { appendChild(root: any) { root.parentElement = header; roots.set(root.id, root); } };
  const local = node();
  const remote = node();
  const hiddenBadge = node();
  hiddenBadge.setAttribute("data-codex-plus-env-badge", "stale");
  const marked = [local, remote, hiddenBadge];
  const navRoot = { querySelector: (selector: string) => selector === "nav" ? { firstElementChild: header } : scroll };
  const scroll = { querySelectorAll: () => [] };
  const document = {
    activeElement: null,
    documentElement: { appendChild(style: any) { styles.set(style.id, style); } },
    createElement: () => node(),
    getElementById: (id: string) => roots.get(id) || styles.get(id) || null,
    querySelector: (selector: string) => selector === "[data-sidebar-navigation-root]" ? navRoot : null,
    querySelectorAll: (selector: string) => marked.filter((item) => item.hasAttribute(selector.slice(1, -1))),
    addEventListener(type: string, fn: Function) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(fn); },
    removeEventListener(type: string, fn: Function) { listeners.get(type)?.delete(fn); },
  };
  const styles = new Map<string, any>();
  const storage = new Map<string, any>(Object.entries(initialStorage));
  const ctx = {
    enhancementsEnabled: true,
    storage: {
      get(key: string, fallback: any) { settingsReads.push([key, fallback]); return storage.has(key) ? storage.get(key) : fallback; },
      set(key: string, value: any) { settingsWrites.push([key, value]); storage.set(key, value); },
    },
    connections: {
      snapshot: () => snapshot,
      subscribe(fn: Function) { connectionListeners.add(fn); return () => connectionListeners.delete(fn); },
      openSettings() { settingsOpened += 1; },
    },
    onScan(fn: Function) { scans.add(fn); return () => scans.delete(fn); },
    on(type: string, fn: Function) {
      if (!eventListeners.has(type)) eventListeners.set(type, new Set());
      eventListeners.get(type)!.add(fn);
      return () => eventListeners.get(type)?.delete(fn);
    },
    effect(fn: Function) { const dispose = fn(); if (dispose) disposers.push(dispose); },
  };
  const load = () => new Function("codexPlus", "document", `${source}\nreturn { normalizeCodexPlusSidebarEnv };`)(
    { extension: (fn: Function) => fn(ctx) }, document);
  load();
  return {
    ctx, roots, styles, scans, listeners, eventListeners, connectionListeners, disposers, settingsReads, settingsWrites,
    storage, marked, load,
    dispose() { disposers.splice(0).reverse().forEach((fn) => fn()); },
    publish(next: any) { snapshot = next; [...connectionListeners].forEach((fn) => fn(snapshot)); },
    openSettings: () => settingsOpened,
  };
}

function fakeTarget(attrs: Record<string, string>, extra: Record<string, any> = {}) {
  const el: any = {
    ...extra,
    getAttribute(name: string) { return attrs[name] ?? null; },
    matches(selector: string) {
      const m = selector.match(/^\[([^=\]]+)\]$/);
      return m ? Object.prototype.hasOwnProperty.call(attrs, m[1]) : false;
    },
    closest(selector: string) { return this.matches(selector) ? this : null; },
  };
  return el;
}

test("真实包启停、方案A卡片与下拉搜索交互、隐藏偏好及清理均只依赖公开接口", () => {
  assert.equal(manifest.id, "sidebar-env-filter");
  assert.equal(manifest.version, "1.1.1");
  assert.equal(manifest.engines.codexpp, 1);
  assert.deepEqual(manifest.permissions.routes, ["/connections/catalog"]);

  const h = lifecycleHarness({ filter: "remote" });
  assert.equal(h.settingsReads.some(([k]) => k === "filter"), true);
  const root = h.roots.get("codex-plus-sidebar-env-switcher");
  assert.equal(root.getAttribute("data-codex-plus-ext"), "sidebar-env-filter");
  assert.equal(h.styles.get("codex-plus-sidebar-env-filter-style").getAttribute("data-codex-plus-ext"), "sidebar-env-filter");
  assert.match(root.innerHTML, /本机/);
  assert.match(root.innerHTML, /全部远程/);

  // 注入多台远程服务器，验证统计与下拉展开、搜索、切换、隐藏、折叠和跳转管理。
  h.publish({
    hosts: {
      "remote-ssh:vps-a": { displayName: "tencent-vps", state: "connected", autoConnect: true, failures: 0 },
      "remote-ssh:gpu-b": { displayName: "gpu-box", state: "error", autoConnect: true, failures: 2 },
      "remote-ssh:idle-c": { displayName: "colab-old", state: "disconnected", autoConnect: false, failures: 3 },
      "remote-ssh:idle-d": { displayName: "idle-box", state: "disconnected", autoConnect: true, failures: 0 },
    },
  });
  assert.match(root.innerHTML, /服务器/);

  // 点远程卡片展开下拉，验证看到在线主机、搜索框、已隐藏提示与快捷项。
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-toggle": "true" }), preventDefault() {}, stopPropagation() {} });
  assert.match(root.innerHTML, /data-codex-env-search="true"/);
  assert.match(root.innerHTML, /tencent-vps/);
  assert.match(root.innerHTML, /已隐藏 3 台/);

  // 在下拉搜索框输入关键词，能跨已隐藏主机搜到 colab-old。
  root.dispatch("input", {
    isComposing: false,
    target: fakeTarget({ "data-codex-env-search": "true" }, { value: "colab", selectionStart: 5 }),
  });
  assert.match(root.innerHTML, /colab-old/);
  assert.match(root.innerHTML, /已暂停/);
  assert.doesNotMatch(root.innerHTML, /tencent-vps/);

  // 选中远程主机 tencent-vps，验证持久化和卡片更新。
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-pick": "host:remote-ssh:vps-a" }), preventDefault() {}, stopPropagation() {} });
  assert.equal(h.storage.get("filter"), "host:remote-ssh:vps-a");
  assert.match(root.innerHTML, /tencent-vps/);

  // 手动隐藏当前正在看的服务器，应自动切回全部并记录 hiddenHosts。
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-toggle": "true" }), preventDefault() {}, stopPropagation() {} });
  root.dispatch("click", {
    target: fakeTarget({ "data-codex-env-hide": "remote-ssh:vps-a", "data-currently-hidden": "false" }),
    preventDefault() {}, stopPropagation() {},
  });
  assert.equal(h.storage.get("filter"), "all");
  assert.deepEqual(h.storage.get("hiddenHosts"), ["remote-ssh:vps-a"]);

  // 点卡片 1「本机」，切换到 local。
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-pick": "local" }), preventDefault() {}, stopPropagation() {} });
  assert.equal(h.storage.get("filter"), "local");

  // 折叠与展开卡片区。
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-collapse": "true" }), preventDefault() {}, stopPropagation() {} });
  assert.equal(h.storage.get("collapsed"), true);
  assert.match(root.innerHTML, /codex-plus-env-collapsed-bar/);

  // 点「+」打开 SSH 管理设置。
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-open-manager": "true" }), preventDefault() {}, stopPropagation() {} });
  assert.equal(h.openSettings(), 1);

  // 卸载清理无残留。
  h.marked[0].setAttribute("data-codex-plus-env-hidden", "true");
  h.dispose();
  assert.equal(h.roots.size, 0);
  assert.equal(h.styles.size, 0);
  assert.equal(h.connectionListeners.size, 0);
  assert.equal(h.scans.size, 0);
  assert.equal([...h.eventListeners.values()].every((items) => items.size === 0), true);
  assert.equal([...h.listeners.values()].every((items) => items.size === 0), true);
  assert.equal(h.marked.some((item) => item.hasAttribute("data-codex-plus-env-hidden") || item.hasAttribute("data-codex-plus-env-badge")), false);
  h.publish({ hosts: {} });
  assert.equal(h.roots.size, 0, "停用后的目录异步回调不能重建 UI");
  h.load();
  assert.equal(h.roots.size, 1);
  assert.equal(h.styles.size, 1);
  h.dispose();
  assert.equal(h.roots.size + h.styles.size + h.connectionListeners.size + h.scans.size, 0);
});

test("存在 document.body 时下拉菜单挂载到顶层 portal，避免被侧栏 overflow:hidden 裁切并在关闭或卸载时清理", () => {
  const nodesById = new Map<string, any>();
  const makeNode = (id?: string) => {
    const nodeListeners = new Map<string, Set<Function>>();
    return {
      id,
      attrs: new Map<string, string>(),
      style: {} as Record<string, string>,
      parentElement: null as any,
      innerHTML: "",
      isConnected: true,
      setAttribute(k: string, v: string) { this.attrs.set(k, v); },
      getAttribute(k: string) { return this.attrs.get(k) ?? null; },
      removeAttribute(k: string) { this.attrs.delete(k); },
      hasAttribute(k: string) { return this.attrs.has(k); },
      addEventListener(type: string, fn: Function) {
        if (!nodeListeners.has(type)) nodeListeners.set(type, new Set());
        nodeListeners.get(type)!.add(fn);
      },
      dispatch(type: string, event: any) {
        for (const fn of [...(nodeListeners.get(type) || [])]) fn(event);
      },
      getBoundingClientRect() { return { left: 60, top: 140, bottom: 264, width: 280, height: 124 }; },
      querySelector() { return null; },
      contains() { return false; },
      remove() { this.isConnected = false; if (this.id) nodesById.delete(this.id); },
    };
  };
  const header = { appendChild(el: any) { el.parentElement = header; if (el.id) nodesById.set(el.id, el); } };
  const body = { appendChild(el: any) { el.parentElement = body; if (el.id) nodesById.set(el.id, el); } };
  const navRoot = { querySelector: (sel: string) => sel === "nav" ? { firstElementChild: header } : { querySelectorAll: () => [] } };
  const document = {
    activeElement: null,
    body,
    documentElement: { appendChild(el: any) { if (el.id) nodesById.set(el.id, el); } },
    createElement: () => makeNode(),
    getElementById: (id: string) => nodesById.get(id) || null,
    querySelector: (sel: string) => sel === "[data-sidebar-navigation-root]" ? navRoot : null,
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };
  const disposers: Function[] = [];
  const storage = new Map<string, any>();
  const ctx = {
    enhancementsEnabled: true,
    storage: {
      get: (k: string, fb: any) => storage.has(k) ? storage.get(k) : fb,
      set: (k: string, v: any) => storage.set(k, v),
    },
    connections: {
      snapshot: () => ({ hosts: { "remote-ssh:vps": { displayName: "tencent-vps", state: "connected", autoConnect: true, failures: 0 } } }),
      subscribe: () => () => {},
      openSettings() {},
    },
    onScan: () => () => {},
    on: () => () => {},
    effect(fn: Function) { const d = fn(); if (d) disposers.push(d); },
  };
  new Function("codexPlus", "document", source)({ extension: (fn: Function) => fn(ctx) }, document);

  const root = nodesById.get("codex-plus-sidebar-env-switcher");
  assert.ok(root);
  assert.equal(nodesById.has("codex-plus-sidebar-env-menu-portal"), false);

  // 点击展开下拉：菜单应挂到 body portal 上并定位，而非留在 root 内被裁切。
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-toggle": "true" }), preventDefault() {}, stopPropagation() {} });
  const portal = nodesById.get("codex-plus-sidebar-env-menu-portal");
  assert.ok(portal);
  assert.equal(portal.parentElement, body);
  assert.equal(portal.getAttribute("data-codex-plus-ext"), "sidebar-env-filter");
  assert.equal(portal.style.left, "60px");
  assert.equal(portal.style.top, "268px");
  assert.match(portal.innerHTML, /tencent-vps/);

  // 在 portal 内点击选择远程主机后，状态切换且 portal 被移除。
  portal.dispatch("click", { target: fakeTarget({ "data-codex-env-pick": "host:remote-ssh:vps" }), preventDefault() {}, stopPropagation() {} });
  assert.equal(storage.get("filter"), "host:remote-ssh:vps");
  assert.equal(nodesById.has("codex-plus-sidebar-env-menu-portal"), false);

  // 重新打开再卸载，确认 portal 与 root 一起干净清理。
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-toggle": "true" }), preventDefault() {}, stopPropagation() {} });
  assert.equal(nodesById.has("codex-plus-sidebar-env-menu-portal"), true);
  disposers.splice(0).reverse().forEach((fn) => fn());
  assert.equal(nodesById.size, 0);
});
