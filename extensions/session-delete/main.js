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
    native.onMutations?.(syncDeletedRowsInMutations);
    refreshRecentConversationsForHost = native.refreshRecentConversations;
    sendCodexPlusDiagnostic = native.diagnostic;
    postJson = native.postJson;
    showToast = (message, options) => ctx.toast(message, options);
    runScanStep = native.runScanStep;

    // 点击走文档级委托：行内按钮会被 React 克隆替换，直接挂监听会丢。
    ctx.effect(() => {
      const style = document.createElement("style");
      style.setAttribute("data-codex-plus-ext", "session-delete");
      style.textContent = `[${hiddenRowMarker}="true"]:is([data-app-action-sidebar-thread-host-id="local"],:not([data-app-action-sidebar-thread-host-id])) {display:none!important}`;
      document.head.appendChild(style);
      installDeleteButtonEventDelegation();
      return () => {
        disposed = true;
        style.remove();
        for (const restore of pendingDeletes.values()) restore();
        pendingDeletes.clear();
        hiddenLocalIds.clear();
        sessionRows(true).forEach(syncDeletedRow);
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
      onMount: ({ button, row }) => {
        button.dataset.codexDeleteVersion = codexDeleteVersion;
        syncDeletedRow(row);
      },
      onActivate: ({ row, button, event }) => openDeleteConfirmForRow(row, button, sessionRefFromRow(row), event),
    });
  });
