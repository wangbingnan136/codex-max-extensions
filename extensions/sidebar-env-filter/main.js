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
      /* ── Codex 左侧栏环境切换器（84-sidebar-env-filter.js）── */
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
      .codex-plus-env-root {
        position: relative;
        margin-top: 4px;
        font-family: inherit;
        color: var(--codex-plus-text);
      }
      .codex-plus-env-trigger-row {
        display: flex;
        align-items: center;
        gap: 4px;
      }
      .codex-plus-env-trigger {
        flex: 1 1 auto;
        min-width: 0;
        height: 30px;
        padding: 0 9px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        border: 1px solid var(--codex-plus-settings-card-border, var(--codex-plus-border));
        border-radius: var(--codex-plus-control-radius, 8px);
        background: var(--codex-plus-settings-card-bg, var(--codex-plus-bg-secondary));
        color: var(--codex-plus-text);
        font: inherit;
        font-size: 12.5px;
        cursor: pointer;
        transition: background-color .12s, border-color .12s;
      }
      .codex-plus-env-trigger:hover { background: var(--codex-plus-bg-hover); }
      .codex-plus-env-trigger[data-filtered="true"] {
        border-color: color-mix(in srgb, var(--codex-plus-switch-on) 55%, transparent);
        background: color-mix(in srgb, var(--codex-plus-switch-on) 10%, var(--codex-plus-bg-secondary));
      }
      .codex-plus-env-trigger-left {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
      }
      .codex-plus-env-trigger-left svg { flex-shrink: 0; color: var(--codex-plus-text-secondary); }
      .codex-plus-env-trigger[data-filtered="true"] .codex-plus-env-trigger-left svg { color: var(--codex-plus-switch-on); }
      .codex-plus-env-trigger-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-weight: 500;
      }
      .codex-plus-env-caret { flex-shrink: 0; color: var(--codex-plus-text-secondary); }
      .codex-plus-env-reset {
        flex: 0 0 28px;
        height: 30px;
        border: 1px solid var(--codex-plus-border);
        border-radius: var(--codex-plus-control-radius, 8px);
        background: var(--codex-plus-bg-secondary);
        color: var(--codex-plus-text-secondary);
        font-size: 15px;
        line-height: 1;
        cursor: pointer;
      }
      .codex-plus-env-reset:hover { background: var(--codex-plus-bg-hover); color: var(--codex-plus-text); }
      .codex-plus-env-empty-bar {
        margin-top: 6px;
        padding: 5px 8px;
        border-radius: 8px;
        border: 1px solid var(--codex-plus-border-subtle);
        background: var(--codex-plus-bg-secondary);
        color: var(--codex-plus-text-secondary);
        font-size: 12px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
      }
      .codex-plus-env-inline-link {
        border: 0;
        background: transparent;
        color: var(--codex-plus-switch-on);
        font: inherit;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
        padding: 0;
        flex-shrink: 0;
      }
      .codex-plus-env-inline-link:hover { text-decoration: underline; }
      .codex-plus-env-menu {
        position: absolute;
        left: 0;
        right: 0;
        top: calc(100% + 4px);
        z-index: 40;
        padding: 5px;
        border: 1px solid var(--codex-plus-border);
        border-radius: 12px;
        background: var(--codex-plus-bg-elevated);
        color: var(--codex-plus-text);
        box-shadow: 0 12px 32px rgba(0, 0, 0, .22);
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .codex-plus-env-option,
      .codex-plus-env-more-btn,
      .codex-plus-env-footer-btn {
        width: 100%;
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: var(--codex-plus-text);
        font: inherit;
        font-size: 12.5px;
        cursor: pointer;
      }
      .codex-plus-env-option {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 6px 8px;
        text-align: left;
      }
      .codex-plus-env-option:hover { background: var(--codex-plus-bg-hover); }
      .codex-plus-env-option[data-active="true"] {
        background: var(--codex-plus-bg-selected);
        font-weight: 550;
      }
      .codex-plus-env-opt-left {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
      }
      .codex-plus-env-opt-left svg { flex-shrink: 0; color: var(--codex-plus-text-secondary); }
      .codex-plus-env-opt-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .codex-plus-env-opt-count {
        flex-shrink: 0;
        font-size: 11.5px;
        color: var(--codex-plus-text-secondary);
        font-variant-numeric: tabular-nums;
      }
      .codex-plus-env-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        flex-shrink: 0;
        background: var(--codex-plus-text-tertiary);
      }
      .codex-plus-env-dot[data-online="true"] { background: var(--codex-plus-success); }
      .codex-plus-env-sep { height: 1px; margin: 4px 4px; background: var(--codex-plus-border-subtle); }
      .codex-plus-env-menu-heading {
        padding: 2px 8px 3px;
        font-size: 11.5px;
        color: var(--codex-plus-text-secondary);
      }
      .codex-plus-env-search {
        width: 100%;
        box-sizing: border-box;
        height: 28px;
        margin: 2px 0 4px;
        padding: 0 8px;
        border: 1px solid var(--codex-plus-border);
        border-radius: 7px;
        background: var(--codex-plus-bg-primary);
        color: var(--codex-plus-text);
        font: inherit;
        font-size: 12px;
      }
      .codex-plus-env-search:focus { border-color: var(--codex-plus-switch-on); outline: none; }
      .codex-plus-env-host-scroll {
        max-height: 230px;
        overflow-y: auto;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .codex-plus-env-menu-empty { padding: 8px; text-align: center; font-size: 12px; color: var(--codex-plus-text-secondary); }
      .codex-plus-env-more-btn,
      .codex-plus-env-footer-btn {
        padding: 6px 8px;
        text-align: center;
        font-size: 12px;
        color: var(--codex-plus-text-secondary);
      }
      .codex-plus-env-more-btn:hover,
      .codex-plus-env-footer-btn:hover { background: var(--codex-plus-bg-hover); color: var(--codex-plus-text); }

  `;
  document.documentElement.appendChild(sidebarEnvStyle);
  sidebarEnvStyle.isConnected = true;
}

  // Codex 左侧边栏顶部环境切换器（方案 C）：按「全部 / 仅本机 / 全部远程 / 指定 SSH 服务器」
  // 联动过滤侧栏里的「置顶」「项目」「最近」，并在全部视图下给远程项目加上轻量主机标识。
  // 仅通过自定义 data 属性隐藏节点与显示角标，不删除或改写 Codex 原生 React 节点。

  const codexPlusSidebarEnvRootId = "codex-plus-sidebar-env-switcher";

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
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="5" width="18" height="12" rx="2"/><path d="M2 20h20"/></svg>';
    }
    if (kind === "remote") {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="3" y="4" width="18" height="7" rx="2"/><rect x="3" y="13" width="18" height="7" rx="2"/><circle cx="7" cy="7.5" r="1" fill="currentColor"/><circle cx="7" cy="16.5" r="1" fill="currentColor"/></svg>';
    }
    return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="12" cy="12" r="8"/><path d="M4 12h16"/><path d="M12 4a12 12 0 0 1 0 16"/><path d="M12 4a12 12 0 0 0 0 16"/></svg>';
  }

  function codexPlusSidebarEnvFilterExtension(ctx) {
    let disposed = false;
    let menuOpen = false;
    let hostQuery = "";
    let showAllOfflineHosts = false;
    let currentEnv = "all";
    let knownRemoteHosts = new Map();
    let lastStats = {
      totalProjects: 0,
      localProjects: 0,
      remoteProjects: 0,
      visibleProjects: 0,
      visibleThreads: 0,
      hosts: [],
    };
    let lastRenderKey = "";

    currentEnv = normalizeCodexPlusSidebarEnv(ctx.storage.get("filter", "all"));

    const saveEnv = (next) => {
      currentEnv = normalizeCodexPlusSidebarEnv(next);
      ctx.storage.set("filter", currentEnv);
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

    const removeSwitcher = () => {
      document.getElementById(codexPlusSidebarEnvRootId)?.remove();
      clearDomMarkers();
      lastRenderKey = "";
    };

    const currentEnvLabel = () => {
      if (currentEnv === "local") return "仅看本机";
      if (currentEnv === "remote") return "全部远程";
      if (currentEnv.startsWith("host:")) {
        const hostId = currentEnv.slice(5);
        const found = lastStats.hosts.find((h) => h.hostId === hostId);
        return `远程：${found?.label || codexPlusSidebarEnvShortHost(hostId, "") || hostId}`;
      }
      return "全部环境";
    };

    const renderSwitcherHtml = () => {
      const activeHostId = currentEnv.startsWith("host:") ? currentEnv.slice(5) : "";
      const activeHost = activeHostId ? lastStats.hosts.find((h) => h.hostId === activeHostId) : null;
      const leadingIcon = currentEnv === "local"
        ? codexPlusSidebarEnvExtensionIcon("local")
        : currentEnv === "remote"
          ? codexPlusSidebarEnvExtensionIcon("remote")
          : activeHostId
            ? `<span class="codex-plus-env-dot" data-online="${String(!!activeHost?.connected)}"></span>`
            : codexPlusSidebarEnvExtensionIcon("all");

      const emptyHint = currentEnv !== "all" && lastStats.visibleProjects === 0 && lastStats.visibleThreads === 0
        ? `
          <div class="codex-plus-env-empty-bar">
            <span>当前环境暂无已显示项目</span>
            <button type="button" class="codex-plus-env-inline-link" data-codex-env-pick="all">看全部</button>
          </div>`
        : "";

      let menuHtml = "";
      if (menuOpen) {
        const q = hostQuery.trim().toLowerCase();
        const allHosts = lastStats.hosts;
        const primaryHosts = allHosts.filter((h) => h.projectCount > 0 || h.threadCount > 0 || h.connected || h.hostId === activeHostId);
        const idleHosts = allHosts.filter((h) => !primaryHosts.includes(h));
        const matchingHosts = q
          ? allHosts.filter((h) => `${h.label} ${h.hostId}`.toLowerCase().includes(q))
          : (showAllOfflineHosts || primaryHosts.length === 0 ? allHosts : primaryHosts);
        const hiddenIdleCount = !q && !showAllOfflineHosts && primaryHosts.length > 0 ? idleHosts.length : 0;

        menuHtml = `
          <div class="codex-plus-env-menu" role="menu" aria-label="切换侧栏环境">
            <button type="button" class="codex-plus-env-option" data-active="${String(currentEnv === "all")}" data-codex-env-pick="all">
              <span class="codex-plus-env-opt-left">${codexPlusSidebarEnvExtensionIcon("all")}<span>全部环境</span></span>
              <span class="codex-plus-env-opt-count">${lastStats.totalProjects}</span>
            </button>
            <button type="button" class="codex-plus-env-option" data-active="${String(currentEnv === "local")}" data-codex-env-pick="local">
              <span class="codex-plus-env-opt-left">${codexPlusSidebarEnvExtensionIcon("local")}<span>仅看本机</span></span>
              <span class="codex-plus-env-opt-count">${lastStats.localProjects}</span>
            </button>
            <button type="button" class="codex-plus-env-option" data-active="${String(currentEnv === "remote")}" data-codex-env-pick="remote">
              <span class="codex-plus-env-opt-left">${codexPlusSidebarEnvExtensionIcon("remote")}<span>全部远程</span></span>
              <span class="codex-plus-env-opt-count">${lastStats.remoteProjects}</span>
            </button>
            ${allHosts.length ? `
              <div class="codex-plus-env-sep"></div>
              <div class="codex-plus-env-menu-heading">远程 SSH 服务器（${allHosts.length}）</div>
              ${allHosts.length > 6 ? `<input type="search" class="codex-plus-env-search" data-codex-env-search="true" value="${escapeHtml(hostQuery)}" placeholder="筛选服务器名称…" aria-label="筛选远程服务器" />` : ""}
              <div class="codex-plus-env-host-scroll">
                ${matchingHosts.length ? matchingHosts.map((h) => {
                  const val = `host:${h.hostId}`;
                  const countText = h.projectCount > 0 ? `${h.projectCount}` : (h.connected ? "已连" : "离线");
                  return `
                    <button type="button" class="codex-plus-env-option" data-active="${String(currentEnv === val)}" data-codex-env-pick="${escapeHtml(val)}">
                      <span class="codex-plus-env-opt-left">
                        <span class="codex-plus-env-dot" data-online="${String(!!h.connected)}"></span>
                        <span class="codex-plus-env-opt-name">${escapeHtml(h.label)}</span>
                      </span>
                      <span class="codex-plus-env-opt-count">${escapeHtml(countText)}</span>
                    </button>`;
                }).join("") : `<div class="codex-plus-env-menu-empty">没有匹配的服务器</div>`}
              </div>
              ${hiddenIdleCount > 0 ? `<button type="button" class="codex-plus-env-more-btn" data-codex-env-show-idle="true">展开其余 ${hiddenIdleCount} 台未连接主机</button>` : ""}
            ` : ""}
            <div class="codex-plus-env-sep"></div>
            <button type="button" class="codex-plus-env-footer-btn" data-codex-env-open-manager="true">管理远程 SSH 服务器</button>
          </div>`;
      }

      return `
        <div class="codex-plus-env-trigger-row">
          <button type="button" class="codex-plus-env-trigger" data-codex-env-toggle="true" data-filtered="${String(currentEnv !== "all")}" aria-expanded="${String(menuOpen)}" aria-haspopup="menu">
            <span class="codex-plus-env-trigger-left">
              ${leadingIcon}
              <span class="codex-plus-env-trigger-label">${escapeHtml(currentEnvLabel())}</span>
            </span>
            <svg class="codex-plus-env-caret" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m6 9 6 6 6-6"/></svg>
          </button>
          ${currentEnv !== "all" ? `<button type="button" class="codex-plus-env-reset" data-codex-env-pick="all" title="恢复显示全部环境" aria-label="恢复显示全部环境">×</button>` : ""}
        </div>
        ${emptyHint}
        ${menuHtml}`;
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
        root.addEventListener("click", (event) => {
          const target = event.target instanceof Element ? event.target : event.target?.parentElement;
          if (!target) return;
          if (target.closest("[data-codex-env-toggle]")) {
            event.preventDefault();
            event.stopPropagation();
            menuOpen = !menuOpen;
            if (!menuOpen) { hostQuery = ""; showAllOfflineHosts = false; }
            renderSwitcher(root, true);
            if (menuOpen) root.querySelector("[data-codex-env-search]")?.focus({ preventScroll: true });
            return;
          }
          const pick = target.closest("[data-codex-env-pick]");
          if (pick) {
            event.preventDefault();
            event.stopPropagation();
            saveEnv(pick.getAttribute("data-codex-env-pick"));
            menuOpen = false;
            hostQuery = "";
            showAllOfflineHosts = false;
            applyAll(true);
            return;
          }
          if (target.closest("[data-codex-env-show-idle]")) {
            event.preventDefault();
            event.stopPropagation();
            showAllOfflineHosts = true;
            renderSwitcher(root, true);
            return;
          }
          if (target.closest("[data-codex-env-open-manager]")) {
            event.preventDefault();
            event.stopPropagation();
            menuOpen = false;
            renderSwitcher(root, true);
            ctx.connections.openSettings();
          }
        });
        const onSearchInput = (event) => {
          const target = event.target instanceof Element ? event.target : null;
          if (target?.matches?.("[data-codex-env-search]")) {
            hostQuery = target.value;
            const pos = target.selectionStart;
            renderSwitcher(root, true);
            const next = root.querySelector("[data-codex-env-search]");
            if (next) {
              next.focus({ preventScroll: true });
              if (typeof pos === "number") {
                try { next.setSelectionRange(pos, pos); } catch {}
              }
            }
          }
        };
        // 拼音组字期间重绘会替换输入框、打断输入法；组字结束再按最终文字筛选。
        root.addEventListener("input", (event) => {
          if (!event.isComposing) onSearchInput(event);
        });
        root.addEventListener("compositionend", onSearchInput);
        header.appendChild(root);
        lastRenderKey = "";
      }
      return root;
    };

    const renderSwitcher = (root, force = false) => {
      if (!root) return;
      const key = JSON.stringify([
        currentEnv,
        menuOpen,
        hostQuery,
        showAllOfflineHosts,
        lastStats.totalProjects,
        lastStats.localProjects,
        lastStats.remoteProjects,
        lastStats.visibleProjects,
        lastStats.visibleThreads,
        lastStats.hosts.map((h) => [h.hostId, h.projectCount, h.threadCount, h.connected]),
      ]);
      if (!force && key === lastRenderKey) return;
      lastRenderKey = key;
      root.innerHTML = renderSwitcherHtml();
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
      const ensureHost = (hostId, label, connected) => {
        if (!hostId) return null;
        let entry = hostStats.get(hostId);
        if (!entry) {
          entry = {
            hostId,
            label: codexPlusSidebarEnvShortHost(hostId, label) || hostId,
            connected: !!connected,
            projectCount: 0,
            threadCount: 0,
          };
          hostStats.set(hostId, entry);
        } else {
          if (label && (!entry.label || entry.label === hostId)) {
            entry.label = codexPlusSidebarEnvShortHost(hostId, label) || entry.label;
          }
          if (connected) entry.connected = true;
        }
        return entry;
      };

      for (const [hostId, meta] of knownHosts.entries()) {
        if (typeof hostId === "string" && hostId.startsWith("remote-ssh")) {
          ensureHost(hostId, meta?.displayName, meta?.state === "connected");
        }
      }

      let totalProjects = 0;
      let localProjects = 0;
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
              const hs = ensureHost(info.hostId, info.hostLabel, false);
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
        if (info.kind === "remote" && info.hostId) {
          const hs = ensureHost(info.hostId, info.hostLabel, false);
          if (hs) hs.threadCount += 1;
        }
      });

      const hosts = [...hostStats.values()].sort((a, b) => {
        const scoreA = (a.projectCount > 0 || a.threadCount > 0 ? 100 : 0) + (a.connected ? 10 : 0);
        const scoreB = (b.projectCount > 0 || b.threadCount > 0 ? 100 : 0) + (b.connected ? 10 : 0);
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

      lastStats = { totalProjects, localProjects, remoteProjects, visibleProjects, visibleThreads, hosts };
      const root = ensureSwitcherMounted(navRoot);
      renderSwitcher(root, forceRender);
    };

    const onDocClick = (event) => {
      if (!menuOpen) return;
      const root = document.getElementById(codexPlusSidebarEnvRootId);
      if (root && event.target instanceof Node && root.contains(event.target)) return;
      menuOpen = false;
      hostQuery = "";
      showAllOfflineHosts = false;
      renderSwitcher(root, true);
    };

    const onKeyDown = (event) => {
      if (event.key === "Escape" && menuOpen) {
        // 这一下 Esc 只用来关菜单，不再传给 Codex 触发它自己的 Esc 行为。
        event.stopPropagation();
        menuOpen = false;
        hostQuery = "";
        showAllOfflineHosts = false;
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
    const unsubscribeConnections = ctx.connections.subscribe(onConnectionsUpdate);

    const unsubscribeScan = ctx.onScan(() => applyAll(false));
    const unsubscribeLoaded = ctx.on("settings/loaded", () => applyAll(true));
    const unsubscribeChanged = ctx.on("settings/changed", () => applyAll(true));
    ctx.effect(() => () => {
      disposed = true;
      document.removeEventListener("click", onDocClick, true);
      document.removeEventListener("keydown", onKeyDown, true);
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
