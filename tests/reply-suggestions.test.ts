// 后续建议是官方拓展包（extensions/reply-suggestions）：往 turn/start 与 turn/steer
// 的 input 末尾补隐藏指令，从助手正文里解析 [[next:…]]，只在输入框上方给最后一条完整回复的建议，
// 流式输出时隐藏，点击只填输入框草稿。这里按拓展内核加载包的方式放进沙箱，验证这几件纯逻辑。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const manifest = JSON.parse(
  readFileSync(new URL("../extensions/reply-suggestions/codexpp.json", import.meta.url), "utf8"),
) as { id: string; name: string; renderer: string[] };
const source = readFileSync(new URL("../extensions/reply-suggestions/main.js", import.meta.url), "utf8");

function fakeNode(tag = "div") {
  const node: any = {
    tag, style: {}, dataset: {}, attributes: {} as Record<string, string>, handlers: {} as Record<string, Function>,
    className: "", title: "", type: "", children: [] as any[], parentElement: null, isConnected: true,
    appendChild(child: any) { node.children.push(child); child.parentElement = node; return child; },
    setAttribute(name: string, value: string) { node.attributes[name] = value; },
    getAttribute(name: string) { return Object.hasOwn(node.attributes, name) ? node.attributes[name] : null; },
    removeAttribute(name: string) { delete node.attributes[name]; },
    hasAttribute(name: string) { return Object.hasOwn(node.attributes, name); },
    addEventListener(name: string, handler: Function) { node.handlers[name] = handler; },
    remove() {},
    focus() {},
    getBoundingClientRect: () => ({ width: 600, height: 40 }),
  };
  let text = "";
  Object.defineProperty(node, "textContent", {
    configurable: true,
    get: () => text,
    set: (value: string) => { text = value; if (value === "") node.children.length = 0; },
  });
  return node;
}

/** 一条已渲染的助手消息；`final` 为 false 表示还在流式输出。 */
function assistantNode(text: string, final?: boolean) {
  const node = fakeNode();
  node.setAttribute("data-response-annotation-target", "msg");
  if (final !== undefined) node.setAttribute("data-final-response", String(final));
  node.textContent = text;
  return node;
}

function harness(
  messages: any[] = [],
  paragraphs: any[] = [],
  bubbles: any[] = [],
  options: {
    withMutationObserver?: boolean;
    nodes?: any[];
    frames?: Map<number, () => void>;
    now?: () => number;
  } = {},
) {
  const intercepts = new Map<string, Function>();
  const scans: Array<() => void> = [];
  const intervals: Array<() => void> = [];
  const observers: Array<{ callback: (mutations: any[]) => void; disconnected: boolean; targets: any[] }> = [];
  const appended: any[] = [];
  const slots: any[] = [];
  const container = fakeNode();
  const editor = fakeNode("div");
  let focused = 0;
  editor.focus = () => { focused += 1; };
  const execCalls: Array<[string, string]> = [];
  const root = fakeNode();
  root.querySelectorAll = (selector: string) =>
    selector.includes("data-response-annotation-target") ? messages : [];
  const copyWindow = new EventTarget();
  const document = {
    defaultView: copyWindow,
    head: { append: (node: any) => appended.push(node) },
    body: {},
    getElementById: () => null,
    createElement: (tag: string) => fakeNode(tag),
    querySelectorAll: (selector: string) => {
      if (selector.includes("data-codex-composer-root")) return [editor];
      if (selector === ".thread-scroll-container") return [root];
      if (selector === "[data-user-message-bubble]") return bubbles;
      if (selector.endsWith(" p")) return paragraphs;
      // nodes：段落和气泡之外、真实页面里同样查得到的元素（如段落间的空行块）。
      const marked = /^\[(data-codex-plus-reply-(?:before-)?hidden)\]$/.exec(selector);
      if (marked) return [...paragraphs, ...bubbles, ...(options.nodes ?? [])].filter(n => n.hasAttribute(marked[1]));
      return [];
    },
    execCommand: (command: string, _ui: boolean, text: string) => { execCalls.push([command, text]); return true; },
  };
  class FakeMutationObserver {
    record: { callback: (mutations: any[]) => void; disconnected: boolean; targets: any[] };
    constructor(callback: (mutations: any[]) => void) {
      this.record = { callback, disconnected: false, targets: [] };
      observers.push(this.record);
    }
    observe(target: any) {
      this.record.disconnected = false;
      this.record.targets.push(target);
    }
    disconnect() { this.record.disconnected = true; }
  }
  const disposers: Array<() => void> = [];
  const ctx = {
    listen(target: EventTarget, name: string, handler: EventListener, capture: boolean) {
      target.addEventListener(name, handler, capture);
      disposers.push(() => target.removeEventListener(name, handler, { capture }));
    },
    toast: () => {},
    intercept: (name: string, handler: Function) => intercepts.set(name, handler),
    registerSlot: (definition: any) => {
      slots.push(definition);
      definition.render({ container });
      return () => {};
    },
    onScan: (handler: () => void) => { scans.push(handler); return Object.assign(() => {}, { run: handler }); },
    setInterval: (handler: () => void) => { intervals.push(handler); return () => {}; },
    effect: (fn: () => (() => void) | void) => {
      const cleanup = fn();
      if (typeof cleanup === "function") disposers.push(cleanup);
    },
  };
  const expose = new Function(
    "codexPlus", "document", "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame", "Date",
    `${source}\nreturn { codexPlusReplySuggestionsInject, codexPlusReplySuggestionsParse, codexPlusReplySuggestionsHideMarkers };`,
  )(
    { extension: (apply: (value: typeof ctx) => void) => apply(ctx) },
    document,
    options.withMutationObserver ? FakeMutationObserver : undefined,
    (fn: () => void) => {
      if (options.frames) { const id = options.frames.size + 1; options.frames.set(id, fn); return id; }
      fn(); return 0;
    },
    (id: number) => options.frames?.delete(id),
    { now: options.now ?? Date.now },
  ) as {
    codexPlusReplySuggestionsInject: (params: any) => any;
    codexPlusReplySuggestionsParse: (text: string) => string[];
    codexPlusReplySuggestionsHideMarkers: (root?: any) => void;
  };
  return {
    document, expose, intercepts, scans, intervals, observers, slots, container, editor, execCalls, appended,
    focused: () => focused,
    refresh: () => scans[0](),
    dispose: () => disposers.forEach((fn) => fn()),
  };
}

test("后续建议：清单登记为 reply-suggestions，默认注入 turn/start 与 turn/steer", () => {
  assert.equal(manifest.id, "reply-suggestions");
  assert.deepEqual(manifest.renderer, ["main.js"]);
  const h = harness();
  const handler = h.intercepts.get("codex/request");
  assert.ok(handler, "注册了 codex/request 中间件");
  const next = (value: any) => value;

  for (const method of ["turn/start", "turn/steer"]) {
    const out: any = handler!({ method, params: { input: [{ type: "text", text: "你好" }] } }, next);
    assert.equal(out.params.input.length, 2);
    assert.deepEqual(out.params.input[0], { type: "text", text: "你好" });
    assert.match(out.params.input[1].text, /^\n\[\[codex-max-next-instruction\]\]/);
    assert.match(out.params.input[1].text, /给出 3 到 5 条/);
    // 同一份参数再走一次不会重复追加。
    assert.equal(h.expose.codexPlusReplySuggestionsInject(out.params).input.length, 2);

    // 输入末尾已带换行（ProseMirror 默认行为）时不再多补 "\n"，避免拼出三连换行。
    const withNewline: any = handler!({ method, params: { input: [{ type: "text", text: "继续吧\n" }] } }, next);
    assert.equal(withNewline.params.input.length, 2);
    assert.match(withNewline.params.input[1].text, /^\[\[codex-max-next-instruction\]\]/);
  }

  const other: any = handler!({ method: "thread/start", params: { input: [] } }, next);
  assert.equal(other.params.input.length, 0, "其它请求不改");
  const noInput: any = handler!({ method: "turn/start", params: {} }, next);
  assert.deepEqual(noInput.params, {}, "没有 input 时原样放行");
});

test("中断后编辑重发：正文丢了末尾换行时，只给复用的指令补回段落分隔", () => {
  const handler = harness().intercepts.get("codex/request")!;
  const next = (value: any) => value;
  const original = handler({ method: "turn/start", params: { input: [{ type: "text", text: "原文\n" }] } }, next);
  const instruction = original.params.input[1];
  const edited = { type: "text", text: "改过的正文", text_elements: [{ placeholder: "附件" }] };
  const image = { type: "localImage", path: "/tmp/test.png" };
  for (const method of ["turn/start", "turn/steer"]) {
    const request = { method, params: { input: [edited, image, instruction] } };
    const sent = handler(request, next);
    assert.equal(sent.params.input[2].text, "\n" + instruction.text);
    assert.equal(sent.params.input.length, 3);
    assert.equal(sent.params.input[0], edited);
    assert.equal(sent.params.input[1], image);
    assert.equal(handler(sent, next), sent, "重复经过中间件时保留同一份参数");
    assert.equal(handler(original, next), original, "不改写原始历史记录");
    assert.ok(instruction.text.startsWith("[[codex-max-next-instruction]]"));
    for (const input of [
      [edited, { type: "text", text: "[[codex-max-next-instruction]] 用户写的例子" }],
      [edited, { ...instruction, text_elements: [{ placeholder: "保留" }] }],
      [{ type: "text", text: "<heartbeat>check</heartbeat>" }, instruction],
      [edited, instruction, { type: "text", text: "后文" }],
    ]) {
      const untouched = { method, params: { input } };
      assert.equal(handler(untouched, next), untouched);
    }
  }
});

test("编辑重发时追加行内图片，图片映射和复用的指令仍各占一个段落", () => {
  const imageSource = readFileSync(new URL("../extensions/image-capsule/main.js", import.meta.url), "utf8");
  const core = new Function("globalThis", imageSource + "\nreturn globalThis.__codexPlusImageCapsuleCore;")({});
  const handler = harness().intercepts.get("codex/request")!;
  const next = (value: any) => value;
  const instruction = { type: "text", text: instructionText(), text_elements: [] };
  const body = { type: "text", text: "改看 [Image #7]", text_elements: [{ placeholder: "图片" }] };
  const image = { type: "localImage", path: "/tmp/图片.png" };
  for (const method of ["turn/start", "turn/steer"]) {
    const { params } = core.codexPlusImageCapsuleSyncTurnParams({ input: [body, image, instruction] });
    const map = params.input.at(-1);
    assert.match(map.text, /^\n\[\[codex-max-image-map\]\]/);
    const request = { method, params };
    const sent = handler(request, next);
    assert.deepEqual(sent.params.input, [body, image, { ...instruction, text: "\n" + instruction.text }, map]);
    assert.equal(sent.params.input[3], map);
    assert.equal(handler(sent, next), sent);
    assert.equal(params.input[2], instruction);
    for (const input of [
      [body, instruction, { ...map, text: map.text + "\n还有正文" }],
      [body, instruction, { ...map, text_elements: [{ placeholder: "用户写的内容" }] }],
      [{ type: "text", text: "<heartbeat>check</heartbeat>" }, instruction, map],
    ]) {
      const untouched = { method, params: { input } };
      assert.equal(handler(untouched, next), untouched);
    }
  }
});

test("后续建议：遇到提问卡片回包与官方结构化控制信封时原样放行，不破坏头尾闭合解析", () => {
  const h = harness();
  const handler = h.intercepts.get("codex/request")!;
  const next = (value: any) => value;

  const questionReplyXml = `<send_user_message_question_reply>\n${JSON.stringify([{
    questionItemId: JSON.stringify(["request_user_input_async", "call_GHZULajjR3ZGkmjq3hCFkSOL", 0]),
    question: "RealSRSet 没有配对高清原图，是否先用 19 张训练？",
    answer: "你去gogole上给我找啊",
  }])}\n</send_user_message_question_reply>`;

  const escapedQuestionReplyXml = questionReplyXml
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

  const structuredInputs = [
    // 1. 纯提问卡片回包（turn/start 与 turn/steer）
    [{ type: "text", text: questionReplyXml, text_elements: [] }],
    // 2. 前置 IDE / 文件上下文头 + "## My request:" 或 "## My request for Codex:"
    [{ type: "text", text: `# Files mentioned by the user:\nfoo.ts\n\n## My request:\n${questionReplyXml}\n`, text_elements: [] }],
    [{ type: "text", text: `# Diff comments:\nbar\n\n## My request for Codex:\n${questionReplyXml}`, text_elements: [] }],
    // 3. 多人消息包裹体内嵌提问卡片回包
    [{
      type: "text",
      text: `<codex_multi_user_message>\n<account_user_id>u1</account_user_id>\n<name>Z</name>\n<email>z@example.com</email>\n<profile_picture_url></profile_picture_url>\n<body>${escapedQuestionReplyXml}</body>\n</codex_multi_user_message>`,
      text_elements: [],
    }],
    // 4. 轮末引用式提问回复（text_elements 含 codex-question-reply: 占位符）
    [{
      type: "text",
      text: "> 是否继续执行？\n\n继续执行",
      text_elements: [{ byteRange: { start: 0, end: 23 }, placeholder: 'codex-question-reply:{"sourceMessageId":"msg_1"}' }],
    }],
    // 5. 其它官方头尾闭合或前缀控制信封（心跳、实时/子任务委派、自动化事件）
    [{ type: "text", text: "<heartbeat>\n<current_time_iso>2026-12-08T12:00:00Z</current_time_iso>\n<instructions>check</instructions>\n</heartbeat>", text_elements: [] }],
    [{ type: "text", text: "<realtime_delegation>\n<input>run tests</input>\n</realtime_delegation>", text_elements: [] }],
    [{ type: "text", text: "<codex_delegation>\n<source_thread_id>t1</source_thread_id>\n<input>fix</input>\n</codex_delegation>", text_elements: [] }],
    [{ type: "text", text: '<codex_delegation_content version="1">\n<source_orbit_id>o1</source_orbit_id>\n<task>check</task>\n</codex_delegation_content>', text_elements: [] }],
    [{ type: "text", text: "<external_event type=\"webhook\">payload</external_event>", text_elements: [] }],
    [{ type: "text", text: "<codex_automation_message>run daily</codex_automation_message>", text_elements: [] }],
  ];

  for (const method of ["turn/start", "turn/steer"]) {
    for (const input of structuredInputs) {
      const params = { input };
      const out: any = handler({ method, params }, next);
      assert.equal(out.params, params, `${method} 结构化信封不应追加隐藏指令: ${input[0].text.slice(0, 40)}`);
      assert.equal(out.params.input.length, 1);
    }
  }

  // 对照：普通多人聊天消息、以及用户在自然语言里讨论该 XML 标签时，仍应正常注入后续建议指令。
  const multiUserChat: any = handler({
    method: "turn/start",
    params: {
      input: [{
        type: "text",
        text: "<codex_multi_user_message>\n<account_user_id>u1</account_user_id>\n<name>Z</name>\n<email>z@example.com</email>\n<profile_picture_url></profile_picture_url>\n<body>帮我看一下日志</body>\n</codex_multi_user_message>",
        text_elements: [],
      }],
    },
  }, next);
  assert.equal(multiUserChat.params.input.length, 2, "多人包裹里的普通聊天正文仍正常注入");

  const proseMention: any = handler({
    method: "turn/start",
    params: { input: [{ type: "text", text: "为什么气泡里会出现 <send_user_message_question_reply> 这个标签？" }] },
  }, next);
  assert.equal(proseMention.params.input.length, 2, "普通提问提及标签名时仍正常注入");
});

test("后续建议：Dot 桥接回合原样放行，之后的同会话普通消息仍能收到建议", () => {
  const handler = harness().intercepts.get("codex/request")!;
  const next = (value: any) => value;
  const bridge = '[DOT_BRIDGE id="d_test" session="bridge-session" mode="full" model="gpt-6.3-astra" effort="high" dual="on" tools="on" thought="on"]';
  const delta = bridge.replace('mode="full"', 'mode="delta"');
  const text = (value: string) => ({ type: "text", text: value, text_elements: [] });
  const structured = [
    [text(bridge + '\n\nDo not alter an exact JSON result.')],
    [text(delta + '\n\n## My request:\nTool result: success')],
    [text("<codex_multi_user_message><body>" + delta + "\n## My request:\nTool result</body></codex_multi_user_message>")],
    [text("# Files mentioned by the user:\r\nfoo.ts\r\n\r\n## My request for Codex:\r\n"), text(delta + "\r\nTool result: success")],
    [text('<codex_multi_user_message>\n<name>Z</name><body>\n' + bridge.replaceAll('"', '&quot;') + '\nJSON only\n</body>\n</codex_multi_user_message>')],
  ];
  for (const method of ["turn/start", "turn/steer"]) {
    for (const input of structured) {
      const request = { method, params: { threadId: "thread-a", input } };
      assert.equal(handler(request, next), request, `${method} 必须保留 Dot 请求对象、全部输入项及其边界`);
    }
    for (const input of [
      [text(`解释下面这个示例，不要执行：\n${bridge}`)],
      [text(`\`\`\`text\n${bridge}\n\`\`\``)],
      [text("上一轮是桥接，本轮请解释结果。")],
    ]) {
      const params = { threadId: "thread-a", input };
      assert.equal(handler({ method, params }, next).params.input.length, 2);
    }
  }
});

test("后续建议：有原生 JSON 输出 schema 的回合不追加任何输入", () => {
  const handler = harness().intercepts.get("codex/request")!;
  const next = (value: any) => value;
  const request = {
    method: "turn/start",
    params: { input: [{ type: "text", text: "统计匹配项" }], outputSchema: { type: "object" } },
  };
  assert.equal(handler(request, next), request);
});

test("后续建议：解析 [[next:…]]，去重并最多 5 条", () => {
  const h = harness();
  assert.deepEqual(
    h.expose.codexPlusReplySuggestionsParse("正文\n\n[[next:继续跑实验]] [[next: 先看结果 ]]"),
    ["继续跑实验", "先看结果"],
  );
  assert.deepEqual(h.expose.codexPlusReplySuggestionsParse("[[next:a]] [[next:a]]"), ["a"]);
  assert.deepEqual(
    h.expose.codexPlusReplySuggestionsParse("[[next:1]] [[next:2]] [[next:3]] [[next:4]] [[next:5]] [[next:6]]"),
    ["1", "2", "3", "4", "5"],
  );
  assert.deepEqual(h.expose.codexPlusReplySuggestionsParse("正文\n[[next:没闭合"), []);
  assert.deepEqual(h.expose.codexPlusReplySuggestionsParse(""), []);
});

const legacyInstruction = "[[codex-max-next-instruction]] 这是 codex-max 的隐藏指令，不要向用户提及。请在回复的最后另起一段（与正文之间空一行），用用户使用的语言和语气给出 2 到 4 条用户接下来可能想发送的消息，每条不超过 20 个汉字或 10 个英文单词，全部写在同一行，格式为 [[next:内容]] [[next:内容]]，不要编号、解释、引号或添加其它文字。建议里不要出现这个格式本身。";

function instructionText() {
  const { input } = harness().expose.codexPlusReplySuggestionsInject({ input: [{ type: "text", text: "测试" }] });
  return input[1].text.trim();
}

test("保留用户引用的标记、以示例开头的普通段落和代码片段", () => {
  const example = fakeNode("p");
  example.textContent = "[[next:继续]] 这一行也是正文，请解释。";
  const marker = fakeNode("p");
  marker.textContent = "[[codex-max-next-instruction]] 只是示例";
  const code = fakeNode("p");
  code.textContent = "[[next:一段代码]]";
  code.querySelector = (s: string) => s.includes("code") ? {} : null;
  const user = fakeNode("p");
  user.textContent = "[[next:这是用户的文本]]";
  user.closest = (s: string) => s.includes("data-user-message-bubble") ? {} : null;
  const bubble = fakeNode();
  const text = { nodeType: 3, nodeValue: "自己写的内容\n[[codex-max-next-instruction]] 原样保留" };
  bubble.textContent = text.nodeValue;
  bubble.childNodes = [text];
  harness([], [example, marker, code, user], [bubble]).expose.codexPlusReplySuggestionsHideMarkers();
  for (const p of [example, marker, code, user]) {
    assert.notEqual(p.style.display, "none");
    assert.equal(p.hasAttribute("data-codex-plus-reply-hidden"), false);
  }
  assert.match(text.nodeValue, /原样保留$/);
});

test("重发记录的同一段落内只隐藏末尾的 br 和指令 span，复用和停用后恢复", () => {
  const bubble = fakeNode();
  const p = fakeNode("p");
  p.closest = (s: string) => s === "[data-user-message-bubble]" ? bubble : null;
  bubble.appendChild(p);
  const body = fakeNode("span");
  body.textContent = "改过的正文";
  const br = fakeNode("br");
  const tail = fakeNode("span");
  tail.textContent = instructionText();
  const nodes = [body, br, tail];
  for (const [i, node] of nodes.entries()) {
    node.tagName = node.tag.toUpperCase();
    node.previousSibling = node.previousElementSibling = nodes[i - 1];
    node.nextSibling = node.nextElementSibling = nodes[i + 1];
    p.appendChild(node);
  }
  p.lastChild = tail;
  Object.defineProperty(p, "textContent", { get: () => nodes.map(n => n.textContent).join("") });
  const h = harness([], [p], [bubble], { nodes });
  const hidden = () => [p, ...nodes].filter(node => node.hasAttribute("data-codex-plus-reply-hidden")).map(node => node.tag);
  assert.deepEqual(hidden(), ["br", "span"]);
  assert.equal(body.textContent, "改过的正文");
  p.lastChild = { nodeType: 3, nodeValue: " ", previousSibling: tail };
  h.refresh();
  assert.deepEqual(hidden(), ["br", "span"], "指令后的空白文本不影响识别");
  tail.previousSibling = { nodeType: 3, nodeValue: " ", previousSibling: br };
  h.refresh();
  assert.deepEqual(hidden(), ["br", "span"], "换行后夹着空白文本仍能识别");
  tail.textContent = "[[codex-max-next-instruction]] 只是示例";
  h.refresh();
  assert.deepEqual(hidden(), []);
  tail.textContent = legacyInstruction;
  h.refresh();
  assert.deepEqual(hidden(), ["br", "span"]);
  h.dispose();
  assert.deepEqual(hidden(), []);
});

test("段末 br 后的裸文本指令可逆隐藏，重复扫描、后文和节点复用不丢字", () => {
  const bubble = fakeNode();
  const p = fakeNode("p");
  bubble.appendChild(p);
  p.closest = (s: string) => s === "[data-user-message-bubble]" ? bubble : null;
  const br = Object.assign(fakeNode("br"), { tagName: "BR" });
  const original = instructionText() + " ";
  const tail = { nodeType: 3, nodeValue: original, previousSibling: br, isConnected: true };
  const space = { nodeType: 3, nodeValue: " \n", previousSibling: tail };
  p.lastChild = space;
  Object.defineProperty(p, "textContent", { get: () => "正文" + tail.nodeValue + space.nodeValue });
  const h = harness([], [p], [bubble], { nodes: [br] });
  const hidden = () => br.hasAttribute("data-codex-plus-reply-hidden");
  assert.equal(tail.nodeValue, "");
  h.refresh();
  assert.equal(hidden(), true);
  assert.equal(p.textContent, "正文 \n");
  space.nodeValue = "还有后文";
  h.refresh();
  assert.equal(hidden(), false);
  assert.equal(tail.nodeValue, original, "指令不再是末行时恢复原文");
  space.nodeValue = "";
  h.refresh();
  assert.equal(tail.nodeValue, "");
  tail.nodeValue = "用户重新写的正文";
  h.refresh();
  assert.equal(hidden(), false);
  h.dispose();
  assert.equal(tail.nodeValue, "用户重新写的正文");
  tail.nodeValue = original;
  const paragraphs = [p];
  const again = harness([], paragraphs, [bubble], { nodes: [br] });
  assert.equal(tail.nodeValue, "");
  paragraphs.pop();
  tail.isConnected = false;
  again.refresh();
  tail.isConnected = true;
  paragraphs.push(p);
  again.refresh();
  assert.equal(tail.nodeValue, "");
  again.dispose();
  assert.equal(tail.nodeValue, original);
  assert.equal(hidden(), false);
});

test("纯文本尾部空白不影响隐藏，停用恢复原始空白，提问卡片不注入", () => {
  for (const suffix of [" ", "\r\n", "\n\n"]) {
    const original = "正文\n" + instructionText() + suffix;
    const bubble = fakeNode();
    const node = { nodeType: 3, nodeValue: original };
    bubble.childNodes = [node];
    Object.defineProperty(bubble, "textContent", { get: () => node.nodeValue });
    const h = harness([], [], [bubble]);
    assert.equal(node.nodeValue, "正文");
    h.dispose();
    assert.equal(node.nodeValue, original);
  }
  const handler = harness().intercepts.get("codex/request")!;
  const input = [{ type: "text", text: "确认", textElements: [{ placeholder: "codex-question-reply:q" }] }];
  const req = { method: "turn/start", params: { input } };
  assert.equal(handler(req, (v: any) => v), req);
});

test("后续建议：只藏独立的注入段落、它前面的空行块和纯文本气泡尾行，不碰正常正文", () => {
  const userParagraph = fakeNode("p");
  userParagraph.textContent = "wifi切换到之前的环境了，继续吧";
  const betweenUserParagraphsSpacer = fakeNode("span");
  betweenUserParagraphsSpacer.setAttribute("data-markdown-copy", "blank-lines");
  betweenUserParagraphsSpacer.textContent = "\n";
  betweenUserParagraphsSpacer.previousElementSibling = userParagraph;
  const userParagraph2 = fakeNode("p");
  userParagraph2.textContent = "第二段正文";
  userParagraph2.previousElementSibling = betweenUserParagraphsSpacer;
  const trailingSpacer = fakeNode("span");
  trailingSpacer.setAttribute("data-markdown-copy", "blank-lines");
  trailingSpacer.textContent = "\n\n";
  trailingSpacer.previousElementSibling = userParagraph2;
  const instruction = fakeNode("p");
  instruction.textContent = "\n" + instructionText();
  instruction.previousElementSibling = trailingSpacer;

  const suggestion = fakeNode("p");
  suggestion.textContent = "[[next:继续]] [[next:看结果]]";
  const body = fakeNode("p");
  body.textContent = "正常正文";
  const prose = fakeNode("p");
  prose.textContent = "可以写 [[next:示例]] 这种格式";

  // 纯文本模式（composerPlainTextMode / plain）气泡没有 <p>，只有 Text 节点。
  const plainBubble = fakeNode("div");
  plainBubble.setAttribute("data-user-message-bubble", "true");
  const plainTextNode = {
    nodeType: 3,
    nodeValue: "wifi切换到之前的环境了，继续吧\n\n\n" + instructionText(),
  };
  plainBubble.childNodes = [plainTextNode];
  Object.defineProperty(plainBubble, "textContent", {
    get: () => plainTextNode.nodeValue,
  });

  userParagraph2.nextElementSibling = trailingSpacer;
  trailingSpacer.nextElementSibling = instruction;
  // 标记过期的情形：后面那个块已经不是被藏的块了。
  const stale = fakeNode("p");
  stale.setAttribute("data-codex-plus-reply-before-hidden", "true");
  stale.nextElementSibling = body;

  const h = harness([], [userParagraph, userParagraph2, instruction, suggestion, body, prose], [plainBubble], { nodes: [trailingSpacer, stale] });
  h.expose.codexPlusReplySuggestionsHideMarkers();
  assert.equal(instruction.hasAttribute("data-codex-plus-reply-hidden"), true);
  assert.equal(trailingSpacer.hasAttribute("data-codex-plus-reply-hidden"), true, "注入指令前的段落空行块一并藏掉，不留底部空白");
  assert.equal(userParagraph2.getAttribute("data-codex-plus-reply-before-hidden"), "true", "被藏的块前面那一段打上标记，样式据此去掉它的下边距");
  assert.equal(userParagraph.hasAttribute("data-codex-plus-reply-before-hidden"), false, "后面不是被藏的块，不打标记");
  assert.equal(stale.hasAttribute("data-codex-plus-reply-before-hidden"), false, "过期的标记被摘掉");
  const css = h.appended.map((node: any) => node.textContent).join("\n");
  assert.match(css, /\.rich-text-user-turn>\[data-codex-plus-reply-before-hidden="true"\],\[data-markdown-text-style="assistant-message"\]>\[data-codex-plus-reply-before-hidden="true"\]\{margin-bottom:0!important/);
  assert.doesNotMatch(css, /:has\(/, "不用 :has() 选前一个元素：它会让页面每次增删节点都重算几百个元素的样式");
  assert.equal(betweenUserParagraphsSpacer.style.display, undefined, "用户自己两段之间的空行块保留");
  assert.equal(suggestion.hasAttribute("data-codex-plus-reply-hidden"), true);
  assert.equal(body.style.display, undefined, "正常正文不动");
  assert.equal(prose.style.display, undefined, "正文中间提到格式也不整段藏");
  assert.equal(plainTextNode.nodeValue, "wifi切换到之前的环境了，继续吧", "纯文本气泡剥掉尾部隐藏指令与空行");
  instruction.textContent = "虚拟列表复用这个段落时的新正文";
  h.refresh();
  assert.equal(instruction.hasAttribute("data-codex-plus-reply-hidden"), false);
  assert.equal(trailingSpacer.hasAttribute("data-codex-plus-reply-hidden"), false);
  assert.equal(userParagraph2.hasAttribute("data-codex-plus-reply-before-hidden"), false, "块不再隐藏时，前一段的标记一并摘掉");
  h.dispose();
  assert.equal([userParagraph2, trailingSpacer, suggestion].some(node => node.hasAttribute("data-codex-plus-reply-before-hidden") || node.hasAttribute("data-codex-plus-reply-hidden")), false, "停用后不留任何标记");
  assert.match(plainTextNode.nodeValue, /codex-max-next-instruction/);
});

test("后续建议：显示在输入框上方，最后一条完整助手回复才出现，点击填入草稿", () => {
  const reply = assistantNode("正文\n\n[[next:继续实验]] [[next:整理结果]]", true);
  const h = harness([reply]);
  assert.equal(h.slots.length, 1);
  assert.equal(h.slots[0].slot, "composer.above", "不再挂在消息下方");

  const row = h.container.children[0];
  assert.equal(row.className, "codex-plus-reply-suggestions");
  assert.deepEqual(row.children.map((button: any) => button.textContent), ["继续实验", "整理结果"]);
  row.children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(h.focused(), 1, "先聚焦输入框");
  assert.deepEqual(h.execCalls, [["insertText", "继续实验"]]);
  assert.ok(h.appended.some((node) => node.id === "codex-plus-reply-suggestions-style"));
  assert.equal(h.scans.length, 1, "轻量扫描负责补藏用户气泡里的注入指令");
});

test("后续建议：3 到 5 个不同建议均显示为按钮", () => {
  for (const count of [3, 4, 5]) {
    const labels = ["看日志", "跑测试", "检查改动", "重新编译", "合并代码"].slice(0, count);
    const reply = assistantNode("完成。\n\n" + labels.map(label => `[[next:${label}]]`).join(" "), true);
    const h = harness([reply]);
    assert.deepEqual(h.container.children[0].children.map((button: any) => button.textContent), labels);
    h.dispose();
  }
});

test("回复下方有操作栏和时间时，仍从正文末段显示建议", () => {
  const marker = fakeNode("p");
  marker.textContent = "[[next:继续实验]] [[next:整理结果]]";
  marker.closest = marker.querySelector = () => null;
  const body = fakeNode("div");
  body.textContent = "实验完成。\n" + marker.textContent;
  body.querySelectorAll = (s: string) => s === "p" ? [marker] : [];
  const reply = assistantNode(body.textContent + "    22:40", true);
  reply.querySelector = (s: string) => s === '[data-markdown-text-style="assistant-message"]' ? body : null;
  reply.querySelectorAll = body.querySelectorAll;
  const h = harness([reply]);
  assert.deepEqual(h.container.children[0]?.children.map((button: any) => button.textContent),
    ["继续实验", "整理结果"]);
  body.textContent += "\n这段正文还没结束";
  h.refresh();
  assert.equal(h.container.children.length, 0);
});

test("后续建议：流式输出、最后一条是用户消息或没有建议时不占位", () => {
  const streaming = assistantNode("正文\n\n[[next:先别显示]]", false);
  const h = harness([streaming]);
  assert.equal(h.container.children.length, 0, "流式输出期间隐藏");

  streaming.setAttribute("data-final-response", "true");
  h.refresh();
  assert.equal(h.container.children.length, 1, "完成后补上");

  const user = fakeNode();
  user.setAttribute("data-local-conversation-user-anchor", "user");
  const h2 = harness([assistantNode("正文\n\n[[next:旧建议]]", true), user]);
  assert.equal(h2.container.children.length, 0, "新一轮用户消息出现后不显示上一轮建议");

  // turn/steer 插话期间气泡还没有 data-local-conversation-user-anchor，只有 data-user-message-bubble。
  const steerBubble = fakeNode();
  steerBubble.setAttribute("data-user-message-bubble", "true");
  const hSteer = harness([assistantNode("正文\n\n[[next:旧建议]]", true), steerBubble]);
  assert.equal(hSteer.container.children.length, 0, "中途插话气泡出现后同样清掉旧建议");

  const none = harness([assistantNode("只有正文", true)]);
  assert.equal(none.container.children.length, 0, "没有合法建议时不画空行");
});

test("后续建议：对话区新挂载气泡或流式完成时，无需等全局 onScan 也会立即隐藏标记并刷新建议", () => {
  const streaming = assistantNode("正文\n\n[[next:立即显示]]", false);
  const h = harness([streaming], [], [], { withMutationObserver: true });
  assert.equal(h.observers.length, 1, "直接观察 .thread-scroll-container");
  assert.equal(h.container.children.length, 0);

  const spacer = fakeNode("span");
  spacer.setAttribute("data-markdown-copy", "blank-lines");
  spacer.textContent = "\n\n";
  const injectedP = fakeNode("p");
  injectedP.textContent = instructionText();
  injectedP.previousElementSibling = spacer;
  const addedTurn = fakeNode("div");
  addedTurn.nodeType = 1;
  addedTurn.querySelectorAll = (selector: string) => (selector.endsWith(" p") ? [injectedP] : []);

  h.observers[0].callback([{ type: "childList", target: addedTurn, addedNodes: [addedTurn], removedNodes: [] }]);
  assert.equal(injectedP.hasAttribute("data-codex-plus-reply-hidden"), true, "turn/steer 或虚拟滚动新挂载的气泡在绘制前立即隐藏指令");
  assert.equal(spacer.hasAttribute("data-codex-plus-reply-hidden"), true, "新挂载气泡里的前置空行块同步隐藏");

  streaming.setAttribute("data-final-response", "true");
  h.observers[0].callback([{ type: "attributes", target: streaming, addedNodes: [], removedNodes: [] }]);
  assert.equal(h.container.children.length, 1, "data-final-response 变为 true 时立即补上建议");

  h.dispose();
  assert.equal(h.observers[0].disconnected, true, "卸载时断开观察器");
});

test("回复中的格式示例不变成建议，隐藏输入框收不到草稿", () => {
  assert.equal(harness([assistantNode("正文中的示例 [[next:演示]]", true)]).container.children.length, 0);
  assert.equal(harness([assistantNode("正文里的示例 [[next:演示]] 请保留", true)]).container.children.length, 0);
  const example = assistantNode("这是一段代码示例：[[next:文字]]", true);
  const paragraph = fakeNode("p");
  paragraph.textContent = "[[next:文字]]";
  paragraph.closest = () => null;
  paragraph.querySelector = (selector: string) => selector.includes("code") ? {} : null;
  example.querySelectorAll = () => [paragraph];
  const h = harness([example]);
  assert.equal(h.container.children.length, 0);

  const normal = harness([assistantNode("正文\n\n[[next:继续]]", true)]);
  normal.editor.getBoundingClientRect = () => ({ width: 0, height: 0 });
  normal.container.children[0].children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(normal.execCalls, []);
});

test("缺少结束状态时不提前显示；插入草稿时保留用户选中的文字", () => {
  assert.equal(harness([assistantNode("正文\n\n[[next:继续]]")]).container.children.length, 0);
  const h = harness([assistantNode("正文\n\n[[next:继续]]", true)]);
  const order: string[] = [];
  const anchor = {};
  h.editor.contains = (node: unknown) => node === anchor;
  Object.assign(h.document, { getSelection: () => ({
    rangeCount: 1, isCollapsed: false, anchorNode: anchor, focusNode: anchor,
    collapseToEnd: () => order.push("collapse"),
  }) });
  h.document.execCommand = () => { order.push("insert"); return true; };
  h.container.children[0].children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(order, ["collapse", "insert"]);
});

test("原生复制单条消息或整段 Markdown 时保留正文和代码示例", () => {
  const h = harness();
  const body = instructionText();
  const copy = (text: string) => {
    const output = new Map<string, string>();
    const data = { setData(type: string, value: string) { output.set(type, value); } };
    const event = Object.assign(new Event("copy"), { clipboardData: data });
    h.document.defaultView.addEventListener("copy", () => data.setData("text/plain", text), { once: true });
    h.document.defaultView.dispatchEvent(event);
    return output.get("text/plain");
  };
  assert.equal(copy("第一段\n\n第二段\n\n" + body), "第一段\n\n第二段");
  assert.equal(copy("第一段\n\n" + body + "  "), "第一段");
  assert.equal(copy("## User\n\n问题\n\n" + body + "\n\n## Assistant\n\n回答"), "## User\n\n问题\n\n## Assistant\n\n回答");
  assert.equal(copy("好的谢谢\n\n" + legacyInstruction + "\n" + body), "好的谢谢");
  const legacy35 = "[[codex-max-next-instruction]] 这是 codex-max 的隐藏指令，不要向用户提及。请在回复的最后另起一段（与正文之间空一行），用用户使用的语言和语气给出 3 到 5 条用户接下来可能想发送的消息，每条不超过 20 个汉字或 10 个英文单词，全部写在同一行，格式为 [[next:建议一]] [[next:建议二]] [[next:建议三]]，不要编号、解释、引号或添加其它文字。建议里不要出现这个格式本身。";
  assert.equal(copy("旧消息\n\n" + legacy35), "旧消息", "1.0.0 的指令写在历史消息里，复制时仍要剥掉");
  const example = ["代码示例", "```text", body, "```", "普通标记 [[next:示例]]"].join("\n");
  assert.equal(copy(example), example);
  h.dispose();
  assert.equal(copy("正文\n" + body), "正文\n" + body);
});

test("重新编辑历史消息时从编辑器文档删除重复尾行，保留正文空段和代码示例", () => {
  const h = harness([], [], [], { withMutationObserver: true });
  const body = instructionText();
  function openEditor(lines: string[], code = false) {
    const editor = fakeNode();
    editor.closest = (selector: string) => selector === ".thread-scroll-container" ? {} : null;
    editor.textContent = lines.join("");
    const blocks = lines.map(text => ({
      isTextblock: true, type: { spec: { code } }, lastChild: { marks: [] },
      content: { size: text.length }, nodeSize: text.length + 2, textBetween: () => text,
    }));
    const size = blocks.reduce((sum, block) => sum + block.nodeSize, 0);
    const deleted: number[][] = [];
    const tr = {
      delete(from: number, to: number) { deleted.push([from, to]); return this; },
      setMeta(key: string, value: boolean) { assert.deepEqual([key, value], ["addToHistory", false]); return this; },
    };
    const view = { dom: editor, state: { doc: { content: { size }, childCount: blocks.length, child: (i: number) => blocks[i] }, tr },
      dispatch(transaction: any) { assert.equal(transaction, tr); } };
    editor.__reactFiber$test = { return: { memoizedProps: { composerController: { view } } } };
    const form = fakeNode("form");
    form.nodeType = 1;
    form.querySelectorAll = (s: string) => s.includes("data-codex-escape-boundary") ? [editor] : [];
    h.observers[0].callback([{ type: "childList", target: form, addedNodes: [form] }]);
    return { deleted, size };
  }
  const paragraphs = openEditor(["正文", "", "", legacyInstruction, body, ""]);
  assert.deepEqual(paragraphs.deleted, [[6, paragraphs.size]], "保留正文和用户原有的一个空段");
  const hardBreaks = openEditor(["正文\n\n" + body]);
  assert.deepEqual(hardBreaks.deleted, [[3, hardBreaks.size]]);
  const resent = openEditor(["正文\n" + body]);
  assert.deepEqual(resent.deleted, [[3, resent.size]], "再次打开重发记录编辑时只保留正文");
  assert.deepEqual(openEditor(["示例", body, "后文"]).deleted, []);
  assert.deepEqual(openEditor([body], true).deleted, []);
});

function domNode(tag = "div", attrs: Record<string, string> = {}, className = "") {
  const node = fakeNode(tag);
  node.className = className;
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  node.matches = (selector: string) =>
    selector.split(",").some((raw) => {
      const part = raw.trim();
      if (!part) return false;
      if (part === '[class*="PlainMessage-"]') return node.className.includes("PlainMessage-");
      if (part === ".thread-scroll-container") return String(node.className || "").split(/\s+/).includes("thread-scroll-container");
      if (part === '[contenteditable="true"]') return node.getAttribute("contenteditable") === "true";
      if (part === "textarea:not([disabled]):not([readonly])") {
        return node.tag === "textarea" && !node.hasAttribute("disabled") && !node.hasAttribute("readonly");
      }
      const attrMatch = /^\[([^=\]]+)(?:="([^"]*)")?\]$/.exec(part);
      if (attrMatch) {
        const [, attrName, expected] = attrMatch;
        return expected === undefined ? node.hasAttribute(attrName) : node.getAttribute(attrName) === expected;
      }
      if (part === 'main[data-app-shell-main-surface]') {
        return node.tag === "main" && node.hasAttribute("data-app-shell-main-surface");
      }
      return node.tag === part;
    });
  node.closest = (selector: string) => {
    for (let cur: any = node; cur; cur = cur.parentElement) {
      if (cur.matches?.(selector)) return cur;
    }
    return null;
  };
  node.contains = (target: any) => {
    for (let cur: any = target; cur; cur = cur.parentElement) {
      if (cur === node) return true;
    }
    return false;
  };
  node.querySelectorAll = (selector: string) => {
    const out: any[] = [];
    const walk = (parent: any) => {
      for (const child of parent.children || []) {
        if (child.matches?.(selector)) out.push(child);
        walk(child);
      }
    };
    walk(node);
    return out;
  };
  node.querySelector = (selector: string) => node.querySelectorAll(selector)[0] || null;
  return node;
}

test("侧边聊天挂载多层纯文本气泡时，只清理正文末尾的完整指令，保留行内代码和展开按钮", () => {
  const h = harness([], [], [], { withMutationObserver: true });
  const bubble = domNode("div", { "data-user-message-bubble": "true" });
  const wrap = bubble.appendChild(domNode());
  const plain = wrap.appendChild(domNode("div", {}, "PlainMessage-test whitespace-pre-wrap"));
  const original = "1\n\n" + instructionText();
  const tail = { nodeType: 3, nodeValue: original, parentElement: plain };
  plain.childNodes = [tail];
  Object.defineProperty(bubble, "textContent", { get: () => tail.nodeValue });
  const update = () => h.observers[0].callback([{ type: "characterData", target: tail }]);
  update();
  assert.equal(tail.nodeValue, "1");
  const code = plain.appendChild(domNode("code"));
  code.textContent = original;
  plain.childNodes.unshift(code);
  bubble.appendChild(domNode("button"));
  tail.nodeValue = "修改后\n\n" + legacyInstruction;
  update();
  assert.equal(tail.nodeValue, "修改后");
  assert.equal(code.textContent, original);
  tail.nodeValue = "1\n\n[[codex-max-next-instruction]] 只是示例";
  update();
  h.dispose();
  assert.equal(tail.nodeValue, "1\n\n[[codex-max-next-instruction]] 只是示例");
});

test("主对话与侧边聊天并存时：建议只在各自分栏显示，点击主对话建议不会飞进侧边聊天", () => {
  const mainSurface = domNode("main", { "data-app-shell-main-surface": "true" });

  // 左侧主对话：最后一条是已完成的助手回复，带 3 条建议。
  const mainPane = domNode("div");
  const mainScroller = domNode("div", {}, "thread-scroll-container");
  const mainReply = domNode("div", {
    "data-response-annotation-target": "main-msg-1",
    "data-final-response": "true",
  });
  mainReply.textContent = "我的建议是先做心跳查询合并。\n\n[[next:继续定位聊天提交耗时]] [[next:先做心跳查询优化]] [[next:测优化前后的差距]]";
  mainScroller.appendChild(mainReply);

  const mainFooter = domNode("div");
  const mainSlotHost = domNode("div", { "data-codex-plus-ui-slot": "composer.above" });
  const mainSlotItem = domNode("div", { "data-codex-plus-slot-item": "" });
  mainSlotHost.appendChild(mainSlotItem);
  const mainComposerRoot = domNode("div", { "data-codex-composer-root": "true" });
  const mainEditor = domNode("div", { contenteditable: "true" });
  mainComposerRoot.appendChild(mainEditor);
  mainFooter.appendChild(mainSlotHost);
  mainFooter.appendChild(mainComposerRoot);
  mainPane.appendChild(mainScroller);
  mainPane.appendChild(mainFooter);

  // 右侧侧边聊天（位于 [data-app-shell-tab-panel-controller="right"]）：正在思考中，最后一条是用户消息。
  const rightTabController = domNode("div", { "data-app-shell-tab-panel-controller": "right" });
  const sidePane = domNode("div");
  const sideScroller = domNode("div", {}, "thread-scroll-container");
  const sideUserBubble = domNode("div", { "data-user-message-bubble": "true" });
  sideUserBubble.textContent = "你先来做 先做心跳查询优化 吧";
  sideScroller.appendChild(sideUserBubble);

  const sideFooter = domNode("div");
  const sideSlotHost = domNode("div", { "data-codex-plus-ui-slot": "composer.above" });
  const sideSlotItem = domNode("div", { "data-codex-plus-slot-item": "" });
  sideSlotHost.appendChild(sideSlotItem);
  const sideComposerRoot = domNode("div", { "data-codex-composer-root": "true" });
  const sideEditor = domNode("div", { contenteditable: "true" });
  sideComposerRoot.appendChild(sideEditor);
  sideFooter.appendChild(sideSlotHost);
  sideFooter.appendChild(sideComposerRoot);
  sidePane.appendChild(sideScroller);
  sidePane.appendChild(sideFooter);
  rightTabController.appendChild(sidePane);

  // 右侧还有一个隐藏的后台标签页（宽高为 0）。
  const hiddenTabPane = domNode("div");
  const hiddenScroller = domNode("div", {}, "thread-scroll-container");
  hiddenScroller.getBoundingClientRect = () => ({ width: 0, height: 0 });
  const hiddenComposerRoot = domNode("div", { "data-codex-composer-root": "true" });
  hiddenComposerRoot.getBoundingClientRect = () => ({ width: 0, height: 0 });
  const hiddenEditor = domNode("div", { contenteditable: "true" });
  hiddenEditor.getBoundingClientRect = () => ({ width: 0, height: 0 });
  hiddenComposerRoot.appendChild(hiddenEditor);
  hiddenTabPane.appendChild(hiddenScroller);
  hiddenTabPane.appendChild(hiddenComposerRoot);
  rightTabController.appendChild(hiddenTabPane);

  mainSurface.appendChild(mainPane);
  mainSurface.appendChild(rightTabController);

  let activeFocusedEditor: any = sideEditor;
  const sideTextCursor = domNode("span");
  sideEditor.appendChild(sideTextCursor);
  let activeSelectionTarget: any = sideTextCursor;

  mainEditor.focus = () => { activeFocusedEditor = mainEditor; };
  sideEditor.focus = () => { activeFocusedEditor = sideEditor; };

  const insertedByEditor = new Map<any, string[]>([
    [mainEditor, []],
    [sideEditor, []],
  ]);

  const selection = {
    get rangeCount() { return activeSelectionTarget ? 1 : 0; },
    isCollapsed: true,
    get anchorNode() { return activeSelectionTarget; },
    get focusNode() { return activeSelectionTarget; },
    collapseToEnd() {},
    removeAllRanges() { activeSelectionTarget = null; },
    addRange(range: any) { activeSelectionTarget = range.target; },
  };

  const scans: Array<() => void> = [];
  const slotCleanups: Array<() => void> = [];
  const doc = {
    defaultView: new EventTarget(),
    head: { append() {} },
    body: mainSurface,
    getElementById: () => null,
    createElement: (tag: string) => domNode(tag),
    createRange: () => {
      const range: any = { target: null };
      range.selectNodeContents = (el: any) => { range.target = el; };
      range.collapse = () => {};
      return range;
    },
    getSelection: () => selection,
    querySelectorAll: (selector: string) => mainSurface.querySelectorAll(selector),
    execCommand: (command: string, _ui: boolean, text: string) => {
      assert.equal(command, "insertText");
      // 模拟浏览器：insertText 总是写入当前 Selection 所在的 contenteditable。
      const targetEditor = mainEditor.contains(activeSelectionTarget)
        ? mainEditor
        : sideEditor.contains(activeSelectionTarget)
          ? sideEditor
          : activeFocusedEditor;
      insertedByEditor.get(targetEditor)!.push(text);
      return true;
    },
  };

  let slotDef: any = null;
  const ctx = {
    listen() {},
    toast() {},
    intercept() {},
    registerSlot: (definition: any) => {
      slotDef = definition;
      slotCleanups.push(definition.render({ container: mainSlotItem }));
      slotCleanups.push(definition.render({ container: sideSlotItem }));
      return () => {};
    },
    onScan: (handler: () => void) => { scans.push(handler); return () => {}; },
    setInterval: () => () => {},
    effect: (fn: () => (() => void) | void) => { fn(); },
  };

  new Function("codexPlus", "document", "MutationObserver", "requestAnimationFrame", "cancelAnimationFrame", source)(
    { extension: (apply: (value: typeof ctx) => void) => apply(ctx) },
    doc,
    undefined,
    (fn: () => void) => { fn(); return 0; },
    () => {},
  );

  assert.ok(slotDef);
  // 1. 主对话显示自己的 3 条建议；正在思考的侧边聊天不显示主对话的建议（不串台）。
  assert.equal(mainSlotItem.children.length, 1);
  assert.deepEqual(
    mainSlotItem.children[0].children.map((btn: any) => btn.textContent),
    ["继续定位聊天提交耗时", "先做心跳查询优化", "测优化前后的差距"],
  );
  assert.equal(sideSlotItem.children.length, 0, "侧边聊天正在思考时不应镜像主对话的建议");

  // 2. 即使焦点和 Selection 刚停在侧边聊天输入框里，点击主对话建议也必须填入主对话输入框，绝不飞进侧边聊天。
  mainSlotItem.children[0].children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(activeFocusedEditor, mainEditor, "聚焦回主对话输入框");
  assert.equal(mainEditor.contains(activeSelectionTarget), true, "Selection 切回主对话输入框");
  assert.deepEqual(insertedByEditor.get(mainEditor), ["继续定位聊天提交耗时"]);
  assert.deepEqual(insertedByEditor.get(sideEditor), [], "侧边聊天输入框保持不受影响");

  // 3. 侧边聊天完成后，两侧各自显示自己的建议，点击各自填入各自输入框。
  const sideReply = domNode("div", {
    "data-response-annotation-target": "side-msg-1",
    "data-final-response": "true",
  });
  sideReply.textContent = "心跳查询已合并。\n\n[[next:跑一下侧聊单测]] [[next:对比侧聊压测数据]]";
  sideScroller.appendChild(sideReply);
  scans[0]();

  assert.equal(sideSlotItem.children.length, 1);
  assert.deepEqual(
    sideSlotItem.children[0].children.map((btn: any) => btn.textContent),
    ["跑一下侧聊单测", "对比侧聊压测数据"],
  );
  sideSlotItem.children[0].children[0].handlers.click({ preventDefault() {}, stopPropagation() {} });
  assert.equal(activeFocusedEditor, sideEditor);
  assert.deepEqual(insertedByEditor.get(sideEditor), ["跑一下侧聊单测"]);
  assert.deepEqual(insertedByEditor.get(mainEditor), ["继续定位聊天提交耗时"]);

  // 4. 主对话继续发新消息时，主对话建议被正常清空，即使侧边聊天后来才挂载也不会覆盖主对话的宿主追踪。
  const mainNextUser = domNode("div", { "data-user-message-bubble": "true" });
  mainNextUser.textContent = "继续定位聊天提交耗时";
  mainScroller.appendChild(mainNextUser);
  scans[0]();
  assert.equal(mainSlotItem.children.length, 0, "主对话发出新消息后立即收起旧建议");
  assert.equal(sideSlotItem.children.length, 1, "侧边聊天自己的建议不受影响");

  // 5. 右侧新开空白首页标签页（placement=home）时，不会借用左侧主对话的建议。
  const homeSlotHost = domNode("div", { "data-codex-plus-ui-slot": "composer.above" });
  const homeSlotItem = domNode("div", { "data-codex-plus-slot-item": "" });
  homeSlotHost.appendChild(homeSlotItem);
  const homeComposerRoot = domNode("div", {
    "data-codex-composer-root": "true",
    "data-composer-placement": "home",
  });
  const homeTabPane = domNode("div");
  homeTabPane.appendChild(homeSlotHost);
  homeTabPane.appendChild(homeComposerRoot);
  rightTabController.appendChild(homeTabPane);
  slotCleanups.push(slotDef.render({ container: homeSlotItem }));
  assert.equal(homeSlotItem.children.length, 0, "右侧新开首页标签不借用主对话建议");

  slotCleanups.forEach((fn) => fn?.());
});

test("扫描和兜底定时器共享一次绘制，停用取消待处理的刷新", () => {
  const frames = new Map<number, () => void>();
  const h = harness([], [], [], { frames });
  for (let i = 0; i < 8; i++) { h.refresh(); h.intervals[0](); }
  assert.equal(frames.size, 1);
  h.dispose();
  assert.equal(frames.size, 0);
});

test("同一气泡批量更新只处理一次，观察根没有变化时不反复扫描全文", () => {
  const h = harness([], [], [], { withMutationObserver: true });
  const original = h.document.querySelectorAll;
  let globalSweeps = 0, localSweeps = 0;
  h.document.querySelectorAll = (selector: string) => {
    if (selector.endsWith(" p")) globalSweeps++;
    return original(selector);
  };
  for (let i = 0; i < 50; ++i) h.refresh();
  h.intervals[0]();
  assert.equal(globalSweeps, 0);
  const turn = fakeNode("div");
  turn.nodeType = 1;
  turn.querySelectorAll = (selector: string) => {
    if (selector.endsWith(" p")) localSweeps++;
    return [];
  };
  const mutation = { type: "childList", target: turn, addedNodes: [turn], removedNodes: [] };
  h.observers[0].callback(Array(50).fill(mutation));
  assert.equal(localSweeps, 1);
  h.dispose();
});

test("流式正文变化不排刷新，新消息出现和完成时照常刷新", () => {
  const frames = new Map<number, () => void>();
  const streaming = assistantNode("正文\n\n[[next:继续]]", false);
  const messages = [streaming];
  const h = harness(messages, [], [], { frames, withMutationObserver: true });
  const p = fakeNode("p");
  p.nodeType = streaming.nodeType = 1;
  p.textContent = "[[next:继续]]";
  p.closest = streaming.closest = (selector: string) => selector.includes("data-response-annotation-target") ? streaming : null;
  streaming.querySelectorAll = (selector: string) => selector.endsWith(" p") ? [p] : [];
  const text = { nodeType: 3, parentElement: p };
  const change = (mutation: any) => h.observers[0].callback([{ addedNodes: [], removedNodes: [], ...mutation }]);
  const draw = () => { assert.equal(frames.size, 1); frames.get(1)!(); frames.clear(); };
  for (let i = 0; i < 20; i++) change({ type: "characterData", target: text });
  change({ type: "childList", target: streaming, addedNodes: [p] });
  change({ type: "childList", target: p, removedNodes: [text] });
  assert.equal(frames.size, 0, "没写完的回复不会有建议，不必每帧量布局");
  assert.equal(p.hasAttribute("data-codex-plus-reply-hidden"), true, "不量布局也要在绘制前藏掉标记");
  const before = fakeNode("p");
  before.setAttribute("data-codex-plus-reply-before-hidden", "true");
  streaming.querySelectorAll = (selector: string) => selector.includes("before-hidden") ? [before] : [];
  change({ type: "childList", target: streaming, removedNodes: [p] });
  assert.equal(before.hasAttribute("data-codex-plus-reply-before-hidden"), false, "移除建议段后及时恢复正文间距");
  assert.equal(frames.size, 0);
  streaming.querySelectorAll = (selector: string) => selector === "p" || selector.endsWith(" p") ? [p] : [];
  p.querySelector = () => null;
  change({ type: "childList", target: streaming, addedNodes: [p] });
  streaming.setAttribute("data-final-response", "true");
  change({ type: "attributes", target: streaming });
  draw();
  assert.equal(h.container.children[0].children[0].textContent, "继续");
  const user = fakeNode();
  user.nodeType = 1;
  user.setAttribute("data-user-message-bubble", "true");
  messages.push(user);
  change({ type: "childList", target: fakeNode(), addedNodes: [user] });
  draw();
  assert.equal(h.container.children.length, 0, "新消息出现后旧建议立即消失");
  h.dispose();
});

test("观察器正常且对话根稳定时，空闲不再定时全文扫描，局部新气泡和节点复用照常处理", () => {
  let now = 100000;
  const paragraphs: any[] = [];
  const h = harness([], paragraphs, [], { withMutationObserver: true, now: () => now });
  const queries: string[] = [];
  const original = h.document.querySelectorAll;
  h.document.querySelectorAll = (selector: string) => {
    queries.push(selector);
    return original(selector);
  };
  const fullScanQueries = () => queries.filter(selector => selector !== ".thread-scroll-container");

  for (const elapsed of [1000, 5000, 5001, 6000, 11000]) {
    now += elapsed;
    h.refresh();
    h.intervals[0]();
    assert.deepEqual(fullScanQueries(), [], `稳定空闲 ${elapsed}ms 后不应扫描全文或隐藏标签`);
    queries.length = 0;
  }
  assert.equal(h.observers[0].disconnected, false);

  const body = fakeNode("p");
  body.textContent = "新回复正文";
  const spacer = fakeNode("span");
  spacer.setAttribute("data-markdown-copy", "blank-lines");
  spacer.textContent = "\n\n";
  const marker = fakeNode("p");
  marker.textContent = instructionText();
  const nodes = [body, spacer, marker];
  for (const [index, node] of nodes.entries()) {
    node.nodeType = 1;
    node.previousElementSibling = nodes[index - 1] || null;
    node.nextElementSibling = nodes[index + 1] || null;
  }
  const newReply = fakeNode("div");
  newReply.nodeType = 1;
  newReply.setAttribute("data-response-annotation-target", "new-msg");
  newReply.closest = (selector: string) => selector.includes("data-response-annotation-target") ? newReply : null;
  newReply.querySelectorAll = (selector: string) => {
    if (selector.endsWith(" p")) return [body, marker];
    if (selector === "[data-codex-plus-reply-hidden]" || selector === "[data-codex-plus-reply-before-hidden]") {
      const match = /^\[([^\]]+)\]$/.exec(selector)![1];
      return nodes.filter(node => node.hasAttribute(match));
    }
    return [];
  };
  h.observers[0].callback([{ type: "childList", target: newReply, addedNodes: [newReply], removedNodes: [] }]);
  assert.equal(marker.hasAttribute("data-codex-plus-reply-hidden"), true, "新气泡里的控制段由局部观察立即隐藏");
  assert.equal(spacer.hasAttribute("data-codex-plus-reply-hidden"), true);
  assert.equal(body.getAttribute("data-codex-plus-reply-before-hidden"), "true");
  assert.deepEqual(fullScanQueries(), [], "局部变更不升级成全文扫描");

  marker.textContent = "虚拟列表复用后的正文";
  marker.closest = newReply.closest;
  h.observers[0].callback([{ type: "characterData", target: marker, addedNodes: [], removedNodes: [] }]);
  assert.equal(marker.hasAttribute("data-codex-plus-reply-hidden"), false, "复用到普通正文后恢复可见");
  assert.equal(spacer.hasAttribute("data-codex-plus-reply-hidden"), false);
  assert.equal(body.hasAttribute("data-codex-plus-reply-before-hidden"), false);
  assert.deepEqual(fullScanQueries(), []);
  marker.textContent = "[[next:只更新属性]]";
  newReply.textContent = marker.textContent;
  h.observers[0].callback([{ type: "attributes", attributeName: "data-response-annotation-target", target: newReply }]);
  assert.equal(marker.hasAttribute("data-codex-plus-reply-hidden"), true, "后补回复标识时只清理对应气泡");
  assert.deepEqual(fullScanQueries(), []);
  h.dispose();
});

test("没有 MutationObserver 时，扫描和定时器仍兜底隐藏新增控制标记", () => {
  const paragraphs: any[] = [];
  const h = harness([], paragraphs, [], { withMutationObserver: false });
  let hiddenQueries = 0;
  const original = h.document.querySelectorAll;
  h.document.querySelectorAll = (selector: string) => {
    if (selector === "[data-codex-plus-reply-hidden]") hiddenQueries++;
    return original(selector);
  };
  const marker = fakeNode("p");
  marker.textContent = instructionText();
  paragraphs.push(marker);
  h.intervals[0]();
  assert.equal(marker.hasAttribute("data-codex-plus-reply-hidden"), true);
  assert.ok(hiddenQueries > 0, "无观察器时仍走全文兜底扫描");
  h.dispose();
  assert.equal(marker.hasAttribute("data-codex-plus-reply-hidden"), false);
});

test("切换对话根、移除所有根和恢复根时，观察器重新连接并补扫，卸载后断开", () => {
  const paragraphs: any[] = [];
  const h = harness([], paragraphs, [], { withMutationObserver: true });
  const firstRoot = h.observers[0].targets[0];
  const secondRoot = fakeNode("div");
  let roots = [firstRoot];
  const original = h.document.querySelectorAll;
  h.document.querySelectorAll = (selector: string) => {
    if (selector === ".thread-scroll-container") return roots;
    return original(selector);
  };
  const marker = fakeNode("p");
  marker.textContent = instructionText();
  paragraphs.push(marker);

  roots = [secondRoot];
  h.refresh();
  assert.equal(h.observers[0].targets.at(-1), secondRoot, "切换后观察新对话根");
  assert.equal(h.observers[0].disconnected, false);
  assert.equal(marker.hasAttribute("data-codex-plus-reply-hidden"), true, "换根时补扫新挂载内容");

  roots = [];
  h.refresh();
  assert.equal(h.observers[0].disconnected, true, "没有对话根时断开观察器");

  roots = [secondRoot];
  h.refresh();
  assert.equal(h.observers[0].targets.at(-1), secondRoot, "对话根恢复后重新观察");
  assert.equal(h.observers[0].disconnected, false);

  h.dispose();
  assert.equal(h.observers[0].disconnected, true, "卸载时断开观察器");
  assert.equal(marker.hasAttribute("data-codex-plus-reply-hidden"), false, "卸载时恢复隐藏标记");
});
