import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("../extensions/sidebar-env-filter/main.js", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../extensions/sidebar-env-filter/codexpp.json", import.meta.url), "utf8"));

function pureFunctions() {
  return new Function(`${source.match(/  function codexPlusSidebarEnvShortHost[\s\S]*?(?=\n  function codexPlusSidebarEnvFilterExtension)/)?.[0]}
    return { classifyProject: classifyCodexSidebarProject, classifyThread: classifyCodexSidebarThread,
      matches: codexPlusSidebarEnvMatches, normalize: normalizeCodexPlusSidebarEnv, hostGone: codexPlusSidebarEnvHostGone };`)();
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

function lifecycleHarness(filter = "all") {
  const attributes = new Map<any, Map<string, string>>();
  const listeners = new Map<string, Set<Function>>();
  const eventListeners = new Map<string, Set<Function>>();
  const scans = new Set<Function>();
  const connectionListeners = new Set<Function>();
  const disposers: Function[] = [];
  const settingsReads: Array<[string, string]> = [];
  const settingsWrites: Array<[string, string]> = [];
  let settingsOpened = 0;
  let snapshot: any = { hosts: {} };
  const node = (id?: string) => ({
    id, attrs: new Map<string, string>(), parentElement: null, innerHTML: "", isConnected: true,
    setAttribute(key: string, value: string) { this.attrs.set(key, value); attributes.set(this, this.attrs); },
    getAttribute(key: string) { return this.attrs.get(key) ?? null; },
    removeAttribute(key: string) { this.attrs.delete(key); },
    hasAttribute(key: string) { return this.attrs.has(key); },
    addEventListener() {}, remove() { this.isConnected = false; if (this.id) { roots.delete(this.id); styles.delete(this.id); } },
    querySelector() { return null; },
  });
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
    documentElement: { appendChild(style: any) { styles.set(style.id, style); } },
    createElement: () => node(), getElementById: (id: string) => roots.get(id) || styles.get(id) || null,
    querySelector: (selector: string) => selector === "[data-sidebar-navigation-root]" ? navRoot : null,
    querySelectorAll: (selector: string) => marked.filter((item) => item.hasAttribute(selector.slice(1, -1))),
    addEventListener(type: string, fn: Function) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type)!.add(fn); },
    removeEventListener(type: string, fn: Function) { listeners.get(type)?.delete(fn); },
  };
  const styles = new Map<string, any>();
  const storage = new Map([["filter", filter]]);
  const ctx = {
    enhancementsEnabled: true,
    storage: { get(key: string, fallback: string) { settingsReads.push([key, fallback]); return storage.get(key) ?? fallback; },
      set(key: string, value: string) { settingsWrites.push([key, value]); storage.set(key, value); } },
    connections: { snapshot: () => snapshot, subscribe(fn: Function) { connectionListeners.add(fn); return () => connectionListeners.delete(fn); },
      openSettings() { settingsOpened += 1; } },
    onScan(fn: Function) { scans.add(fn); return () => scans.delete(fn); },
    on(type: string, fn: Function) { if (!eventListeners.has(type)) eventListeners.set(type, new Set()); eventListeners.get(type)!.add(fn);
      return () => eventListeners.get(type)?.delete(fn); },
    effect(fn: Function) { const dispose = fn(); if (dispose) disposers.push(dispose); },
  };
  const load = () => new Function("codexPlus", "document", `${source}\nreturn { normalizeCodexPlusSidebarEnv };`)(
    { extension: (fn: Function) => fn(ctx) }, document);
  load();
  return { ctx, roots, styles, scans, listeners, eventListeners, connectionListeners, disposers, settingsReads, settingsWrites,
    marked, load, dispose() { disposers.splice(0).reverse().forEach((fn) => fn()); },
    publish(next: any) { snapshot = next; [...connectionListeners].forEach((fn) => fn(snapshot)); },
    openSettings: () => settingsOpened };
}

test("真实包启停、目录更新、清理与重装均只依赖公开接口", () => {
  assert.equal(manifest.id, "sidebar-env-filter");
  assert.equal(manifest.version, "1.0.0");
  assert.equal(manifest.engines.codexpp, 1);
  assert.deepEqual(manifest.permissions.routes, ["/connections/catalog"]);
  const h = lifecycleHarness("remote");
  assert.deepEqual(h.settingsReads, [["filter", "all"]]);
  assert.equal(h.roots.get("codex-plus-sidebar-env-switcher").getAttribute("data-codex-plus-ext"), "sidebar-env-filter");
  assert.equal(h.styles.get("codex-plus-sidebar-env-filter-style").getAttribute("data-codex-plus-ext"), "sidebar-env-filter");
  assert.match(h.roots.get("codex-plus-sidebar-env-switcher").innerHTML, /全部远程/);
  h.marked[0].setAttribute("data-codex-plus-env-hidden", "true");
  h.publish({ hosts: { "remote-ssh:alpha": { displayName: "alpha", state: "connected", autoConnect: true, failures: 0 } } });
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
