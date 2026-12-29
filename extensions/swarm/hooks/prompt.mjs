// Only the submit hook can enroll a coordinator. MCP arguments cannot supply an identity.
export default async (payload, { service }) => {
  const prompt = String(payload.prompt || '');
  const start = /^\s*\/swarm(?:\s|$)/.test(prompt);
  const additionalContext = await service('swarm').prompt({
    id: payload.session_id, turn: payload.turn_id, cwd: payload.cwd,
    text: start ? prompt.slice(0, 256) : prompt.startsWith('[swarm]') ? '[swarm]' : '',
    mode: payload.collaboration_mode?.mode || payload.permission_mode,
    model: payload.model, effort: payload.reasoning_effort,
    sandbox: payload.sandbox_policy?.type, approval: payload.approval_policy,
  });
  return additionalContext ? { hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext } } : null;
};
