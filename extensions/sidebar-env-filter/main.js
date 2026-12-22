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
      .codex-plus-env-dot[data-status="custom"] { background: var(--codex-plus-text-secondary); }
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
      .codex-plus-env-section-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 5px 8px 2px;
        font-size: 11px;
        color: var(--codex-plus-text-tertiary);
        user-select: none;
      }
      .codex-plus-env-section-action {
        border: 0;
        border-radius: 5px;
        padding: 1px 5px;
        background: transparent;
        color: var(--codex-plus-text-secondary);
        font: inherit;
        font-size: 11px;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        cursor: pointer;
      }
      .codex-plus-env-section-action:hover {
        background: var(--codex-plus-bg-hover);
        color: var(--codex-plus-text);
      }
      .codex-plus-env-row[data-indent="true"] .codex-plus-env-pick-btn {
        padding-left: 20px;
        height: 28px;
        font-size: 12px;
      }
      .codex-plus-env-row-icon-btn {
        width: 24px;
        height: 24px;
        margin-right: 3px;
        padding: 0;
        border: 0;
        border-radius: 6px;
        background: transparent;
        color: var(--codex-plus-text-tertiary);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        cursor: pointer;
        transition: color .12s ease, background-color .12s ease;
      }
      .codex-plus-env-row-icon-btn:hover {
        color: var(--codex-plus-text);
        background: color-mix(in srgb, var(--codex-plus-text) 7%, transparent);
      }
      .codex-plus-env-edit-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        height: 36px;
        padding: 0 8px;
        border-bottom: 1px solid var(--codex-plus-border-subtle);
        flex-shrink: 0;
      }
      .codex-plus-env-edit-title {
        font-size: 12px;
        font-weight: 550;
        color: var(--codex-plus-text);
      }
      .codex-plus-env-edit-meta {
        padding: 9px 10px;
        border-bottom: 1px solid var(--codex-plus-border-subtle);
        display: flex;
        flex-direction: column;
        gap: 8px;
        flex-shrink: 0;
      }
      .codex-plus-env-name-input {
        width: 100%;
        height: 30px;
        padding: 0 9px;
        border: 1px solid var(--codex-plus-border);
        border-radius: 7px;
        background: color-mix(in srgb, var(--codex-plus-text) 3.5%, transparent);
        color: var(--codex-plus-text);
        font: inherit;
        font-size: 12.5px;
        outline: none;
      }
      .codex-plus-env-name-input:focus {
        border-color: color-mix(in srgb, var(--codex-plus-text) 38%, transparent);
      }
      .codex-plus-env-color-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        font-size: 11.5px;
        color: var(--codex-plus-text-tertiary);
      }
      .codex-plus-env-color-dots {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .codex-plus-env-color-dot {
        width: 15px;
        height: 15px;
        padding: 0;
        border: 0;
        border-radius: 999px;
        cursor: pointer;
        transition: transform .1s ease;
      }
      .codex-plus-env-color-dot[data-selected="true"] {
        outline: 2px solid var(--codex-plus-text);
        outline-offset: 2px;
        transform: scale(1.06);
      }
      .codex-plus-env-check-list {
        flex: 1 1 auto;
        min-height: 0;
        max-height: 192px;
        overflow-y: auto;
        padding: 5px;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .codex-plus-env-check-row {
        width: 100%;
        border: 0;
        background: transparent;
        font: inherit;
        text-align: left;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        min-height: 29px;
        padding: 3px 8px;
        border-radius: 7px;
        font-size: 12px;
        color: var(--codex-plus-text);
        cursor: pointer;
      }
      .codex-plus-env-check-row:hover {
        background: var(--codex-plus-bg-hover);
      }
      .codex-plus-env-check-left {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
      }
      .codex-plus-env-checkbox {
        width: 14px;
        height: 14px;
        border-radius: 4px;
        border: 1.4px solid color-mix(in srgb, var(--codex-plus-text) 28%, transparent);
        background: transparent;
        color: var(--codex-plus-bg-elevated);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        transition: background-color .1s ease, border-color .1s ease;
      }
      .codex-plus-env-checkbox[data-checked="true"] {
        border-color: var(--codex-plus-text);
        background: var(--codex-plus-text);
      }
      .codex-plus-env-save-btn {
        border: 0;
        border-radius: 6px;
        padding: 4px 10px;
        background: var(--codex-plus-text);
        color: var(--codex-plus-bg-elevated);
        font: inherit;
        font-size: 12px;
        font-weight: 500;
        cursor: pointer;
      }
      .codex-plus-env-save-btn:hover {
        opacity: .9;
      }
      .codex-plus-env-danger-btn {
        border: 0;
        border-radius: 6px;
        padding: 4px 6px;
        background: transparent;
        color: var(--codex-plus-danger, #ef4444);
        font: inherit;
        font-size: 12px;
        cursor: pointer;
      }
      .codex-plus-env-danger-btn:hover {
        background: color-mix(in srgb, var(--codex-plus-danger, #ef4444) 10%, transparent);
      }
      .codex-plus-env-hint {
        padding: 7px 8px;
        font-size: 11.5px;
        line-height: 1.45;
        color: var(--codex-plus-text-tertiary);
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

  const codexPlusSidebarEnvGroupColors = ["#2563eb", "#d97706", "#16803c", "#7c3aed", "#dc2626", "#64748b"];

  function normalizeCodexPlusSidebarEnv(value) {
    const raw = String(value || "").trim();
    if (raw === "local" || raw === "remote") return raw;
    if (raw.startsWith("host:") && raw.length > 5) return raw;
    if (raw.startsWith("group:") && raw.length > 6) return raw;
    return "all";
  }

  function normalizeCodexPlusSidebarGroupColor(value, fallbackIndex = 0) {
    const raw = typeof value === "string" ? value.trim() : "";
    if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw.toLowerCase();
    return codexPlusSidebarEnvGroupColors[fallbackIndex % codexPlusSidebarEnvGroupColors.length];
  }

  function normalizeCodexPlusSidebarCustomGroups(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const out = [];
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const id = typeof item.id === "string" ? item.id.trim() : "";
      const name = typeof item.name === "string" ? item.name.trim().slice(0, 40) : "";
      if (!id || !/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !name || seen.has(id)) continue;
      seen.add(id);
      out.push({
        id,
        name,
        color: normalizeCodexPlusSidebarGroupColor(item.color, out.length),
      });
    }
    return out;
  }

  function normalizeCodexPlusSidebarProjectGroups(value, validGroups) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const validIds = validGroups instanceof Set
      ? validGroups
      : new Set(Array.isArray(validGroups) ? validGroups.map((g) => (typeof g === "string" ? g : g?.id)).filter(Boolean) : []);
    if (validIds.size === 0) return {};
    const out = {};
    for (const [key, groupId] of Object.entries(value)) {
      const cleanKey = typeof key === "string" ? key.trim() : "";
      const cleanGroup = typeof groupId === "string" ? groupId.trim() : "";
      if (cleanKey && cleanGroup && validIds.has(cleanGroup)) {
        out[cleanKey] = cleanGroup;
      }
    }
    return out;
  }

  function normalizeCodexPlusSidebarProjectAliases(values) {
    if (!Array.isArray(values)) return [];
    const seen = new Set();
    const out = [];
    for (const raw of values) {
      const clean = typeof raw === "string" ? raw.trim() : "";
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
      if (out.length >= 24) break;
    }
    return out;
  }

  function codexPlusSidebarProjectAliasVariants(value) {
    const clean = typeof value === "string" ? value.trim() : "";
    if (!clean) return [];
    const out = [clean];
    const noSlash = clean.length > 1 ? clean.replace(/\/+$/, "") : clean;
    if (noSlash && noSlash !== clean) out.push(noSlash);
    const stripped = noSlash.replace(/^(?:local|remote|project|workspace|archive):/i, "").trim();
    if (stripped && !out.includes(stripped)) out.push(stripped);
    return out;
  }

  function normalizeCodexPlusSidebarProjectLabels(value, validProjectKeys) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const keep = validProjectKeys instanceof Set ? validProjectKeys : null;
    const out = {};
    for (const [key, meta] of Object.entries(value)) {
      const cleanKey = typeof key === "string" ? key.trim() : "";
      if (!cleanKey || (keep && !keep.has(cleanKey)) || !meta || typeof meta !== "object") continue;
      const name = typeof meta.name === "string" && meta.name.trim() ? meta.name.trim().slice(0, 120) : cleanKey;
      const kind = meta.kind === "remote" ? "remote" : "local";
      const hostId = typeof meta.hostId === "string" && meta.hostId.trim() ? meta.hostId.trim().slice(0, 160) : null;
      const hostLabel = typeof meta.hostLabel === "string" && meta.hostLabel.trim() ? meta.hostLabel.trim().slice(0, 80) : null;
      const aliases = normalizeCodexPlusSidebarProjectAliases(meta.aliases);
      out[cleanKey] = { name, kind, hostId, hostLabel, aliases };
    }
    return out;
  }

  function normalizeCodexPlusSidebarKnownProjects(value) {
    if (!Array.isArray(value)) return [];
    const seen = new Set();
    const out = [];
    for (const item of value) {
      if (!item || typeof item !== "object") continue;
      const projectKey = typeof item.projectKey === "string" ? item.projectKey.trim() : "";
      if (!projectKey || seen.has(projectKey)) continue;
      seen.add(projectKey);
      const name = typeof item.name === "string" && item.name.trim() ? item.name.trim().slice(0, 120) : projectKey;
      const kind = item.kind === "remote" ? "remote" : "local";
      const hostId = typeof item.hostId === "string" && item.hostId.trim() ? item.hostId.trim().slice(0, 160) : (kind === "local" ? "local" : null);
      const hostLabel = typeof item.hostLabel === "string" && item.hostLabel.trim() ? item.hostLabel.trim().slice(0, 80) : null;
      const path = normalizeCodexPlusSidebarPath(item.path) || null;
      const aliases = normalizeCodexPlusSidebarProjectAliases(item.aliases);
      out.push({ projectKey, name, kind, hostId, hostLabel, path, aliases });
      if (out.length >= 200) break;
    }
    return out;
  }

  function normalizeCodexPlusSidebarThreadProjectMap(value) {
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    const out = {};
    // 值为空字符串表示对话已移出所有项目。
    for (const [rawKey, rawProj] of Object.entries(value).slice(0, 2000)) {
      const k = rawKey.trim();
      if (k && typeof rawProj === "string") out[k] = rawProj.trim();
    }
    return out;
  }

  function normalizeCodexPlusSidebarPath(value) {
    const clean = typeof value === "string" ? value.trim() : "";
    if (!clean) return "";
    return clean.length > 1 ? clean.replace(/[/\\]+$/, "") : clean;
  }

  function isCodexPlusSidebarAbsolutePath(value) {
    return typeof value === "string" && (/^\//.test(value) || /^[A-Za-z]:[/\\]/.test(value));
  }

  function codexPlusSidebarEnvGroupGone(env, customGroups) {
    if (!env.startsWith("group:")) return false;
    const id = env.slice(6);
    const list = Array.isArray(customGroups) ? customGroups : [];
    return !list.some((g) => g?.id === id);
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
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:not([data-sidebar-project-container-id^="project:"] *):not(:has([data-sidebar-project-container-id])):has([data-app-action-sidebar-thread-row][data-app-action-sidebar-thread-host-id]:not([data-app-action-sidebar-thread-host-id="local"])),
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:not([data-sidebar-project-container-id^="project:"] *):not(:has([data-sidebar-project-container-id])):has([data-app-action-sidebar-thread-row][data-app-action-sidebar-thread-kind="remote"]) { display: none !important; }`;
    }
    if (normalized === "remote") {
      return `${sentinelRule}
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:has(> [data-sidebar-project-container-id][data-sidebar-project-kind="local"]),
[data-app-action-sidebar-scroll] [data-sidebar-project-container-id][data-sidebar-project-kind="local"],
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:not([data-sidebar-project-container-id^="project:"] *):not(:has([data-sidebar-project-container-id])):has([data-app-action-sidebar-thread-row][data-app-action-sidebar-thread-host-id="local"]:not([data-app-action-sidebar-thread-kind="remote"])) { display: none !important; }`;
    }
    if (normalized.startsWith("group:")) {
      // 项目内部每条对话外层也有 data-sidebar-archive-key；自定义分组首帧只隐藏加载哨兵，
      // 具体项目与独立对话由扫描按所属容器精准显隐，避免 CSS 误伤项目里的对话行。
      return sentinelRule;
    }
    const wanted = codexPlusSidebarEnvEscapeAttrValue(normalized.slice(5));
    return `${sentinelRule}
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:has(> [data-sidebar-project-container-id][data-sidebar-project-kind="local"]),
[data-app-action-sidebar-scroll] [data-sidebar-project-container-id][data-sidebar-project-kind="local"],
[data-app-action-sidebar-scroll] [data-sidebar-archive-key]:not([data-sidebar-project-container-id^="project:"] *):not(:has([data-sidebar-project-container-id])):has([data-app-action-sidebar-thread-row][data-app-action-sidebar-thread-host-id]:not([data-app-action-sidebar-thread-host-id="${wanted}"])) { display: none !important; }`;
  }

  function normalizeCodexPlusSidebarHostIdSet(value) {
    if (!Array.isArray(value)) return new Set();
    return new Set(value.filter((item) => typeof item === "string" && item.trim()).map((item) => item.trim()));
  }

  /** 目录加载完成后，即使删掉最后一台也要退出旧筛选。 */
  function codexPlusSidebarEnvHostGone(env, loaded, presentHostIds) {
    return env.startsWith("host:") && Boolean(loaded) && !presentHostIds.has(env.slice(5));
  }

  function codexPlusSidebarEnvMatches(env, item, options = {}) {
    if (!item || env === "all") return true;
    const projectGroups = options?.projectGroups && typeof options.projectGroups === "object" ? options.projectGroups : null;
    const projectKey = typeof item.projectKey === "string" && item.projectKey ? item.projectKey : "";
    const assignedGroup = projectKey && projectGroups ? (projectGroups[projectKey] || "") : "";
    if (env.startsWith("group:")) {
      return Boolean(assignedGroup && assignedGroup === env.slice(6));
    }
    if (env === "local") {
      if (assignedGroup) return false;
      return item.kind === "local";
    }
    if (env === "remote") {
      if (assignedGroup) return false;
      return item.kind === "remote";
    }
    if (env.startsWith("host:")) {
      const wanted = env.slice(5);
      return item.kind === "remote" && item.hostId === wanted;
    }
    return true;
  }

  function describeCodexSidebarHostStatus(host) {
    if (host?.probeStatus === "missingConfig") return { dot: "paused", text: "缺少配置", tone: "warn" };
    if (host?.probeStatus === "needPassword") return { dot: "paused", text: "需要密码", tone: "warn" };
    if (host?.probeStatus === "online") return { dot: "online", text: "在线", tone: "" };
    if (host?.probeStatus === "offline") return { dot: "offline", text: "离线", tone: "" };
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
    const visibleHosts = [];
    const hiddenHosts = [];
    for (const host of hosts || []) {
      const id = host.hostId;
      const isActive = id === activeHostId;
      const isHidden = !isActive && manualHidden.has(id);
      if (isHidden) hiddenHosts.push(host);
      else visibleHosts.push(host);
    }
    return { visibleHosts, hiddenHosts };
  }

  function codexPlusReadReactFiber(el) {
    if (!el || typeof el !== "object") return null;
    const fk = Object.getOwnPropertyNames(el).find((k) => k.startsWith("__reactFiber$"));
    return fk ? el[fk] : null;
  }

  function codexPlusReadSidebarProjectGroupFiber(el) {
    let cur = codexPlusReadReactFiber(el);
    let depth = 0;
    while (cur && depth < 16) {
      const group = cur.memoizedProps?.group || cur.pendingProps?.group;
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

  function readCodexSidebarProjectIdentity(el, wrapper) {
    if (!el) return { projectKey: "", name: "", path: null, aliases: [], threadKeys: [] };
    const group = codexPlusReadSidebarProjectGroupFiber(el);
    const fiberId = typeof group?.projectId === "string" && group.projectId.trim() ? group.projectId.trim() : "";
    const rawCid = (el.getAttribute?.("data-sidebar-project-container-id") || "").trim();
    const cleanCid = rawCid.startsWith("project:") && rawCid.length > 8 ? rawCid.slice(8).trim() : rawCid;
    const attrProjectId = (
      el.getAttribute?.("data-app-action-sidebar-project-id")
      || el.querySelector?.("[data-app-action-sidebar-project-id]")?.getAttribute?.("data-app-action-sidebar-project-id")
      || ""
    ).trim();
    const listId = (
      el.getAttribute?.("data-app-action-sidebar-project-list-id")
      || el.querySelector?.("[data-app-action-sidebar-project-list-id]")?.getAttribute?.("data-app-action-sidebar-project-list-id")
      || ""
    ).trim();
    const archiveKey = (wrapper?.getAttribute?.("data-sidebar-archive-key") || "").trim();
    const projectKey = fiberId || cleanCid || attrProjectId || listId || archiveKey;
    const labelTarget = el.querySelector?.("[data-app-action-sidebar-project-label]");
    const attrLabel = (
      el.getAttribute?.("data-app-action-sidebar-project-label")
      || labelTarget?.getAttribute?.("data-app-action-sidebar-project-label")
      || ""
    ).trim();
    const domLabel = typeof labelTarget?.textContent === "string" ? labelTarget.textContent.trim() : "";
    const fiberLabel = [group?.label, group?.name, group?.title, group?.displayName]
      .find((val) => typeof val === "string" && val.trim())?.trim() || "";
    const path = normalizeCodexPlusSidebarPath(group?.path || group?.cwd || group?.workspacePath || "") || null;
    const rootPaths = Array.isArray(group?.rootPaths) ? group.rootPaths.map(normalizeCodexPlusSidebarPath).filter(Boolean) : [];
    const rootPathAliases = Array.isArray(group?.rootPathAliases)
      ? group.rootPathAliases.flatMap((entry) => [normalizeCodexPlusSidebarPath(entry?.path), normalizeCodexPlusSidebarPath(entry?.alias)]).filter(Boolean)
      : [];
    const aliases = normalizeCodexPlusSidebarProjectAliases([
      projectKey,
      fiberId,
      rawCid,
      cleanCid,
      attrProjectId,
      listId,
      archiveKey,
      path,
      ...rootPaths,
      ...rootPathAliases,
      group?.cwd,
      group?.workspacePath,
    ]);
    const threadKeys = [];
    const seenThreads = new Set();
    const addThreadKey = (val) => {
      const clean = typeof val === "string" ? val.trim() : "";
      if (!clean || seenThreads.has(clean)) return;
      seenThreads.add(clean);
      threadKeys.push(clean);
    };
    if (Array.isArray(group?.threadKeys)) {
      for (const tk of group.threadKeys) addThreadKey(tk);
    }
    const domThreadNodes = el.querySelectorAll?.("[data-app-action-sidebar-thread-id]") || [];
    for (const tn of domThreadNodes) {
      addThreadKey(tn.getAttribute?.("data-app-action-sidebar-thread-id"));
    }
    return {
      projectKey,
      name: attrLabel || domLabel || fiberLabel || projectKey,
      path,
      aliases,
      threadKeys,
      hasMemberList: Array.isArray(group?.threadKeys),
    };
  }

  function codexPlusParseScopedThreadId(raw) {
    const text = typeof raw === "string" ? raw.trim() : "";
    if (!text) return { uuid: "", hostId: "" };
    const scoped = text.match(/^(.+):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i);
    if (scoped) {
      return { uuid: scoped[2].toLowerCase(), hostId: scoped[1].trim() };
    }
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) {
      return { uuid: text.toLowerCase(), hostId: "" };
    }
    return { uuid: "", hostId: "" };
  }

  function readCodexSidebarThreadProjectMeta(row) {
    const empty = { inProjectContainer: false, inChatsSection: false, listId: "", threadKeys: [], projectIds: [], cwds: [], projectLabels: [], hostId: "", isRemote: false };
    if (!row) return empty;
    const parentContainer = row.closest?.("[data-sidebar-project-container-id]");
    const containerCid = (parentContainer?.getAttribute?.("data-sidebar-project-container-id") || "").trim();
    const inProjectContainer = Boolean(
      containerCid
      && containerCid !== "pinned"
      && containerCid !== "chats"
      && !containerCid.startsWith("sidebar-section:"),
    );
    const listId = (row.closest?.("[data-app-action-sidebar-project-list-id]")?.getAttribute?.("data-app-action-sidebar-project-list-id") || "").trim();

    const threadKeySet = new Set();
    const projectIdSet = new Set();
    const cwdSet = new Set();
    const projectLabelSet = new Set();
    const addThreadKey = (val) => {
      if (typeof val !== "string" || !val.trim()) return;
      const clean = val.trim();
      threadKeySet.add(clean);
      const parsed = codexPlusParseScopedThreadId(clean);
      if (parsed.uuid) threadKeySet.add(parsed.uuid);
    };
    const addProjectId = (val) => {
      if (typeof val === "string" && val.trim()) projectIdSet.add(val.trim());
    };
    const addCwd = (val) => {
      const norm = normalizeCodexPlusSidebarPath(val);
      if (norm) {
        cwdSet.add(norm);
        projectIdSet.add(norm);
      }
    };
    const addProjectLabel = (val) => {
      if (typeof val === "string" && val.trim()) projectLabelSet.add(val.trim());
    };
    if (listId) addProjectId(listId);

    const threadIdNode = row.getAttribute?.("data-app-action-sidebar-thread-id")
      ? row
      : (row.querySelector?.("[data-app-action-sidebar-thread-id]") || null);
    const rawThreadId = row.getAttribute?.("data-app-action-sidebar-thread-id")
      || threadIdNode?.getAttribute?.("data-app-action-sidebar-thread-id")
      || "";
    if (rawThreadId) addThreadKey(rawThreadId);
    const parsedRowId = codexPlusParseScopedThreadId(rawThreadId);
    let rowUuid = parsedRowId.uuid;
    let hostId = (
      row.getAttribute?.("data-app-action-sidebar-thread-host-id")
      || threadIdNode?.getAttribute?.("data-app-action-sidebar-thread-host-id")
      || ""
    ).trim();
    if (!hostId && parsedRowId.hostId && parsedRowId.hostId !== "local") hostId = parsedRowId.hostId;
    // Codex 已在行上写明主机时以它为准，不让外层组件的 hostId 把本机对话改判成远程。
    const hostFromRow = Boolean(hostId);
    const domKind = (
      row.getAttribute?.("data-app-action-sidebar-thread-kind")
      || threadIdNode?.getAttribute?.("data-app-action-sidebar-thread-kind")
      || ""
    ).trim();
    let isRemote = Boolean((hostId && hostId !== "local") || domKind === "remote");

    // 真实 Codex 侧栏行在 DOM 与业务组件（e6 -> e5 -> Z.E -> ck.X -> mO）之间隔着多层 Radix Trigger/Slot，需要走到 48 层。
    const fiberStarts = [];
    const primaryFiber = codexPlusReadReactFiber(threadIdNode || row);
    if (primaryFiber) fiberStarts.push(primaryFiber);
    if (threadIdNode && threadIdNode !== row) {
      const outerFiber = codexPlusReadReactFiber(row);
      if (outerFiber && outerFiber !== primaryFiber) fiberStarts.push(outerFiber);
    }

    const visitedFibers = new Set();
    for (const startFiber of fiberStarts) {
      for (let fiber = startFiber, depth = 0; fiber && depth < 48; depth += 1, fiber = fiber.return) {
        if (visitedFibers.has(fiber)) break;
        visitedFibers.add(fiber);
        const candidates = [
          fiber.memoizedProps,
          fiber.pendingProps,
          fiber.memoizedProps?.children?.props,
          fiber.pendingProps?.children?.props,
        ];
        for (const props of candidates) {
          if (!props || typeof props !== "object") continue;
          const itemEntry = props.item?.threadEntry && typeof props.item.threadEntry === "object"
            ? props.item.threadEntry
            : null;
          const rawPropIds = [
            props.conversationId,
            props.sidebarThreadKey,
            props.threadKey,
            props.threadId,
            props.threadSummary?.id,
            props.threadSummary?.conversationId,
            props.thread?.id,
            props.thread?.conversationId,
            itemEntry?.conversationId,
            itemEntry?.key,
            props.entryFallback?.conversationId,
            props.entryFallback?.key,
            props.hoverCardSource?.threadKey,
          ];
          const propIds = rawPropIds.map(codexPlusParseScopedThreadId).filter((p) => p.uuid);
          if (rowUuid && propIds.length > 0 && !propIds.some((p) => p.uuid === rowUuid)) {
            continue;
          }
          if (!rowUuid && propIds.length > 0) {
            rowUuid = propIds[0].uuid;
          }
          for (const rawId of rawPropIds) {
            if (typeof rawId === "string" && rawId.trim()) {
              const parsed = codexPlusParseScopedThreadId(rawId);
              if (!rowUuid || !parsed.uuid || parsed.uuid === rowUuid) addThreadKey(rawId);
            }
          }

          const source = props.hoverCardSource && typeof props.hoverCardSource === "object" ? props.hoverCardSource : null;
          const summary = props.threadSummary && typeof props.threadSummary === "object" ? props.threadSummary : null;
          const thread = props.thread && typeof props.thread === "object" ? props.thread : null;
          const isMatchedThreadFrame = propIds.length > 0 || Boolean(itemEntry);
          const group = isMatchedThreadFrame && props.group && typeof props.group === "object" ? props.group : null;

          addProjectId(props.hoverCardProjectId);
          addProjectId(source?.projectId);
          addProjectId(summary?.projectId);
          addProjectId(thread?.projectId);
          if (isMatchedThreadFrame) {
            addProjectId(props.projectId);
            addProjectId(group?.projectId);
            addProjectId(props.workspaceId);
            addCwd(props.displayCwd);
            addCwd(props.workspaceRoot);
            addCwd(props.cwd);
            addCwd(itemEntry?.cwd);
            addCwd(props.entryFallback?.cwd);
          } else {
            addCwd(props.displayCwd);
          }
          addCwd(summary?.cwd);
          addCwd(source?.cwd);
          addCwd(thread?.cwd);

          addProjectLabel(props.hoverCardProjectLabel);
          addProjectLabel(source?.projectLabel);
          addProjectLabel(summary?.projectLabel);
          if (isMatchedThreadFrame) {
            addProjectLabel(props.projectLabel);
            addProjectLabel(group?.label);
            addProjectLabel(group?.name);
          }

          if (hostFromRow) continue;
          const fiberHost = [
            isMatchedThreadFrame ? props.hostId : null,
            summary?.hostId,
            source?.hostId,
            thread?.hostId,
            itemEntry?.hostId,
            props.entryFallback?.hostId,
            ...propIds.map((p) => p.hostId),
          ].find((v) => typeof v === "string" && v.trim() && v.trim() !== "local");
          if (!hostId && fiberHost) hostId = fiberHost.trim();
          if (
            fiberHost
            || (isMatchedThreadFrame && props.projectKind === "remote")
            || source?.projectKind === "remote"
            || summary?.projectKind === "remote"
          ) {
            isRemote = true;
          }
        }
      }
    }

    return {
      inProjectContainer,
      inChatsSection: containerCid === "chats",
      listId,
      threadKeys: [...threadKeySet],
      projectIds: [...projectIdSet],
      cwds: [...cwdSet],
      projectLabels: [...projectLabelSet],
      hostId,
      isRemote,
    };
  }

  function resolveCodexSidebarThreadProjectKey(threadMeta, lookup) {
    if (!threadMeta || !lookup) return "";
    const {
      scannedThreadProjects,
      threadProjectMap,
      projectsByAlias,
      projectPaths,
      projectsByName,
    } = lookup;
    // 不同服务器常有相同的路径和项目名：先排除其他主机的项目，剩下唯一一个才算匹配。
    const onlyProjectOnThreadHost = (projects = []) => {
      const host = threadMeta.hostId;
      const keys = new Set(projects.filter((project) => {
        if (!host) return true;
        if (host === "local") return project.kind !== "remote";
        return project.kind === "remote" && (!project.hostId || project.hostId === host);
      }).map((project) => project.projectKey));
      return keys.size === 1 ? [...keys][0] : "";
    };

    // 1. 优先按线程键 / UUID 查原生项目成员表（来自 group.threadKeys，覆盖所有已移入/折叠/worktree 对话）。
    for (const tk of threadMeta.threadKeys || []) {
      const key = scannedThreadProjects?.[tk] ?? threadProjectMap?.[tk];
      if (key !== undefined) return key;
    }

    // 2. 按项目 ID、listId 与精确 cwd 路径查别名表；项目 ID 本身唯一，只有路径需要区分主机。
    for (const rawId of threadMeta.projectIds || []) {
      for (const variant of codexPlusSidebarProjectAliasVariants(rawId)) {
        const projects = projectsByAlias?.get(variant);
        if (!projects) continue;
        const key = isCodexPlusSidebarAbsolutePath(variant) ? onlyProjectOnThreadHost(projects) : projects[0].projectKey;
        if (key) return key;
      }
    }

    // 3. 按 displayCwd / cwd 目录最长前缀匹配项目路径（支持子目录对话，并区分本机/远程主机）。
    if (Array.isArray(projectPaths) && projectPaths.length > 0 && Array.isArray(threadMeta.cwds) && threadMeta.cwds.length > 0) {
      const threadKind = threadMeta.isRemote ? "remote" : "local";
      let bestKey = "";
      let bestLen = -1;
      for (const rawCwd of threadMeta.cwds) {
        const cwd = normalizeCodexPlusSidebarPath(rawCwd);
        if (!cwd) continue;
        for (const entry of projectPaths) {
          if (!entry?.path || !entry.projectKey) continue;
          if (entry.kind !== threadKind) continue;
          if (threadKind === "remote" && threadMeta.hostId && entry.hostId && entry.hostId !== threadMeta.hostId) continue;
          const p = entry.path;
          if (cwd === p || cwd.startsWith(`${p}/`) || cwd.startsWith(`${p}\\`)) {
            if (p.length > bestLen) {
              bestLen = p.length;
              bestKey = entry.projectKey;
            }
          }
        }
      }
      if (bestKey) return bestKey;
    }

    // 4. 兜底按唯一项目名称匹配。
    for (const label of threadMeta.projectLabels || []) {
      const key = onlyProjectOnThreadHost(projectsByName?.get(label));
      if (key) return key;
    }
    return "";
  }

  function classifyCodexSidebarThreadMeta(meta) {
    if (!meta || !meta.isRemote) return { kind: "local", hostId: "local", hostLabel: null };
    const cleanHost = meta.hostId && meta.hostId !== "local" ? meta.hostId.trim() : null;
    return { kind: "remote", hostId: cleanHost, hostLabel: codexPlusSidebarEnvShortHost(cleanHost, "") || "远程" };
  }

  function classifyCodexSidebarThread(row) {
    if (!row) return { kind: "local", hostId: "local", hostLabel: null };
    return classifyCodexSidebarThreadMeta(readCodexSidebarThreadProjectMeta(row));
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
    if (kind === "edit") {
      return '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/></svg>';
    }
    if (kind === "plus") {
      return '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M12 5v14M5 12h14"/></svg>';
    }
    if (kind === "back") {
      return '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m15 18-6-6 6-6"/></svg>';
    }
    if (kind === "caret-right") {
      return '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="m9 6 6 6-6 6"/></svg>';
    }
    return "";
  }

  function codexPlusSidebarEnvFilterExtension(ctx) {
    let disposed = false;
    let menuOpen = false;
    let menuView = "list";
    let remoteExpanded = true;
    let composingInput = null;
    let hostQuery = "";
    let showHiddenHosts = false;
    let editingGroupId = null;
    let draftGroupName = "";
    let draftGroupColor = codexPlusSidebarEnvGroupColors[0];
    let draftProjectKeys = new Set();
    let groupProjectQuery = "";
    let manualHiddenHosts = normalizeCodexPlusSidebarHostIdSet(ctx.storage.get("hiddenHosts", []));
    let customGroups = normalizeCodexPlusSidebarCustomGroups(ctx.storage.get("customGroups", []));
    let projectGroups = normalizeCodexPlusSidebarProjectGroups(ctx.storage.get("projectGroups", {}), customGroups);
    let projectLabels = normalizeCodexPlusSidebarProjectLabels(ctx.storage.get("projectLabels", {}), new Set(Object.keys(projectGroups)));
    let knownProjects = normalizeCodexPlusSidebarKnownProjects(ctx.storage.get("knownProjects", []));
    let threadProjectMap = normalizeCodexPlusSidebarThreadProjectMap(ctx.storage.get("threadProjectMap", {}));
    let currentEnv = normalizeCodexPlusSidebarEnv(ctx.storage.get("filter", "all"));
    if (codexPlusSidebarEnvGroupGone(currentEnv, customGroups)) currentEnv = "all";
    let knownRemoteHosts = new Map();
    let catalogReady = false;
    let lastStats = {
      totalProjects: 0,
      localProjects: 0,
      localThreads: 0,
      remoteProjects: 0,
      remoteThreads: 0,
      visibleProjects: 0,
      visibleThreads: 0,
      hosts: [],
      projects: [],
      groupCounts: {},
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
    };

    const saveGroupPrefs = () => {
      customGroups = normalizeCodexPlusSidebarCustomGroups(customGroups);
      projectGroups = normalizeCodexPlusSidebarProjectGroups(projectGroups, customGroups);
      projectLabels = normalizeCodexPlusSidebarProjectLabels(projectLabels, new Set(Object.keys(projectGroups)));
      ctx.storage.set("customGroups", customGroups);
      ctx.storage.set("projectGroups", projectGroups);
      ctx.storage.set("projectLabels", projectLabels);
    };

    const resetEditDraft = () => {
      menuView = "list";
      composingInput = null;
      editingGroupId = null;
      draftGroupName = "";
      draftGroupColor = codexPlusSidebarEnvGroupColors[0];
      draftProjectKeys = new Set();
      groupProjectQuery = "";
    };

    const closeMenu = () => {
      menuOpen = false;
      composingInput = null;
      hostQuery = "";
      showHiddenHosts = false;
      resetEditDraft();
    };

    const syncKnownRemoteHosts = (snapshot) => {
      catalogReady = snapshot?.ready === true;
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

    const findCustomGroup = (id) => customGroups.find((g) => g.id === id) || null;

    const pillDescriptor = () => {
      const activeHostId = currentEnv.startsWith("host:") ? currentEnv.slice(5) : "";
      const activeGroupId = currentEnv.startsWith("group:") ? currentEnv.slice(6) : "";
      const onlineCount = lastStats.hosts.filter((h) => describeCodexSidebarHostStatus(h).dot === "online").length;
      if (currentEnv === "local") {
        return { label: "本机", dot: "online", dotColor: null, title: "仅显示本机默认分组项目与对话" };
      }
      if (currentEnv === "remote") {
        return { label: "远程", dot: onlineCount > 0 ? "online" : "offline", dotColor: null, title: `仅显示远程默认分组项目（${onlineCount}/${lastStats.hosts.length} 在线）` };
      }
      if (activeGroupId) {
        const group = findCustomGroup(activeGroupId);
        if (group) {
          return { label: group.name, dot: "custom", dotColor: group.color, title: `仅显示自定义分组「${group.name}」的项目` };
        }
      }
      if (activeHostId) {
        const host = lastStats.hosts.find((h) => h.hostId === activeHostId);
        const status = describeCodexSidebarHostStatus(host || { connected: false, state: null, failures: 0 });
        const name = host?.label || codexPlusSidebarEnvShortHost(activeHostId, "") || activeHostId;
        return { label: name, dot: status.dot, dotColor: null, title: `当前仅显示 ${name}${status.text ? `（${status.text}）` : ""}` };
      }
      return { label: "全部", dot: null, dotColor: null, title: `切换侧栏分组与环境（远程 ${onlineCount}/${lastStats.hosts.length} 在线）` };
    };

    const buildGroupCandidates = () => {
      const byKey = new Map();
      for (const proj of lastStats.projects) {
        if (!proj.projectKey) continue;
        byKey.set(proj.projectKey, { ...proj, present: true });
      }
      // 活动视图（小铃铛）下侧栏不展示项目标题，用最近缓存过的项目清单补齐勾选候选。
      for (const cached of knownProjects) {
        if (!cached.projectKey || byKey.has(cached.projectKey)) continue;
        byKey.set(cached.projectKey, { ...cached, present: false });
      }
      // 保留离线或暂未挂载在侧栏的已归属项目，避免编辑保存时误丢成员。
      for (const key of new Set([...Object.keys(projectGroups), ...draftProjectKeys])) {
        if (!key || byKey.has(key)) continue;
        const cached = projectLabels[key];
        byKey.set(key, {
          projectKey: key,
          name: cached?.name || key,
          kind: cached?.kind === "remote" ? "remote" : "local",
          hostId: cached?.hostId || null,
          hostLabel: cached?.hostLabel || null,
          aliases: cached?.aliases || [],
          present: false,
        });
      }
      return [...byKey.values()];
    };

    const renderGroupEditHtml = () => {
      const isNew = !editingGroupId;
      const candidates = buildGroupCandidates();
      const q = groupProjectQuery.trim().toLowerCase();
      const filtered = q
        ? candidates.filter((p) => `${p.name} ${p.hostLabel || "本机"} ${p.projectKey}`.toLowerCase().includes(q))
        : candidates;
      const localList = filtered.filter((p) => p.kind === "local");
      const remoteList = filtered.filter((p) => p.kind === "remote");
      const showProjectSearch = candidates.length > 5 || Boolean(q);
      const groupNameById = new Map(customGroups.map((g) => [g.id, g.name]));

      const renderCheckRow = (proj) => {
        const checked = draftProjectKeys.has(proj.projectKey);
        const assignedId = projectGroups[proj.projectKey] || "";
        const assignedOther = assignedId && assignedId !== editingGroupId ? groupNameById.get(assignedId) : "";
        const meta = assignedOther
          ? `当前: ${assignedOther}`
          : (proj.kind === "remote" ? (proj.hostLabel || "远程") : (proj.present ? "本机" : "未在当前列表"));
        return `
          <button type="button" class="codex-plus-env-check-row" role="menuitemcheckbox" aria-checked="${String(checked)}" data-codex-env-group-member="${escapeHtml(proj.projectKey)}">
            <span class="codex-plus-env-check-left">
              <span class="codex-plus-env-checkbox" data-checked="${String(checked)}" aria-hidden="true">${checked ? codexPlusSidebarEnvExtensionIcon("check") : ""}</span>
              <span class="codex-plus-env-row-name">${escapeHtml(proj.name)}</span>
            </span>
            <span class="codex-plus-env-meta">${escapeHtml(meta)}</span>
          </button>`;
      };

      const listBody = candidates.length === 0
        ? `<div class="codex-plus-env-hint">当前侧栏未检测到项目列表；切到含项目的视图后可再回来勾选，现在也可先保存空分组。</div>`
        : (filtered.length === 0
          ? `<div class="codex-plus-env-menu-empty">没有匹配的项目</div>`
          : `${localList.length ? `<div class="codex-plus-env-section-head"><span>本机项目</span></div>${localList.map(renderCheckRow).join("")}` : ""}
             ${remoteList.length ? `<div class="codex-plus-env-section-head"><span>远程 SSH 项目</span></div>${remoteList.map(renderCheckRow).join("")}` : ""}`);

      return `
        <div class="codex-plus-env-edit-head">
          <button type="button" class="codex-plus-env-section-action" data-codex-env-group-back="true">
            ${codexPlusSidebarEnvExtensionIcon("back")}<span>返回</span>
          </button>
          <span class="codex-plus-env-edit-title">${isNew ? "新建自定义分组" : "编辑分组"}</span>
          <span style="width:40px"></span>
        </div>
        <div class="codex-plus-env-edit-meta">
          <input type="text" class="codex-plus-env-name-input" data-codex-env-group-name="true" value="${escapeHtml(draftGroupName)}" maxlength="40" placeholder="输入分组名称，如 论文实验" aria-label="自定义分组名称" />
          <div class="codex-plus-env-color-row">
            <span>颜色圆点</span>
            <span class="codex-plus-env-color-dots">
              ${codexPlusSidebarEnvGroupColors.map((hex) => `
                <button type="button" class="codex-plus-env-color-dot" data-codex-env-group-color="${hex}" data-selected="${String(draftGroupColor === hex)}" style="background:${hex}" aria-label="选择颜色 ${hex}"></button>
              `).join("")}
            </span>
          </div>
        </div>
        ${showProjectSearch ? `
          <div class="codex-plus-env-search-wrap">
            <span class="codex-plus-env-search-icon" aria-hidden="true">${codexPlusSidebarEnvExtensionIcon("search")}</span>
            <input type="search" class="codex-plus-env-search" data-codex-env-group-search="true" value="${escapeHtml(groupProjectQuery)}" placeholder="筛选要移入的项目…" aria-label="筛选要移入的项目" />
          </div>` : ""}
        <div class="codex-plus-env-check-list">${listBody}</div>
        <div class="codex-plus-env-footer">
          ${!isNew
            ? `<button type="button" class="codex-plus-env-danger-btn" data-codex-env-group-delete="true">删除分组</button>`
            : `<span class="codex-plus-env-meta" data-codex-env-group-count="true">已选 ${draftProjectKeys.size} 项</span>`}
          <button type="button" class="codex-plus-env-save-btn" data-codex-env-group-save="true">保存${draftProjectKeys.size > 0 ? `（${draftProjectKeys.size}）` : ""}</button>
        </div>`;
    };

    const renderMenuInnerHtml = () => {
      if (menuView === "edit") return renderGroupEditHtml();

      const activeHostId = currentEnv.startsWith("host:") ? currentEnv.slice(5) : "";
      const allHosts = lastStats.hosts;
      const { visibleHosts, hiddenHosts } = partitionCodexSidebarHosts(allHosts, {
        activeHostId,
        manualHidden: manualHiddenHosts,
      });
      const q = hostQuery.trim().toLowerCase();
      const hiddenSet = new Set(hiddenHosts.map((h) => h.hostId));
      const showSearch = allHosts.length > 3 || customGroups.length > 3 || Boolean(q);
      const listHosts = q
        ? allHosts.filter((h) => `${h.label} ${h.hostId}`.toLowerCase().includes(q))
        : (showHiddenHosts ? [...visibleHosts, ...hiddenHosts] : visibleHosts);
      const listGroups = q
        ? customGroups.filter((g) => g.name.toLowerCase().includes(q))
        : customGroups;

      const allCount = subtleCountText(lastStats.totalProjects, lastStats.localThreads + lastStats.remoteThreads);
      const localCount = subtleCountText(lastStats.localProjects, lastStats.localThreads);
      const remoteCount = subtleCountText(lastStats.remoteProjects, lastStats.remoteThreads);
      const onlineCount = allHosts.filter((h) => describeCodexSidebarHostStatus(h).dot === "online").length;
      const remoteDot = onlineCount > 0 ? "online" : "offline";

      const renderHostRow = (host, indented) => {
        const val = `host:${host.hostId}`;
        const isSelected = currentEnv === val;
        const isHiddenRow = hiddenSet.has(host.hostId);
        const status = describeCodexSidebarHostStatus(host);
        const countStr = subtleCountText(host.projectCount, host.threadCount);
        const metaText = status.tone ? status.text : (countStr || status.text);
        return `
          <div class="codex-plus-env-row" data-active="${String(isSelected)}" data-hidden-item="${String(isHiddenRow)}" data-indent="${String(indented)}">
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

      const renderCustomGroupRow = (group) => {
        const val = `group:${group.id}`;
        const isSelected = currentEnv === val;
        const countNum = Number(lastStats.groupCounts[group.id]) || 0;
        return `
          <div class="codex-plus-env-row" data-active="${String(isSelected)}">
            <button type="button" class="codex-plus-env-pick-btn" data-codex-env-pick="${escapeHtml(val)}">
              <span class="codex-plus-env-row-left">
                <span class="codex-plus-env-dot" data-status="custom" style="background:${escapeHtml(group.color)}"></span>
                <span class="codex-plus-env-row-name">${escapeHtml(group.name)}</span>
              </span>
              <span class="codex-plus-env-row-right">
                ${countNum > 0 ? `<span class="codex-plus-env-meta">${escapeHtml(String(countNum))}</span>` : ""}
                ${isSelected ? `<span class="codex-plus-env-check" aria-hidden="true">${codexPlusSidebarEnvExtensionIcon("check")}</span>` : ""}
              </span>
            </button>
            <button type="button" class="codex-plus-env-row-icon-btn" data-codex-env-edit-group="${escapeHtml(group.id)}" title="编辑分组与项目" aria-label="编辑分组 ${escapeHtml(group.name)}">
              ${codexPlusSidebarEnvExtensionIcon("edit")}
            </button>
          </div>`;
      };

      const showHostsBlock = q ? listHosts.length > 0 : (remoteExpanded && (listHosts.length > 0 || hiddenHosts.length > 0));
      const searchPlaceholder = customGroups.length > 0
        ? "搜索分组或服务器…"
        : `搜索 ${allHosts.length} 台服务器…`;

      const defaultSection = !q ? `
        <div class="codex-plus-env-row" data-active="${String(currentEnv === "all")}">
          <button type="button" class="codex-plus-env-pick-btn" data-codex-env-pick="all">
            <span class="codex-plus-env-row-left"><span class="codex-plus-env-row-name">全部环境</span></span>
            <span class="codex-plus-env-row-right">
              ${allCount ? `<span class="codex-plus-env-meta">${escapeHtml(allCount)}</span>` : ""}
              ${currentEnv === "all" ? `<span class="codex-plus-env-check" aria-hidden="true">${codexPlusSidebarEnvExtensionIcon("check")}</span>` : ""}
            </span>
          </button>
        </div>
        <div class="codex-plus-env-section-head"><span>默认分组</span></div>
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
        <div class="codex-plus-env-row" data-active="${String(currentEnv === "remote")}">
          <button type="button" class="codex-plus-env-pick-btn" data-codex-env-pick="remote">
            <span class="codex-plus-env-row-left">
              <span class="codex-plus-env-dot" data-status="${remoteDot}"></span>
              <span class="codex-plus-env-row-name">远程</span>
            </span>
            <span class="codex-plus-env-row-right">
              ${remoteCount ? `<span class="codex-plus-env-meta">${escapeHtml(remoteCount)}</span>` : ""}
              ${currentEnv === "remote" ? `<span class="codex-plus-env-check" aria-hidden="true">${codexPlusSidebarEnvExtensionIcon("check")}</span>` : ""}
            </span>
          </button>
          ${allHosts.length > 0 ? `
            <button type="button" class="codex-plus-env-row-icon-btn" data-codex-env-toggle-remote="true" aria-expanded="${String(remoteExpanded)}" title="${remoteExpanded ? "收起 SSH 服务器" : "展开 SSH 服务器"}" aria-label="${remoteExpanded ? "收起 SSH 服务器" : "展开 SSH 服务器"}">
              ${codexPlusSidebarEnvExtensionIcon(remoteExpanded ? "caret" : "caret-right")}
            </button>` : ""}
        </div>` : "";

      const customSection = !q ? `
        <div class="codex-plus-env-sep"></div>
        <div class="codex-plus-env-section-head">
          <span>自定义分组</span>
          <button type="button" class="codex-plus-env-section-action" data-codex-env-new-group="true">
            ${codexPlusSidebarEnvExtensionIcon("plus")}<span>新建</span>
          </button>
        </div>
        ${listGroups.length
          ? listGroups.map(renderCustomGroupRow).join("")
          : `<div class="codex-plus-env-hint">暂无自定义分组，点「+ 新建」可自由归类本机和远程项目</div>`}` : (listGroups.length ? listGroups.map(renderCustomGroupRow).join("") : "");

      const searchEmpty = q && listHosts.length === 0 && listGroups.length === 0
        ? `<div class="codex-plus-env-menu-empty">没有匹配的分组或服务器</div>`
        : "";

      return `
        ${showSearch ? `
          <div class="codex-plus-env-search-wrap">
            <span class="codex-plus-env-search-icon" aria-hidden="true">${codexPlusSidebarEnvExtensionIcon("search")}</span>
            <input type="search" class="codex-plus-env-search" data-codex-env-search="true" value="${escapeHtml(hostQuery)}" placeholder="${escapeHtml(searchPlaceholder)}" aria-label="搜索分组或远程服务器" />
          </div>` : ""}
        <div class="codex-plus-env-list">
          ${defaultSection}
          ${showHostsBlock ? listHosts.map((h) => renderHostRow(h, !q)).join("") : ""}
          ${!q && remoteExpanded && hiddenHosts.length > 0 ? `
            <button type="button" class="codex-plus-env-more-btn" data-codex-env-toggle-hidden="true">
              <span>${showHiddenHosts ? "收起已隐藏主机" : `展开其余 ${hiddenHosts.length} 台主机`}</span>
              <span>${showHiddenHosts ? "▴" : "▾"}</span>
            </button>` : ""}
          ${customSection}
          ${searchEmpty}
        </div>
        <div class="codex-plus-env-footer">
          <button type="button" class="codex-plus-env-footer-btn" data-codex-env-new-group="true">+ 新建分组</button>
          <button type="button" class="codex-plus-env-footer-btn" data-codex-env-open-manager="true">+ 管理 SSH</button>
        </div>`;
    };

    const renderSwitcherHtml = () => {
      const pill = pillDescriptor();
      const usePortal = Boolean(document.body && typeof document.body.appendChild === "function");
      const menuInnerHtml = menuOpen ? renderMenuInnerHtml() : "";
      const dotStyle = pill.dotColor ? ` style="background:${escapeHtml(pill.dotColor)}"` : "";
      const rootHtml = `
        <button type="button" class="codex-plus-env-pill-btn" data-codex-env-toggle="true" data-filtered="${String(currentEnv !== "all")}" data-open="${String(menuOpen)}" aria-expanded="${String(menuOpen)}" aria-haspopup="menu" title="${escapeHtml(pill.title)}">
          ${pill.dot ? `<span class="codex-plus-env-dot" data-status="${pill.dot}"${dotStyle}></span>` : ""}
          <span class="codex-plus-env-pill-label">${escapeHtml(pill.label)}</span>
          <span class="codex-plus-env-caret" aria-hidden="true">${codexPlusSidebarEnvExtensionIcon("caret")}</span>
        </button>
        ${!usePortal && menuOpen ? `<div class="codex-plus-env-menu" data-inline="true" role="menu" aria-label="切换侧栏分组与环境">${menuInnerHtml}</div>` : ""}`;
      return { rootHtml, menuInnerHtml, usePortal };
    };

    const focusMenuInput = (root, selector = "[data-codex-env-search]", selectionPos = null) => {
      const portal = document.getElementById(codexPlusSidebarEnvPortalId);
      const input = portal?.querySelector?.(selector) || root?.querySelector?.(selector);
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

    const openEditGroup = (groupId, root) => {
      menuOpen = true;
      menuView = "edit";
      groupProjectQuery = "";
      if (groupId) {
        const existing = findCustomGroup(groupId);
        if (!existing) {
          resetEditDraft();
          renderSwitcher(root, true);
          return;
        }
        editingGroupId = existing.id;
        draftGroupName = existing.name;
        draftGroupColor = existing.color;
        draftProjectKeys = new Set(
          Object.entries(projectGroups)
            .filter(([, gid]) => gid === existing.id)
            .map(([key]) => key),
        );
      } else {
        editingGroupId = null;
        draftGroupName = "";
        draftGroupColor = codexPlusSidebarEnvGroupColors[customGroups.length % codexPlusSidebarEnvGroupColors.length];
        draftProjectKeys = new Set();
      }
      renderSwitcher(root, true);
      focusMenuInput(root, "[data-codex-env-group-name]");
    };

    const commitEditGroup = () => {
      const portal = document.getElementById(codexPlusSidebarEnvPortalId);
      const root = document.getElementById(codexPlusSidebarEnvRootId);
      const nameInput = portal?.querySelector?.("[data-codex-env-group-name]") || root?.querySelector?.("[data-codex-env-group-name]");
      if (nameInput && typeof nameInput.value === "string") draftGroupName = nameInput.value;
      const cleanName = draftGroupName.trim().slice(0, 40) || `分组 ${customGroups.length + 1}`;
      const cleanColor = normalizeCodexPlusSidebarGroupColor(draftGroupColor, customGroups.length);
      let targetId = editingGroupId;
      if (!targetId) {
        const usedIds = new Set(customGroups.map((g) => g.id));
        do {
          targetId = `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        } while (usedIds.has(targetId));
        customGroups = [...customGroups, { id: targetId, name: cleanName, color: cleanColor }];
      } else {
        customGroups = customGroups.map((g) => (g.id === targetId ? { ...g, name: cleanName, color: cleanColor } : g));
      }

      const nextAssignments = { ...projectGroups };
      for (const [key, gid] of Object.entries(nextAssignments)) {
        if (gid === targetId && !draftProjectKeys.has(key)) delete nextAssignments[key];
      }
      const scannedByKey = new Map([
        ...knownProjects.map((p) => [p.projectKey, p]),
        ...lastStats.projects.map((p) => [p.projectKey, p]),
      ]);
      const nextLabels = { ...projectLabels };
      for (const key of draftProjectKeys) {
        nextAssignments[key] = targetId;
        const live = scannedByKey.get(key);
        if (live) {
          nextLabels[key] = {
            name: live.name,
            kind: live.kind,
            hostId: live.hostId || null,
            hostLabel: live.hostLabel || null,
            aliases: live.aliases || [],
          };
        }
      }
      projectGroups = nextAssignments;
      projectLabels = nextLabels;
      saveGroupPrefs();
      resetEditDraft();
      saveEnv(`group:${targetId}`);
      applyAll(true);
    };

    const removeEditingGroup = () => {
      if (!editingGroupId) return;
      const targetId = editingGroupId;
      customGroups = customGroups.filter((g) => g.id !== targetId);
      const nextAssignments = {};
      for (const [key, gid] of Object.entries(projectGroups)) {
        if (gid !== targetId) nextAssignments[key] = gid;
      }
      projectGroups = nextAssignments;
      saveGroupPrefs();
      if (currentEnv === `group:${targetId}`) saveEnv("all");
      resetEditDraft();
      applyAll(true);
    };

    const attachUiEvents = (el, getRoot) => {
      const resolveEventElement = (target) => {
        if (!target) return null;
        if (typeof Element !== "undefined" && target instanceof Element) return target;
        if (typeof target.closest === "function" || typeof target.matches === "function") return target;
        return target.parentElement || null;
      };
      const isTrackedInput = (node) => Boolean(
        node?.matches?.("[data-codex-env-search]")
        || node?.matches?.("[data-codex-env-group-name]")
        || node?.matches?.("[data-codex-env-group-search]"),
      );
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
            } else {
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
            menuView = "list";
            renderSwitcher(root, true);
            focusMenuInput(root, "[data-codex-env-search]");
          }
          return;
        }

        if (target.closest("[data-codex-env-toggle-remote]")) {
          event.preventDefault();
          event.stopPropagation();
          remoteExpanded = !remoteExpanded;
          renderSwitcher(root, true);
          return;
        }

        if (target.closest("[data-codex-env-new-group]")) {
          event.preventDefault();
          event.stopPropagation();
          openEditGroup(null, root);
          return;
        }

        const editGroupBtn = target.closest("[data-codex-env-edit-group]");
        if (editGroupBtn) {
          event.preventDefault();
          event.stopPropagation();
          openEditGroup(editGroupBtn.getAttribute("data-codex-env-edit-group"), root);
          return;
        }

        if (target.closest("[data-codex-env-group-back]")) {
          event.preventDefault();
          event.stopPropagation();
          resetEditDraft();
          renderSwitcher(root, true);
          return;
        }

        const colorBtn = target.closest("[data-codex-env-group-color]");
        if (colorBtn) {
          event.preventDefault();
          event.stopPropagation();
          draftGroupColor = normalizeCodexPlusSidebarGroupColor(colorBtn.getAttribute("data-codex-env-group-color"), 0);
          renderSwitcher(root, true);
          return;
        }

        const memberBtn = target.closest("[data-codex-env-group-member]");
        if (memberBtn) {
          event.preventDefault();
          event.stopPropagation();
          const key = memberBtn.getAttribute("data-codex-env-group-member");
          if (key) {
            const nextChecked = !draftProjectKeys.has(key);
            if (nextChecked) draftProjectKeys.add(key);
            else draftProjectKeys.delete(key);
            // 原地更新勾选态和底部计数，避免重绘整块 innerHTML 把滚动列表弹回顶部。
            const box = memberBtn.querySelector?.(".codex-plus-env-checkbox");
            const container = document.getElementById(codexPlusSidebarEnvPortalId) || root;
            const saveBtn = container?.querySelector?.("[data-codex-env-group-save]");
            if (box && saveBtn) {
              memberBtn.setAttribute?.("aria-checked", String(nextChecked));
              box.setAttribute?.("data-checked", String(nextChecked));
              box.innerHTML = nextChecked ? codexPlusSidebarEnvExtensionIcon("check") : "";
              saveBtn.textContent = `保存${draftProjectKeys.size > 0 ? `（${draftProjectKeys.size}）` : ""}`;
              const countEl = container.querySelector?.("[data-codex-env-group-count]");
              if (countEl) countEl.textContent = `已选 ${draftProjectKeys.size} 项`;
              lastRenderKey = buildRenderKey();
            } else {
              renderSwitcher(root, true);
            }
          }
          return;
        }

        if (target.closest("[data-codex-env-group-save]")) {
          event.preventDefault();
          event.stopPropagation();
          commitEditGroup();
          return;
        }

        if (target.closest("[data-codex-env-group-delete]")) {
          event.preventDefault();
          event.stopPropagation();
          removeEditingGroup();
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

      const onTextInput = (event) => {
        const target = resolveEventElement(event.target);
        if (!target) return;
        if (target.matches?.("[data-codex-env-group-name]")) {
          draftGroupName = target.value;
          return;
        }
        if (target.matches?.("[data-codex-env-search]")) {
          hostQuery = target.value;
          const pos = target.selectionStart;
          const root = getRoot();
          renderSwitcher(root, true);
          focusMenuInput(root, "[data-codex-env-search]", pos);
          return;
        }
        if (target.matches?.("[data-codex-env-group-search]")) {
          groupProjectQuery = target.value;
          const pos = target.selectionStart;
          const root = getRoot();
          renderSwitcher(root, true);
          focusMenuInput(root, "[data-codex-env-group-search]", pos);
        }
      };
      // 拼音组字期间重绘会替换输入框、打断输入法；组字结束再按最终文字筛选。
      el.addEventListener("compositionstart", (event) => {
        const target = resolveEventElement(event.target);
        if (isTrackedInput(target)) composingInput = target;
      });
      el.addEventListener("input", (event) => {
        if (!event.isComposing && event.target !== composingInput) onTextInput(event);
      });
      el.addEventListener("compositionend", (event) => {
        if (event.target !== composingInput) return;
        composingInput = null;
        onTextInput(event);
      });
      el.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" || event.isComposing || composingInput) return;
        const target = resolveEventElement(event.target);
        if (target?.matches?.("[data-codex-env-group-name]")) {
          event.preventDefault();
          event.stopPropagation();
          draftGroupName = target.value;
          commitEditGroup();
        }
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
        portal.setAttribute("aria-label", "切换侧栏分组与环境");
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
      const activeGroupId = currentEnv.startsWith("group:") ? currentEnv.slice(6) : "";
      const activeHost = activeHostId ? lastStats.hosts.find((h) => h.hostId === activeHostId) : null;
      const html = `
        <span>${activeGroupId ? "当前分组暂无已显示内容" : "当前环境暂无已显示内容"}</span>
        <span class="codex-plus-env-empty-actions">
          ${activeGroupId ? `<button type="button" class="codex-plus-env-inline-link" data-codex-env-edit-group="${escapeHtml(activeGroupId)}">编辑分组</button>` : ""}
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

    const buildRenderKey = () => JSON.stringify([
      currentEnv,
      menuOpen,
      menuView,
      remoteExpanded,
      hostQuery,
      showHiddenHosts,
      [...manualHiddenHosts].sort(),
      customGroups,
      projectGroups,
      editingGroupId,
      draftGroupColor,
      [...draftProjectKeys].sort(),
      groupProjectQuery,
      lastStats.totalProjects,
      lastStats.localProjects,
      lastStats.localThreads,
      lastStats.remoteProjects,
      lastStats.remoteThreads,
      lastStats.visibleProjects,
      lastStats.visibleThreads,
      lastStats.groupCounts,
      lastStats.hosts.map((h) => [h.hostId, h.label, h.projectCount, h.threadCount, h.connected, h.state, h.probeStatus, h.autoConnect, h.failures]),
      menuView === "edit" ? lastStats.projects.map((p) => [p.projectKey, p.name, p.kind, p.hostLabel]) : [],
    ]);

    const renderSwitcher = (root, force = false) => {
      if (!root) return;
      // 设置刷新也不能打断组字。输入框被宿主重建时，旧节点可能收不到 compositionend。
      if (composingInput?.isConnected === false) composingInput = null;
      if (composingInput) return;
      const key = buildRenderKey();
      const prevPortal = document.getElementById(codexPlusSidebarEnvPortalId);
      const needsPortal = menuOpen && document.body?.appendChild && prevPortal?.parentElement !== document.body;
      if (!force && key === lastRenderKey && !needsPortal) {
        if (menuOpen && prevPortal) positionMenuPortal(root, prevPortal);
        return;
      }

      const prevMenuContainer = prevPortal || root;
      const prevCheckScrollTop = prevMenuContainer?.querySelector?.(".codex-plus-env-check-list")?.scrollTop || 0;
      const prevListScrollTop = prevMenuContainer?.querySelector?.(".codex-plus-env-list")?.scrollTop || 0;

      const activeEl = typeof document !== "undefined" ? document.activeElement : null;
      let focusedSelector = null;
      let caretPos = null;
      if (activeEl && (root.contains?.(activeEl) || prevPortal?.contains?.(activeEl))) {
        if (activeEl.matches?.("[data-codex-env-search]")) focusedSelector = "[data-codex-env-search]";
        else if (activeEl.matches?.("[data-codex-env-group-name]")) {
          focusedSelector = "[data-codex-env-group-name]";
          draftGroupName = activeEl.value ?? draftGroupName;
        } else if (activeEl.matches?.("[data-codex-env-group-search]")) focusedSelector = "[data-codex-env-group-search]";
        if (focusedSelector) caretPos = activeEl.selectionStart;
      }

      lastRenderKey = key;
      const rendered = renderSwitcherHtml();
      root.innerHTML = rendered.rootHtml;
      let nextMenuContainer = root;
      if (rendered.usePortal && menuOpen) {
        const portal = ensureMenuPortal();
        if (portal) {
          portal.innerHTML = rendered.menuInnerHtml;
          positionMenuPortal(root, portal);
          nextMenuContainer = portal;
        }
      } else {
        removeMenuPortal();
      }
      if (menuOpen && nextMenuContainer) {
        if (prevCheckScrollTop > 0) {
          const checkList = nextMenuContainer.querySelector?.(".codex-plus-env-check-list");
          if (checkList) checkList.scrollTop = prevCheckScrollTop;
        }
        if (prevListScrollTop > 0) {
          const list = nextMenuContainer.querySelector?.(".codex-plus-env-list");
          if (list) list.scrollTop = prevListScrollTop;
        }
      }
      if (focusedSelector && menuOpen) focusMenuInput(root, focusedSelector, caretPos);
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
        // 历史项目和会话可以保留，但不能把已清除的 SSH 记录重新加回菜单。
        if (catalogReady && hostId.startsWith("remote-ssh") && !knownHosts.has(hostId)) return null;
        let entry = hostStats.get(hostId);
        if (!entry) {
          const state = meta?.state ?? null;
          entry = {
            hostId,
            label: codexPlusSidebarEnvShortHost(hostId, label) || hostId,
            connected: state === "connected",
            probeStatus: meta?.probeStatus || null,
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
      const scannedProjects = [];
      const liveGroupCounts = new Map();
      const liveGroupThreadCounts = new Map();
      const groupNameById = new Map(customGroups.map((g) => [g.id, g.name]));
      let labelsDirty = false;

      // 1. 扫描「置顶」和「项目」里的所有项目容器（跳过嵌套子容器和原生自定义分区 sidebar-section:）。
      const projectContainerSelector =
        '[data-sidebar-project-container-id]:not([data-sidebar-project-drop-zone]):not([data-sidebar-project-container-id="pinned"]):not([data-sidebar-project-container-id="chats"]):not([data-sidebar-project-container-id^="sidebar-section:"])';
      const projectNodes = scroll.querySelectorAll(projectContainerSelector);
      const scannedThreadProjects = {};
      const projectsWithMemberList = new Set();
      projectNodes.forEach((node) => {
        // Codex 每个项目外层和内部对话列表容器都带 data-sidebar-project-container-id="project:..."；
        // 只按最外层项目容器显隐，绝不把内部对话列表当独立项目误藏。
        if (node.parentElement?.closest?.(projectContainerSelector)) return;

        const cid = node.getAttribute("data-sidebar-project-container-id") || "";
        const info = classifyCodexSidebarProject(node);
        const wrapper = node.closest("[data-sidebar-archive-key]") || node;
        const identity = readCodexSidebarProjectIdentity(node, wrapper);
        const projectKey = identity.projectKey;
        const item = { ...info, projectKey };
        const assignedGroupId = projectKey ? (projectGroups[projectKey] || "") : "";
        const matched = codexPlusSidebarEnvMatches(currentEnv, item, { projectGroups });

        if (!matched) hidden.add(wrapper);

        const labelTarget = node.querySelector("[data-app-action-sidebar-project-label]");
        const resolvedHostLabel = info.kind === "remote"
          ? (hostStats.get(info.hostId)?.label || info.hostLabel)
          : null;
        if (labelTarget) {
          if (info.kind === "remote" && !currentEnv.startsWith("host:") && resolvedHostLabel) {
            badges.set(labelTarget, resolvedHostLabel);
          } else if (info.kind === "local" && currentEnv === "all" && assignedGroupId && groupNameById.has(assignedGroupId)) {
            badges.set(labelTarget, groupNameById.get(assignedGroupId));
          }
        }

        const dedupKey = projectKey || cid || wrapper.getAttribute("data-sidebar-archive-key") || "";
        if (!dedupKey || !seenProjectIds.has(dedupKey)) {
          if (dedupKey) seenProjectIds.add(dedupKey);
          totalProjects += 1;
          if (projectKey) {
            scannedProjects.push({
              projectKey,
              name: identity.name || projectKey,
              kind: info.kind,
              hostId: info.hostId,
              hostLabel: resolvedHostLabel,
              path: identity.path || null,
              aliases: identity.aliases || [],
            });
            if (identity.hasMemberList) projectsWithMemberList.add(projectKey);
            for (const tk of identity.threadKeys || []) {
              scannedThreadProjects[codexPlusParseScopedThreadId(tk).uuid || tk] = projectKey;
            }
            if (assignedGroupId) {
              const prevLabel = projectLabels[projectKey];
              const nextAliases = identity.aliases || [];
              if (
                !prevLabel
                || prevLabel.name !== (identity.name || projectKey)
                || prevLabel.kind !== info.kind
                || prevLabel.hostId !== (info.hostId || null)
                || prevLabel.hostLabel !== resolvedHostLabel
                || JSON.stringify(prevLabel.aliases || []) !== JSON.stringify(nextAliases)
              ) {
                projectLabels[projectKey] = {
                  name: identity.name || projectKey,
                  kind: info.kind,
                  hostId: info.hostId || null,
                  hostLabel: resolvedHostLabel,
                  aliases: nextAliases,
                };
                labelsDirty = true;
              }
            }
          }
          if (assignedGroupId) {
            liveGroupCounts.set(assignedGroupId, (liveGroupCounts.get(assignedGroupId) || 0) + 1);
          } else if (info.kind === "local") {
            localProjects += 1;
          } else {
            remoteProjects += 1;
          }
          if (info.kind === "remote" && info.hostId) {
            const hs = ensureHost(info.hostId, info.hostLabel, null);
            if (hs) hs.projectCount += 1;
          }
          if (matched) visibleProjects += 1;
        }
      });

      if (scannedProjects.length > 0) {
        const mergedByKey = new Map(knownProjects.map((p) => [p.projectKey, p]));
        for (const p of scannedProjects) {
          const prev = mergedByKey.get(p.projectKey);
          const mergedAliases = normalizeCodexPlusSidebarProjectAliases([...(p.aliases || []), ...(prev?.aliases || [])]);
          mergedByKey.set(p.projectKey, { ...p, path: p.path || prev?.path || null, aliases: mergedAliases });
        }
        const nextKnown = normalizeCodexPlusSidebarKnownProjects([...mergedByKey.values()]);
        if (JSON.stringify(nextKnown) !== JSON.stringify(knownProjects)) {
          knownProjects = nextKnown;
          ctx.storage.set("knownProjects", knownProjects);
        }
      }
      if (labelsDirty) ctx.storage.set("projectLabels", projectLabels);

      // 建立跨视图的项目索引：在「查看活动（小铃铛）」或同级列表布局下也能把对话行准确归到对应项目与分组。
      const projectInfoByKey = new Map();
      const projectsByAlias = new Map();
      const projectPaths = [];
      const seenPathKeys = new Set();
      const projectsByName = new Map();
      const addProjectTo = (index, name, project) => {
        if (index.has(name)) index.get(name).push(project);
        else index.set(name, [project]);
      };
      const indexProjectRecord = (record) => {
        if (!record?.projectKey) return;
        const key = record.projectKey;
        if (!projectInfoByKey.has(key)) projectInfoByKey.set(key, record);
        const recordKind = record.kind === "remote" ? "remote" : "local";
        const recordHostId = record.hostId || null;
        const project = { projectKey: key, kind: recordKind, hostId: recordHostId };
        for (const rawAlias of [key, record.path, ...(record.aliases || [])]) {
          for (const variant of codexPlusSidebarProjectAliasVariants(rawAlias)) {
            addProjectTo(projectsByAlias, variant, project);
            if (isCodexPlusSidebarAbsolutePath(variant)) {
              const normPath = normalizeCodexPlusSidebarPath(variant);
              if (normPath && !seenPathKeys.has(`${key}|${normPath}`)) {
                seenPathKeys.add(`${key}|${normPath}`);
                projectPaths.push({
                  projectKey: key,
                  path: normPath,
                  kind: recordKind,
                  hostId: recordHostId,
                });
              }
            }
          }
        }
        const cleanName = typeof record.name === "string" ? record.name.trim() : "";
        if (cleanName) addProjectTo(projectsByName, cleanName, project);
      };
      for (const proj of scannedProjects) indexProjectRecord(proj);
      for (const proj of knownProjects) indexProjectRecord(proj);
      for (const [key, meta] of Object.entries(projectLabels)) {
        indexProjectRecord({ projectKey: key, ...meta });
      }
      for (const key of Object.keys(projectGroups)) {
        if (!projectInfoByKey.has(key)) indexProjectRecord({ projectKey: key, name: key, kind: "local", aliases: [] });
      }
      const threadLookup = {
        scannedThreadProjects,
        threadProjectMap,
        projectsByAlias,
        projectPaths,
        projectsByName,
      };

      // 2. 扫描项目外部的对话行（「查看活动」小铃铛、置顶、最近，以及与项目标题同级的对话列表）。
      scroll.querySelectorAll("[data-app-action-sidebar-thread-row]").forEach((row) => {
        const threadMeta = readCodexSidebarThreadProjectMeta(row);
        if (threadMeta.inProjectContainer) return;
        const wrapper = row.closest("[data-sidebar-archive-key]") || row;
        if (wrapper !== row && wrapper.querySelector?.(projectContainerSelector)) {
          return;
        }
        let resolvedProjectKey = resolveCodexSidebarThreadProjectKey(threadMeta, threadLookup);
        // 列表里没有的对话可能只是置顶、放进分区或尚未加载。Codex 把它放在「对话」区，而项目列表已读到且不含它，才算移出。
        const threadUuid = threadMeta.threadKeys.map((key) => codexPlusParseScopedThreadId(key).uuid).find(Boolean);
        if (
          threadMeta.inChatsSection
          && threadUuid
          && projectsWithMemberList.has(resolvedProjectKey)
          && scannedThreadProjects[threadUuid] !== resolvedProjectKey
        ) {
          resolvedProjectKey = "";
          scannedThreadProjects[threadUuid] = "";
        }
        const projectRecord = resolvedProjectKey ? projectInfoByKey.get(resolvedProjectKey) : null;
        let info = classifyCodexSidebarThreadMeta(threadMeta);
        if (projectRecord && info.kind === "local" && projectRecord.kind === "remote") {
          info = {
            kind: "remote",
            hostId: projectRecord.hostId || info.hostId,
            hostLabel: projectRecord.hostLabel || info.hostLabel || "远程",
          };
        }
        const item = resolvedProjectKey ? { ...info, projectKey: resolvedProjectKey } : info;
        const matched = codexPlusSidebarEnvMatches(currentEnv, item, { projectGroups });
        if (matched) visibleThreads += 1;
        else hidden.add(wrapper);

        const assignedGroupId = resolvedProjectKey ? (projectGroups[resolvedProjectKey] || "") : "";
        if (assignedGroupId) {
          liveGroupThreadCounts.set(assignedGroupId, (liveGroupThreadCounts.get(assignedGroupId) || 0) + 1);
        } else if (info.kind === "local") {
          localThreads += 1;
        } else {
          remoteThreads += 1;
        }
        if (info.kind === "remote" && info.hostId) {
          const hs = ensureHost(info.hostId, info.hostLabel, null);
          if (hs) hs.threadCount += 1;
        }
      });

      if (Object.keys(scannedThreadProjects).some((id) => threadProjectMap[id] !== scannedThreadProjects[id])) {
        // 本轮读到的排在前面，超出上限只丢旧记录；超限后每轮都会走到这里，结果没变就不写存储。
        const nextThreadMap = normalizeCodexPlusSidebarThreadProjectMap({ ...scannedThreadProjects, ...threadProjectMap, ...scannedThreadProjects });
        const nextIds = Object.keys(nextThreadMap);
        const changed = nextIds.length !== Object.keys(threadProjectMap).length
          || nextIds.some((id) => nextThreadMap[id] !== threadProjectMap[id]);
        if (changed) {
          threadProjectMap = nextThreadMap;
          ctx.storage.set("threadProjectMap", threadProjectMap);
        }
      }

      // 3. 在筛选状态下，收起「查看活动」里对话已被全部过滤掉的空日期分组（保留带筛选按钮的「优先事项」标题）。
      if (currentEnv !== "all") {
        scroll.querySelectorAll?.('[data-sidebar-archive-list^="activity:"]')?.forEach?.((listEl) => {
          const items = listEl.querySelectorAll?.("[data-sidebar-archive-key]") || [];
          if (!items.length) return;
          const anyVisible = [...items].some((el) => !hidden.has(el));
          if (anyVisible) return;
          let section = listEl.parentElement;
          while (section && section !== scroll && !section.querySelector?.(':scope > [data-sidebar-sticky-heading="true"]')) {
            section = section.parentElement;
          }
          if (!section || section === scroll) return;
          const heading = section.querySelector?.(':scope > [data-sidebar-sticky-heading="true"]');
          // 保留带菜单按钮的标题区块（如「优先事项」右上角的筛选设置按钮）。
          if (heading?.querySelector?.("button[aria-haspopup]")) return;
          hidden.add(section);
          const nextSpacer = section.nextElementSibling;
          if (nextSpacer?.getAttribute?.("aria-hidden") === "true") hidden.add(nextSpacer);
        });
      }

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

      const groupCounts = {};
      for (const group of customGroups) {
        const liveCount = liveGroupCounts.get(group.id) || 0;
        const threadCount = liveGroupThreadCounts.get(group.id) || 0;
        const assignedCount = Object.values(projectGroups).filter((gid) => gid === group.id).length;
        groupCounts[group.id] = liveCount || threadCount || assignedCount;
      }

      if (
        codexPlusSidebarEnvHostGone(currentEnv, catalogReady || knownHosts.size, hostStats)
        || codexPlusSidebarEnvGroupGone(currentEnv, customGroups)
      ) {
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
        totalProjects, localProjects, localThreads, remoteProjects, remoteThreads, visibleProjects, visibleThreads, hosts, projects: scannedProjects, groupCounts,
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
        // 组字时按 Esc 只取消拼音，不能关掉编辑页、丢掉草稿。
        if (event.isComposing || composingInput?.isConnected) return;
        if (menuView === "edit") {
          resetEditDraft();
        } else {
          closeMenu();
        }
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
