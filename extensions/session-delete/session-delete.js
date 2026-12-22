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
  const hiddenLocalIds = new Set();
  const hiddenRowMarker = "data-codex-local-delete-hidden";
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

  // 26.1215 的正式会话可能仍用临时行号，第 22 层才有 conversationId。不能跨到列表取别行的身份。
  function* temporaryRowProps(row, rawId) {
    const key = Object.getOwnPropertyNames(row).find((key) => key.startsWith("__reactFiber$"));
    let fiber = key ? row[key] : null;
    for (let depth = 0; fiber && depth < 40; depth++, fiber = fiber.return) {
      const props = fiber.memoizedProps || fiber.pendingProps;
      if (!props || typeof props !== "object") continue;
      if ("data-sidebar-archive-list" in props || "data-sidebar-nav-list" in props || "archiveListId" in props
          || "orderedItemIds" in props || "displayedRecentKeys" in props || "conversationByKey" in props || Array.isArray(props.keys)) break;
      const keys = [props.dataAttributes?.["data-app-action-sidebar-thread-id"], props.sidebarThreadKey, props.threadKey, props.entry?.key];
      if (keys.some(id => id && id !== rawId)) { yield null; return; }
      yield props;
    }
  }

  function deleteSessionRefFromRow(row, ref = sessionRefFromRow(row)) {
    const rawId = row.getAttribute("data-app-action-sidebar-thread-id");
    if (!isClientNewThreadId(rawId)) return ref;
    const id = row.getAttribute("data-sidebar-archive-thread-id") || ref.session_id;
    if (!id) return ref;
    // 绝不把临时编号的 UUID 后缀当正式会话号，也不让旧链接覆盖新行的身份。
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
        || rawId.toLowerCase().endsWith(`:${id.toLowerCase()}`) || (ref.session_id && ref.session_id !== id)) return null;
    const hostId = row.getAttribute("data-app-action-sidebar-thread-host-id");
    if ((!hostId && !ref.session_id) || (hostId && hostId !== ref.host_id)) return null;

    let matched = !!ref.session_id;
    for (const props of temporaryRowProps(row, rawId)) {
      if (!props || props.pending || props.task?.clientThreadId || (props.entry?.pendingThreadStart && !props.entry.conversationId)) return null;
      const attrs = props.dataAttributes;
      const bound = attrs?.["data-app-action-sidebar-thread-id"] === rawId;
      if (!bound && !props.threadKey && !props.sidebarThreadKey && !props.entry?.key) continue;
      const archiveId = attrs?.["data-sidebar-archive-thread-id"];
      const rowHost = attrs?.["data-app-action-sidebar-thread-host-id"];
      if ([archiveId, props.conversationId, props.entry?.conversationId].some(value => value && value !== id)) return null;
      if ([rowHost, props.hostId, props.entry?.hostId].some(value => value && value !== ref.host_id)) return null;
      // 宿主没认出编号时，必须由同一行组件同时证实归档编号、会话编号和主机。
      if (bound && archiveId === id && props.conversationId === id && rowHost === hostId && props.hostId === hostId) matched = true;
    }
    return matched ? { ...ref, session_id: id } : null;
  }

  // 宿主隐藏表只看 UUID，克隆的 SSH 主机可能有同号会话。只隐藏核对过的本机行。
  function syncDeletedRow(row) {
    if (!row) return;
    const marked = row.getAttribute(hiddenRowMarker) === "true";
    const ref = hiddenLocalIds.size && deleteSessionRefFromRow(row);
    const hide = ref?.host_id === "local" && hiddenLocalIds.has(ref.session_id);
    if (hide && !marked) row.setAttribute(hiddenRowMarker, "true");
    else if (!hide && marked) row.removeAttribute(hiddenRowMarker);
  }

  function syncDeletedRowsInMutations(mutations) {
    if (!hiddenLocalIds.size) return;
    const selector = "[data-app-action-sidebar-thread-id]";
    for (const { type, attributeName, target, addedNodes } of mutations) {
      if (type === "attributes") {
        if (attributeName === "data-app-action-sidebar-thread-id") syncDeletedRow(target);
        else if (attributeName === "href") syncDeletedRow(target.closest(selector));
      } else if (addedNodes?.length && !target.closest?.(".thread-scroll-container")) {
        for (const node of addedNodes) {
          if (node.nodeType !== 1) continue;
          if (node.matches(selector)) syncDeletedRow(node);
          else node.querySelectorAll(selector).forEach(syncDeletedRow);
        }
      }
    }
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

  const pendingDeletes = new Map();
  let disposed = false;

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
    const local = ref.host_id === "local";
    const key = JSON.stringify([ref.host_id, ref.session_id]);
    if (pendingDeletes.has(key)) return;
    const confirmation = local && sessionDeleteSkipsConfirm(ref.host_id) ? Promise.resolve(true) : confirmDelete(ref.title, ref.host_id);
    return confirmation.then(async (confirmed) => {
      if (!confirmed || disposed || pendingDeletes.has(key)) return;
      if (!row.isConnected || !sameDeletedSessionRef(deleteSessionRefFromRow(row), ref)) {
        showToast("会话已变化，请重新选择后删除", null);
        return;
      }
      releaseDeleteFocus(row, button);
      const requestContext = { wasCurrent: isCurrentSessionRow(row, ref), locationHref: window.location.href };
      // 本机检查引用可能耗时数秒，先隐藏；远端只变淡，移除交给同主机的 thread/deleted。
      const opacity = row.style.opacity || "";
      if (local) {
        hiddenLocalIds.add(ref.session_id);
        sessionRows(true).forEach(syncDeletedRow);
      } else {
        row.style.opacity = "0.4";
      }
      const restore = () => {
        if (local) {
          hiddenLocalIds.delete(ref.session_id);
          sessionRows(true).forEach(syncDeletedRow);
        } else if (row.style.opacity === "0.4") row.style.opacity = opacity;
      };
      pendingDeletes.set(key, restore);
      let result;
      try {
        result = await postJson("/delete", ref);
      } catch (error) {
        result = { status: "failed", message: `删除失败：${error?.message || error}` };
      } finally {
        pendingDeletes.delete(key);
      }
      if (disposed) return;
      const deleted = result?.status === "server_deleted" || result?.status === "local_deleted";
      const matches = result?.session_id === ref.session_id && (result.host_id == null || result.host_id === ref.host_id);
      if (!local || !deleted || !matches) restore();
      if (deleted && !matches) {
        showToast("删除结果与请求会话不一致，未更新界面", null);
        return;
      }
      if (!deleted) {
        // 多库清理可能只完成了一部分，后端仍会给已删除的记录留备份。
        const undo = local && matches && result.undo_token ? { undoToken: result.undo_token } : null;
        showToast(result?.message || "删除失败", undo);
        return;
      }
      if (!local) {
        showToast(result.message || "远端会话已永久删除，无法撤销", null);
        return;
      }
      const notice = removeDeletedRow(row, button, ref, requestContext);
      globalThis.__codexPlusSideChatOnDeleted?.(ref.session_id);
      showToast(notice || result.message || "删除成功", {
        undoToken: result.undo_token,
        onUndone: () => {
          restore();
          globalThis.__codexPlusSideChatOnUndone?.(ref.session_id);
        },
      });
      try {
        if (!await refreshRecentConversationsForHost()) sendCodexPlusDiagnostic("delete_session_list_refresh_unavailable", {});
      } catch {
        sendCodexPlusDiagnostic("delete_session_list_refresh_failed", {});
      }
    });
  }

  function uncreatedSessionActionFromRow(row) {
    const rawId = row.getAttribute("data-app-action-sidebar-thread-id") || "";
    if (!isClientNewThreadId(rawId) || row.getAttribute("data-sidebar-archive-thread-id")
        || sessionRefFromRow(row).session_id) return null;
    const clientId = rawId.replace(/^local:/i, "");
    let onArchive = null;
    for (const props of temporaryRowProps(row, rawId)) {
      if (!props || props.conversationId || props.entry?.conversationId || props.dataAttributes?.["data-sidebar-archive-thread-id"]) return null;
      // 原生 pending 行把清理回调和同一行的 dataAttributes 一起传给行组件。
      if (props.dataAttributes?.["data-app-action-sidebar-thread-id"] === rawId
          && typeof props.onArchive === "function") onArchive = props.onArchive;
      const pending = props.pending || (props.task?.clientThreadId ? props.task : null);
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
    if (!await confirmDelete(title, action.pending.hostId, true) || disposed) return;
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
