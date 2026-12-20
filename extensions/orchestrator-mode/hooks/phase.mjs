const UP = "mcp__codex_plus_extensions__orchestrator__enter_plan_mode";
const DOWN = "mcp__codex_plus_extensions__orchestrator__exit_plan_mode";
const report =
  "[plan review due] Call " +
  UP +
  " now with reason describing completed steps, evidence, failed checks, deviations and remaining work. No other tools until hand-back. Do not continue executing or finish the task first.";
const deny = (reason) => ({
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: reason,
  },
});
const readTools = new Set([
  "Read",
  "Glob",
  "Grep",
  "LS",
  "read_file",
  "list_dir",
  "grep_files",
  "view_image",
  "update_plan",
  "list_mcp_resources",
  "list_mcp_resource_templates",
  "read_mcp_resource",
  "tool_search",
  "search_tools",
  "request_user_input",
  "request_user_input_async",
  "send_message_to_user_async",
]);
const readCommands = new Set([
  "pwd",
  "ls",
  "cat",
  "head",
  "tail",
  "wc",
  "nl",
  "od",
  "du",
  "df",
  "cut",
  "tr",
  "basename",
  "dirname",
  "realpath",
  "readlink",
  "whoami",
  "uname",
  "id",
  "grep",
  "fgrep",
  "egrep",
  "rg",
  "which",
  "echo",
]);
const gitCommands = new Set([
  "status",
  "diff",
  "log",
  "show",
  "rev-parse",
  "ls-files",
  "ls-tree",
  "grep",
  "blame",
  "describe",
  "name-rev",
  "merge-base",
  "shortlog",
  "rev-list",
]);
function safeOne(words) {
  let [tool, ...args] = words;
  if (!tool || words.some((word) => word.includes("\u0000"))) return false;
  if (/^\/(?:usr\/)?bin\/[a-z][a-z0-9-]*$/.test(tool)) tool = tool.slice(tool.lastIndexOf("/") + 1);
  if (!/^[a-z][a-z0-9-]*$/.test(tool)) return false;
  if (tool === "git") {
    if (args[0] === "--no-pager") args = args.slice(1);
    if (!gitCommands.has(args[0])) return false;
    return args
      .slice(1)
      .every(
        (argument) =>
          !argument.startsWith("-") ||
          /^--(?:short|stat|cached|staged|porcelain|oneline|name-only|name-status|no-color|no-ext-diff|no-textconv|no-patch|graph|all|branches|tags|abbrev-ref|show-toplevel|show-current|date|since|until|max-count|format|pretty|numstat|summary|no-renames|relative|exclude-standard|[0-9]+)(?:=[^\s]+)?$/.test(
            argument,
          ) ||
          /^-(?:-|[0-9]+|[nU][0-9]*|[pwsurbBMCfinlv]+)$/.test(argument),
      );
  }
  if (tool === "sed")
    return (
      args[0] === "-n" &&
      /^[0-9]+(?:,(?:[0-9]+|\$))?p$/.test(args[1] || "") &&
      args.slice(2).every((word) => !word.startsWith("-"))
    );
  if (tool === "find")
    return args.every(
      (word) =>
        !word.startsWith("-") ||
        /^(?:-name|-iname|-type|-maxdepth|-mindepth|-path|-ipath|-size|-mtime|-print|-print0|-o|-a|-not|-L|-P)$/.test(
          word,
        ),
    );
  if (!readCommands.has(tool)) return false;
  if (tool === "rg")
    return args.every(
      (argument) =>
        !argument.startsWith("-") ||
        /^-(?:-|[nlicsSwFHvUxQIbLgoaN]+|[mABC][0-9]*)$/.test(argument) ||
        /^--(?:line-number|files|files-with-matches|count|ignore-case|hidden|no-heading|no-config|fixed-strings|glob|type|max-count|context|no-ignore|no-messages|smart-case|word-regexp|only-matching|no-filename|with-filename)(?:=[^\s]+)?$/.test(
          argument,
        ),
    );
  if (tool === "ls" && args.some((argument) => argument === "--hyperlink=always")) return false;
  return true;
}
export function readOnly(raw) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 12000 || /[\u0000-\u001f\u007f]/.test(raw))
    return false;
  let words = [],
    token = "",
    quote = "",
    begun = false;
  function flush() {
    if (begun) words.push(token);
    token = "";
    begun = false;
  }
  for (let index = 0; index < raw.length; index++) {
    const ch = raw[index];
    if (quote) {
      if (ch === quote) {
        quote = "";
        continue;
      }
      if (quote === '"' && (ch === "$" || ch.charCodeAt(0) === 96 || ch === "\\")) return false;
      token += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      begun = true;
      continue;
    }
    if (ch === " ") {
      flush();
      continue;
    }
    if (ch === "|" || ch === ";" || ch === "&") {
      if (ch === "&" && raw[index + 1] !== "&") return false;
      if (ch !== ";" && raw[index + 1] === ch) index++;
      flush();
      if (!safeOne(words)) return false;
      words = [];
      continue;
    }
    if (!/^[\w./:@=+,%~-]$/.test(ch)) return false;
    begun = true;
    token += ch;
  }
  flush();
  return !quote && safeOne(words);
}
function permittedRead(tool, input) {
  if (readTools.has(tool)) return true;
  if (["Bash", "exec_command", "shell_command", "shell"].includes(tool)) {
    if (
      !input ||
      input.shell ||
      input.login ||
      input.tty ||
      input.additional_permissions ||
      (input.sandbox_permissions != null && input.sandbox_permissions !== "use_default") ||
      (input.command != null && input.cmd != null && input.command !== input.cmd)
    )
      return false;
    return readOnly(input?.command ?? input?.cmd);
  }
  return false;
}
async function activeTurn(query, id, turn) {
  if (!turn || !query?.listEvents) return false;
  const [last] = await query.listEvents(id, {
    types: ["turn/start", "turn/complete", "turn/aborted"],
    fromEnd: true,
    limit: 1,
  });
  return last?.type === "turn/start" && last.data?.turn === turn;
}
export default async function gate(payload, { service, event, sessionQuery }) {
  const id = payload?.session_id,
    turn = payload?.turn_id || "",
    name = payload?.tool_name || "";
  if (!id || !["PreToolUse", "Stop"].includes(event)) return null;
  let phase;
  try {
    const origin = service("orchestrator");
    const row = await origin.get(id);
    if (!row?.phase) return null;
    phase = row.phase;
    if (phase === "handoff" || phase === "handback") {
      return event === "Stop"
        ? null
        : deny("The hand-off is already recorded. End this turn now without any more tool calls.");
    }
    const up = name === UP || name === "orchestrator__enter_plan_mode";
    const down = name === DOWN || name === "orchestrator__exit_plan_mode";
    if (phase === "planning") {
      if (event === "Stop" || down || permittedRead(name, payload.tool_input)) return null;
      return deny(
        "Plan mode is read-only. Use a simple inspection command or " +
          DOWN +
          " with the complete plan. The executor performs changes and checks that may write files.",
      );
    }
    if (phase !== "executing" && phase !== "review-due") return null;
    if (event === "PreToolUse" && up) return null;
    if (!turn)
      return event === "PreToolUse"
        ? deny("Missing Orchestrator turn identifier. Hand back for review.")
        : null;
    const stop = event === "Stop";
    // 会话日志可能滞后于新轮启动，先按原版已确认的执行轮次过滤。
    if (stop && row.executionTurn && row.executionTurn !== turn) return null;
    if (stop && !(await activeTurn(sessionQuery, id, turn))) return null;
    const res = await service("orchModeReview").check({
      id,
      turn,
      call: stop ? "" : payload.tool_use_id,
      stop,
      required: phase === "review-due",
    });
    if (!res.due) return null;
    if (event === "PreToolUse") return deny(report);
    if (!payload.stop_hook_active || !res.retry) return { decision: "block", reason: report };
    const current = await origin.get(id);
    if (
      !["review-due", "executing"].includes(current?.phase) ||
      current.pending ||
      current.updatedAt !== row.updatedAt
    )
      return null;
    if (!(await activeTurn(sessionQuery, id, turn))) return null;
    const receipt = await origin.handoff({
      threadId: id,
      kind: "enter",
      sourceTurn: turn,
      text: "[plan review due] Automatic hand-back. The execution turn ended without the required report. No completion or verification is assumed. Check the actual tool results and any new user request before deciding what remains.",
    });
    if (!receipt?.ok) return { decision: "block", reason: report };
    return null;
  } catch {
    if (!phase) return null;
    if (event === "Stop")
      return ["executing", "review-due"].includes(phase)
        ? { decision: "block", reason: "Review state is unavailable. " + report }
        : null;
    return deny(
      "Orchestrator could not verify the current phase. Pause changes and report the connection problem.",
    );
  }
}
