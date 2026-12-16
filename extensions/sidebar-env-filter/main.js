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
      /* ── Codex 左侧栏环境切换器（方案 A 卡片 + 远程服务器下拉列表）── */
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
        border: 1px solid var(--codex-plus-border-subtle);
        background: var(--codex-plus-bg-secondary);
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
      .codex-plus-env-menu * {
        box-sizing: border-box;
      }
      .codex-plus-env-root {
        position: relative;
        margin-top: 6px;
        padding-bottom: 6px;
        border-bottom: 1px solid var(--codex-plus-border-subtle);
        font-family: inherit;
        color: var(--codex-plus-text);
      }
      .codex-plus-env-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        margin-bottom: 5px;
        padding: 0 2px;
      }
      .codex-plus-env-heading-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        min-width: 0;
        padding: 2px 4px;
        margin-left: -4px;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--codex-plus-text-secondary);
        font: inherit;
        font-size: 11.5px;
        font-weight: 500;
        cursor: pointer;
        transition: background-color .12s, color .12s;
      }
      .codex-plus-env-heading-btn:hover {
        background: var(--codex-plus-bg-hover);
        color: var(--codex-plus-text);
      }
      .codex-plus-env-heading-caret {
        flex-shrink: 0;
        transition: transform .15s ease;
      }
      .codex-plus-env-heading-btn[aria-expanded="false"] .codex-plus-env-heading-caret {
        transform: rotate(-90deg);
      }
      .codex-plus-env-heading-stat {
        font-variant-numeric: tabular-nums;
        opacity: .85;
      }
      .codex-plus-env-actions {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        flex-shrink: 0;
      }
      .codex-plus-env-icon-btn {
        width: 24px;
        height: 24px;
        padding: 0;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--codex-plus-text-secondary);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background-color .12s, color .12s;
      }
      .codex-plus-env-icon-btn:hover {
        background: var(--codex-plus-bg-hover);
        color: var(--codex-plus-text);
      }
      .codex-plus-env-icon-btn[data-active="true"] {
        background: color-mix(in srgb, var(--codex-plus-switch-on) 15%, transparent);
        color: var(--codex-plus-switch-on);
      }
      .codex-plus-env-cards {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .codex-plus-env-card {
        width: 100%;
        padding: 6px 8px;
        border: 1px solid transparent;
        border-radius: var(--codex-plus-control-radius, 10px);
        background: transparent;
        color: var(--codex-plus-text);
        font: inherit;
        text-align: left;
        display: flex;
        align-items: center;
        gap: 8px;
        cursor: pointer;
        transition: background-color .12s, border-color .12s;
      }
      .codex-plus-env-card:hover {
        background: var(--codex-plus-bg-hover);
      }
      .codex-plus-env-card[data-active="true"] {
        background: var(--codex-plus-settings-card-bg, var(--codex-plus-bg-selected));
        border-color: color-mix(in srgb, var(--codex-plus-switch-on) 48%, var(--codex-plus-border));
      }
      .codex-plus-env-card[data-open="true"] {
        background: var(--codex-plus-bg-hover);
        border-color: var(--codex-plus-border);
      }
      .codex-plus-env-avatar {
        position: relative;
        width: 28px;
        height: 28px;
        border-radius: 8px;
        border: 1px solid var(--codex-plus-border-subtle);
        background: var(--codex-plus-bg-secondary);
        color: var(--codex-plus-text-secondary);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .codex-plus-env-card[data-active="true"] .codex-plus-env-avatar {
        color: var(--codex-plus-text);
        border-color: var(--codex-plus-border);
      }
      .codex-plus-env-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        flex-shrink: 0;
        background: var(--codex-plus-text-tertiary);
      }
      .codex-plus-env-avatar .codex-plus-env-dot {
        position: absolute;
        right: -2px;
        bottom: -2px;
        width: 9px;
        height: 9px;
        border: 2px solid var(--codex-plus-bg-primary, var(--codex-plus-bg-elevated));
      }
      .codex-plus-env-dot[data-status="online"] { background: var(--codex-plus-success); }
      .codex-plus-env-dot[data-status="connecting"] { background: var(--codex-plus-warning, #f59e0b); }
      .codex-plus-env-dot[data-status="error"] { background: var(--codex-plus-danger, #ef4444); }
      .codex-plus-env-card-body {
        min-width: 0;
        flex: 1 1 auto;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .codex-plus-env-card-top {
        display: flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
      }
      .codex-plus-env-card-title {
        font-size: 12.5px;
        font-weight: 550;
        line-height: 1.25;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .codex-plus-env-card-sub {
        font-size: 11px;
        line-height: 1.25;
        color: var(--codex-plus-text-secondary);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      .codex-plus-env-pill {
        flex-shrink: 0;
        padding: 1px 5px;
        border-radius: 999px;
        font-size: 10.5px;
        font-weight: 500;
        line-height: 1.3;
        background: var(--codex-plus-bg-secondary);
        color: var(--codex-plus-text-secondary);
      }
      .codex-plus-env-pill[data-tone="danger"] {
        background: var(--codex-plus-danger-bg, rgba(239, 68, 68, .14));
        color: var(--codex-plus-danger, #ef4444);
      }
      .codex-plus-env-pill[data-tone="warn"] {
        background: color-mix(in srgb, var(--codex-plus-warning, #f59e0b) 16%, transparent);
        color: var(--codex-plus-warning, #d97706);
      }
      .codex-plus-env-caret {
        flex-shrink: 0;
        color: var(--codex-plus-text-secondary);
        transition: transform .15s ease;
      }
      .codex-plus-env-card[data-open="true"] .codex-plus-env-caret {
        transform: rotate(180deg);
      }
      .codex-plus-env-collapsed-bar {
        width: 100%;
        height: 30px;
        padding: 0 9px;
        border: 1px solid var(--codex-plus-settings-card-border, var(--codex-plus-border));
        border-radius: var(--codex-plus-control-radius, 8px);
        background: var(--codex-plus-settings-card-bg, var(--codex-plus-bg-secondary));
        color: var(--codex-plus-text);
        font: inherit;
        font-size: 12px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        cursor: pointer;
        transition: background-color .12s, border-color .12s;
      }
      .codex-plus-env-collapsed-bar:hover {
        background: var(--codex-plus-bg-hover);
      }
      .codex-plus-env-collapsed-left {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
      }
      .codex-plus-env-collapsed-name {
        font-weight: 550;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .codex-plus-env-collapsed-count {
        flex-shrink: 0;
        font-size: 11px;
        color: var(--codex-plus-text-secondary);
        font-variant-numeric: tabular-nums;
      }
      .codex-plus-env-empty-bar {
        margin-top: 6px;
        padding: 5px 8px;
        border-radius: 8px;
        border: 1px solid var(--codex-plus-border-subtle);
        background: var(--codex-plus-bg-secondary);
        color: var(--codex-plus-text-secondary);
        font-size: 11.5px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .codex-plus-env-empty-actions {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      .codex-plus-env-inline-link {
        border: 0;
        background: transparent;
        color: var(--codex-plus-switch-on);
        font: inherit;
        font-size: 11.5px;
        font-weight: 500;
        cursor: pointer;
        padding: 0;
        flex-shrink: 0;
      }
      .codex-plus-env-inline-link:hover { text-decoration: underline; }
      .codex-plus-env-menu {
        position: fixed;
        z-index: 2147483200;
        padding: 6px;
        border: 1px solid var(--codex-plus-border);
        border-radius: 12px;
        background: var(--codex-plus-bg-elevated);
        color: var(--codex-plus-text);
        font-family: inherit;
        box-shadow: var(--ui-menu-shadow, var(--shadow-300, 0 14px 36px rgba(0, 0, 0, .24)));
        display: flex;
        flex-direction: column;
        gap: 4px;
        overflow: hidden;
        -webkit-app-region: no-drag;
      }
      .codex-plus-env-menu[data-inline="true"] {
        position: absolute;
        left: 0;
        right: 0;
        top: calc(100% + 4px);
      }
      .codex-plus-env-search {
        width: 100%;
        height: 28px;
        padding: 0 8px;
        border: 1px solid var(--codex-plus-border);
        border-radius: 8px;
        background: var(--codex-plus-bg-primary);
        color: var(--codex-plus-text);
        font: inherit;
        font-size: 12px;
      }
      .codex-plus-env-search:focus {
        border-color: var(--codex-plus-switch-on);
        outline: none;
      }
      .codex-plus-env-quick-row {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 4px;
      }
      .codex-plus-env-quick-btn {
        padding: 5px 6px;
        border: 1px solid var(--codex-plus-border-subtle);
        border-radius: 8px;
        background: var(--codex-plus-bg-secondary);
        color: var(--codex-plus-text);
        font: inherit;
        font-size: 11px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 3px;
        cursor: pointer;
        transition: background-color .12s, border-color .12s;
      }
      .codex-plus-env-quick-btn:hover { background: var(--codex-plus-bg-hover); }
      .codex-plus-env-quick-btn[data-active="true"] {
        border-color: color-mix(in srgb, var(--codex-plus-switch-on) 55%, var(--codex-plus-border));
        background: color-mix(in srgb, var(--codex-plus-switch-on) 12%, var(--codex-plus-bg-secondary));
        font-weight: 550;
      }
      .codex-plus-env-sep {
        height: 1px;
        margin: 2px 2px;
        background: var(--codex-plus-border-subtle);
      }
      .codex-plus-env-menu-heading {
        padding: 1px 4px;
        font-size: 11px;
        color: var(--codex-plus-text-secondary);
        display: flex;
        align-items: center;
        justify-content: space-between;
      }
      .codex-plus-env-host-scroll {
        flex: 1 1 auto;
        min-height: 0;
        max-height: 264px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .codex-plus-env-host-item {
        position: relative;
        display: flex;
        align-items: center;
        gap: 4px;
        border-radius: 9px;
      }
      .codex-plus-env-host-item[data-hidden-item="true"] {
        opacity: .74;
      }
      .codex-plus-env-host-item:hover {
        background: var(--codex-plus-bg-hover);
      }
      .codex-plus-env-host-item[data-active="true"] {
        background: var(--codex-plus-bg-selected);
      }
      .codex-plus-env-host-pick {
        flex: 1 1 auto;
        min-width: 0;
        padding: 6px 6px 6px 7px;
        border: 0;
        border-radius: 9px;
        background: transparent;
        color: var(--codex-plus-text);
        font: inherit;
        text-align: left;
        display: flex;
        align-items: center;
        gap: 8px;
        cursor: pointer;
      }
      .codex-plus-env-host-item .codex-plus-env-avatar {
        width: 26px;
        height: 26px;
        border-radius: 7px;
      }
      .codex-plus-env-host-right {
        display: inline-flex;
        align-items: center;
        gap: 2px;
        padding-right: 4px;
        flex-shrink: 0;
      }
      .codex-plus-env-check {
        color: var(--codex-plus-switch-on);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 18px;
      }
      .codex-plus-env-hide-btn {
        width: 22px;
        height: 22px;
        padding: 0;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--codex-plus-text-secondary);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        opacity: 0;
        transition: opacity .12s, background-color .12s, color .12s;
      }
      .codex-plus-env-host-item:hover .codex-plus-env-hide-btn,
      .codex-plus-env-host-item:focus-within .codex-plus-env-hide-btn,
      .codex-plus-env-host-item[data-hidden-item="true"] .codex-plus-env-hide-btn {
        opacity: 1;
      }
      .codex-plus-env-hide-btn:hover {
        background: var(--codex-plus-bg-secondary);
        color: var(--codex-plus-text);
      }
      .codex-plus-env-menu-empty {
        padding: 12px 8px;
        text-align: center;
        font-size: 12px;
        color: var(--codex-plus-text-secondary);
      }
      .codex-plus-env-more-btn,
      .codex-plus-env-footer-btn {
        width: 100%;
        padding: 6px 8px;
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: var(--codex-plus-text-secondary);
        font: inherit;
        font-size: 11.5px;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
      }
      .codex-plus-env-more-btn {
        justify-content: flex-start;
        padding-left: 6px;
      }
      .codex-plus-env-more-btn:hover,
      .codex-plus-env-footer-btn:hover {
        background: var(--codex-plus-bg-hover);
        color: var(--codex-plus-text);
      }
  `;
  document.documentElement.appendChild(sidebarEnvStyle);
  sidebarEnvStyle.isConnected = true;
}

  // Codex 左侧边栏顶部环境切换器（方案 A 卡片风格 + 远程服务器可搜索下拉列表）：
  // 顶部常驻「本机」卡片与「远程服务器」下拉卡，按「全部 / 仅本机 / 全部远程 / 指定 SSH 服务器」
  // 联动过滤侧栏里的「置顶」「项目」「最近」，并在合并视图下给远程项目加上轻量主机标识。
  // 仅通过自定义 data 属性隐藏节点与显示角标，不删除或改写 Codex 原生 React 节点。

  const codexPlusSidebarEnvRootId = "codex-plus-sidebar-env-switcher";
  const codexPlusSidebarEnvPortalId = "codex-plus-sidebar-env-menu-portal";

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
      return { dot: "online", text: "已连接", badge: null };
    }
    if (state === "connecting") {
      return { dot: "connecting", text: "连接中…", badge: null };
    }
    if (state === "error") {
      return {
        dot: "error",
        text: "连接异常",
        badge: { text: failures > 0 ? `失败 ×${failures}` : "异常", tone: "danger" },
      };
    }
    if (autoConnect === false) {
      return {
        dot: "offline",
        text: "未连接",
        badge: failures > 0 ? { text: "已暂停", tone: "warn" } : null,
      };
    }
    return {
      dot: "offline",
      text: "未连接",
      badge: failures > 0 ? { text: `失败 ×${failures}`, tone: "warn" } : null,
    };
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
    // 没有任何常驻可见主机且并非全部被手动隐藏时，避免下拉默认呈现空白。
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
    if (kind === "local") {
      return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8"/><path d="M12 16v4"/></svg>';
    }
    if (kind === "remote") {
      return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><circle cx="7" cy="7.5" r="1" fill="currentColor"/><circle cx="7" cy="16.5" r="1" fill="currentColor"/></svg>';
    }
    if (kind === "search") {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
    }
    if (kind === "plus") {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14"/><path d="M5 12h14"/></svg>';
    }
    if (kind === "grid") {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
    }
    if (kind === "caret") {
      return '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>';
    }
    if (kind === "check") {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M20 6 9 17l-5-5"/></svg>';
    }
    if (kind === "eye") {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>';
    }
    if (kind === "eye-off") {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>';
    }
    return '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85"><circle cx="12" cy="12" r="8"/><path d="M4 12h16"/><path d="M12 4a12 12 0 0 1 0 16"/><path d="M12 4a12 12 0 0 0 0 16"/></svg>';
  }

  function codexPlusSidebarEnvFilterExtension(ctx) {
    let disposed = false;
    let menuOpen = false;
    let forceSearchInput = false;
    let isComposingSearch = false;
    let hostQuery = "";
    let showHiddenHosts = false;
    let collapsed = Boolean(ctx.storage.get("collapsed", false));
    let manualHiddenHosts = normalizeCodexPlusSidebarHostIdSet(ctx.storage.get("hiddenHosts", []));
    let manualShownHosts = normalizeCodexPlusSidebarHostIdSet(ctx.storage.get("shownHosts", []));
    let currentEnv = normalizeCodexPlusSidebarEnv(ctx.storage.get("filter", "all"));
    let knownRemoteHosts = new Map();
    let lastStats = {
      totalProjects: 0,
      localProjects: 0,
      localThreads: 0,
      remoteProjects: 0,
      visibleProjects: 0,
      visibleThreads: 0,
      hosts: [],
    };
    let lastRenderKey = "";

    const saveEnv = (next) => {
      currentEnv = normalizeCodexPlusSidebarEnv(next);
      ctx.storage.set("filter", currentEnv);
    };

    const saveCollapsed = (next) => {
      collapsed = Boolean(next);
      ctx.storage.set("collapsed", collapsed);
    };

    const saveHiddenPrefs = () => {
      ctx.storage.set("hiddenHosts", [...manualHiddenHosts]);
      ctx.storage.set("shownHosts", [...manualShownHosts]);
    };

    const closeMenu = () => {
      menuOpen = false;
      forceSearchInput = false;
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

    const removeSwitcher = () => {
      removeMenuPortal();
      document.getElementById(codexPlusSidebarEnvRootId)?.remove();
      clearDomMarkers();
      lastRenderKey = "";
    };

    const formatCountSummary = (projects, threads, fallbackText) => {
      if (projects > 0) return `${projects} 个项目`;
      if (threads > 0) return `${threads} 条对话`;
      return fallbackText;
    };

    const renderHostSubtext = (host, status) => {
      const countText = host.projectCount > 0
        ? `${host.projectCount} 个项目`
        : (host.threadCount > 0 ? `${host.threadCount} 条对话` : "暂无项目");
      return `${status.text} · ${countText}`;
    };

    const renderSwitcherHtml = () => {
      const activeHostId = currentEnv.startsWith("host:") ? currentEnv.slice(5) : "";
      const allHosts = lastStats.hosts;
      const activeHost = activeHostId ? allHosts.find((h) => h.hostId === activeHostId) : null;
      const { visibleHosts, hiddenHosts } = partitionCodexSidebarHosts(allHosts, {
        activeHostId,
        manualHidden: manualHiddenHosts,
        manualShown: manualShownHosts,
      });

      const onlineAllCount = allHosts.filter((h) => h.connected).length;
      const headerStat = allHosts.length ? `${onlineAllCount} / ${allHosts.length}` : "仅本机";
      const headerTooltip = allHosts.length
        ? `远程在线 ${onlineAllCount} / ${allHosts.length} 台${hiddenHosts.length ? `（已收纳 ${hiddenHosts.length} 台）` : ""}`
        : "当前仅本机环境";

      const localSub = formatCountSummary(lastStats.localProjects, lastStats.localThreads, "本地工作区");

      // 卡片 2（远程服务器下拉触发卡）展示态
      let remoteTitle = "远程服务器";
      let remoteSub = allHosts.length
        ? `${onlineAllCount} / ${allHosts.length} 在线 · ${lastStats.remoteProjects} 个项目`
        : "暂无已配置 SSH 服务器";
      let remoteDot = onlineAllCount > 0 ? "online" : "offline";
      let remoteBadge = null;

      if (currentEnv === "remote") {
        remoteTitle = "全部远程";
        remoteSub = `${onlineAllCount} / ${allHosts.length} 在线 · ${lastStats.remoteProjects} 个项目`;
      } else if (activeHostId) {
        const status = describeCodexSidebarHostStatus(activeHost || { connected: false, state: null, failures: 0 });
        remoteTitle = activeHost?.label || codexPlusSidebarEnvShortHost(activeHostId, "") || activeHostId;
        remoteSub = activeHost ? renderHostSubtext(activeHost, status) : status.text;
        remoteDot = status.dot;
        remoteBadge = status.badge;
      }

      const isRemoteActive = currentEnv === "remote" || Boolean(activeHostId);

      // 折叠态单行摘要
      let collapsedBody = "";
      if (collapsed) {
        let curName = "全部环境";
        let curDot = "online";
        let curCount = `${lastStats.totalProjects} 个项目`;
        if (currentEnv === "local") {
          curName = "本机";
          curCount = localSub;
        } else if (currentEnv === "remote") {
          curName = "全部远程";
          curDot = onlineAllCount > 0 ? "online" : "offline";
          curCount = `${lastStats.remoteProjects} 个项目`;
        } else if (activeHostId) {
          curName = remoteTitle;
          curDot = remoteDot;
          curCount = activeHost ? formatCountSummary(activeHost.projectCount, activeHost.threadCount, "0 个项目") : "0 个项目";
        }
        collapsedBody = `
          <button type="button" class="codex-plus-env-collapsed-bar" data-codex-env-toggle="true" aria-expanded="${String(menuOpen)}" aria-haspopup="menu">
            <span class="codex-plus-env-collapsed-left">
              <span class="codex-plus-env-dot" data-status="${curDot}"></span>
              <span class="codex-plus-env-collapsed-name">${escapeHtml(curName)}</span>
            </span>
            <span class="codex-plus-env-collapsed-left">
              <span class="codex-plus-env-collapsed-count">${escapeHtml(curCount)}</span>
              <span class="codex-plus-env-caret">${codexPlusSidebarEnvExtensionIcon("caret")}</span>
            </span>
          </button>`;
      }

      const cardsHtml = collapsed ? collapsedBody : `
        <div class="codex-plus-env-cards">
          <button type="button" class="codex-plus-env-card" data-codex-env-pick="local" data-active="${String(currentEnv === "local")}">
            <span class="codex-plus-env-avatar">
              ${codexPlusSidebarEnvExtensionIcon("local")}
              <span class="codex-plus-env-dot" data-status="online"></span>
            </span>
            <span class="codex-plus-env-card-body">
              <span class="codex-plus-env-card-top">
                <span class="codex-plus-env-card-title">本机</span>
              </span>
              <span class="codex-plus-env-card-sub">${escapeHtml(localSub)}</span>
            </span>
          </button>

          <button type="button" class="codex-plus-env-card" data-codex-env-toggle="true" data-active="${String(isRemoteActive)}" data-open="${String(menuOpen)}" aria-expanded="${String(menuOpen)}" aria-haspopup="menu">
            <span class="codex-plus-env-avatar">
              ${codexPlusSidebarEnvExtensionIcon("remote")}
              <span class="codex-plus-env-dot" data-status="${remoteDot}"></span>
            </span>
            <span class="codex-plus-env-card-body">
              <span class="codex-plus-env-card-top">
                <span class="codex-plus-env-card-title">${escapeHtml(remoteTitle)}</span>
                ${remoteBadge ? `<span class="codex-plus-env-pill" data-tone="${remoteBadge.tone}">${escapeHtml(remoteBadge.text)}</span>` : ""}
              </span>
              <span class="codex-plus-env-card-sub">${escapeHtml(remoteSub)}</span>
            </span>
            <span class="codex-plus-env-caret">${codexPlusSidebarEnvExtensionIcon("caret")}</span>
          </button>
        </div>`;

      const emptyHint = currentEnv !== "all" && lastStats.visibleProjects === 0 && lastStats.visibleThreads === 0
        ? `
          <div class="codex-plus-env-empty-bar">
            <span>当前环境暂无已显示项目</span>
            <span class="codex-plus-env-empty-actions">
              ${activeHostId && !activeHost?.connected ? `<button type="button" class="codex-plus-env-inline-link" data-codex-env-open-manager="true">连接设置</button>` : ""}
              <button type="button" class="codex-plus-env-inline-link" data-codex-env-pick="all">看全部</button>
            </span>
          </div>`
        : "";

      const menuInnerHtml = menuOpen ? renderMenuInnerHtml({
        allHosts, visibleHosts, hiddenHosts, onlineAllCount,
      }) : "";

      const usePortal = Boolean(document.body && typeof document.body.appendChild === "function");

      return {
        rootHtml: `
        <div class="codex-plus-env-header">
          <button type="button" class="codex-plus-env-heading-btn" data-codex-env-collapse="true" aria-expanded="${String(!collapsed)}" title="${escapeHtml(headerTooltip)}">
            <span class="codex-plus-env-heading-caret">${codexPlusSidebarEnvExtensionIcon("caret")}</span>
            <span>服务器</span>
            <span class="codex-plus-env-heading-stat">${headerStat}</span>
          </button>
          <div class="codex-plus-env-actions">
            <button type="button" class="codex-plus-env-icon-btn" data-codex-env-search-open="true" data-active="${String(menuOpen && (forceSearchInput || Boolean(hostQuery)))}" title="搜索远程服务器" aria-label="搜索远程服务器">
              ${codexPlusSidebarEnvExtensionIcon("search")}
            </button>
            <button type="button" class="codex-plus-env-icon-btn" data-codex-env-open-manager="true" title="管理 / 添加 SSH 服务器" aria-label="管理或添加 SSH 服务器">
              ${codexPlusSidebarEnvExtensionIcon("plus")}
            </button>
            <button type="button" class="codex-plus-env-icon-btn" data-codex-env-pick="all" data-active="${String(currentEnv === "all")}" title="显示全部环境（本机 + 全部远程）" aria-label="显示全部环境">
              ${codexPlusSidebarEnvExtensionIcon("grid")}
            </button>
          </div>
        </div>
        ${cardsHtml}
        ${emptyHint}
        ${!usePortal && menuOpen ? `<div class="codex-plus-env-menu" data-inline="true" role="menu" aria-label="选择远程服务器">${menuInnerHtml}</div>` : ""}`,
        menuInnerHtml,
        usePortal,
      };
    };

    const renderMenuInnerHtml = ({ allHosts, visibleHosts, hiddenHosts, onlineAllCount }) => {
      const q = hostQuery.trim().toLowerCase();
      const hiddenSet = new Set(hiddenHosts.map((h) => h.hostId));
      const showSearch = forceSearchInput || allHosts.length > 3 || Boolean(q);
      const listHosts = q
        ? allHosts.filter((h) => `${h.label} ${h.hostId}`.toLowerCase().includes(q))
        : (showHiddenHosts ? [...visibleHosts, ...hiddenHosts] : visibleHosts);

      const renderHostRow = (host) => {
        const val = `host:${host.hostId}`;
        const isSelected = currentEnv === val;
        const isHiddenRow = hiddenSet.has(host.hostId);
        const status = describeCodexSidebarHostStatus(host);
        const subText = renderHostSubtext(host, status);
        return `
          <div class="codex-plus-env-host-item" data-active="${String(isSelected)}" data-hidden-item="${String(isHiddenRow)}">
            <button type="button" class="codex-plus-env-host-pick" data-codex-env-pick="${escapeHtml(val)}">
              <span class="codex-plus-env-avatar">
                ${codexPlusSidebarEnvExtensionIcon("remote")}
                <span class="codex-plus-env-dot" data-status="${status.dot}"></span>
              </span>
              <span class="codex-plus-env-card-body">
                <span class="codex-plus-env-card-top">
                  <span class="codex-plus-env-card-title">${escapeHtml(host.label)}</span>
                  ${status.badge ? `<span class="codex-plus-env-pill" data-tone="${status.badge.tone}">${escapeHtml(status.badge.text)}</span>` : ""}
                </span>
                <span class="codex-plus-env-card-sub">${escapeHtml(subText)}</span>
              </span>
            </button>
            <span class="codex-plus-env-host-right">
              ${isSelected ? `<span class="codex-plus-env-check" aria-hidden="true">${codexPlusSidebarEnvExtensionIcon("check")}</span>` : ""}
              <button type="button" class="codex-plus-env-hide-btn" data-codex-env-hide="${escapeHtml(host.hostId)}" data-currently-hidden="${String(isHiddenRow)}" title="${isHiddenRow ? "取消隐藏这台服务器" : "隐藏这台服务器"}" aria-label="${isHiddenRow ? "取消隐藏服务器" : "隐藏服务器"}">
                ${codexPlusSidebarEnvExtensionIcon(isHiddenRow ? "eye" : "eye-off")}
              </button>
            </span>
          </div>`;
      };

      return `
        ${showSearch ? `<input type="search" class="codex-plus-env-search" data-codex-env-search="true" value="${escapeHtml(hostQuery)}" placeholder="搜索服务器名称或主机 ID…" aria-label="搜索远程服务器" />` : ""}
        <div class="codex-plus-env-quick-row">
          <button type="button" class="codex-plus-env-quick-btn" data-active="${String(currentEnv === "all")}" data-codex-env-pick="all">
            <span>全部</span>
            <span>${lastStats.totalProjects}</span>
          </button>
          <button type="button" class="codex-plus-env-quick-btn" data-active="${String(currentEnv === "local")}" data-codex-env-pick="local">
            <span>本机</span>
            <span>${lastStats.localProjects}</span>
          </button>
          <button type="button" class="codex-plus-env-quick-btn" data-active="${String(currentEnv === "remote")}" data-codex-env-pick="remote">
            <span>全部远程</span>
            <span>${lastStats.remoteProjects}</span>
          </button>
        </div>
        <div class="codex-plus-env-sep"></div>
        <div class="codex-plus-env-menu-heading">
          <span>远程 SSH 服务器（${allHosts.length}）</span>
          <span>${onlineAllCount} 在线</span>
        </div>
        <div class="codex-plus-env-host-scroll">
          ${listHosts.length ? listHosts.map(renderHostRow).join("") : `<div class="codex-plus-env-menu-empty">${!allHosts.length ? "尚未添加远程 SSH 服务器" : (q ? "没有匹配的服务器" : "全部服务器已收纳在下方")}</div>`}
        </div>
        ${!q && hiddenHosts.length > 0 ? `
          <button type="button" class="codex-plus-env-more-btn" data-codex-env-toggle-hidden="true">
            ${showHiddenHosts ? `收起已隐藏的 ${hiddenHosts.length} 台` : `已隐藏 ${hiddenHosts.length} 台`}
          </button>` : ""}
        <div class="codex-plus-env-sep"></div>
        <button type="button" class="codex-plus-env-footer-btn" data-codex-env-open-manager="true">
          ${codexPlusSidebarEnvExtensionIcon("plus")}
          <span>管理 / 添加 SSH 服务器</span>
        </button>`;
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
      const anchor = root.querySelector?.('[data-codex-env-toggle="true"]') || root;
      const rect = anchor.getBoundingClientRect?.();
      if (!rect || (rect.width === 0 && rect.height === 0)) return;
      const vw = typeof window !== "undefined" && window.innerWidth ? window.innerWidth : 1200;
      const vh = typeof window !== "undefined" && window.innerHeight ? window.innerHeight : 800;
      const width = Math.max(220, Math.min(Math.round(rect.width), vw - 16));
      const left = Math.max(8, Math.min(Math.round(rect.left), vw - width - 8));
      const top = Math.max(8, Math.min(Math.round(rect.bottom + 4), Math.max(8, vh - 180)));
      const maxHeight = Math.max(180, vh - top - 14);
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

        if (target.closest("[data-codex-env-collapse]")) {
          event.preventDefault();
          event.stopPropagation();
          saveCollapsed(!collapsed);
          if (collapsed) closeMenu();
          renderSwitcher(root, true);
          return;
        }

        if (target.closest("[data-codex-env-search-open]")) {
          event.preventDefault();
          event.stopPropagation();
          if (collapsed) saveCollapsed(false);
          if (menuOpen && forceSearchInput && !hostQuery) {
            closeMenu();
            renderSwitcher(root, true);
          } else {
            menuOpen = true;
            forceSearchInput = true;
            renderSwitcher(root, true);
            focusSearchInput(root);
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
        if (target?.matches?.("[data-codex-env-search]")) isComposingSearch = true;
      });
      el.addEventListener("input", (event) => {
        if (!event.isComposing && !isComposingSearch) onSearchInput(event);
      });
      el.addEventListener("compositionend", (event) => {
        isComposingSearch = false;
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
        portal.setAttribute("aria-label", "选择远程服务器");
        portal.setAttribute("data-codex-plus-ext", "sidebar-env-filter");
        attachUiEvents(portal, () => document.getElementById(codexPlusSidebarEnvRootId));
        document.body.appendChild(portal);
      }
      return portal;
    };

    const ensureSwitcherMounted = (navRoot) => {
      const nav = navRoot.querySelector("nav");
      const header = nav?.firstElementChild;
      if (!header) return null;
      let root = document.getElementById(codexPlusSidebarEnvRootId);
      if (root && root.parentElement !== header) {
        root.remove();
        root = null;
      }
      if (!root) {
        root = document.createElement("div");
        root.id = codexPlusSidebarEnvRootId;
        root.className = "codex-plus-env-root";
        root.setAttribute("data-codex-plus-ext", "sidebar-env-filter");
        attachUiEvents(root, () => root);
        header.appendChild(root);
        lastRenderKey = "";
      }
      return root;
    };

    const renderSwitcher = (root, force = false) => {
      if (!root) return;
      if (isComposingSearch && !force) return;
      const key = JSON.stringify([
        currentEnv,
        collapsed,
        menuOpen,
        forceSearchInput,
        hostQuery,
        showHiddenHosts,
        [...manualHiddenHosts].sort(),
        [...manualShownHosts].sort(),
        lastStats.totalProjects,
        lastStats.localProjects,
        lastStats.localThreads,
        lastStats.remoteProjects,
        lastStats.visibleProjects,
        lastStats.visibleThreads,
        lastStats.hosts.map((h) => [h.hostId, h.projectCount, h.threadCount, h.connected, h.state, h.autoConnect, h.failures]),
      ]);
      if (!force && key === lastRenderKey) {
        if (menuOpen) {
          const existingPortal = document.getElementById(codexPlusSidebarEnvPortalId);
          if (existingPortal) positionMenuPortal(root, existingPortal);
        }
        return;
      }

      const activeEl = typeof document !== "undefined" ? document.activeElement : null;
      const prevPortal = document.getElementById(codexPlusSidebarEnvPortalId);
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
      let visibleProjects = 0;
      let visibleThreads = 0;
      const seenProjectIds = new Set();

      // 1. 扫描「置顶」和「项目」里的所有项目容器。
      const projectNodes = scroll.querySelectorAll(
        '[data-sidebar-project-container-id]:not([data-sidebar-project-drop-zone]):not([data-sidebar-project-container-id="pinned"]):not([data-sidebar-project-container-id="chats"])',
      );
      projectNodes.forEach((node) => {
        const cid = node.getAttribute("data-sidebar-project-container-id") || "";
        const info = classifyCodexSidebarProject(node);
        const wrapper = node.closest("[data-sidebar-archive-key]") || node;
        const matched = codexPlusSidebarEnvMatches(currentEnv, info);

        if (matched) wrapper.removeAttribute("data-codex-plus-env-hidden");
        else wrapper.setAttribute("data-codex-plus-env-hidden", "true");

        // 全部/全部远程模式下，给远程项目行打上轻量纯 CSS 主机标识，不插额外子元素以免干扰 React。
        const labelTarget = node.querySelector("[data-app-action-sidebar-project-label]");
        if (labelTarget) {
          if (info.kind === "remote" && !currentEnv.startsWith("host:") && info.hostLabel) {
            if (labelTarget.getAttribute("data-codex-plus-env-badge") !== info.hostLabel) {
              labelTarget.setAttribute("data-codex-plus-env-badge", info.hostLabel);
            }
          } else if (labelTarget.hasAttribute("data-codex-plus-env-badge")) {
            labelTarget.removeAttribute("data-codex-plus-env-badge");
          }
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
        if (matched) {
          wrapper.removeAttribute("data-codex-plus-env-hidden");
          visibleThreads += 1;
        } else {
          wrapper.setAttribute("data-codex-plus-env-hidden", "true");
        }
        if (info.kind === "local") {
          localThreads += 1;
        } else if (info.hostId) {
          const hs = ensureHost(info.hostId, info.hostLabel, null);
          if (hs) hs.threadCount += 1;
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

      // 记住的服务器已被删除：回到「全部」，不让侧栏一直空着。
      if (codexPlusSidebarEnvHostGone(currentEnv, knownHosts.size, hostStats)) {
        saveEnv("all");
        applyAll(true);
        return;
      }

      lastStats = { totalProjects, localProjects, localThreads, remoteProjects, visibleProjects, visibleThreads, hosts };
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
        // 这一下 Esc 只用来关菜单，不再传给 Codex 触发它自己的 Esc 行为。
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
