export default async (payload, { service }) => {
  const reason = await service('swarm').gate({ id: payload.session_id, tool: payload.tool_name, input: payload.tool_input, cwd: payload.cwd });
  return reason ? { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: reason } } : null;
};
