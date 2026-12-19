// 门禁：编排会话在规划 / 待复核阶段时拒绝改文件（只匹配 apply_patch，不拖慢别的工具调用）。
export default async (payload, { service }) => {
  const reason = await service("orchestrator").gate({ threadId: payload?.session_id, tool: payload?.tool_name });
  return reason
    ? { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } }
    : null;
};
