import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const folder = path.resolve(import.meta.dirname, "../extensions/task-board");
const page = readFileSync(path.join(folder, "page.js"), "utf8");
const main = readFileSync(path.join(folder, "main.js"), "utf8");
const manifest = JSON.parse(readFileSync(path.join(folder, "codexpp.json"), "utf8"));
const api = new Function(`${page}\nreturn { codexPlusTaskStatuses, codexPlusTaskGroups, codexPlusTaskMatches, codexPlusTaskProjectName, codexPlusTaskKey, codexPlusTaskRunsFor, codexPlusTaskRunStates, codexPlusTaskExcerpt, codexPlusTaskChecklist, codexPlusTaskSections, codexPlusTaskProjectChoices };`)();

type Task = { id: number; title: string; status: string; project?: string | null; body: string; createdAt: number; updatedAt: number; statusAt: number };
const task = (id: number, patch: Partial<Task> = {}): Task => ({ id, title: `任务 ${id}`, status: "backlog", project: null, body: "", createdAt: id, updatedAt: id, statusAt: id, ...patch });

test("清单声明独立包、后台与全部渲染分片", () => {
  assert.equal(manifest.id, "task-board");
  assert.equal(manifest.version, "1.1.0");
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
