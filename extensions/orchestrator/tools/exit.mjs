// 会话 ID 只来自宿主。新会话的首次交接还可携带由页面签发的 ticket。
export default async ({ plan, ticket }, { threadId, service }) => {
  const result = await service("orchestrator").handoff({ threadId, kind: "exit", text: String(plan ?? ""), ticket });
  if (!result?.ok) return result?.reason || "Nothing was handed off.";
  const receipt = result.receipt ? "[orch-receipt:" + result.receipt + "] " : "";
  return receipt + "Plan submitted. End this turn now. The executor starts after the hand-off is confirmed.";
};
