import assert from "node:assert/strict";
import { appendFileSync, closeSync, existsSync, ftruncateSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync, writeSync } from "node:fs";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import createSideChatBackend from "../extensions/side-chat-save/backend/main.mjs";

const PARENT = "11111111-1111-4111-8111-111111111111";
const SIDE = "22222222-2222-4222-8222-222222222222";
const SAVED = "33333333-3333-4333-8333-333333333333";
const FAILED_SAVE = "44444444-4444-4444-8444-444444444444";

function tempDir(t: any): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "side-chat-backend-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function backendFor(home: string, dataDir = path.join(home, "extension-data")) {
  return createSideChatBackend({ config: {}, dataDir, emit() {}, codexHome: home });
}

function thrownMessage(fn: () => unknown): string {
  try {
    fn();
  } catch (error: any) {
    return String(error?.message ?? error);
  }
  assert.fail("expected the call to throw");
}

function fixture(home: string): any {
  const rows = [
    { type: "session_meta", payload: { id: PARENT, session_id: PARENT, timestamp: "2026-10-21T10:00:00.000Z", cwd: home, history_mode: "paginated", model_provider: "sidechat_test", originator: "codex_plus_sidechat_test", cli_version: "0.162.0-alpha.2", source: "vscode", base_instructions: { text: "Synthetic saved conversation test. Never execute historical commands." } } },
    { type: "event_msg", payload: { type: "task_started", turn_id: "parent-turn" } },
    { type: "response_item", payload: { type: "message", role: "user", content: [{ type: "input_text", text: "Juniper, November 15" }], internal_chat_message_metadata_passthrough: { turn_id: "parent-turn" } } },
    { type: "event_msg", payload: { type: "item_completed", thread_id: PARENT, turn_id: "parent-turn", item: { type: "UserMessage", id: "parent-user", content: [{ type: "text", text: "Juniper, November 15", text_elements: [] }] } } },
    { type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: "Noted: Juniper, November 15" }], internal_chat_message_metadata_passthrough: { turn_id: "parent-turn" } } },
    { type: "event_msg", payload: { type: "item_completed", thread_id: PARENT, turn_id: "parent-turn", item: { type: "AgentMessage", id: "parent-agent", content: [{ type: "Text", text: "Noted: Juniper, November 15" }] } } },
    { type: "event_msg", payload: { type: "task_complete", turn_id: "parent-turn" } },
  ];
  const content = rows
    .map((row, ordinal) => `${JSON.stringify({ ...row, ordinal, timestamp: "2026-10-21T10:00:00.000Z" })}\n`)
    .join("");
  mkdirSync(path.join(home, "sessions"), { recursive: true });
  writeFileSync(path.join(home, "sessions", `rollout-${PARENT}.jsonl`), content);
  return {
    host_id: "local", source_id: PARENT, side_id: SIDE, save_id: SAVED,
    source_content: content, saved_at: "2026-10-21T11:00:00.000Z",
    turns: [{
      turnId: "side-turn", status: "completed", items: [
        { id: "u1", type: "userMessage", content: [{ type: "text", text: "Use Markdown", text_elements: [] }] },
        { id: "cmd1", type: "commandExecution", command: "SYNTHETIC_NEVER_EXECUTED", cwd: home, source: "unifiedExecStartup", status: "failed", aggregatedOutput: "UUID-TEST-ONLY", exitCode: 1, durationMs: 532 },
        { id: "a1", type: "agentMessage", text: "Recorded UUID-TEST-ONLY", phase: "final_answer" },
      ],
    }],
  };
}

function prepare(t: any) {
  const home = tempDir(t);
  const backend = backendFor(home);
  return { home, backend, input: fixture(home) };
}

function savedRows(result: any): any[] {
  return readFileSync(result.path, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line));
}

test("saves parent and side history without executing or inventing tool calls", (t) => {
  const { home, backend, input } = prepare(t);
  const result = backend.save(input);
  const rows = savedRows(result);
  assert.equal(rows[0].payload.id, SAVED);
  assert.equal(rows[0].payload.forked_from_id, PARENT);
  assert.ok(rows.some(row => JSON.stringify(row).includes("Juniper, November 15")));
  const tool = rows.find(row => row.payload?.item?.type === "CommandExecution");
  assert.ok(tool);
  assert.equal(tool.payload.item.aggregated_output, "UUID-TEST-ONLY");
  assert.equal(tool.payload.item.status, "failed");
  assert.equal(tool.payload.item.exit_code, 1);
  assert.deepEqual(tool.payload.item.duration, { secs: 0, nanos: 532_000_000 });
  assert.ok(tool.payload.item.cwd.startsWith("file:///"));
  assert.ok(!rows.some(row => row.payload?.type === "function_call"));
  assert.ok(rows.some(row => row.type === "response_item"
    && JSON.stringify(row).includes("UUID-TEST-ONLY")
    && JSON.stringify(row).includes("already happened")));
  assert.ok(!existsSync(path.join(home, "state_5.sqlite")), "原生恢复前不直接创建索引数据库");
  assert.equal(readFileSync(path.join(home, "sessions", `rollout-${PARENT}.jsonl`), "utf8"), input.source_content);
});

test("repeated save reuses the file and conflicting content never overwrites it", (t) => {
  const { home, backend, input } = prepare(t);
  const first = backend.save(input);
  const original = readFileSync(first.path);
  assert.equal(backend.save(input).path, first.path);
  input.turns[0].items[2].text = "changed after save";
  assert.throws(() => backend.save(input));
  assert.deepEqual(readFileSync(first.path), original);
  assert.equal(readdirSync(path.join(home, "sessions/2026/10/21")).length, 1);
});

test("invalid or incomplete data writes no saved file", (t) => {
  const { home, backend, input } = prepare(t);
  for (const [field, value] of [["host_id", "remote"], ["save_id", PARENT], ["source_id", "../escape"]]) {
    const invalid = { ...input, [field]: value };
    assert.throws(() => backend.save(invalid));
  }
  assert.throws(() => backend.save({ ...input, turns: [{ ...input.turns[0], status: "inProgress" }] }));
  const images = structuredClone(input);
  images.turns[0].items[0].content = [{ type: "image", url: "data:image/png;base64,test" }];
  assert.match(thrownMessage(() => backend.save(images)), /图片/);
  assert.ok(!existsSync(path.join(home, "sessions", "2026")));
});

test("snapshot excludes parent turns after an explicit boundary", (t) => {
  const { home, backend, input } = prepare(t);
  const rollout = path.join(home, "sessions", `rollout-${PARENT}.jsonl`);
  appendFileSync(rollout, `${JSON.stringify({ type: "event_msg", payload: { type: "task_started", turn_id: "later-turn" }, timestamp: "2026-10-21T10:01:00.000Z" })}\n`);
  const snapshot = backend.source({ host_id: "local", source_id: PARENT, last_turn_id: "parent-turn" });
  assert.equal(snapshot.content, undefined);
  delete input.source_content;
  input.source_ref = snapshot.source_ref;
  let rows = savedRows(backend.save(input));
  assert.ok(!rows.some(row => JSON.stringify(row).includes("later-turn")));
  assert.ok(rows.some(row => row.payload?.turn_id === "parent-turn"));
  const before = backend.source({ host_id: "local", source_id: PARENT, before_turn_id: "parent-turn" });
  input.save_id = FAILED_SAVE;
  input.source_ref = before.source_ref;
  rows = savedRows(backend.save(input));
  assert.ok(!rows.some(row => JSON.stringify(row).includes("parent-turn")));
});

test("large local save uses a fixed prefix without inheriting the sharing limit", (t) => {
  const { home, backend, input } = prepare(t);
  const rollout = path.join(home, "sessions", `rollout-${PARENT}.jsonl`);
  const largeText = "x".repeat(17 * 1024 * 1024);
  appendFileSync(rollout, `${JSON.stringify({ timestamp: "2026-10-21T10:00:00.000Z", type: "response_item", payload: { type: "message", role: "assistant", content: [{ type: "output_text", text: largeText }] } })}\n`);
  const snapshot = backend.source({ host_id: "local", source_id: PARENT, check_timestamps: true });
  assert.equal(snapshot.content, undefined);
  assert.ok(JSON.stringify(snapshot).length < 1024, "主历史不经过页面传输");
  assert.deepEqual(snapshot.timestamps, ["2026-10-21T10:00:00.000Z"]);

  // 创建旁支后，主会话继续追加；保存仍只读取创建时固定的前缀。
  appendFileSync(rollout, `${JSON.stringify({ type: "event_msg", payload: { type: "task_started", turn_id: "later-turn" } })}\n`);
  delete input.source_content;
  input.source_ref = snapshot.source_ref;
  const result = backend.save(input);
  let rows = savedRows(result);
  assert.ok(rows.some(row => row.payload?.content?.[0]?.text === largeText));
  assert.ok(!rows.some(row => row.payload?.turn_id === "later-turn"));
  const original = readFileSync(result.path);

  // 相同长度的改写和截断都拒绝，不把变更后的历史混入已保存会话。
  let fd = openSync(rollout, "r+");
  writeSync(fd, Buffer.from("!"), 0, 1, 0);
  closeSync(fd);
  assert.match(thrownMessage(() => backend.save(input)), /改写或截断/);
  fd = openSync(rollout, "r+");
  ftruncateSync(fd, 0);
  closeSync(fd);
  assert.match(thrownMessage(() => backend.save(input)), /改写或截断/);
  assert.deepEqual(readFileSync(result.path), original);
});

test("unfinished parent work is closed only in the new copy", (t) => {
  const { backend, input } = prepare(t);
  const pending = [
    { type: "event_msg", payload: { type: "task_started", turn_id: "running-parent" } },
    { type: "response_item", payload: { type: "function_call", call_id: "pending-call", name: "exec_command", arguments: "{}" } },
  ];
  input.source_content += pending.map(row => `${JSON.stringify(row)}\n`).join("");
  const rows = savedRows(backend.save(input));
  assert.ok(rows.some(row => row.payload?.type === "function_call_output" && row.payload.call_id === "pending-call"));
  assert.ok(rows.some(row => row.payload?.type === "turn_aborted" && row.payload.turn_id === "running-parent"));
});

test("unknown tools keep their entire record and user text is not id rewritten", (t) => {
  const { backend, input } = prepare(t);
  input.turns[0].items[0].content[0].text = PARENT;
  input.turns[0].items.push({ id: "future1", type: "futureTool", result: { nested: "preserve this" } });
  const rows = savedRows(backend.save(input));
  assert.ok(rows.some(row => row.payload?.item?.id === "future1" && JSON.stringify(row).includes("preserve this")));
  assert.ok(rows.some(row => row.payload?.item?.type === "UserMessage"
    && row.payload.item.content[0].text === PARENT));
});

test("compacted parent calls do not gain orphaned results", (t) => {
  const { backend, input } = prepare(t);
  input.source_content += [
    { type: "response_item", payload: { type: "function_call", call_id: "discarded-call", name: "exec_command", arguments: "{}" } },
    { type: "compacted", payload: { message: "Synthetic summary", replacement_history: [] } },
  ].map(row => `${JSON.stringify(row)}\n`).join("");
  const rows = savedRows(backend.save(input));
  assert.ok(!rows.some(row => row.payload?.type === "function_call_output" && row.payload.call_id === "discarded-call"));
});

test("allow_update atomically replaces the saved rollout and accepts thread/read turn id", (t) => {
  const { home, backend, input } = prepare(t);
  const first = backend.save(input);
  const firstPath = first.path;

  input.allow_update = true;
  input.expected_sha256 = first.sha256;
  assert.match(first.sha256, /^[0-9a-f]{64}$/);
  input.turns.push({
    id: "side-turn-2", status: "completed", items: [
      { id: "u2", type: "userMessage", content: [{ type: "text", text: "Second question" }] },
      { id: "a2", type: "agentMessage", text: "Second answer", phase: "final_answer" },
    ],
  });
  const updated = backend.save(input);
  assert.equal(updated.path, firstPath);
  assert.equal(updated.turn_count, 2);
  const rows = savedRows(updated);
  assert.ok(rows.some(row => JSON.stringify(row).includes("Second question")));
  assert.ok(rows.some(row => JSON.stringify(row).includes("Second answer")));
  assert.equal(readdirSync(path.join(home, "sessions/2026/10/21")).length, 1, "多轮自动更新不产生重复 rollout 文件");
});

test("native parent discovery reads only local unarchived attachments and tolerates older databases", (t) => {
  const dir = tempDir(t);
  const backend = backendFor(dir);
  const dbFile = path.join(dir, "state_5.sqlite");
  const parents = () => backend.tree({ action: "get" }).nativeParents;
  assert.deepEqual(parents(), []);
  assert.equal(existsSync(dbFile), false);
  const db = new DatabaseSync(dbFile);
  t.after(() => db.close());
  db.exec("CREATE TABLE threads (id TEXT PRIMARY KEY, archived INTEGER)");
  assert.deepEqual(parents(), []);
  db.exec("ALTER TABLE threads ADD COLUMN attached_thread_parent_id TEXT");
  const add = db.prepare("INSERT INTO threads VALUES (?,?,?)");
  add.run(PARENT, 0, null);
  add.run(SIDE, 0, PARENT);
  add.run(SAVED, 0, PARENT);
  add.run(FAILED_SAVE, 1, SIDE);
  const before = readFileSync(dbFile);
  assert.deepEqual(parents(), [PARENT]);
  assert.deepEqual(readFileSync(dbFile), before);
  assert.equal(existsSync(path.join(dir, "extension-data/side-chat-tree.json")), false);
});

test("tree store persists link, fold, detach, archive, remove and restore", (t) => {
  const stateDir = tempDir(t);
  const backend = backendFor(stateDir, stateDir);

  const initial = backend.tree({ action: "get" });
  assert.equal(initial.status, "ok");
  assert.deepEqual(initial.links, {});
  assert.deepEqual(initial.foldedParents, []);

  assert.throws(() => backend.tree({ action: "link", child_id: PARENT, parent_id: PARENT }));

  const linked = backend.tree({
    action: "link", child_id: SAVED, parent_id: PARENT, side_id: SIDE,
    title: "  部分数据，索引进度  \n 49/2321  ", created_at: 1000, updated_at: 2000,
  });
  assert.equal(linked.links[SAVED].parentId, PARENT);
  assert.equal(linked.links[SAVED].sideId, SIDE);
  assert.equal(linked.links[SAVED].title, "部分数据，索引进度 49/2321");
  assert.equal(linked.links[SAVED].detached, false);
  assert.equal(linked.links[SAVED].archived, false);

  const updated = backend.tree({ action: "update_meta", child_id: SAVED, title: "新标题", updated_at: 3000 });
  assert.equal(updated.links[SAVED].createdAt, 1000);
  assert.equal(updated.links[SAVED].updatedAt, 3000);
  assert.equal(updated.links[SAVED].title, "新标题");

  const folded = backend.tree({ action: "set_folded", parent_id: PARENT, folded: true });
  assert.deepEqual(folded.foldedParents, [PARENT]);

  const detached = backend.tree({ action: "detach", child_id: SAVED });
  assert.equal(detached.links[SAVED].detached, true);

  const archived = backend.tree({ action: "set_archived", child_id: SAVED, archived: true });
  assert.equal(archived.links[SAVED].archived, true);

  const removed = backend.tree({ action: "remove", child_id: SAVED });
  assert.equal(removed.links[SAVED], undefined);
  assert.deepEqual(removed.foldedParents, []);

  const restored = backend.tree({
    action: "restore", child_id: SAVED, parent_id: PARENT, side_id: SIDE, title: "新标题",
    created_at: 1000, updated_at: 3000, detached: false, archived: false,
  });
  assert.equal(restored.links[SAVED].parentId, PARENT);
  assert.equal(restored.links[SAVED].title, "新标题");

  const ledger = path.join(stateDir, "side-chat-tree.json");
  writeFileSync(ledger, "{broken json");
  assert.throws(() => backend.tree({ action: "get" }), /格式/);
  assert.throws(() => backend.tree({ action: "remove", child_id: SAVED }), /格式/);
  assert.equal(readFileSync(ledger, "utf8"), "{broken json");
});

test("independent changes, detached and missing destinations never get overwritten", t => {
  const { backend, input } = prepare(t);
  const first = backend.save(input);
  const link = { child_id: SAVED, parent_id: PARENT, side_id: SIDE };
  backend.tree({ ...link, action: "link" });
  const update = { ...input, expected_sha256: first.sha256, allow_update: true, require_link: true };
  update.turns.push({ id: "followup", items: [], status: "completed" });
  const before = readFileSync(first.path);
  assert.equal(backend.save({ ...update, expected_sha256: undefined }).status, "conflict");
  backend.tree({ ...link, action: "detach" });
  assert.equal(backend.save(update).status, "conflict");
  assert.deepEqual(readFileSync(first.path), before);
  backend.tree({ ...link, action: "link" });
  appendFileSync(first.path, "independently continued\n");
  assert.equal(backend.save(update).status, "conflict");
  assert.match(readFileSync(first.path, "utf8"), /independently continued/);
  rmSync(first.path);
  assert.equal(backend.save(update).status, "conflict");
  assert.equal(existsSync(first.path), false);
});

test("tree read failures and failed atomic replacements leave original bytes intact", t => {
  const { home, backend, input } = prepare(t);
  const saved = backend.save(input);
  backend.tree({ action: "link", child_id: SAVED, parent_id: PARENT, side_id: SIDE });
  const ledger = path.join(home, "extension-data", "side-chat-tree.json");
  const before = readFileSync(ledger), history = readFileSync(saved.path);
  const fold = () => backend.tree({ action: "set_folded", parent_id: PARENT, folded: true });
  const read = t.mock.method(fs, "readFileSync", () => { throw Error("temporary read failure"); });
  assert.throws(fold, /读取/);
  read.mock.restore();
  t.mock.method(fs, "renameSync", () => { throw Error("rename failed"); });
  assert.throws(fold, /保存/);
  input.turns.push({ id: "next", items: [], status: "completed" });
  assert.throws(() => backend.save({ ...input, allow_update: true, expected_sha256: saved.sha256 }), /更新会话/);
  assert.deepEqual(readFileSync(ledger), before);
  assert.deepEqual(readFileSync(saved.path), history);
  assert.deepEqual(readdirSync(path.dirname(saved.path)), [path.basename(saved.path)]);
});

test("a concurrent append during destination hashing cancels the replacement", t => {
  const { backend, input } = prepare(t);
  const saved = backend.save(input);
  const read = fs.readFileSync;
  t.mock.method(fs, "readFileSync", (file, ...options) => {
    const data = read(file, ...options);
    if (file === saved.path) appendFileSync(file, "external append\n");
    return data;
  });
  input.turns.push({ id: "next", items: [], status: "completed" });
  const result = backend.save({ ...input, allow_update: true, expected_sha256: saved.sha256 });
  assert.equal(result.status, "conflict");
  assert.match(read(saved.path, "utf8"), /external append\n$/);
});
