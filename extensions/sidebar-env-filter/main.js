function codexPlusSidebarEnvEscapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
const escapeHtml = codexPlusSidebarEnvEscapeHtml;
  let sidebarEnvStyle = null;
function installSidebarEnvStyle() {
  if (sidebarEnvStyle?.isConnected) return;
  sidebarEnvStyle = document.createElement("style");
  sidebarEnvStyle.id = "codex-plus-sidebar-env-filter-style";
  sidebarEnvStyle.setAttribute("data-codex-plus-ext", "sidebar-env-filter");
  sidebarEnvStyle.textContent = `
      /* ── Codex 侧栏环境切换器（方案 3：顶栏标题旁零占位胶囊 + 原生无框下拉菜单）── */
      [data-codex-plus-env-hidden="true"] { display: none !important; }
      [data-codex-plus-env-badge]::after {
        content: attr(data-codex-plus-env-badge);
        display: inline-flex;
        align-items: center;
        max-width: 112px;
        margin-left: 6px;
        padding: 0 6px;
        height: 17px;
        border-radius: 999px;
        background: color-mix(in srgb, var(--codex-plus-text) 6%, transparent);
        color: var(--codex-plus-text-secondary);
        font-size: 11px;
        font-weight: 400;
        line-height: 1;
        vertical-align: middle;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .codex-plus-env-root,
      .codex-plus-env-root *,
      .codex-plus-env-menu,
      .codex-plus-env-menu *,
      .codex-plus-env-empty-bar,
      .codex-plus-env-empty-bar * {
        box-sizing: border-box;
      }
      .codex-plus-env-root {
        position: relative;
        display: inline-flex;
        align-items: center;
        flex: 0 1 auto;
        min-width: 0;
        max-width: 164px;
        margin-left: 4px;
        margin-right: 6px;
        font-family: inherit;
        color: var(--codex-plus-text);
        -webkit-app-region: no-drag;
      }
      .codex-plus-env-root[data-mount="header"] {
        display: flex;
        max-width: none;
        margin: 4px 0 2px;
      }
      .codex-plus-env-pill-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        height: 26px;
        max-width: 100%;
        padding: 0 8px;
        border: 0;
        border-radius: 7px;
        background: color-mix(in srgb, var(--codex-plus-text) 5%, transparent);
        color: var(--codex-plus-text-secondary);
        font: inherit;
        font-size: 12px;
        font-weight: 500;
        line-height: 1;
        cursor: pointer;
        transition: background-color .12s ease, color .12s ease;
        -webkit-app-region: no-drag;
      }
      .codex-plus-env-pill-btn:hover,
      .codex-plus-env-pill-btn[data-open="true"] {
        background: color-mix(in srgb, var(--codex-plus-text) 9%, transparent);
        color: var(--codex-plus-text);
      }
      .codex-plus-env-pill-btn[data-filtered="true"] {
        background: color-mix(in srgb, var(--codex-plus-text) 8%, transparent);
        color: var(--codex-plus-text);
      }
      .codex-plus-env-pill-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      .codex-plus-env-caret {
        display: inline-flex;
        align-items: center;
        flex-shrink: 0;
        opacity: .62;
        transition: transform .15s ease;
      }
      .codex-plus-env-pill-btn[data-open="true"] .codex-plus-env-caret {
        transform: rotate(180deg);
      }
      .codex-plus-env-dot {
        width: 6px;
        height: 6px;
        border-radius: 999px;
        flex-shrink: 0;
        background: var(--codex-plus-text-tertiary);
      }
      .codex-plus-env-dot[data-status="online"] { background: var(--codex-plus-success); }
      .codex-plus-env-dot[data-status="connecting"] { background: var(--codex-plus-warning, #f59e0b); }
      .codex-plus-env-dot[data-status="error"] { background: var(--codex-plus-danger, #ef4444); }
      .codex-plus-env-dot[data-status="paused"] { background: var(--codex-plus-warning, #f59e0b); }
      .codex-plus-env-empty-bar {
        margin-top: 4px;
        padding: 5px 8px;
        border-radius: 8px;
        background: color-mix(in srgb, var(--codex-plus-text) 4.5%, transparent);
        color: var(--codex-plus-text-secondary);
        font-family: inherit;
        font-size: 11.5px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .codex-plus-env-empty-actions {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        flex-shrink: 0;
      }
      .codex-plus-env-inline-link {
        border: 0;
        background: transparent;
        color: var(--codex-plus-text);
        font: inherit;
        font-size: 11.5px;
        font-weight: 500;
        cursor: pointer;
        padding: 0;
      }
      .codex-plus-env-inline-link:hover { text-decoration: underline; }
      .codex-plus-env-menu {
        position: fixed;
        z-index: 2147483200;
        border-radius: 11px;
        background: var(--codex-plus-bg-elevated);
        color: var(--codex-plus-text);
        font-family: inherit;
        box-shadow: var(--ui-menu-shadow, 0 12px 32px rgba(0, 0, 0, .14)), 0 0 0 1px var(--codex-plus-border);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        -webkit-app-region: no-drag;
      }
      .codex-plus-env-menu[data-inline="true"] {
        position: absolute;
        left: 0;
        top: calc(100% + 6px);
        width: 264px;
      }
      .codex-plus-env-search-wrap {
        display: flex;
        align-items: center;
        gap: 7px;
        height: 36px;
        padding: 0 11px;
        border-bottom: 1px solid var(--codex-plus-border-subtle);
        flex-shrink: 0;
      }
      .codex-plus-env-search-icon {
        color: var(--codex-plus-text-tertiary);
        display: inline-flex;
        flex-shrink: 0;
      }
      .codex-plus-env-search {
        width: 100%;
        height: 100%;
        padding: 0;
        border: 0;
        background: transparent;
        color: var(--codex-plus-text);
        font: inherit;
        font-size: 12.5px;
        outline: none;
      }
      .codex-plus-env-search::placeholder {
        color: var(--codex-plus-text-tertiary);
      }
      .codex-plus-env-list {
        flex: 1 1 auto;
        min-height: 0;
        max-height: 280px;
        overflow-y: auto;
        padding: 5px;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .codex-plus-env-sep {
        height: 1px;
        margin: 4px 6px;
        background: var(--codex-plus-border-subtle);
        flex-shrink: 0;
      }
      .codex-plus-env-row {
        display: flex;
        align-items: center;
        border-radius: 7px;
        transition: background-color .1s ease;
      }
      .codex-plus-env-row:hover {
        background: var(--codex-plus-bg-hover);
      }
      .codex-plus-env-row[data-active="true"] {
        background: var(--codex-plus-bg-selected);
      }
      .codex-plus-env-row[data-hidden-item="true"] {
        opacity: .68;
      }
      .codex-plus-env-pick-btn {
        flex: 1 1 auto;
        min-width: 0;
        height: 31px;
        padding: 0 8px;
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: var(--codex-plus-text);
        font: inherit;
        font-size: 12.5px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        text-align: left;
        cursor: pointer;
      }
      .codex-plus-env-row[data-active="true"] .codex-plus-env-pick-btn {
        font-weight: 550;
      }
      .codex-plus-env-row-left {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }
      .codex-plus-env-row-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .codex-plus-env-row-right {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
      }
      .codex-plus-env-meta {
        font-size: 11.5px;
        color: var(--codex-plus-text-tertiary);
        font-variant-numeric: tabular-nums;
      }
      .codex-plus-env-meta[data-tone="danger"] { color: var(--codex-plus-danger, #ef4444); }
      .codex-plus-env-meta[data-tone="warn"] { color: var(--codex-plus-warning, #d97706); }
      .codex-plus-env-check {
        display: inline-flex;
        color: var(--codex-plus-text);
      }
      .codex-plus-env-hide-btn {
        width: 0;
        height: 24px;
        margin-right: 0;
        padding: 0;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--codex-plus-text-tertiary);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        overflow: hidden;
        cursor: pointer;
        opacity: 0;
        transition: width .12s ease, opacity .12s ease, color .12s ease, background-color .12s ease;
      }
      .codex-plus-env-row:hover .codex-plus-env-hide-btn,
      .codex-plus-env-row:focus-within .codex-plus-env-hide-btn,
      .codex-plus-env-row[data-hidden-item="true"] .codex-plus-env-hide-btn {
        width: 24px;
        margin-right: 3px;
        opacity: 1;
      }
      .codex-plus-env-hide-btn:hover {
        color: var(--codex-plus-text);
        background: color-mix(in srgb, var(--codex-plus-text) 7%, transparent);
      }
      .codex-plus-env-more-btn {
        width: 100%;
        height: 30px;
        padding: 0 8px;
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: var(--codex-plus-text-secondary);
        font: inherit;
        font-size: 12px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        cursor: pointer;
      }
      .codex-plus-env-more-btn:hover {
        background: var(--codex-plus-bg-hover);
        color: var(--codex-plus-text);
      }
      .codex-plus-env-menu-empty {
        padding: 14px 8px;
        text-align: center;
        font-size: 12px;
        color: var(--codex-plus-text-tertiary);
      }
      .codex-plus-env-footer {
        height: 34px;
        padding: 0 8px;
        border-top: 1px solid var(--codex-plus-border-subtle);
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-shrink: 0;
      }
      .codex-plus-env-footer-btn {
        border: 0;
        border-radius: 6px;
        padding: 4px 6px;
        background: transparent;
        color: var(--codex-plus-text-secondary);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
        transition: background-color .1s ease, color .1s ease;
      }
      .codex-plus-env-footer-btn:hover {
        background: var(--codex-plus-bg-hover);
        color: var(--codex-plus-text);
      }
      .codex-plus-env-footer-btn[data-active="true"] {
        color: var(--codex-plus-text);
        font-weight: 550;
      }
  `;
  document.documentElement.appendChild(sidebarEnvStyle);
  sidebarEnvStyle.isConnected = true;
}

  // Codex 侧栏环境切换器（方案 3：顶栏 Codex 标题旁零占位胶囊 + 顶层无框下拉菜单）：
  // 正常状态下纵向占用 0 像素，点开后可一键切换「全部 / 本机 / 全部远程 / 指定 SSH 服务器」，
  // 并支持实时搜索、离线主机自动收纳及手动隐藏。仅用 data 属性筛选节点，不改动 Codex 原生 React 结构。

  const codexPlusSidebarEnvRootId = "codex-plus-sidebar-env-switcher";
  const codexPlusSidebarEnvPortalId = "codex-plus-sidebar-env-menu-portal";
  const codexPlusSidebarEnvEmptyId = "codex-plus-sidebar-env-empty";
  const codexPlusSidebarEnvDynamicStyleId = "codex-plus-sidebar-env-filter-dynamic";

  function codexPlusSidebarEnvShortHost(hostId, displayName) {
    const cleanName = typeof displayName === "string" ? displayName.trim() : "";
    if (cleanName && !cleanName.startsWith("remote-ssh")) return cleanName;
    if (typeof hostId !== "string") return "";
    return hostId.replace(/^remote-ssh(?:-discovered|-codex-managed)?:/, "").trim();
  }

  function normalizeCodexPlusSidebarEnv(value) {
    const raw = String(value || "").trim();
    if (raw === "local" || raw === "remote") return raw;
    if (raw.startsWith("host:") && raw.length > 5) return raw;
    return "all";
  }

  function codexPlusSidebarEnvEscapeAttrValue(value) {
    return String(value ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  }

  /**
   * 按当前筛选生成首帧生效的纯 CSS 规则：
   * 1. 在绘制前直接隐藏不匹配的新增线程行与本机/远程项目，消除延迟隐藏造成的一闪一闪；
   * 2. 在筛选状态下隐藏「最近」底部的加载转圈哨兵，防止列表变矮后触发 Codex 无限连续拉取历史对话。
   */
  function buildCodexSidebarEnvDynamicCss(env) {
    const normalized = normalizeCodexPlusSidebarEnv(env);
    if (normalized === "all") return "";
    // 只隐藏底部纯加载哨兵，排除运行中会话（自带 data-loading-indicator）及含运行中会话的项目容器。
    const sentinelRule = `[data-app-action-sidebar-scroll] [role="listitem"]:has([data-loading-indicator]):not(:has([data-app-action-sidebar-thread-row], [data-sidebar-project-container-id], [data-sidebar-archive-key])) { display: none !important; }`;
    if (normalized === "local") {
      return `${sentinelRule}
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:has(> [data-sidebar-project-container-id][data-sidebar-project-kind="remote"]),
[data-app-action-sidebar-scroll] [data-sidebar-project-container-id][data-sidebar-project-kind="remote"],
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:not(:has([data-sidebar-project-container-id])):has([data-app-action-sidebar-thread-row][data-app-action-sidebar-thread-host-id]:not([data-app-action-sidebar-thread-host-id="local"])),
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:not(:has([data-sidebar-project-container-id])):has([data-app-action-sidebar-thread-row][data-app-action-sidebar-thread-kind="remote"]) { display: none !important; }`;
    }
    if (normalized === "remote") {
      return `${sentinelRule}
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:has(> [data-sidebar-project-container-id][data-sidebar-project-kind="local"]),
[data-app-action-sidebar-scroll] [data-sidebar-project-container-id][data-sidebar-project-kind="local"],
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:not(:has([data-sidebar-project-container-id])):has([data-app-action-sidebar-thread-row][data-app-action-sidebar-thread-host-id="local"]:not([data-app-action-sidebar-thread-kind="remote"])) { display: none !important; }`;
    }
    const wanted = codexPlusSidebarEnvEscapeAttrValue(normalized.slice(5));
    return `${sentinelRule}
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:has(> [data-sidebar-project-container-id][data-sidebar-project-kind="local"]),
[data-app-action-sidebar-scroll] [data-sidebar-project-container-id][data-sidebar-project-kind="local"],
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:not(:has([data-sidebar-project-container-id])):has([data-app-action-sidebar-thread-row][data-app-action-sidebar-thread-host-id]:not([data-app-action-sidebar-thread-host-id="${wanted}"])) { display: none !important; }`;
  }

  function normalizeCodexPlusSidebarHostIdSet(value) {
    if (!Array.isArray(value)) return new Set();
    return new Set(value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim()));
  }

  /** 记住的服务器已被删除：主机清单已加载（非空），清单和侧栏里都找不到它。清单还没到时不下结论。 */
  function codexPlusSidebarEnvHostGone(env, knownHostCount, presentHostIds) {
    return env.startsWith("host:") && knownHostCount > 0 && !presentHostIds.has(env.slice(5));
  }

  function codexPlusSidebarEnvMatches(env, item) {
    if (!item || env === "all") return true;
    if (env === "local") return item.kind === "local";
    if (env === "remote") return item.kind === "remote";
    if (env.startsWith("host:")) {
      const wanted = env.slice(5);
      return item.kind === "remote" && item.hostId === wanted;
    }
    return true;
  }

  function describeCodexSidebarHostStatus(host) {
    const state = host?.state || (host?.connected ? "connected" : null);
    const failures = Number(host?.failures) || 0;
    const autoConnect = host?.autoConnect;
    if (state === "connected") {
      return { dot: "online", text: "在线", tone: "" };
    }
    if (state === "connecting") {
      return { dot: "connecting", text: "连接中", tone: "warn" };
    }
    if (state === "error") {
      return { dot: "error", text: failures > 0 ? `失败 ×${failures}` : "异常", tone: "danger" };
    }
    if (autoConnect === false && failures > 0) {
      return { dot: "paused", text: "已暂停", tone: "warn" };
    }
    if (failures > 0) {
      return { dot: "offline", text: `失败 ×${failures}`, tone: "warn" };
    }
    return { dot: "offline", text: "", tone: "" };
  }

  function partitionCodexSidebarHosts(hosts, options = {}) {
    const activeHostId = typeof options.activeHostId === "string" ? options.activeHostId : "";
    const manualHidden = options.manualHidden instanceof Set ? options.manualHidden : new Set();
    const manualShown = options.manualShown instanceof Set ? options.manualShown : new Set();
    const visibleHosts = [];
    const hiddenHosts = [];
    for (const host of hosts || []) {
      const id = host.hostId;
      const isActive = id === activeHostId;
      const isIdle = !host.connected && host.state !== "connecting" && host.projectCount === 0 && host.threadCount === 0;
      const isHidden = !isActive && (manualHidden.has(id) || (isIdle && !manualShown.has(id)));
      if (isHidden) hiddenHosts.push(host);
      else visibleHosts.push(host);
    }
    if (visibleHosts.length === 0 && hiddenHosts.length > 0 && hiddenHosts.every((h) => !manualHidden.has(h.hostId))) {
      return { visibleHosts: [...hiddenHosts], hiddenHosts: [] };
    }
    return { visibleHosts, hiddenHosts };
  }

  function codexPlusReadSidebarProjectGroupFiber(el) {
    if (!el || typeof el !== "object") return null;
    const fk = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    if (!fk) return null;
    let cur = el[fk];
    let depth = 0;
    while (cur && depth < 6) {
      const group = cur.memoizedProps?.group;
      if (group && typeof group === "object" && ("projectKind" in group || "projectId" in group)) {
        return group;
      }
      cur = cur.return;
      depth += 1;
    }
    return null;
  }

  function classifyCodexSidebarProject(el) {
    if (!el) return { kind: "local", hostId: "local", hostLabel: null };
    const domKind = el.getAttribute?.("data-sidebar-project-kind") || "";
    const destEl = el.querySelector?.("[data-sidebar-project-destination]");
    const domDest = destEl?.getAttribute?.("data-sidebar-project-destination") || "";
    const group = codexPlusReadSidebarProjectGroupFiber(el);
    const kind = group?.projectKind === "remote" || domKind === "remote" || domDest === "remote"
      ? "remote"
      : "local";
    if (kind === "local") {
      return { kind: "local", hostId: "local", hostLabel: null };
    }
    let hostId = typeof group?.hostId === "string" && group.hostId.trim() ? group.hostId.trim() : null;
    if (!hostId) {
      const childHost = el.querySelector?.("[data-app-action-sidebar-thread-host-id]")?.getAttribute?.("data-app-action-sidebar-thread-host-id");
      if (childHost && childHost !== "local") hostId = childHost.trim();
    }
    const hostLabel = codexPlusSidebarEnvShortHost(hostId, group?.hostDisplayName) || "远程";
    return { kind: "remote", hostId, hostLabel };
  }

  function classifyCodexSidebarThread(row) {
    if (!row) return { kind: "local", hostId: "local", hostLabel: null };
    let hostId = row.getAttribute?.("data-app-action-sidebar-thread-host-id") || "";
    const domKind = row.getAttribute?.("data-app-action-sidebar-thread-kind") || "";
    const isRemote = (hostId && hostId !== "local") || domKind === "remote";
    if (!isRemote) return { kind: "local", hostId: "local", hostLabel: null };
    const cleanHost = hostId && hostId !== "local" ? hostId.trim() : null;
    return { kind: "remote", hostId: cleanHost, hostLabel: codexPlusSidebarEnvShortHost(cleanHost, "") || "远程" };
  }

  function codexPlusSidebarEnvExtensionIcon(kind) {
    if (kind === "search") {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
    }
    if (kind === "caret") {
      return '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>';
    }
    if (kind === "check") {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M20 6 9 17l-5-5"/></svg>';
    }
    if (kind === "eye") {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
    }
    if (kind === "eye-off") {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>';
    }
    return "";
  }

  function codexPlusSidebarEnvFilterExtension(ctx) {
    let disposed = false;
    let menuOpen = false;
    let composingSearch = null;
    let hostQuery = "";
    let showHiddenHosts = false;
    let manualHiddenHosts = normalizeCodexPlusSidebarHostIdSet(ctx.storage.get("hiddenHosts", []));
    let manualShownHosts = normalizeCodexPlusSidebarHostIdSet(ctx.storage.get("shownHosts", []));
    let currentEnv = normalizeCodexPlusSidebarEnv(ctx.storage.get("filter", "all"));
    let knownRemoteHosts = new Map();
    let lastStats = {
      totalProjects: 0,
      localProjects: 0,
      localThreads: 0,
      remoteProjects: 0,
      remoteThreads: 0,
      visibleProjects: 0,
      visibleThreads: 0,
      hosts: [],
    };
    let lastRenderKey = "";

    let lastDynamicCss = null;

    const syncDynamicFilterStyle = (env) => {
      const css = buildCodexSidebarEnvDynamicCss(env);
      if (css === lastDynamicCss && (!css || document.getElementById(codexPlusSidebarEnvDynamicStyleId))) return;
      lastDynamicCss = css;
      let styleEl = document.getElementById(codexPlusSidebarEnvDynamicStyleId);
      if (!css) {
        styleEl?.remove();
        return;
      }
      if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.id = codexPlusSidebarEnvDynamicStyleId;
        styleEl.setAttribute("data-codex-plus-ext", "sidebar-env-filter");
        document.documentElement.appendChild(styleEl);
      }
      styleEl.textContent = css;
    };

    const saveEnv = (next) => {
      currentEnv = normalizeCodexPlusSidebarEnv(next);
      ctx.storage.set("filter", currentEnv);
      syncDynamicFilterStyle(currentEnv);
    };

    const saveHiddenPrefs = () => {
      ctx.storage.set("hiddenHosts", [...manualHiddenHosts]);
      ctx.storage.set("shownHosts", [...manualShownHosts]);
    };

    const closeMenu = () => {
      menuOpen = false;
      composingSearch = null;
      hostQuery = "";
      showHiddenHosts = false;
    };

    const syncKnownRemoteHosts = (snapshot) => {
      knownRemoteHosts = new Map(Object.entries(snapshot?.hosts || {}));
    };
    syncKnownRemoteHosts(ctx.connections.snapshot());

    const clearDomMarkers = () => {
      document.querySelectorAll("[data-codex-plus-env-hidden]").forEach((node) => {
        node.removeAttribute("data-codex-plus-env-hidden");
      });
      document.querySelectorAll("[data-codex-plus-env-badge]").forEach((node) => {
        node.removeAttribute("data-codex-plus-env-badge");
      });
    };

    const removeMenuPortal = () => {
      document.getElementById(codexPlusSidebarEnvPortalId)?.remove();
    };

    const removeEmptyBar = () => {
      document.getElementById(codexPlusSidebarEnvEmptyId)?.remove();
    };

    const removeSwitcher = () => {
      closeMenu();
      removeMenuPortal();
      removeEmptyBar();
      document.getElementById(codexPlusSidebarEnvDynamicStyleId)?.remove();
      lastDynamicCss = null;
      document.getElementById(codexPlusSidebarEnvRootId)?.remove();
      clearDomMarkers();
      lastRenderKey = "";
    };

    /** 避免在「最近对话」等无项目页显示误导性的 0：优先项目数，其次独立对话数，都没有则留空。 */
    const subtleCountText = (projects, threads) => {
      if (projects > 0) return String(projects);
      if (threads > 0) return String(threads);
      return "";
    };

    const pillDescriptor = () => {
      const activeHostId = currentEnv.startsWith("host:") ? currentEnv.slice(5) : "";
      const onlineCount = lastStats.hosts.filter((h) => h.connected).length;
      if (currentEnv === "local") {
        return { label: "本机", dot: "online", title: "仅显示本机项目与对话" };
      }
      if (currentEnv === "remote") {
        return { label: "远程", dot: onlineCount > 0 ? "online" : "offline", title: `仅显示远程项目（${onlineCount}/${lastStats.hosts.length} 在线）` };
      }
      if (activeHostId) {
        const host = lastStats.hosts.find((h) => h.hostId === activeHostId);
        const status = describeCodexSidebarHostStatus(host || { connected: false, state: null, failures: 0 });
        const name = host?.label || codexPlusSidebarEnvShortHost(activeHostId, "") || activeHostId;
        return { label: name, dot: status.dot, title: `当前仅显示 ${name}${status.text ? `（${status.text}）` : ""}` };
      }
      return { label: "全部", dot: null, title: `切换侧栏环境（远程 ${onlineCount}/${lastStats.hosts.length} 在线）` };
    };

    const renderMenuInnerHtml = () => {
      const activeHostId = currentEnv.startsWith("host:") ? currentEnv.slice(5) : "";
      const allHosts = lastStats.hosts;
      const { visibleHosts, hiddenHosts } = partitionCodexSidebarHosts(allHosts, {
        activeHostId,
        manualHidden: manualHiddenHosts,
        manualShown: manualShownHosts,
      });
      const q = hostQuery.trim().toLowerCase();
      const hiddenSet = new Set(hiddenHosts.map((h) => h.hostId));
      const showSearch = allHosts.length > 3 || Boolean(q);
      const listHosts = q
        ? allHosts.filter((h) => `${h.label} ${h.hostId}`.toLowerCase().includes(q))
        : (showHiddenHosts ? [...visibleHosts, ...hiddenHosts] : visibleHosts);

      const allCount = subtleCountText(lastStats.totalProjects, lastStats.localThreads + lastStats.remoteThreads);
      const localCount = subtleCountText(lastStats.localProjects, lastStats.localThreads);

      const renderHostRow = (host) => {
        const val = `host:${host.hostId}`;
        const isSelected = currentEnv === val;
        const isHiddenRow = hiddenSet.has(host.hostId);
        const status = describeCodexSidebarHostStatus(host);
        const countStr = subtleCountText(host.projectCount, host.threadCount);
        const metaText = status.tone ? status.text : (countStr || status.text);
        return `
          <div class="codex-plus-env-row" data-active="${String(isSelected)}" data-hidden-item="${String(isHiddenRow)}">
            <button type="button" class="codex-plus-env-pick-btn" data-codex-env-pick="${escapeHtml(val)}">
              <span class="codex-plus-env-row-left">
                <span class="codex-plus-env-dot" data-status="${status.dot}"></span>
                <span class="codex-plus-env-row-name">${escapeHtml(host.label)}</span>
              </span>
              <span class="codex-plus-env-row-right">
                ${metaText ? `<span class="codex-plus-env-meta" data-tone="${status.tone}">${escapeHtml(metaText)}</span>` : ""}
                ${isSelected ? `<span class="codex-plus-env-check" aria-hidden="true">${codexPlusSidebarEnvExtensionIcon("check")}</span>` : ""}
              </span>
            </button>
            <button type="button" class="codex-plus-env-hide-btn" data-codex-env-hide="${escapeHtml(host.hostId)}" data-currently-hidden="${String(isHiddenRow)}" title="${isHiddenRow ? "取消隐藏" : "隐藏"}" aria-label="${isHiddenRow ? "取消隐藏服务器" : "隐藏服务器"}">
              ${codexPlusSidebarEnvExtensionIcon(isHiddenRow ? "eye" : "eye-off")}
            </button>
          </div>`;
      };

      const quickRows = !q ? `
        <div class="codex-plus-env-row" data-active="${String(currentEnv === "all")}">
          <button type="button" class="codex-plus-env-pick-btn" data-codex-env-pick="all">
            <span class="codex-plus-env-row-left"><span class="codex-plus-env-row-name">全部环境</span></span>
            <span class="codex-plus-env-row-right">
              ${allCount ? `<span class="codex-plus-env-meta">${escapeHtml(allCount)}</span>` : ""}
              ${currentEnv === "all" ? `<span class="codex-plus-env-check" aria-hidden="true">${codexPlusSidebarEnvExtensionIcon("check")}</span>` : ""}
            </span>
          </button>
        </div>
        <div class="codex-plus-env-row" data-active="${String(currentEnv === "local")}">
          <button type="button" class="codex-plus-env-pick-btn" data-codex-env-pick="local">
            <span class="codex-plus-env-row-left">
              <span class="codex-plus-env-dot" data-status="online"></span>
              <span class="codex-plus-env-row-name">本机</span>
            </span>
            <span class="codex-plus-env-row-right">
              ${localCount ? `<span class="codex-plus-env-meta">${escapeHtml(localCount)}</span>` : ""}
              ${currentEnv === "local" ? `<span class="codex-plus-env-check" aria-hidden="true">${codexPlusSidebarEnvExtensionIcon("check")}</span>` : ""}
            </span>
          </button>
        </div>
        ${allHosts.length ? `<div class="codex-plus-env-sep"></div>` : ""}` : "";

      const emptyText = !allHosts.length
        ? "尚未配置远程 SSH 服务器"
        : (q ? "没有匹配的服务器" : "其余服务器已收纳在下方");

      return `
        ${showSearch ? `
          <div class="codex-plus-env-search-wrap">
            <span class="codex-plus-env-search-icon" aria-hidden="true">${codexPlusSidebarEnvExtensionIcon("search")}</span>
            <input type="search" class="codex-plus-env-search" data-codex-env-search="true" value="${escapeHtml(hostQuery)}" placeholder="搜索 ${allHosts.length} 台服务器…" aria-label="搜索远程服务器" />
          </div>` : ""}
        <div class="codex-plus-env-list">
          ${quickRows}
          ${listHosts.length ? listHosts.map(renderHostRow).join("") : `<div class="codex-plus-env-menu-empty">${emptyText}</div>`}
          ${!q && hiddenHosts.length > 0 ? `
            <button type="button" class="codex-plus-env-more-btn" data-codex-env-toggle-hidden="true">
              <span>${showHiddenHosts ? "收起已隐藏主机" : `展开其余 ${hiddenHosts.length} 台主机`}</span>
              <span>${showHiddenHosts ? "▴" : "▾"}</span>
            </button>` : ""}
        </div>
        <div class="codex-plus-env-footer">
          <button type="button" class="codex-plus-env-footer-btn" data-active="${String(currentEnv === "remote")}" data-codex-env-pick="remote">全部远程</button>
          <button type="button" class="codex-plus-env-footer-btn" data-codex-env-open-manager="true">+ 管理 SSH</button>
        </div>`;
    };

    const renderSwitcherHtml = () => {
      const pill = pillDescriptor();
      const usePortal = Boolean(document.body && typeof document.body.appendChild === "function");
      const menuInnerHtml = menuOpen ? renderMenuInnerHtml() : "";
      const rootHtml = `
        <button type="button" class="codex-plus-env-pill-btn" data-codex-env-toggle="true" data-filtered="${String(currentEnv !== "all")}" data-open="${String(menuOpen)}" aria-expanded="${String(menuOpen)}" aria-haspopup="menu" title="${escapeHtml(pill.title)}">
          ${pill.dot ? `<span class="codex-plus-env-dot" data-status="${pill.dot}"></span>` : ""}
          <span class="codex-plus-env-pill-label">${escapeHtml(pill.label)}</span>
          <span class="codex-plus-env-caret" aria-hidden="true">${codexPlusSidebarEnvExtensionIcon("caret")}</span>
        </button>
        ${!usePortal && menuOpen ? `<div class="codex-plus-env-menu" data-inline="true" role="menu" aria-label="切换侧栏环境">${menuInnerHtml}</div>` : ""}`;
      return { rootHtml, menuInnerHtml, usePortal };
    };

    const focusSearchInput = (root, selectionPos = null) => {
      const portal = document.getElementById(codexPlusSidebarEnvPortalId);
      const input = portal?.querySelector?.("[data-codex-env-search]") || root?.querySelector?.("[data-codex-env-search]");
      if (!input) return;
      input.focus?.({ preventScroll: true });
      const pos = typeof selectionPos === "number" ? selectionPos : input.value?.length;
      if (typeof pos === "number") {
        try { input.setSelectionRange?.(pos, pos); } catch {}
      }
    };

    const positionMenuPortal = (root, portal) => {
      if (!root || !portal || !portal.style) return;
      const rect = root.getBoundingClientRect?.();
      if (!rect || (rect.width === 0 && rect.height === 0)) return;
      const navRoot = document.querySelector("[data-sidebar-navigation-root]");
      const navRect = navRoot?.getBoundingClientRect?.();
      const vw = typeof window !== "undefined" && window.innerWidth ? window.innerWidth : 1200;
      const vh = typeof window !== "undefined" && window.innerHeight ? window.innerHeight : 800;
      const maxSidebarWidth = navRect && navRect.width > 120 ? Math.round(navRect.width - 16) : 272;
      const width = Math.max(228, Math.min(272, maxSidebarWidth, vw - 16));
      const preferredLeft = navRect && rect.left + width > navRect.right - 8
        ? Math.round(navRect.left + 8)
        : Math.round(rect.left);
      const left = Math.max(8, Math.min(preferredLeft, vw - width - 8));
      const top = Math.max(8, Math.min(Math.round(rect.bottom + 6), Math.max(8, vh - 180)));
      const maxHeight = Math.max(180, vh - top - 16);
      portal.style.left = `${left}px`;
      portal.style.top = `${top}px`;
      portal.style.width = `${width}px`;
      portal.style.maxHeight = `${maxHeight}px`;
    };

    const attachUiEvents = (el, getRoot) => {
      const resolveEventElement = (target) => {
        if (!target) return null;
        if (typeof Element !== "undefined" && target instanceof Element) return target;
        if (typeof target.closest === "function" || typeof target.matches === "function") return target;
        return target.parentElement || null;
      };
      el.addEventListener("click", (event) => {
        const target = resolveEventElement(event.target);
        if (!target) return;
        const root = getRoot();

        const hideBtn = target.closest("[data-codex-env-hide]");
        if (hideBtn) {
          event.preventDefault();
          event.stopPropagation();
          const hostId = hideBtn.getAttribute("data-codex-env-hide");
          const currentlyHidden = hideBtn.getAttribute("data-currently-hidden") === "true";
          if (hostId) {
            if (currentlyHidden) {
              manualHiddenHosts.delete(hostId);
              manualShownHosts.add(hostId);
            } else {
              manualShownHosts.delete(hostId);
              manualHiddenHosts.add(hostId);
              if (currentEnv === `host:${hostId}`) saveEnv("all");
            }
            saveHiddenPrefs();
            applyAll(true);
          }
          return;
        }

        if (target.closest("[data-codex-env-toggle]")) {
          event.preventDefault();
          event.stopPropagation();
          if (menuOpen) {
            closeMenu();
            renderSwitcher(root, true);
          } else {
            menuOpen = true;
            renderSwitcher(root, true);
            focusSearchInput(root);
          }
          return;
        }

        const pick = target.closest("[data-codex-env-pick]");
        if (pick) {
          event.preventDefault();
          event.stopPropagation();
          saveEnv(pick.getAttribute("data-codex-env-pick"));
          closeMenu();
          applyAll(true);
          return;
        }

        if (target.closest("[data-codex-env-toggle-hidden]")) {
          event.preventDefault();
          event.stopPropagation();
          showHiddenHosts = !showHiddenHosts;
          renderSwitcher(root, true);
          return;
        }

        if (target.closest("[data-codex-env-open-manager]")) {
          event.preventDefault();
          event.stopPropagation();
          closeMenu();
          renderSwitcher(root, true);
          ctx.connections.openSettings();
        }
      });

      const onSearchInput = (event) => {
        const target = resolveEventElement(event.target);
        if (target?.matches?.("[data-codex-env-search]")) {
          hostQuery = target.value;
          const pos = target.selectionStart;
          const root = getRoot();
          renderSwitcher(root, true);
          focusSearchInput(root, pos);
        }
      };
      // 拼音组字期间重绘会替换输入框、打断输入法；组字结束再按最终文字筛选。
      el.addEventListener("compositionstart", (event) => {
        const target = resolveEventElement(event.target);
        if (target?.matches?.("[data-codex-env-search]")) composingSearch = target;
      });
      el.addEventListener("input", (event) => {
        if (!event.isComposing && event.target !== composingSearch) onSearchInput(event);
      });
      el.addEventListener("compositionend", (event) => {
        if (event.target !== composingSearch) return;
        composingSearch = null;
        onSearchInput(event);
      });
    };

    const ensureMenuPortal = () => {
      if (!document.body || typeof document.body.appendChild !== "function") return null;
      let portal = document.getElementById(codexPlusSidebarEnvPortalId);
      if (portal && portal.parentElement !== document.body) {
        portal.remove();
        portal = null;
      }
      if (!portal) {
        portal = document.createElement("div");
        portal.id = codexPlusSidebarEnvPortalId;
        portal.className = "codex-plus-env-menu";
        portal.setAttribute("role", "menu");
        portal.setAttribute("aria-label", "切换侧栏环境");
        portal.setAttribute("data-codex-plus-ext", "sidebar-env-filter");
        attachUiEvents(portal, () => document.getElementById(codexPlusSidebarEnvRootId));
        document.body.appendChild(portal);
      }
      return portal;
    };

    const syncEmptyBar = (header) => {
      const shouldShow = currentEnv !== "all" && lastStats.visibleProjects === 0 && lastStats.visibleThreads === 0;
      if (!shouldShow || !header) {
        removeEmptyBar();
        return;
      }
      let bar = document.getElementById(codexPlusSidebarEnvEmptyId);
      if (bar && bar.parentElement !== header) {
        bar.remove();
        bar = null;
      }
      if (!bar) {
        bar = document.createElement("div");
        bar.id = codexPlusSidebarEnvEmptyId;
        bar.className = "codex-plus-env-empty-bar";
        bar.setAttribute("data-codex-plus-ext", "sidebar-env-filter");
        attachUiEvents(bar, () => document.getElementById(codexPlusSidebarEnvRootId));
        header.appendChild(bar);
      }
      const activeHostId = currentEnv.startsWith("host:") ? currentEnv.slice(5) : "";
      const activeHost = activeHostId ? lastStats.hosts.find((h) => h.hostId === activeHostId) : null;
      const html = `
        <span>当前环境暂无已显示内容</span>
        <span class="codex-plus-env-empty-actions">
          ${activeHostId && !activeHost?.connected ? `<button type="button" class="codex-plus-env-inline-link" data-codex-env-open-manager="true">连接设置</button>` : ""}
          <button type="button" class="codex-plus-env-inline-link" data-codex-env-pick="all">看全部</button>
        </span>`;
      if (bar.innerHTML !== html) bar.innerHTML = html;
    };

    const findMountTarget = (navRoot) => {
      const nav = navRoot.querySelector("nav");
      const header = nav?.firstElementChild;
      if (!header) return null;
      const topRow = header.firstElementChild;
      const rowChildren = topRow?.children ? [...topRow.children] : [];
      if (topRow && typeof topRow.insertBefore === "function" && rowChildren.length >= 2) {
        const trailing = rowChildren.find((child) => (
          child.id !== codexPlusSidebarEnvRootId
          && typeof child.className === "string"
          && child.className.includes("ms-auto")
        )) || rowChildren.find((child, idx) => idx > 0 && child.id !== codexPlusSidebarEnvRootId) || null;
        if (trailing) return { parent: topRow, before: trailing, header, mode: "topbar" };
      }
      return { parent: header, before: null, header, mode: "header" };
    };

    const ensureSwitcherMounted = (navRoot) => {
      const target = findMountTarget(navRoot);
      if (!target) return null;
      let root = document.getElementById(codexPlusSidebarEnvRootId);
      if (root && root.parentElement !== target.parent) {
        root.remove();
        root = null;
      }
      if (!root) {
        root = document.createElement("div");
        root.id = codexPlusSidebarEnvRootId;
        root.className = "codex-plus-env-root";
        root.setAttribute("data-codex-plus-ext", "sidebar-env-filter");
        root.setAttribute("data-mount", target.mode);
        attachUiEvents(root, () => root);
        if (target.before && target.before.parentElement === target.parent) {
          target.parent.insertBefore(root, target.before);
        } else {
          target.parent.appendChild(root);
        }
        lastRenderKey = "";
      } else {
        root.setAttribute("data-mount", target.mode);
      }
      syncEmptyBar(target.header);
      return root;
    };

    const renderSwitcher = (root, force = false) => {
      if (!root) return;
      // 设置刷新也不能打断组字。输入框被宿主重建时，旧节点可能收不到 compositionend。
      if (composingSearch?.isConnected === false) composingSearch = null;
      if (composingSearch) return;
      const key = JSON.stringify([
        currentEnv,
        menuOpen,
        hostQuery,
        showHiddenHosts,
        [...manualHiddenHosts].sort(),
        [...manualShownHosts].sort(),
        lastStats.totalProjects,
        lastStats.localProjects,
        lastStats.localThreads,
        lastStats.remoteProjects,
        lastStats.remoteThreads,
        lastStats.visibleProjects,
        lastStats.visibleThreads,
        lastStats.hosts.map((h) => [h.hostId, h.label, h.projectCount, h.threadCount, h.connected, h.state, h.autoConnect, h.failures]),
      ]);
      const prevPortal = document.getElementById(codexPlusSidebarEnvPortalId);
      const needsPortal = menuOpen && document.body?.appendChild && prevPortal?.parentElement !== document.body;
      if (!force && key === lastRenderKey && !needsPortal) {
        if (menuOpen && prevPortal) positionMenuPortal(root, prevPortal);
        return;
      }

      const activeEl = typeof document !== "undefined" ? document.activeElement : null;
      const wasSearchFocused = Boolean(
        activeEl
        && ((root.contains?.(activeEl) || prevPortal?.contains?.(activeEl)) && activeEl.matches?.("[data-codex-env-search]")),
      );
      const caretPos = wasSearchFocused ? activeEl.selectionStart : null;

      lastRenderKey = key;
      const rendered = renderSwitcherHtml();
      root.innerHTML = rendered.rootHtml;
      if (rendered.usePortal && menuOpen) {
        const portal = ensureMenuPortal();
        if (portal) {
          portal.innerHTML = rendered.menuInnerHtml;
          positionMenuPortal(root, portal);
        }
      } else {
        removeMenuPortal();
      }
      if (wasSearchFocused && menuOpen) focusSearchInput(root, caretPos);
    };

    const applyAll = (forceRender = false) => {
      if (disposed) return;
      const enabled = ctx.enhancementsEnabled !== false;
      if (!enabled) { removeSwitcher(); return; }
      installSidebarEnvStyle();
      syncDynamicFilterStyle(currentEnv);

      const navRoot = document.querySelector("[data-sidebar-navigation-root]");
      const scroll = navRoot?.querySelector("[data-app-action-sidebar-scroll]");
      if (!navRoot || !scroll) return;

      const knownHosts = knownRemoteHosts;
      const hostStats = new Map();
      const ensureHost = (hostId, label, meta = null) => {
        if (!hostId) return null;
        let entry = hostStats.get(hostId);
        if (!entry) {
          const state = meta?.state ?? null;
          entry = {
            hostId,
            label: codexPlusSidebarEnvShortHost(hostId, label) || hostId,
            connected: state === "connected",
            state,
            autoConnect: typeof meta?.autoConnect === "boolean" ? meta.autoConnect : true,
            failures: Number(meta?.failures) || 0,
            projectCount: 0,
            threadCount: 0,
          };
          hostStats.set(hostId, entry);
        } else {
          if (label && (!entry.label || entry.label === hostId)) {
            entry.label = codexPlusSidebarEnvShortHost(hostId, label) || entry.label;
          }
          if (meta) {
            if (meta.state != null) entry.state = meta.state;
            if (meta.state === "connected") entry.connected = true;
            if (typeof meta.autoConnect === "boolean") entry.autoConnect = meta.autoConnect;
            if (Number.isFinite(Number(meta.failures))) entry.failures = Number(meta.failures);
          }
        }
        return entry;
      };

      for (const [hostId, meta] of knownHosts.entries()) {
        if (typeof hostId === "string" && hostId.startsWith("remote-ssh")) {
          ensureHost(hostId, meta?.displayName, meta);
        }
      }

      let totalProjects = 0;
      let localProjects = 0;
      let localThreads = 0;
      let remoteProjects = 0;
      let remoteThreads = 0;
      let visibleProjects = 0;
      let visibleThreads = 0;
      const seenProjectIds = new Set();
      const hidden = new Set();
      const badges = new Map();

      // 1. 扫描「置顶」和「项目」里的所有项目容器。
      const projectNodes = scroll.querySelectorAll(
        '[data-sidebar-project-container-id]:not([data-sidebar-project-drop-zone]):not([data-sidebar-project-container-id="pinned"]):not([data-sidebar-project-container-id="chats"])',
      );
      projectNodes.forEach((node) => {
        const cid = node.getAttribute("data-sidebar-project-container-id") || "";
        const info = classifyCodexSidebarProject(node);
        const wrapper = node.closest("[data-sidebar-archive-key]") || node;
        const matched = codexPlusSidebarEnvMatches(currentEnv, info);

        if (!matched) hidden.add(wrapper);

        const labelTarget = node.querySelector("[data-app-action-sidebar-project-label]");
        if (labelTarget && info.kind === "remote" && !currentEnv.startsWith("host:")) {
          const label = hostStats.get(info.hostId)?.label || info.hostLabel;
          if (label) badges.set(labelTarget, label);
        }

        const dedupKey = cid || wrapper.getAttribute("data-sidebar-archive-key") || "";
        if (!dedupKey || !seenProjectIds.has(dedupKey)) {
          if (dedupKey) seenProjectIds.add(dedupKey);
          totalProjects += 1;
          if (info.kind === "local") localProjects += 1;
          else {
            remoteProjects += 1;
            if (info.hostId) {
              const hs = ensureHost(info.hostId, info.hostLabel, null);
              if (hs) hs.projectCount += 1;
            }
          }
          if (matched) visibleProjects += 1;
        }
      });

      // 2. 扫描「置顶」与「最近」里的独立会话行（不在项目容器内部的）。
      scroll.querySelectorAll("[data-app-action-sidebar-thread-row]").forEach((row) => {
        const parentContainer = row.closest("[data-sidebar-project-container-id]");
        const cid = parentContainer?.getAttribute("data-sidebar-project-container-id") || "";
        if (cid && cid !== "pinned" && cid !== "chats") return;
        const info = classifyCodexSidebarThread(row);
        const wrapper = row.closest("[data-sidebar-archive-key]") || row;
        const matched = codexPlusSidebarEnvMatches(currentEnv, info);
        if (matched) visibleThreads += 1;
        else hidden.add(wrapper);
        if (info.kind === "local") {
          localThreads += 1;
        } else {
          remoteThreads += 1;
          if (info.hostId) {
            const hs = ensureHost(info.hostId, info.hostLabel, null);
            if (hs) hs.threadCount += 1;
          }
        }
      });

      const activeHostId = currentEnv.startsWith("host:") ? currentEnv.slice(5) : "";
      const hosts = [...hostStats.values()].sort((a, b) => {
        const activeDiff = (b.hostId === activeHostId ? 1 : 0) - (a.hostId === activeHostId ? 1 : 0);
        if (activeDiff !== 0) return activeDiff;
        const scoreA = (a.projectCount > 0 || a.threadCount > 0 ? 100 : 0) + (a.connected ? 20 : (a.state === "connecting" ? 10 : 0));
        const scoreB = (b.projectCount > 0 || b.threadCount > 0 ? 100 : 0) + (b.connected ? 20 : (b.state === "connecting" ? 10 : 0));
        if (scoreA !== scoreB) return scoreB - scoreA;
        if (a.projectCount !== b.projectCount) return b.projectCount - a.projectCount;
        return a.label.localeCompare(b.label);
      });

      if (codexPlusSidebarEnvHostGone(currentEnv, knownHosts.size, hostStats)) {
        saveEnv("all");
        applyAll(true);
        return;
      }

      // 行移进项目或宿主复用外层节点时，旧标记不一定还在本轮扫描的 wrapper 上。
      for (const node of document.querySelectorAll("[data-codex-plus-env-hidden]")) {
        if (!hidden.has(node)) node.removeAttribute("data-codex-plus-env-hidden");
      }
      for (const node of hidden) {
        if (node.getAttribute("data-codex-plus-env-hidden") !== "true") node.setAttribute("data-codex-plus-env-hidden", "true");
      }
      for (const node of document.querySelectorAll("[data-codex-plus-env-badge]")) {
        if (!badges.has(node)) node.removeAttribute("data-codex-plus-env-badge");
      }
      for (const [node, label] of badges) {
        if (node.getAttribute("data-codex-plus-env-badge") !== label) node.setAttribute("data-codex-plus-env-badge", label);
      }

      lastStats = {
        totalProjects, localProjects, localThreads, remoteProjects, remoteThreads, visibleProjects, visibleThreads, hosts,
      };
      const root = ensureSwitcherMounted(navRoot);
      renderSwitcher(root, forceRender);
    };

    const onDocClick = (event) => {
      if (!menuOpen) return;
      const root = document.getElementById(codexPlusSidebarEnvRootId);
      const portal = document.getElementById(codexPlusSidebarEnvPortalId);
      if (typeof Node !== "undefined" && event.target instanceof Node) {
        if ((root && root.contains?.(event.target)) || (portal && portal.contains?.(event.target))) return;
      }
      closeMenu();
      renderSwitcher(root, true);
    };

    const onWindowResize = () => {
      if (!menuOpen) return;
      const root = document.getElementById(codexPlusSidebarEnvRootId);
      const portal = document.getElementById(codexPlusSidebarEnvPortalId);
      if (root && portal) positionMenuPortal(root, portal);
    };

    const onKeyDown = (event) => {
      if (event.key === "Escape" && menuOpen) {
        event.stopPropagation();
        closeMenu();
        renderSwitcher(document.getElementById(codexPlusSidebarEnvRootId), true);
      }
    };

    const onConnectionsUpdate = (snapshot) => {
      if (disposed) return;
      syncKnownRemoteHosts(snapshot);
      applyAll(false);
    };

    document.addEventListener("click", onDocClick, true);
    document.addEventListener("keydown", onKeyDown, true);
    if (typeof window !== "undefined") window.addEventListener?.("resize", onWindowResize);
    const unsubscribeConnections = ctx.connections.subscribe(onConnectionsUpdate);

    const unsubscribeScan = ctx.onScan(() => applyAll(false));
    const unsubscribeLoaded = ctx.on("settings/loaded", () => applyAll(true));
    const unsubscribeChanged = ctx.on("settings/changed", () => applyAll(true));
    ctx.effect(() => () => {
      disposed = true;
      document.removeEventListener("click", onDocClick, true);
      document.removeEventListener("keydown", onKeyDown, true);
      if (typeof window !== "undefined") window.removeEventListener?.("resize", onWindowResize);
      unsubscribeConnections?.();
      unsubscribeScan?.();
      unsubscribeLoaded?.();
      unsubscribeChanged?.();
      sidebarEnvStyle?.remove();
      sidebarEnvStyle = null;
      removeSwitcher();
    });

    applyAll(true);
  }
codexPlus.extension((ctx) => {
  codexPlusSidebarEnvFilterExtension(ctx);
});
