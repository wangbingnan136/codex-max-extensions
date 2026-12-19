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
  const scroll = { querySelectorAll: (selector: string) => {
    if (selector.startsWith("[data-sidebar-project-container-id]")) return projects;
    if (selector === "[data-app-action-sidebar-thread-row]") return rows;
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
    storage, marked, topRow, header, body, load, projects, rows,
    dispose() { disposers.splice(0).reverse().forEach((fn) => fn()); },
    publish(next: any) { snapshot = next; [...connectionListeners].forEach((fn) => fn(snapshot)); },
    openSettings: () => settingsOpened,
  };
}

test("方案3顶栏零占位胶囊、无框顶层搜索下拉、隐藏偏好与卸载清理均只依赖公开接口", () => {
  assert.equal(manifest.id, "sidebar-env-filter");
  assert.equal(manifest.version, "1.2.5");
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
