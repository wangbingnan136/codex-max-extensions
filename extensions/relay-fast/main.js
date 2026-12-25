// 闪电加速拓展主入口：只要当前选中模型是 GPT 系列即显示闪电开关并注入加速档位；
// 对话中途切换到任何非 GPT 模型时立即收起闪电开关并在下一轮自动清除会话粘性 serviceTier。

const RELAY_FAST_STYLE_ID = "codex-plus-ext-relay-fast-style";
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
    // 每个会话各自保存待处理的 Ultra 探测，别的会话发消息或结束都不会清掉它。
    const pendingProbes = new Map();
    const nativeSpeedContainers = new Map();

    function bareSessionId(rawId) {
      const id = String(rawId || "").trim().replace(/^local:/i, "");
      return id === "home" || /^client-new-thread:/i.test(id) ? "" : id;
    }

    function composerMarker(root) {
      return String(root?.querySelector?.("[data-above-composer-conversation-id]")
        ?.getAttribute?.("data-above-composer-conversation-id") || "").trim().replace(/^local:/i, "");
    }

    function isHome(root) {
      const placement = root?.getAttribute?.("data-composer-placement");
      return placement === "home" || (!placement && !!root?.querySelector?.('form[data-composer-placement="home"]'));
    }

    function composerId(root) {
      return isHome(root) ? "" : bareSessionId(composerMarker(root));
    }

    // 首页可能还带着上一段对话的 ID。草稿只跟输入框走，不读写全局或临时 ID 的档位。
    const drafts = new WeakMap();
    const openings = new Map();
    const submitted = new Map(); // 输入框 → 还未取得消息编号的发送快照
    const prepared = new Map(); // clientUserMessageId → 进入异步处理前的快照

    function draftKey(root) {
      const raw = composerMarker(root);
      if (/^client-new-thread:.+/i.test(raw)) return raw;
      return isHome(root) || raw === "home" ? "home" : "";
    }

    function draftTier(root) {
      const saved = drafts.get(root);
      return saved?.key === draftKey(root) ? saved.tier : relayFastNormalizeTier(runtimeConfig.defaultTier, "off");
    }

    function snapshotDraft(root) {
      const native = [...nativeSpeedContainers.values()].includes(root);
      return { root, key: draftKey(root), tier: draftTier(root), native, at: Date.now(), saved: drafts.get(root) };
    }

    // 提交后首页可能在 startConversation 到达前就被卸载。
    function captureSend(event) {
      const root = event.target?.closest?.("[data-codex-composer-root]");
      if (!root) return;
      const key = draftKey(root);
      submitted.delete(root);
      if (!key) return;
      const snapshot = snapshotDraft(root);
      submitted.set(root, snapshot);
      ctx.setTimeout?.(() => { if (submitted.get(root) === snapshot) submitted.delete(root); }, 5000);
    }
    ctx.listen(document, "keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) captureSend(event);
    }, true);
    ctx.listen(document, "submit", captureSend, true);
    ctx.listen(document, "click", (event) => {
      if (event.target?.closest?.('button[type="submit"], button[aria-label="发送"], button[aria-label="Send"]')) captureSend(event);
    }, true);

    function pendingDrafts(key) {
      return [...submitted.values()].filter(item => Date.now() - item.at < 5000
        && (!key || item.key === key)
        && (item.root.isConnected === false || draftKey(item.root) === item.key));
    }

    function visibleDraft(key) {
      const candidates = Array.from(document.querySelectorAll("[data-codex-composer-root]")).filter(root => {
        const draft = draftKey(root);
        return draft && (!key || draft === key) && root.isConnected !== false
          && (root.getBoundingClientRect?.().width ?? 1) > 0;
      });
      const root = candidates.length === 1 ? candidates[0] : candidates.find(node => node.contains?.(document.activeElement));
      return root ? snapshotDraft(root) : null;
    }

    // 宿主可能在请求前等待其他拓展。先用消息编号锁定选择，不能按请求返回顺序分配档位。
    ctx.on("agent/pre-step", (params, next) => {
      const message = params.messages?.[0]?.id;
      if (!params.conversationId && typeof message === "string" && message && !prepared.has(message)) {
        const pending = pendingDrafts("");
        const item = pending.length > 1 ? null : pending[0] || visibleDraft("");
        if (item) submitted.delete(item.root);
        // 无法确认归属也要记下，防止稍后误拿另一个刚提交的输入框。
        prepared.set(message, item);
        ctx.setTimeout?.(() => prepared.delete(message), 5000);
      }
      return next();
    });

    function openingDraft(params) {
      const key = String(params.clientThreadId || params.threadId || params.conversationId || "").replace(/^local:/i, "");
      const message = params.clientUserMessageId;
      if (prepared.has(message)) {
        const item = prepared.get(message);
        if (!key || item?.key === key) return item;
      }
      const pending = pendingDrafts(key);
      if (pending.length) return pending.length === 1 ? pending[0] : null;
      return visibleDraft(key);
    }

    function applyOpening(params) {
      const message = params.clientUserMessageId;
      if (typeof message !== "string" || !message || params.sideConversation || !Array.isArray(params.input) || !params.input.length
          || (!params.cwd && !Array.isArray(params.workspaceRoots))) return params;
      const model = params.collaborationMode?.settings?.model || params.model;
      if (!model || !relayFastMatchesModel(model, runtimeConfig.modelPattern)) return params;
      const previous = openings.get(message);
      if (previous) {
        if (previous.model !== model || Date.now() - previous.at > 120000) return params;
        return relayFastApplyToTurnParams(params, previous.tier).params;
      }
      const draft = openingDraft(params);
      if (!draft) return params;
      if (submitted.get(draft.root) === draft) submitted.delete(draft.root);
      if (draft.native || [...nativeSpeedContainers.values()].includes(draft.root)) return params;
      if (drafts.get(draft.root) === draft.saved) drafts.delete(draft.root);
      const { tier } = draft;
      if (tier === "off" && relayFastNormalizeTier(runtimeConfig.defaultTier, "off") === "off") return params;
      // 只凭同一条消息的编号认领正式会话。建会话字段不能带进 Ultra 降档重发。
      const retry = tier === "ultrafast" ? {
        model, input: params.input, collaborationMode: params.collaborationMode,
        effort: params.effort, outputSchema: params.outputSchema, serviceTierForTurn: params.serviceTierForTurn,
      } : null;
      const cancel = ctx.setTimeout?.(() => openings.delete(message), 120000);
      openings.set(message, { tier, model, retry, cancel, at: Date.now() });
      if (openings.size > 32) {
        const oldest = openings.keys().next().value;
        openings.get(oldest).cancel?.();
        openings.delete(oldest);
      }
      return relayFastApplyToTurnParams(params, tier).params;
    }

    function bindOpening(id, message, turnId) {
      const opening = openings.get(message);
      if (!id || !opening) return;
      openings.delete(message);
      opening.cancel?.();
      if (Date.now() - opening.at > 120000) return;
      const { tier, model, retry } = opening;
      // 绑定前若用户已经在正式对话里改过档位，保留新选择，仍须记得撤回首轮注入。
      if (ctx.storage.get("tier:" + id, null) != null) {
        if (tier !== "off") ctx.storage.set("injected:" + id, true);
        return;
      }
      ctx.storage.set("tier:" + id, tier);
      rememberThreadModel(id, model);
      if (tier !== "off") {
        ctx.storage.set("injected:" + id, true);
        if (retry) trackUltra(id, retry, model, relayFastScopeKey(model, currentProviderName()), turnId);
        beginDelivery(id, model, tier === "fast" ? "priority" : "ultrafast", false, turnId, opening.at);
        if (deliveries.has(id)) return;
      }
      slotHandle.refresh();
    }

    // 部分宿主只在首条消息组件上提供 clientUserMessageId，不能用“当前会话”猜归属。
    let lastOpeningScan = 0;
    function matchOpenings() {
      if (!openings.size || Date.now() - lastOpeningScan < 100) return;
      lastOpeningScan = Date.now();
      for (const node of document.querySelectorAll("[data-local-conversation-user-anchor]")) {
        const key = Object.keys(node).find(k => k.startsWith("__reactFiber$"));
        let fiber = key && node[key];
        let top = fiber;
        for (let depth = 0; top?.return && depth < 250; depth++) top = top.return;
        if (top?.alternate && top.stateNode?.current === top.alternate && fiber.alternate) fiber = fiber.alternate;
        for (let i = 0; fiber && i < 80; i++, fiber = fiber.return) {
          const props = fiber.memoizedProps;
          const message = props?.clientUserMessageId || props?.mcpTurn?.params?.clientUserMessageId;
          if (message && props.conversationId) {
            bindOpening(bareSessionId(props.conversationId), message, props.mcpTurn?.id);
            if (!openings.size) return;
            break;
          }
        }
      }
    }

    // 旧版的全局手动选择没有会话归属，不再用作其他会话的默认值。
    function tierForThread(threadId) {
      const fallback = relayFastNormalizeTier(runtimeConfig.defaultTier, "off");
      return relayFastNormalizeTier(ctx.storage.get("tier:" + threadId, fallback), fallback);
    }

    function downgradesForThread(threadId) {
      const saved = ctx.storage.get("downgradedScopes:" + threadId, {});
      return saved && typeof saved === "object" && !Array.isArray(saved) ? saved : {};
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
      const composerRoot = Array.from(document.querySelectorAll?.("[data-codex-composer-root]") || [])
        .find(root => composerId(root) === threadId && (root.getBoundingClientRect?.().width ?? 1) > 0);
      const visibleModelBtn = composerRoot?.querySelector?.('[data-composer-navigation-target="reasoning"]');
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

    // 选择、请求和响应是三个不同状态。每个会话只保留最近一次，不把成功状态跨轮沿用。
    const deliveries = new Map();
    function forgetDelivery(id) {
      deliveries.get(id)?.cancel?.();
      deliveries.delete(id);
    }

    function rememberDelivery(id, item) {
      forgetDelivery(id);
      deliveries.set(id, item);
      if (deliveries.size > 64) forgetDelivery(deliveries.keys().next().value);
    }

    // 账号登录时，回执 default 不代表优先路由失败。只记录字段，不推断实际提速。
    async function checkDelivery(item, allowRetry = false) {
      if (ctx.disposed || deliveries.get(item.threadId) !== item) return;
      let served;
      try {
        served = await ctx.backend.call("tierReceipt", {
          threadId: item.threadId, model: item.model, tier: item.tier, since: item.since,
        });
      } catch {}
      if (ctx.disposed || deliveries.get(item.threadId) !== item) return;
      const known = ["default", "priority", "ultrafast"].includes(served);
      if (!known && allowRetry && ctx.setTimeout) {
        // 网关可能晚于 turn/complete 落盘，只补查一次。
        item.cancel = ctx.setTimeout(() => void checkDelivery(item), 1200);
        return;
      }
      item.delivery = known ? served : "unknown";
      slotHandle.refresh();
    }

    function beginDelivery(threadId, model, tier, historical = false, turnId = "", since = Date.now()) {
      if (currentProviderName().toLowerCase() !== "magpie") return forgetDelivery(threadId);
      const item = {
        threadId, model, tier, turnId, finished: historical, delivery: "pending",
        since: since - (historical ? 24 * 3600000 : 0),
      };
      rememberDelivery(threadId, item);
      if (historical) void checkDelivery(item);
      else slotHandle.refresh();
    }

    function finishDelivery(threadId, turnId) {
      const item = deliveries.get(bareSessionId(threadId));
      if (!item?.tier || item.finished || (turnId && item.turnId && turnId !== item.turnId)) return;
      item.finished = true;
      void checkDelivery(item, true);
    }

    function clearPendingProbe(threadId) {
      const id = bareSessionId(threadId);
      if (id) pendingProbes.delete(id);
    }

    /** 重发只能改档位，模型、推理强度、输出约束等原样带回。 */
    function relayFastRetryOptions(params) {
      const { threadId, conversationId, input, serviceTier, serviceTierForTurn, ...options } = params;
      if (serviceTierForTurn != null) options.serviceTierForTurn = "priority";
      return structuredClone(options);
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
        const root = container.closest?.("[data-codex-composer-root]");
        const threadId = composerId(root);
        const draft = draftKey(root);
        if (!threadId && !draft) return;
        if (hasNativeSpeedButton(row)) {
          nativeSpeedContainers.set(container, threadId || root);
          return () => nativeSpeedContainers.delete(container);
        }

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

        const uiModel = relayFastResolveUiModel({
          buttonText: lastObservedLabel,
          threadModel: threadModels.get(threadId) || "",
          catalog: catalogSnapshot,
        });

        // 只要当前模型不是 GPT 系列（如 Claude / DeepSeek / Gemini / Kimi），立刻隐藏闪电开关，但保留监听以便切回 GPT 时恢复。
        if (!uiModel || !relayFastMatchesModel(uiModel, runtimeConfig.modelPattern)) {
          return cleanupObserver;
        }

        const scopeKey = relayFastScopeKey(uiModel, currentProviderName());
        const { effectiveTier, downgraded } = relayFastResolveEffectiveTier({
          desiredTier: draft ? draftTier(root) : tierForThread(threadId),
          downgradedMap: draft ? {} : downgradesForThread(threadId),
          scopeKey,
          autoDowngrade: runtimeConfig.autoDowngradeToFast !== false,
        });

        const button = document.createElement("button");
        button.type = "button";
        button.className = "codex-plus-relay-fast-btn";
        button.setAttribute("data-codex-plus-ext", "relay-fast");
        button.dataset.tier = effectiveTier;
        if (downgraded) button.dataset.downgraded = "true";

        const requested = effectiveTier === "ultrafast" ? "ultrafast" : "priority";
        const wantLabel = effectiveTier === "ultrafast" ? "Ultra" : "Fast";
        const active = effectiveTier !== "off";
        const provider = currentProviderName().toLowerCase();
        if (threadId && active && provider === "magpie" && !deliveries.has(threadId)
            && ctx.storage.get("injected:" + threadId, false) === true && uiModel.includes("/")) {
          beginDelivery(threadId, uiModel, requested, true);
        }
        const item = deliveries.get(threadId);
        const matches = item?.model === uiModel && item?.tier === requested && provider === "magpie";
        const delivery = !active ? "off" : matches ? item.delivery : "selected";
        button.dataset.delivery = delivery;
        // 按钮始终表示用户选择，回执仅在说明中展示。
        const label = active ? wantLabel : "";
        const action = downgraded || effectiveTier === "ultrafast" ? "关闭" : active ? "切换为 Ultrafast" : "开启 Fast";
        const detail = !active ? "加速已关闭"
          : delivery === "default" ? "最近回执为 default，无法判断是否提速"
          : delivery === "priority" || delivery === "ultrafast" ? "最近回执为 " + delivery + "，实际速度取决于本次任务"
          : delivery === "pending" ? "正在查询回执或等待本轮结束"
          : delivery === "unknown" ? "暂无匹配的回执"
          : "下一轮申请优先处理";
        const title = (active ? "已选 " + wantLabel + "，" : "") + detail + "（" + uiModel + "，点击" + action + "）";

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
          if (container.isConnected === false || container.closest?.("[data-codex-composer-root]") !== root
              || composerId(root) !== threadId || draftKey(root) !== draft) {
            slotHandle.refresh();
            return;
          }
          const nextTier = downgraded ? "off" : relayFastNextTier(draft ? draftTier(root) : tierForThread(threadId));
          if (draft) {
            drafts.set(root, { key: draft, tier: nextTier });
            submitted.delete(root);
          } else {
            ctx.storage.set("tier:" + threadId, nextTier);
            // 手动改档后不再恢复上一轮的回执。
            rememberDelivery(threadId, { delivery: "selected" });
            clearPendingProbe(threadId);
            const scopes = downgradesForThread(threadId);
            if (nextTier === "ultrafast" && scopes[scopeKey]) {
              delete scopes[scopeKey];
              ctx.storage.set("downgradedScopes:" + threadId, scopes);
            }
          }
          slotHandle.refresh();
          const notice =
            nextTier === "fast"
              ? "已选 Fast，下一轮申请优先处理，不影响正在运行的任务"
              : nextTier === "ultrafast"
                ? "已选 Ultrafast，下一轮申请极速处理，不影响正在运行的任务"
                : "已关闭闪电加速，下一轮使用普通模式";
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
            ctx.setTimeout(() => slotHandle.refresh(), 0);
          }
        },
        true,
      );
    }

    ctx.onScan(() => {
      matchOpenings();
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

      // 无 ID 的首轮可能来自新标签，不能借用侧栏仍选中的会话。
      const threadId = bareSessionId(params.threadId || params.conversationId);
      if (!threadId) {
        const first = method === "turn/start" ? applyOpening(params) : params;
        return next(first === params ? value : { ...value, params: first });
      }
      if (method === "turn/start" && params.clientUserMessageId) bindOpening(threadId, params.clientUserMessageId, params.turnId);
      const model = modelFromTurnParams(params, threadId);
      if (model) rememberThreadModel(threadId, model);

      const isGpt = Boolean(model) && relayFastMatchesModel(model, runtimeConfig.modelPattern);
      // 上一轮注入的档位可被宿主保留到热重载之后。只撤回本拓展为该会话写过的档位。
      const injectedKey = "injected:" + threadId;
      const wasInjected = ctx.storage.get(injectedKey, false) === true;
      if ([...nativeSpeedContainers.values()].includes(threadId)) {
        forgetDelivery(threadId);
        clearPendingProbe(threadId);
        if (wasInjected) ctx.storage.remove(injectedKey);
        return next(value);
      }

      if (!isGpt) {
        forgetDelivery(threadId);
        clearPendingProbe(threadId);
        if (!wasInjected) return next(value);
        ctx.storage.remove(injectedKey);
        const cleared = relayFastApplyToTurnParams(params, "off", true, false);
        return cleared.params === params ? next(value) : next({ ...value, params: cleared.params });
      }

      const scopeKey = relayFastScopeKey(model, currentProviderName());
      const { effectiveTier } = relayFastResolveEffectiveTier({
        desiredTier: tierForThread(threadId),
        downgradedMap: downgradesForThread(threadId),
        scopeKey,
        autoDowngrade: runtimeConfig.autoDowngradeToFast !== false,
      });

      const applied = relayFastApplyToTurnParams(params, effectiveTier, wasInjected, true);

      if (applied.injected !== wasInjected) {
        if (applied.injected) ctx.storage.set(injectedKey, true);
        else ctx.storage.remove(injectedKey);
      }

      if (method === "turn/start") {
        clearPendingProbe(threadId);
        if (applied.injected) {
          try { beginDelivery(threadId, model, applied.params.serviceTier, false, params.turnId); } catch {}
        } else forgetDelivery(threadId);
      }
      if (method === "turn/start" && effectiveTier === "ultrafast" && Array.isArray(params.input) && params.input.length > 0) {
        trackUltra(threadId, params, model, scopeKey);
      }

      return applied.params === params ? next(value) : next({ ...value, params: applied.params });
    });

    function trackUltra(threadId, params, model, scopeKey, turnId = params.turnId) {
      const cleanInput = relayFastCleanInputForRetry(params.input);
      if (cleanInput.length > 0) {
        pendingProbes.set(threadId, {
          threadId,
          turnId: turnId || "",
          scopeKey,
          input: cleanInput,
          // 重发只降档，其余参数（含 outputSchema）原样带回。
          options: relayFastRetryOptions({ ...params, model }),
          sentAt: Date.now(),
        });
        if (pendingProbes.size > 64) {
          const oldest = pendingProbes.keys().next().value;
          if (oldest !== undefined) pendingProbes.delete(oldest);
        }
      }
    }

    function matchingProbe(threadId, turnId) {
      const id = bareSessionId(threadId);
      const probe = pendingProbes.get(id);
      if (!probe || (turnId && probe.turnId && turnId !== probe.turnId)) return null;
      if (Date.now() - probe.sentAt <= 120_000) return probe;
      pendingProbes.delete(id);
      return null;
    }

    function bindTurn(threadId, turnId) {
      if (!turnId) return;
      const item = deliveries.get(bareSessionId(threadId));
      if (item?.tier && !item.finished && !item.turnId) item.turnId = turnId;
      const probe = matchingProbe(threadId, turnId);
      if (probe && !probe.turnId) probe.turnId = turnId;
    }

    ctx.on("codex/turn/started", (params) => bindTurn(params?.threadId, params?.turn?.id));

    async function handlePotentialUltrafastRejection(errorText, threadId, turnId) {
      if (runtimeConfig.autoDowngradeToFast === false) return;
      const probe = matchingProbe(threadId, turnId);
      if (!probe || !relayFastIsUnsupportedError(errorText)) return;
      pendingProbes.delete(probe.threadId);
      const scopes = downgradesForThread(probe.threadId);
      scopes[probe.scopeKey] = Date.now();
      ctx.storage.set("downgradedScopes:" + probe.threadId, scopes);
      slotHandle.refresh();

      if (!probe.threadId || !ctx.sessions?.startTurn) {
        ctx.toast("当前套餐不支持 Ultrafast，已改为申请 Fast（请重发上一条消息）", { type: "warn" });
        return;
      }

      try {
        await ctx.sessions.startTurn(probe.threadId, probe.input, { serviceTier: "priority", ...probe.options });
        ctx.toast("当前套餐不支持 Ultrafast，已改为申请 Fast 并重发", { type: "info" });
      } catch (retryError) {
        ctx.toast(`自动以 Fast 模式重发失败：${String(retryError?.message || retryError)}`, { type: "warn" });
      }
    }

    const seenErrorItems = new Set();
    ctx.registerSlot({
      slot: "activity.after",
      render({ container, kind, itemIds, text }) {
        if (kind !== "error" || !text) return;
        const owner = container?.closest?.("[data-response-annotation-conversation]");
        const scroller = container?.closest?.(".thread-scroll-container");
        const candidates = Array.from(document.querySelectorAll?.("[data-codex-composer-root]") || [])
          .filter(root => (root.getBoundingClientRect?.().width ?? 1) > 0);
        const threadId = bareSessionId(owner?.getAttribute?.("data-response-annotation-conversation"))
          || composerId(scroller?.querySelector?.("[data-codex-composer-root]"))
          || (candidates.length <= 1 ? bareSessionId(ctx.currentSessionId()) : "");
        if (!threadId) return;
        const key = threadId + ":" + (Array.isArray(itemIds) && itemIds.length ? itemIds.join(",") : text);
        if (seenErrorItems.has(key)) return;
        seenErrorItems.add(key);
        while (seenErrorItems.size > 64) {
          const oldest = seenErrorItems.keys().next().value;
          if (oldest === undefined) break;
          seenErrorItems.delete(oldest);
        }
        void handlePotentialUltrafastRejection(text, threadId);
      },
    });

    ctx.on("codex/error", (params) => {
      const msg = params?.error?.message || params?.message || "";
      if (msg) void handlePotentialUltrafastRejection(msg, params?.threadId, params?.turnId);
    });

    ctx.on("codex/turn/completed", (params) => {
      finishDelivery(params?.threadId, params?.turn?.id);
      const probe = matchingProbe(params?.threadId, params?.turn?.id);
      if (!probe) return;
      if (params?.turn?.status === "failed") {
        void handlePotentialUltrafastRejection(params.turn.error?.message, probe.threadId, params.turn.id);
      }
      pendingProbes.delete(probe.threadId);
    });

    ctx.on("session/event", (event, meta) => {
      const id = bareSessionId(meta?.sessionId || event?.sessionId);
      if (!id) return;
      const turn = event?.data?.turn || event?.turnId || meta?.turnId;
      if (event?.type === "turn/start") {
        bindOpening(id, event.data?.clientUserMessageId, turn);
        return bindTurn(id, turn);
      }
      if (!["assistant/message", "turn/complete", "turn/aborted"].includes(event?.type)) return;
      if (event.type === "turn/complete") finishDelivery(id, turn);
      if (event.type === "turn/aborted") {
        const item = deliveries.get(id);
        if (item?.tier && !item.finished && (!turn || !item.turnId || turn === item.turnId)) {
          item.finished = true;
          item.delivery = "unknown";
          slotHandle.refresh();
        }
      }
      const probe = matchingProbe(id, turn);
      if (probe) pendingProbes.delete(probe.threadId);
    });

    ctx.onConfigUpdate((next) => {
      runtimeConfig = { ...(next || {}) };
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
