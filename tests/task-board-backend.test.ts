import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

import createTaskBoardBackend, {
  applyAutoStatus,
  autoStatus,
  createTask,
  deleteTask,
  isScratchDir,
  linkedRuns,
  listTasks,
  newThreadLink,
  parseRolloutTimestamp,
  parseTask,
  readTask,
  recentProjects,
  renderTask,
  rolloutRunState,
  taskMarkerId,
  taskPrompt,
  updateTask,
} from "../extensions/task-board/backend/main.mjs";

function workspace(t: any) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "task-board-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

const newTask = (title: string) => ({ title, body: "", status: null, project: null });

test("missing_dir_lists_nothing", (t: any) => {
  const root = workspace(t);
  assert.deepEqual(listTasks(path.join(root, "tasks")), []);
});

test("create_numbers_tasks_and_writes_markdown_files", (t: any) => {
  const root = workspace(t);
  const dir = path.join(root, "tasks");
  const first = createTask(dir, newTask("修登录页的报错"));
  const second = createTask(dir, {
    title: "  补测试\n第二行不要  ",
    body: "细节\n",
    status: "todo",
    project: " D:/repo ",
  });
  assert.deepEqual([first.id, second.id], [1, 2]);
  assert.equal(first.status, "backlog", "默认进收集");
  assert.equal(second.title, "补测试", "标题只取第一行并去空白");
  assert.equal(second.project, "D:/repo");

  const text = fs.readFileSync(path.join(dir, "2.md"), "utf8");
  assert.ok(
    text.startsWith('---\ntitle: "补测试"\nstatus: "todo"\nproject: "D:/repo"\n'),
    text,
  );
  assert.ok(text.endsWith("---\n\n细节\n"), text);
  assert.equal(fs.readFileSync(path.join(dir, ".tasks.json"), "utf8"), '{"next":3}');

  assert.deepEqual(listTasks(dir).map((task) => task.id), [2, 1], "新的在前");
});

test("create_skips_ids_taken_by_hand_written_files", (t: any) => {
  const root = workspace(t);
  fs.writeFileSync(path.join(root, "1.md"), "手动放进来的\n");
  const task = createTask(root, newTask("新的"));
  assert.equal(task.id, 2);
  assert.equal(readTask(root, 1).title, "手动放进来的", "原文件不被覆盖");
});

test("create_requires_title_or_body", (t: any) => {
  const root = workspace(t);
  assert.throws(() => createTask(root, newTask("   ")));
  const fromBody = createTask(root, { title: "", body: "# 从正文取标题\n更多", status: null, project: null });
  assert.equal(fromBody.title, "从正文取标题");
});

test("update_changes_only_given_fields_and_tracks_status_time", async (t: any) => {
  const root = workspace(t);
  const task = createTask(root, { title: "原标题", body: "原正文", status: null, project: "D:/a" });

  await new Promise((resolve) => setTimeout(resolve, 5));
  const moved = updateTask(root, task.id, { status: "in_review" });
  assert.equal(moved.status, "in_review");
  assert.deepEqual([moved.title, moved.body], ["原标题", "原正文"]);
  assert.ok(moved.statusAt > task.statusAt && moved.updatedAt > task.updatedAt);
  assert.equal(moved.createdAt, task.createdAt);

  const renamed = updateTask(root, task.id, { title: "新标题", project: "" });
  assert.equal(renamed.statusAt, moved.statusAt, "没改状态不动状态时间");
  assert.equal(renamed.project, null, "空字符串清除项目");
  assert.deepEqual(readTask(root, task.id), renamed, "落盘后读回一致");

  assert.throws(() => updateTask(root, task.id, { title: " " }));
  assert.throws(() => updateTask(root, 99, {}));
});

test("task_files_larger_than_1_mib_are_rejected_before_writing_and_the_limit_is_utf8_bytes", (t: any) => {
  const root = workspace(t);
  const tasksDir = path.join(root, "tasks");
  const backend = createTaskBoardBackend({
    dataDir: root,
    tasksDir,
    codexHome: path.join(root, "codex-home"),
    openLink: () => {},
    pickFolder: () => null,
  });

  assert.throws(
    () => backend.create({ task: { title: "超限", body: "字".repeat(350000), status: null, project: null } }),
    /完整任务文件.*1 MiB/,
  );
  assert.deepEqual(listTasks(tasksDir), []);
  assert.equal(fs.existsSync(path.join(tasksDir, "1.md")), false);
  assert.equal(fs.existsSync(path.join(tasksDir, ".tasks.json")), false);

  const created = backend.create({ task: { title: "边界", body: "旧正文", status: "todo", project: null } });
  const file = path.join(tasksDir, `${created.created}.md`);
  const original = fs.readFileSync(file);
  assert.throws(
    () => backend.update({ id: created.created, patch: { body: "字".repeat(350000) } }),
    /完整任务文件.*1 MiB/,
  );
  assert.deepEqual(fs.readFileSync(file), original, "超限更新不能改动原文件");
  assert.deepEqual(listTasks(tasksDir).map((item) => item.id), [created.created]);
  assert.equal(readTask(tasksDir, created.created).body, "旧正文");

  const current = readTask(tasksDir, created.created);
  const headerBytes = Buffer.byteLength(renderTask({ ...current, body: "" }), "utf8") + 2;
  const exactBody = "a".repeat(1024 * 1024 - headerBytes);
  updateTask(tasksDir, created.created, { body: exactBody });
  assert.equal(fs.statSync(file).size, 1024 * 1024, "恰好 1 MiB 的文件仍可保存并列出");
  assert.deepEqual(listTasks(tasksDir).map((item) => item.id), [created.created]);

  assert.throws(() => updateTask(tasksDir, created.created, { body: `${exactBody}a` }), /完整任务文件.*1 MiB/);
  assert.equal(fs.statSync(file).size, 1024 * 1024);
  assert.equal(readTask(tasksDir, created.created).body, exactBody);
});

test("parse_tolerates_hand_edited_files_and_keeps_unknown_keys", () => {
  const text =
    '---\r\ntitle: 裸字符串标题\r\nstatus: "whatever"\r\nowner: {"agent":"codex"}\r\n---\r\n\r\n正文\r\n';
  const task = parseTask(7, text, 123);
  assert.equal(task.title, "裸字符串标题");
  assert.equal(task.status, "backlog", "不认识的状态归到收集");
  assert.equal(task.body, "正文");
  assert.deepEqual([task.createdAt, task.statusAt], [123, 123], "缺时间字段时用文件时间");
  const rendered = renderTask(task);
  assert.ok(rendered.includes('owner: {"agent":"codex"}\n'), `不认识的键原样写回：${rendered}`);
  assert.deepEqual(parseTask(7, rendered, 0), task);

  const plain = parseTask(8, "没有 frontmatter 的一行\n第二行", 5);
  assert.equal(plain.title, "没有 frontmatter 的一行");
  assert.equal(plain.body, "没有 frontmatter 的一行\n第二行");

  const unclosed = parseTask(9, '---\ntitle: "x"\n正文', 5);
  assert.equal(unclosed.title, "---", "frontmatter 没闭合时整段当正文");
});

test("list_ignores_non_task_files", (t: any) => {
  const root = workspace(t);
  createTask(root, newTask("留下"));
  fs.writeFileSync(path.join(root, "notes.md"), "x");
  fs.writeFileSync(path.join(root, "01.md"), "x");
  fs.writeFileSync(path.join(root, "3.md.tmp"), "x");
  fs.mkdirSync(path.join(root, "5.md"));
  assert.deepEqual(listTasks(root).map((task) => task.id), [1]);
});

test("delete_removes_one_file_and_never_reuses_the_id", (t: any) => {
  const root = workspace(t);
  const task = createTask(root, newTask("删掉"));
  deleteTask(root, task.id);
  assert.equal(fs.existsSync(path.join(root, "1.md")), false);
  assert.throws(() => deleteTask(root, task.id));
  assert.equal(createTask(root, newTask("下一个")).id, 2, "编号不回收");
});

test("dispatch_round_trips_through_the_frontend_actions", async (t: any) => {
  const root = workspace(t);
  const backend = createTaskBoardBackend({
    dataDir: root,
    tasksDir: path.join(root, "tasks"),
    codexHome: path.join(root, "codex-home"),
    openLink: () => {},
    pickFolder: () => null,
  });

  const created = await backend.create({ task: { title: "从界面建的", status: "todo" } });
  assert.equal(created.status, "ok");
  assert.equal(created.created, 1);
  assert.equal(created.tasks[0].status, "todo");
  assert.equal(created.tasks[0].statusAt, created.tasks[0].createdAt);

  const updated = await backend.update({ id: 1, patch: { status: "in_progress", body: "正文" } });
  assert.equal(updated.tasks[0].status, "in_progress");
  assert.equal(updated.tasks[0].body, "正文");

  assert.throws(() => backend.update({ id: 1, patch: { status: "nope" } }), /修改内容格式不对/);
  assert.throws(() => backend.delete({}), /缺少任务编号/);
  assert.equal(backend.explode, undefined, "未知动作不会成为后台方法");

  const listed = await backend.list({});
  assert.equal(listed.tasks.length, 1);
  const deleted = await backend.delete({ id: 1 });
  assert.equal(deleted.tasks.length, 0);

  // 页面经后台调用 `{ action, ...args }` 的语义：成功时带 status: ok。
  const fromBackend = await backend.create({ task: { title: "从 Codex 建的" } });
  assert.equal(fromBackend.status, "ok");
  assert.equal(fromBackend.tasks[0].title, "从 Codex 建的");
  assert.equal((await backend.list()).tasks.length, 1, "缺参数时按 list");
  assert.throws(() => backend.update({ id: 99, patch: {} }));
});

test("prompt_and_link_carry_the_task_marker_and_project", (t: any) => {
  const root = workspace(t);
  const project = root;
  const task = parseTask(12, '---\ntitle: "修登录 & 报错"\n---\n\n要求：\n- 不能 100% 失败\n', 0);
  assert.equal(taskPrompt(task), "[T-12] 修登录 & 报错\n\n要求：\n- 不能 100% 失败");

  const link = newThreadLink(task);
  assert.ok(link.startsWith("codex://threads/new?prompt=%5BT-12%5D%20%E4%BF%AE"), link);
  assert.ok(link.includes("%20%26%20") && link.includes("100%25"), `& 和 % 要转义：${link}`);
  assert.equal(link.includes("&path="), false, "没有项目时不带 path");

  task.project = project;
  const linked = newThreadLink(task);
  const encoded = linked.split("&path=")[1];
  assert.ok(encoded, "目录存在时带 path");
  assert.equal(encoded.includes("/"), false, `路径里的斜杠要转义：${encoded}`);
  assert.ok(encoded.includes("%2F") || encoded.includes("%5C"));

  task.project = path.join(root, "不存在");
  assert.equal(newThreadLink(task).includes("&path="), false, "目录不存在时不带 path");
});

test("marker_is_the_first_well_formed_task_key", () => {
  assert.equal(taskMarkerId("[T-12] 修登录"), 12);
  assert.equal(taskMarkerId("# Files mentioned by the user:\n\n## a.txt\n\n[T-3] 接着做"), 3, "前面有附件说明也认");
  assert.equal(taskMarkerId("[T-] [T-01] [T-x] [T-7]"), 7, "跳过写坏的");
  assert.equal(taskMarkerId("T-12 没有方括号"), null);
  assert.equal(taskMarkerId(`${"字".repeat(5000)}[T-5]`), null, "只看开头");
});

test("rollout_timestamps_parse_as_utc_millis", () => {
  assert.equal(parseRolloutTimestamp("2026-11-02T10:08:57.450Z"), 1_793_614_137_450);
  assert.equal(parseRolloutTimestamp("2000-02-29T00:00:00Z"), 951_782_400_000);
  assert.equal(parseRolloutTimestamp("2026-11-02T10:08:57.4Z"), 1_793_614_137_400);
  assert.equal(parseRolloutTimestamp("2026-11-02 10:08:57"), null);
  assert.equal(parseRolloutTimestamp("2026-13-02T10:08:57Z"), null);
});

const event = (timestamp: string, payload: unknown) =>
  JSON.stringify({ timestamp, type: "event_msg", payload });

test("rollout_state_comes_from_the_last_turn_event", (t: any) => {
  const root = workspace(t);
  const file = path.join(root, "rollout.jsonl");
  const started = event("2026-11-02T10:00:00.000Z", { type: "task_started", turn_id: "a" });
  const complete = event("2026-11-02T10:05:00.000Z", {
    type: "task_complete",
    turn_id: "a",
    last_agent_message: "  改好了，已提交。 ",
  });
  const message = JSON.stringify({
    timestamp: "2026-11-02T10:05:01.000Z",
    type: "response_item",
    payload: { type: "message", text: "task_started" },
  });

  assert.equal(rolloutRunState(path.join(root, "missing.jsonl")).state, "idle");
  fs.writeFileSync(file, `${started}\n`);
  let state = rolloutRunState(file);
  assert.deepEqual(
    [state.state, state.startedAt, state.finishedAt],
    ["running", parseRolloutTimestamp("2026-11-02T10:00:00.000Z"), null],
  );

  fs.writeFileSync(file, `${started}\n${complete}\n${message}\n`);
  state = rolloutRunState(file);
  assert.equal(state.state, "finished", "不是 event_msg 的行里出现 task_started 也不算");
  assert.equal(state.startedAt, parseRolloutTimestamp("2026-11-02T10:00:00.000Z"));
  assert.equal(state.finishedAt, parseRolloutTimestamp("2026-11-02T10:05:00.000Z"));
  assert.equal(state.lastMessage, "改好了，已提交。");

  const aborted = event("2026-11-02T10:07:00.000Z", { type: "turn_aborted", reason: "interrupted" });
  const again = event("2026-11-02T10:06:00.000Z", { type: "task_started", turn_id: "b" });
  fs.writeFileSync(file, `${started}\n${complete}\n${again}\n${aborted}\n`);
  assert.equal(rolloutRunState(file).state, "aborted");

  // 只读末尾：很长的 rollout 前面截断的半行不影响。
  const padding = JSON.stringify({
    timestamp: "x",
    type: "response_item",
    payload: { text: "x".repeat(300 * 1024) },
  });
  fs.writeFileSync(file, `${padding}\n${started}\n`);
  assert.equal(rolloutRunState(file).state, "running");
});

test("failed_task_complete_stays_failed_and_only_normal_completion_advances_the_task", async (t: any) => {
  const root = workspace(t);
  const tasksDir = path.join(root, "tasks");
  const home = path.join(root, "codex-home");
  const task = createTask(tasksDir, { title: "失败回合", body: "", status: "in_progress", project: null });
  const rollout = path.join(root, "rollout.jsonl");
  const started = event("2099-01-01T00:00:00.000Z", { type: "task_started", turn_id: "failed-turn" });
  const failed = event("2099-01-01T00:05:00.000Z", {
    type: "task_complete",
    turn_id: "failed-turn",
    last_agent_message: null,
    error: { message: "failed" },
  });
  fs.writeFileSync(rollout, `${started}\n${failed}\n`);
  writeThreads(home, [["thread-failed", "[T-1] 失败回合", 4_407_000_000, rollout, false]]);

  const state = rolloutRunState(rollout);
  assert.equal(state.state, "failed");
  assert.equal(state.finishedAt, parseRolloutTimestamp("2099-01-01T00:05:00.000Z"));
  assert.equal(state.lastMessage, null);
  assert.equal(autoStatus({ ...task, status: "in_progress", statusAt: 1 }, [{ ...state, taskId: task.id }]), null);

  const backend = createTaskBoardBackend({
    dataDir: root,
    tasksDir,
    codexHome: home,
    openLink: () => {},
    pickFolder: () => null,
  });
  let board = await backend.list({});
  assert.equal(board.tasks[0].status, "in_progress", "失败回合不能自动推到待验收");
  assert.equal(board.runs[0].state, "failed");

  const normalStarted = event("2099-01-01T01:00:00.000Z", { type: "task_started", turn_id: "ok-turn" });
  const normalComplete = event("2099-01-01T01:05:00.000Z", {
    type: "task_complete",
    turn_id: "ok-turn",
    last_agent_message: "完成",
    error: null,
  });
  fs.writeFileSync(rollout, `${normalStarted}\n${normalComplete}\n`);
  board = await backend.list({});
  assert.equal(board.tasks[0].status, "in_review", "error 为 null 的正常完成仍应推进到待验收");
  assert.equal(board.runs[0].state, "finished");
});

function writeThreads(home: string, rows: Array<[string, string, number, string, boolean]>) {
  fs.mkdirSync(home, { recursive: true });
  const connection = new DatabaseSync(path.join(home, "state_5.sqlite"));
  connection.exec(
    "CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT, title TEXT, cwd TEXT, updated_at INTEGER, archived INTEGER, first_user_message TEXT);",
  );
  const insert = connection.prepare("INSERT INTO threads VALUES (?, ?, ?, ?, ?, ?, ?)");
  connection.exec("BEGIN");
  for (const [id, message, updatedAt, rollout, archived] of rows) {
    insert.run(id, rollout, "", "/repo", updatedAt, archived ? 1 : 0, message);
  }
  connection.exec("COMMIT");
  connection.close();
}

test("linked_runs_reads_marked_threads_from_the_codex_database", (t: any) => {
  const root = workspace(t);
  const home = path.join(root, "codex-home");
  assert.deepEqual(linkedRuns(home), [], "没有数据库时为空");

  const rollout = path.join(root, "a.jsonl");
  fs.writeFileSync(rollout, `${event("2026-11-02T10:00:00.000Z", { type: "task_started" })}\n`);
  const missing = path.join(root, "missing.jsonl");
  writeThreads(home, [
    ["a", "[T-2] 修登录\n\n细节", 1_793_614_137, rollout, false],
    ["b", "随便聊聊", 1_793_614_138, missing, false],
    ["c", "[T-2] 旧的那次", 1_793_614_000, missing, true],
    ["d", "[T-5] 另一个", 1_793_614_100, missing, false],
  ]);
  const runs = linkedRuns(home);
  assert.deepEqual(
    runs.map((run) => [run.threadId, run.taskId]),
    [
      ["a", 2],
      ["d", 5],
    ],
    "不带编号的、已归档的不算；新的在前",
  );
  assert.equal(runs[0].state, "running");
  assert.equal(runs[0].title, "[T-2] 修登录", "没有标题时用首行");
  assert.equal(runs[0].updatedAt, 1_793_614_137_000, "秒转毫秒");
  assert.equal(runs[1].state, "idle", "rollout 读不到时当作还没开始");
});

test("scratch_dirs_are_not_offered_as_projects", () => {
  for (const candidate of [
    "/tmp",
    "/tmp/jj-exp",
    "/private/var/folders/x/T/abc",
    "/Users/me/Documents/Codex/2026-11-16/new-chat",
    "C:\\Users\\me\\Documents\\Codex\\2026-11-16\\1",
    "/Users/me/.codex/worktrees/ab12/repo",
  ]) {
    assert.ok(isScratchDir(candidate), candidate);
  }
  for (const candidate of [
    "/Users/me/code/codex-max",
    "/Users/me/Codex/notes",
    "/Users/me/tmpfiles",
    "D:\\work\\repo",
  ]) {
    assert.equal(isScratchDir(candidate), false, candidate);
  }
});

test("recent_projects_come_from_thread_working_dirs", (t: any) => {
  // 不放系统临时目录：那里的目录会被当成临时目录过滤掉。
  const base = fs.mkdtempSync(path.join(import.meta.dirname, ".recent-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  if (isScratchDir(base)) {
    t.skip("仓库本身在临时目录或 Codex worktree 里");
    return;
  }
  const root = fs.mkdtempSync(path.join(base, "case-"));
  const home = path.join(root, "codex-home");
  assert.deepEqual(recentProjects(home), [], "没有数据库时为空");

  const repoA = path.join(root, "repo-a");
  const repoB = path.join(root, "repo-b");
  const archivedOnly = path.join(root, "archived-only");
  for (const dir of [repoA, repoB, archivedOnly]) fs.mkdirSync(dir);
  fs.mkdirSync(home, { recursive: true });
  const connection = new DatabaseSync(path.join(home, "state_5.sqlite"));
  connection.exec(
    "CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT, cwd TEXT, updated_at INTEGER, archived INTEGER);",
  );
  const gone = path.join(root, "deleted-repo");
  const rows: Array<[string, string, number, number]> = [
    ["1", `${repoB}/`, 50, 0],
    ["2", repoA, 40, 0],
    ["3", repoB, 30, 0],
    ["4", gone, 60, 0],
    ["5", "/tmp", 70, 0],
    ["6", archivedOnly, 80, 1],
    ["7", "", 90, 0],
  ];
  const insert = connection.prepare("INSERT INTO threads VALUES (?, '', ?, ?, ?)");
  for (const [id, cwd, updatedAt, archived] of rows) insert.run(id, cwd, updatedAt, archived);
  connection.close();
  assert.deepEqual(
    recentProjects(home),
    [repoB, repoA],
    "最近的在前、去重（末尾斜杠不算不同）；不存在的、临时目录、已归档、空的都不算",
  );
});

test("pick_project_writes_the_chosen_folder_and_cancel_changes_nothing", async (t: any) => {
  const root = workspace(t);
  let picked: string | null = null;
  const backend = createTaskBoardBackend({
    dataDir: root,
    tasksDir: path.join(root, "tasks"),
    codexHome: path.join(root, "codex-home"),
    openLink: () => {},
    pickFolder: () => picked,
  });
  await backend.create({ task: { title: "选项目" } });

  picked = null;
  const cancelled = await backend.pickProject({ id: 1 });
  assert.equal(cancelled.picked, null);
  assert.equal(cancelled.tasks[0].project, null, "取消时不改");

  picked = "/Users/me/code/repo";
  const chosen = await backend.pickProject({ id: 1 });
  assert.equal(chosen.picked, "/Users/me/code/repo");
  assert.equal(chosen.tasks[0].project, "/Users/me/code/repo");
  assert.ok(Array.isArray(chosen.projects), "面板数据里带最近项目");
  await assert.rejects(() => backend.pickProject({ id: 9 }), "任务不存在");
});

function sampleTask(id: number, status: string, statusAt: number) {
  const task = parseTask(id, `---\ntitle: "任务 ${id}"\nstatus: "${status}"\n---\n`, 0);
  task.statusAt = statusAt;
  return task;
}

const run = (taskId: number, state: string, startedAt: number | null, finishedAt: number | null) => ({
  taskId,
  threadId: `thread-${taskId}`,
  title: "",
  cwd: "",
  state,
  updatedAt: 0,
  startedAt,
  finishedAt,
  lastMessage: null,
});

test("auto_status_only_follows_events_after_the_last_manual_move", () => {
  const todo = sampleTask(1, "todo", 1_000);
  assert.equal(autoStatus(todo, []), null);
  assert.equal(autoStatus(todo, [run(1, "running", 2_000, null)]), "in_progress");
  assert.equal(autoStatus(todo, [run(1, "running", 500, null)]), null, "进入待办之前就在跑的不算");
  assert.equal(autoStatus(todo, [run(2, "running", 2_000, null)]), null, "别的任务的对话");
  assert.equal(autoStatus(todo, [run(1, "finished", 1_500, 2_000)]), "in_review", "面板没开时已经跑完");

  const doing = sampleTask(1, "in_progress", 1_000);
  assert.equal(autoStatus(doing, [run(1, "finished", 1_500, 2_000)]), "in_review");
  assert.equal(
    autoStatus(doing, [run(1, "finished", 1_500, 2_000), run(1, "running", 2_500, null)]),
    null,
    "还有对话在跑就不进待验收",
  );
  assert.equal(autoStatus(doing, [run(1, "finished", 100, 500)]), null, "手动挪回进行中之后不被旧结果拽走");
  assert.equal(autoStatus(doing, [run(1, "aborted", 1_500, 2_000)]), null, "中断不算做完");

  const review = sampleTask(1, "in_review", 1_000);
  assert.equal(autoStatus(review, [run(1, "running", 2_000, null)]), "in_progress", "验收时又接着让它改");
  for (const status of ["blocked", "done", "cancelled"]) {
    const task = sampleTask(1, status, 1_000);
    assert.equal(autoStatus(task, [run(1, "running", 2_000, null)]), null, `${status} 不自动动`);
    assert.equal(autoStatus(task, [run(1, "finished", 1_500, 2_000)]), null, `${status} 不自动动`);
  }
});

test("apply_auto_status_writes_the_new_status_once", (t: any) => {
  const root = workspace(t);
  const task = createTask(root, { title: "交给 Codex", body: "", status: "todo", project: null });
  const runs = [run(task.id, "running", task.statusAt + 1, null)];
  assert.equal(applyAutoStatus(root, listTasks(root), runs), 1);
  const moved = readTask(root, task.id);
  assert.equal(moved.status, "in_progress");
  assert.equal(applyAutoStatus(root, listTasks(root), runs), 0, "状态时间更新了，同一个事件不会再推一次");
});

test("start_opens_a_new_thread_link_and_the_board_reports_linked_runs", async (t: any) => {
  const root = workspace(t);
  const home = path.join(root, "codex-home");
  const opened: string[] = [];
  const backend = createTaskBoardBackend({
    dataDir: root,
    tasksDir: path.join(root, "tasks"),
    codexHome: home,
    openLink: (url: string) => opened.push(url),
    pickFolder: () => null,
  });

  await backend.create({ task: { title: "交给 Codex", status: "todo" } });
  const started = await backend.start({ id: 1 });
  assert.equal(started.tasks[0].status, "todo", "只是打开新对话，用户发出去之前不改状态");
  assert.equal(opened.length, 1);
  assert.ok(opened[0].startsWith("codex://threads/new?prompt=%5BT-1%5D%20"), opened[0]);
  await assert.rejects(() => backend.start({ id: 9 }));
  assert.equal(opened.length, 1, "任务不存在时不打开");

  // 用户在 Codex 里发出去了：对话开始跑，下次刷新任务进「进行中」，并带回这条对话。
  const rollout = path.join(root, "a.jsonl");
  fs.writeFileSync(rollout, `${event("2099-01-01T00:00:00.000Z", { type: "task_started" })}\n`);
  const missing = path.join(root, "missing.jsonl");
  writeThreads(home, [
    ["thread-a", "[T-1] 交给 Codex", 1_793_614_137, rollout, false],
    ["thread-x", "[T-42] 别的", 1, missing, false],
  ]);
  const board = await backend.list({});
  assert.equal(board.tasks[0].status, "in_progress");
  assert.equal(board.runs.length, 1, "认不出任务的对话不回传");
  assert.equal(board.runs[0].threadId, "thread-a");
  assert.equal(board.runs[0].taskId, 1);
  assert.equal(board.runs[0].state, "running");
});

test("自动进度不覆盖读取列表后用户手动完成的任务", (t: any) => {
  const dir = workspace(t);
  const task = createTask(dir, newTask("等待"));
  const snapshot = listTasks(dir);
  updateTask(dir, task.id, {status:"done"});
  assert.equal(applyAutoStatus(dir, snapshot, [run(task.id, "running", task.statusAt + 1, null)]), 0);
  assert.equal(readTask(dir, task.id).status, "done");
});

test("编号索引不可读、损坏或超出安全整数时拒绝创建，保留原索引和任务", (t: any) => {
  for (const raw of ["{", '{"next":9007199254740992}', '{"next":-1}', null]) {
    const dir = workspace(t);
    const index = path.join(dir, ".tasks.json");
    if (raw === null) fs.mkdirSync(index);
    else fs.writeFileSync(index, raw);
    assert.throws(() => createTask(dir, newTask("新任务")), /编号/);
    assert.deepEqual(fs.readdirSync(dir), [".tasks.json"]);
    if (raw !== null) assert.equal(fs.readFileSync(index, "utf8"), raw);
  }
});

test("丢失编号索引时从已有最大任务编号之后继续，更新不覆盖同名临时文件", (t: any) => {
  const dir = workspace(t);
  fs.writeFileSync(path.join(dir,"8.md"),"以前的任务");
  const tmp = path.join(dir,"8.md.tmp");
  fs.writeFileSync(tmp,"手工备份");
  const task = createTask(dir,newTask("新任务"));
  assert.equal(task.id,9);
  updateTask(dir,8,{title:"更名"});
  assert.equal(fs.readFileSync(tmp,"utf8"),"手工备份");
});

test("任务编号写入失败时保留旧索引，不生成意外任务或临时文件", (t: any) => {
  const dir = workspace(t);
  createTask(dir, newTask("原任务"));
  const index = path.join(dir, ".tasks.json");
  const rename = fs.renameSync;
  t.mock.method(fs, "renameSync", (src: string, dst: string) => {
    if (dst === index) throw new Error("磁盘已满");
    rename(src, dst);
  });
  assert.throws(() => createTask(dir, newTask("写入失败")), /更新任务编号失败/);
  assert.equal(fs.readFileSync(index, "utf8"), '{"next":2}');
  assert.deepEqual(fs.readdirSync(dir).sort(), [".tasks.json", "1.md"]);
  assert.equal(readTask(dir, 1).title, "原任务");
});

test("搜索已有会话按最近活动分页，支持侧栏改名、复合关键词、路径和 ID，排除归档", (t: any) => {
  const home = workspace(t);
  const api = createTaskBoardBackend({ dataDir: home, codexHome: home });
  api.create({ task: newTask("准备发布") });
  writeThreads(home, [
    ["hidden", "归档", 300, "", true],
    ["tagged", "[T-1] 自动识别", 200, "", false],
    ...Array.from({ length: 21 }, (_, i): [string, string, number, string, boolean] =>
      ["chat-" + i, "正文 " + i, i, "", false]),
  ]);
  fs.writeFileSync(path.join(home, "session_index.jsonl"),
    '{"id":"chat-0","thread_name":"旧名称"}\nnot json\n{"id":"chat-0","thread_name":"演示文稿 PPT"}\n');
  const first = api.searchThreads({ id: 1 });
  assert.equal(first.threads.length, 20);
  assert.equal(first.hasMore, true);
  assert.equal(first.threads[0].linked, true);
  const last = api.searchThreads({ id: 1, page: 1 });
  assert.equal(last.hasMore, false);
  assert.deepEqual(last.threads.map((row: any) => row.threadId), ["chat-1", "chat-0"]);
  const hit = api.searchThreads({ id: 1, query: "演文 ppt /repo chat-0 正文" });
  assert.equal(hit.threads.length, 1);
  assert.equal(hit.threads[0].title, "演示文稿 PPT");
  assert.equal(api.searchThreads({ id: 1, query: "归档" }).threads.length, 0);
  assert.throws(() => api.searchThreads({ id: 1, page: -1 }), /参数/);
});

test("批量关联持久化并去重，自动编号会话不重复写入，解除仅影响选中任务", (t: any) => {
  const home = workspace(t);
  const dir = path.join(home, "tasks");
  const api = createTaskBoardBackend({ dataDir: home, codexHome: home });
  api.create({ task: newTask("发布") });
  api.create({ task: newTask("另一个任务") });
  writeThreads(home, [
    ["one", "未带任务标记", 10, "", false],
    ["two", "测试", 9, "", false],
    ["auto", "[T-1] 复核", 8, "", false],
    ["archived", "已归档", 7, "", true],
  ]);
  const dbFile = path.join(home, "state_5.sqlite");
  const before = fs.readFileSync(dbFile);
  for (const threadIds of [["one", "archived"], ["one", "missing"], ["../one"], [], ["x".repeat(129)]]) {
    assert.throws(() => api.linkThreads({ id: 1, threadIds }));
  }
  assert.equal(readTask(dir, 1).extra.has("linkedThreads"), false);
  const board = api.linkThreads({ id: 1, threadIds: ["one", "two", "two", "auto"] });
  assert.equal(board.runs.length, 3);
  const links = readTask(dir, 1).extra.get("linkedThreads");
  assert.deepEqual(Object.keys(links), ["one", "two"]);
  api.linkThreads({ id: 1, threadIds: ["one"] });
  api.update({ id: 1, patch: { title: "新标题" } });
  assert.deepEqual(readTask(dir, 1).extra.get("linkedThreads"), links);
  api.linkThreads({ id: 2, threadIds: ["one"] });
  const reopened = createTaskBoardBackend({ dataDir: home, codexHome: home });
  assert.equal(reopened.searchThreads({ id: 1, query: "one" }).threads[0].linked, true);
  const unlinked = reopened.unlinkThread({ id: 1, threadId: "one" });
  assert.deepEqual(unlinked.runs.filter((r: any) => r.threadId === "one").map((r: any) => r.taskId), [2]);
  assert.deepEqual(fs.readFileSync(dbFile), before);
  fs.renameSync(dbFile, dbFile + ".offline");
  assert.ok(reopened.list().runs.every((r: any) => r.state === "unavailable"));
  reopened.unlinkThread({ id: 1, threadId: "two" });
  assert.equal(readTask(dir, 1).extra.has("linkedThreads"), false);
});

test("手动关联旧结果不送验，多个会话全部正常结束才送验，手动状态优先", async (t: any) => {
  const { zstdCompressSync } = await import("node:zlib");
  const home = workspace(t);
  const file = path.join(home, "a.jsonl");
  const compressed = path.join(home, "b.jsonl.zst");
  const complete = (year: number) => event(year + "-01-01T00:00:00Z", { type: "task_complete" });
  fs.writeFileSync(file, complete(2020));
  fs.writeFileSync(compressed, zstdCompressSync(complete(2021)));
  writeThreads(home, [["a", "A", 2, file, false], ["b", "B", 1, compressed, false]]);
  const api = createTaskBoardBackend({ dataDir: home, codexHome: home });
  api.create({ task: { title: "多条会话", status: "todo" } });
  const linked = api.linkThreads({ id: 1, threadIds: ["a", "b"] });
  assert.equal(linked.tasks[0].status, "todo");
  assert.equal(linked.runs.find((r: any) => r.threadId === "b").state, "finished");
  fs.writeFileSync(file, event("2090-01-01T00:00:00Z", { type: "task_started" }));
  assert.equal(api.list().tasks[0].status, "in_progress");
  fs.writeFileSync(compressed, zstdCompressSync(complete(2091) + "\n"));
  for (const content of [event("2091-01-01T00:00:00Z", { type: "turn_aborted" }),
    event("2091-01-01T00:00:00Z", { type: "task_complete", error: "failed" }), ""]) {
    fs.writeFileSync(file, content);
    assert.equal(api.list().tasks[0].status, "in_progress");
  }
  fs.writeFileSync(file, complete(2092));
  assert.equal(api.list().tasks[0].status, "in_review");
  api.update({ id: 1, patch: { status: "done" } });
  assert.equal(api.list().tasks[0].status, "done");
});

test("迁移后只读最新会话库，识别新版名称、预览和时间列，忽略子会话", (t: any) => {
  const home = workspace(t);
  writeThreads(path.join(home, "sqlite"), [["old", "旧库", 100, "", false]]);
  const db = new DatabaseSync(path.join(home, "state_5.sqlite"));
  db.exec(`CREATE TABLE threads (id TEXT PRIMARY KEY, rollout_path TEXT, name TEXT, preview TEXT,
    updated_at_ms INTEGER, recency_at_ms INTEGER, source TEXT, first_user_message TEXT);
    INSERT INTO threads VALUES
      ('a', '', '部署 ＰＰＴ', '汇报预览', 150000, 300000, 'cli', ''),
      ('b', '', '', '最近', 200000, NULL, NULL, ''),
      ('worker', '', '子会话', '', 400000, NULL, '{"subagent":{"thread_spawn":{}}}', '[T-1] 派工');`);
  db.close();
  const api = createTaskBoardBackend({ dataDir: home, codexHome: home });
  assert.deepEqual(api.create({ task: newTask("复核") }).runs, []);
  const all = api.searchThreads({ id: 1 }).threads;
  assert.deepEqual(all.map((r: any) => [r.threadId, r.title, r.updatedAt]), [["a", "部署 ＰＰＴ", 300000], ["b", "最近", 200000]]);
  assert.equal(api.searchThreads({ id: 1, query: "ppt 汇报" }).threads[0].threadId, "a");
  assert.throws(() => api.linkThreads({ id: 1, threadIds: ["worker"] }), /不可用|不存在/);
});

test("同一轮搜索翻页不受新消息影响，提交时重新检查归档状态", (t: any) => {
  const home = workspace(t);
  writeThreads(home, Array.from({ length: 21 }, (_, i) => ["chat-" + i, "发布", i, "", false]));
  const api = createTaskBoardBackend({ dataDir: home, codexHome: home });
  api.create({ task: newTask("发布") });
  const first = api.searchThreads({ id: 1 });
  const db = new DatabaseSync(path.join(home, "state_5.sqlite"));
  db.exec("UPDATE threads SET updated_at=99 WHERE id='chat-0'");
  const last = api.searchThreads({ id: 1, page: 1, token: first.token });
  assert.deepEqual(last.threads.map((r: any) => r.threadId), ["chat-0"]);
  assert.equal(api.searchThreads({ id: 1, token: first.token, query: "无匹配" }).threads.length, 0);
  assert.equal(api.searchThreads({ id: 1 }).threads[0].threadId, "chat-0");
  db.exec("UPDATE threads SET archived=1 WHERE id='chat-0'");
  db.close();
  assert.throws(() => api.linkThreads({ id: 1, threadIds: ["chat-0"] }), /归档/);
});

test("较新的中断、失败、时间不明或归属不明的记录挡住送验", () => {
  const task = sampleTask(1, "in_progress", 100);
  const success = run(1, "finished", 110, 200);
  const next = (state: string, at: number | null) => ({ ...run(1, state, 120, at), threadId: "second" });
  for (const entry of [next("failed", 250), next("aborted", 200), next("aborted", null),
    next("finished", null), next("unverified", null), { ...next("aborted", 150), linkedAt: 90 }]) {
    assert.equal(autoStatus(task, [success, entry]), null, entry.state);
  }
  assert.equal(autoStatus(task, [success, next("aborted", 150)]), "in_review");
});

test("按会话核对普通与压缩日志，拒绝借用其他会话的完成状态或正文", async (t: any) => {
  const { zstdCompressSync } = await import("node:zlib");
  const home = workspace(t);
  const text = (id: string) => JSON.stringify({ type: "session_meta", payload: { id } }) + "\n" +
    event("2099-01-01T00:00:00Z", { type: "task_complete", last_agent_message: "属于 " + id });
  fs.writeFileSync(path.join(home, "a.jsonl"), text("other"));
  fs.writeFileSync(path.join(home, "b.jsonl.zst"), zstdCompressSync(text("b")));
  writeThreads(home, [
    ["a", "[T-1] 错配", 3, path.join(home, "a.jsonl"), false],
    ["b", "[T-1] 原地压缩", 2, "b.jsonl", false],
    ["c", "[T-1] 压缩缓存不能跨会话", 1, "b.jsonl.zst", false],
  ]);
  const api = createTaskBoardBackend({ dataDir: home, codexHome: home });
  const board = api.create({ task: newTask("核对") });
  assert.deepEqual(board.runs.map((r: any) => [r.state, r.lastMessage]),
    [["unverified", null], ["finished", "属于 b"], ["unverified", null]]);
  assert.equal(board.tasks[0].status, "backlog");
});

test("单独的失败事件、长工具输出和恰好对齐读取边界的回合", (t: any) => {
  const file = path.join(workspace(t), "a.jsonl");
  const start = event("2099-01-01T00:00:00Z", { type: "task_started" });
  fs.writeFileSync(file, start + "\n" + event("2099-01-01T00:00:01Z", { type: "task_failed" }));
  assert.equal(rolloutRunState(file).state, "failed");
  for (const size of [256 * 1024, 500 * 1024]) {
    fs.writeFileSync(file, "{}\n" + (start + "\n").padEnd(size, "x"));
    assert.equal(rolloutRunState(file).state, "running", "工具输出不应挤掉开始事件");
  }
});

test("精确 ID 排在模糊匹配前，其他任务的编号消息不会挤掉当前关联", (t: any) => {
  const home = workspace(t);
  writeThreads(home, Array.from({ length: 502 }, (_, i) => ["chat-" + i, i ? "[T-2] 其他" : "[T-1] 当前", i, "", false]));
  const api = createTaskBoardBackend({ dataDir: home, codexHome: home });
  api.create({ task: newTask("发布") });
  const hit = api.searchThreads({ id: 1, query: "chat-0" }).threads[0];
  assert.equal(hit.threadId, "chat-0");
  assert.equal(hit.linked, true);
  assert.deepEqual(api.list().runs.map((row: any) => row.threadId), ["chat-0"]);
});

test("末尾回合事件还未写完时，不沿用上次的成功结果", (t: any) => {
  const file = path.join(workspace(t), "a.jsonl");
  const complete = event("2099-01-01T00:00:00Z", { type: "task_complete" });
  const started = event("2099-01-01T00:00:01Z", { type: "task_started" });
  fs.writeFileSync(file, complete + "\n" + started.slice(0, -1));
  assert.equal(rolloutRunState(file).state, "unverified");
  fs.appendFileSync(file, "}\n");
  assert.equal(rolloutRunState(file).state, "running");
});
