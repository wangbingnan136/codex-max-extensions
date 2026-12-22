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
      readProjectIdentity: readCodexSidebarProjectIdentity,
      readThreadProjectMeta: readCodexSidebarThreadProjectMeta,
      resolveThreadProjectKey: resolveCodexSidebarThreadProjectKey,
      matches: codexPlusSidebarEnvMatches,
      normalize: normalizeCodexPlusSidebarEnv,
      normalizeCustomGroups: normalizeCodexPlusSidebarCustomGroups,
      normalizeProjectGroups: normalizeCodexPlusSidebarProjectGroups,
      hostGone: codexPlusSidebarEnvHostGone,
      groupGone: codexPlusSidebarEnvGroupGone,
      describeStatus: describeCodexSidebarHostStatus,
      partitionHosts: partitionCodexSidebarHosts,
      buildDynamicCss: buildCodexSidebarEnvDynamicCss,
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

test("主机状态提示与可见/隐藏分区规则准确覆盖在线、异常、暂停和手动隐藏", () => {
  const { describeStatus, partitionHosts } = pureFunctions();
  assert.deepEqual(describeStatus({ state: "connected", connected: true, autoConnect: true, failures: 0 }),
    { dot: "online", text: "在线", tone: "" });
  assert.deepEqual(describeStatus({ state: "connecting", connected: false, autoConnect: true, failures: 0 }),
    { dot: "connecting", text: "连接中", tone: "warn" });
  assert.deepEqual(describeStatus({ state: "error", connected: false, autoConnect: true, failures: 2 }),
    { dot: "error", text: "失败 ×2", tone: "danger" });
  assert.deepEqual(describeStatus({ state: "disconnected", connected: false, autoConnect: false, failures: 3 }),
    { dot: "paused", text: "已暂停", tone: "warn" });
  assert.deepEqual(describeStatus({ state: "disconnected", connected: false, autoConnect: true, failures: 0 }),
    { dot: "offline", text: "", tone: "" });

  const hosts = [
    { hostId: "remote-ssh:vps", connected: true, state: "connected", projectCount: 1, threadCount: 0 },
    { hostId: "remote-ssh:idle-a", connected: false, state: "disconnected", projectCount: 0, threadCount: 0 },
    { hostId: "remote-ssh:idle-b", connected: false, state: "disconnected", projectCount: 0, threadCount: 0 },
    { hostId: "remote-ssh:active-idle", connected: false, state: "disconnected", projectCount: 0, threadCount: 0 },
  ];

  const part1 = partitionHosts(hosts, {
    activeHostId: "remote-ssh:active-idle",
    manualHidden: new Set(["remote-ssh:vps"]),
  });
  assert.deepEqual(part1.visibleHosts.map((h: any) => h.hostId), ["remote-ssh:idle-a", "remote-ssh:idle-b", "remote-ssh:active-idle"]);
  assert.deepEqual(part1.hiddenHosts.map((h: any) => h.hostId), ["remote-ssh:vps"]);

  const allIdle = [
    { hostId: "remote-ssh:off-1", connected: false, state: "disconnected", projectCount: 0, threadCount: 0 },
    { hostId: "remote-ssh:off-2", connected: false, state: "disconnected", projectCount: 0, threadCount: 0 },
  ];
  const part2 = partitionHosts(allIdle, {});
  assert.equal(part2.visibleHosts.length, 2);
  assert.equal(part2.hiddenHosts.length, 0);
});

test("动态首帧过滤样式在筛选态暂停最近加载哨兵并过滤非目标主机，切回全部时清空", () => {
  const { buildDynamicCss } = pureFunctions();
  assert.equal(buildDynamicCss("all"), "");
  const sshCss = buildDynamicCss("host:remote-ssh-discovered:tencent-vps");
  assert.match(sshCss, /\[data-loading-indicator\]/);
  assert.match(sshCss, /:not\(:has\(\[data-app-action-sidebar-thread-row\], \[data-sidebar-project-container-id\], \[data-sidebar-archive-key\]\)\)/);
  assert.match(sshCss, /remote-ssh-discovered:tencent-vps/);
  assert.match(sshCss, /data-sidebar-project-kind="local"/);
  const localCss = buildDynamicCss("local");
  assert.match(localCss, /\[data-loading-indicator\]/);
  assert.match(localCss, /:not\(:has\(\[data-app-action-sidebar-thread-row\], \[data-sidebar-project-container-id\], \[data-sidebar-archive-key\]\)\)/);
  assert.match(localCss, /data-sidebar-project-kind="remote"/);
});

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

function lifecycleHarness(initialStorage: Record<string, any> = {}, options: { withTopbar?: boolean; withBody?: boolean } = {}) {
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

  const nodesById = new Map<string, any>();
  const styles = new Map<string, any>();

  const makeNode = (id?: string) => {
    const nodeListeners = new Map<string, Set<Function>>();
    return {
      id,
      className: "",
      attrs: new Map<string, string>(),
      style: {} as Record<string, string>,
      parentElement: null as any,
      innerHTML: "",
      isConnected: true,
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
      getBoundingClientRect() { return { left: 152, top: 56, bottom: 82, width: 88, height: 26 }; },
      remove() {
        this.isConnected = false;
        if (this.parentElement?.children) {
          const idx = this.parentElement.children.indexOf(this);
          if (idx >= 0) this.parentElement.children.splice(idx, 1);
        }
        if (this.id) { nodesById.delete(this.id); styles.delete(this.id); }
      },
      querySelector() { return null; },
      contains() { return false; },
    };
  };

  const titleBtn = { id: "", className: "Button-title", parentElement: null as any };
  const trailingBar = { id: "", className: "ms-auto flex items-center", parentElement: null as any };
  const topRow: any = {
    children: [titleBtn, trailingBar],
    insertBefore(el: any, before: any) {
      el.parentElement = topRow;
      const idx = this.children.indexOf(before);
      if (idx >= 0) this.children.splice(idx, 0, el);
      else this.children.push(el);
      if (el.id) nodesById.set(el.id, el);
    },
    appendChild(el: any) {
      el.parentElement = topRow;
      this.children.push(el);
      if (el.id) nodesById.set(el.id, el);
    },
  };
  titleBtn.parentElement = topRow;
  trailingBar.parentElement = topRow;

  const header: any = {
    firstElementChild: options.withTopbar ? topRow : null,
    children: options.withTopbar ? [topRow] : [],
    appendChild(el: any) {
      el.parentElement = header;
      this.children.push(el);
      if (el.id) nodesById.set(el.id, el);
    },
  };
  const body: any = {
    children: [],
    appendChild(el: any) {
      el.parentElement = body;
      this.children.push(el);
      if (el.id) nodesById.set(el.id, el);
    },
  };

  const local = makeNode();
  const remote = makeNode();
  const hiddenBadge = makeNode();
  hiddenBadge.setAttribute("data-codex-plus-env-badge", "stale");
  const marked = [local, remote, hiddenBadge];
  const projects: any[] = [];
  const rows: any[] = [];
  const activityLists: any[] = [];
  const scroll = { querySelectorAll: (selector: string) => {
    if (selector.startsWith("[data-sidebar-project-container-id]")) return projects;
    if (selector === "[data-app-action-sidebar-thread-row]") return rows;
    if (selector === '[data-sidebar-archive-list^="activity:"]') return activityLists;
    return [];
  } };
  const navRoot = {
    getBoundingClientRect: () => ({ left: 52, right: 520, top: 46, bottom: 980, width: 468, height: 934 }),
    querySelector: (selector: string) => selector === "nav" ? { firstElementChild: header } : scroll,
  };
  const document: any = {
    activeElement: null,
    body: options.withBody ? body : undefined,
    documentElement: { appendChild(style: any) { styles.set(style.id, style); } },
    createElement: () => makeNode(),
    getElementById: (id: string) => nodesById.get(id) || styles.get(id) || null,
    querySelector: (selector: string) => selector === "[data-sidebar-navigation-root]" ? navRoot : null,
    querySelectorAll: (selector: string) => marked.filter((item) => item.hasAttribute(selector.slice(1, -1))),
    addEventListener(type: string, fn: Function) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(fn); },
    removeEventListener(type: string, fn: Function) { listeners.get(type)?.delete(fn); },
  };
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
    ctx, nodesById, styles, scans, listeners, eventListeners, connectionListeners, disposers, settingsReads, settingsWrites,
    storage, marked, topRow, header, body, load, projects, rows, activityLists,
    dispose() { disposers.splice(0).reverse().forEach((fn) => fn()); },
    publish(next: any) { snapshot = next; [...connectionListeners].forEach((fn) => fn(snapshot)); },
    openSettings: () => settingsOpened,
  };
}

test("方案3顶栏零占位胶囊、无框顶层搜索下拉、隐藏偏好与卸载清理均只依赖公开接口", () => {
  assert.equal(manifest.id, "sidebar-env-filter");
  assert.equal(manifest.version, "1.3.0");
  assert.equal(manifest.engines.codexpp, 1);
  assert.deepEqual(manifest.permissions.routes, ["/connections/catalog"]);

  const h = lifecycleHarness({ filter: "remote" }, { withTopbar: true, withBody: true });
  assert.equal(h.settingsReads.some(([k]) => k === "filter"), true);

  // 胶囊精准插在顶栏 Codex 标题按钮与右侧 ms-auto 工具栏之间。
  const root = h.nodesById.get("codex-plus-sidebar-env-switcher");
  assert.ok(root);
  assert.equal(root.parentElement, h.topRow);
  assert.equal(root.getAttribute("data-mount"), "topbar");
  assert.equal(root.getAttribute("data-codex-plus-ext"), "sidebar-env-filter");
  assert.equal(h.topRow.children[1], root);
  assert.match(root.innerHTML, /远程/);

  // 注入多台服务器并点开胶囊：下拉菜单挂到 body portal 且宽度收敛在 272px 内。
  h.publish({
    hosts: {
      "remote-ssh:vps-a": { displayName: "tencent-vps", state: "connected", autoConnect: true, failures: 0 },
      "remote-ssh:gpu-b": { displayName: "gpu-box", state: "error", autoConnect: true, failures: 2 },
      "remote-ssh:idle-c": { displayName: "colab-old", state: "disconnected", autoConnect: false, failures: 3 },
      "remote-ssh:idle-d": { displayName: "idle-box", state: "disconnected", autoConnect: true, failures: 0 },
    },
  });
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-toggle": "true" }), preventDefault() {}, stopPropagation() {} });
  const portal = h.nodesById.get("codex-plus-sidebar-env-menu-portal");
  assert.ok(portal);
  assert.equal(portal.parentElement, h.body);
  assert.equal(portal.style.width, "272px");
  assert.match(portal.innerHTML, /data-codex-env-search="true"/);
  assert.match(portal.innerHTML, /全部环境/);
  assert.match(portal.innerHTML, /本机/);
  assert.match(portal.innerHTML, /tencent-vps/);
  assert.match(portal.innerHTML, /idle-box/);
  assert.doesNotMatch(portal.innerHTML, /展开其余/);

  // 搜索框可搜到暂停的 colab-old。
  portal.dispatch("input", {
    isComposing: false,
    target: fakeTarget({ "data-codex-env-search": "true" }, { value: "colab", selectionStart: 5 }),
  });
  assert.match(portal.innerHTML, /colab-old/);
  assert.match(portal.innerHTML, /已暂停/);
  assert.doesNotMatch(portal.innerHTML, /tencent-vps/);

  // 选中 tencent-vps 后，胶囊切换为 tencent-vps 且 portal 关闭。
  portal.dispatch("click", { target: fakeTarget({ "data-codex-env-pick": "host:remote-ssh:vps-a" }), preventDefault() {}, stopPropagation() {} });
  assert.equal(h.storage.get("filter"), "host:remote-ssh:vps-a");
  assert.equal(h.nodesById.has("codex-plus-sidebar-env-menu-portal"), false);
  assert.equal(h.styles.has("codex-plus-sidebar-env-filter-dynamic"), true);
  assert.match(root.innerHTML, /tencent-vps/);

  // 隐藏当前正在看的服务器，应自动切回全部并记录 hiddenHosts，同时移除动态筛选样式。
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-toggle": "true" }), preventDefault() {}, stopPropagation() {} });
  const portal2 = h.nodesById.get("codex-plus-sidebar-env-menu-portal");
  portal2.dispatch("click", {
    target: fakeTarget({ "data-codex-env-hide": "remote-ssh:vps-a", "data-currently-hidden": "false" }),
    preventDefault() {}, stopPropagation() {},
  });
  assert.equal(h.storage.get("filter"), "all");
  assert.equal(h.styles.has("codex-plus-sidebar-env-filter-dynamic"), false);
  assert.deepEqual(h.storage.get("hiddenHosts"), ["remote-ssh:vps-a"]);

  // 点「+ 管理 SSH」调用公开设置入口。
  portal2.dispatch("click", { target: fakeTarget({ "data-codex-env-open-manager": "true" }), preventDefault() {}, stopPropagation() {} });
  assert.equal(h.openSettings(), 1);

  // 卸载彻底清理所有节点、空状态条、portal、样式与监听。
  h.marked[0].setAttribute("data-codex-plus-env-hidden", "true");
  h.dispose();
  assert.equal(h.nodesById.size, 0);
  assert.equal(h.styles.size, 0);
  assert.equal(h.connectionListeners.size, 0);
  assert.equal(h.scans.size, 0);
  assert.equal([...h.eventListeners.values()].every((items) => items.size === 0), true);
  assert.equal([...h.listeners.values()].every((items) => items.size === 0), true);
  assert.equal(h.marked.some((item) => item.hasAttribute("data-codex-plus-env-hidden") || item.hasAttribute("data-codex-plus-env-badge")), false);
  h.publish({ hosts: {} });
  assert.equal(h.nodesById.size, 0, "停用后的目录异步回调不能重建 UI");
  h.load();
  assert.equal(h.nodesById.has("codex-plus-sidebar-env-switcher"), true);
  assert.equal(h.styles.size, 1);
  h.dispose();
  assert.equal(h.nodesById.size + h.styles.size + h.connectionListeners.size + h.scans.size, 0);
});

test("远程会话移入项目后清除旧隐藏标记，项目徽标使用连接目录的新名称", () => {
  const h = lifecycleHarness({ filter: "local" }, { withTopbar: true, withBody: true });
  const [row, wrapper, badge] = h.marked as any[];
  const hostId = "remote-ssh:test";
  const project = fakeTarget({ "data-sidebar-project-container-id": "project", "data-sidebar-project-kind": "remote" });
  project.__reactFiber$group = { memoizedProps: { group: { projectKind: "remote", hostId, hostDisplayName: "旧名称" } } };
  project.querySelector = (sel: string) => sel === "[data-app-action-sidebar-project-label]" ? badge : null;
  project.closest = () => wrapper;
  row.setAttribute("data-app-action-sidebar-thread-host-id", hostId);
  row.closest = (sel: string) => sel === "[data-sidebar-project-container-id]" ? h.projects[0] : null;
  h.rows.push(row);
  h.scans.forEach(scan => scan());
  assert.equal(row.hasAttribute("data-codex-plus-env-hidden"), true);
  h.projects.push(project);
  h.publish({ hosts: { [hostId]: { displayName: "新名称", state: "connected" } } });
  assert.equal(wrapper.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(row.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(badge.getAttribute("data-codex-plus-env-badge"), "新名称");
  h.dispose();
});

test("宿主单独移除已打开的菜单后，扫描重建菜单并保留选中项", () => {
  const h = lifecycleHarness({ filter: "local" }, { withTopbar: true, withBody: true });
  const root = h.nodesById.get("codex-plus-sidebar-env-switcher");
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-toggle": "true" }), preventDefault() {}, stopPropagation() {} });
  const portalId = "codex-plus-sidebar-env-menu-portal";
  const old = h.nodesById.get(portalId);
  old.remove();
  h.scans.forEach(scan => scan());
  const next = h.nodesById.get(portalId);
  assert.ok(next && next !== old);
  assert.match(next.innerHTML, /data-codex-env-pick="local"/);
  h.scans.forEach(scan => scan());
  assert.equal(h.nodesById.get(portalId), next);
  h.dispose();
});

test("只改服务器名称时，已选胶囊和已打开的菜单同步更新", () => {
  const h = lifecycleHarness({ filter: "host:remote-ssh:a" }, { withTopbar: true, withBody: true });
  const root = h.nodesById.get("codex-plus-sidebar-env-switcher");
  const rename = (displayName: string) => h.publish({ hosts: { "remote-ssh:a": { displayName, state: "connected" } } });
  rename("旧名称");
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-toggle": "true" }), preventDefault() {}, stopPropagation() {} });
  const portal = h.nodesById.get("codex-plus-sidebar-env-menu-portal");
  rename("新名称");
  for (const node of [root, portal]) {
    assert.match(node.innerHTML, /新名称/);
    assert.doesNotMatch(node.innerHTML, /旧名称/);
  }
  h.dispose();
});

test("组字时收到设置和连接刷新不替换输入框，关闭菜单后不沿用旧的输入法状态", () => {
  const h = lifecycleHarness({}, { withTopbar: true, withBody: true });
  const root = h.nodesById.get("codex-plus-sidebar-env-switcher");
  const toggle = () => root.dispatch("click", { target: fakeTarget({ "data-codex-env-toggle": "true" }), preventDefault() {}, stopPropagation() {} });
  const publish = (name: string) => h.publish({ hosts: Object.fromEntries([name, "乙", "丙", "丁"]
    .map((displayName, i) => [`remote-ssh:${i}`, { displayName, state: "connected" }])) });
  publish("甲");
  toggle();
  const portal = h.nodesById.get("codex-plus-sidebar-env-menu-portal");
  const target = fakeTarget({ "data-codex-env-search": "true" }, { value: "新", selectionStart: 1 });
  let html = portal.innerHTML;
  let writes = 0;
  Object.defineProperty(portal, "innerHTML", { get: () => html, set(next) { html = next; writes++; } });
  portal.dispatch("compositionstart", { target });
  portal.dispatch("input", { target, isComposing: true });
  publish("新名称");
  for (const name of ["settings/loaded", "settings/changed"]) {
    h.eventListeners.get(name)!.forEach(fn => fn({ reason: "heartbeat" }));
  }
  assert.equal(writes, 0);
  portal.dispatch("compositionend", { target });
  assert.match(html, /新名称/);
  assert.doesNotMatch(html, /乙/);
  portal.dispatch("compositionstart", { target });
  h.listeners.get("keydown")!.forEach(fn => fn({ key: "Escape", stopPropagation() {} }));
  toggle();
  const reopened = h.nodesById.get("codex-plus-sidebar-env-menu-portal");
  reopened.dispatch("input", { target, isComposing: false });
  assert.match(reopened.innerHTML, /value="新"/);
  h.dispose();
});

test("缺少原生顶栏两列结构与 document.body 时平稳回退到 header 与内联菜单", () => {
  const h = lifecycleHarness({ filter: "local" }, { withTopbar: false, withBody: false });
  const root = h.nodesById.get("codex-plus-sidebar-env-switcher");
  assert.ok(root);
  assert.equal(root.parentElement, h.header);
  assert.equal(root.getAttribute("data-mount"), "header");
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-toggle": "true" }), preventDefault() {}, stopPropagation() {} });
  assert.match(root.innerHTML, /data-inline="true"/);
  h.dispose();
  assert.equal(h.nodesById.size, 0);
});

test("清除最后一台 SSH 后退出旧筛选，历史会话不会复活主机", () => {
  const id = "remote-ssh-discovered:old";
  const h = lifecycleHarness({filter: "host:" + id}, {withTopbar:true, withBody:true});
  const row = h.marked[0] as any;
  row.setAttribute("data-app-action-sidebar-thread-host-id", id);
  row.closest = () => null;
  h.rows.push(row);
  h.publish({ready:true, hosts:{[id]:{displayName:"old",autoConnect:false}}});
  assert.equal(h.storage.get("filter"), "host:" + id);
  h.publish({ready:true, hosts:{}});
  h.scans.forEach(scan => scan());
  assert.equal(h.storage.get("filter"), "all");
  const root = h.nodesById.get("codex-plus-sidebar-env-switcher");
  root.dispatch("click", {target:fakeTarget({"data-codex-env-toggle":"true"}),preventDefault(){},stopPropagation(){}});
  assert.doesNotMatch(h.nodesById.get("codex-plus-sidebar-env-menu-portal").innerHTML, /remote-ssh-discovered:old/);
  assert.equal(row.hasAttribute("data-codex-plus-env-hidden"), false);
  h.dispose();
});

test("自定义分组纯函数校验、首帧样式与项目归属匹配规则正确", () => {
  const { normalize, normalizeCustomGroups, normalizeProjectGroups, groupGone, buildDynamicCss, matches } = pureFunctions();
  assert.equal(normalize("group:g-paper"), "group:g-paper");
  assert.equal(normalize("group:"), "all");

  const groups = normalizeCustomGroups([
    { id: "g-paper", name: "  论文实验  ", color: "#2563EB" },
    { id: "g-paper", name: "重复ID应忽略", color: "#000000" },
    { id: "bad id!", name: "非法ID", color: "#16803c" },
    { id: "g-plugin", name: "插件开发", color: "not-hex" },
  ]);
  assert.deepEqual(groups, [
    { id: "g-paper", name: "论文实验", color: "#2563eb" },
    { id: "g-plugin", name: "插件开发", color: "#d97706" },
  ]);

  const assignments = normalizeProjectGroups(
    { "proj-local": "g-paper", "proj-remote": "g-paper", "proj-orphan": "g-deleted", "": "g-plugin" },
    groups,
  );
  assert.deepEqual(assignments, { "proj-local": "g-paper", "proj-remote": "g-paper" });
  assert.equal(groupGone("group:g-paper", groups), false);
  assert.equal(groupGone("group:g-missing", groups), true);
  assert.equal(groupGone("local", groups), false);

  const groupCss = buildDynamicCss("group:g-paper");
  assert.match(groupCss, /\[data-loading-indicator\]/);
  // 首帧 CSS 绝不能按 data-sidebar-archive-key + thread-row 隐藏，否则会误伤项目容器内部嵌套的对话行。
  assert.doesNotMatch(groupCss, /data-app-action-sidebar-thread-row\)\s*\{/);
  assert.doesNotMatch(groupCss, /data-sidebar-project-kind="local"/);
  assert.doesNotMatch(groupCss, /data-sidebar-project-kind="remote"/);

  const localMoved = { kind: "local", hostId: "local", projectKey: "proj-local" };
  const localDefault = { kind: "local", hostId: "local", projectKey: "proj-local-2" };
  const remoteMoved = { kind: "remote", hostId: "remote-ssh:gpu", projectKey: "proj-remote" };
  const remoteDefault = { kind: "remote", hostId: "remote-ssh:gpu", projectKey: "proj-remote-2" };
  const standaloneThread = { kind: "local", hostId: "local" };

  assert.equal(matches("group:g-paper", localMoved, { projectGroups: assignments }), true);
  assert.equal(matches("group:g-paper", remoteMoved, { projectGroups: assignments }), true);
  assert.equal(matches("group:g-paper", localDefault, { projectGroups: assignments }), false);
  assert.equal(matches("group:g-paper", standaloneThread, { projectGroups: assignments }), false);
  // 移进自定义分组的项目从默认本机/远程组迁出，但全部视图和指定 SSH 主机筛选仍可见。
  assert.equal(matches("local", localMoved, { projectGroups: assignments }), false);
  assert.equal(matches("local", localDefault, { projectGroups: assignments }), true);
  assert.equal(matches("remote", remoteMoved, { projectGroups: assignments }), false);
  assert.equal(matches("remote", remoteDefault, { projectGroups: assignments }), true);
  assert.equal(matches("host:remote-ssh:gpu", remoteMoved, { projectGroups: assignments }), true);
  assert.equal(matches("all", localMoved, { projectGroups: assignments }), true);
});

test("方案A 胶囊内嵌新建、编辑、离线成员保留与删除自定义分组闭环", () => {
  const h = lifecycleHarness({}, { withTopbar: true, withBody: true });
  const hostId = "remote-ssh:cityscapes22";

  const makeProjectNode = (id: string, name: string, kind: "local" | "remote", host?: string) => {
    const wrapper = {
      attrs: new Map<string, string>([["data-sidebar-archive-key", `archive:${id}`]]),
      setAttribute(k: string, v: string) { this.attrs.set(k, v); },
      getAttribute(k: string) { return this.attrs.get(k) ?? null; },
      removeAttribute(k: string) { this.attrs.delete(k); },
      hasAttribute(k: string) { return this.attrs.has(k); },
    };
    const label = {
      textContent: name,
      attrs: new Map<string, string>(),
      setAttribute(k: string, v: string) { this.attrs.set(k, v); },
      getAttribute(k: string) { return this.attrs.get(k) ?? null; },
      removeAttribute(k: string) { this.attrs.delete(k); },
      hasAttribute(k: string) { return this.attrs.has(k); },
    };
    h.marked.push(wrapper, label);
    const node = fakeTarget({
      "data-sidebar-project-container-id": id,
      "data-sidebar-project-kind": kind,
    });
    node.__reactFiber$test = {
      memoizedProps: {
        group: kind === "remote"
          ? { projectId: id, projectKind: "remote", hostId: host, hostDisplayName: "cityscapes22", label: name }
          : { projectId: id, projectKind: "local", label: name },
      },
    };
    node.querySelector = (sel: string) => sel === "[data-app-action-sidebar-project-label]" ? label : null;
    node.closest = (sel: string) => sel === "[data-sidebar-archive-key]" ? wrapper : null;
    return { node, wrapper, label };
  };

  const pLocal1 = makeProjectNode("proj-paper", "南风起论文图表", "local");
  const pLocal2 = makeProjectNode("proj-comm", "语义通讯", "local");
  const pRemote1 = makeProjectNode("proj-seg", "seg-train", "remote", hostId);
  const pRemote2 = makeProjectNode("proj-eval", "eval-pipeline", "remote", hostId);
  h.projects.push(pLocal1.node, pLocal2.node, pRemote1.node, pRemote2.node);
  h.publish({ ready: true, hosts: { [hostId]: { displayName: "cityscapes22", state: "connected" } } });

  const root = h.nodesById.get("codex-plus-sidebar-env-switcher");
  const click = (el: any, attrs: Record<string, string>) =>
    el.dispatch("click", { target: fakeTarget(attrs), preventDefault() {}, stopPropagation() {} });

  // 1. 默认初始态：只有默认本机/远程组和自定义分组空提示。
  click(root, { "data-codex-env-toggle": "true" });
  const portal = h.nodesById.get("codex-plus-sidebar-env-menu-portal");
  assert.match(portal.innerHTML, /默认分组/);
  assert.match(portal.innerHTML, /本机/);
  assert.match(portal.innerHTML, /远程/);
  assert.match(portal.innerHTML, /暂无自定义分组/);

  // 2. 点「+ 新建」进入胶囊内嵌编辑视图，输入组名、选色、勾选 1 本机 + 1 远程项目并保存。
  click(portal, { "data-codex-env-new-group": "true" });
  assert.match(portal.innerHTML, /新建自定义分组/);
  assert.match(portal.innerHTML, /南风起论文图表/);
  assert.match(portal.innerHTML, /seg-train/);

  portal.dispatch("input", { isComposing: false, target: fakeTarget({ "data-codex-env-group-name": "true" }, { value: "论文实验" }) });
  click(portal, { "data-codex-env-group-color": "#7c3aed" });
  click(portal, { "data-codex-env-group-member": "proj-paper" });
  click(portal, { "data-codex-env-group-member": "proj-seg" });
  click(portal, { "data-codex-env-group-save": "true" });

  const savedGroups = h.storage.get("customGroups");
  assert.equal(savedGroups.length, 1);
  assert.equal(savedGroups[0].name, "论文实验");
  assert.equal(savedGroups[0].color, "#7c3aed");
  const gid = savedGroups[0].id;
  assert.equal(h.storage.get("filter"), `group:${gid}`);
  assert.deepEqual(h.storage.get("projectGroups"), { "proj-paper": gid, "proj-seg": gid });

  // 顶栏胶囊展示新分组名和颜色圆点；侧栏只显示归入该组的 2 个项目。
  assert.match(root.innerHTML, /论文实验/);
  assert.match(root.innerHTML, /#7c3aed/);
  assert.equal(pLocal1.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(pRemote1.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(pLocal2.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(pRemote2.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);

  // 3. 切回默认「本机」和「远程」时，已移入自定义分组的项目不再出现在默认组。
  click(portal, { "data-codex-env-pick": "local" });
  assert.equal(pLocal1.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(pLocal2.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(pRemote2.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);

  click(root, { "data-codex-env-toggle": "true" });
  const portal2 = h.nodesById.get("codex-plus-sidebar-env-menu-portal");
  click(portal2, { "data-codex-env-pick": "remote" });
  assert.equal(pRemote1.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(pRemote2.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);

  // 4. 模拟远程项目离线/暂未渲染，编辑分组改名并保存时不会丢失该成员。
  h.projects.splice(h.projects.indexOf(pRemote1.node), 1);
  h.scans.forEach((scan) => scan());
  click(root, { "data-codex-env-toggle": "true" });
  const portal3 = h.nodesById.get("codex-plus-sidebar-env-menu-portal");
  click(portal3, { "data-codex-env-edit-group": gid });
  assert.match(portal3.innerHTML, /seg-train/);
  portal3.dispatch("input", { isComposing: false, target: fakeTarget({ "data-codex-env-group-name": "true" }, { value: "实验主线" }) });
  click(portal3, { "data-codex-env-group-save": "true" });
  assert.equal(h.storage.get("customGroups")[0].name, "实验主线");
  assert.deepEqual(h.storage.get("projectGroups"), { "proj-paper": gid, "proj-seg": gid });

  // 5. 停用再重新加载（拔掉 / 装回来），自定义分组配置完整保留。
  h.dispose();
  assert.equal(h.nodesById.size + h.styles.size, 0);
  h.load();
  const rootReloaded = h.nodesById.get("codex-plus-sidebar-env-switcher");
  assert.match(rootReloaded.innerHTML, /实验主线/);

  // 6. 删除分组后，项目自动回到默认本机/远程组且筛选退回全部。
  click(rootReloaded, { "data-codex-env-toggle": "true" });
  const portal4 = h.nodesById.get("codex-plus-sidebar-env-menu-portal");
  click(portal4, { "data-codex-env-edit-group": gid });
  click(portal4, { "data-codex-env-group-delete": "true" });
  assert.deepEqual(h.storage.get("customGroups"), []);
  assert.deepEqual(h.storage.get("projectGroups"), {});
  assert.equal(h.storage.get("filter"), "all");
  assert.equal(pLocal1.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  h.dispose();
});

test("勾选自定义分组项目原地更新且重绘保留滚动位置，不跳回顶部", () => {
  const h = lifecycleHarness({}, { withTopbar: true, withBody: true });
  const root = h.nodesById.get("codex-plus-sidebar-env-switcher");
  const click = (el: any, attrs: Record<string, string>) =>
    el.dispatch("click", { target: fakeTarget(attrs), preventDefault() {}, stopPropagation() {} });

  click(root, { "data-codex-env-toggle": "true" });
  const portal = h.nodesById.get("codex-plus-sidebar-env-menu-portal");
  click(portal, { "data-codex-env-new-group": "true" });

  let htmlWrites = 0;
  let html = portal.innerHTML;
  const checkList = { scrollTop: 148 };
  const saveBtn = { textContent: "保存" };
  const countEl = { textContent: "已选 0 项" };
  portal.querySelector = (sel: string) => {
    if (sel === ".codex-plus-env-check-list") return checkList;
    if (sel === "[data-codex-env-group-save]") return saveBtn;
    if (sel === "[data-codex-env-group-count]") return countEl;
    return null;
  };
  Object.defineProperty(portal, "innerHTML", {
    get: () => html,
    set(next) { html = next; htmlWrites += 1; checkList.scrollTop = 0; },
  });

  const boxAttrs = new Map<string, string>();
  const box = {
    innerHTML: "",
    setAttribute(k: string, v: string) { boxAttrs.set(k, v); },
  };
  const btnAttrs = new Map<string, string>();
  const memberBtn = fakeTarget({ "data-codex-env-group-member": "proj-15" }, {
    querySelector: (sel: string) => sel === ".codex-plus-env-checkbox" ? box : null,
    setAttribute(k: string, v: string) { btnAttrs.set(k, v); },
  });

  // 1. 勾选项目原地更新：不重写 portal.innerHTML，滚动位置纹丝不动。
  portal.dispatch("click", { target: memberBtn, preventDefault() {}, stopPropagation() {} });
  assert.equal(htmlWrites, 0);
  assert.equal(checkList.scrollTop, 148);
  assert.equal(btnAttrs.get("aria-checked"), "true");
  assert.equal(boxAttrs.get("data-checked"), "true");
  assert.equal(saveBtn.textContent, "保存（1）");
  assert.equal(countEl.textContent, "已选 1 项");

  // 2. 即使后续点颜色触发完整重绘，也会恢复原来的 scrollTop。
  click(portal, { "data-codex-env-group-color": "#d97706" });
  assert.equal(htmlWrites, 1);
  assert.equal(checkList.scrollTop, 148);
  h.dispose();
});

test("活动视图（小铃铛）与同级项目列表按对话元数据匹配自定义分组和远程主机", () => {
  const { readThreadProjectMeta, classifyThread } = pureFunctions();
  const uuid1 = "019c1111-1111-7111-8111-111111111111";
  const uuid2 = "019c2222-2222-7222-8222-222222222222";
  const uuid3 = "019c3333-3333-7333-8333-333333333333";
  const hostId = "remote-ssh-discovered:cityscapes22";

  // 1. 纯函数：不偷取不同 conversationId 的父层元数据，且识别 scoped threadId 里的远程主机。
  const fiberRow: any = fakeTarget({
    "data-app-action-sidebar-thread-id": `${hostId}:${uuid1}`,
  });
  fiberRow.__reactFiber$test = {
    memoizedProps: {
      conversationId: uuid1,
      hoverCardSource: { projectId: "proj-seg", projectLabel: "seg-train" },
    },
    return: {
      memoizedProps: {
        conversationId: uuid2,
        hoverCardProjectId: "proj-other",
        hoverCardProjectLabel: "不该串味的项目",
      },
      return: null,
    },
  };
  const meta = readThreadProjectMeta(fiberRow);
  assert.deepEqual(meta.projectIds, ["proj-seg"]);
  assert.deepEqual(meta.projectLabels, ["seg-train"]);
  assert.equal(meta.hostId, hostId);
  assert.equal(meta.isRemote, true);
  assert.deepEqual(classifyThread(fiberRow), { kind: "remote", hostId, hostLabel: "cityscapes22" });

  // 2. 完整生命周期：先在项目视图扫描建立 knownProjects 缓存，再切到无项目容器的「查看活动（小铃铛）」视图。
  const h = lifecycleHarness({
    customGroups: [{ id: "g-res", name: "researchs", color: "#dc2626" }],
    projectGroups: { "local:/work/finanai": "g-res", "remote:/gpu/seg-train": "g-res" },
    projectLabels: {
      "local:/work/finanai": { name: "finanai", kind: "local", hostId: "local", hostLabel: null, aliases: ["local:/work/finanai", "/work/finanai"] },
      "remote:/gpu/seg-train": { name: "seg-train", kind: "remote", hostId, hostLabel: "cityscapes22", aliases: ["remote:/gpu/seg-train", "/gpu/seg-train"] },
    },
    knownProjects: [
      { projectKey: "local:/work/finanai", name: "finanai", kind: "local", hostId: "local", hostLabel: null, aliases: ["local:/work/finanai", "/work/finanai"] },
      { projectKey: "local:/work/codex-ext", name: "codex-max-extensions", kind: "local", hostId: "local", hostLabel: null, aliases: ["local:/work/codex-ext", "/work/codex-ext"] },
      { projectKey: "remote:/gpu/seg-train", name: "seg-train", kind: "remote", hostId, hostLabel: "cityscapes22", aliases: ["remote:/gpu/seg-train", "/gpu/seg-train"] },
      { projectKey: "remote:/gpu/eval-box", name: "eval-box", kind: "remote", hostId, hostLabel: "cityscapes22", aliases: ["remote:/gpu/eval-box", "/gpu/eval-box"] },
    ],
    filter: "group:g-res",
  }, { withTopbar: true, withBody: true });

  const makeActivityRow = (key: string, attrs: Record<string, string>, fiberProps: Record<string, any>, listId = "") => {
    const wrapper = {
      attrs: new Map<string, string>([["data-sidebar-archive-key", key]]),
      setAttribute(k: string, v: string) { this.attrs.set(k, v); },
      getAttribute(k: string) { return this.attrs.get(k) ?? null; },
      removeAttribute(k: string) { this.attrs.delete(k); },
      hasAttribute(k: string) { return this.attrs.has(k); },
      querySelector: () => null,
    };
    h.marked.push(wrapper);
    const row: any = fakeTarget(attrs);
    row.closest = (sel: string) => {
      if (sel === "[data-sidebar-archive-key]") return wrapper;
      if (sel === "[data-app-action-sidebar-project-list-id]" && listId) return { getAttribute: () => listId };
      return null;
    };
    row.__reactFiber$test = { memoizedProps: fiberProps, return: null };
    return { row, wrapper };
  };

  // 活动视图：0 个项目容器，4 条对话（1 条按去前缀路径匹配、1 条按 hoverCardProjectLabel 匹配、1 条组外本机、1 条同级 listId 远程组外）
  const rResearchLocal = makeActivityRow("act-1", { "data-app-action-sidebar-thread-id": `local:${uuid1}`, "data-app-action-sidebar-thread-host-id": "local" },
    { conversationId: uuid1, hoverCardProjectId: "/work/finanai" });
  const rResearchRemote = makeActivityRow("act-2", { "data-app-action-sidebar-thread-id": `${hostId}:${uuid2}` },
    { conversationId: uuid2, hoverCardProjectLabel: "seg-train" });
  const rDefaultLocal = makeActivityRow("act-3", { "data-app-action-sidebar-thread-id": `local:${uuid3}`, "data-app-action-sidebar-thread-host-id": "local" },
    { conversationId: uuid3, hoverCardSource: { projectId: "/work/codex-ext" } });
  const rDefaultRemoteSibling = makeActivityRow("act-4", {}, {}, "/gpu/eval-box");

  h.rows.push(rResearchLocal.row, rResearchRemote.row, rDefaultLocal.row, rDefaultRemoteSibling.row);
  h.publish({ ready: true, hosts: { [hostId]: { displayName: "cityscapes22", state: "connected" } } });

  // 自定义分组 researchs：活动视图里只展示属于该分组的 2 条对话（含本机和远程），不显示空态提示条！
  assert.equal(rResearchLocal.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(rResearchRemote.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(rDefaultLocal.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(rDefaultRemoteSibling.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(h.nodesById.has("codex-plus-sidebar-env-empty"), false);

  // 切到默认「本机」：只显示未归入自定义分组的本机对话 rDefaultLocal。
  const root = h.nodesById.get("codex-plus-sidebar-env-switcher");
  const click = (el: any, attrs: Record<string, string>) =>
    el.dispatch("click", { target: fakeTarget(attrs), preventDefault() {}, stopPropagation() {} });
  click(root, { "data-codex-env-toggle": "true" });
  click(h.nodesById.get("codex-plus-sidebar-env-menu-portal"), { "data-codex-env-pick": "local" });
  assert.equal(rDefaultLocal.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(rResearchLocal.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(rResearchRemote.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);

  // 切到默认「远程」：通过项目缓存继承远程归属，显示同级列表远程对话 rDefaultRemoteSibling（未归入自定义分组）。
  click(root, { "data-codex-env-toggle": "true" });
  click(h.nodesById.get("codex-plus-sidebar-env-menu-portal"), { "data-codex-env-pick": "remote" });
  assert.equal(rDefaultRemoteSibling.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(rResearchRemote.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(rDefaultLocal.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);

  // 切到指定 SSH 服务器 cityscapes22：两台属于该服务器的对话都可见（即使其中一条归入自定义分组）。
  click(root, { "data-codex-env-toggle": "true" });
  click(h.nodesById.get("codex-plus-sidebar-env-menu-portal"), { "data-codex-env-pick": `host:${hostId}` });
  assert.equal(rResearchRemote.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(rDefaultRemoteSibling.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(rDefaultLocal.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);

  // 在活动视图点「+ 新建分组」仍能看到缓存的项目列表。
  click(root, { "data-codex-env-toggle": "true" });
  const portal = h.nodesById.get("codex-plus-sidebar-env-menu-portal");
  click(portal, { "data-codex-env-new-group": "true" });
  assert.match(portal.innerHTML, /finanai/);
  assert.match(portal.innerHTML, /codex-max-extensions/);
  h.dispose();
});

test("嵌套项目列表容器不被误藏且活动视图通过深层 Fiber、threadKeys 与多根目录路径精准筛选并收起空日期", () => {
  const { readProjectIdentity, readThreadProjectMeta, resolveThreadProjectKey, buildDynamicCss } = pureFunctions();
  const hostId = "remote-ssh-discovered:cityscapes22";
  const uLocalCollapsed = "019d1111-1111-7111-8111-111111111111";
  const uLocalSubdir = "019d2222-2222-7222-8222-222222222222";
  const uRemoteCollapsed = "019d3333-3333-7333-8333-333333333333";
  const uOtherLocal = "019d4444-4444-7444-8444-444444444444";

  // 0. 动态 CSS：本机/远程/主机首帧规则都排除 project: 容器内部，绝不误杀项目里的对话。
  for (const env of ["local", "remote", `host:${hostId}`]) {
    assert.match(buildDynamicCss(env), /:not\(\[data-sidebar-project-container-id\^="project:"\] \*\)/);
  }

  // 1. 纯函数：识别多根目录 rootPaths / rootPathAliases、去 project: 前缀并采集折叠项目的 group.threadKeys。
  const outerLocalEl: any = fakeTarget({
    "data-sidebar-project-container-id": "project:p-finanai",
    "data-sidebar-project-kind": "local",
  });
  outerLocalEl.querySelector = () => null;
  outerLocalEl.querySelectorAll = () => [];
  outerLocalEl.__reactFiber$test = {
    memoizedProps: {
      group: {
        projectId: "p-finanai",
        projectKind: "local",
        label: "finanai",
        path: "/work/finanai",
        rootPaths: ["/work/finanai", "/work/finanai-extra"],
        rootPathAliases: [{ path: "/work/finanai", alias: "/Volumes/ssd/finanai" }],
        threadKeys: [`local:${uLocalCollapsed}`],
      },
    },
    return: null,
  };
  const ident = readProjectIdentity(outerLocalEl, null);
  assert.equal(ident.projectKey, "p-finanai");
  assert.equal(ident.path, "/work/finanai");
  assert.deepEqual(ident.threadKeys, [`local:${uLocalCollapsed}`]);
  assert.equal(ident.aliases.includes("/work/finanai-extra"), true);
  assert.equal(ident.aliases.includes("/Volumes/ssd/finanai"), true);

  // 2. 纯函数：30 层 Radix 包装之上的 Z.E / e5 / mO 仍能读到 displayCwd、threadSummary.cwd 与 hostId，
  //    且原生 sidebar-section: 不被误判为 inProjectContainer。
  let deepChain: any = {
    memoizedProps: {
      conversationId: uLocalSubdir,
      sidebarThreadKey: `local:${uLocalSubdir}`,
      hostId: "local",
      displayCwd: "/work/finanai-extra/packages/model",
      threadSummary: { conversationId: uLocalSubdir, cwd: "/work/finanai-extra/packages/model", hostId: "local" },
    },
    return: null,
  };
  for (let i = 0; i < 30; i += 1) {
    deepChain = { memoizedProps: { "data-radix-wrapper": i }, return: deepChain };
  }
  const deepRow: any = fakeTarget({
    "data-app-action-sidebar-thread-row": "",
    "data-app-action-sidebar-thread-id": `local:${uLocalSubdir}`,
    "data-app-action-sidebar-thread-host-id": "local",
    "data-app-action-sidebar-thread-kind": "local",
  });
  deepRow.closest = (sel: string) => sel === "[data-sidebar-project-container-id]"
    ? fakeTarget({ "data-sidebar-project-container-id": "sidebar-section:custom-1" })
    : null;
  deepRow.__reactFiber$test = deepChain;
  const deepMeta = readThreadProjectMeta(deepRow);
  assert.equal(deepMeta.inProjectContainer, false);
  assert.equal(deepMeta.cwds.includes("/work/finanai-extra/packages/model"), true);
  assert.equal(deepMeta.threadKeys.includes(uLocalSubdir), true);

  // 最长前缀路径匹配应区分本机与远程同名路径 /app。
  const lookup = {
    threadProjectMap: {},
    projectsByAlias: new Map(),
    projectPaths: [
      { projectKey: "p-local-app", path: "/app", kind: "local", hostId: "local" },
      { projectKey: "p-remote-app", path: "/app", kind: "remote", hostId },
    ],
    projectsByName: new Map(),
  };
  assert.equal(
    resolveThreadProjectKey({ threadKeys: [], projectIds: [], cwds: ["/app/sub"], projectLabels: [], hostId, isRemote: true }, lookup),
    "p-remote-app",
  );
  assert.equal(
    resolveThreadProjectKey({ threadKeys: [], projectIds: [], cwds: ["/app/sub"], projectLabels: [], hostId: "local", isRemote: false }, lookup),
    "p-local-app",
  );

  // 3. 完整生命周期：先在项目视图扫描嵌套 pr + uH.O 容器，确认内层对话列表不被误藏且 threadKeys 入缓存。
  const h = lifecycleHarness({
    customGroups: [{ id: "g-res", name: "researchs", color: "#dc2626" }],
    projectGroups: { "p-finanai": "g-res", "p-seg": "g-res" },
    filter: "group:g-res",
  }, { withTopbar: true, withBody: true });

  const makeNestedProject = (id: string, name: string, kind: "local" | "remote", path: string, threadKeys: string[], host?: string) => {
    const outerWrapper = {
      attrs: new Map<string, string>([["data-sidebar-archive-key", `archive:${id}`]]),
      setAttribute(k: string, v: string) { this.attrs.set(k, v); },
      getAttribute(k: string) { return this.attrs.get(k) ?? null; },
      removeAttribute(k: string) { this.attrs.delete(k); },
      hasAttribute(k: string) { return this.attrs.has(k); },
    };
    const outerNode: any = fakeTarget({
      "data-sidebar-project-container-id": `project:${id}`,
      "data-sidebar-project-kind": kind,
    });
    outerNode.__reactFiber$test = {
      memoizedProps: {
        group: kind === "remote"
          ? { projectId: id, projectKind: "remote", hostId: host, hostDisplayName: "cityscapes22", label: name, path, threadKeys }
          : { projectId: id, projectKind: "local", label: name, path, rootPaths: [path, `${path}-extra`], threadKeys },
      },
      return: null,
    };
    outerNode.querySelector = () => null;
    outerNode.querySelectorAll = () => [];
    outerNode.closest = (sel: string) => sel === "[data-sidebar-archive-key]" ? outerWrapper : null;

    // 模拟真实 Codex 内部 uH.O 重复带 data-sidebar-project-container-id="project:<id>" 且没有 group fiber！
    const innerListNode: any = fakeTarget({
      "data-sidebar-project-container-id": `project:${id}`,
      "data-sidebar-project-kind": kind,
    });
    innerListNode.parentElement = { closest: () => outerNode };
    innerListNode.attrs = new Map<string, string>();
    innerListNode.setAttribute = function (k: string, v: string) { this.attrs.set(k, v); };
    innerListNode.getAttribute = function (k: string) { return this.attrs.get(k) ?? null; };
    innerListNode.removeAttribute = function (k: string) { this.attrs.delete(k); };
    innerListNode.hasAttribute = function (k: string) { return this.attrs.has(k); };
    innerListNode.closest = () => null;
    h.marked.push(outerWrapper, innerListNode);
    return { outerWrapper, outerNode, innerListNode };
  };

  const pFinanai = makeNestedProject("p-finanai", "finanai", "local", "/work/finanai", [`local:${uLocalCollapsed}`]);
  const pSeg = makeNestedProject("p-seg", "seg-train", "remote", "/gpu/seg-train", [`local:${uRemoteCollapsed}`], hostId);
  const pOther = makeNestedProject("p-other", "codex-ext", "local", "/work/codex-ext", [`local:${uOtherLocal}`]);
  h.projects.push(pFinanai.outerNode, pFinanai.innerListNode, pSeg.outerNode, pSeg.innerListNode, pOther.outerNode, pOther.innerListNode);
  h.publish({ ready: true, hosts: { [hostId]: { displayName: "cityscapes22", state: "connected" } } });

  // 外层按分组显隐；内层 uH.O 对话列表容器绝不能被隐藏！
  assert.equal(pFinanai.outerWrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(pFinanai.innerListNode.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(pSeg.outerWrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(pSeg.innerListNode.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(pOther.outerWrapper.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(pOther.innerListNode.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(h.storage.get("threadProjectMap")[uLocalCollapsed], "p-finanai");
  assert.equal(h.storage.get("threadProjectMap")[uRemoteCollapsed], "p-seg");

  // 4. 切换到「查看活动（小铃铛）」：清空 projects，注入 3 个活动分区（优先事项带筛选按钮、昨天混合、星期日全不匹配）。
  h.projects.length = 0;
  const makeStatefulNode = (attrs: Record<string, string> = {}) => {
    const map = new Map<string, string>(Object.entries(attrs));
    const node: any = {
      attrs: map,
      parentElement: null,
      nextElementSibling: null,
      setAttribute(k: string, v: string) { map.set(k, v); },
      getAttribute(k: string) { return map.get(k) ?? null; },
      removeAttribute(k: string) { map.delete(k); },
      hasAttribute(k: string) { return map.has(k); },
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    h.marked.push(node);
    return node;
  };
  const makeActivityRow = (key: string, attrs: Record<string, string>, deepProps: Record<string, any>) => {
    const wrapper = makeStatefulNode({ "data-sidebar-archive-key": key });
    const row: any = fakeTarget(attrs);
    row.closest = (sel: string) => sel === "[data-sidebar-archive-key]" ? wrapper : null;
    let chain: any = { memoizedProps: deepProps, return: null };
    for (let i = 0; i < 26; i += 1) chain = { memoizedProps: {}, return: chain };
    row.__reactFiber$test = chain;
    return { row, wrapper };
  };
  const makeSection = (listId: string, rows: any[], withMenuButton: boolean) => {
    const section = makeStatefulNode();
    const spacer = makeStatefulNode({ "aria-hidden": "true" });
    const heading = makeStatefulNode({ "data-sidebar-sticky-heading": "true" });
    heading.querySelector = (sel: string) => (withMenuButton && sel.includes("aria-haspopup")) ? {} : null;
    section.querySelector = (sel: string) => sel.includes("data-sidebar-sticky-heading") ? heading : null;
    section.nextElementSibling = spacer;
    const listEl: any = {
      parentElement: { parentElement: { parentElement: section } },
      querySelectorAll: (sel: string) => sel === "[data-sidebar-archive-key]" ? rows.map((r) => r.wrapper) : [],
    };
    h.activityLists.push(listEl);
    return { section, spacer, listEl };
  };

  // 优先事项里只有组外对话，但带筛选按钮 -> 保留标题区！
  const rPrioOther = makeActivityRow("k-prio-other", {
    "data-app-action-sidebar-thread-id": `local:${uOtherLocal}`,
    "data-app-action-sidebar-thread-host-id": "local",
    "data-app-action-sidebar-thread-kind": "local",
  }, { conversationId: uOtherLocal, displayCwd: "/work/codex-ext" });
  // 昨天含 3 条：1 条靠 threadKeys 命中本机折叠项目、1 条靠多根目录 displayCwd 命中、1 条靠 threadKeys 命中远程 SSH！
  const rYestCollapsed = makeActivityRow("k-yest-1", {
    "data-app-action-sidebar-thread-id": `local:${uLocalCollapsed}`,
    "data-app-action-sidebar-thread-host-id": "local",
    "data-app-action-sidebar-thread-kind": "local",
  }, { conversationId: uLocalCollapsed });
  const rYestSubdir = makeActivityRow("k-yest-2", {
    "data-app-action-sidebar-thread-id": `local:${uLocalSubdir}`,
    "data-app-action-sidebar-thread-host-id": "local",
    "data-app-action-sidebar-thread-kind": "local",
  }, { conversationId: uLocalSubdir, displayCwd: "/work/finanai-extra/train" });
  const rYestRemote = makeActivityRow("k-yest-3", {
    "data-app-action-sidebar-thread-id": `local:${uRemoteCollapsed}`,
    "data-app-action-sidebar-thread-host-id": hostId,
    "data-app-action-sidebar-thread-kind": "local",
  }, { conversationId: uRemoteCollapsed, hostId });
  // 星期日全是组外对话且无筛选按钮 -> 整块日期标题和尾部间隔自动收起！
  const rSunOther = makeActivityRow("k-sun-1", {
    "data-app-action-sidebar-thread-id": `local:${uOtherLocal}`,
    "data-app-action-sidebar-thread-host-id": "local",
    "data-app-action-sidebar-thread-kind": "local",
  }, { conversationId: uOtherLocal, displayCwd: "/work/codex-ext" });

  const secPriority = makeSection("activity:codex:priority", [rPrioOther], true);
  const secYesterday = makeSection("activity:codex:yesterday:1", [rYestCollapsed, rYestSubdir, rYestRemote], false);
  const secSunday = makeSection("activity:codex:weekday:2", [rSunOther], false);
  h.rows.push(rPrioOther.row, rYestCollapsed.row, rYestSubdir.row, rYestRemote.row, rSunOther.row);
  h.scans.forEach((scan) => scan());

  assert.equal(rYestCollapsed.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(rYestSubdir.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(rYestRemote.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(rPrioOther.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(rSunOther.wrapper.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(secPriority.section.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(secYesterday.section.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(secSunday.section.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(secSunday.spacer.hasAttribute("data-codex-plus-env-hidden"), true);
  assert.equal(h.nodesById.has("codex-plus-sidebar-env-empty"), false);

  // 切回「全部环境」：所有行和之前收起的「星期日」分区及间隔全部恢复显示。
  const root = h.nodesById.get("codex-plus-sidebar-env-switcher");
  root.dispatch("click", { target: fakeTarget({ "data-codex-env-toggle": "true" }), preventDefault() {}, stopPropagation() {} });
  h.nodesById.get("codex-plus-sidebar-env-menu-portal").dispatch("click", {
    target: fakeTarget({ "data-codex-env-pick": "all" }),
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(secSunday.section.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(secSunday.spacer.hasAttribute("data-codex-plus-env-hidden"), false);
  assert.equal(rSunOther.wrapper.hasAttribute("data-codex-plus-env-hidden"), false);
  h.dispose();
});

const gpuA = "remote-ssh-discovered:gpu-a";
const gpuB = "remote-ssh-discovered:gpu-b";
const uuidOf = (n: number) => `019e0000-0000-7000-8000-${String(n).padStart(12, "0")}`;

function groupedSidebar(storage: Record<string, any>) {
  const h = lifecycleHarness({ customGroups: [{ id: "g", name: "分组", color: "#dc2626" }], ...storage }, { withTopbar: true, withBody: true });
  const wrapperOf = (key: string) => {
    const wrapper: any = {
      attrs: new Map<string, string>([["data-sidebar-archive-key", key]]),
      setAttribute(k: string, v: string) { this.attrs.set(k, v); },
      getAttribute(k: string) { return this.attrs.get(k) ?? null; },
      removeAttribute(k: string) { this.attrs.delete(k); },
      hasAttribute(k: string) { return this.attrs.has(k); },
      querySelector: () => null,
    };
    h.marked.push(wrapper);
    return wrapper;
  };
  return {
    h,
    addThread(n: number, host: string, props: Record<string, any> = {}, { section = "", parentProps = null as any } = {}) {
      const wrapper = wrapperOf(`t-${n}`);
      const row: any = fakeTarget({
        "data-app-action-sidebar-thread-id": `local:${uuidOf(n)}`,
        ...(host ? { "data-app-action-sidebar-thread-host-id": host } : {}),
      });
      row.closest = (sel: string) => {
        if (sel === "[data-sidebar-archive-key]") return wrapper;
        if (sel === "[data-sidebar-project-container-id]" && section) return fakeTarget({ "data-sidebar-project-container-id": section });
        return null;
      };
      row.__reactFiber$test = {
        memoizedProps: { threadKey: `local:${uuidOf(n)}`, ...props },
        return: parentProps ? { memoizedProps: parentProps, return: null } : null,
      };
      h.rows.push(row);
      return { visible: () => !wrapper.hasAttribute("data-codex-plus-env-hidden") };
    },
    addProject(id: string, path: string, threadKeys: string[]) {
      const wrapper = wrapperOf(`p-${id}`);
      const node: any = fakeTarget({ "data-sidebar-project-container-id": `project:${id}`, "data-sidebar-project-kind": "local" });
      node.querySelector = () => null;
      node.querySelectorAll = () => [];
      node.closest = (sel: string) => sel === "[data-sidebar-archive-key]" ? wrapper : null;
      const group = { projectId: id, projectKind: "local", label: id, path, threadKeys };
      node.__reactFiber$test = { memoizedProps: { group }, return: null };
      h.projects.push(node);
      return group;
    },
    pick(env: string) {
      const click = (el: any, attrs: Record<string, string>) =>
        el.dispatch("click", { target: fakeTarget(attrs), preventDefault() {}, stopPropagation() {} });
      click(h.nodesById.get("codex-plus-sidebar-env-switcher"), { "data-codex-env-toggle": "true" });
      click(h.nodesById.get("codex-plus-sidebar-env-menu-portal"), { "data-codex-env-pick": env });
    },
    scan() { [...h.scans].forEach((fn) => fn()); },
    connect() {
      h.publish({ ready: true, hosts: { [gpuA]: { displayName: "gpu-a", state: "connected" }, [gpuB]: { displayName: "gpu-b", state: "connected" } } });
    },
  };
}

test("两台服务器的项目路径和名称相同时，对话只归到所在服务器的分组", () => {
  const path = "/root/autodl-tmp";
  const project = (key: string, kind: string, hostId: string) => ({ projectKey: key, name: "autodl-tmp", kind, hostId, path, aliases: [key, path] });
  const s = groupedSidebar({
    projectGroups: { "proj-a": "g" },
    knownProjects: [project("proj-a", "remote", gpuA), project("proj-b", "remote", gpuB), project("proj-local", "local", "local")],
    filter: "group:g",
  });
  const onA = s.addThread(1, gpuA, { displayCwd: path });
  const onB = s.addThread(2, gpuB, { displayCwd: path });
  const onLocal = s.addThread(3, "local", { displayCwd: path });
  const namedA = s.addThread(4, gpuA, { hoverCardProjectLabel: "autodl-tmp" });
  const namedB = s.addThread(5, gpuB, { hoverCardProjectLabel: "autodl-tmp" });
  s.connect();
  assert.deepEqual([onA, onB, onLocal, namedA, namedB].map((t) => t.visible()), [true, false, false, true, false]);

  s.pick(`host:${gpuB}`);
  assert.deepEqual([onA, onB, onLocal, namedA, namedB].map((t) => t.visible()), [false, true, false, false, true]);
  s.h.dispose();

  // B 的项目还没被扫描到时，也不能借同名同路径混进 A 的分组。
  const onlyA = groupedSidebar({ projectGroups: { "proj-a": "g" }, knownProjects: [project("proj-a", "remote", gpuA)], filter: "group:g" });
  const stranger = onlyA.addThread(6, gpuB, { displayCwd: path, hoverCardProjectLabel: "autodl-tmp" });
  onlyA.connect();
  assert.equal(stranger.visible(), false);
  onlyA.h.dispose();
});

test("对话移出已分组项目后回到本机，置顶和分区里的对话仍属于原项目", () => {
  const s = groupedSidebar({
    projectGroups: { "proj-l": "g" },
    threadProjectMap: { [uuidOf(1)]: "proj-l", [uuidOf(2)]: "proj-l", [uuidOf(3)]: "proj-l" },
    filter: "local",
  });
  const group = s.addProject("proj-l", "/work/l", [`local:${uuidOf(9)}`]);
  // 移出后工作目录往往不变，不能再按路径归回去。
  const movedOut = s.addThread(1, "local", { displayCwd: "/work/l" }, { section: "chats" });
  const pinned = s.addThread(2, "local", { displayCwd: "/work/l" }, { section: "pinned" });
  const inSection = s.addThread(3, "local", { displayCwd: "/work/l" }, { section: "sidebar-section:s1" });
  s.connect();
  assert.deepEqual([movedOut, pinned, inSection].map((t) => t.visible()), [true, false, false]);

  // 活动视图没有项目列表，仍记得它已移出。
  const [project] = s.h.projects.splice(0);
  s.h.rows.length = 0;
  const inActivity = s.addThread(1, "local", { displayCwd: "/work/l" });
  s.scan();
  assert.equal(inActivity.visible(), true);

  // 重新移入项目后恢复归属。
  s.h.projects.push(project);
  group.threadKeys.push(`local:${uuidOf(1)}`);
  s.scan();
  assert.equal(inActivity.visible(), false);
  assert.equal(s.h.storage.get("threadProjectMap")[uuidOf(1)], "proj-l");
  s.h.dispose();
});

test("项目对话超过缓存上限时，内容不变就不重复写入存储", () => {
  const s = groupedSidebar({ threadProjectMap: { [uuidOf(9001)]: "proj-old" } });
  const group = s.addProject("proj-big", "/work/big", Array.from({ length: 2100 }, (_, i) => `local:${uuidOf(i)}`));
  s.connect();
  const writes = () => s.h.settingsWrites.filter(([key]) => key === "threadProjectMap").length;
  const before = writes();
  for (let i = 0; i < 5; i += 1) s.scan();
  assert.equal(writes(), before);
  assert.equal(Object.keys(s.h.storage.get("threadProjectMap")).length, 2000);

  group.threadKeys.unshift(`local:${uuidOf(5000)}`);
  s.scan();
  assert.equal(writes(), before + 1);
  assert.equal(s.h.storage.get("threadProjectMap")[uuidOf(5000)], "proj-big");
  s.h.dispose();
});

test("拼音组字时按 Esc 只取消组字，不关闭分组编辑页", () => {
  const s = groupedSidebar({});
  s.connect();
  const click = (el: any, attrs: Record<string, string>) =>
    el.dispatch("click", { target: fakeTarget(attrs), preventDefault() {}, stopPropagation() {} });
  click(s.h.nodesById.get("codex-plus-sidebar-env-switcher"), { "data-codex-env-toggle": "true" });
  const portal = s.h.nodesById.get("codex-plus-sidebar-env-menu-portal");
  click(portal, { "data-codex-env-new-group": "true" });
  let stopped = 0;
  const pressEscape = (isComposing: boolean) =>
    s.h.listeners.get("keydown")!.forEach((fn) => fn({ key: "Escape", isComposing, stopPropagation() { stopped += 1; } }));
  pressEscape(true);
  assert.match(portal.innerHTML, /data-codex-env-group-save/);
  assert.equal(stopped, 1, "组字时也不能让 Esc 传给 Codex");
  pressEscape(false);
  assert.doesNotMatch(portal.innerHTML, /data-codex-env-group-save/);
  s.h.dispose();
});

test("外层组件带有远程主机时，本机对话仍算本机", () => {
  const s = groupedSidebar({ filter: "local" });
  const local = s.addThread(1, "local", {}, { parentProps: { hostId: gpuA, projectKind: "remote" } });
  const unlabeled = s.addThread(2, "", {}, { parentProps: { hostId: gpuA, projectKind: "remote" } });
  // 行上没写主机时，仍可从对话自己的组件读取。
  const ownHost = s.addThread(3, "", { hostId: gpuA });
  s.connect();
  assert.deepEqual([local, unlabeled, ownHost].map((t) => t.visible()), [true, true, false]);
  s.h.dispose();
});
