  // 宿主函数由拓展入口在装上时填入；模块顶层不调用。
  let backendCall;
  let codexHostServices;
  let codexServiceTierDispatcherFromModule;
  let confirmDelete;
  let findCodexQueryClient;
  let hideDeletedSessionRows;
  let installActionButtonEvents;
  let loadOptionalCodexAppModule;
  let locationThreadId;
  let normalizedCodexThreadUuid;
  let postJson;
  let refreshRecentConversationsForHost;
  let registerCodexPlusExtensionSelector;
  let runScanStep;
  let sessionDeleteSkipsConfirm;
  let showToast = () => {};
  let unhideDeletedSessionRows;

  // 只保存结构化缓存，不读取虚拟列表里的 DOM 文本。数据跨热重注入保留，DOM 每次现取。
  const sideChatSaveState = window.__codexPlusSideChatSaveState
    || (window.__codexPlusSideChatSaveState = { entries: new Map(), manager: null, resolving: null, scanning: false });
  sideChatSaveState.entries ||= new Map();
  sideChatSaveState.timers ||= new Map();
  sideChatSaveState.subscriptions ||= new Map();
  sideChatSaveState.tree ||= { loaded: false, loading: null, links: new Map(), folded: new Set(), removedBackup: new Map() };
  sideChatSaveState.desktop ||= null;

  const sideChatSaveSelector = '[data-codex-plus-ext="side-chat-save"]';
  const sideChatFoldSelector = '[data-codex-plus-ext="side-chat-fold"]';
  const sideChatPocketSelector = '[data-codex-plus-ext="side-chat-pocket"]';
  const sideChatTreeStyleId = "codex-plus-side-chat-tree-hidden-rows";
  const sideChatInertRows = new Set();
  let sideChatOpenSequence = 0;
  const sideChatNavigationWaits = new Set();

  function cancelSideChatNavigation() {
    sideChatOpenSequence++;
    for (const cancel of sideChatNavigationWaits) cancel();
  }

  // setupSideChatSaveRuntime 的 ctx.effect 在停用/卸载时同时结束计时器和等待中的 Promise。
  function navigationDeadline(ms) {
    let timer, cancel;
    const promise = new Promise(resolve => {
      cancel = () => {
        clearTimeout(timer);
        sideChatNavigationWaits.delete(cancel);
        resolve(false);
      };
      timer = setTimeout(cancel, ms);
      sideChatNavigationWaits.add(cancel);
    });
    return { promise, cancel };
  }

  const sideChatSaveCss = `[data-codex-plus-ext="side-chat-save"] > .codex-plus-side-chat-save-spinner {
display: inline-block;
width: 12px;
height: 12px;
box-sizing: border-box;
border: 1.5px solid currentColor;
border-right-color: transparent;
border-radius: 50%;
margin-inline-start: 4px;
vertical-align: -1px;
animation: codex-plus-side-chat-save-spin .8s linear infinite;
}
@keyframes codex-plus-side-chat-save-spin { to { transform: rotate(360deg); } }
/* 主标题沿用普通对话的起点。折叠按钮贴在左侧留白里，不挤动原生行。 */
[data-codex-side-chat-parent="true"] {
--side-chat-inset: var(--padding-row-cell-x, var(--padding-row-x, 8px));
--side-chat-leading: 0px;
position: relative !important;
}
/* 分组视图的标题前有一个图标位和间隙。树线跟随标题，只有空位才借给箭头。 */
[data-codex-side-chat-parent="true"]:has(.w-4 + [data-thread-title-trigger]) {
--side-chat-leading: calc(6 * var(--spacing, 4px));
}
[data-codex-side-chat-parent="true"]:has([data-app-action-sidebar-thread-id] .w-4 > div:only-child:empty) > .codex-side-chat-fold-btn {
inset-inline-start: calc(var(--side-chat-inset) - 2px);
width: 20px;
padding-inline-start: 0;
}
.codex-side-chat-fold-btn {
position: absolute;
inset-inline-start: calc(var(--side-chat-inset) - 16px);
top: calc((var(--height-token-row, 30px) - 20px) / 2);
z-index: 6;
width: 16px;
height: 20px;
box-sizing: border-box;
padding: 0;
/* 宿主会裁掉行外的内容，图标留在行内，点击范围向外延伸。 */
padding-inline-start: 8px;
border: 0;
border-radius: 6px;
background: transparent;
color: var(--codex-plus-text-tertiary);
display: inline-flex;
align-items: center;
justify-content: center;
cursor: pointer;
pointer-events: auto;
-webkit-app-region: no-drag;
}
.codex-side-chat-fold-btn:hover,
.codex-side-chat-fold-btn:focus-visible {
color: var(--codex-plus-text);
background: var(--codex-plus-bg-hover);
}
.codex-side-chat-fold-chev {
width: 10px;
height: 10px;
flex-shrink: 0;
}
.codex-side-chat-fold-btn[data-folded="true"] .codex-side-chat-fold-chev {
transform: rotate(-90deg);
}
@media (prefers-reduced-motion: no-preference) {
.codex-side-chat-fold-chev { transition: transform .14s ease; }
}
.codex-side-chat-pocket {
--side-chat-guide: color-mix(in srgb, var(--codex-plus-text-secondary) 28%, transparent);
display: flex;
flex-direction: column;
order: 1;
min-width: 0;
margin-inline-start: calc(var(--side-chat-inset) + var(--side-chat-leading) + 10px);
margin-block-end: 2px;
pointer-events: auto;
}
[data-codex-side-chat-parent="true"][data-codex-side-chat-folded="true"] > .codex-side-chat-pocket {
display: none !important;
}
.codex-side-chat-child-row {
position: relative;
display: flex;
align-items: center;
gap: 6px;
min-height: 28px;
padding: 3px 8px;
border-radius: 7px;
color: var(--codex-plus-text-secondary);
font: inherit;
font-size: 13px;
line-height: 18px;
cursor: pointer;
user-select: none;
box-sizing: border-box;
-webkit-app-region: no-drag;
}
/* 一条细线串起同级侧聊，最后一行在文字中线处收尾。 */
.codex-side-chat-child-row::before,
.codex-side-chat-child-row:not(:last-child)::after {
content: "";
position: absolute;
inset-inline-start: -10px;
border-inline-start: 1px solid var(--side-chat-guide);
pointer-events: none;
box-sizing: border-box;
}
.codex-side-chat-child-row::before {
top: 0;
height: 50%;
width: 10px;
border-bottom: 1px solid var(--side-chat-guide);
border-end-start-radius: 5px;
}
.codex-side-chat-child-row:not(:last-child)::after {
top: calc(50% - 5px);
bottom: 0;
}
.codex-side-chat-child-row:hover,
.codex-side-chat-child-row:focus-within {
background: var(--codex-plus-bg-hover);
color: var(--codex-plus-text);
}
.codex-side-chat-child-row[data-selected="true"] {
background: color-mix(in srgb, var(--codex-plus-text) 8%, transparent);
color: var(--codex-plus-text);
font-weight: 500;
}
.codex-side-chat-child-row:focus-visible,
.codex-side-chat-fold-btn:focus-visible {
outline: 1px solid var(--codex-plus-switch-on);
outline-offset: -1px;
}
.codex-side-chat-child-title {
flex: 1 1 auto;
min-width: 0;
overflow: hidden;
text-overflow: ellipsis;
white-space: nowrap;
text-align: left;
}
.codex-side-chat-child-meta {
flex: 0 0 auto;
font-size: 12px;
color: var(--codex-plus-text-tertiary);
font-variant-numeric: tabular-nums;
margin-inline-start: 4px;
white-space: nowrap;
}
.codex-side-chat-child-running {
display: inline-block;
width: 7px;
height: 7px;
border-radius: 50%;
background: var(--codex-plus-switch-on);
animation: codex-side-chat-pulse 1.2s ease-in-out infinite;
}
@keyframes codex-side-chat-pulse {
0%, 100% { opacity: .4; transform: scale(.88); }
50% { opacity: 1; transform: scale(1.06); }
}
.codex-side-chat-child-actions {
display: none;
align-items: center;
gap: 2px;
flex: 0 0 auto;
margin-inline-start: 4px;
}
.codex-side-chat-child-row:hover .codex-side-chat-child-meta,
.codex-side-chat-child-row:focus-within .codex-side-chat-child-meta {
display: none;
}
.codex-side-chat-child-row:hover .codex-side-chat-child-actions,
.codex-side-chat-child-row:focus-within .codex-side-chat-child-actions {
display: inline-flex;
}
.codex-side-chat-child-action {
width: 20px;
height: 20px;
padding: 0;
border: 0;
border-radius: 5px;
background: transparent;
color: var(--codex-plus-text-tertiary);
display: inline-flex;
align-items: center;
justify-content: center;
cursor: pointer;
transition: background-color .12s ease, color .12s ease;
}
.codex-side-chat-child-action:hover,
.codex-side-chat-child-action:focus-visible {
background: color-mix(in srgb, var(--codex-plus-text) 9%, transparent);
color: var(--codex-plus-text);
outline: none;
}
.codex-side-chat-child-action[data-action="delete"]:hover,
.codex-side-chat-child-action[data-action="delete"]:focus-visible {
color: var(--codex-plus-danger);
background: var(--codex-plus-danger-bg);
}
.codex-side-chat-child-action svg {
width: 13px;
height: 13px;
display: block;
}`;

  let sideChatSaveEnabledState = false;
  function sideChatSaveEnabled() {
    return sideChatSaveEnabledState === true;
  }

  function sideChatMountHostSelectors() {
    registerCodexPlusExtensionSelector(sideChatSaveSelector);
    registerCodexPlusExtensionSelector(sideChatFoldSelector);
    registerCodexPlusExtensionSelector(sideChatPocketSelector);
    registerCodexPlusExtensionSelector(`#${sideChatTreeStyleId}`);
    document.querySelectorAll?.(sideChatSaveSelector)?.forEach(button => button.remove());
  }

  function sideChatMountStyle() {
    if (!document?.head?.appendChild || typeof document.createElement !== "function") return null;
    document.querySelectorAll?.('style[data-codex-plus-ext="side-chat-save"]')?.forEach(node => node.remove?.());
    const style = document.createElement("style");
    style.setAttribute("data-codex-plus-ext", "side-chat-save");
    style.textContent = sideChatSaveCss;
    document.head.appendChild(style);
    return () => style.remove?.();
  }

  // 内置 codexPlusAlignWith 的等价实现，只用公开 ctx 接口。
  function codexPlusAlignWith(ctx, align, { settings = false, scan = null } = {}) {
    const run = () => runScanStep(align);
    if (scan) ctx.onScan(align, { phase: scan });
    if (settings) {
      ctx.on("settings/loaded", (load) => {
        if (settings === "heartbeat" || load?.reason !== "heartbeat") run();
      });
      ctx.on("settings/changed", run);
    }
    ctx.effect(() => {
      run();
      return run;
    });
  }

  function sideChatUuid(value) {
    if (typeof normalizedCodexThreadUuid === "function") return normalizedCodexThreadUuid(value);
    const id = String(value || "").trim().replace(/^local:/i, "");
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id.toLowerCase() : "";
  }

  function sideChatEscapeCss(value) {
    if (typeof CSS !== "undefined" && typeof CSS.escape === "function") return CSS.escape(value);
    return String(value || "").replace(/["\\]/g, "\\$&");
  }

  function sideChatDisposeResource(resource) {
    try { resource?.[Symbol.dispose]?.(); } catch {}
  }

  function sideChatClearAutoTimer(id) {
    const timer = sideChatSaveState.timers.get(id);
    if (timer != null) {
      clearTimeout(timer);
      sideChatSaveState.timers.delete(id);
    }
  }

  function sideChatUnsubscribe(id) {
    const dispose = sideChatSaveState.subscriptions.get(id);
    if (dispose) {
      sideChatSaveState.subscriptions.delete(id);
      try { dispose(); } catch {}
    }
  }

  async function sideChatSource(sourceId, boundary = {}) {
    const result = await backendCall("source", { host_id: "local", source_id: sourceId, ...boundary });
    if (result?.status !== "ok" || (!result.source_ref && typeof result.content !== "string")) {
      throw Error(result?.message || "无法读取主会话历史");
    }
    return result;
  }

  function applySideChatTreeSnapshot(data) {
    if (!data || typeof data !== "object") return;
    const tree = sideChatSaveState.tree;
    if (Array.isArray(data.nativeParents)) tree.nativeParents = new Set(data.nativeParents.map(sideChatUuid).filter(Boolean));
    if (data.links && typeof data.links === "object" && !Array.isArray(data.links)) {
      const nextLinks = new Map();
      for (const [childId, raw] of Object.entries(data.links)) {
        if (!raw || typeof raw !== "object" || !raw.parentId) continue;
        nextLinks.set(childId.toLowerCase(), {
          parentId: String(raw.parentId).toLowerCase(),
          sideId: String(raw.sideId || ""),
          title: String(raw.title || ""),
          createdAt: Number(raw.createdAt) || 0,
          updatedAt: Number(raw.updatedAt) || 0,
          detached: raw.detached === true,
          archived: raw.archived === true,
        });
      }
      tree.links = nextLinks;
    }
    if (Array.isArray(data.foldedParents)) {
      tree.folded = new Set(data.foldedParents.map(id => String(id).toLowerCase()).filter(Boolean));
    }
    tree.loaded = true;
  }

  async function postSideChatTree(payload) {
    const result = await backendCall("tree", payload);
    if (result?.status === "ok") {
      if (result.links || result.foldedParents) applySideChatTreeSnapshot(result);
      else sideChatSaveState.tree.loaded = true;
    }
    return result;
  }

  async function hydrateSideChatTree(force = false) {
    const tree = sideChatSaveState.tree;
    if (!force && (tree.loaded || Date.now() < (tree.retryAt || 0))) return tree;
    if (tree.loading) return tree.loading;
    tree.loading = postSideChatTree({ action: "get" })
      .then(result => {
        if (result?.status === "ok") {
          tree.loaded = true;
          tree.retryAt = 0;
        } else {
          tree.retryAt = Date.now() + 5000;
        }
      })
      .catch(() => { tree.retryAt = Date.now() + 5000; })
      .finally(() => { tree.loading = null; });
    await tree.loading;
    return tree;
  }

  function setupSideChatSaveRuntime() {
    globalThis.__codexPlusSideChatOnDeleted = handleSideChatExternalDelete;
    globalThis.__codexPlusSideChatOnUndone = handleSideChatExternalUndo;
    const onRowClick = event => {
      if (!sideChatSaveEnabled()) return;
      if (!event?.target?.closest?.("[data-app-action-sidebar-thread-id]")) return;
      cancelSideChatNavigation();
      const sequence = sideChatOpenSequence;
      void navigationDeadline(120).promise.then(() => {
        if (sequence === sideChatOpenSequence && sideChatSaveEnabled()) refreshSideChatTreeUi();
      });
    };
    document.addEventListener?.("click", onRowClick, true);
    if (sideChatSaveEnabled()) void hydrateSideChatTree().then(() => refreshSideChatTreeUi());
    return () => {
      document.removeEventListener?.("click", onRowClick, true);
      if (globalThis.__codexPlusSideChatOnDeleted === handleSideChatExternalDelete) {
        globalThis.__codexPlusSideChatOnDeleted = null;
      }
      if (globalThis.__codexPlusSideChatOnUndone === handleSideChatExternalUndo) {
        globalThis.__codexPlusSideChatOnUndone = null;
      }
      for (const id of [...(sideChatSaveState.timers?.keys?.() || [])]) sideChatClearAutoTimer(id);
      for (const id of [...(sideChatSaveState.subscriptions?.keys?.() || [])]) sideChatUnsubscribe(id);
      sideChatSaveState.desktop?.dispose?.();
      sideChatSaveState.desktop = null;
      teardownSideChatTreeUi();
      if (window.__codexPlusSideChatSaveState === sideChatSaveState) delete window.__codexPlusSideChatSaveState;
      if (window.__CODEX_PLUS_TEST_SIDE_CHAT__ === true) delete window.__codexPlusSideChatTest;
    };
  }

  function refreshSideChatAll() {
    refreshSideChatSaveButtons();
    refreshSideChatTreeUi();
  }

  function teardownSideChatTreeUi() {
    cancelSideChatNavigation();
    syncSideChatInertRows([], new Set());
    syncSideChatPrioritySections(false);
    document.getElementById?.(sideChatTreeStyleId)?.remove?.();
    document.querySelectorAll?.(sideChatFoldSelector)?.forEach(node => node.remove());
    document.querySelectorAll?.(sideChatPocketSelector)?.forEach(node => node.remove());
    document.querySelectorAll?.('[data-codex-side-chat-parent="true"]')?.forEach(host => {
      host.removeAttribute("data-codex-side-chat-parent");
      host.removeAttribute("data-codex-side-chat-folded");
      host.removeAttribute("data-codex-side-chat-active");
      delete host.dataset.codexSidePocketSig;
    });
  }

  function onSideChatTurnCompleted(params) {
    if (!sideChatSaveEnabled()) return;
    const threadId = String(params?.threadId || params?.conversationId || "").trim();
    if (!threadId) return;
    if (discoverNativeSideChats(sideChatQueries(), threadId)) return;
    const entry = sideChatSaveState.entries.get(threadId);
    const hasTab = sideChatTabs().some(tab => tab.getAttribute("data-tab-id") === `sidechat:${threadId}`);
    if (!entry?.isSideChat && !hasTab) return;
    scheduleAutoSaveSideChat(threadId, 450);
  }

  // client 只用到 hostId（中间件传的是 exchange 本身）。
  async function sendCodexSideChatNativeRequest(client, method, params, send) {
    if (client.hostId !== "local") return send();
    if (method === "thread/stop" || method === "thread/unsubscribe") {
      const result = await send();
      const id = params?.threadId;
      if (id) {
        sideChatClearAutoTimer(id);
        sideChatUnsubscribe(id);
        sideChatSaveState.entries.delete(id);
      }
      return result;
    }
    if (!sideChatSaveEnabled() || method !== "thread/fork") return send();
    if (params?.ephemeral !== true) {
      const result = await send();
      const thread = result?.thread;
      const id = sideChatUuid(thread?.id), parent = sideChatUuid(thread?.attachedToThreadId);
      if (params?.attachToSource === true && thread?.ephemeral === false && id && parent && id !== parent
        && parent === sideChatUuid(params.threadId) && sideChatSaveEnabled()) {
        nativeSideChatOwners.set(id, parent);
      }
      return result;
    }
    let source, error;
    try {
      source = await sideChatSource(params.threadId, {
        last_turn_id: params.lastTurnId, before_turn_id: params.beforeTurnId,
      });
    } catch (reason) {
      // 采集失败不阻止原生旁支创建；保存时明确报错，不用最新主历史冒充原副本。
      error = reason.message;
    }
    const result = await send();
    const id = result?.thread?.id;
    if (id) {
      sideChatSaveState.entries.set(id, { source, error, isSideChat: true, parentId: params.threadId });
      void watchSideChatTurnCompletion(id);
    }
    return result;
  }

  function sideChatNormalizeTurn(turn) {
    if (!turn || typeof turn !== "object") return null;
    const turnId = turn.turnId || turn.id;
    if (!turnId) return null;
    return {
      turnId,
      status: turn.status,
      error: turn.error,
      items: Array.isArray(turn.items) ? turn.items : [],
    };
  }

  function sideChatTurns(conversation) {
    const history = conversation.turnHistory;
    if (history?.kind === "canonical" && history.history.isComplete !== true) {
      throw Error("旁支历史尚未完整加载，暂不能保存");
    }
    if (conversation.turnsPagination?.hasLoadedOldest === false) {
      throw Error("旁支历史尚未完整加载，暂不能保存");
    }
    const canonical = history?.kind === "canonical" ? history.history : null;
    const cached = canonical
      ? canonical.islands.flatMap(island => island.entries.map(entry => canonical.entitiesByKey[entry.value]).filter(Boolean))
      : [];
    return [...new Map([...cached, ...(conversation.turns || [])]
      .map(sideChatNormalizeTurn)
      .filter(Boolean)
      .map(turn => [turn.turnId, turn])).values()];
  }

  function isLocalSideConversation(conversation) {
    if (conversation?.ephemeral !== true || conversation.hostId !== "local") return false;
    if (conversation.sideConversation === true || conversation.attachedToThreadId) return true;
    const entry = conversation.id ? sideChatSaveState.entries.get(conversation.id) : null;
    if (entry?.isSideChat) return true;
    return !!conversation.id && sideChatTabs().some(tab => tab.getAttribute("data-tab-id") === `sidechat:${conversation.id}`);
  }

  function sideChatSaveReady(conversation) {
    if (!isLocalSideConversation(conversation)) {
      throw Error("目前只支持保存本地临时旁支");
    }
    const turns = sideChatTurns(conversation);
    if (!turns.length) throw Error("旁支还没有可保存的对话");
    if (conversation.requests?.length || turns.some(turn => turn.status === "inProgress"
      || turn.items.some(item => item.status === "inProgress" || item.status === "in_progress"))) {
      throw Error("请等待旁支本轮回复和工具执行结束后再保存");
    }
    return turns.map(({ turnId, status, error, items }) => ({ turnId, status, error, items }));
  }

  function sideChatQueries() {
    if (typeof findCodexQueryClient !== "function") return [];
    try {
      return findCodexQueryClient()?.getQueryCache?.()?.getAll?.() || [];
    } catch {
      return [];
    }
  }

  function sideChatRecentMetaFromQueryCache(queries = sideChatQueries()) {
    const metaQuery = queries.find(query => query?.queryKey?.[0] === "recent-conversations-meta");
    return Array.isArray(metaQuery?.state?.data) ? metaQuery.state.data : [];
  }

  // 新版 Codex 自己保存附属会话。缓存只用来发现父会话，再从本机目录核对归属、状态和时间。
  // 原生子会话沿用自身 ID；旧版临时旁支的 sideId 与保存后的 ID 不同。
  const nativeSideChatSnapshots = new WeakMap();
  const nativeSideChatOwners = new Map();
  const nativeSideChatQueue = new Map();
  const nativeSideChatPending = new Set();

  function discoverNativeSideChats(queries, completedId = "") {
    if (!sideChatSaveEnabled() || !sideChatSaveState.tree.loaded) return false;
    const tree = sideChatSaveState.tree;
    let found = false;
    if (completedId) {
      const link = tree.links.get(completedId);
      const parent = link?.sideId === completedId ? link.parentId : nativeSideChatOwners.get(completedId);
      if (parent) {
        nativeSideChatQueue.set(parent, 0);
        found = true;
      }
    }
    for (const query of queries) {
      const key = query?.queryKey;
      if (key?.[0] !== "attached-side-chats" || key[1] !== "local") continue;
      const { data, dataUpdatedAt, status } = query.state || {};
      if (status !== "success" || data?.hostId !== "local" || !Array.isArray(data.children) || !data.children.length) continue;
      const parent = sideChatUuid(key[2]);
      if (!parent || parent !== sideChatUuid(data.parentId)) continue;
      if (completedId && !data.children.some(child => child?.id === completedId)) continue;
      const seen = nativeSideChatSnapshots.get(query);
      if (!completedId && seen?.data === data && seen.updated === dataUpdatedAt) continue;
      nativeSideChatSnapshots.set(query, { data, updated: dataUpdatedAt });
      tree.nativeParents?.delete(parent);
      nativeSideChatQueue.set(parent, 0);
      found = true;
    }
    for (const [parent, retryAt] of nativeSideChatQueue) {
      if (retryAt > Date.now() || nativeSideChatPending.has(parent)) continue;
      nativeSideChatQueue.delete(parent);
      nativeSideChatPending.add(parent);
      void reconcileNativeSideChats(parent).then(active => {
        if (active && !nativeSideChatQueue.has(parent)) nativeSideChatQueue.set(parent, Date.now() + 5000);
      }).catch(() => {
        if (!nativeSideChatQueue.has(parent)) nativeSideChatQueue.set(parent, Date.now() + 15000);
      }).finally(() => nativeSideChatPending.delete(parent));
    }
    return found;
  }

  async function reconcileNativeSideChats(parent) {
    const manager = await sideChatManager();
    const tree = sideChatSaveState.tree;
    const current = () => sideChatSaveEnabled() && window.__codexPlusSideChatSaveState === sideChatSaveState;
    let cursor, active = false, changed = false;
    const cursors = new Set();
    do {
      if (!current()) return false;
      const page = await manager.sendRequest("thread/list", {
        attachedToThreadId: parent, archived: false, useStateDbOnly: true, limit: 100,
        ...(cursor ? { cursor } : {}),
      });
      for (const thread of page?.data || []) {
        if (!current()) return false;
        const id = sideChatUuid(thread?.id);
        if (!id || id === parent || thread.ephemeral !== false || !thread.path
          || sideChatUuid(thread.attachedToThreadId) !== parent) continue;
        const link = tree.links.get(id);
        if (tree.removedBackup.has(id) || sideChatDeletedUuids().has(id)
          || (link && (link.parentId !== parent || link.sideId !== id || link.archived || link.detached))) continue;
        if (thread.status?.type === "active") { active = true; continue; }
        if (!thread.name && !thread.preview) continue;
        const title = Array.from(String(thread.name || link?.title || "侧边对话").trim().replace(/\s+/gu, " ")).slice(0, 160).join("");
        const updated = thread.updatedAt * 1000;
        nativeSideChatOwners.delete(id);
        if (link && link.title === title && link.updatedAt >= updated) continue;
        const result = await postSideChatTree({
          ...(link ? { action: "update_meta" } : { action: "link", parent_id: parent, side_id: id, created_at: thread.createdAt * 1000 }),
          child_id: id, title, updated_at: updated,
        });
        if (result?.status !== "ok") throw Error("登记原生侧边对话失败");
        changed = true;
      }
      cursor = page?.nextCursor;
      if (!cursor || cursors.has(cursor)) break;
      cursors.add(cursor);
    } while (cursor);
    if (changed && current()) refreshSideChatTreeUi();
    return active;
  }

  function createDesktopSideChatManager(services, operation, client) {
    return {
      __codexDesktopAdapter: true,
      requestClient: client,
      services,
      dispose() {
        sideChatDisposeResource(client);
        sideChatDisposeResource(operation);
      },
      getHostId: () => "local",
      async getConversation(id) {
        const state = await client.getConversation(id);
        if (!state) return null;
        if (state.turns?.length || state.turnHistory?.kind === "canonical") return state;
        try {
          const loaded = await client.getLoadedConversationHistory?.(id);
          if (Array.isArray(loaded?.turns) && loaded.turns.length) {
            return {
              ...state,
              turns: loaded.turns,
              turnsPagination: loaded.isComplete === false ? { hasLoadedOldest: false } : state.turnsPagination,
            };
          }
        } catch {}
        try {
          const read = await client.sendRequest("thread/read", { threadId: id, includeTurns: true });
          if (Array.isArray(read?.thread?.turns) && read.thread.turns.length) {
            return { ...state, turns: read.thread.turns };
          }
        } catch {}
        return state;
      },
      getRecentConversations() {
        return sideChatRecentMetaFromQueryCache().map(item => ({
          id: item.conversationId || item.id,
          title: item.title,
          forkedFromId: item.forkedFromId,
          updatedAt: item.updatedAt,
          createdAt: item.createdAt,
        })).filter(item => item.id);
      },
      async getThreadProjectAssignment(id) {
        const memberships = await services.threadProjectAssignments?.readMemberships?.();
        return memberships?.assignments?.[id] ?? null;
      },
      async saveThreadProjectAssignment(id, assignment) {
        if (!services.threadProjectAssignments) throw Error("当前 Codex 版本无法登记项目归属，原旁支已保留");
        await services.threadProjectAssignments.setProjectless?.({ threadId: id, projectless: false });
        await services.threadProjectAssignments.assignIfUnassigned?.([{
          threadId: id, hostId: "local", projectless: false, assignment,
        }]);
      },
      async setThreadTitle(id, title) {
        await client.sendRequest("thread/name/set", { threadId: id, name: title });
      },
      async sendRequest(method, params) {
        return await client.sendRequest(method, params);
      },
      async notifyThreadUpdated(id) {
        await services.localThreadCatalog?.notifyThread?.({ hostId: "local", threadId: id }, "update");
      },
      async subscribeTurnCompleted(threadId, listener) {
        if (typeof client.subscribe !== "function") return null;
        const pending = client.subscribe({
          type: "notification",
          key: { hostId: "local", threadId },
          methods: ["turn/completed"],
          listener(event) {
            if (event?.method === "turn/completed") listener(event.params || { threadId });
          },
        });
        try {
          const lease = await pending;
          return () => { sideChatDisposeResource(lease); sideChatDisposeResource(pending); };
        } catch {
          sideChatDisposeResource(pending);
          return null;
        }
      },
    };
  }

  async function sideChatManager() {
    const cached = sideChatSaveState.manager?.deref();
    if (cached && cached.requestClient?.disposed !== true) return cached;
    if (sideChatSaveState.desktop) return sideChatSaveState.desktop;
    if (sideChatSaveState.resolving) return sideChatSaveState.resolving;
    sideChatSaveState.resolving = (async () => {
      // 1. 优先尝试旧版 Vite app-shared-* 的同步管理器（兼容旧桌面与单测）。
      try {
        const module = await loadOptionalCodexAppModule("app-shared-");
        const registries = Object.values(module || {}).filter(value =>
          typeof value === "function" && typeof value.prototype?.getForHostId === "function");
        if (registries.length) {
          const stack = [window.__codexRoot?._internalRoot?.current], seen = new Set();
          while (stack.length && seen.size < 50000) {
            const fiber = stack.pop();
            if (!fiber || seen.has(fiber)) continue;
            seen.add(fiber);
            if (fiber.sibling) stack.push(fiber.sibling);
            if (fiber.tag === 22 && fiber.memoizedState !== null) continue;
            if (fiber.child) stack.push(fiber.child);
            for (let hook = fiber.memoizedState, count = 0; hook && count++ < 2000; hook = hook.next) {
              const scope = Array.isArray(hook.memoizedState) ? hook.memoizedState[0] : hook.memoizedState?.current;
              if (typeof scope?.get !== "function" || !scope.scope) continue;
              for (const Registry of registries) {
                try {
                  const manager = new Registry(scope).getForHostId("local");
                  if (typeof manager?.getConversation === "function" && manager.getHostId() === "local") {
                    sideChatSaveState.manager = new WeakRef(manager);
                    return manager;
                  }
                } catch {}
              }
            }
          }
        }
      } catch {}
      // 2. 新版 Rspack Codex 桌面：通过 codexHostServices().appServerManagers.open("local") 获取 RPC 管理器。
      if (typeof codexHostServices === "function") {
        let operation, client;
        try {
          const services = await codexHostServices();
          if (typeof services?.appServerManagers?.open === "function") {
            operation = services.appServerManagers.open("local");
            const connection = await operation;
            client = connection?.manager;
            if (connection?.status === "ready" && client && await client.getHostId() === "local" && sideChatSaveEnabled()) {
              const adapter = createDesktopSideChatManager(services, operation, client);
              sideChatSaveState.desktop = adapter;
              return adapter;
            }
          }
        } catch {}
        sideChatDisposeResource(client);
        sideChatDisposeResource(operation);
      }
      throw Error("当前 Codex 版本的旁支接口尚未就绪");
    })().finally(() => { sideChatSaveState.resolving = null; });
    return sideChatSaveState.resolving;
  }

  async function watchSideChatTurnCompletion(sideId) {
    if (!sideId || sideChatSaveState.subscriptions.has(sideId)) return;
    try {
      const manager = await sideChatManager();
      if (typeof manager?.subscribeTurnCompleted !== "function") return;
      const dispose = await manager.subscribeTurnCompleted(sideId, () => {
        if (sideChatSaveEnabled()) scheduleAutoSaveSideChat(sideId, 450);
      });
      if (typeof dispose !== "function") return;
      if (!sideChatSaveEnabled() || !sideChatSaveState.entries.has(sideId) || sideChatSaveState.subscriptions.has(sideId)) {
        dispose();
      } else {
        sideChatSaveState.subscriptions.set(sideId, dispose);
      }
    } catch {}
  }

  async function sideChatSavedSource(conversation, entry) {
    // 旧版大小限制导致的采集失败，可以按旧旁支的时间校验重新读取。
    if (/^(会话文件超过分享大小限制|主会话历史超过 16 MiB 上限)$/.test(entry.error || "")) delete entry.error;
    if (entry.error) throw Error(entry.error);
    if (entry.source) return entry.source;
    // 安装功能之前已存在的旁支，只在父历史没有后续变化时恢复。
    const parentId = conversation.forkedFromId || conversation.attachedToThreadId || entry.parentId;
    if (!parentId || !Number.isFinite(conversation.createdAt)) {
      throw Error("这条旁支没有创建时的主历史副本，请开启功能后新建旁支");
    }
    const source = await sideChatSource(parentId, { check_timestamps: true });
    const timestamps = source.timestamps || source.content?.trim().split("\n").map(line => JSON.parse(line).timestamp);
    const unchanged = timestamps?.every(timestamp => {
      const at = Date.parse(timestamp);
      return Number.isFinite(at) && at <= conversation.createdAt;
    });
    if (!unchanged) throw Error("这条旧旁支创建后主历史已有变化，无法准确恢复原分叉位置；原旁支未改动");
    entry.source = source;
    return source;
  }

  function verifySavedSideChat(thread, expectedId, turns) {
    if (thread?.id !== expectedId || thread.ephemeral !== false || !thread.path) {
      throw Error("新会话恢复校验失败，原旁支已保留");
    }
    for (const turn of turns) {
      const actual = thread.turns?.find(value => value.id === turn.turnId);
      if (!actual || actual.status !== turn.status
        || turn.items.some(item => !actual.items.some(value => value.id === item.id))) {
        throw Error("新会话历史不完整，原旁支已保留");
      }
    }
  }

  async function openSavedSideChat(id, valid = () => true) {
    cancelSideChatNavigation();
    const sequence = sideChatOpenSequence;
    const origin = sideChatCurrentThreadId();
    const isCurrent = () => {
      if (sequence !== sideChatOpenSequence || !sideChatSaveEnabled() || !valid()) return false;
      const current = sideChatCurrentThreadId();
      return current === origin || current === id;
    };
    if (!isCurrent()) return false;
    if (origin === id) return true;
    const message = { type: "navigate-to-route", path: `/local/${id}` };
    let allowPrimary = true, dispatchPending = false;
    const primary = (async () => {
      try {
        const module = await loadOptionalCodexAppModule("app-shared-");
        if (!allowPrimary || !isCurrent()) return false;
        const dispatcher = codexServiceTierDispatcherFromModule(module);
        if (typeof dispatcher?.dispatchHostMessage !== "function") return false;
        dispatchPending = true;
        await dispatcher.dispatchHostMessage(message);
        return true;
      } catch {
        return false;
      } finally {
        dispatchPending = false;
      }
    })();
    const deadline = navigationDeadline(320);
    const sent = await Promise.race([primary, deadline.promise]);
    allowPrimary = false;
    deadline.cancel();
    const confirm = async attempts => {
      for (let attempt = 0; isCurrent(); attempt++) {
        if (sideChatCurrentThreadId() === id) return true;
        if (attempt >= attempts) break;
        await navigationDeadline(40).promise;
      }
      return false;
    };
    // 已经发到宿主但仍在执行的请求不能再发第二次。只等实际路由，超时保留原标签。
    if (dispatchPending) return confirm(35);
    if (await confirm(sent ? 12 : 0)) return true;
    if (!isCurrent() || typeof window.postMessage !== "function") return false;
    try {
      window.postMessage(message, "/");
      return await confirm(35);
    } catch { return false; }
  }

  async function closeVerifiedSideChat(sideId, key, valid, owner = null) {
    const entry = sideChatSaveState.entries.get(sideId);
    const matches = () => valid() && entry && entry === sideChatSaveState.entries.get(sideId)
      && entry.savedSessionId === key && (!entry.busy || owner === entry) && entry.lastSavedFingerprint;
    if (!matches()) return false;
    try {
      const manager = await sideChatManager();
      const live = sideChatSaveReady(await manager.getConversation(sideId));
      if (matches() && JSON.stringify(live) === entry.lastSavedFingerprint) return closeSideChatTabById(sideId);
    } catch {}
    return false;
  }

  function releaseSideChatTarget(key) {
    for (const [id, entry] of sideChatSaveState.entries) {
      if (entry.savedSessionId !== key && entry.saveId !== key) continue;
      // 换掉绑定对象，旧异步调用不能把已独立、归档或删除的 ID 写回。
      sideChatSaveState.entries.set(id, {
        isSideChat: true, parentId: entry.parentId, source: entry.source, error: entry.error,
        retiredFingerprint: entry.lastSavedFingerprint,
      });
      sideChatClearAutoTimer(id);
    }
  }

  async function assignSavedSideChat(manager, id, assignment) {
    if (assignment == null) return;
    // 原生 fork 同时登记项目归属；cwd 和显示名称都不能替代项目 ID。
    if (typeof manager.saveThreadProjectAssignment === "function") {
      await manager.saveThreadProjectAssignment(id, assignment);
    } else if (typeof manager.runtimeSettings?.saveThreadProjectAssignment === "function") {
      await manager.runtimeSettings.saveThreadProjectAssignment({ threadId: id, assignment });
    } else if (typeof manager.threadWorkspaceStorage?.setProjectAssignment === "function") {
      await manager.threadWorkspaceStorage.setProjectAssignment(id, assignment);
    } else {
      throw Error("当前 Codex 版本无法登记项目归属，原旁支已保留");
    }
    const actual = await manager.getThreadProjectAssignment(id);
    if (actual?.projectKind !== assignment.projectKind || actual?.projectId !== assignment.projectId) {
      throw Error("新会话的项目归属校验失败，原旁支已保留");
    }
  }

  async function setSavedSideChatTitle(manager, id, title) {
    if (!title) return;
    if (typeof manager.setThreadTitle === "function") {
      await manager.setThreadTitle(id, title);
    } else if (typeof manager.sendRequest === "function") {
      await manager.sendRequest("thread/name/set", { threadId: id, name: title });
    }
  }

  async function refreshSavedSideChatSidebar(manager, threadId) {
    try { await manager?.notifyThreadUpdated?.(threadId); } catch {}
    try { await refreshRecentConversationsForHost(); } catch {}
    if (typeof findCodexQueryClient === "function") {
      try {
        const qc = findCodexQueryClient();
        for (const query of qc?.getQueryCache?.()?.getAll?.() || []) {
          if (Array.isArray(query?.queryKey) && query.queryKey[0] === "recent-conversations-meta") {
            void Promise.resolve(qc.invalidateQueries({ queryKey: query.queryKey, exact: true })).catch(() => {});
          }
        }
      } catch {}
    }
  }

  function sideChatTabs() {
    // 标签头、外层 controller 和内容区都可能有 data-tab-id，只认标签头直属的原生关闭按钮。
    return [...(document.querySelectorAll?.('[data-tab-id^="sidechat:"]') || [])]
      .filter(tab => tab.querySelector(':scope > [data-app-shell-tab-close-button]'));
  }

  function closeSideChatTabById(sideId) {
    if (!sideId) return false;
    const tab = sideChatTabs().find(candidate => candidate.getAttribute("data-tab-id") === `sidechat:${sideId}`);
    if (!tab) return false;
    const close = [...(tab.querySelectorAll?.('button[aria-label]') || [])]
      .find(button => /^(关闭|Close)/i.test(button.getAttribute("aria-label") || ""));
    if (!close) return false;
    close.click();
    return true;
  }

  function sideChatFirstUserPrompt(turns) {
    for (const turn of turns || []) {
      for (const item of turn?.items || []) {
        if (item?.type !== "userMessage" && item?.type !== "UserMessage") continue;
        const parts = Array.isArray(item.content) ? item.content : [];
        const text = parts
          .filter(part => part?.type === "text" && typeof part.text === "string")
          .map(part => part.text)
          .join(" ")
          .replace(/^\/btw\b\s*/i, "")
          .replace(/\s+/g, " ")
          .trim();
        if (!text) continue;
        return text.length > 56 ? `${text.slice(0, 55).trimEnd()}…` : text;
      }
    }
    return "";
  }

  function sideChatForkTitle(source, conversations) {
    const title = source?.title?.trim();
    if (!title) return null;
    // 与原生分叉一致：同一分叉链递增编号，标题连同后缀最多 60 字符。
    const threads = new Map([...conversations, source].map(thread => [thread.id, thread]));
    const parse = value => {
      const match = value?.trim().match(/^(.*) \((\d+)\)$/u);
      return match && Number(match[2]) >= 2 ? { base: match[1], number: Number(match[2]) } : null;
    };
    const numbered = (base, number) => {
      const suffix = ` (${number})`, limit = 60 - suffix.length;
      return `${base.length > limit ? `${base.slice(0, limit - 1).trimEnd()}…` : base}${suffix}`;
    };
    const ordinal = (value, base) => {
      const clean = value?.trim() || "", parsed = parse(clean);
      return clean === base ? 1 : parsed && numbered(base, parsed.number) === clean ? parsed.number : null;
    };
    const lineage = id => {
      const result = [], seen = new Set();
      for (let thread = threads.get(id); thread && !seen.has(thread.id); thread = threads.get(thread.forkedFromId)) {
        seen.add(thread.id); result.push(thread);
      }
      return result;
    };
    let base = title, root = source.id;
    const parsed = parse(title);
    if (parsed && source.forkedFromId) {
      const parents = lineage(source.forkedFromId);
      if (!parents.length) base = parsed.base;
      findRoot: for (const parent of parents) {
        for (const candidate of [parent.title?.trim() || "", parse(parent.title)?.base || ""]) {
          if (!candidate || numbered(candidate, parsed.number) !== title) continue;
          base = candidate; root = parent.id;
          for (const ancestor of lineage(parent.forkedFromId)) {
            if (ordinal(ancestor.title, base) == null) break;
            root = ancestor.id;
          }
          break findRoot;
        }
      }
    }
    let highest = 1;
    for (const thread of threads.values()) {
      if (lineage(thread.id).some(ancestor => ancestor.id === root)) {
        highest = Math.max(highest, ordinal(thread.title, base) || 0);
      }
    }
    return numbered(base, highest + 1);
  }

  function sideChatDerivedTitle(turns, source, conversations) {
    return sideChatFirstUserPrompt(turns) || sideChatForkTitle(source, conversations);
  }

  function scheduleAutoSaveSideChat(id, delayMs = 450) {
    if (!id || !sideChatSaveEnabled()) return;
    sideChatClearAutoTimer(id);
    const run = () => {
      sideChatSaveState.timers.delete(id);
      if (!sideChatSaveEnabled()) return;
      void saveSideChat(id, { mode: "auto" });
    };
    if (delayMs <= 0) {
      run();
      return;
    }
    if (typeof setTimeout !== "function") return;
    sideChatSaveState.timers.set(id, setTimeout(run, delayMs));
  }

  async function saveSideChat(id, options = {}) {
    const mode = options?.mode === "auto" ? "auto" : "manual";
    let entry = sideChatSaveState.entries.get(id);
    if (!entry) { entry = { isSideChat: true }; sideChatSaveState.entries.set(id, entry); }
    if (entry.busy) return false;
    entry.busy = true;
    const initialRoute = sideChatCurrentThreadId();
    const initialSequence = sideChatOpenSequence;
    const bound = () => sideChatSaveEnabled() && sideChatSaveState.entries.get(id) === entry;
    const canNavigate = () => bound() && sideChatOpenSequence === initialSequence && sideChatCurrentThreadId() === initialRoute;
    refreshSideChatSaveButtons();
    try {
      if (!sideChatSaveEnabled()) throw Error("旁支保存功能已关闭");
      const manager = await sideChatManager();
      const conversation = await manager.getConversation(id);
      const turns = JSON.parse(JSON.stringify(sideChatSaveReady(conversation)));
      const fingerprint = JSON.stringify(turns);
      entry.fingerprint = fingerprint;
      // 自动保存时若这批轮次已经落盘，直接跳过；手动点击且已保存最新内容时直接打开该子对话。
      if (mode === "auto" && entry.retiredFingerprint === fingerprint) return true;
      if (entry.lastSavedFingerprint === fingerprint && entry.savedSessionId) {
        if (mode === "auto") return true;
        const opened = canNavigate() && await openSideChatChild(entry.savedSessionId, entry);
        if (!opened) showToast("侧边对话已保存，未确认打开，已保留原标签");
        return opened;
      }
      const source = await sideChatSavedSource(conversation, entry);
      const assignment = await manager.getThreadProjectAssignment(source.source_id);
      if (!entry.savedName) {
        const parentConv = await manager.getConversation(source.source_id);
        const recent = manager.getRecentConversations?.() || [];
        entry.savedName = sideChatDerivedTitle(turns, parentConv, recent);
      }
      // 落盘和恢复校验是两个阶段。恢复失败也要记住已写入的摘要；相同内容只重试恢复。
      if (!entry.written || entry.writtenFingerprint !== fingerprint) {
        const write = async update => {
          if (!bound()) throw Error("侧边对话关联已改变，已保留原标签");
          if (!entry.saveId) {
            entry.saveId = crypto.randomUUID();
            entry.savedAt = new Date().toISOString();
          }
          return backendCall("save", {
            host_id: "local", side_id: id, source_id: source.source_id,
            ...(source.source_ref ? { source_ref: source.source_ref } : { source_content: source.content }),
            save_id: entry.saveId, saved_at: entry.savedAt, turns,
            ...(update ? { allow_update: true, expected_sha256: entry.written.sha256, require_link: !!entry.savedSessionId } : {}),
          });
        };
        let update = !!entry.written;
        let result = await write(update);
        if (update && result?.status === "conflict") {
          // 已保存版本被独立续写，不碰旧文件。新副本重新登记项目和标题。
          entry.saveId = entry.savedSessionId = entry.written = entry.lastSavedFingerprint = null;
          entry.assigned = entry.named = false;
          update = false;
          result = await write(false);
        }
        if (result?.status !== "ok") throw Error(result?.message || "保存失败，原旁支已保留");
        entry.written = result;
        entry.writtenFingerprint = fingerprint;
        entry.needsReload = update;
      }
      const target = entry.written;
      if (!bound()) return false;
      if (entry.needsReload) {
        // 先解除旧缓存订阅，确保 thread/resume 重新从磁盘加载追加后的新轮次。
        await manager.sendRequest("thread/unsubscribe", { threadId: target.session_id }).catch(() => {});
      }
      await manager.sendRequest("thread/resume", {
        threadId: target.session_id, path: target.path, excludeTurns: true,
        ...(conversation.latestModel ? { model: conversation.latestModel } : {}),
      });
      const read = await manager.sendRequest("thread/read", { threadId: target.session_id, includeTurns: true });
      verifySavedSideChat(read.thread, target.session_id, turns);
      if (!entry.assigned) {
        await assignSavedSideChat(manager, target.session_id, assignment);
        entry.assigned = true;
      }
      const savedName = entry.savedName;
      if (savedName && !entry.named) {
        await setSavedSideChatTitle(manager, target.session_id, savedName);
        entry.named = true;
      }
      const nowMs = Date.now();
      const createdMs = Date.parse(entry.savedAt) || nowMs;
      if (!bound()) return false;
      const treePayload = entry.savedSessionId === target.session_id
        ? { action: "update_meta", child_id: target.session_id, title: savedName || "", updated_at: nowMs }
        : { action: "link", child_id: target.session_id, parent_id: source.source_id, side_id: id, title: savedName || "", created_at: createdMs, updated_at: nowMs };
      const linked = await postSideChatTree(treePayload);
      if (linked?.status !== "ok") throw Error(linked?.message || "登记侧边对话失败，原标签已保留");
      if (!bound()) return false;
      entry.needsReload = false;
      // 本地立即生效，哪怕桥接在测试桩中未返回 links。
      const childKey = String(target.session_id).toLowerCase();
      const parentKey = String(source.source_id).toLowerCase();
      if (!sideChatSaveState.tree.links.has(childKey)) {
        sideChatSaveState.tree.links.set(childKey, {
          parentId: parentKey, sideId: id, title: savedName || "",
          createdAt: createdMs, updatedAt: nowMs, detached: false, archived: false,
        });
      } else {
        const currentLink = sideChatSaveState.tree.links.get(childKey);
        currentLink.updatedAt = nowMs;
        if (savedName && !currentLink.title) currentLink.title = savedName;
      }
      entry.lastSavedFingerprint = fingerprint;
      entry.savedSessionId = target.session_id;
      entry.autoSaveFailedFingerprint = null;
      entry.lastError = null;
      await refreshSavedSideChatSidebar(manager, target.session_id);
      try { refreshSideChatTreeUi(); } catch {}
      if (mode === "manual") {
        const opened = canNavigate() && await openSideChatChild(target.session_id, entry);
        showToast(`已保存侧边对话${savedName ? `「${savedName}」` : ""}${opened ? "" : "，可在主对话下方查看"}`);
      }
      return true;
    } catch (error) {
      entry.lastError = error?.message || "保存失败，原旁支已保留";
      if (mode === "auto") {
        // 避免不可恢复的错误（如图片附件、父历史变化）在同一轮上反复重试刷屏。
        if (entry.fingerprint) entry.autoSaveFailedFingerprint = entry.fingerprint;
      } else {
        showToast(entry.lastError);
      }
      return false;
    } finally {
      entry.busy = false;
      refreshSideChatSaveButtons();
    }
  }

  function refreshSideChatSaveButtons() {
    const tabs = sideChatTabs();
    if (!sideChatSaveEnabled()) {
      document.querySelectorAll?.(sideChatSaveSelector)?.forEach(button => button.remove());
      return;
    }
    if (!tabs.length || sideChatSaveState.scanning) return;
    sideChatSaveState.scanning = true;
    void sideChatManager().then(async manager => {
      if (!sideChatSaveEnabled()) return;
      for (const tab of sideChatTabs()) {
        const id = tab.getAttribute("data-tab-id").slice(9);
        const conversation = await manager.getConversation(id);
        if (!isLocalSideConversation(conversation)) continue;
        let entry = sideChatSaveState.entries.get(id);
        if (!entry) {
          entry = { isSideChat: true, parentId: conversation.forkedFromId || conversation.attachedToThreadId || "" };
          sideChatSaveState.entries.set(id, entry);
          void watchSideChatTurnCompletion(id);
        }
        let button = tab.querySelector(sideChatSaveSelector);
        if (!button) {
          button = document.createElement("button");
          button.type = "button";
          button.className = "shrink-0 rounded px-1.5 text-xs text-token-text-secondary hover:text-token-text-primary";
          button.setAttribute("data-codex-plus-ext", "side-chat-save");
          button.setAttribute("aria-label", "保存侧边对话");
          // 原生关闭按钮绝对定位在右侧并使用 z-30，必须留出它的点击区域。
          button.style.cssText = "-webkit-app-region:no-drag;cursor:pointer;min-width:32px;position:relative;z-index:40;margin-inline-end:28px";
          const activate = event => {
            event.preventDefault(); event.stopPropagation(); void saveSideChat(id, { mode: "manual" });
          };
          if (typeof installActionButtonEvents === "function") installActionButtonEvents(tab, button, activate);
          else button.addEventListener?.("click", activate);
          tab.insertBefore(button, tab.lastElementChild);
        }
        const busy = entry.busy === true;
        let ready = false;
        let fingerprint = "";
        let reason = busy ? "正在保存…" : "点击保存并在主视图打开";
        try {
          const turns = sideChatSaveReady(conversation);
          ready = true;
          fingerprint = JSON.stringify(turns);
        } catch (error) {
          reason = error.message;
        }
        const upToDate = ready && entry.lastSavedFingerprint === fingerprint && !!entry.savedSessionId;
        const failedForCurrent = ready && entry.autoSaveFailedFingerprint === fingerprint && !!entry.lastError;
        if (ready && !busy && !upToDate && entry.retiredFingerprint !== fingerprint && !failedForCurrent && !sideChatSaveState.timers.has(id)) {
          scheduleAutoSaveSideChat(id, 450);
        }
        button.disabled = busy || (!ready && !upToDate);
        const label = busy ? "保存中" : upToDate ? "已保存" : failedForCurrent ? "重试保存" : "保存";
        if (upToDate) reason = "已自动保存到主对话下方，点击在主视图打开";
        else if (failedForCurrent) reason = `${entry.lastError}（点击重试）`;
        if (button.textContent !== label) {
          button.textContent = label;
          if (busy) {
            const spinner = document.createElement("span");
            spinner.className = "codex-plus-side-chat-save-spinner";
            spinner.setAttribute("aria-hidden", "true");
            button.appendChild(spinner);
          }
        }
        if (button.getAttribute("aria-busy") !== String(busy)) button.setAttribute("aria-busy", String(busy));
        if (button.getAttribute("aria-label") !== reason) button.setAttribute("aria-label", reason);
        button.removeAttribute("title");
        if (button.dataset.codexActionLabel !== reason) button.dataset.codexActionLabel = reason;
      }
    }).catch(() => {}).finally(() => { sideChatSaveState.scanning = false; });
  }

  // ── 侧边栏父子口袋卡片 UI ─────────────────────────────────────────────

  function sideChatRelativeTime(timestampMs, nowMs = Date.now()) {
    const ts = Number(timestampMs);
    if (!Number.isFinite(ts) || ts <= 0) return "";
    const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
    if (diffSec < 60) return "now";
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `${diffMin}m`;
    const diffHour = Math.floor(diffMin / 60);
    if (diffHour < 24) return `${diffHour}h`;
    const diffDay = Math.floor(diffHour / 24);
    if (diffDay < 7) return `${diffDay}d`;
    const diffWeek = Math.floor(diffDay / 7);
    if (diffWeek < 52) return `${diffWeek}w`;
    return `${Math.floor(diffDay / 365)}y`;
  }

  function sideChatCurrentThreadId() {
    if (typeof locationThreadId === "function") {
      const id = sideChatUuid(locationThreadId());
      if (id) return id;
    }
    const selected = document.querySelector?.('[data-app-action-sidebar-thread-selected="true"][data-app-action-sidebar-thread-id]');
    if (selected) return sideChatUuid(selected.getAttribute("data-app-action-sidebar-thread-id"));
    return "";
  }

  function sideChatDeletedUuids() {
    const set = new Set();
    const raw = window.__codexPlusDeletedSessionRowIds;
    if (raw instanceof Set) {
      for (const id of raw) {
        const uuid = sideChatUuid(id);
        if (uuid) set.add(uuid);
      }
    }
    return set;
  }

  function sideChatIconSvg(paths, size = 13) {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths.map(d => `<path d="${d}"/>`).join("")}</svg>`;
  }

  const sideChatFoldChevronSvg = '<svg class="codex-side-chat-fold-chev" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const sideChatDetachIconSvg = sideChatIconSvg(["M6 3v12", "M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z", "M18 9a9 9 0 0 1-9 9"]);
  const sideChatArchiveIconSvg = sideChatIconSvg(["M21 8v13H3V8", "M1 3h22v5H1z", "M10 12h4"]);
  const sideChatDeleteIconSvg = sideChatIconSvg(["M3 6h18", "M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2", "M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"]);

  // 「优先事项」区块里的行需要即时关注（运行中/待输入/未读），与置顶行一样保留显示且不设 inert。
  const sideChatPrioritySectionSelector = '[role="list"][class*="priority-list"] > :has(> [data-sidebar-sticky-heading="true"] button[aria-haspopup="menu"])';
  // 隐藏规则只认区块上的这个标记。把上面带 :has() 的选择器写进规则的 :not(... *) 里，
  // 浏览器会把 html 起的每一层祖先都记成「整棵子树可能失效」，页面任何一处变动都整页重算样式（实测主线程占用 85% → 25%）。
  const sideChatPrioritySectionAttr = "data-codex-side-chat-priority-section";

  function sideChatIsPrioritySection(section) {
    const heading = section.querySelector?.(':scope > [data-sidebar-sticky-heading="true"]') || section.firstElementChild || section.children?.[0];
    return heading?.getAttribute?.("data-sidebar-sticky-heading") === "true"
      && Boolean(heading.querySelector?.('button[aria-haspopup="menu"]'));
  }

  function sideChatIsPriorityRow(row) {
    if (!row) return false;
    try {
      if (row.closest?.(sideChatPrioritySectionSelector)) return true;
    } catch {}
    for (let cur = row.parentElement; cur; cur = cur.parentElement) {
      const list = cur.parentElement;
      if (list?.getAttribute?.("role") === "list" && String(list.className || "").includes("priority-list")) {
        return sideChatIsPrioritySection(cur);
      }
    }
    return false;
  }

  /** 有要隐藏的行时给「优先事项」区块打标记，没有时摘掉；只在变化时写 DOM。 */
  // shortcut: 新建的「优先事项」区块要等下一次扫描（约 200ms）才有标记，期间里面的子侧聊行会短暂隐藏；介意这一下时改为在宿主的页面变更监听里同步打标。
  function syncSideChatPrioritySections(active) {
    const wanted = new Set(active
      ? [...(document.querySelectorAll?.('[role="list"][class*="priority-list"] > *') || [])].filter(sideChatIsPrioritySection)
      : []);
    for (const section of document.querySelectorAll?.(`[${sideChatPrioritySectionAttr}]`) || []) {
      if (!wanted.has(section)) section.removeAttribute?.(sideChatPrioritySectionAttr);
    }
    for (const section of wanted) {
      if (section.getAttribute(sideChatPrioritySectionAttr) === null) section.setAttribute(sideChatPrioritySectionAttr, "");
    }
  }

  function updateSideChatHiddenRowsStyle(hiddenChildIds) {
    syncSideChatPrioritySections(hiddenChildIds.size > 0);
    let style = document.getElementById?.(sideChatTreeStyleId);
    if (!hiddenChildIds.size) {
      style?.remove?.();
      return;
    }
    if (!style) {
      if (!document.head?.appendChild || typeof document.createElement !== "function") return;
      style = document.createElement("style");
      style.id = sideChatTreeStyleId;
      style.setAttribute("data-codex-plus-ext", "side-chat-tree-style");
      document.head.appendChild(style);
    }
    const rules = [];
    for (const id of [...hiddenChildIds].sort()) {
      const escaped = sideChatEscapeCss(id);
      const sel = `[data-app-action-sidebar-thread-id$="${escaped}" i]:not([data-app-action-sidebar-thread-pinned="true"])`;
      rules.push(`${sel}:not([${sideChatPrioritySectionAttr}] *){display:none !important}`);
      rules.push(`div.pb-px:not([${sideChatPrioritySectionAttr}] *):has(> .contents > [data-codex-tab-conversation-drop-target] > ${sel}){display:none !important}`);
    }
    const css = rules.join("\n");
    if (style.textContent !== css) style.textContent = css;
  }

  function syncSideChatInertRows(rows, hiddenChildIds) {
    const hiddenRows = new Set(rows.filter(row =>
      hiddenChildIds.has(sideChatUuid(row.getAttribute("data-app-action-sidebar-thread-id")))
      && row.getAttribute("data-app-action-sidebar-thread-pinned") !== "true"
      && !sideChatIsPriorityRow(row),
    ));
    for (const row of sideChatInertRows) {
      if (hiddenRows.has(row)) continue;
      row.removeAttribute("inert");
      sideChatInertRows.delete(row);
    }
    for (const row of hiddenRows) {
      if (row.getAttribute("inert") !== null) continue;
      row.setAttribute("inert", "");
      sideChatInertRows.add(row);
    }
  }

  async function toggleSideChatParentFolded(parentId, explicitFolded) {
    const key = sideChatUuid(parentId);
    if (!key) return false;
    const tree = sideChatSaveState.tree;
    const nextFolded = typeof explicitFolded === "boolean" ? explicitFolded : !tree.folded.has(key);
    if (nextFolded) tree.folded.add(key);
    else tree.folded.delete(key);
    refreshSideChatTreeUi();
    try {
      await postSideChatTree({ action: "set_folded", parent_id: key, folded: nextFolded });
    } catch {}
    refreshSideChatTreeUi();
    return nextFolded;
  }

  async function openSideChatChild(childId, owner = null) {
    const key = sideChatUuid(childId);
    if (!key) return false;
    const tree = sideChatSaveState.tree;
    const link = tree.links.get(key);
    const parentId = link?.parentId, sideId = link?.sideId;
    const valid = () => {
      const current = tree.links.get(key);
      return !current?.archived && !current?.detached && !tree.removedBackup.has(key)
        && !sideChatDeletedUuids().has(key) && (!link || (current?.parentId === parentId && current?.sideId === sideId));
    };
    if (!valid()) {
      showToast("侧边对话已归档或删除，无法打开");
      return false;
    }
    const navigation = openSavedSideChat(key, valid);
    const sequence = sideChatOpenSequence;
    const active = () => sequence === sideChatOpenSequence && sideChatSaveEnabled() && valid();
    const opened = await navigation;
    if (!active()) return false;
    if (!opened) {
      if (!owner) showToast("未能打开侧边对话，请重试");
      return false;
    }
    const atTarget = () => active() && sideChatCurrentThreadId() === key;
    const tabs = new Set(sideId && sideId !== key ? [sideId] : []);
    for (const [id, entry] of sideChatSaveState.entries) {
      if (entry.savedSessionId === key) tabs.add(id);
    }
    for (const id of tabs) {
      if (!atTarget()) return false;
      if (!sideChatTabs().some(tab => tab.getAttribute("data-tab-id") === `sidechat:${id}`)) continue;
      if (!await closeVerifiedSideChat(id, key, atTarget, owner) && atTarget()) {
        showToast("无法确认临时侧聊已完整保存，已保留原标签");
      }
    }
    if (!atTarget()) return false;
    refreshSideChatTreeUi();
    return true;
  }

  async function detachSideChat(childId) {
    const key = sideChatUuid(childId);
    if (!key) return false;
    const link = sideChatSaveState.tree.links.get(key);
    if (!link) return false;
    link.detached = true;
    refreshSideChatTreeUi();
    try {
      const result = await postSideChatTree({ action: "detach", child_id: key });
      if (result?.status !== "ok") throw Error(result?.message || "独立为主对话失败");
      releaseSideChatTarget(key);
      showToast("已独立为主对话");
      refreshSideChatTreeUi();
      return true;
    } catch (error) {
      link.detached = false;
      refreshSideChatTreeUi();
      showToast(error?.message || "独立为主对话失败");
      return false;
    }
  }

  async function archiveSideChat(childId) {
    const key = sideChatUuid(childId);
    if (!key) return false;
    const link = sideChatSaveState.tree.links.get(key);
    if (!link) return false;
    const parentId = link.parentId;
    try {
      const manager = await sideChatManager();
      await manager.sendRequest("thread/archive", { threadId: key });
      link.archived = true;
      link.archivedPendingRemoval = true;
      if (link.sideId && link.sideId !== key) await closeVerifiedSideChat(link.sideId, key, sideChatSaveEnabled);
      releaseSideChatTarget(key);
      await postSideChatTree({ action: "set_archived", child_id: key, archived: true }).catch(() => {});
      await refreshSavedSideChatSidebar(manager, key);
      if (sideChatCurrentThreadId() === key && parentId) {
        await openSavedSideChat(parentId);
      }
      refreshSideChatTreeUi();
      showToast("已归档侧边对话");
      return true;
    } catch (error) {
      showToast(error?.message || "归档侧边对话失败");
      return false;
    }
  }

  async function deleteSideChat(childId, displayTitle = "") {
    const key = sideChatUuid(childId);
    if (!key) return false;
    const link = sideChatSaveState.tree.links.get(key);
    const title = displayTitle || link?.title || "侧边对话";
    const skipConfirm = typeof sessionDeleteSkipsConfirm === "function" && sessionDeleteSkipsConfirm("local");
    if (!skipConfirm && typeof confirmDelete === "function") {
      const confirmed = await confirmDelete(title, "local");
      if (!confirmed) return false;
    }
    const previousLink = link ? { ...link } : null;
    const wasCurrent = sideChatCurrentThreadId() === key;
    const result = await postJson("/delete", { session_id: key, title, host_id: "local" });
    if (result?.status !== "local_deleted" && result?.status !== "server_deleted") {
      showToast(result?.message || "删除侧边对话失败");
      return false;
    }
    releaseSideChatTarget(key);
    sideChatSaveState.tree.links.delete(key);
    if (previousLink) sideChatSaveState.tree.removedBackup.set(key, previousLink);
    const removing = postSideChatTree({ action: "remove", child_id: key }).catch(() => {});
    const hiddenRowIds = typeof hideDeletedSessionRows === "function" ? hideDeletedSessionRows("", key) : [];
    showToast(result.message || "删除成功", {
      undoToken: result.undo_token,
      onUndone: () => {
        if (typeof unhideDeletedSessionRows === "function") unhideDeletedSessionRows(hiddenRowIds);
        void removing.then(() => handleSideChatExternalUndo(key));
      },
    });
    refreshSideChatTreeUi();
    if (wasCurrent && previousLink?.parentId && sideChatCurrentThreadId() === key) {
      await openSavedSideChat(previousLink.parentId);
    }
    return true;
  }

  function handleSideChatExternalDelete(sessionId) {
    const key = sideChatUuid(sessionId);
    if (!key) return;
    releaseSideChatTarget(key);
    const link = sideChatSaveState.tree.links.get(key);
    if (link) {
      sideChatSaveState.tree.removedBackup.set(key, { ...link });
      sideChatSaveState.tree.links.delete(key);
      void postSideChatTree({ action: "remove", child_id: key }).catch(() => {});
    }
    refreshSideChatTreeUi();
  }

  async function handleSideChatExternalUndo(sessionId) {
    const key = sideChatUuid(sessionId);
    if (!key) return;
    const backup = sideChatSaveState.tree.removedBackup.get(key);
    if (backup) {
      sideChatSaveState.tree.removedBackup.delete(key);
      sideChatSaveState.tree.links.set(key, { ...backup });
      await postSideChatTree({
        action: "restore",
        child_id: key,
        parent_id: backup.parentId,
        side_id: backup.sideId,
        title: backup.title,
        created_at: backup.createdAt,
        updated_at: backup.updatedAt,
        detached: backup.detached,
        archived: backup.archived,
      }).catch(() => {});
    }
    refreshSideChatTreeUi();
  }

  function sideChatRowHost(row) {
    return row?.closest?.("[data-codex-tab-conversation-drop-target]") || row?.parentElement || null;
  }

  function createSideChatChildRowElement(child, isSelected) {
    const row = document.createElement("div");
    row.className = "codex-side-chat-child-row";
    row.setAttribute("role", "button");
    row.setAttribute("tabindex", "0");
    row.setAttribute("data-side-chat-child-id", child.id);
    row.setAttribute("data-selected", isSelected ? "true" : "false");
    row.setAttribute("aria-current", isSelected ? "page" : "false");

    const title = document.createElement("span");
    title.className = "codex-side-chat-child-title";
    title.textContent = child.title || "侧边对话";
    title.setAttribute("title", child.title || "侧边对话");

    const meta = document.createElement("span");
    meta.className = "codex-side-chat-child-meta";
    if (child.running) {
      const dot = document.createElement("span");
      dot.className = "codex-side-chat-child-running";
      dot.setAttribute("aria-label", "运行中");
      meta.appendChild(dot);
    } else {
      meta.textContent = child.timeText || "";
    }

    const actions = document.createElement("span");
    actions.className = "codex-side-chat-child-actions";

    const addAction = (actionName, label, svg, handler) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "codex-side-chat-child-action";
      btn.setAttribute("data-action", actionName);
      btn.setAttribute("aria-label", label);
      btn.setAttribute("title", label);
      btn.innerHTML = svg;
      btn.addEventListener("pointerdown", event => { event.stopPropagation(); });
      btn.addEventListener("click", event => {
        event.preventDefault();
        event.stopPropagation();
        void handler();
      });
      actions.appendChild(btn);
    };

    // 原生附属会话不会出现在普通会话列表。只解除拓展里的关联会让用户找不到它。
    if (!child.native) addAction("detach", "独立为主对话", sideChatDetachIconSvg, () => detachSideChat(child.id));
    addAction("archive", "归档侧边对话", sideChatArchiveIconSvg, () => archiveSideChat(child.id));
    addAction("delete", "删除侧边对话", sideChatDeleteIconSvg, () => deleteSideChat(child.id, child.title));

    row.append(title, meta, actions);
    row.addEventListener("pointerdown", event => { event.stopPropagation(); });
    row.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      void openSideChatChild(child.id);
    });
    row.addEventListener("keydown", event => {
      if (event.target !== row) return;
      if (event.key !== "Enter" && event.key !== " ") return;
      event.preventDefault();
      event.stopPropagation();
      void openSideChatChild(child.id);
    });
    return row;
  }

  function refreshSideChatTreeUi() {
    if (!sideChatSaveEnabled()) {
      teardownSideChatTreeUi();
      return;
    }
    const tree = sideChatSaveState.tree;
    if (!tree.loaded) {
      if (!tree.loading && Date.now() >= (tree.retryAt || 0)) {
        void hydrateSideChatTree().then(() => {
          if (tree.loaded) refreshSideChatTreeUi();
        });
      }
      return;
    }
    const rows = [...(document.querySelectorAll?.("[data-app-action-sidebar-thread-id]") || [])];
    const deletedUuids = sideChatDeletedUuids();
    const liveMeta = new Map();
    const queries = sideChatQueries();
    for (const item of sideChatRecentMetaFromQueryCache(queries)) {
      const id = sideChatUuid(item?.conversationId || item?.id);
      if (!id) continue;
      liveMeta.set(id, {
        title: String(item.title || "").trim(),
        updatedAt: Number(item.updatedAt || item.recencyAt || item.createdAt) || 0,
        running: item.threadRuntimeStatus?.type === "active",
      });
    }
    const visibleParents = new Map();
    const presentNativeIds = new Set();
    for (const row of rows) {
      const id = sideChatUuid(row.getAttribute("data-app-action-sidebar-thread-id"));
      if (!id || deletedUuids.has(id) || row.getAttribute("data-codex-plus-deleted-session-row") === "true") continue;
      presentNativeIds.add(id);
      if (tree.nativeParents?.delete(id)) nativeSideChatQueue.set(id, 0);
      const domTitle = String(row.getAttribute("data-app-action-sidebar-thread-title") || "").trim();
      if (domTitle) {
        const existing = liveMeta.get(id) || { title: "", updatedAt: 0, running: false };
        if (!existing.title) existing.title = domTitle;
        liveMeta.set(id, existing);
      }
      const host = sideChatRowHost(row);
      if (host && !visibleParents.has(id)) {
        const selected = row.getAttribute("data-app-action-sidebar-thread-selected") === "true"
          || row.getAttribute("aria-current") === "page";
        visibleParents.set(id, { row, host, selected });
      }
    }

    discoverNativeSideChats(queries);
    const nowMs = Date.now();
    const childrenByParent = new Map();
    const hiddenNativeChildIds = new Set();
    for (const [childId, link] of tree.links.entries()) {
      if (link.detached || deletedUuids.has(childId)) continue;
      if (link.archived) {
        if (link.archivedPendingRemoval) {
          if (!presentNativeIds.has(childId)) {
            link.archivedPendingRemoval = false;
          } else {
            hiddenNativeChildIds.add(childId);
          }
          continue;
        }
        // 用户在原生「已归档对话」页取消归档后，行重新回到侧栏时自动恢复挂回父卡片。
        if (presentNativeIds.has(childId)) {
          link.archived = false;
          void postSideChatTree({ action: "set_archived", child_id: childId, archived: false }).catch(() => {});
        } else {
          continue;
        }
      }
      const parentEntry = visibleParents.get(link.parentId);
      if (!parentEntry) continue; // 父对话不在当前侧栏时，绝不隐藏子对话，保证永不丢失。
      hiddenNativeChildIds.add(childId);
      const meta = liveMeta.get(childId);
      const title = meta?.title || link.title || "侧边对话";
      const updatedAt = Math.max(meta?.updatedAt || 0, link.updatedAt || 0, link.createdAt || 0);
      const list = childrenByParent.get(link.parentId) || [];
      list.push({
        id: childId,
        native: link.sideId === childId,
        title,
        createdAt: link.createdAt || updatedAt,
        updatedAt,
        timeText: sideChatRelativeTime(updatedAt, nowMs),
        running: meta?.running === true,
      });
      childrenByParent.set(link.parentId, list);
    }

    syncSideChatInertRows(rows, hiddenNativeChildIds);
    updateSideChatHiddenRowsStyle(hiddenNativeChildIds);

    const activeHosts = new Set();
    const currentId = sideChatCurrentThreadId();

    for (const [parentId, children] of childrenByParent.entries()) {
      const parent = visibleParents.get(parentId);
      if (!parent?.host) continue;
      activeHosts.add(parent.host);
      children.sort((left, right) => (left.createdAt - right.createdAt) || left.id.localeCompare(right.id));
      const folded = tree.folded.has(parentId);
      const cardActive = parent.selected || currentId === parentId || children.some(child => child.id === currentId);
      const sig = JSON.stringify({
        parentId, folded, cardActive, currentId,
        items: children.map(({ id, title, timeText, running, native }) => [id, title, timeText, running, native]),
      });
      parent.host.setAttribute("data-codex-side-chat-parent", "true");
      parent.host.setAttribute("data-codex-side-chat-folded", folded ? "true" : "false");
      parent.host.setAttribute("data-codex-side-chat-active", cardActive ? "true" : "false");

      let foldBtn = parent.host.querySelector?.(`:scope > ${sideChatFoldSelector}`);
      if (!foldBtn) {
        foldBtn = document.createElement("button");
        foldBtn.type = "button";
        foldBtn.className = "codex-side-chat-fold-btn";
        foldBtn.setAttribute("data-codex-plus-ext", "side-chat-fold");
        foldBtn.innerHTML = sideChatFoldChevronSvg;
        foldBtn.addEventListener("pointerdown", event => { event.stopPropagation(); });
        foldBtn.addEventListener("click", event => {
          event.preventDefault();
          event.stopPropagation();
          const targetParentId = foldBtn.dataset?.parentId || "";
          if (targetParentId) void toggleSideChatParentFolded(targetParentId);
        });
        parent.host.appendChild(foldBtn);
      }
      foldBtn.dataset.parentId = parentId;
      const foldTip = folded ? `展开 ${children.length} 条侧边对话` : `收起 ${children.length} 条侧边对话`;
      foldBtn.setAttribute("data-folded", folded ? "true" : "false");
      foldBtn.setAttribute("aria-expanded", folded ? "false" : "true");
      foldBtn.setAttribute("aria-label", foldTip);
      foldBtn.setAttribute("title", foldTip);

      let pocket = parent.host.querySelector?.(`:scope > ${sideChatPocketSelector}`);
      if (!pocket) {
        pocket = document.createElement("div");
        pocket.className = "codex-side-chat-pocket";
        pocket.setAttribute("data-codex-plus-ext", "side-chat-pocket");
        if (parent.row.parentElement !== parent.host) parent.host.appendChild(pocket);
      }
      // Codex 会单独重建主行并追加到末尾。只移动拓展自己的列表，保持原生行及其事件不变。
      if (parent.row.parentElement === parent.host && parent.row.nextElementSibling !== pocket) {
        parent.row.after(pocket);
      }
      // 宿主可能只重建子列表，父行仍在。只让当前列表复用自己的渲染结果。
      if (pocket.dataset.codexSidePocketSig !== sig || pocket.children.length !== children.length) {
        pocket.innerHTML = "";
        for (const child of children) {
          pocket.appendChild(createSideChatChildRowElement(child, child.id === currentId));
        }
        pocket.dataset.codexSidePocketSig = sig;
      }
    }

    document.querySelectorAll?.('[data-codex-side-chat-parent="true"]')?.forEach(host => {
      if (activeHosts.has(host) || host?.getAttribute?.("data-codex-side-chat-parent") !== "true") return;
      host.removeAttribute?.("data-codex-side-chat-parent");
      host.removeAttribute?.("data-codex-side-chat-folded");
      host.removeAttribute?.("data-codex-side-chat-active");
      if (host.dataset) delete host.dataset.codexSidePocketSig;
      host.querySelector?.(`:scope > ${sideChatFoldSelector}`)?.remove?.();
      host.querySelector?.(`:scope > ${sideChatPocketSelector}`)?.remove?.();
    });
  }

  if (window.__CODEX_PLUS_TEST_SIDE_CHAT__) {
    window.__codexPlusSideChatTest = {
      send: sendCodexSideChatNativeRequest,
      turns: sideChatTurns,
      ready: sideChatSaveReady,
      source: sideChatSavedSource,
      verify: verifySavedSideChat,
      title: sideChatForkTitle,
      promptTitle: sideChatFirstUserPrompt,
      derivedTitle: sideChatDerivedTitle,
      relativeTime: sideChatRelativeTime,
      save: saveSideChat,
      scheduleAutoSave: scheduleAutoSaveSideChat,
      onTurnCompleted: onSideChatTurnCompleted,
      refresh: refreshSideChatSaveButtons,
      refreshTree: refreshSideChatTreeUi,
      hydrateTree: hydrateSideChatTree,
      toggleFolded: toggleSideChatParentFolded,
      openChild: openSideChatChild,
      detach: detachSideChat,
      archive: archiveSideChat,
      remove: deleteSideChat,
      onExternalDelete: handleSideChatExternalDelete,
      onExternalUndo: handleSideChatExternalUndo,
      tabs: sideChatTabs,
      state: sideChatSaveState,
    };
  }
