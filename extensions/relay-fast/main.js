// 闪电加速拓展主入口：只要当前选中模型是 GPT 系列即显示闪电开关并注入加速档位；
// 对话中途切换到任何非 GPT 模型时立即收起闪电开关并在下一轮自动清除会话粘性 serviceTier。

const RELAY_FAST_STYLE_ID = "codex-plus-ext-relay-fast-style";
const RELAY_FAST_STORAGE_TIER = "desiredTier";
const RELAY_FAST_STORAGE_MANUAL = "manualOverride";
const RELAY_FAST_STORAGE_DOWNGRADED = "downgradedScopes";
const RELAY_FAST_STORAGE_VERIFIED = "verifiedScopes";
const RELAY_FAST_STORAGE_RELAY_STATE = "lastRelayState";

const RELAY_FAST_BOLT_SVG =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="currentColor" aria-hidden="true"><path d="M9.4 1.3a.55.55 0 0 1 .52.68L8.88 6h4.07a.55.55 0 0 1 .43.89l-6.23 7.6a.55.55 0 0 1-.96-.47L7.22 9.8H3.15a.55.55 0 0 1-.43-.89l6.23-7.4a.55.55 0 0 1 .45-.21Z"/></svg>';

codexPlus.extension({
  inject: { sessions: { required: false } },
  apply(ctx) {
    let runtimeConfig = { ...(ctx.config || {}) };
    let catalogSnapshot = null;
    const cachedRelayState = ctx.storage.get(RELAY_FAST_STORAGE_RELAY_STATE, null);
    let backendStatus = cachedRelayState && typeof cachedRelayState === "object"
      ? {
          isRelay: cachedRelayState.isRelay !== false,
          modelProvider: String(cachedRelayState.modelProvider || ""),
          model: String(cachedRelayState.model || ""),
        }
      : { isRelay: true, modelProvider: "", model: "" };
    const threadModels = new Map();
    const injectedThreads = new Set();
    let pendingProbe = null;
    // Codex 自己画了速度控件时，档位以用户在原生菜单里的选择为准，拓展不再改写。
    let nativeSpeedVisible = false;

    let desiredTier = relayFastNormalizeTier(
      ctx.storage.get(RELAY_FAST_STORAGE_MANUAL, false)
        ? ctx.storage.get(RELAY_FAST_STORAGE_TIER, runtimeConfig.defaultTier)
        : runtimeConfig.defaultTier,
      "fast",
    );
    let downgradedScopes = pruneExpiredDowngrades(ctx.storage.get(RELAY_FAST_STORAGE_DOWNGRADED, {}));
    const verifiedScopes = new Set(
      Array.isArray(ctx.storage.get(RELAY_FAST_STORAGE_VERIFIED, []))
        ? ctx.storage.get(RELAY_FAST_STORAGE_VERIFIED, [])
        : [],
    );

    function pruneExpiredDowngrades(raw) {
      const next = {};
      if (!raw || typeof raw !== "object") return next;
      const now = Date.now();
      for (const [key, at] of Object.entries(raw)) {
        if (relayFastIsScopeDowngraded(raw, key, now)) next[key] = Number(at);
      }
      return next;
    }

    function saveDowngradedScopes() {
      downgradedScopes = pruneExpiredDowngrades(downgradedScopes);
      ctx.storage.set(RELAY_FAST_STORAGE_DOWNGRADED, downgradedScopes);
    }

    function markScopeVerified(scopeKey) {
      if (!scopeKey || verifiedScopes.has(scopeKey)) return;
      verifiedScopes.add(scopeKey);
      ctx.storage.set(RELAY_FAST_STORAGE_VERIFIED, [...verifiedScopes].slice(-64));
    }

    function bareSessionId(rawId) {
      return String(rawId || "").trim().replace(/^local:/i, "");
    }

    function currentProviderName() {
      return String(
        backendStatus?.modelProvider ||
          catalogSnapshot?.model_provider ||
          catalogSnapshot?.provider_name ||
          "",
      ).trim();
    }

    function isRelayActive() {
      if (backendStatus?.isRelay === false) {
        const provider = String(catalogSnapshot?.model_provider || "").trim().toLowerCase();
        return Boolean(provider) && !RELAY_FAST_RESERVED_PROVIDERS.has(provider);
      }
      return true;
    }

    function persistRelayState() {
      ctx.storage.set(RELAY_FAST_STORAGE_RELAY_STATE, {
        isRelay: isRelayActive(),
        modelProvider: currentProviderName(),
        model: String(backendStatus?.model || catalogSnapshot?.model || catalogSnapshot?.default_model || "").trim(),
      });
    }

    function readModelButtonLabel(modelBtn) {
      if (!modelBtn) return "";
      return String(modelBtn.textContent || modelBtn.getAttribute?.("aria-label") || "").trim();
    }

    /** 若 Codex 原生已在同一底栏渲染了官方自带的 Fast / Speed 切换按钮，则自动避让不画双份。 */
    function hasNativeSpeedButton(row) {
      if (!row?.querySelectorAll) return false;
      for (const btn of row.querySelectorAll("button")) {
        if (btn.classList?.contains("codex-plus-relay-fast-btn")) continue;
        if (btn.getAttribute?.("data-codex-plus-ext")) continue;
        const nav = String(btn.getAttribute?.("data-composer-navigation-target") || "").toLowerCase();
        if (nav === "speed" || nav === "service-tier" || nav === "fast") return true;
      }
      return false;
    }

    function modelFromTurnParams(params, threadId = "") {
      const direct = String(params?.collaborationMode?.settings?.model || params?.model || "").trim();
      if (direct) return direct;
      // 若本轮请求未显式带 model，优先结合当前可见输入框的模型按钮解析，防止沿用旧轮次的过期模型
      const visibleModelBtn = typeof document !== "undefined"
        ? Array.from(document.querySelectorAll?.('[data-composer-navigation-target="reasoning"]') || []).find(
            (b) => (b.getBoundingClientRect?.()?.width ?? 1) > 0,
          )
        : null;
      const fromPicker = visibleModelBtn
        ? relayFastResolveUiModel({
            buttonText: readModelButtonLabel(visibleModelBtn),
            threadModel: "",
            catalog: catalogSnapshot,
          })
        : "";
      if (fromPicker) return fromPicker;
      if (threadId && threadModels.has(threadId)) return threadModels.get(threadId);
      return String(backendStatus?.model || catalogSnapshot?.model || catalogSnapshot?.default_model || "").trim();
    }

    function rememberThreadModel(threadId, model) {
      const id = bareSessionId(threadId);
      const name = String(model || "").trim();
      if (!id || !name) return;
      threadModels.set(id, name);
      while (threadModels.size > 64) {
        const oldest = threadModels.keys().next().value;
        if (oldest === undefined) break;
        threadModels.delete(oldest);
      }
    }

    ctx.effect(() => {
      let style = document.getElementById(RELAY_FAST_STYLE_ID);
      if (!style) {
        style = document.createElement("style");
        style.id = RELAY_FAST_STYLE_ID;
        style.setAttribute("data-codex-plus-ext", "relay-fast");
        document.head.appendChild(style);
      }
      style.textContent = `
        .codex-plus-relay-fast-btn {
          display: inline-flex;
          align-items: center;
          gap: 4px;
          height: 26px;
          padding: 0 8px;
          border-radius: 999px;
          border: 1px solid transparent;
          background: transparent;
          color: var(--color-token-text-secondary, currentColor);
          font-size: 12px;
          font-weight: 550;
          line-height: 1;
          cursor: pointer;
          user-select: none;
          transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease, opacity 120ms ease;
        }
        .codex-plus-relay-fast-btn:hover {
          background: var(--color-token-list-hover-background, color-mix(in srgb, currentColor 10%, transparent));
        }
        .codex-plus-relay-fast-btn[data-tier="off"] {
          opacity: 0.58;
        }
        .codex-plus-relay-fast-btn[data-tier="fast"] {
          color: #d97706;
          background: color-mix(in srgb, #f59e0b 14%, transparent);
          border-color: color-mix(in srgb, #f59e0b 30%, transparent);
        }
        .codex-plus-relay-fast-btn[data-tier="ultrafast"] {
          color: #ea580c;
          background: linear-gradient(135deg, color-mix(in srgb, #f59e0b 20%, transparent), color-mix(in srgb, #ef4444 16%, transparent));
          border-color: color-mix(in srgb, #f97316 36%, transparent);
        }
        .codex-plus-relay-fast-bolts {
          display: inline-flex;
          align-items: center;
        }
        .codex-plus-relay-fast-bolts svg + svg {
          margin-left: -4px;
        }
        .codex-plus-relay-fast-sub {
          font-size: 10px;
          opacity: 0.85;
          font-weight: 500;
        }
      `;
      return () => style?.remove();
    });

    const slotHandle = ctx.registerSlot({
      slot: "composer.model",
      order: 5,
      render({ container }) {
        container.textContent = "";
        if (!isRelayActive()) return;
        const row = container.parentElement?.closest?.("div.flex") || container.parentElement;
        nativeSpeedVisible = hasNativeSpeedButton(row);
        if (nativeSpeedVisible) return;

        const modelBtn = row?.querySelector?.('[data-composer-navigation-target="reasoning"]');
        let lastObservedLabel = readModelButtonLabel(modelBtn);
        let cleanupObserver = undefined;

        // 直接盯住当前输入区的模型选择按钮：一旦用户在下拉菜单切了模型（文字或 aria-label 变化），
        // 不必发消息、0 毫秒立刻重判显隐（切到非 GPT 当场消失，切回 GPT 当场出现）。
        if (modelBtn && typeof MutationObserver === "function") {
          const observer = new MutationObserver(() => {
            const currentLabel = readModelButtonLabel(modelBtn);
            if (currentLabel !== lastObservedLabel) {
              lastObservedLabel = currentLabel;
              slotHandle.refresh();
            }
          });
          observer.observe(modelBtn, {
            characterData: true,
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ["aria-label", "title"],
          });
          cleanupObserver = () => observer.disconnect();
        }

        const activeThreadId = bareSessionId(ctx.currentSessionId());
        const uiModel = relayFastResolveUiModel({
          buttonText: lastObservedLabel,
          threadModel: activeThreadId ? threadModels.get(activeThreadId) || "" : "",
          catalog: catalogSnapshot,
        });

        // 只要当前模型不是 GPT 系列（如 Claude / DeepSeek / Gemini / Kimi），立刻隐藏闪电开关，但保留监听以便切回 GPT 时恢复。
        if (!uiModel || !relayFastMatchesModel(uiModel, runtimeConfig.modelPattern)) {
          return cleanupObserver;
        }

        const scopeKey = relayFastScopeKey(uiModel, currentProviderName());
        const { effectiveTier, downgraded } = relayFastResolveEffectiveTier({
          desiredTier,
          downgradedMap: downgradedScopes,
          scopeKey,
          autoDowngrade: runtimeConfig.autoDowngradeToFast !== false,
        });

        const button = document.createElement("button");
        button.type = "button";
        button.className = "codex-plus-relay-fast-btn";
        button.setAttribute("data-codex-plus-ext", "relay-fast");
        button.dataset.tier = effectiveTier;
        if (downgraded) button.dataset.downgraded = "true";

        const label =
          effectiveTier === "ultrafast" ? "Ultra" : effectiveTier === "fast" ? "Fast" : "";
        const title =
          effectiveTier === "fast" && downgraded
            ? `闪电加速：当前套餐不支持 Ultrafast，已自动降级为 Fast 优先加速（点击关闭加速）`
            : effectiveTier === "fast"
              ? `闪电加速：Fast 优先模式（模型：${uiModel}，点击切换为 Ultrafast）`
              : effectiveTier === "ultrafast"
                ? `闪电加速：Ultrafast 极速模式（模型：${uiModel}，点击关闭加速）`
                : `闪电加速：已关闭（模型：${uiModel}，点击开启 Fast 优先加速）`;

        button.title = title;
        button.setAttribute("aria-label", title);
        button.setAttribute("aria-pressed", String(effectiveTier !== "off"));

        const bolts = document.createElement("span");
        bolts.className = "codex-plus-relay-fast-bolts";
        bolts.innerHTML = effectiveTier === "ultrafast" ? `${RELAY_FAST_BOLT_SVG}${RELAY_FAST_BOLT_SVG}` : RELAY_FAST_BOLT_SVG;
        button.appendChild(bolts);

        if (label) {
          const textNode = document.createElement("span");
          textNode.textContent = label;
          button.appendChild(textNode);
        }
        if (downgraded) {
          const badge = document.createElement("span");
          badge.className = "codex-plus-relay-fast-sub";
          badge.textContent = "自动";
          button.appendChild(badge);
        }

        button.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          desiredTier = downgraded ? "off" : relayFastNextTier(desiredTier);
          ctx.storage.set(RELAY_FAST_STORAGE_MANUAL, true);
          ctx.storage.set(RELAY_FAST_STORAGE_TIER, desiredTier);
          if (desiredTier === "ultrafast" && scopeKey && downgradedScopes[scopeKey]) {
            delete downgradedScopes[scopeKey];
            saveDowngradedScopes();
          }
          slotHandle.refresh();
          const notice =
            desiredTier === "fast"
              ? "已开启 Fast（priority）优先加速"
              : desiredTier === "ultrafast"
                ? "已切换为 Ultrafast 极速加速（套餐不支持时将自动降级为 Fast）"
                : "已关闭闪电加速（恢复普通模式）";
          ctx.toast(notice, { type: "info" });
        });

        container.appendChild(button);
        return cleanupObserver;
      },
    });

    // 用户在模型下拉菜单点击选模项后也补一次微任务刷新，双保险确保切换模型即时生效。
    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      ctx.listen(
        window,
        "click",
        (event) => {
          const target = event?.target;
          if (target?.closest?.('[data-model-picker-view], [role="menuitemradio"], [role="option"]')) {
            setTimeout(() => slotHandle.refresh(), 0);
          }
        },
        true,
      );
    }

    ctx.onScan(() => {
      slotHandle.refresh();
    });

    // 拦截发往 codex app-server 的请求：
    // - GPT 系列模型：按所选档位注入 Fast（priority）或 Ultrafast；
    // - 非 GPT 模型：绝不注入加速；且若该会话上一轮曾开过 GPT 加速，主动下发 "default" 清除会话粘性档位！
    ctx.intercept("codex/request", (value, next) => {
      const method = value?.method;
      if (method !== "turn/start" && method !== "thread/start") {
        return next(value);
      }
      if (!isRelayActive()) {
        return next(value);
      }

      const params = value?.params;
      if (!params || typeof params !== "object") return next(value);

      const threadId = bareSessionId(params.threadId || params.conversationId || ctx.currentSessionId());
      const model = modelFromTurnParams(params, threadId);
      if (threadId && model) rememberThreadModel(threadId, model);

      const isGpt = Boolean(model) && relayFastMatchesModel(model, runtimeConfig.modelPattern);
      const wasInjected = threadId ? injectedThreads.has(threadId) : false;

      if (!isGpt) {
        pendingProbe = null;
        if (!wasInjected) return next(value);
        if (threadId) injectedThreads.delete(threadId);
        const cleared = relayFastApplyToTurnParams(params, "off", true, false);
        return cleared.params === params ? next(value) : next({ ...value, params: cleared.params });
      }

      if (nativeSpeedVisible) {
        pendingProbe = null;
        if (threadId) injectedThreads.delete(threadId);
        return next(value);
      }

      const scopeKey = relayFastScopeKey(model, currentProviderName());
      const { effectiveTier } = relayFastResolveEffectiveTier({
        desiredTier,
        downgradedMap: downgradedScopes,
        scopeKey,
        autoDowngrade: runtimeConfig.autoDowngradeToFast !== false,
      });

      const applied = relayFastApplyToTurnParams(params, effectiveTier, wasInjected, true);

      if (threadId) {
        if (applied.injected) injectedThreads.add(threadId);
        else injectedThreads.delete(threadId);
      }

      if (method === "turn/start" && effectiveTier === "ultrafast" && Array.isArray(params.input) && params.input.length > 0) {
        const cleanInput = relayFastCleanInputForRetry(params.input);
        if (cleanInput.length > 0) {
          pendingProbe = {
            threadId,
            model,
            scopeKey,
            input: cleanInput,
            effort: params.effort ?? undefined,
            collaborationMode: params.collaborationMode ? structuredClone(params.collaborationMode) : undefined,
            sentAt: Date.now(),
            retried: false,
          };
        }
      } else if (method === "turn/start") {
        pendingProbe = null;
      }

      return applied.params === params ? next(value) : next({ ...value, params: applied.params });
    });

    async function handlePotentialUltrafastRejection(errorText, hintThreadId = "") {
      if (runtimeConfig.autoDowngradeToFast === false) return;
      if (!pendingProbe || pendingProbe.retried) return;
      if (Date.now() - pendingProbe.sentAt > 120_000) {
        pendingProbe = null;
        return;
      }
      // 别的对话里的报错不能消费这一轮的探测，否则会把这轮的输入重发进当前打开的对话。
      const hint = bareSessionId(hintThreadId);
      if (hint && pendingProbe.threadId && hint !== pendingProbe.threadId) return;
      const isVerified = verifiedScopes.has(pendingProbe.scopeKey);
      if (!relayFastIsUnsupportedError(errorText, isVerified)) return;

      const probe = pendingProbe;
      probe.retried = true;
      pendingProbe = null;

      downgradedScopes[probe.scopeKey] = Date.now();
      saveDowngradedScopes();
      slotHandle.refresh();

      const targetThreadId = bareSessionId(probe.threadId || hintThreadId || ctx.currentSessionId());
      if (!targetThreadId || !ctx.sessions?.startTurn) {
        ctx.toast("当前套餐不支持 Ultrafast，已自动降级为 Fast 加速（请重发上一条消息）", { type: "warn" });
        return;
      }

      ctx.toast("当前套餐不支持 Ultrafast，已自动降级为 Fast 加速并重发", { type: "info" });
      try {
        const options = {
          serviceTier: "priority",
          ...(probe.model ? { model: probe.model } : {}),
          ...(probe.effort != null ? { effort: probe.effort } : {}),
          ...(probe.collaborationMode ? { collaborationMode: probe.collaborationMode } : {}),
        };
        await ctx.sessions.startTurn(targetThreadId, probe.input, options);
      } catch (retryError) {
        ctx.toast(`自动以 Fast 模式重发失败：${String(retryError?.message || retryError)}`, { type: "warn" });
      }
    }

    const seenErrorItems = new Set();
    ctx.registerSlot({
      slot: "activity.after",
      render({ kind, itemIds, text }) {
        if (kind !== "error" || !text) return;
        const key = Array.isArray(itemIds) && itemIds.length ? itemIds.join(",") : text;
        if (seenErrorItems.has(key)) return;
        seenErrorItems.add(key);
        while (seenErrorItems.size > 64) {
          const oldest = seenErrorItems.keys().next().value;
          if (oldest === undefined) break;
          seenErrorItems.delete(oldest);
        }
        void handlePotentialUltrafastRejection(text, ctx.currentSessionId());
      },
    });

    ctx.on("codex/error", (params) => {
      const msg = params?.error?.message || params?.message || "";
      if (msg) void handlePotentialUltrafastRejection(msg, params?.threadId || "");
    });

    ctx.on("codex/turn/completed", (params) => {
      const status = String(params?.turn?.status || "");
      if (status === "failed") {
        const msg = params?.turn?.error?.message || "";
        if (msg) void handlePotentialUltrafastRejection(msg, params?.threadId || "");
        return;
      }
      if (pendingProbe && !pendingProbe.retried) {
        markScopeVerified(pendingProbe.scopeKey);
        pendingProbe = null;
      }
    });

    ctx.on("session/event", (event) => {
      if (!pendingProbe || pendingProbe.retried) return;
      if (event?.type === "assistant/message" || event?.type === "turn/complete") {
        markScopeVerified(pendingProbe.scopeKey);
        pendingProbe = null;
      }
    });

    ctx.onConfigUpdate((next) => {
      runtimeConfig = { ...(next || {}) };
      if (!ctx.storage.get(RELAY_FAST_STORAGE_MANUAL, false)) {
        desiredTier = relayFastNormalizeTier(runtimeConfig.defaultTier, "fast");
      }
      void refreshRuntimeState();
      slotHandle.refresh();
      return true;
    });

    ctx.backend.on("catalog/synced", (state) => {
      if (state && typeof state === "object") {
        backendStatus = { ...backendStatus, ...state };
        persistRelayState();
      }
      void refreshCatalogSnapshot();
    });

    async function refreshCatalogSnapshot() {
      try {
        const result = await ctx.call("/model-catalog/public", {});
        if (result && typeof result === "object") {
          catalogSnapshot = result;
          persistRelayState();
          slotHandle.refresh();
        }
      } catch {}
    }

    async function refreshRuntimeState() {
      await Promise.allSettled([
        ctx.backend.call("sync").then((state) => {
          if (state && typeof state === "object") {
            backendStatus = { ...backendStatus, ...state };
          }
        }),
        refreshCatalogSnapshot(),
      ]);
      persistRelayState();
      slotHandle.refresh();
    }

    void refreshRuntimeState();
  },
});
