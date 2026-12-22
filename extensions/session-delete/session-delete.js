  // 宿主接口：main.js 的 extension 回调里从 ctx.native 赋值。
  let buttonClass;
  let sessionRows;
  let sessionRefFromRow;
  let sessionHostEvidenceFromRow;
  let isCurrentSessionRow;
  let isClientNewThreadId;
  let isExtensionUiNode;
  let visibleElement;
  let releaseDeleteFocus;
  let confirmDelete;
  let sessionDeleteSkipsConfirm;
  let hideDeletedSessionRows;
  let unhideDeletedSessionRows;
  let refreshRecentConversationsForHost;
  let sendCodexPlusDiagnostic;
  let postJson;
  let showToast;
  let runScanStep;

  const codexDeleteVersion = "7";

  // 原生「置顶 / 归档」所用 light-16 图标的笔画粗细和墨迹范围一致。
  const sessionActionIconStrokeWidth = "1.05";

  function sessionActionStrokeIconSvg(paths) {
    return `<svg viewBox="0 0 16 16" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="${sessionActionIconStrokeWidth}" stroke-linecap="round" stroke-linejoin="round" data-codex-session-action-icon="stroke">${paths}</svg>`;
  }

  function trashIconSvg() {
    return sessionActionStrokeIconSvg([
      '<path d="M2.5 4.5h11"></path>',
      '<path d="M6 4.5v-1a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1"></path>',
      '<path d="M3.75 4.5v8a1 1 0 0 0 1 1h6.5a1 1 0 0 0 1-1v-8"></path>',
      '<path d="M6.75 7v3.75"></path>',
      '<path d="M9.25 7v3.75"></path>',
    ].join(""));
  }

  function sameDeletedSessionRef(left, right) {
    return !!left?.session_id && !!left?.host_id && left.session_id === right?.session_id && left.host_id === right?.host_id;
  }

  const maxRowDepth = 40;

  function sessionRowFiber(row) {
    const key = Object.getOwnPropertyNames(row).find((key) => key.startsWith("__reactFiber$"));
    return key ? row[key] : null;
  }

  // 26.1215 的已创建会话可能沿用临时行号，宿主在前 16 层找不到第 22 层的 conversationId。
  // 只信任原生归档标记和同一行组件共同确认的正式编号与主机，绝不截取临时编号用于删除。
  function deleteSessionRefFromRow(row, ref = sessionRefFromRow(row)) {
    const rawId = row.getAttribute("data-app-action-sidebar-thread-id");
    if (!isClientNewThreadId(rawId)) return ref;
    const id = row.getAttribute("data-sidebar-archive-thread-id");
    if (!id) return ref;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
        || rawId.toLowerCase().endsWith(`:${id.toLowerCase()}`)) return null;
    if (ref.session_id) return ref.session_id === id ? ref : null;
    const hostId = row.getAttribute("data-app-action-sidebar-thread-host-id");
    if (!hostId || hostId !== ref.host_id) return null;

    let fiber = sessionRowFiber(row);
    let matched = false;
    for (let depth = 0; fiber && depth < maxRowDepth; depth += 1, fiber = fiber.return) {
      const props = fiber.memoizedProps || fiber.pendingProps;
      if (props?.pending) return null;
      const attrs = props?.dataAttributes;
      if (!attrs?.["data-app-action-sidebar-thread-id"]) continue;
      if (attrs["data-app-action-sidebar-thread-id"] !== rawId
          || attrs["data-app-action-sidebar-thread-host-id"] !== hostId
          || attrs["data-sidebar-archive-thread-id"] !== id) return null;
      if (!props.conversationId) continue;
      if (props.conversationId !== id || props.hostId !== hostId) return null;
      matched = true;
    }
    return matched ? { ...ref, session_id: id } : null;
  }

  /**
   * 从多个原生「新聊天」按钮里确定地挑一个（#2671）。
   *
   * 新版 Codex 侧栏和导航栏（navigation rail）各有一个新聊天按钮，二者都调用同一个
   * onStartChat，点哪个效果相同；以前候选不唯一就放弃跳转，界面停在已删会话。
   * 优先级：可见优先于不可见；同为可见/不可见时，侧栏列表里的优先于导航栏里的；
   * 再相同则按 DOM 顺序取第一个，保证每次挑中的是同一个。
   */
  function pickNewChatButton(candidates) {
    const rank = (candidate) => (visibleElement(candidate) ? 0 : 2)
      + (candidate.closest("nav[data-app-navigation-rail]") ? 1 : 0);
    let best = null;
    let bestRank = Infinity;
    for (const candidate of candidates) {
      const candidateRank = rank(candidate);
      if (candidateRank < bestRank) {
        best = candidate;
        bestRank = candidateRank;
      }
    }
    return best;
  }

  function removeDeletedRow(row, button, ref, requestContext) {
    // 删除响应期间，React 可能复用或替换 sidebar 行；不能删除其新身份的 DOM。
    if (!row.isConnected || !sameDeletedSessionRef(deleteSessionRefFromRow(row), ref)) return null;
    releaseDeleteFocus(row, button);
    const activeRefs = sessionRows().map((candidate) => ({ row: candidate, ref: deleteSessionRefFromRow(candidate) }))
      .filter((candidate) => candidate.ref && isCurrentSessionRow(candidate.row, candidate.ref)).map((candidate) => candidate.ref);
    const shouldLeave = requestContext?.wasCurrent && requestContext.locationHref === window.location.href
      && activeRefs.length > 0 && activeRefs.every((active) => sameDeletedSessionRef(active, ref));
    let navigated = false;
    if (shouldLeave) {
      // 已审 native 的 New chat 按钮以 aria-label/newChatMessage 调用 onStartChat。
      // 只点原生侧栏/导航栏控件；不猜内部路由，也不强制 reload。
      const newChatButtons = Array.from(document.querySelectorAll("aside.app-shell-left-panel button, nav[data-app-navigation-rail] button"))
        .filter((candidate) => !candidate.disabled && !isExtensionUiNode(candidate)
          && candidate.closest("aside.app-shell-left-panel, nav[data-app-navigation-rail]")
          && /^(新聊天|新对话|New chat|New thread)$/i.test((candidate.getAttribute("aria-label") || candidate.textContent || "").trim()));
      // 新版 Codex 侧栏和导航栏各有一个新聊天按钮，候选不唯一时按固定优先级挑一个；
      // 侧栏折叠或被隐藏时按钮不可见，但仍在 DOM 里，React 的 onClick 照样能触发（#2671）。
      const visibleCount = newChatButtons.filter(visibleElement).length;
      const target = pickNewChatButton(newChatButtons);
      if (target) {
        target.click();
        navigated = true;
      }
      // 只记计数和挑选结果，不带会话 id / 标题。
      if (!target) {
        sendCodexPlusDiagnostic("delete_session_new_chat_missing", { candidateCount: 0, visibleCount: 0 });
      } else if (newChatButtons.length > 1) {
        sendCodexPlusDiagnostic("delete_session_new_chat_multiple", {
          candidateCount: newChatButtons.length,
          visibleCount,
          chosenVisible: visibleElement(target),
          chosenInNavigationRail: !!target.closest("nav[data-app-navigation-rail]"),
        });
      } else if (!visibleElement(target)) {
        sendCodexPlusDiagnostic("delete_session_new_chat_fallback", {
          candidateCount: newChatButtons.length,
          visibleCount,
        });
      }
    }
    // 原生导航也可能同步重建行，移除前再确认一次，保护被复用的节点。
    if (row.isConnected && sameDeletedSessionRef(deleteSessionRefFromRow(row), ref)) row.remove();
    return shouldLeave && !navigated ? "会话已删除，请点击新聊天继续" : null;
  }

  function openDeleteConfirmForRow(row, button, ref, event) {
    event?.preventDefault();
    event?.stopPropagation();
    event?.stopImmediatePropagation?.();
    releaseDeleteFocus(row, button);
    ref = deleteSessionRefFromRow(row, ref);
    if (!ref) {
      showToast("无法核对会话编号和主机，已取消删除", null);
      return;
    }
    if (!ref.session_id) {
      if (isClientNewThreadId(row.getAttribute("data-app-action-sidebar-thread-id"))) {
        return deleteUncreatedSession(row, button);
      }
      return;
    }
    if (!ref.host_id) {
      const evidence = sessionHostEvidenceFromRow(row, ref.session_id);
      sendCodexPlusDiagnostic("delete_session_host_unresolved", {
        reason: evidence.reason, hostCount: evidence.hostCount, matchingMetadata: evidence.matchingMetadata,
        nativeHostAttributePresent: !!row.getAttribute("data-app-action-sidebar-thread-host-id"),
      });
      showToast("无法确定会话主机归属，请使用 Codex 原生会话管理", null);
      return;
    }
    ref = { session_id: ref.session_id, title: ref.title, host_id: ref.host_id };
    const confirmation = sessionDeleteSkipsConfirm(ref.host_id) ? Promise.resolve(true) : confirmDelete(ref.title, ref.host_id);
    return confirmation.then(async (confirmed) => {
      if (!confirmed) return;
      if (!row.isConnected || !sameDeletedSessionRef(deleteSessionRefFromRow(row), ref)) {
        showToast("会话已变化，请重新选择后删除", null);
        return;
      }
      releaseDeleteFocus(row, button);
      const requestContext = { wasCurrent: isCurrentSessionRow(row, ref), locationHref: window.location.href };
      const result = await postJson("/delete", ref);
      if (result.status === "server_deleted" || result.status === "local_deleted") {
        if (result.session_id && result.session_id !== ref.session_id) {
          showToast("删除结果与请求会话不一致，未更新界面", null);
          return;
        }
        // 远端由原生同主机 thread/deleted 通知更新，不能移除可能已重用的本地 DOM。
        let navigationNotice = null;
        let hiddenRowIds = [];
        if (ref.host_id === "local") {
          // 在移除前读原始 id：行可能带 host 前缀，与规范化后的 session_id 不同。
          const rawThreadId = row.isConnected && sameDeletedSessionRef(deleteSessionRefFromRow(row), ref)
            ? row.getAttribute("data-app-action-sidebar-thread-id") || ""
            : "";
          navigationNotice = removeDeletedRow(row, button, ref, requestContext);
          // 后端已确认删除 ref.session_id：即便行在请求期间被 React 换掉、读不到原始 id，
          // 也按规范 uuid 记下，侧栏重建出的同一会话照样隐藏（#2671）。
          hiddenRowIds = hideDeletedSessionRows(rawThreadId, ref.session_id);
          globalThis.__codexPlusSideChatOnDeleted?.(ref.session_id);
        }
        showToast(navigationNotice || result.message || "删除成功", {
          undoToken: result.undo_token,
          onUndone: () => {
            unhideDeletedSessionRows(hiddenRowIds);
            globalThis.__codexPlusSideChatOnUndone?.(ref.session_id);
          },
        });
        if (ref.host_id === "local") {
          let refreshed = false, failed = false;
          try {
            refreshed = await refreshRecentConversationsForHost();
          } catch {
            failed = true;
            sendCodexPlusDiagnostic("delete_session_list_refresh_failed", {});
          }
          // 新版 Codex 已没有重读列表的请求，缓存里仍留着这条会话，只能靠上面的隐藏兜底。
          if (!failed && !refreshed) sendCodexPlusDiagnostic("delete_session_list_refresh_unavailable", {});
        }
      } else {
        showToast(result.message || "删除失败", null);
      }
    });
  }

  function uncreatedSessionActionFromRow(row) {
    const rawId = row.getAttribute("data-app-action-sidebar-thread-id") || "";
    if (!isClientNewThreadId(rawId) || row.getAttribute("data-sidebar-archive-thread-id")
        || sessionRefFromRow(row).session_id) return null;
    const clientId = rawId.replace(/^local:/i, "");
    let fiber = sessionRowFiber(row);
    let onArchive = null;
    for (let depth = 0; fiber && depth < maxRowDepth; depth += 1, fiber = fiber.return) {
      const props = fiber.memoizedProps || fiber.pendingProps;
      // 原生 pending 行把清理回调和同一行的 dataAttributes 一起传给行组件。
      if (props?.dataAttributes?.["data-app-action-sidebar-thread-id"] === rawId
          && typeof props.onArchive === "function") onArchive = props.onArchive;
      const pending = props?.pending;
      if (!pending) continue;
      const hostId = row.getAttribute("data-app-action-sidebar-thread-host-id");
      if (pending.clientThreadId !== clientId || !pending.hostId
          || (hostId && hostId !== pending.hostId)) return null;
      return onArchive ? { rawId, pending, onArchive } : null;
    }
    return null;
  }

  async function deleteUncreatedSession(row, button) {
    const action = uncreatedSessionActionFromRow(row);
    if (!action) {
      showToast("未找到此待创建会话的原生关闭入口，请使用原生会话菜单", null);
      return;
    }
    const title = sessionRefFromRow(row).title;
    if (!await confirmDelete(title, action.pending.hostId, true)) return;
    const current = row.isConnected ? uncreatedSessionActionFromRow(row) : null;
    if (!current || current.rawId !== action.rawId || current.pending !== action.pending) {
      showToast("会话已变化，请重新选择后删除", null);
      return;
    }
    releaseDeleteFocus(row, button);
    try {
      // 原生 dismiss 会清理 pending、置顶和草稿状态，并处理迟到的创建结果。
      await current.onArchive();
      showToast("已关闭未创建成功的会话", null);
    } catch (error) {
      showToast(`关闭待创建会话失败：${error?.message || error}`, null);
    }
  }

  function installDeleteButtonEventDelegation() {
    document.removeEventListener("click", window.__codexSessionDeleteDocumentDeleteHandler, true);
    const handler = (event) => {
      const button = event.target?.closest?.(`.${buttonClass}`);
      const row = button?.closest?.("[data-app-action-sidebar-thread-id]");
      if (!button || !row) return;
      const ref = sessionRefFromRow(row);
      openDeleteConfirmForRow(row, button, ref, event);
    };
    window.__codexSessionDeleteDocumentDeleteHandler = handler;
    document.addEventListener("click", handler, true);
  }
