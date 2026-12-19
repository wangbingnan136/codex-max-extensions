// 记录调用发生在哪一轮，后台只会把计划交给这轮的完成事件。
export async function submit(args, { threadId, service, sessionQuery }) {
  let sourceTurn;
  if (threadId && sessionQuery?.listEvents) {
    try {
      const [last] = await sessionQuery.listEvents(threadId, {
        types: ["turn/start", "turn/complete", "turn/aborted"], fromEnd: true, limit: 1,
      });
      if (last?.type === "turn/start") sourceTurn = last.data?.turn;
    } catch { /* 未提供历史查询时，沿用宿主的空闲事件。 */ }
  }
  const result = await service("orchestrator").handoff({ ...args, threadId, sourceTurn });
  if (!result?.ok) return result?.reason || "交接未完成，请检查当前会话。";
  return args.kind === "exit" ? "计划已提交。" : "结果已提交复核。";
}
