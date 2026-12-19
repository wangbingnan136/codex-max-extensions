/// <reference path="../../types/codex-plus-extensions.d.ts" />
// Orchestrator 页面接线：下拉框多一项 Orchestrator；选中后每条用户消息走规划模型（A），
// A 调 exit_plan_mode 交棒后自动用执行模型（B）开下一轮，B 调 enter_plan_mode 或复核到期 / 用户插话时交回 A。
// 纯逻辑在 engine.js；阶段表与门禁在 backend/main.mjs。
codexPlus.extension({
  inject: { sessions: { required: true }, orchestrator: { required: true } },
  apply(ctx) {
    const cfg = () => {
      const c = ctx.config || {};
      return { planner: String(c.planner || ""), executor: String(c.executor || ""), plannerEffort: String(c.plannerEffort || ""), executorEffort: String(c.executorEffort || "") };
    };
    ctx.onConfigUpdate(() => true); // ctx.config 原地换成新值，不用重载
    const phases = new Map(); // 会话 → 阶段（后台的本地镜像，供同步的请求中间件读）
    const running = new Set();
    const advancing = new Set();
    const steps = new Map();
    let newThreadAt = 0;

    const setPhase = (tid, phase, extra = {}) => {
      phases.set(tid, phase);
      return ctx.orchestrator.set(tid, { phase, ...extra }).catch((error) => ctx.toast(`Orchestrator 状态保存失败：${error?.message || error}`, { type: "error" }));
    };
    const forget = (tid) => {
      phases.delete(tid);
      steps.delete(tid);
      void ctx.orchestrator.drop(tid).catch(() => {});
    };

    // ---------- 下拉框里的 Orchestrator ----------
    ctx.intercept("codex/exchange", (exchange, next) => {
      // 用 Orchestrator 建的会话：从返回里拿会话 id 登记（输入框新会话走 agent/request，那里没有 id）。
      if (exchange?.method === "thread/start" && orchModelOf(exchange.params) === ORCH_VIRTUAL_MODEL) {
        return next({ ...exchange, send: async () => {
          const result = await exchange.send();
          const tid = String(result?.thread?.id || "");
          if (tid) await setPhase(tid, "planning", { pending: null, steps: 0 });
          return result;
        } });
      }
      if (exchange?.method !== "model/list") return next(exchange);
      return next({ ...exchange, send: async () => {
        const result = await exchange.send();
        if (exchange.params?.cursor || !Array.isArray(result?.data)) return result;
        const data = orchWithModelList(result.data, cfg());
        return data === result.data ? result : { ...result, data };
      } });
    });
    // 新版 Codex 的模型列表请求不一定经过 exchange：直接补 React Query 缓存。
    ctx.setInterval(() => {
      try {
        const client = ctx.native?.findQueryClient?.();
        for (const query of client?.getQueryCache?.()?.getAll?.() || []) {
          const key = query.queryKey;
          if (!Array.isArray(key) || !key.some((part) => typeof part === "string" && ORCH_MODEL_QUERY_KEY.test(part))) continue;
          const data = query.state?.data;
          const patched = orchPatchModelQueryData(data, cfg());
          if (patched !== data) client.setQueryData(key, patched);
        }
      } catch {}
    }, 1500);

    // ---------- 每条用户消息：选了 Orchestrator 就交给规划模型 ----------
    ctx.on("agent/request", async (params, next) => {
      const config = await next();
      const tid = String(params?.conversationId || "");
      if (tid && running.has(tid)) return config; // 正在跑时是插话，由 codex/request 处理
      const c = cfg();
      const model = String(config?.model || "");
      const known = Boolean(tid) && phases.has(tid);
      const orchestrate = model === ORCH_VIRTUAL_MODEL || (known && (model === c.planner || model === c.executor));
      if (!orchestrate) {
        if (known) forget(tid); // 用户换了别的模型：退出编排
        return config;
      }
      if (!c.planner || !c.executor) {
        ctx.toast("Orchestrator 还没配置规划模型和执行模型（拓展设置里填）", { type: "error" });
        return config;
      }
      if (tid) {
        if (!known) {
          // 已有会话中途切进来：会话级指令要等下次打开才生效，先补一条隐藏的协议消息。
          await ctx.sessions.append(tid, { role: "developer", text: orchDeveloperInstructions() }).catch(() => {});
          ctx.toast("已切到 Orchestrator。交棒工具在新对话里最稳定；这个对话重新打开后完整生效。", { type: "info" });
        }
        steps.delete(tid);
        await setPhase(tid, "planning", { pending: null, steps: 0 });
      } else {
        newThreadAt = Date.now();
      }
      return { ...config, model: c.planner, ...(c.plannerEffort ? { reasoningEffort: c.plannerEffort } : {}) };
    });

    // ---------- 建会话 / 恢复会话挂协议与工具；执行中插话要求先交回 ----------
    ctx.intercept("codex/request", (value, next) => {
      const rewrite = orchRewriteRequest(value?.method, value?.params, { phaseOf: (tid) => phases.get(tid) ?? null, ...cfg() });
      if (!rewrite) return next(value);
      if (rewrite.phase) void setPhase(String(value.params.threadId), rewrite.phase);
      return next({ ...value, params: rewrite.params });
    });

    // ---------- 一轮结束后接力 ----------
    ctx.on("agent/status", ({ sessionId, status }) => {
      const tid = String(sessionId || "");
      if (!tid) return;
      if (status === "running") {
        running.add(tid);
        if (newThreadAt && Date.now() - newThreadAt < 15_000 && !phases.has(tid)) {
          newThreadAt = 0;
          void setPhase(tid, "planning", { pending: null, steps: 0 });
        }
        return;
      }
      running.delete(tid);
      void advance(tid);
    });
    ctx.backend.on("handoff", ({ threadId }) => {
      const tid = String(threadId || "");
      if (tid) phases.set(tid, phases.get(tid) === "planning" ? "handoff" : "handback");
      void advance(tid);
    });

    async function advance(tid) {
      if (!tid || running.has(tid) || advancing.has(tid)) return;
      advancing.add(tid);
      try {
        const state = await ctx.orchestrator.get(tid);
        const pending = state?.pending;
        if (!pending) return;
        const c = cfg();
        const toExecutor = pending.kind === "exit";
        steps.delete(tid);
        await setPhase(tid, toExecutor ? "executing" : "planning", { pending: null, steps: 0 });
        // 原版的隐藏系统消息：交棒 / 复核内容作为 developer 消息进历史，本轮输入只留一句标记。
        await ctx.sessions.append(tid, {
          role: "developer",
          text: toExecutor ? orchHandoffMessage({ ...c, plan: pending.text }) : orchHandbackMessage({ ...c, report: pending.text }),
        });
        const effort = toExecutor ? c.executorEffort : c.plannerEffort;
        await ctx.sessions.startTurn(tid, [orchText(toExecutor ? "Orchestrator · 执行计划" : "Orchestrator · 复核执行情况")], {
          model: toExecutor ? c.executor : c.planner,
          ...(effort ? { effort } : {}),
        });
      } catch (error) {
        ctx.toast(`Orchestrator 接力失败：${error?.message || error}`, { type: "error" });
      } finally {
        advancing.delete(tid);
      }
    }

    // ---------- 执行模型每 30 次调用复核一次 ----------
    ctx.on("session/event", (event, meta) => {
      if (event?.type !== "tool/call") return;
      const tid = String(meta?.sessionId || "");
      if (phases.get(tid) !== "executing") return;
      const count = (steps.get(tid) || 0) + 1;
      steps.set(tid, count);
      if (count % ORCH_REVIEW_EVERY !== 0) return;
      void setPhase(tid, "review-due");
      ctx.sessions.steer(tid, [orchText(orchReviewRequest({ ...cfg(), since: count }))])
        .catch((error) => ctx.toast(`Orchestrator 复核提醒发送失败：${error?.message || error}`, { type: "warn" }));
    });

    // 启动时取回后台记着的编排会话（页面刷新、热重载后接着认）。
    void ctx.orchestrator.list().then((all) => {
      for (const [tid, state] of Object.entries(all || {})) if (!phases.has(tid)) phases.set(tid, state?.phase || "planning");
    }).catch(() => {});
  },
});
