import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import createTaskBoardBackend, { readTask } from "../extensions/task-board/backend/main.mjs";

const folder = path.resolve(import.meta.dirname, "../extensions/task-board");
const page = readFileSync(path.join(folder, "page.js"), "utf8");
const main = readFileSync(path.join(folder, "main.js"), "utf8");
const manifest = JSON.parse(readFileSync(path.join(folder, "codexpp.json"), "utf8"));
const api = new Function(`${page}\nreturn { codexPlusTaskStatuses, codexPlusTaskGroups, codexPlusTaskMatches, codexPlusTaskProjectName, codexPlusTaskKey, codexPlusTaskRunsFor, codexPlusTaskRunStates, codexPlusTaskExcerpt, codexPlusTaskChecklist, codexPlusTaskSections, codexPlusTaskProjectChoices };`)();

type Task = { id: number; title: string; status: string; project?: string | null; body: string; createdAt: number; updatedAt: number; statusAt: number };
const task = (id: number, patch: Partial<Task> = {}): Task => ({ id, title: `任务 ${id}`, status: "backlog", project: null, body: "", createdAt: id, updatedAt: id, statusAt: id, ...patch });

test("清单声明独立包、后台与全部渲染分片", () => {
  assert.equal(manifest.id, "task-board");
  assert.equal(manifest.version, "1.2.1");
  assert.deepEqual(manifest.renderer, ["styles.js", "page.js", "main.js"]);
  assert.deepEqual(manifest.backend, { script: "backend/main.mjs" });
  assert.equal(manifest.permissions, undefined, "业务逻辑在拓展自己的后台里，不再注册宿主路由");
  for (const name of manifest.renderer) assert.ok(readFileSync(path.join(folder, name), "utf8"));
  assert.ok(readFileSync(path.join(folder, manifest.backend.script), "utf8"));
  assert.doesNotMatch(page, /postJson|__codexPlus|openCodexPlus|markCodexPlus|positionCodexPlus|applyCodexPlus|setCodexPlus/);
});

test("状态、搜索、分组、摘要和项目候选保持原行为", () => {
  assert.deepEqual(api.codexPlusTaskStatuses.map((entry: any) => entry.id), ["backlog", "todo", "in_progress", "in_review", "blocked", "done", "cancelled"]);
  const tasks = [task(1, { status: "todo", statusAt: 5 }), task(2, { status: "backlog", statusAt: 9 }), task(3, { status: "done" }), task(4, { status: "cancelled" }), task(5, { status: "todo", statusAt: 7, title: "修登录", body: "Token 过期" }), task(6, { status: "nope" })];
  const groups = api.codexPlusTaskGroups(tasks);
  assert.deepEqual(groups.backlog.map((item: Task) => item.id), [2, 6]);
  assert.deepEqual(api.codexPlusTaskSections(tasks, "open", "登录").map((section: any) => section.tasks.map((item: Task) => item.id)), [[5]]);
  assert.ok(api.codexPlusTaskMatches(tasks[4], "t-5 token"));
  assert.equal(api.codexPlusTaskKey(12), "T-12");
  assert.deepEqual(api.codexPlusTaskRunStates.failed, { label: "已失败", tone: "warn" });
  assert.equal(api.codexPlusTaskProjectName("D:\\work\\codex-max\\"), "codex-max");
  const body = "## 背景\n**偶发** [日志](https://x/y)\n- [x] 复现\n- [ ] 修 `token`\n  * [X] 嵌套";
  assert.equal(api.codexPlusTaskExcerpt(body), "背景 偶发 日志 复现 修 token 嵌套");
  assert.deepEqual(api.codexPlusTaskChecklist(body), { done: 2, total: 3 });
  const current = task(8, { project: "/code/a/" });
  assert.deepEqual(api.codexPlusTaskProjectChoices(current, { tasks: [current, task(9, { project: "/code/b" })], projects: ["/code/a", "/code/c"] }), ["/code/a/", "/code/b", "/code/c"]);
});

test("所有数据动作经拓展后台，保留删除确认和对话导航", () => {
  assert.match(page, /ctx\.backend\.call\(action, args\)/);
  for (const action of ["list", "create", "update", "delete", "pickProject", "start"]) assert.ok(page.includes(`codexPlusTaskRun("${action}"`), action);
  assert.match(page, /const answer = await ctx\.ask\(\{/);
  assert.match(page, /ctx\.storage\.set\("filter", state\.filter\)/);
  assert.match(page, /await owner\.navigate\(`\/local\/\$\{threadId\}`\)/);
  assert.match(page, /if \(await codexPlusTaskRun\("start", \{ id: task\.id \}\)\) closePage\(\)/);
  assert.match(page, /JSON\.stringify\(\[data\.tasks, data\.runs\]\)/);
  assert.match(page, /if \(typing \|\| !\(event\.metaKey \|\| event\.ctrlKey \|\| event\.altKey\)\) event\.stopPropagation\(\)/);
});

test("关页与卸载清掉页面、全局监听、轮询和延迟焦点，重复调用安全", async () => {
  let root: any;
  let registrations = 0;
  let removals = 0;
  let intervalCalls = 0;
  const listeners = new Map<string, Set<Function>>();
  const intervals = new Set<Function>();
  const timeouts = new Set<Function>();
  const effects: Array<() => void> = [];
  const saved = new Map<string, unknown>();
  const style: any = { id: "", textContent: "", remove() { this.removed = true; } };
  const context = vm.createContext({
    document: {
      hidden: false,
      activeElement: null,
      head: { appendChild() {} },
      createElement(tag: string) {
        if (tag === "style") return style;
        root = {
          innerHTML: "", className: "", removed: false,
          addEventListener() {}, querySelector: () => null, querySelectorAll: () => [],
          remove() { this.removed = true; },
        };
        return root;
      },
    },
    window: {},
    Element: class {},
    codexPlus: { extension(apply: Function) { context.extensionApply = apply; } },
  });
  vm.runInContext(readFileSync(path.join(folder, "styles.js"), "utf8"), context);
  vm.runInContext(page, context);
  vm.runInContext(main, context);
  const ctx = {
    enhancementsEnabled: true,
    storage: { get: (_key: string, fallback: unknown) => saved.get("filter") ?? fallback, set: (key: string, value: unknown) => saved.set(key, value) },
    on(event: string, handler: Function) { if (event === "settings/changed") context.settingsChanged = handler; },
    registerPage(definition: any) { registrations++; context.page = definition; return () => { removals++; }; },
    listen(_target: unknown, type: string, handler: Function) { const set = listeners.get(type) || new Set(); set.add(handler); listeners.set(type, set); return () => set.delete(handler); },
    setInterval(handler: Function) { intervals.add(handler); return () => intervals.delete(handler); },
    setTimeout(handler: Function) { timeouts.add(handler); return () => timeouts.delete(handler); },
    effect(fn: Function) { const dispose = fn(); if (dispose) effects.push(dispose); return dispose; },
    backend: { call: async (method: string, params: unknown) => { assert.ok(["list", "create", "update", "delete", "start", "pickProject"].includes(method)); assert.deepEqual(params, {}); return { status: "ok", tasks: [], runs: [] }; } },
  };
  context.extensionApply(ctx);
  context.page.render({ container: { appendChild() {} }, close() {} });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(registrations, 1);
  assert.equal(intervals.size, 1);
  assert.equal(listeners.get("keydown")?.size, 1);
  const key = [...listeners.get("keydown")!][0];
  assert.doesNotThrow(() => key({ target: {}, key: "x" }));
  let closed = 0, prevented = 0;
  const picker = { close: () => { closed++; } };
  const search = Object.assign(new context.Element(), {
    matches: () => true, closest: (selector: string) => selector === ".codex-plus-task-picker" ? picker : null,
  });
  root.contains = (node: any) => node === search;
  const escape = { target: search, key: "Escape", preventDefault() { prevented++; }, stopPropagation() {} };
  key({ ...escape, isComposing: true });
  assert.equal(closed, 0, "中文输入法选词时不关闭弹窗");
  key(escape);
  assert.deepEqual([closed, prevented], [1, 1], "按一次 Esc 就关闭选择器，不让搜索框先吞掉按键");
  const routes: string[] = [];
  Object.assign(ctx, {navigate(path: string) { routes.push(path); }});
  context.page.render({ container: { appendChild() {} }, close: () => context.page.onCleanup() });
  await context.codexPlusTaskOpenThread("abc");
  assert.deepEqual(routes, ["/local/abc"]);
  assert.equal(intervals.size, 0);
  context.page.render({ container: { appendChild() {} }, close() {} });
  context.codexPlusTaskParkFocus("input");
  assert.equal(timeouts.size, 1);
  context.page.onCleanup();
  context.page.onCleanup();
  assert.equal(root.removed, true);
  assert.equal(intervals.size, 0);
  assert.equal(timeouts.size, 0);
  assert.ok([...listeners.values()].every(set => set.size === 0));
  ctx.enhancementsEnabled = false;
  context.settingsChanged();
  assert.equal(removals, 1);
  effects.forEach(dispose => dispose());
  assert.equal(style.removed, true);
});

function makeTaskPageHarness() {
  const factory = new Function(
    "document",
    "Element",
    "HTMLInputElement",
    `${page}
return (() => {
  const fakeNode = () => ({
    innerHTML: "",
    textContent: "",
    hidden: false,
    scrollTop: 0,
    dataset: {},
    contains() { return false; },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    scrollTo() {},
    addEventListener() {},
  });
  const nodes = {
    banner: fakeNode(),
    sidebar: fakeNode(),
    main: fakeNode(),
    aside: fakeNode(),
    summary: fakeNode(),
    heading: fakeNode(),
    count: fakeNode(),
  };
  overlay = {
    querySelector(sel) {
      if (sel === "[data-codex-task-banner]") return nodes.banner;
      if (sel === "[data-codex-task-sidebar]") return nodes.sidebar;
      if (sel === "[data-codex-task-main]") return nodes.main;
      if (sel === "[data-codex-task-detail]") return nodes.aside;
      if (sel === "[data-codex-task-summary]") return nodes.summary;
      if (sel === "[data-codex-task-heading]") return nodes.heading;
      if (sel === "[data-codex-task-list-count]") return nodes.count;
      return null;
    },
    querySelectorAll() { return []; },
  };
  let closed = false;
  return {
    state: codexPlusTaskBoardState,
    nodes,
    reset(host, data) {
      pageActive = true;
      generation = 0;
      ctx = host;
      closed = false;
      closePage = () => { closed = true; };
      Object.assign(codexPlusTaskBoardState, {
        data,
        selectedId: data.tasks[0]?.id ?? null,
        query: "",
        error: "",
        statusMenu: false,
        projectMenu: false,
        showAll: false,
        refocusQuickAdd: false,
        pointerDown: false,
        renderPending: false,
        lastWrite: null,
        writeQueue: Promise.resolve(),
        writes: new Set(),
        drafts: new Map(),
      });
      for (const entry of Object.values(nodes)) {
        entry.innerHTML = "";
        entry.textContent = "";
        entry.scrollTop = 0;
      }
      nodes.banner.hidden = false;
      nodes.aside.dataset = {};
    },
    commit: codexPlusTaskCommitField,
    update: codexPlusTaskUpdate,
    click: codexPlusTaskHandleClick,
    poll: codexPlusTaskPoll,
    wasClosed() { return closed; },
  };
})();
`,
  );
  return factory({ activeElement: null, hidden: false }, class Element {}, class HTMLInputElement {});
}

function taskStartButton() {
  const button: any = {
    disabled: false,
    getAttribute(name: string) {
      return name === "data-codex-task-action" ? "start" : null;
    },
    closest(selector: string) {
      return selector === "[data-codex-task-action]" ? button : null;
    },
  };
  return button;
}

function taskField(field: string, value: string) {
  return {
    value,
    getAttribute(name: string) {
      return name === "data-codex-task-field" ? field : null;
    },
  };
}

test("任务页保存失败时保留编辑内容和错误，并且只有重试成功后才开始新对话", async (t: any) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "task-page-save-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tasksDir = path.join(root, "tasks");
  const opened: string[] = [];
  const calls: string[] = [];
  const backend = createTaskBoardBackend({
    dataDir: root,
    tasksDir,
    codexHome: path.join(root, "codex-home"),
    openLink: (url: string) => opened.push(url),
    pickFolder: () => null,
  });
  backend.create({ task: { title: "原标题", body: "旧正文", status: "todo", project: null } });
  let failNextUpdate = true;
  const host = {
    backend: {
      async call(action: string, args: any) {
        calls.push(action);
        if (action === "update" && failNextUpdate) {
          failNextUpdate = false;
          throw new Error("disk full");
        }
        return (backend as any)[action](args);
      },
    },
  };
  const harness = makeTaskPageHarness();
  harness.reset(host, backend.list({}));
  const button = taskStartButton();

  harness.commit(taskField("body", "尚未保存的新正文"));
  await harness.click({ target: { parentElement: button } });

  assert.deepEqual(calls, ["update", "list"], "写入失败后不能继续调用 start");
  assert.equal(opened.length, 0);
  assert.equal(harness.wasClosed(), false);
  assert.equal(button.disabled, false, "失败后要允许用户再次点开始");
  assert.equal(harness.state.error, "disk full");
  assert.equal(harness.nodes.banner.hidden, false);
  assert.equal(harness.nodes.banner.textContent, "disk full");
  assert.equal(harness.state.data.tasks[0].body, "尚未保存的新正文");
  assert.ok(harness.nodes.aside.innerHTML.includes("尚未保存的新正文"), "详情里仍要显示未保存的编辑");
  assert.equal(readTask(tasksDir, 1).body, "旧正文", "失败不能把旧内容写成成功");

  calls.length = 0;
  harness.poll();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["list"]);
  assert.equal(harness.state.error, "disk full", "轮询不能清掉失败提示");
  assert.equal(harness.state.data.tasks[0].body, "尚未保存的新正文");

  calls.length = 0;
  await harness.click({ target: { parentElement: button } });
  assert.deepEqual(calls, ["update", "start"], "重试时先补写草稿，成功后才打开新对话");
  assert.equal(readTask(tasksDir, 1).body, "尚未保存的新正文");
  assert.equal(opened.length, 1);
  assert.ok(decodeURIComponent(opened[0]).includes("尚未保存的新正文"));
  assert.equal(harness.state.error, "");
  assert.equal(harness.wasClosed(), true);
});

test("任务页串行保存并在旧响应晚到时保留更新的草稿", async (t: any) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "task-page-race-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const tasksDir = path.join(root, "tasks");
  const opened: string[] = [];
  const calls: string[] = [];
  const backend = createTaskBoardBackend({
    dataDir: root,
    tasksDir,
    codexHome: path.join(root, "codex-home"),
    openLink: (url: string) => opened.push(url),
    pickFolder: () => null,
  });
  backend.create({ task: { title: "旧标题", body: "旧正文", status: "todo", project: null } });
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
  let updateCalls = 0;
  const host = {
    backend: {
      async call(action: string, args: any) {
        calls.push(action);
        if (action === "update") {
          updateCalls += 1;
          if (updateCalls === 1) await firstGate;
        }
        return (backend as any)[action](args);
      },
    },
  };
  const harness = makeTaskPageHarness();
  harness.reset(host, backend.list({}));
  const button = taskStartButton();

  harness.commit(taskField("title", "第一版"));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["update"], "第一笔写入还在途中");

  harness.commit(taskField("title", "第二版"));
  harness.poll();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(calls, ["update", "list"], "轮询也不能越过正在保存的第一笔");
  assert.equal(harness.state.data.tasks[0].title, "第二版", "旧的服务端内容不能盖掉新草稿");
  assert.ok(harness.nodes.aside.innerHTML.includes("第二版"));

  const started = harness.click({ target: { parentElement: button } });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(calls.includes("start"), false, "还有保存未完成时不能打开新对话");
  releaseFirst();
  await started;

  assert.deepEqual(calls.filter((action) => action === "update" || action === "start"), ["update", "update", "start"]);
  assert.equal(readTask(tasksDir, 1).title, "第二版");
  assert.equal(opened.length, 1);
  assert.ok(decodeURIComponent(opened[0]).includes("第二版"));
  assert.equal(harness.wasClosed(), true);
});

test("任务详情可解除手动关联，轮询旧响应不会把会话加回来", async () => {
  const data = { status: "ok", tasks: [task(1)], runs: [
    { taskId: 1, threadId: "linked", linkedAt: 15, title: "<已关联>", state: "running" },
    { taskId: 1, threadId: "auto", title: "自动会话", state: "finished" },
  ] };
  const harness = makeTaskPageHarness();
  let release!: (value: typeof data) => void;
  const old = new Promise<typeof data>(resolve => { release = resolve; });
  const calls: any[] = [];
  harness.reset({ backend: { async call(action: string, args: unknown) {
    calls.push([action, args]);
    if (action === "list") return old;
    return { ...data, runs: data.runs.slice(1) };
  } } }, data);
  harness.poll();
  const unlink = { getAttribute: () => "linked", closest: (selector: string) => selector === "[data-codex-task-unlink]" ? unlink : null };
  await harness.click({ target: { parentElement: unlink } });
  release(data);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, [["list", {}], ["unlinkThread", { id: 1, threadId: "linked" }]]);
  assert.equal(harness.state.data.runs.length, 1);
  assert.match(harness.nodes.aside.innerHTML, /关联已有会话/);
  assert.match(harness.nodes.aside.innerHTML, /自动会话/);
  assert.doesNotMatch(harness.nodes.aside.innerHTML, /data-codex-task-unlink/);
});
