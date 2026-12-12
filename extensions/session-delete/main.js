  /**
   * 按总开关注册 / 撤销一项会话行操作（只用公开 ctx 接口）：设置加载、变化时重新判断，
   * 开着就注册、关了就撤销。
   */
  function codexPlusRowActionWhen(ctx, enabled, definition) {
    let dispose = null;
    const sync = () => {
      const wanted = !!enabled();
      if (wanted && !dispose) dispose = ctx.registerRowAction(definition, { id: definition.id });
      else if (!wanted && dispose) {
        dispose();
        dispose = null;
      }
    };
    ctx.on("settings/loaded", () => runScanStep(sync));
    ctx.on("settings/changed", () => runScanStep(sync));
    sync();
  }

  codexPlus.extension((ctx) => {
    const native = ctx.native;
    if (!native) throw Error("需要支持 native 权限的宿主");
    buttonClass = native.buttonClass;
    sessionRows = native.sessionRows;
    sessionRefFromRow = native.sessionRefFromRow;
    sessionHostEvidenceFromRow = native.sessionHostEvidenceFromRow;
    isCurrentSessionRow = native.isCurrentSessionRow;
    isClientNewThreadId = native.isClientNewThreadId;
    isExtensionUiNode = native.isExtensionUiNode;
    visibleElement = native.visibleElement;
    releaseDeleteFocus = native.releaseDeleteFocus;
    confirmDelete = native.confirmDelete;
    sessionDeleteSkipsConfirm = native.sessionDeleteSkipsConfirm;
    hideDeletedSessionRows = native.hideDeletedSessionRows;
    unhideDeletedSessionRows = native.unhideDeletedSessionRows;
    refreshRecentConversationsForHost = native.refreshRecentConversations;
    sendCodexPlusDiagnostic = native.diagnostic;
    postJson = native.postJson;
    showToast = (message, options) => ctx.toast(message, options);
    runScanStep = native.runScanStep;

    // 点击走文档级委托：行内按钮会被 React 克隆替换，直接挂监听会丢。
    ctx.effect(() => {
      installDeleteButtonEventDelegation();
      return () => {
        document.removeEventListener("click", window.__codexSessionDeleteDocumentDeleteHandler, true);
        window.__codexSessionDeleteDocumentDeleteHandler = null;
      };
    });
    // 包启用即开启；宿主总开关关掉时撤下行操作。
    codexPlusRowActionWhen(ctx, () => ctx.enhancementsEnabled, {
      id: "session-delete",
      placement: "inline",
      // 待创建会话没有 id，删除只能交给原生关闭；宿主按这项声明决定是否在这种行上画按钮。
      uncreated: true,
      label: "删除",
      icon: trashIconSvg(),
      className: buttonClass,
      order: 10,
      onMount: ({ button }) => {
        button.dataset.codexDeleteVersion = codexDeleteVersion;
      },
      onActivate: ({ row, button, event }) => openDeleteConfirmForRow(row, button, sessionRefFromRow(row), event),
    });
  });
