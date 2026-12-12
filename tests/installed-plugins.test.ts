import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const packageDir = path.resolve(import.meta.dirname, "../extensions/installed-plugins");
const manifest = JSON.parse(readFileSync(path.join(packageDir, "codexpp.json"), "utf8"));
const source = readFileSync(path.join(packageDir, "main.js"), "utf8");

type Listener = (event?: any) => void;
type FakeNode = {
  tagName: string;
  attributes: Map<string, string>;
  children: FakeNode[];
  parentElement: FakeNode | null;
  style: Record<string, any>;
  listeners: Map<string, Listener[]>;
  classList: { add(name: string): void; remove(name: string): void };
  className: string;
  textContent: string;
  innerHTML: string;
  value: string;
  type: string;
  disabled: boolean;
  id: string;
  isConnected: boolean;
  firstElementChild: FakeNode | null;
  setAttribute(name: string, value: unknown): void;
  getAttribute(name: string): string | null;
  removeAttribute(name: string): void;
  hasAttribute(name: string): boolean;
  appendChild(child: FakeNode): FakeNode;
  append(...children: FakeNode[]): void;
  querySelector(selector: string): FakeNode | null;
  querySelectorAll(selector: string): FakeNode[];
  closest(selector: string): FakeNode | null;
  addEventListener(type: string, listener: Listener): void;
  removeEventListener(type: string, listener: Listener): void;
  dispatch(type: string, event?: any): void;
  click(): void;
  cloneNode(): FakeNode;
  replaceWith(next: FakeNode): void;
  remove(): void;
  focus(): void;
  getBoundingClientRect(): { width: number; height: number };
  setSelectionRange(start: number, end: number): void;
};

function descendants(node: FakeNode): FakeNode[] {
  return node.children.flatMap((child) => [child, ...descendants(child)]);
}

function matchesSimple(node: FakeNode, selector: string): boolean {
  let rest = selector.trim();
  if (!rest) return false;
  for (const match of rest.matchAll(/\[([\w-]+)(?:=(["'])(.*?)\2)?\]/g)) {
    const actual = node.getAttribute(match[1]);
    if (actual === null || (match[3] !== undefined && actual !== match[3])) return false;
  }
  rest = rest.replace(/\[[\w-]+(?:=(["']).*?\1)?\]/g, "");
  for (const match of rest.matchAll(/\.([\w-]+)/g)) {
    if (!node.className.split(/\s+/).includes(match[1])) return false;
  }
  rest = rest.replace(/\.[\w-]+/g, "").trim();
  if (rest.startsWith("#")) return node.id === rest.slice(1);
  return !rest || node.tagName === rest.toUpperCase();
}

function matches(node: FakeNode, selector: string): boolean {
  return selector.split(",").some((part) => matchesSimple(node, part.trim()));
}

function makeNode(tag: string, attrs: Record<string, string> = {}, text = ""): FakeNode {
  const listeners = new Map<string, Listener[]>();
  let ownText = text;
  const node: FakeNode = {
    tagName: tag.toUpperCase(),
    attributes: new Map(Object.entries(attrs)),
    children: [],
    parentElement: null,
    style: {},
    listeners,
    className: attrs.class || "",
    textContent: text,
    innerHTML: "",
    value: "",
    type: "",
    disabled: false,
    id: attrs.id || "",
    isConnected: true,
    get firstElementChild() {
      return this.children[0] || null;
    },
    setAttribute(name, value) {
      this.attributes.set(name, String(value));
      if (name === "class") this.className = String(value);
      if (name === "id") this.id = String(value);
    },
    getAttribute(name) {
      return this.attributes.get(name) ?? null;
    },
    removeAttribute(name) {
      this.attributes.delete(name);
      if (name === "id") this.id = "";
    },
    hasAttribute(name) {
      return this.attributes.has(name);
    },
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    },
    append(...children) {
      children.forEach((child) => this.appendChild(child));
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    querySelectorAll(selector) {
      return descendants(this).filter((candidate) => matches(candidate, selector));
    },
    closest(selector) {
      for (let current: FakeNode | null = this; current; current = current.parentElement) {
        if (matches(current, selector)) return current;
      }
      return null;
    },
    addEventListener(type, listener) {
      const list = listeners.get(type) || [];
      list.push(listener);
      listeners.set(type, list);
    },
    removeEventListener(type, listener) {
      listeners.set(type, (listeners.get(type) || []).filter((item) => item !== listener));
    },
    dispatch(type, event = {}) {
      for (const listener of [...(listeners.get(type) || [])]) listener(event);
    },
    click() {
      this.dispatch("click", { currentTarget: this });
    },
    cloneNode() {
      const clone = makeNode(tag, Object.fromEntries(this.attributes), this.textContent);
      clone.className = this.className;
      clone.value = this.value;
      clone.type = this.type;
      clone.innerHTML = this.innerHTML;
      this.children.forEach((child) => clone.appendChild(child.cloneNode()));
      return clone;
    },
    replaceWith(next) {
      const parent = this.parentElement;
      if (!parent) return;
      const index = parent.children.indexOf(this);
      if (index < 0) return;
      next.parentElement = parent;
      parent.children[index] = next;
      this.parentElement = null;
    },
    remove() {
      const parent = this.parentElement;
      if (!parent) return;
      parent.children = parent.children.filter((child) => child !== this);
      this.parentElement = null;
    },
    focus() {},
    getBoundingClientRect() {
      return { width: 10, height: 10 };
    },
    setSelectionRange() {},
  };
  Object.defineProperty(node, "textContent", {
    configurable: true,
    get() {
      return this.children.length ? this.children.map((child: FakeNode) => child.textContent).join("") : ownText;
    },
    set(value: unknown) {
      ownText = String(value ?? "");
      this.children = [];
    },
  });
  Object.defineProperty(node, "classList", {
    value: {
      add(name: string) {
        const classes = new Set(node.className.split(/\s+/).filter(Boolean));
        classes.add(name);
        node.className = [...classes].join(" ");
      },
      remove(name: string) {
        node.className = node.className.split(/\s+/).filter((item) => item && item !== name).join(" ");
      },
    },
  });
  return node;
}

function createDocument() {
  const html = makeNode("html", { lang: "zh-CN" });
  const head = html.appendChild(makeNode("head"));
  const body = html.appendChild(makeNode("body"));
  const documentListeners = new Map<string, Listener[]>();
  const document = {
    documentElement: html,
    head,
    body,
    createElement: (tag: string) => makeNode(tag),
    createRange: () => ({ selectNodeContents() {}, collapse() {} }),
    getElementById(id: string) {
      return [head, ...descendants(head), body, ...descendants(body)].find((node) => node.id === id) || null;
    },
    querySelectorAll(selector: string) {
      return [head, body, ...descendants(body)].filter((node) => matches(node, selector));
    },
    addEventListener(type: string, listener: Listener) {
      const list = documentListeners.get(type) || [];
      list.push(listener);
      documentListeners.set(type, list);
    },
    removeEventListener(type: string, listener: Listener) {
      documentListeners.set(type, (documentListeners.get(type) || []).filter((item) => item !== listener));
    },
    dispatch(type: string, event: any) {
      for (const listener of [...(documentListeners.get(type) || [])]) listener(event);
    },
    listenerCount() {
      return [...documentListeners.values()].reduce((count, list) => count + list.length, 0);
    },
  };
  return { html, head, body, document };
}

function loadPackage(document: any, window: any = {}, navigator: any = { language: "zh-CN" }) {
  const context = vm.createContext({
    codexPlus: { extension() {} },
    document,
    window,
    navigator,
    encodeURIComponent,
    Map,
    Set,
    Promise,
    String,
    Number,
    Array,
    Object,
  });
  vm.runInContext(source, context);
  return context;
}

test("manifest exposes installed-plugins v1.0.0 and exactly the three public routes", () => {
  assert.equal(manifest.id, "installed-plugins");
  assert.equal(manifest.version, "1.0.0");
  assert.deepEqual(manifest.renderer, ["main.js"]);
  assert.deepEqual(manifest.permissions.routes, [
    "/plugins/read",
    "/plugins/installed",
    "/user-scripts/list",
  ]);
});

test("installed plugins include disabled and custom sources, dedupe IDs, and exclude catalog-only entries", () => {
  const { document } = createDocument();
  const api = loadPackage(document);
  const installed = {
    id: "docs@openai-bundled",
    name: "docs",
    installed: true,
    enabled: false,
    interface: {
      displayName: "Documents",
      category: "Productivity",
      brandColor: "#2563EB",
    },
  };
  const badColor = {
    id: "x@my-market",
    name: "x",
    installed: true,
    enabled: true,
    interface: { brandColor: "red;background:url(evil)" },
  };
  const result = api.codexMaxInstalledPlugins(
    {
      marketplaces: [
        { name: "openai-bundled", plugins: [installed, installed, { id: "ghost", name: "ghost", installed: false }] },
        { name: "my-market", plugins: [badColor] },
      ],
    },
    {
      enabled: true,
      scripts: [
        { key: "user:tool", name: "tool", source: "user", enabled: true },
        { key: "builtin:session-delete", name: "Delete", source: "builtin" },
      ],
    },
  );
  assert.equal(result.length, 3);
  const docs = result.find((item: any) => item.name === "docs");
  assert.equal(docs.group, "official");
  assert.equal(docs.enabled, false);
  assert.equal(docs.category, "Productivity");
  assert.equal(docs.brandColor, "#2563EB");
  assert.match(api.codexMaxPluginIconHtml(docs, true), /<svg[^>]*>.*<\/svg>/);
  assert.match(api.codexMaxPluginIconHtml(docs, false), /--cmp-c:#2563EB/);
  const custom = result.find((item: any) => item.name === "x");
  assert.equal(custom.group, "custom");
  assert.equal(custom.brandColor, "");
  assert.equal(result.find((item: any) => item.name === "tool").group, "extensions");
});

test("plugin tile opens the right host, closes from native tabs, and unload leaves no DOM, style, or listeners", () => {
  const { head, body, document } = createDocument();
  const legacyLauncher = body.appendChild(makeNode("div", { "data-codex-max-plugin-launcher": "" }));
  const tabPanel = body.appendChild(makeNode("div", { "data-app-shell-tab-panel-controller": "right" }));
  const scrollRoot = tabPanel.appendChild(makeNode("div", { "data-new-tab-scroll-root": "true" }));
  const grid = scrollRoot.appendChild(makeNode("div"));
  for (const label of ["文件", "终端", "变更"]) {
    const button = grid.appendChild(makeNode("button", { class: "rounded-2xl", "data-state": "closed" }));
    const inner = button.appendChild(makeNode("div"));
    inner.appendChild(makeNode("span")).appendChild(makeNode("svg", { class: "Icon-X4VkKC" }));
    inner.appendChild(makeNode("span", { "data-tooltip-enablement-target": "true" }, label));
  }

  const window: any = {};
  const context = loadPackage(document, window);
  let opened: any = null;
  context.codexMaxRenderPlugins = (panel: any, _ctx: any, _editor: any, close: () => void, _editors: any, showClose: boolean) => {
    opened = { host: panel.parentElement, close, showClose };
    return () => {};
  };

  const disposers: Array<() => void> = [];
  const unsubscribers: Array<() => void> = [];
  let scanDispose = () => {};
  const ctx = {
    enhancementsEnabled: true,
    composer: {
      editorFrom: () => null,
      hosts: () => [],
      insertText: () => true,
    },
    currentSessionId: () => "",
    panelsFor: () => [],
    toast: () => ({ ok: true }),
    call: async () => ({}),
    listen(target: any, type: string, listener: Listener) {
      target.addEventListener(type, listener);
      const dispose = () => target.removeEventListener(type, listener);
      disposers.push(dispose);
      return dispose;
    },
    on(_event: string, listener: Listener) {
      const dispose = () => {
        void listener;
      };
      unsubscribers.push(dispose);
      return dispose;
    },
    onScan() {
      scanDispose = () => {};
      return scanDispose;
    },
    effect(fn: () => () => void) {
      const dispose = fn();
      disposers.push(dispose);
      return dispose;
    },
  };

  context.codexMaxPluginsExtension(ctx);
  assert.equal(legacyLauncher.parentElement, null, "旧版悬浮入口应被清除");
  assert.equal(grid.children.length, 4, "应在文件、终端、变更旁插入插件卡片");
  const tile = grid.children[3];
  assert.equal(tile.getAttribute("data-codex-plus-ext"), "installed-plugins");
  assert.equal(tile.getAttribute("data-state"), null);
  assert.equal(tile.querySelector("[data-tooltip-enablement-target]")?.textContent, "插件");

  tile.click();
  assert.equal(opened.host, tabPanel);
  assert.equal(opened.showClose, true);
  assert.equal(tabPanel.getAttribute("data-codex-max-plugin-host"), "");
  const innerTab: any = {
    closest(selector: string) {
      return selector === '[role="tab"]' || selector === "[data-codex-max-plugin-content]" ? innerTab : null;
    },
  };
  document.dispatch("click", { target: innerTab });
  assert.equal(tabPanel.getAttribute("data-codex-max-plugin-host"), "", "面板内部标签不应关闭工作台");
  const nativeTab: any = {
    closest(selector: string) {
      return selector === '[role="tab"]' ? nativeTab : null;
    },
  };
  document.dispatch("click", { target: nativeTab });
  assert.equal(tabPanel.getAttribute("data-codex-max-plugin-host"), null, "外部原生标签应关闭工作台");

  assert.equal(document.listenerCount(), 3);
  assert.ok(document.getElementById("codex-max-installed-plugins-style"));
  [...disposers].reverse().forEach((dispose) => dispose());
  unsubscribers.forEach((dispose) => dispose());
  scanDispose();
  assert.equal(grid.children.length, 3, "卸载后应移除插件卡片");
  assert.equal(document.listenerCount(), 0, "卸载后不应残留 DOM 监听");
  assert.equal(document.getElementById("codex-max-installed-plugins-style"), null, "卸载后不应残留样式");
});

test("draft insertion uses ctx.composer.insertText once and never sends", () => {
  const { document } = createDocument();
  const context = loadPackage(document);
  const editor = makeNode("textarea");
  editor.isConnected = true;
  editor.value = "existing";
  const insertions: Array<{ editor: FakeNode; text: string }> = [];
  const toasts: Array<{ message: string; options?: unknown }> = [];
  let closed = 0;
  let selected = 0;
  editor.setSelectionRange = (start: number, end: number) => {
    assert.equal(start, "existing".length);
    assert.equal(end, "existing".length);
    selected += 1;
  };
  const result = context.codexMaxInsertPluginDraft({
    ctx: {
      composer: {
        insertText(target: FakeNode, text: string) {
          insertions.push({ editor: target, text });
          return true;
        },
      },
      toast(message: string, options?: unknown) {
        toasts.push({ message, options });
        return { ok: true };
      },
    },
    editor,
    text: "[@Docs](plugin://docs)",
    close: () => {
      closed += 1;
    },
    status: { className: "", textContent: "" },
    t: (zh: string) => zh,
  });
  assert.equal(result, true);
  assert.equal(closed, 1);
  assert.equal(selected, 1);
  assert.deepEqual(insertions, [{ editor, text: " [@Docs](plugin://docs) " }]);
  assert.equal(toasts.length, 1);
});

test("package uses public context APIs and does not reference removed host-private hooks", () => {
  assert.match(source, /ctx\.composer\.editorFrom/);
  assert.match(source, /ctx\.composer\.hosts/);
  assert.match(source, /ctx\.composer\.insertText/);
  assert.match(source, /ctx\.panelsFor/);
  assert.match(source, /ctx\.call\("\/plugins\/read"/);
  assert.match(source, /ctx\.call\("\/plugins\/installed"/);
  assert.doesNotMatch(source, /codexPlusBackendSettings|codexPlusComposerEditorFrom|codexPlusComposerActionHosts|codexPlusInsertComposerText|codexPlusRegistry|runCodexPlusExtensionCallback|codexMaxUi\.native/);
  assert.doesNotMatch(source, /reply-suggestions\|后续建议|memory-guard\|内存守护|color-themes\|配色主题|usage-statusline\|用量状态栏/);
});
