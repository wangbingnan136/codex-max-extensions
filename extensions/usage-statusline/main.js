  // 用量状态栏拓展的入口：拓展启用时开始观察输入框、轮询本会话的 token 事件，停用 / 热重载时摘掉状态栏。
  // 状态栏放进公开插槽 composer.below 给的容器；取数走清单里声明的 /thread-usage-live 与 /request-log/recent。
  // 解码速度来自请求日志；缓存和上下文仍来自 rollout 尾部。缓存热度与「趁热压缩」用 rollout 的最后请求时间，
  // 压缩经内置的 sessions 服务（app-server 的 thread/compact/start）。
  // 算好的读数作为服务 codexpp.usage 提供：cached(threadId?) → { speed, decodeSpeed, outputThroughput, cache, context, stale, modelContextWindow, lastRequestAt, contextTokens } | null。
  codexPlus.extension({ inject: ["sessions"], apply: (ctx) => {
    const heatPrefsKey = "heatPrefs";
    const readNumber = (value, fallback, min, max) => {
      const number = Number(value);
      if (!Number.isFinite(number)) return fallback;
      return Math.min(max, Math.max(min, number));
    };
    const readPrefs = () => {
      const base = ctx.config || {};
      const local = ctx.storage?.get?.(heatPrefsKey, null);
      const merged = local && typeof local === "object" ? { ...base, ...local } : base;
      return {
        showCacheHeat: merged.showCacheHeat !== false,
        cacheTtlMinutes: readNumber(merged.cacheTtlMinutes, 15, 1, 240),
        warmRemainPercent: readNumber(merged.warmRemainPercent, 33, 5, 85),
        compactThresholdK: readNumber(merged.compactThresholdK, 100, 0, 1000),
        hasLocalOverride: !!(local && typeof local === "object" && Object.keys(local).length > 0),
      };
    };

    codexPlusUsageHost.call = (route, payload) => ctx.call(route, payload);
    codexPlusUsageHost.diagnose = (event, detail) => ctx.call("/diagnostics/log", { event, detail: detail || {} }).catch(() => {});
    codexPlusUsageHost.legacySessionId = () => codexPlus.currentSession().id;
    codexPlusUsageHost.heatConfig = () => readPrefs();
    codexPlusUsageHost.cacheTtlMinutes = () => readPrefs().cacheTtlMinutes;
    codexPlusUsageHost.saveHeatPrefs = (patch) => {
      if (!ctx.storage?.set) return readPrefs();
      if (patch === null) {
        ctx.storage.remove?.(heatPrefsKey);
      } else {
        const current = ctx.storage.get?.(heatPrefsKey, null);
        const next = { ...(current && typeof current === "object" ? current : {}), ...patch };
        ctx.storage.set(heatPrefsKey, next);
      }
      codexPlusUsageState.lastFingerprint = "";
      codexPlusUsageSyncDom();
      return readPrefs();
    };
    codexPlusUsageHost.autoPrefs = (id) => ctx.storage.get("autoCompact:" + id, null);
    codexPlusUsageHost.saveAutoPrefs = (id, value) => {
      if (value) ctx.storage.set("autoCompact:" + id, value);
      else ctx.storage.remove("autoCompact:" + id);
    };
    codexPlusUsageHost.ask = (question) => ctx.ask(question);
    codexPlusUsageHost.compact = (threadId) => ctx.sessions.compact(threadId);
    codexPlusUsageHost.toast = (message, options) => ctx.toast(message, options);

    ctx.onConfigUpdate?.((next, previous) => {
      // 管理器中显式保存了配置时，同步清掉同字段的弹层临时覆盖，避免管理器改动看起来不生效。
      const local = ctx.storage?.get?.(heatPrefsKey, null);
      if (local && typeof local === "object" && next && previous) {
        const cleaned = { ...local };
        let changed = false;
        for (const key of ["showCacheHeat", "cacheTtlMinutes", "warmRemainPercent", "compactThresholdK"]) {
          if (key in cleaned && next[key] !== previous[key]) {
            delete cleaned[key];
            changed = true;
          }
        }
        if (changed) {
          if (Object.keys(cleaned).length) ctx.storage.set(heatPrefsKey, cleaned);
          else ctx.storage.remove?.(heatPrefsKey);
        }
      }
      codexPlusUsageState.lastFingerprint = "";
      codexPlusUsageSyncDom();
      return true;
    });

    ctx.registerSlot({
      slot: "composer.below",
      render: ({ container }) => {
        codexPlusUsageState.slotHosts.add(container);
        syncCodexPlusUsageStatusLine();
        return () => {
          codexPlusUsageState.slotHosts.delete(container);
          if (codexPlusUsageState.node?.parentElement === container) codexPlusUsageState.node.remove();
          syncCodexPlusUsageStatusLine();
        };
      },
    });
    ctx.effect(() => {
      // 旧版注入里的内置用量状态栏（拆包前）还在页面里时先停掉它（停了就不会再起），否则输入框下方会有两条。
      // 已安装的 codex-max 与本地构建共用配置目录、或 Codex 还没按新版重新注入时会出现这种情况。
      window.__codexPlusUsageStatusLineRuntime?.dispose?.();
      const disposeScan = ctx.onScan(() => codexPlusUsageSyncDom(), { phase: "light" });
      const onCompleted = (sessionId) => {
        const id = codexPlusUsageValidThreadId(sessionId);
        codexPlusUsageNoteTurnCompleted(id);
        // 后台聊天只在结束一轮且用户设过阈值时读一次尾部，不新增定时轮询。
        if (!id || !codexPlusUsageHost.autoPrefs(id)?.threshold) return;
        void ctx.call("/thread-usage-live", { session_id: id }).then((result) => {
          if (codexPlusUsageState.running && result?.status === "ok" && result.session_id === id) {
            return codexPlusUsageMaybeCompact(id, result.events?.at(-1)?.total_tokens, result.can_compact === true);
          }
        }).catch(() => {});
      };
      const disposeAgentStatus = ctx.on("agent/status", ({ sessionId, status }) => {
        if (status === "idle" || status === "aborted") onCompleted(sessionId);
      });
      const disposeLegacyCompletion = ctx.on("codex/turn/completed", (params) => {
        onCompleted(params?.threadId);
      });
      startCodexPlusUsageStatusLine();
      return () => {
        disposeLegacyCompletion?.();
        disposeAgentStatus?.();
        disposeScan?.();
        stopCodexPlusUsageStatusLine();
      };
    });
    ctx.provide("codexpp.usage", Object.freeze({
      cached: (threadId) => codexPlusUsageSnapshot(codexPlusUsageState.cache.get(String(threadId || codexPlus.currentSessionId()))),
    }));
  }, });
