// 宿主内部函数经 ctx.native 注入；滚动、导航、键鼠与路由钩子都随实例卸载撤销。
codexPlus.extension((ctx) => {
  const nativeApi = ctx.native;
  if (!nativeApi) throw Error("需要支持原生接口的宿主");
  extensionCtx = ctx;
  native = nativeApi;
  sessionRows = nativeApi.sessionRows;
  sessionRefFromRow = nativeApi.sessionRefFromRow;
  isCurrentSessionRow = nativeApi.isCurrentSessionRow;
  sessionKey = nativeApi.sessionKey;
  locationThreadId = nativeApi.locationThreadId;
  normalizedCodexThreadUuid = nativeApi.normalizedThreadUuid;
  codexPlusCurrentSessionId = nativeApi.currentSessionId;
  currentSessionRef = nativeApi.currentSessionRef;
  conversationRoot = nativeApi.conversationRoot;
  nearestScrollableAncestor = nativeApi.nearestScrollableAncestor;
  scrollerViewportTop = nativeApi.scrollerViewportTop;
  selectors = nativeApi.selectors;
  scheduleDeferredScan = nativeApi.scheduleDeferredScan;
  runScanStep = nativeApi.runScanStep;
  extensionActive = true;

  const installHooks = () => {
    updateThreadScrollHandlers();
    installThreadScrollProgrammaticScrollGuard();
    installThreadScrollNavigationCapture();
    installThreadScrollUserIntentCapture();
    installThreadScrollRouteHooks();
    // 可见性恢复和普通 DOM 补扫不是导航，不能重新锁住旧的阅读位置。
    scheduleThreadScrollSync();
  };
  ctx.onScan(installHooks, { phase: "light" });
  ctx.onScan(() => scheduleThreadScrollSync());
  // 宿主观察器首帧绘制前同步对齐一次阅读位置，避免先绘制原生恢复的位置。
  const undoMutations = typeof nativeApi.onMutations === "function"
    ? nativeApi.onMutations(() => runScanStep(() => { if (threadScrollRestoreEnabled()) syncThreadScrollState(); }))
    : null;

  let enabled = threadScrollRestoreEnabled();
  const followEnhancements = () => {
    const nextEnabled = threadScrollRestoreEnabled();
    if (enabled && !nextEnabled) {
      stopThreadScrollRestore();
      // 记住当前会话，重新启用时不要用旧保存位置盖掉用户已经滚到的位置。
      threadScrollRuntime().activeSessionId = currentThreadScrollSessionId();
    }
    if (!enabled && nextEnabled) {
      // 和原宿主关闭再打开的行为一致：只恢复监听，不用旧记录盖掉用户当前的位置。
      clearThreadScrollRestoreTimers();
      syncThreadScrollState();
    }
    enabled = nextEnabled;
  };
  ctx.on("settings/changed", () => runScanStep(followEnhancements));
  ctx.on("settings/loaded", () => runScanStep(followEnhancements));

  ctx.effect(() => () => {
    extensionActive = false;
    disposeThreadScrollRestore();
    if (undoMutations) undoMutations();
    extensionCtx = null;
    native = null;
  });
});
