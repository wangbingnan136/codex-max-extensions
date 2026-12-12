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

test("manifest declares image-capsule 2.0.0 renderer cleanly", () => {
  assert.equal(manifest.id, "image-capsule");
  assert.equal(manifest.version, "2.0.0");
  assert.deepEqual(manifest.renderer, ["main.js"]);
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
