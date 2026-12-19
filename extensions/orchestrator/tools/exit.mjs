// 规划模型交棒：登记计划，页面等这一轮结束后用执行模型开下一轮。threadId 由宿主从 MCP _meta 取出。
export default async ({ plan }, { threadId, service }) => {
  if (!threadId) return "This Codex build does not tell tools which conversation called them, so nothing was handed off. Update codex-max, then carry on with the task yourself.";
  const result = await service("orchestrator").handoff({ threadId, kind: "exit", text: String(plan ?? "") });
  if (!result?.ok) return result?.reason || "Nothing was handed off.";
  return "Plan handed off. The execution model takes over in the next turn of this conversation. End your turn now with no further tool calls or text.";
};
