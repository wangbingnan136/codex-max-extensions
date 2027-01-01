// 图片附件胶囊（extensions/image-capsule）单元测试：
// 验证 @Image #N -> [Image #N] 规范化与 UTF-8 text_elements 偏移修正、
// 按正文出现顺序重排图片、重复粘贴同图 1 对 1 匹配、已删胶囊裁剪、
// 以及跨轮跳号（如 [Image #6] / [Image #7]）向模型注入精确映射块。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const manifest = JSON.parse(
  readFileSync(new URL("../extensions/image-capsule/codexpp.json", import.meta.url), "utf8"),
) as { id: string; name: string; version: string; renderer: string[] };
const source = readFileSync(new URL("../extensions/image-capsule/main.js", import.meta.url), "utf8");

function loadCore() {
  const sandbox: any = {
    globalThis: {} as any,
    navigator: { language: "zh-CN" },
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox, { filename: "extensions/image-capsule/main.js" });
  return sandbox.__codexPlusImageCapsuleCore;
}

function requestHarness() {
  let request!: Function;
  let scan!: Function;
  let click!: Function;
  const roots: any[] = [];
  const ctx = {
    listen(_target: any, name: string, fn: Function) { if (name === "click") click = fn; },
    effect(fn: Function) { fn(); },
    onScan(fn: Function) { scan = fn; return { run: fn }; },
    intercept(name: string, fn: Function) { if (name === "codex/request") request = fn; },
  };
  const document = {
    documentElement: { lang: "zh" }, head: { append() {} },
    createElement: () => ({ setAttribute() {}, remove() {} }),
    querySelectorAll: (s: string) => s === "[data-codex-composer-root]" ? roots : [],
  };
  vm.runInNewContext(source, { document, codexPlus: { extension: (apply: Function) => apply(ctx) } });
  return {
    send(threadId: string, input: any[], method = "turn/start", clientUserMessageId?: string) {
      return request({ method, params: { threadId, input, clientUserMessageId } }, (v: any) => v.params.input);
    },
    attach(threadId: string, file: string, wrapped = false, count = 1) {
      const chips: any[] = [];
      const editor: any = { textContent: "" };
      const create = (attrs: any) => ({ type: { name: "attachmentReference" }, attrs });
      const removed: number[] = [];
      const mutations: string[] = [];
      const chipDOMs = Array.from({ length: count }, () => {
        const styles = new Map<string, string>();
        const attrs = new Map<string, string>();
        return {
          nodeType: 1, classList: { contains: () => false },
          closest: () => root,
          setAttribute(name: string, value: string) { mutations.push(name); attrs.set(name, value); },
          getAttribute: (name: string) => attrs.get(name),
          style: {
            getPropertyValue: (name: string) => styles.get(name),
            setProperty(name: string, value: string) { styles.set(name, value); },
          },
        };
      });
      const view: any = { dom: editor, editable: true, nodeDOM: (pos: number) => chipDOMs[pos - 1], state: {
        schema: { nodes: { attachmentReference: { create } } },
        doc: { descendants(fn: Function) { chips.forEach((c, i) => fn(c, i + 1)); } },
      } };
      editor.__reactFiber$test = { memoizedProps: { composerController: {
        view, insertAttachmentReference(key: string, filename: string) {
          chips.push(create({ key, filename }));
          return true;
        },
      } } };
      const attrs: Record<string, string> = { "data-local-path": "/tmp/" + file, "aria-label": file };
      const clicks: string[] = [];
      const preview = { isConnected: true, click: () => clicks.push("preview") };
      const img = {
        currentSrc: "blob:test",
        closest: (s: string) => s === "button" ? (wrapped ? preview : tile) : null,
      };
      const imagePath = wrapped
        ? ":scope > button > .composer-attachment-surface img"
        : ":scope > .composer-attachment-surface img";
      const tile: any = {
        children: wrapped ? [preview, {}] : [img],
        isConnected: true, click: () => clicks.push(wrapped ? "wrapper" : "preview"),
        querySelector: (s: string) => s === "img" || s.split(/,\s*/).includes(imagePath) ? img : null,
        closest: (s: string) => s === "[data-codex-composer-root]" ? root : null,
        getAttribute: (key: string) => attrs[key],
        setAttribute(key: string, value: string) { attrs[key] = value; },
        removeAttribute(key: string) { delete attrs[key]; },
      };
      const tiles = Array.from({ length: count }, (_, i) => ({
        ...tile, id: "tile-" + i,
        __reactFiber$test: { memoizedProps: { variant: "composer", onRemove: () => removed.push(i) } },
      }));
      const lane = { setAttribute() {}, removeAttribute() {}, querySelector: () => ({ children: tiles, querySelectorAll: () => tiles }) };
      const root = {
        isConnected: true, getAttribute: () => null,
        querySelector: (s: string) => s.includes("conversation-id") ? { getAttribute: () => threadId }
          : s.startsWith(".ProseMirror") ? editor : s === "[data-composer-attachments]" ? lane : null,
      };
      roots.push(root);
      scan();
      assert.equal(chips.length, count, "每张图片应生成一个行内胶囊");
      return {
        view, chips, removed, mutations, chipDOMs,
        close() { root.isConnected = false; roots.splice(roots.indexOf(root), 1); scan(); },
        rescan() { scan(); return chips.length; },
        tileHidden: () => attrs["data-codex-plus-inline-tile-hidden"] === "true",
        clickChip(index = 0) {
          click({ target: { closest: () => chipDOMs[index] }, preventDefault() {}, stopPropagation() {} });
          return clicks;
        },
      };
    },
  };
}

test("新旧输入框均只插入一个图片胶囊，点击时转交给实际预览按钮", () => {
  for (const wrapped of [false, true]) {
    const { attach } = requestHarness();
    const draft = attach("A", "paste.png", wrapped);
    assert.equal(draft.rescan(), 1, "后续扫描不能重复插入");
    assert.ok(draft.tileHidden(), "隐藏整个附件卡片");
    assert.deepEqual(draft.clickChip(), ["preview"]);
    draft.close();
  }
});

test("同时粘贴两图只写原生 NodeView 允许的样式，避免编辑器重建节点后露出 @Image", () => {
  const draft = requestHarness().attach("A", "paste.png", true, 2);
  draft.rescan();
  assert.deepEqual(draft.mutations, [], "写自定义属性会触发原生附件节点重建");
  assert.deepEqual(draft.chipDOMs.map(dom => dom.style.getPropertyValue("--codex-plus-img-label")), ['"图片 1"', '"图片 2"']);
  assert.deepEqual(draft.clickChip(1), ["preview"]);
});

test("两张图片在中文输入或草稿恢复时变成 @Image 文字，原位恢复且不移除附件", () => {
  const draft = requestHarness().attach("A", "paste.png", true, 2);
  const { view, chips, removed } = draft;
  const original = chips.map(chip => chip.attrs.key);
  const text = "前 @Image #2 中 @Image #1 后 @Image #20";
  chips.splice(0, chips.length, { isText: true, text });
  const replacements: any[] = [];
  view.state.tr = {
    replaceWith(from: number, to: number, node: any) {
      replacements.push([text.slice(from - 1, to - 1), node]);
      return this;
    },
    setMeta(name: string, value: boolean) {
      assert.deepEqual([name, value], ["addToHistory", false]);
      return this;
    },
  };
  view.dispatch = () => chips.splice(0, chips.length, ...replacements.map(([, node]) => node).reverse());
  view.composing = true;
  draft.rescan();
  assert.deepEqual(removed, [], "组字期间不能误删图片");
  assert.deepEqual(replacements, []);
  view.composing = false;
  assert.equal(draft.rescan(), 2);
  assert.deepEqual(replacements.map(([s, node]) => [s, node.attrs.key]), [["@Image #1", original[0]], ["@Image #2", original[1]]]);
  assert.equal(draft.rescan(), 2);
  assert.deepEqual(removed, []);
  chips.pop();
  draft.rescan();
  assert.deepEqual(removed, [0], "真正退格时只删除指定附件");
});

test("同号文字有歧义时保留对应图片，不替换文字，也不重复生成胶囊", () => {
  const draft = requestHarness().attach("A", "paste.png", true, 2);
  draft.chips.splice(1, 1, { isText: true, text: "@Image #2 对比 @Image #2" });
  draft.rescan();
  draft.rescan();
  assert.deepEqual(draft.removed, []);
  assert.equal(draft.chips[1].text, "@Image #2 对比 @Image #2");
  assert.equal(draft.chips.length, 2);
});

const message = (text: string, name?: string) => [
  { type: "text", text }, ...(name ? [{ type: "localImage", path: "/tmp/" + name }] : []),
];

test("活动和刚关闭的输入框都不能给其他会话提供图片名或删除依据", () => {
  const { send, attach } = requestHarness();
  const { close } = attach("A", "private.png");
  for (const thread of ["B", "", "home", "C"]) {
    if (thread === "C") close();
    const input = message("查看附件", "private.png");
    assert.equal(send(thread, input)[1], input[1]);
    const mapped = send(thread, message("看 [Image #1]", "other.png")).at(-1).text;
    assert.match(mapped, /other\.png/);
    assert.doesNotMatch(mapped, /private\.png/);
  }
  assert.equal(send("A", message("查看附件", "private.png")).length, 2, "过期草稿不能删新附件");
  assert.equal(send("", message("看 [Image #1]")).length, 1, "无会话标识不共享历史");
});

test("同一消息的启动、插话和重复请求保持当前附件，换图后不带出旧文件名", () => {
  const { send } = requestHarness();
  const input = message("看 [Image #7]", "a.png");
  const first = send("t", input, "turn/start", "m");
  for (const next of [send("t", input, "turn/steer", "m"), send("t", first, "turn/start", "m")]) {
    assert.deepEqual(next, first);
  }
  const edit = send("t", [...message("看 [Image #7]", "b.png"), first.at(-1)]);
  assert.match(edit.at(-1).text, /Attached image 1 .*#7\] \(b\.png\)/);
  assert.doesNotMatch(edit.at(-1).text, /a\.png/);
  const mixed = send("t", message("比较 [Image #7] 和 [Image #8]", "c.png"), "turn/start", "m3");
  assert.match(mixed.at(-1).text, /Attached image 1 .*#8\] \(c\.png\)/);
  assert.match(mixed.at(-1).text, /\[Image #7\] = b\.png/);
  assert.deepEqual(send("t", mixed), mixed, "无消息 ID 也能重放已生成的混合映射");
  assert.deepEqual(send("t", mixed, "turn/steer", "m3"), mixed, "再次处理混合引用不应把本轮图解释成历史图");
});

test("先筛选明确引用的历史图片，早期编号不会被最近的无关图片挤掉", () => {
  const { send } = requestHarness();
  for (let n = 1; n <= 26; n++) send("t", message(`[Image #${n}]`, `photo-${n}.png`));
  const map = send("t", message("只讲 [Image #1]")).at(-1).text;
  assert.match(map, /\[Image #1\] = photo-1.png/);
  assert.equal(map.split("\n").filter((line: string) => line.startsWith("- ")).length, 1);
});

test("manifest declares image-capsule renderer cleanly", () => {
  assert.equal(manifest.id, "image-capsule");
  assert.equal(manifest.version, "2.0.7");
  assert.deepEqual(manifest.renderer, ["main.js"]);
});

test("停用会撤销粘贴和拖入的延迟刷新，排队的输入事件不再扫描文档", () => {
  const listeners = new Map<string, Function>();
  const disposers: Function[] = [];
  const tasks = new Map<number, Function>();
  const microtasks: Function[] = [];
  let id = 0;
  let scans = 0;
  const schedule = (callback: Function) => {
    tasks.set(++id, callback);
    return id;
  };
  const ctx = {
    disposed: false,
    listen(_target: any, name: string, fn: Function) { listeners.set(name, fn); },
    intercept() {},
    effect(setup: Function) { disposers.push(setup()); },
    onScan(run: Function) { return { run }; },
    setTimeout(fn: Function) {
      const task = schedule(fn);
      disposers.push(() => tasks.delete(task));
    },
  };
  const document = {
    documentElement: { lang: "zh" }, head: { append() {} },
    createElement: () => ({ setAttribute() {}, remove() {} }),
    querySelectorAll(selector: string) {
      if (selector === "[data-user-message-bubble]") scans++;
      return [];
    },
  };
  vm.runInNewContext(source, {
    codexPlus: { extension: (apply: Function) => apply(ctx) }, document,
    setTimeout: schedule, clearTimeout: (key: number) => tasks.delete(key),
    requestAnimationFrame: schedule, cancelAnimationFrame: (key: number) => tasks.delete(key),
    queueMicrotask: (fn: Function) => microtasks.push(fn),
  });
  const beforeInput = scans;
  for (let i = 0; i < 50; i++) listeners.get("input")!();
  assert.equal(microtasks.length, 1);
  microtasks.shift()!();
  assert.equal(scans, beforeInput, "普通输入不遍历历史气泡");
  listeners.get("input")!({ target: { closest: () => true } });
  microtasks.shift()!();
  assert.equal(scans, beforeInput + 1, "重编消息仍清理映射");
  listeners.get("paste")!();
  listeners.get("drop")!();
  listeners.get("input")!();
  listeners.get("keyup")!({ key: "Delete" });
  assert.ok(tasks.size > 0);
  assert.ok(scans > 0);
  ctx.disposed = true;
  disposers.reverse().forEach(fn => fn());
  const before = scans;
  microtasks.forEach(fn => fn());
  tasks.forEach(fn => fn());
  assert.equal(scans, before, "停用后不再改动气泡或编辑器");
  assert.equal(tasks.size, 0, "未执行的帧和定时器应被取消");
});

test("normalizes @Image #N to [Image #N] and shifts UTF-8 text_elements byteRange accurately", () => {
  const core = loadCore();
  const raw = "对比 @Image #6 和 @Image #7，看 @src/app.ts";
  const fileStart = Buffer.byteLength("对比 @Image #6 和 @Image #7，看 ", "utf8");
  const fileEnd = fileStart + Buffer.byteLength("@src/app.ts", "utf8");
  const res = core.codexPlusImageCapsuleNormalizeTextAndElements(raw, [
    { byteRange: { start: fileStart, end: fileEnd }, placeholder: "@src/app.ts" },
  ]);
  assert.equal(res.text, "对比 [Image #6] 和 [Image #7]，看 @src/app.ts");
  const sliced = Buffer.from(res.text, "utf8")
    .subarray(res.text_elements[0].byteRange.start, res.text_elements[0].byteRange.end)
    .toString("utf8");
  assert.equal(sliced, "@src/app.ts");
});

test("reorders attached images to match user text order and maps [Image #6]/[Image #7] against Codex per-turn reset tags", () => {
  const core = loadCore();
  const params = {
    threadId: "thread-abc",
    input: [
      { type: "text", text: "先看 @Image #7 的报错，再对比 @Image #6 的界面", text_elements: [] },
      { type: "localImage", path: "/tmp/codex-clipboard-img6.png" },
      { type: "localImage", path: "/tmp/codex-clipboard-img7.png" },
    ],
  };
  const poolEntries = [
    { refKey: "k6", num: 6, localPath: "/tmp/codex-clipboard-img6.png", filename: "img6.png", orderIndex: 0, chipConfirmed: true },
    { refKey: "k7", num: 7, localPath: "/tmp/codex-clipboard-img7.png", filename: "img7.png", orderIndex: 1, chipConfirmed: true },
  ];
  const historyEntries = [
    { number: 1, filename: "earlier-1.png", path: "/tmp/earlier-1.png" },
  ];

  const { params: next, matchedImages } = core.codexPlusImageCapsuleSyncTurnParams(params, {
    poolEntries,
    historyEntries,
  });

  // 正文规范为 [Image #7] 在前、[Image #6] 在后
  assert.equal(next.input[0].text, "先看 [Image #7] 的报错，再对比 [Image #6] 的界面");
  // 底层 localImage 顺序被重排为 #7 在第 1 位、#6 在第 2 位
  assert.deepEqual(
    Array.from(next.input.filter((x: any) => x.type === "localImage").map((x: any) => x.path)),
    ["/tmp/codex-clipboard-img7.png", "/tmp/codex-clipboard-img6.png"],
  );
  assert.deepEqual(Array.from(matchedImages.map((m: any) => m.number)), [7, 6]);

  // 末尾附加单段隐藏映射块，明确指出 raw tag [Image #1] = [Image #7]、raw tag [Image #2] = [Image #6]
  const mapItem = next.input[next.input.length - 1];
  assert.equal(mapItem.type, "text");
  assert.ok(mapItem.text.includes(core.codexPlusImageCapsuleMapMarker));
  assert.ok(!mapItem.text.trim().includes("\n\n"), "map block must be a single paragraph so Markdown renders one <p>");
  assert.ok(mapItem.text.includes("Attached image 1 (raw tag [Image #1]) = user's [Image #7] (img7.png)"));
  assert.ok(mapItem.text.includes("Attached image 2 (raw tag [Image #2]) = user's [Image #6] (img6.png)"));

  // 复制/清理逻辑能完整剥离映射块
  const combined = `${next.input[0].text}${mapItem.text}`;
  assert.equal(core.codexPlusImageCapsuleStripMapLines(combined), next.input[0].text);
});

test("recleaning mixed text recomputes the old mapping instead of dropping a re-edited attachment", () => {
  const core = loadCore();
  const poolEntries = [{ num: 7, localPath: "/tmp/test.png", orderIndex: 0, chipConfirmed: true }];
  const request = {
    input: [
      { type: "text", text: "看 [Image #7] 的报错", text_elements: [] },
      { type: "localImage", path: "/tmp/test.png" },
    ],
  };
  const outgoing = core.codexPlusImageCapsuleSyncTurnParams(request, { poolEntries });
  const mixed = request.input[0].text + outgoing.params.input.at(-1).text;
  const result = core.codexPlusImageCapsuleSyncTurnParams({
    input: [{ type: "text", text: mixed, text_elements: [] }, request.input[1]],
  }, { poolEntries });

  assert.equal(result.params.input.filter((item: any) => item.type === "localImage").length, 1);
  assert.equal(result.params.input[0].text, request.input[0].text);
  assert.equal(result.params.input.filter((item: any) => item.text?.includes(core.codexPlusImageCapsuleMapMarker)).length, 1);
  assert.deepEqual(Array.from(result.matchedImages.map((entry: any) => entry.number)), [7]);
});

test("strips only a complete mapping block and keeps prose, incomplete markers and code examples", () => {
  const core = loadCore();
  const opening = "[[codex-max-image-map]] Inline image references (`[Image #N]` / 图片N / 图N)";
  const closing = "Always resolve every `[Image #N]`, `图片N`, or `图N` mentioned by the user to its exact mapped image above.";
  const map = `${opening}\nCurrent turn attached images (exact attachment order):\n`
    + `- Attached image 1 (raw tag [Image #1]) = user's [Image #7] (a.png)\n${closing}`;
  const mapLine = `${core.codexPlusImageCapsuleMapMarker} ${map.split("\n")[1]}`;
  assert.equal(core.codexPlusImageCapsuleStripMapLines(`请保留 [Image #7] 和后文\n${map}\n后文也保留`), "请保留 [Image #7] 和后文\n后文也保留");
  assert.equal(core.codexPlusImageCapsuleStripMapLines(`解释一次 ${core.codexPlusImageCapsuleMapMarker}，后文必须保留`), `解释一次 ${core.codexPlusImageCapsuleMapMarker}，后文必须保留`);
  assert.equal(core.codexPlusImageCapsuleStripMapLines(`${opening}\n没有结束语的正文`), `${opening}\n没有结束语的正文`);
  assert.equal(core.codexPlusImageCapsuleStripMapLines(`\`\`\`text\n${map}\n\`\`\``), `\`\`\`text\n${map}\n\`\`\``);
  assert.equal(core.codexPlusImageCapsuleStripMapLines(`${opening}\n这一行不是映射：${closing}`), `${opening}\n这一行不是映射：${closing}`);

  // Markdown 可以跨行排版，但正文里的旧式单行示例不是本插件写入的完整映射。
  assert.equal(core.codexPlusImageCapsuleStripMapLines(`说明\n${mapLine}\n结尾`), `说明\n${mapLine}\n结尾`);
});

test("handles duplicate identical pasted images 1-to-1 ([Image #2], [Image #3], [Image #4]) and prunes deleted chips", () => {
  const core = loadCore();
  const sameDataUrl = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB";
  const params = {
    input: [
      { type: "text", text: "看 @Image #2 1212 @Image #4 结束", text_elements: [] },
      { type: "image", url: sameDataUrl },
      { type: "image", url: sameDataUrl },
      { type: "image", url: sameDataUrl },
    ],
  };
  const poolEntries = [
    { refKey: "r2", num: 2, src: sameDataUrl, filename: "dup.jpg", orderIndex: 0, chipConfirmed: true },
    // #3 被用户在编辑器里退格删掉了
    { refKey: "r3", num: 3, src: sameDataUrl, filename: "dup.jpg", orderIndex: 1, chipConfirmed: true },
    { refKey: "r4", num: 4, src: sameDataUrl, filename: "dup.jpg", orderIndex: 2, chipConfirmed: true },
  ];

  const { params: next, matchedImages } = core.codexPlusImageCapsuleSyncTurnParams(params, { poolEntries });
  const sentImages = next.input.filter((x: any) => x.type === "image");
  assert.equal(sentImages.length, 2, "deleted chip #3 must be pruned while keeping #2 and #4");
  assert.deepEqual(Array.from(matchedImages.map((m: any) => m.number)), [2, 4]);
  const mapText = next.input[next.input.length - 1].text;
  assert.ok(mapText.includes("Attached image 1 (raw tag [Image #1]) = user's [Image #2]"));
  assert.ok(mapText.includes("Attached image 2 (raw tag [Image #2]) = user's [Image #4]"));
});

test("preserves earlier-turn reference mapping when user mentions [Image #1] in a text-only follow-up", () => {
  const core = loadCore();
  const params = {
    input: [{ type: "text", text: "再帮我核对一下刚才 [Image #1] 里的报错", text_elements: [] }],
  };
  const { params: next, matchedImages } = core.codexPlusImageCapsuleSyncTurnParams(params, {
    poolEntries: [],
    historyEntries: [
      { number: 1, filename: "err-screen.png", path: "/tmp/err-screen.png" },
      { number: 2, filename: "other.png", path: "/tmp/other.png" },
    ],
  });
  assert.equal(matchedImages.length, 0);
  assert.equal(next.input.length, 2);
  assert.ok(next.input[1].text.includes("Earlier turns in this conversation:"));
  assert.ok(next.input[1].text.includes("- [Image #1] = err-screen.png"));
});

test("reorders localImage attachments via orderIndex even when tile fiber omits localPath", () => {
  const core = loadCore();
  const params = {
    input: [
      { type: "text", text: "先看 @Image #2（蓝图），再看 @Image #1（红图）", text_elements: [] },
      { type: "localImage", path: "/var/folders/tmp/codex-clipboard-red.png" },
      { type: "localImage", path: "/var/folders/tmp/codex-clipboard-blue.png" },
    ],
  };
  const poolEntries = [
    { refKey: "k1", num: 1, localPath: "", src: "data:image/png;base64,AAA", filename: "red.png", orderIndex: 0, chipConfirmed: true },
    { refKey: "k2", num: 2, localPath: "", src: "data:image/png;base64,BBB", filename: "blue.png", orderIndex: 1, chipConfirmed: true },
  ];
  const { params: next } = core.codexPlusImageCapsuleSyncTurnParams(params, { poolEntries });
  assert.deepEqual(
    Array.from(next.input.filter((x: any) => x.type === "localImage").map((x: any) => x.path)),
    ["/var/folders/tmp/codex-clipboard-blue.png", "/var/folders/tmp/codex-clipboard-red.png"],
  );
  const mapText = next.input[next.input.length - 1].text;
  assert.ok(mapText.includes("Attached image 1 (raw tag [Image #1]) = user's [Image #2] (blue.png)"));
  assert.ok(mapText.includes("Attached image 2 (raw tag [Image #2]) = user's [Image #1] (red.png)"));
});

test("does not touch structured Codex control envelopes", () => {
  const core = loadCore();
  const params = {
    input: [
      {
        type: "text",
        text: "<heartbeat>ok</heartbeat>",
        text_elements: [{ byteRange: { start: 0, end: 0 }, placeholder: "codex-question-reply:q1" }],
      },
    ],
  };
  const { params: next } = core.codexPlusImageCapsuleSyncTurnParams(params, {
    poolEntries: [{ refKey: "k1", num: 1, localPath: "/tmp/a.png", chipConfirmed: true }],
  });
  assert.equal(next, params);
});

test("PlainMessage 跨文本、行内代码和已渲染胶囊隐藏映射，重复扫描不影响正文和后文", () => {
  const core = loadCore();
  const map = core.codexPlusImageCapsuleBuildMapBlock({ currentImages: [{ number: 2, filename: "a.png" }] });
  const nodes: any[] = [];
  const element = (tagName: string, textContent: string) => ({
    tagName, textContent, nodeType: 1, matches: () => false,
    getAttribute: () => null as string | null,
  });
  const text = (nodeValue: string): any => ({
    nodeType: 3, nodeValue,
    splitText(at: number) {
      const rest = text(this.nodeValue.slice(at));
      this.nodeValue = this.nodeValue.slice(0, at);
      nodes.splice(nodes.indexOf(this) + 1, 0, rest);
      return rest;
    },
    replaceWith(el: any) { nodes.splice(nodes.indexOf(this), 1, el); },
  });
  const plain = {
    childNodes: nodes, closest: () => null,
    ownerDocument: { createElement: () => ({
      ...element("SPAN", ""), matches: (s: string) => s.includes("image-map-text"),
      setAttribute() {}, append(child: any) { this.textContent = child.nodeValue; },
    }) },
  };
  const bubble = {
    get textContent() { return nodes.map(n => n.nodeValue ?? n.textContent).join(""); },
    querySelector: (s: string) => s.includes("PlainMessage-") ? plain : null,
    querySelectorAll: () => [],
  };
  const render = (value: string) => {
    nodes.length = 0;
    value.split("`").forEach((s, i) => nodes.push(i % 2 ? element("CODE", s) : text(s)));
  };
  const before = "[Image #2] 好的 `行内代码`";
  const after = "\n保留后文";
  render(before + "\n\n" + map + after);
  const row = nodes.find(node => node.nodeValue?.includes("Attached image 1"));
  const [first, last] = row.nodeValue.split("[Image #1]");
  nodes.splice(nodes.indexOf(row), 1, text(first), {
    ...element("SPAN", ""), getAttribute: (name: string) => name === "data-codex-plus-inline-img" ? "1" : null,
  }, text(last));
  for (let pass = 0; pass < 2; pass++) {
    const found = core.codexPlusImageCapsuleFindRenderedMap(bubble);
    assert.deepEqual(Array.from(core.codexPlusImageCapsuleMappedNumbers(found.text)), [2]);
    assert.equal(nodes.filter(n => !found.blocks.includes(n)).map(n => n.nodeValue ?? n.textContent).join(""),
      "[Image #2] 好的 行内代码" + after);
  }
  for (const example of [map.slice(0, -1), "```text\n" + map + "\n```", map + " 用户示例"]) {
    nodes.splice(0, nodes.length, text(example));
    assert.equal(core.codexPlusImageCapsuleFindRenderedMap(bubble).blocks.length, 0);
    assert.equal(nodes[0].nodeValue, example);
  }
  const [left, right] = map.split("a.png");
  nodes.splice(0, nodes.length, text(left), element("BUTTON", "用户操作"), text(right));
  assert.equal(core.codexPlusImageCapsuleFindRenderedMap(bubble).blocks.length, 0);
});

test("CommonMark 把结束语并入最后一个列表项时仍能识别完整映射，保留混合正文", () => {
  const core = loadCore();
  const mock = (textContent: string) => ({
    textContent, closest: () => null, querySelector: () => null, matches: () => false,
    nextElementSibling: null as any,
  });
  for (const kind of ["currentImages", "historyImages"]) {
    const lines = core.codexPlusImageCapsuleBuildMapBlock({
      [kind]: [{ number: 7, filename: "图.png" }, { number: 12, filename: "对照.png" }],
    }).replaceAll("`", "").split("\n");
    const start = mock(lines.slice(0, 2).join("\n"));
    const entries = lines.slice(2, -1).map((s: string) => ({ ...mock(s.slice(2)), tagName: "LI" }));
    const list = { ...mock(""), tagName: "UL", children: entries };
    Object.defineProperty(list, "textContent", { get: () => entries.map((li: any) => li.textContent).join("\n") });
    start.nextElementSibling = list;
    list.nextElementSibling = mock("映射后的用户正文");
    const bubble = { querySelectorAll: () => [start, ...entries, list.nextElementSibling] };
    entries.at(-1).textContent += "\n" + lines.at(-1);
    const result = core.codexPlusImageCapsuleFindRenderedMap(bubble);
    assert.deepEqual(Array.from(result.blocks), [start, list]);
    if (kind === "currentImages") assert.deepEqual(Array.from(core.codexPlusImageCapsuleMappedNumbers(result.text)), [7, 12]);
    entries.at(-1).textContent += " 后文";
    assert.equal(core.codexPlusImageCapsuleFindRenderedMap(bubble).blocks.length, 0);
    entries.at(-1).textContent = entries.at(-1).textContent.slice(0, -3);
    entries.unshift({ ...mock("用户自己的列表项"), tagName: "LI" });
    assert.equal(core.codexPlusImageCapsuleFindRenderedMap(bubble).blocks.length, 0);
  }
});

test("混合映射的历史标题和结尾都并入列表时可读出本轮编号", () => {
  const core = loadCore();
  const map = core.codexPlusImageCapsuleBuildMapBlock({ currentImages: [{ number: 3 }], historyImages: [{ number: 1, filename: "a.png" }] });
  const [open, title, current, heading, history, closing] = map.replaceAll(String.fromCharCode(96), "").split("\n");
  const list = { tagName: "UL", children: [
    { tagName: "LI", textContent: current.slice(2) + heading },
    { tagName: "LI", textContent: history.slice(2) + closing },
  ], textContent: map };
  const header = { textContent: open + title, nextElementSibling: list, closest: () => null, querySelector: () => null };
  const found = core.codexPlusImageCapsuleFindRenderedMap({ querySelectorAll: () => [header] });
  assert.deepEqual(Array.from(found.blocks), [header, list]);
});

test("带图的桥接、结构化提问和输出约束保持原样，兼容两种文本标注字段", () => {
  const core = loadCore();
  const run = (params: any) => core.codexPlusImageCapsuleSyncTurnParams(params).params;
  for (const body of [
    "[DOT_BRIDGE mode=full]\n看 @Image #1\n## My request:\n数据",
    "## My request for Codex:\n[DOT_BRIDGE mode=delta]\n看 @Image #1",
    "<codex_multi_user_message><body>[DOT_BRIDGE mode=full]\n看 @Image #1</body></codex_multi_user_message>",
  ]) {
    const params = { input: message(body, "x.png") };
    assert.equal(run(params), params);
  }
  for (const field of ["outputSchema", "output_schema"]) {
    const params = { [field]: {}, input: message("@Image #2", "x.png") };
    assert.equal(run(params), params);
  }
  for (const field of ["text_elements", "textElements"]) {
    const params = { input: [{ type: "text", text: "@Image #1", [field]: [{ placeholder: "codex-question-reply:123" }] }] };
    assert.equal(run(params), params);
    const prefix = "图 @Image #1 后面 ";
    const start = Buffer.byteLength(prefix);
    const elem = { byteRange: { start, end: start + 6 }, placeholder: "@my.js" };
    const [text, image] = message(prefix + "@my.js", "x.png");
    const out = run({ input: [{ ...text, [field]: [elem] }, image] }).input[0];
    const range = out[field][0].byteRange;
    assert.equal(Buffer.from(out.text).subarray(range.start, range.end).toString(), "@my.js");
    assert.equal(elem.byteRange.start, start);
    assert.equal("text_elements" in out, field === "text_elements");
  }
});

test("finds the complete rendered map across Markdown siblings without hiding adjacent user text", () => {
  const core = loadCore();
  const nodes = [
    { textContent: "我的正文 [Image #7]" },
    { textContent: "[[codex-max-image-map]] Inline image references ([Image #N] / 图片N / 图N)" },
    { textContent: "Attached image 1 (raw tag [Image #1]) = user's [Image #7] (a.png)" },
    { textContent: "Always resolve every [Image #N], 图片N, or 图N mentioned by the user to its exact mapped image above." },
    { textContent: "还有一句正文" },
  ].map((node) => Object.assign(node, {
    closest: () => null,
    querySelector: () => null,
    matches: () => false,
    nextElementSibling: null as any,
  }));
  nodes.forEach((node, i) => node.nextElementSibling = nodes[i + 1] || null);
  const bubble = { querySelectorAll: () => nodes };
  const map = core.codexPlusImageCapsuleFindRenderedMap(bubble);
  assert.deepEqual(Array.from(map.blocks), nodes.slice(1, 4));
  assert.deepEqual(Array.from(core.codexPlusImageCapsuleMappedNumbers(map.text)), [7]);

  nodes[1].closest = () => ({}) as any;
  assert.equal(core.codexPlusImageCapsuleFindRenderedMap(bubble).blocks.length, 0);
  nodes[1].closest = () => null;
  nodes[2].nextElementSibling = null;
  assert.equal(core.codexPlusImageCapsuleFindRenderedMap(bubble).blocks.length, 0);
});

test("marks the element before each hidden map block instead of selecting it with :has()", () => {
  const core = loadCore();
  const el = () => {
    const attrs = new Map<string, string>();
    return {
      attrs,
      previousElementSibling: null as any,
      getAttribute: (name: string) => attrs.get(name) ?? null,
      setAttribute: (name: string, value: string) => { attrs.set(name, value); writes++; },
      removeAttribute: (name: string) => { attrs.delete(name); writes++; },
    };
  };
  let writes = 0;
  const attr = "data-codex-plus-image-map-before-hidden";
  const [text, spacer, mapStart, mapEnd, stale] = [el(), el(), el(), el(), el()];
  spacer.previousElementSibling = text;
  mapStart.previousElementSibling = spacer;
  mapEnd.previousElementSibling = mapStart;
  stale.attrs.set(attr, "true");
  const root = { querySelectorAll: () => [text, spacer, mapStart, mapEnd, stale].filter(node => node.attrs.has(attr)) };
  core.codexPlusImageCapsuleSyncBeforeHidden(root, [spacer, mapStart, mapEnd]);
  assert.equal(text.attrs.get(attr), "true", "the user's last paragraph loses its bottom margin, as with the old sibling rule");
  assert.equal(mapEnd.attrs.has(attr), false);
  assert.equal(stale.attrs.has(attr), false, "a marker whose next block is no longer hidden is removed");
  const settled = writes;
  core.codexPlusImageCapsuleSyncBeforeHidden(root, [spacer, mapStart, mapEnd]);
  assert.equal(writes, settled, "an unchanged page gets no DOM writes");
  core.codexPlusImageCapsuleSyncBeforeHidden(root, []);
  assert.equal(root.querySelectorAll().length, 0, "disabling the extension leaves no marker behind");
  assert.match(source, /\.rich-text-user-turn > \[\$\{codexPlusImageCapsuleBeforeHiddenAttr\}="true"\] \{\s*margin-bottom: 0 !important;/);
  assert.doesNotMatch(source, /:has\(\+/, "a universal :has(+ …) subject makes every DOM insertion restyle hundreds of elements");
});

test("takes current attachment ordinal from rendered rows even when filenames and history contain references", () => {
  const core = loadCore();
  const text = "Attached image 1 (raw tag [Image #1]) = user's [Image #9] (a.png)\n"
    + "Attached image 2 (raw tag [Image #2]) = user's [Image #4] (b.png)\n"
    + "Earlier turns in this conversation: [Image #1] = old.png";
  assert.deepEqual(Array.from(core.codexPlusImageCapsuleMappedNumbers(text)), [9, 4]);
  assert.deepEqual(Array.from(core.codexPlusImageCapsuleMappedNumbers(text.replace("Attached image 2", "Attached image 3"))), []);
});

test("finds only preceding image buttons in the same sent turn when native classes are absent", () => {
  const core = loadCore();
  const oldTile = {};
  const bubble: any = { parentElement: null, contains: () => false };
  const candidate = (position: number, excluded = false, caption = "") => ({
    parentElement: { closest: () => null },
    textContent: caption,
    contains: () => false,
    closest: () => excluded ? {} : null,
    compareDocumentPosition: () => position,
    querySelector: () => ({}),
  });
  const inline = candidate(4);
  const afterBubble = candidate(2);
  const composer = candidate(4, true);
  const file = candidate(4, false, "PDF");
  const outer = {
    querySelectorAll: (selector: string) => selector === "[data-user-message-bubble]"
      ? [bubble, {}] : [oldTile],
  };
  bubble.parentElement = {
    parentElement: outer,
    querySelectorAll: (selector: string) => {
      if (selector === "[data-user-message-bubble]") return [bubble];
      if (selector.startsWith(".composer-attachment-surface")) return [];
      return [inline, afterBubble, composer, file];
    },
  };
  assert.deepEqual(Array.from(core.codexPlusImageCapsuleSentTiles(bubble, 1)), [inline]);
  assert.deepEqual(Array.from(core.codexPlusImageCapsuleSentTiles(bubble, 2)), []);
  assert.deepEqual(Array.from(core.codexPlusImageCapsuleSentTiles(bubble, 0)), []);
});

function editMap(text: string) {
  const transactions: any[] = [];
  const state = {
    doc: {
      childCount: 1,
      child: () => ({
        isTextblock: true, nodeSize: text.length + 2,
        forEach(fn: Function) { fn({ isText: true, textContent: text }, 0); },
      }),
    },
    // 与 ProseMirror 一样，每次读取 tr 都会得到新的事务。
    get tr() {
      return {
        deletions: [] as number[][],
        delete(from: number, to: number) { this.deletions.push([from, to]); return this; },
        setMeta() { return this; },
      };
    },
  };
  loadCore().codexPlusImageCapsuleStripMapFromEditor({
    state, dispatch(tr: any) { transactions.push(...tr.deletions); },
  });
  return transactions;
}

test("re-edit preserves surrounding text, even for history-only mapping and a literal marker", () => {
  const core = loadCore();
  const before = "解释 [[codex-max-image-map]] 后继续 [Image #7]";
  const after = "这段后文也要保留";
  for (const key of ["currentImages", "historyImages"]) {
    const map = core.codexPlusImageCapsuleBuildMapBlock({ [key]: [{ number: 7, filename: "图片.png" }] });
    const mixed = before + "\n" + map + "\n" + after;
    assert.deepEqual(editMap(mixed), [[1 + before.length, 2 + before.length + map.length]]);
    assert.equal(core.codexPlusImageCapsuleStripMapLines(mixed), before + "\n" + after);
    assert.equal(core.codexPlusImageCapsuleStripMapLines(map), "");
  }
  assert.deepEqual(editMap(before), []);
  const result = core.codexPlusImageCapsuleSyncTurnParams({
    input: [{ type: "text", text: before }, { type: "localImage", path: "/tmp/test.png" }],
  }, { poolEntries: [{ num: 7, localPath: "/tmp/test.png", orderIndex: 0, chipConfirmed: true }] });
  assert.equal(result.params.input[0].text, before);
  assert.equal(result.params.input.filter((item: any) => item.type === "localImage").length, 1);
});

test("regenerating an image mapping twice leaves no empty text items or duplicate markers", () => {
  const core = loadCore();
  const opts = { poolEntries: [{ num: 7, localPath: "/tmp/test.png", orderIndex: 0, chipConfirmed: true }] };
  const params = { input: [{ type: "text", text: "看 [Image #7]" }, { type: "localImage", path: "/tmp/test.png" }] };
  const first = core.codexPlusImageCapsuleSyncTurnParams(params, opts).params;
  const again = core.codexPlusImageCapsuleSyncTurnParams(first, opts).params;
  assert.equal(JSON.stringify(again), JSON.stringify(first));
});
