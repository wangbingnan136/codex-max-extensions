export default async ({ reason }, { threadId, service }) => {
  const result = await service("orchestrator").handoff({ threadId, kind: "enter", text: String(reason ?? "") });
  if (!result?.ok) return result?.reason || "Nothing was handed back.";
  const receipt = result.receipt ? "[orch-receipt:" + result.receipt + "] " : "";
  return receipt + "Review submitted. End this turn now and wait for the planner.";
};
