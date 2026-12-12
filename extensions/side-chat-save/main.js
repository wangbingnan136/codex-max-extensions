  // 侧边对话保存：经公开的 `codex/exchange` 中间件包住 app-server 请求，临时旁支分叉时记下主历史；
  // 回复完成后自动落盘并关联到主对话卡片下方，支持折叠、独立、归档与删除。包卸下时全部撤销。
codexPlus.extension((ctx) => {
  const native = ctx.native;
  if (!native) throw Error("需要声明 permissions.native 的宿主");

  backendCall = (...args) => ctx.backend.call(...args);
  codexHostServices = native.services;
  codexServiceTierDispatcherFromModule = native.serviceTierDispatcherFromModule;
  confirmDelete = native.confirmDelete;
  findCodexQueryClient = native.findQueryClient;
  hideDeletedSessionRows = native.hideDeletedSessionRows;
  installActionButtonEvents = native.installActionButtonEvents;
  loadOptionalCodexAppModule = native.loadOptionalModule;
  locationThreadId = native.locationThreadId;
  normalizedCodexThreadUuid = native.normalizedThreadUuid;
  postJson = native.postJson;
  refreshRecentConversationsForHost = native.refreshRecentConversations;
  registerCodexPlusExtensionSelector = native.registerSelector;
  runScanStep = native.runScanStep;
  sessionDeleteSkipsConfirm = native.sessionDeleteSkipsConfirm;
  showToast = (message, options) => ctx.toast(message, options);
  unhideDeletedSessionRows = native.unhideDeletedSessionRows;

  sideChatMountHostSelectors();
  ctx.effect(() => sideChatMountStyle());

  let exchangeDispose = null;
  const syncExchange = () => {
    const wanted = sideChatSaveEnabled();
    if (wanted && !exchangeDispose) {
      exchangeDispose = ctx.intercept("codex/exchange", (exchange, next) => next({
        ...exchange,
        send: () => sendCodexSideChatNativeRequest(exchange, exchange.method, exchange.params, exchange.send),
      }));
    } else if (!wanted && exchangeDispose) {
      exchangeDispose();
      exchangeDispose = null;
    }
  };

  const align = () => {
    sideChatSaveEnabledState = ctx.enhancementsEnabled !== false && !ctx.disposed;
    syncExchange();
    if (sideChatSaveEnabled() && sideChatSaveState.tree.loaded !== true) {
      void hydrateSideChatTree().then(() => refreshSideChatTreeUi());
    }
    refreshSideChatAll();
  };

  ctx.on("codex/turn/completed", onSideChatTurnCompleted);
  ctx.effect(setupSideChatSaveRuntime);
  codexPlusAlignWith(ctx, align, { scan: "deferred", settings: true });
});
