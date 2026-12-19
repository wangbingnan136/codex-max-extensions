  // 只读 Codex 会话用量。首 token 优先使用 Codex 的完成事件，首字计时仅作估算。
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

    const timers = new Map();
    codexPlusUsageHost.timing = (id) => timers.get(id) || null;
    codexPlusUsageHost.summary = (threadId, rolloutPath) => ctx.backend?.call(
      "summary", { threadId, rolloutPath }, { timeout: 3000 },
    );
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
      let scanFrame = null;
      const disposeScan = ctx.onScan(() => {
        if (scanFrame !== null) return;
        scanFrame = codexPlusUsageOnFrame(() => {
          scanFrame = null;
          codexPlusUsageSyncDom();
        });
      }, { phase: "light" });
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
      const disposeStart = ctx.on("codex/turn/started", ({ threadId, turn }) => {
        if (!threadId || !turn?.id || timers.get(threadId)?.turnId === turn.id) return;
        timers.delete(threadId);
        timers.set(threadId, { turnId: turn.id, start: Date.now() });
        if (timers.size > 32) timers.delete(timers.keys().next().value);
      });
      const disposeText = ctx.on("codex/item/agentMessage/delta", ({ threadId, turnId, delta }) => {
        const timer = timers.get(threadId);
        if (timer && timer.turnId === turnId && timer.firstTextMs == null && delta) {
          timer.firstTextMs = Math.max(0, Date.now() - timer.start);
        }
      });
      const disposeLegacyCompletion = ctx.on("codex/turn/completed", (params) => {
        const timer = timers.get(params?.threadId);
        const ms = params?.turn?.timeToFirstTokenMs;
        if (timer && timer.turnId === params?.turn?.id && Number.isFinite(ms) && ms >= 0) timer.firstTokenMs = ms;
        onCompleted(params?.threadId);
      });
      startCodexPlusUsageStatusLine();
      return () => {
        disposeStart?.();
        disposeText?.();
        timers.clear();
        disposeLegacyCompletion?.();
        disposeAgentStatus?.();
        disposeScan?.();
        if (scanFrame !== null) {
          if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(scanFrame);
          else clearTimeout(scanFrame);
        }
        stopCodexPlusUsageStatusLine();
      };
    });
    ctx.provide("codexpp.usage", Object.freeze({
      cached: (threadId) => codexPlusUsageSnapshot(codexPlusUsageState.cache.get(String(threadId || codexPlus.currentSessionId()))),
    }));
  }, });
