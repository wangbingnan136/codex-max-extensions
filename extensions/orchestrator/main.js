/// <reference path="../../types/codex-plus-extensions.d.ts" />
// Orchestrator 页面接线：下拉框多一项 Orchestrator；选中后每条用户消息走规划模型（A），
// A 调 exit_plan_mode 交棒后自动用执行模型（B）开下一轮，B 调 enter_plan_mode 或复核到期 / 用户插话时交回 A。
// 纯逻辑在 engine.js；阶段表与门禁在 backend/main.mjs。
codexPlus.extension({
  inject: { sessionQuery: { required: false }, sessions: { required: true }, orchestrator: { required: true } },
  apply(ctx) {
    const cfg = () => {
      const c = ctx.config || {};
      return { planner: String(c.planner || ""), executor: String(c.executor || ""), plannerEffort: String(c.plannerEffort || ""), executorEffort: String(c.executorEffort || "") };
    };
    ctx.onConfigUpdate(() => true); // ctx.config 原地换成新值，不用重载
    ctx.registerSettingsPanel?.({
      render: ({ container, config, saveConfig }) => orchSettings({
        container, config, save: saveConfig, load: () => ctx.backend.call("models"),
        dark: !!container.closest(".dark, [data-theme=dark]") || globalThis.matchMedia?.("(prefers-color-scheme: dark)")?.matches,
      }),
    });
    const phases = new Map(); // 会话 → 阶段（后台的本地镜像，供同步的请求中间件读）
    const running = new Set();
    const advancing = new Set();
    const steps = new Map();
    const receipts = new Map();
    const legacyCalls = new Map();
    const watches = new Map();
    function stopWatch(id) {
      watches.get(id)?.cancel?.();
      watches.delete(id);
    }
    const openingMessages = new Map();
    const turns = new Map();
    const stopped = new Set();
    let disposed = false;
    const report = error => ctx.toast("Orchestrator：" + (error?.message || error), { type: "error" });
    const ready = ctx.orchestrator.list().then(all => {
      for (const [id, state] of Object.entries(all || {})) {
        if (!phases.has(id)) phases.set(id, state.phase);
      }
    }).catch(report);
    const setPhase = async (id, phase, extra = {}) => {
      await ctx.orchestrator.set(id, { phase, ...extra });
      phases.set(id, phase);
    };
    const requestReview = async (id, turn) => {
      if (!await ctx.orchestrator.requestReview(id, turn)) return false;
      if (disposed || phases.get(id) !== "executing" || (turn && turns.has(id) && turns.get(id) !== turn)) return false;
      phases.set(id, "review-due");
      return true;
    };
    const forget = async id => {
      await ctx.orchestrator.drop(id);
      stopWatch(id);
      phases.delete(id);
      steps.delete(id);
      turns.delete(id);
      stopped.delete(id);
      running.delete(id);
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
    let lastClient;
    const syncPicker = config => {
      try {
        const client = config ? ctx.native?.findQueryClient?.() : lastClient;
        if (client) lastClient = client;
        for (const query of client?.getQueryCache?.()?.getAll?.() || []) {
          const key = query.queryKey;
          if (!Array.isArray(key) || !key.some((part) => typeof part === "string" && ORCH_MODEL_QUERY_KEY.test(part))) continue;
          const data = query.state?.data;
          const patched = orchPatchModelQueryData(data, config);
          if (patched !== data) client.setQueryData(key, patched);
        }
      } catch {}
    };
    ctx.setInterval(() => syncPicker(cfg()), 1500);

    ctx.on("agent/request", async (params, next) => {
      const config = await next();
      const tid = String(params?.conversationId || "");
      // 新对话先选模型，后过 codex/request。用本条消息的 ID 传递选择，避免先换模型后丢失协议。
      if (!tid && config?.model !== ORCH_VIRTUAL_MODEL) return config;
      await ready;
      if (disposed || (tid && (running.has(tid) || advancing.has(tid)))) return config;
      const c = cfg();
      const model = String(config?.model || "");
      const known = phases.has(tid);
      if (model !== ORCH_VIRTUAL_MODEL && !(known && [c.planner, c.executor].includes(model))) {
        if (known && model) await forget(tid);
        return config;
      }
      if (!c.planner || !c.executor || [c.planner, c.executor].includes(ORCH_VIRTUAL_MODEL)) {
        report("请在拓展设置中选择可用的规划模型和执行模型");
        return config;
      }
      if (tid) {
        if (!known) await ctx.sessions.append(tid, { role: "developer", text: orchDeveloperInstructions() });
        steps.delete(tid);
        stopped.delete(tid);
        await setPhase(tid, "planning", { pending: null, steps: 0 });
      } else {
        const message = String(params?.agent?.id || "");
        if (!message) return config;
        if (openingMessages.size >= 64) openingMessages.delete(openingMessages.keys().next().value);
        openingMessages.set(message, await ctx.orchestrator.prepare());
      }
      return { ...config, model: c.planner, ...(c.plannerEffort ? { reasoningEffort: c.plannerEffort } : {}) };
    });

    ctx.intercept("codex/request", (value, next) => {
      const { method, params } = value;
      const opening = method === "turn/start" && !params?.threadId;
      const message = String(params?.clientUserMessageId || "");
      const ticket = opening ? openingMessages.get(message) : undefined;
      const rewrite = key => {
        const request = key ? orchWithModel(params, ORCH_VIRTUAL_MODEL) : params;
        const result = orchRewriteRequest(method, request, { ...cfg(), ticket: key, phaseOf: id => phases.get(id) });
        if (!result) return next(value);
        if (result.phase === "review-due") {
          const id = String(params.threadId);
          return requestReview(id, params.expectedTurnId || turns.get(id))
            .catch(error => { report(error); return false; })
            .then(changed => next(changed ? { ...value, params: result.params } : value));
        }
        return next({ ...value, params: result.params });
      };
      if (opening && !ticket && orchModelOf(params) === ORCH_VIRTUAL_MODEL) {
        return ctx.orchestrator.prepare().then(rewrite);
      }
      return rewrite(ticket);
    });

    // 仅会话实际空闲后开始下一轮。工具通知往往早于宿主的 running 事件，不能凭通知直接发起一轮。
    // 全局状态通知批量刷新，后台窗口还会降频。只在交接期间查当前会话最后一个轮次事件。
    function watchCompletion(id, sourceTurn) {
      if (!sourceTurn || !ctx.sessionQuery?.listEvents || !ctx.setTimeout || disposed) return;
      if (watches.get(id)?.turn === sourceTurn) return;
      stopWatch(id);
      const watch = { turn: sourceTurn, until: Date.now() + 30000 };
      watches.set(id, watch);
      const current = () => !disposed && watches.get(id) === watch;
      async function check() {
        if (!current()) return;
        try {
          const [last] = await ctx.sessionQuery.listEvents(id, {
            types: ["turn/start", "turn/complete", "turn/aborted"], fromEnd: true, limit: 1,
          });
          if (!current()) return;
          if (last?.data?.turn && last.data.turn !== sourceTurn) return stopWatch(id);
          if (last?.data?.turn === sourceTurn && ["turn/complete", "turn/aborted"].includes(last.type)) {
            stopWatch(id);
            handleStatus({ sessionId: id, status: last.type === "turn/complete" ? "idle" : "aborted", turn: sourceTurn });
            return;
          }
        } catch { /* 状态订阅仍然有效。 */ }
        if (!current()) return;
        if (Date.now() >= watch.until) return stopWatch(id);
        watch.cancel = ctx.setTimeout(check, 550);
      }
      watch.cancel = ctx.setTimeout(check, 350);
    }
    ctx.backend.on("handoff", ({ threadId, sourceTurn }) => {
      if (!threadId || disposed || advancing.has(threadId)) return;
      // 后台事件可能晚于实际开轮。读取最新状态，不能让旧通知把执行阶段改回交接中。
      const task = ctx.orchestrator.get(threadId).then(state => {
        if (state && !disposed) {
          phases.set(threadId, state.phase);
          if (sourceTurn && state.pending?.sourceTurn === sourceTurn) watchCompletion(threadId, sourceTurn);
        }
      }).catch(report).finally(() => {
        if (receipts.get(threadId) === task) receipts.delete(threadId);
      });
      receipts.set(threadId, task);
    });
    function handleStatus({ sessionId, status, turn }) {
      const tid = String(sessionId || "");
      if (!tid || disposed) return;
      if (status === "running") {
        if (turn) turns.set(tid, turn);
        running.add(tid);
        stopped.delete(tid);
        return;
      }
      if (turn && turns.has(tid) && turns.get(tid) !== turn) return;
      if (watches.get(tid)?.turn === turn) stopWatch(tid);
      turns.delete(tid);
      running.delete(tid);
      if (status === "aborted") {
        if (phases.has(tid) || receipts.has(tid)) stopped.add(tid);
        return;
      }
      if (status === "idle") void advance(tid, turn);
    }
    ctx.on("agent/status", handleStatus);

    async function advance(tid, turnId) {
      const cancelled = () => disposed || running.has(tid) || stopped.has(tid);
      if (cancelled() || advancing.has(tid)) return;
      advancing.add(tid);
      let claim;
      let startedTurn = null;
      try {
        await ready;
        await receipts.get(tid);
        if (cancelled() || !phases.has(tid)) return;
        claim = await ctx.orchestrator.claim(tid, turnId);
        if (!claim || cancelled()) return;
        const { pending, token } = claim;
        const c = cfg();
        const toExecutor = pending.kind === "exit";
        if (!pending.appended) {
          await ctx.sessions.append(tid, {
            role: "developer",
            text: toExecutor ? orchHandoffMessage({ ...c, plan: pending.text }) : orchHandbackMessage({ ...c, report: pending.text }),
          });
          await ctx.orchestrator.appended(tid, token);
        }
        if (cancelled()) return;
        const effort = toExecutor ? c.executorEffort : c.plannerEffort;
        const turn = await ctx.sessions.startTurn(tid, [orchText(toExecutor ? "Orchestrator · 执行计划" : "Orchestrator · 复核执行情况")], {
          model: toExecutor ? c.executor : c.planner,
          ...(effort ? { effort } : {}),
        });
        if (!turn?.id || ["failed", "interrupted", "cancelled"].includes(turn.status)) throw Error("宿主未确认下一轮已启动");
        startedTurn = turn.id;
        steps.delete(tid);
        phases.set(tid, toExecutor ? "executing" : "planning");
        turns.set(tid, turn.id);
        running.add(tid);
      } catch (error) {
        report("接力失败，交接内容已保留。" + (error?.message || error));
      } finally {
        if (claim) await ctx.orchestrator.finish(tid, claim.token, !!startedTurn, startedTurn).catch(report);
        advancing.delete(tid);
      }
    }

    ctx.on("session/event", (event, meta) => {
      const tid = String(meta?.sessionId || "");
      if (!tid || disposed) return;
      const data = event?.data;
      const call = data?.callId && tid + "/" + data.callId;
      const submitted = call && event.type === "tool/call" &&
        /orchestrator__(exit|enter)_plan_mode/.exec(data.name + " " + data.input);
      if (submitted) {
        if (legacyCalls.size >= 64) legacyCalls.delete(legacyCalls.keys().next().value);
        legacyCalls.set(call, { kind: submitted[1], input: String(data.input || ""), turn: data.turn });
      }
      if (event?.type === "tool/result") {
        const old = legacyCalls.get(call);
        legacyCalls.delete(call);
        if (!old || old.turn !== data.turn) return;
        const output = String(data.output || "");
        const kind = output.includes("计划已提交。") ? "exit" : output.includes("结果已提交复核。") ? "enter" : null;
        if (!kind || kind !== old.kind) return;
        const task = ctx.orchestrator.confirm(tid, kind, old.input, data.turn).then(async result => {
          if (result?.ok && !disposed) phases.set(tid, (await ctx.orchestrator.get(tid)).phase);
        }).catch(report).finally(() => {
          if (receipts.get(tid) === task) receipts.delete(tid);
        });
        receipts.set(tid, task);
        return;
      }
      if (event?.type !== "tool/call" || phases.get(tid) !== "executing") return;
      const turn = data?.turn || turns.get(tid);
      if (turn && turns.has(tid) && turns.get(tid) !== turn) return;
      let step = steps.get(tid);
      if (!step || step.turn !== turn) {
        step = { turn, calls: new Set(), count: 0 };
        steps.set(tid, step);
      }
      if (step.count >= ORCH_REVIEW_EVERY || (call && step.calls.has(call))) return;
      if (call) step.calls.add(call);
      if (++step.count !== ORCH_REVIEW_EVERY) return;
      void requestReview(tid, turn).then(changed => {
        if (changed && steps.get(tid) === step) return ctx.sessions.steer(tid,
          [orchText(orchReviewRequest({ ...cfg(), since: step.count }))], turn);
      }).catch(report);
    });

    ctx.effect(() => () => {
      disposed = true;
      for (const id of watches.keys()) stopWatch(id);
      legacyCalls.clear();
      syncPicker(null);
      lastClient = null;
    });
  },
});
