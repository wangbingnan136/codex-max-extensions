// 执行模型交回：登记汇报，页面等这一轮结束后用规划模型开复核轮。
export default async ({ reason }, { threadId, service }) => {
  if (!threadId) return "This Codex build does not tell tools which conversation called them, so nothing was handed back. Update codex-max, then carry on with the task yourself.";
  const result = await service("orchestrator").handoff({ threadId, kind: "enter", text: String(reason ?? "") });
  if (!result?.ok) return result?.reason || "Nothing was handed back.";
  return "Handed back to the planning model, which takes over in the next turn of this conversation. End your turn now with no further tool calls or text.";
};
