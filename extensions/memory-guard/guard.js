  /**
   * 内存守护：输入框下方的状态胶囊 + 进程排名弹层。
   *
   * 数字只算 Codex 自身：ChatGPT.app 的 Electron 进程（主进程、渲染、GPU、辅助、crashpad）
   * 加上 `codex app-server`；app-server 派生的 MCP 工具和模型命令分开列在弹层里，
   * 不计入胶囊。codex-max 自身、SSH 隧道守护和疑似残留进程也只列在弹层里。
   *
   * 胶囊颜色由「页面 CPU 持续超阈值」或「Codex 本体内存超阈值」决定；点击打开弹层：
   * - 「回收」让页面做 JS 垃圾回收并通知 Chromium 丢掉图片 / 字体缓存（走 `/memory/reclaim`）；
   * - 「深度回收」重新加载 Codex 页面（走 `/memory/reclaim-deep`，先问一次）；
   * - 残留进程分组里的「结束这些进程」只对重新分类后仍匹配的进程发 SIGTERM（先问一次）。
   * 不自动回收，不自动结束任何进程。
   *
   * 每 5 秒采样一次，页面不可见时跳过；停用拓展时定时器、节点、弹层和样式全部撤掉。
   */
  const codexPlusMemoryOwner = "memory-guard";
  const codexPlusMemoryStyleId = "codex-plus-memory-guard-style";
  const codexPlusMemoryNodeId = "codex-plus-memory-guard";
  const codexPlusMemoryPopoverId = "codex-plus-memory-popover";
  const codexPlusMemorySampleMs = 5000;
  const codexPlusMemoryCollapsedLimit = 6;
  const codexPlusMemorySvgNs = "http://www.w3.org/2000/svg";
  const codexPlusMemoryGroupLabels = [
    ["codex", "Codex 本体", "当前没有检测到 Codex 进程"],
    ["mcp", "MCP / 插件", "当前没有运行中的 MCP 工具进程"],
    ["command", "运行命令", "当前没有模型正在运行的命令"],
    ["orphans", "残留进程", "没有疑似残留进程"],
    ["self", "codex-max", "没有 codex-max 进程"],
    ["tunnel", "SSH 隧道", "没有 SSH 隧道守护进程"],
  ];
  /** 这几组没有进程时不出标签（Codex 本体 / MCP / 命令保留，让用户知道采样成功）。 */
  const codexPlusMemoryOptionalGroups = new Set(["orphans", "self", "tunnel"]);

  /** main.js 在拓展装上时填好：取数、回收、提问、读拓展配置。 */
  const codexPlusMemoryHost = {
    call: (route, payload) => Promise.reject(new Error(`内存守护还没装上：${route}`)),
    ask: () => Promise.resolve(null),
    toast: () => {},
    config: () => ({}),
  };

  const codexPlusMemoryState = {
    running: false,
    timer: 0,
    node: null,
    popover: null,
    outside: null,
    keydown: null,
    reposition: null,
    slotHosts: new Set(),
    sample: null,
    inFlight: false,
    /** 页面 CPU 连续超过黄色 / 红色阈值的起点；掉下去就清零。 */
    yellowSince: 0,
    redSince: 0,
    level: "ok",
    reclaiming: false,
    deepReclaiming: false,
    terminating: false,
    reclaimResult: "",
    reclaimTone: "",
    /** 已提示过的深度回收结果时间戳，避免每次采样都弹同一条提示。 */
    lastDeepReclaimAt: 0,
    activeGroup: "codex",
    expandedGroups: new Set(),
  };

  /** 「1.4 GB → 620 MB」；两端都没有数时不显示。 */
  function codexPlusMemoryBytesChange(before, after) {
    const beforeBytes = Math.max(0, Number(before) || 0);
    const afterBytes = Math.max(0, Number(after) || 0);
    if (!beforeBytes && !afterBytes) return "";
    return `${codexPlusMemoryFormatBytes(beforeBytes)} → ${codexPlusMemoryFormatBytes(afterBytes)}`;
  }

  /** 普通回收的结果文案：JS 堆回收量 + 渲染进程 RSS 变化（能测到才写）。 */
  function codexPlusMemoryReclaimSummary(result) {
    const freed = Number(result?.freedBytes) || 0;
    const rss = codexPlusMemoryBytesChange(result?.rssBeforeBytes, result?.rssAfterBytes);
    return `已回收 ${codexPlusMemoryFormatBytes(freed)} JS 堆${rss ? ` · 渲染进程 ${rss}` : ""}`;
  }

  function codexPlusMemoryConfigNumber(key, fallback) {
    const value = Number(codexPlusMemoryHost.config?.()?.[key]);
    return Number.isFinite(value) ? value : fallback;
  }

  function codexPlusMemoryFormatBytes(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    const mb = value / (1024 * 1024);
    if (mb >= 1024) return `${(mb / 1024).toFixed(2)} GB`;
    if (mb >= 10) return `${Math.round(mb)} MB`;
    return `${mb.toFixed(1)} MB`;
  }

  function codexPlusMemoryFormatParts(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    const mb = value / (1024 * 1024);
    if (mb >= 1024) return { number: (mb / 1024).toFixed(2), unit: "GB" };
    if (mb >= 10) return { number: String(Math.round(mb)), unit: "MB" };
    return { number: mb.toFixed(1), unit: "MB" };
  }

  function codexPlusMemoryFormatPercent(value, digits = 0) {
    const number = Math.max(0, Number(value) || 0);
    return `${number.toFixed(digits)}%`;
  }

  /**
   * 胶囊等级。内存是即时判定；CPU 要连续超阈值 sustainSeconds 才变色，
   * 避免一次峰值就闪黄 / 闪红。阈值和持续时长都来自拓展配置。
   */
  function codexPlusMemoryLevel(sample, now) {
    if (sample?.status !== "ok") return "ok";
    const cpu = Number(sample.pageCpuPercent) || 0;
    const memoryMb = (Number(sample.memoryBytes) || 0) / (1024 * 1024);
    const yellowCpu = codexPlusMemoryConfigNumber("cpuYellowPercent", 50);
    const redCpu = codexPlusMemoryConfigNumber("cpuRedPercent", 80);
    const yellowMemory = codexPlusMemoryConfigNumber("memoryYellowMb", 2048);
    const redMemory = codexPlusMemoryConfigNumber("memoryRedMb", 4096);
    const sustainMs = codexPlusMemoryConfigNumber("sustainSeconds", 30) * 1000;

    if (cpu >= yellowCpu) {
      if (!codexPlusMemoryState.yellowSince) codexPlusMemoryState.yellowSince = now;
    } else {
      codexPlusMemoryState.yellowSince = 0;
    }
    if (cpu >= redCpu) {
      if (!codexPlusMemoryState.redSince) codexPlusMemoryState.redSince = now;
    } else {
      codexPlusMemoryState.redSince = 0;
    }

    const cpuRed = codexPlusMemoryState.redSince && now - codexPlusMemoryState.redSince >= sustainMs;
    const cpuYellow = codexPlusMemoryState.yellowSince && now - codexPlusMemoryState.yellowSince >= sustainMs;
    if (cpuRed || memoryMb >= redMemory) return "danger";
    if (cpuYellow || memoryMb >= yellowMemory) return "warn";
    return "ok";
  }

  function codexPlusMemoryMetricLevel(value, yellow, red) {
    if (value >= red) return "danger";
    if (value >= yellow) return "warn";
    return "ok";
  }

  function codexPlusMemoryLevelLabel(level) {
    if (level === "danger") return "负载过高";
    if (level === "warn") return "占用偏高";
    return "运行平稳";
  }

  function codexPlusMemoryIcon(paths, size = 13) {
    const svg = document.createElementNS(codexPlusMemorySvgNs, "svg");
    svg.setAttribute("viewBox", "0 0 16 16");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("fill", "none");
    svg.setAttribute("stroke", "currentColor");
    svg.setAttribute("stroke-width", "1.5");
    svg.setAttribute("stroke-linecap", "round");
    svg.setAttribute("stroke-linejoin", "round");
    svg.setAttribute("aria-hidden", "true");
    for (const d of paths) {
      const path = document.createElementNS(codexPlusMemorySvgNs, "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    }
    return svg;
  }

  function codexPlusMemoryInstallStyle() {
    if (document.getElementById(codexPlusMemoryStyleId)) return;
    const style = document.createElement("style");
    style.id = codexPlusMemoryStyleId;
    style.dataset.codexPlusExt = codexPlusMemoryOwner;
    style.textContent = `
      /* 和用量状态栏同处 composer.below：宿主默认是竖排，这里改成一行并让各项按内容宽度排列。 */
      [data-codex-plus-ui-slot="composer.below"]{flex-direction:row;align-items:center;flex-wrap:wrap;gap:5px 16px}
      [data-codex-plus-ui-slot="composer.below"] > .codex-plus-ui-slot-item{width:auto;min-width:0}
      [data-codex-plus-ui-slot="composer.below"] #codex-plus-usage-statusline{width:auto;justify-content:flex-start;margin-top:0;padding:0}

      /* 语义状态色同时适配浅底（含暖米色主题）与深底。 */
      #${codexPlusMemoryNodeId},#${codexPlusMemoryPopoverId}{
        --mg-ok:#1f8f5f;
        --mg-warn:#b87414;
        --mg-danger:#d1433b;
        --mg-ink:var(--color-token-text-primary,CanvasText);
        --mg-muted:color-mix(in srgb,var(--mg-ink) 62%,transparent);
        --mg-subtle:color-mix(in srgb,var(--mg-ink) 44%,transparent);
        --mg-line:color-mix(in srgb,var(--mg-ink) 11%,transparent);
        --mg-well:color-mix(in srgb,var(--mg-ink) 4.5%,transparent);
        --mg-surface:var(--color-token-dropdown-background,var(--color-surface-elevated,var(--color-token-main-surface-primary,#ffffff)));
        --mg-accent:var(--codex-theme-accent-color,var(--color-accent,#2d6cdf));
        --mg-tone:var(--mg-ok);
      }
      :root[data-theme="dark"] #${codexPlusMemoryNodeId},:root[data-theme="dark"] #${codexPlusMemoryPopoverId}{
        --mg-ok:#34d399;
        --mg-warn:#eab308;
        --mg-danger:#f87171;
      }
      #${codexPlusMemoryNodeId}[data-level="warn"],#${codexPlusMemoryPopoverId}[data-level="warn"]{--mg-tone:var(--mg-warn)}
      #${codexPlusMemoryNodeId}[data-level="danger"],#${codexPlusMemoryPopoverId}[data-level="danger"]{--mg-tone:var(--mg-danger)}

      /* 输入框下方状态胶囊 */
      #${codexPlusMemoryNodeId}{display:inline-flex;align-items:center;min-width:0}
      .codex-plus-memory-capsule{
        display:inline-flex;align-items:center;gap:6px;height:22px;padding:0 9px 0 7px;
        border:1px solid var(--mg-line);border-radius:999px;
        background:var(--mg-well);color:color-mix(in srgb,var(--mg-ink) 82%,transparent);
        font:inherit;font-size:12px;line-height:1;cursor:pointer;user-select:none;white-space:nowrap;
        font-variant-numeric:tabular-nums;transition:background-color .16s ease,border-color .16s ease,color .16s ease;
      }
      .codex-plus-memory-capsule:hover{background:color-mix(in srgb,var(--mg-ink) 8%,transparent);border-color:color-mix(in srgb,var(--mg-ink) 18%,transparent)}
      .codex-plus-memory-capsule[aria-expanded="true"]{background:color-mix(in srgb,var(--mg-ink) 9%,var(--mg-surface));border-color:color-mix(in srgb,var(--mg-ink) 24%,transparent)}
      #${codexPlusMemoryNodeId}[data-level="warn"] .codex-plus-memory-capsule[aria-expanded="true"]{background:color-mix(in srgb,var(--mg-warn) 15%,var(--mg-surface));border-color:color-mix(in srgb,var(--mg-warn) 50%,transparent)}
      #${codexPlusMemoryNodeId}[data-level="danger"] .codex-plus-memory-capsule[aria-expanded="true"]{background:color-mix(in srgb,var(--mg-danger) 16%,var(--mg-surface));border-color:color-mix(in srgb,var(--mg-danger) 55%,transparent)}
      .codex-plus-memory-capsule:focus-visible{outline:2px solid color-mix(in srgb,var(--mg-tone) 55%,transparent);outline-offset:2px}
      .codex-plus-memory-dot{width:6px;height:6px;border-radius:50%;background:var(--mg-tone);flex:0 0 auto;box-shadow:0 0 0 2px color-mix(in srgb,var(--mg-tone) 20%,transparent)}
      .codex-plus-memory-text{display:inline-flex;align-items:center;gap:6px;font-weight:500}
      .codex-plus-memory-sep{width:1px;height:10px;background:color-mix(in srgb,currentColor 22%,transparent);flex:0 0 auto}
      #${codexPlusMemoryNodeId}[data-level="warn"] .codex-plus-memory-capsule{color:var(--mg-warn);border-color:color-mix(in srgb,var(--mg-warn) 42%,transparent);background:color-mix(in srgb,var(--mg-warn) 10%,transparent)}
      #${codexPlusMemoryNodeId}[data-level="danger"] .codex-plus-memory-capsule{color:var(--mg-danger);border-color:color-mix(in srgb,var(--mg-danger) 48%,transparent);background:color-mix(in srgb,var(--mg-danger) 12%,transparent)}

      /* 浮层主壳：三段式定高结构（固定头 + 可滚中段 + 固定底），标题与操作区永不裁切 */
      #${codexPlusMemoryPopoverId}{
        position:fixed;z-index:2147483000;display:flex;flex-direction:column;overflow:hidden;
        box-sizing:border-box;max-height:min(74vh,520px);border-radius:14px;
        border:1px solid color-mix(in srgb,var(--mg-ink) 13%,transparent);
        background:var(--mg-surface);color:var(--mg-ink);
        box-shadow:0 18px 42px rgba(0,0,0,.18),0 2px 8px rgba(0,0,0,.08);
        font-family:inherit;font-size:12px;line-height:1.4;
        animation:codex-plus-mg-in .14s cubic-bezier(.16,1,.3,1);
      }
      #${codexPlusMemoryPopoverId} *{box-sizing:border-box}
      @keyframes codex-plus-mg-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:translateY(0)}}
      @media (prefers-reduced-motion:reduce){#${codexPlusMemoryPopoverId}{animation:none}}

      /* 顶栏 */
      .codex-plus-mg-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 12px 8px 14px;flex:0 0 auto}
      .codex-plus-mg-title-wrap{display:flex;align-items:center;gap:8px;min-width:0}
      .codex-plus-mg-title{font-size:13.5px;font-weight:650;letter-spacing:-0.01em}
      .codex-plus-mg-badge{
        display:inline-flex;align-items:center;gap:5px;padding:2px 7px;border-radius:999px;
        font-size:11px;font-weight:550;line-height:1.3;
        color:var(--mg-tone);background:color-mix(in srgb,var(--mg-tone) 12%,transparent);
      }
      .codex-plus-mg-badge-dot{width:5px;height:5px;border-radius:50%;background:currentColor}
      .codex-plus-mg-head-right{display:flex;align-items:center;gap:6px;flex:0 0 auto}
      .codex-plus-mg-time{font-size:11px;color:var(--mg-subtle);font-variant-numeric:tabular-nums}
      .codex-plus-mg-close{
        display:grid;place-items:center;width:22px;height:22px;padding:0;border:0;border-radius:6px;
        background:transparent;color:var(--mg-muted);cursor:pointer;transition:background-color .14s,color .14s;
      }
      .codex-plus-mg-close:hover{background:color-mix(in srgb,var(--mg-ink) 8%,transparent);color:var(--mg-ink)}
      .codex-plus-mg-close:focus-visible{outline:2px solid var(--mg-accent);outline-offset:1px}

      /* 顶部双仪表带：直接落在浮层画布上，避免套娃边框 */
      .codex-plus-mg-summary{
        display:grid;grid-template-columns:1fr 1fr;flex:0 0 auto;
        padding:4px 2px 12px;
      }
      .codex-plus-mg-metric{padding:0 12px;min-width:0}
      .codex-plus-mg-metric + .codex-plus-mg-metric{border-left:1px solid var(--mg-line)}
      .codex-plus-mg-metric-top{display:flex;align-items:baseline;justify-content:space-between;gap:6px}
      .codex-plus-mg-metric-label{font-size:11px;color:var(--mg-muted);font-weight:500}
      .codex-plus-mg-metric-sub{font-size:10.5px;color:var(--mg-subtle);font-variant-numeric:tabular-nums;white-space:nowrap}
      .codex-plus-mg-metric-val{display:flex;align-items:baseline;gap:2px;margin:2px 0 7px;font-variant-numeric:tabular-nums}
      .codex-plus-mg-metric-num{font-size:21px;font-weight:650;letter-spacing:-0.03em;line-height:1.1}
      .codex-plus-mg-metric-unit{font-size:11.5px;font-weight:500;color:var(--mg-muted)}
      .codex-plus-mg-track{position:relative;height:4.5px;border-radius:999px;background:color-mix(in srgb,var(--mg-ink) 9%,transparent);overflow:hidden}
      .codex-plus-mg-fill{height:100%;border-radius:999px;transition:width .25s ease;background:var(--mg-ok)}
      .codex-plus-mg-fill[data-level="warn"]{background:var(--mg-warn)}
      .codex-plus-mg-fill[data-level="danger"]{background:var(--mg-danger)}
      .codex-plus-mg-tick{position:absolute;top:0;bottom:0;width:1.5px;background:color-mix(in srgb,var(--mg-surface) 92%,var(--mg-ink));opacity:.85;pointer-events:none}

      /* 三组进程切换标签 */
      .codex-plus-mg-tabs{
        display:grid;grid-template-columns:repeat(auto-fit,minmax(84px,1fr));gap:4px;flex:0 0 auto;
        margin:0 12px;padding:3px;border-radius:9px;background:var(--mg-well);
      }
      .codex-plus-mg-tab{
        display:flex;flex-direction:column;align-items:flex-start;gap:1px;min-width:0;
        padding:5px 8px;border:1px solid transparent;border-radius:7px;background:transparent;
        color:var(--mg-muted);font:inherit;cursor:pointer;text-align:left;
        transition:background-color .14s,color .14s,border-color .14s;
      }
      .codex-plus-mg-tab:hover{color:var(--mg-ink)}
      .codex-plus-mg-tab[aria-selected="true"]{
        background:var(--mg-surface);color:var(--mg-ink);
        border-color:var(--mg-line);box-shadow:0 1px 2px rgba(0,0,0,.06);
      }
      .codex-plus-mg-tab:focus-visible{outline:2px solid var(--mg-accent);outline-offset:-1px}
      .codex-plus-mg-tab-head{display:flex;align-items:center;justify-content:space-between;gap:4px;width:100%}
      .codex-plus-mg-tab-name{font-size:11.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .codex-plus-mg-tab-count{font-size:10.5px;color:var(--mg-subtle);font-variant-numeric:tabular-nums;flex:0 0 auto}
      .codex-plus-mg-tab[aria-selected="true"] .codex-plus-mg-tab-count{color:var(--mg-muted)}
      .codex-plus-mg-tab-meta{font-size:10.5px;color:var(--mg-subtle);font-variant-numeric:tabular-nums;white-space:nowrap}

      /* 进程列表头与可滚中段 */
      .codex-plus-mg-cols{
        display:grid;grid-template-columns:minmax(0,1fr) 68px 46px;gap:8px;flex:0 0 auto;
        margin:8px 12px 0;padding:0 8px 5px;border-bottom:1px solid var(--mg-line);
        font-size:10.5px;font-weight:500;color:var(--mg-subtle);
      }
      .codex-plus-mg-cols span:nth-child(2),.codex-plus-mg-cols span:nth-child(3){text-align:right}
      .codex-plus-mg-list{
        flex:1 1 auto;min-height:0;overflow-y:auto;padding:4px 12px 10px;
        scrollbar-width:thin;scrollbar-color:color-mix(in srgb,var(--mg-ink) 18%,transparent) transparent;
      }
      .codex-plus-mg-list::-webkit-scrollbar{width:5px}
      .codex-plus-mg-list::-webkit-scrollbar-track{background:transparent}
      .codex-plus-mg-list::-webkit-scrollbar-thumb{background:color-mix(in srgb,var(--mg-ink) 18%,transparent);border-radius:999px}
      .codex-plus-mg-list::-webkit-scrollbar-thumb:hover{background:color-mix(in srgb,var(--mg-ink) 30%,transparent)}

      .codex-plus-mg-row{
        position:relative;display:grid;grid-template-columns:minmax(0,1fr) 68px 46px;gap:8px;align-items:baseline;
        padding:6px 8px 8px;margin-bottom:1px;border-radius:7px;
        transition:background-color .12s ease;
      }
      .codex-plus-mg-row::after{
        content:"";position:absolute;left:8px;bottom:2px;height:2px;border-radius:999px;
        width:calc((100% - 16px) * var(--mg-share-ratio,0));
        background:color-mix(in srgb,var(--mg-bar,var(--mg-accent)) 52%,transparent);
        pointer-events:none;
      }
      .codex-plus-mg-row:hover{background:color-mix(in srgb,var(--mg-ink) 4.5%,transparent)}
      .codex-plus-mg-row-main{display:flex;align-items:baseline;gap:5px;min-width:0}
      .codex-plus-mg-row-name{font-size:12px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .codex-plus-mg-row-pid{font-size:10.5px;color:var(--mg-subtle);font-variant-numeric:tabular-nums;flex:0 0 auto}
      .codex-plus-mg-row-mem{font-size:12px;font-weight:550;text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
      .codex-plus-mg-row-cpu{font-size:11.5px;text-align:right;color:var(--mg-muted);font-variant-numeric:tabular-nums;white-space:nowrap}
      .codex-plus-mg-row-cpu[data-idle="true"]{color:var(--mg-subtle)}
      .codex-plus-mg-row-cpu[data-hot="warn"]{color:var(--mg-warn);font-weight:600}
      .codex-plus-mg-row-cpu[data-hot="danger"]{color:var(--mg-danger);font-weight:600}

      .codex-plus-mg-more{
        display:flex;align-items:center;justify-content:center;gap:5px;width:100%;
        margin-top:4px;padding:6px 8px;border:0;border-radius:7px;
        background:var(--mg-well);color:var(--mg-muted);font:inherit;font-size:11px;cursor:pointer;
        transition:background-color .14s,color .14s;
      }
      .codex-plus-mg-more:hover{background:color-mix(in srgb,var(--mg-ink) 8%,transparent);color:var(--mg-ink)}
      .codex-plus-mg-more svg{transition:transform .16s ease}
      .codex-plus-mg-more[aria-expanded="true"] svg{transform:rotate(180deg)}

      .codex-plus-mg-empty{padding:22px 12px;text-align:center;color:var(--mg-subtle);font-size:12px}

      /* 固定底栏 + 不截断的反馈提示条 */
      .codex-plus-mg-foot{
        display:flex;flex-direction:column;gap:8px;flex:0 0 auto;
        padding:10px 14px 12px;border-top:1px solid var(--mg-line);
        background:color-mix(in srgb,var(--mg-ink) 2.5%,var(--mg-surface));
      }
      .codex-plus-mg-feedback{
        display:flex;align-items:flex-start;justify-content:space-between;gap:8px;
        padding:6px 8px 6px 9px;border-radius:8px;font-size:11.5px;line-height:1.45;
        background:var(--mg-well);color:var(--mg-muted);border:1px solid var(--mg-line);
      }
      .codex-plus-mg-feedback[data-tone="ok"]{
        color:var(--mg-ok);background:color-mix(in srgb,var(--mg-ok) 10%,transparent);
        border-color:color-mix(in srgb,var(--mg-ok) 26%,transparent);
      }
      .codex-plus-mg-feedback[data-tone="error"]{
        color:var(--mg-danger);background:color-mix(in srgb,var(--mg-danger) 9%,transparent);
        border-color:color-mix(in srgb,var(--mg-danger) 26%,transparent);
      }
      .codex-plus-mg-feedback-body{display:flex;align-items:flex-start;gap:6px;min-width:0;flex:1;word-break:break-word}
      .codex-plus-mg-feedback-body svg{flex:0 0 auto;margin-top:2px}
      .codex-plus-mg-feedback-dismiss{
        flex:0 0 auto;display:grid;place-items:center;width:18px;height:18px;padding:0;border:0;border-radius:4px;
        background:transparent;color:currentColor;opacity:.7;cursor:pointer;
      }
      .codex-plus-mg-feedback-dismiss:hover{opacity:1;background:color-mix(in srgb,currentColor 12%,transparent)}
      .codex-plus-mg-actions{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
      .codex-plus-mg-group-bar{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:6px 12px 0;font-size:11px;color:var(--mg-subtle)}
      .codex-plus-memory-reclaim{
        display:inline-flex;align-items:center;gap:6px;padding:5.5px 11px;border-radius:8px;
        border:1px solid color-mix(in srgb,var(--mg-ink) 18%,transparent);
        background:var(--mg-surface);color:var(--mg-ink);font:inherit;font-size:12px;font-weight:550;
        cursor:pointer;white-space:nowrap;box-shadow:0 1px 2px rgba(0,0,0,.05);
        transition:background-color .14s,border-color .14s,transform .1s;
      }
      .codex-plus-memory-reclaim:hover:not(:disabled){background:color-mix(in srgb,var(--mg-ink) 6%,var(--mg-surface));border-color:color-mix(in srgb,var(--mg-ink) 28%,transparent)}
      .codex-plus-memory-reclaim:active:not(:disabled){transform:scale(.98)}
      .codex-plus-memory-reclaim:focus-visible{outline:2px solid var(--mg-accent);outline-offset:2px}
      .codex-plus-memory-reclaim:disabled{opacity:.6;cursor:default}
      .codex-plus-mg-spin{animation:codex-plus-mg-spin .9s linear infinite}
      @keyframes codex-plus-mg-spin{to{transform:rotate(360deg)}}
      .codex-plus-memory-note{font-size:11px;color:var(--mg-subtle);text-align:right;min-width:0}
    `;
    document.head?.appendChild(style);
  }

  function codexPlusMemoryElement(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function codexPlusMemorySlotHost() {
    for (const host of codexPlusMemoryState.slotHosts) {
      if (host.isConnected) return host;
    }
    return null;
  }

  function codexPlusMemoryEnsureNode() {
    const host = codexPlusMemorySlotHost();
    if (!host) return null;
    let node = codexPlusMemoryState.node;
    if (!node) {
      node = document.createElement("div");
      node.id = codexPlusMemoryNodeId;
      node.dataset.codexPlusExt = codexPlusMemoryOwner;
      node.dataset.level = "ok";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "codex-plus-memory-capsule";
      button.setAttribute("aria-haspopup", "dialog");
      button.setAttribute("aria-expanded", "false");
      button.appendChild(codexPlusMemoryElement("span", "codex-plus-memory-dot"));
      button.firstChild.setAttribute("aria-hidden", "true");
      button.appendChild(codexPlusMemoryElement("span", "codex-plus-memory-text", "内存 --"));
      button.addEventListener("click", codexPlusMemoryTogglePopover);
      node.appendChild(button);
      codexPlusMemoryState.node = node;
    }
    if (node.parentElement !== host) host.appendChild(node);
    return node;
  }

  function codexPlusMemoryRender() {
    const node = codexPlusMemoryState.node;
    if (!node) return;
    const sample = codexPlusMemoryState.sample;
    const ok = sample?.status === "ok";
    const level = codexPlusMemoryLevel(sample, Date.now());
    codexPlusMemoryState.level = level;
    node.dataset.level = level;
    const text = node.querySelector(".codex-plus-memory-text");
    if (text) {
      text.textContent = "";
      if (ok) {
        text.appendChild(codexPlusMemoryElement("span", "", `内存 ${codexPlusMemoryFormatBytes(sample.memoryBytes)}`));
        const sep = codexPlusMemoryElement("span", "codex-plus-memory-sep");
        sep.setAttribute("aria-hidden", "true");
        text.appendChild(sep);
        text.appendChild(codexPlusMemoryElement("span", "", `CPU ${codexPlusMemoryFormatPercent(sample.cpuPercent)}`));
      } else {
        text.textContent = sample?.status === "unsupported" ? "内存守护不可用" : "内存 --";
      }
    }
    const processes = ok ? Number(sample.groups?.codex?.processes?.length) || 0 : 0;
    node.title = ok
      ? `Codex 本体 ${processes} 个进程 · 内存 ${codexPlusMemoryFormatBytes(sample.memoryBytes)} · CPU ${codexPlusMemoryFormatPercent(sample.cpuPercent)} · 页面 CPU ${codexPlusMemoryFormatPercent(sample.pageCpuPercent)}（点击查看进程占比与回收）`
      : sample?.message || "内存采样暂不可用";
    if (codexPlusMemoryState.popover) codexPlusMemoryRenderPopover();
  }

  function codexPlusMemoryTogglePopover() {
    if (codexPlusMemoryState.popover) {
      codexPlusMemoryClosePopover();
    } else {
      codexPlusMemoryOpenPopover();
    }
  }

  function codexPlusMemoryOpenPopover() {
    const node = codexPlusMemoryState.node;
    if (!node) return;
    const popover = document.createElement("div");
    popover.id = codexPlusMemoryPopoverId;
    popover.dataset.codexPlusExt = codexPlusMemoryOwner;
    popover.setAttribute("role", "dialog");
    popover.setAttribute("aria-label", "内存守护");
    document.body?.appendChild(popover);
    codexPlusMemoryState.popover = popover;
    node.querySelector(".codex-plus-memory-capsule")?.setAttribute("aria-expanded", "true");
    codexPlusMemoryState.outside = (event) => {
      if (popover.contains(event.target) || node.contains(event.target)) return;
      codexPlusMemoryClosePopover();
    };
    codexPlusMemoryState.keydown = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      codexPlusMemoryClosePopover();
    };
    codexPlusMemoryState.reposition = () => codexPlusMemoryPositionPopover();
    document.addEventListener("mousedown", codexPlusMemoryState.outside, true);
    document.addEventListener("keydown", codexPlusMemoryState.keydown, true);
    window.addEventListener("resize", codexPlusMemoryState.reposition);
    codexPlusMemoryRenderPopover();
  }

  function codexPlusMemoryClosePopover() {
    codexPlusMemoryState.popover?.remove();
    codexPlusMemoryState.popover = null;
    codexPlusMemoryState.node?.querySelector(".codex-plus-memory-capsule")?.setAttribute("aria-expanded", "false");
    if (codexPlusMemoryState.outside) document.removeEventListener("mousedown", codexPlusMemoryState.outside, true);
    if (codexPlusMemoryState.keydown) document.removeEventListener("keydown", codexPlusMemoryState.keydown, true);
    if (codexPlusMemoryState.reposition) window.removeEventListener("resize", codexPlusMemoryState.reposition);
    codexPlusMemoryState.outside = null;
    codexPlusMemoryState.keydown = null;
    codexPlusMemoryState.reposition = null;
  }

  function codexPlusMemoryPositionPopover() {
    const popover = codexPlusMemoryState.popover;
    const anchor = codexPlusMemoryState.node?.querySelector(".codex-plus-memory-capsule");
    if (!popover || !anchor?.isConnected) return;
    const rect = anchor.getBoundingClientRect();
    const width = Math.min(376, Math.max(260, window.innerWidth - 16));
    popover.style.width = `${width}px`;
    popover.style.left = `${Math.min(Math.max(8, rect.left), Math.max(8, window.innerWidth - width - 8))}px`;
    const spaceAbove = Math.floor(rect.top - 16);
    const spaceBelow = Math.floor(window.innerHeight - rect.bottom - 16);
    const placeAbove = spaceAbove >= 260 || spaceAbove >= spaceBelow;
    const maxHeight = Math.max(200, Math.min(520, placeAbove ? spaceAbove : spaceBelow));
    popover.style.maxHeight = `${maxHeight}px`;
    if (placeAbove) {
      popover.style.top = "auto";
      popover.style.bottom = `${Math.max(8, Math.round(window.innerHeight - rect.top + 8))}px`;
    } else {
      popover.style.bottom = "auto";
      popover.style.top = `${Math.max(8, Math.round(rect.bottom + 8))}px`;
    }
  }

  function codexPlusMemoryBuildMetric({ label, sub, number, unit, percent, tickPercent, level, title }) {
    const box = codexPlusMemoryElement("div", "codex-plus-mg-metric");
    if (title) box.title = title;
    const top = codexPlusMemoryElement("div", "codex-plus-mg-metric-top");
    top.appendChild(codexPlusMemoryElement("span", "codex-plus-mg-metric-label", label));
    if (sub) top.appendChild(codexPlusMemoryElement("span", "codex-plus-mg-metric-sub", sub));
    box.appendChild(top);

    const val = codexPlusMemoryElement("div", "codex-plus-mg-metric-val");
    val.appendChild(codexPlusMemoryElement("span", "codex-plus-mg-metric-num", number));
    val.appendChild(codexPlusMemoryElement("span", "codex-plus-mg-metric-unit", unit));
    box.appendChild(val);

    const track = codexPlusMemoryElement("div", "codex-plus-mg-track");
    const fill = codexPlusMemoryElement("div", "codex-plus-mg-fill");
    fill.dataset.level = level;
    fill.style.width = `${Math.min(100, Math.max(0, percent)).toFixed(1)}%`;
    track.appendChild(fill);
    if (tickPercent > 4 && tickPercent < 96) {
      const tick = codexPlusMemoryElement("span", "codex-plus-mg-tick");
      tick.style.left = `${tickPercent.toFixed(1)}%`;
      track.appendChild(tick);
    }
    box.appendChild(track);
    return box;
  }

  function codexPlusMemoryRenderPopover() {
    const popover = codexPlusMemoryState.popover;
    if (!popover) return;
    const previousList = popover.querySelector(".codex-plus-mg-list");
    const previousScrollTop = previousList ? previousList.scrollTop : 0;

    popover.dataset.level = codexPlusMemoryState.level || "ok";
    popover.textContent = "";
    const sample = codexPlusMemoryState.sample;
    const ok = sample?.status === "ok";

    // 1. 固定顶栏
    const head = codexPlusMemoryElement("div", "codex-plus-mg-head");
    const titleWrap = codexPlusMemoryElement("div", "codex-plus-mg-title-wrap");
    titleWrap.appendChild(codexPlusMemoryElement("div", "codex-plus-mg-title", "内存守护"));
    if (ok) {
      const badge = codexPlusMemoryElement("span", "codex-plus-mg-badge");
      badge.appendChild(codexPlusMemoryElement("span", "codex-plus-mg-badge-dot"));
      badge.appendChild(document.createTextNode(codexPlusMemoryLevelLabel(codexPlusMemoryState.level)));
      titleWrap.appendChild(badge);
    }
    head.appendChild(titleWrap);

    const headRight = codexPlusMemoryElement("div", "codex-plus-mg-head-right");
    if (sample?.sampledAt) {
      headRight.appendChild(codexPlusMemoryElement(
        "span",
        "codex-plus-mg-time",
        new Date(sample.sampledAt).toLocaleTimeString(),
      ));
    }
    const closeBtn = codexPlusMemoryElement("button", "codex-plus-mg-close");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "关闭内存守护面板");
    closeBtn.appendChild(codexPlusMemoryIcon(["M4.5 4.5 11.5 11.5", "M11.5 4.5 4.5 11.5"], 12));
    closeBtn.addEventListener("click", codexPlusMemoryClosePopover);
    headRight.appendChild(closeBtn);
    head.appendChild(headRight);
    popover.appendChild(head);

    if (ok) {
      const yellowMemory = codexPlusMemoryConfigNumber("memoryYellowMb", 2048);
      const redMemory = codexPlusMemoryConfigNumber("memoryRedMb", 4096);
      const yellowCpu = codexPlusMemoryConfigNumber("cpuYellowPercent", 50);
      const redCpu = codexPlusMemoryConfigNumber("cpuRedPercent", 80);
      const sustainSeconds = codexPlusMemoryConfigNumber("sustainSeconds", 30);

      const memoryBytes = Math.max(0, Number(sample.memoryBytes) || 0);
      const memoryMb = memoryBytes / (1024 * 1024);
      const memoryParts = codexPlusMemoryFormatParts(memoryBytes);
      const memoryMax = Math.max(redMemory, 1);
      const memoryLevel = codexPlusMemoryMetricLevel(memoryMb, yellowMemory, redMemory);

      const cpuPercent = Math.max(0, Number(sample.cpuPercent) || 0);
      const pageCpuPercent = Math.max(0, Number(sample.pageCpuPercent) || 0);
      const cpuMax = Math.max(redCpu, 1);
      const cpuLevel = codexPlusMemoryMetricLevel(pageCpuPercent, yellowCpu, redCpu);

      // 2. 顶部双仪表带（带阈值刻度）
      const summary = codexPlusMemoryElement("div", "codex-plus-mg-summary");
      summary.appendChild(codexPlusMemoryBuildMetric({
        label: "Codex 内存",
        sub: `警戒 ${codexPlusMemoryFormatBytes(redMemory * 1024 * 1024)}`,
        number: memoryParts.number,
        unit: memoryParts.unit,
        percent: (memoryMb / memoryMax) * 100,
        tickPercent: (yellowMemory / memoryMax) * 100,
        level: memoryLevel,
        title: `超过 ${codexPlusMemoryFormatBytes(yellowMemory * 1024 * 1024)} 变黄，超过 ${codexPlusMemoryFormatBytes(redMemory * 1024 * 1024)} 变红`,
      }));
      summary.appendChild(codexPlusMemoryBuildMetric({
        label: "Codex CPU",
        sub: `页面 ${codexPlusMemoryFormatPercent(pageCpuPercent, 1)}`,
        number: String(Math.round(cpuPercent)),
        unit: "%",
        percent: (cpuPercent / cpuMax) * 100,
        tickPercent: (yellowCpu / cpuMax) * 100,
        level: cpuLevel,
        title: `页面 CPU 连续 ${sustainSeconds} 秒超过 ${yellowCpu}% 变黄、超过 ${redCpu}% 变红`,
      }));
      popover.appendChild(summary);

      // 3. 三组切换标签：同时露出全部三组的数量和总内存
      const tabs = codexPlusMemoryElement("div", "codex-plus-mg-tabs");
      tabs.setAttribute("role", "tablist");
      for (const [key, label] of codexPlusMemoryGroupLabels) {
        const group = sample.groups?.[key] || {};
        const count = Array.isArray(group.processes) ? group.processes.length : 0;
        if (!count && codexPlusMemoryOptionalGroups.has(key)) continue;
        const tab = codexPlusMemoryElement("button", "codex-plus-mg-tab");
        tab.type = "button";
        tab.setAttribute("role", "tab");
        tab.setAttribute("aria-selected", String(codexPlusMemoryState.activeGroup === key));
        const tabHead = codexPlusMemoryElement("span", "codex-plus-mg-tab-head");
        tabHead.appendChild(codexPlusMemoryElement("span", "codex-plus-mg-tab-name", label));
        tabHead.appendChild(codexPlusMemoryElement("span", "codex-plus-mg-tab-count", String(count)));
        tab.appendChild(tabHead);
        tab.appendChild(codexPlusMemoryElement(
          "span",
          "codex-plus-mg-tab-meta",
          count > 0 ? codexPlusMemoryFormatBytes(group.memoryBytes) : "空闲",
        ));
        tab.addEventListener("click", () => {
          codexPlusMemoryState.activeGroup = key;
          codexPlusMemoryRenderPopover();
        });
        tabs.appendChild(tab);
      }
      popover.appendChild(tabs);

      // 4. 当前分组进程列表（中段独立滚动）
      const activeMeta = codexPlusMemoryGroupLabels.find(([key]) => key === codexPlusMemoryState.activeGroup)
        || codexPlusMemoryGroupLabels[0];
      const [activeKey, , emptyHint] = activeMeta;
      const activeGroup = sample.groups?.[activeKey] || {};
      const processes = Array.isArray(activeGroup.processes) ? activeGroup.processes : [];

      // 残留进程 / SSH 隧道分组的动作条：结束残留进程、去服务器页删掉连不上的机器。
      if (processes.length && (activeKey === "orphans" || activeKey === "tunnel")) {
        const bar = codexPlusMemoryElement("div", "codex-plus-mg-group-bar");
        const orphans = activeKey === "orphans";
        bar.appendChild(codexPlusMemoryElement(
          "span",
          "",
          orphans ? "父进程已退出、看起来是 Codex 留下的进程" : "每台服务器一个守护脚本；连不上的机器可在服务器页删除",
        ));
        const action = codexPlusMemoryElement(
          "button",
          "codex-plus-memory-reclaim",
          orphans ? (codexPlusMemoryState.terminating ? "结束中…" : "结束这些进程") : "打开服务器页",
        );
        action.type = "button";
        action.disabled = orphans && codexPlusMemoryState.terminating;
        action.addEventListener("click", orphans ? codexPlusMemoryTerminateOrphans : codexPlusMemoryOpenServers);
        bar.appendChild(action);
        popover.appendChild(bar);
      }

      if (processes.length) {
        const cols = codexPlusMemoryElement("div", "codex-plus-mg-cols");
        cols.appendChild(codexPlusMemoryElement("span", "", "进程"));
        cols.appendChild(codexPlusMemoryElement("span", "", "内存"));
        cols.appendChild(codexPlusMemoryElement("span", "", "CPU"));
        popover.appendChild(cols);
      }

      const list = codexPlusMemoryElement("div", "codex-plus-mg-list");
      if (!processes.length) {
        list.appendChild(codexPlusMemoryElement("div", "codex-plus-mg-empty", emptyHint));
      } else {
        const expanded = codexPlusMemoryState.expandedGroups.has(activeKey);
        const visible = expanded ? processes : processes.slice(0, codexPlusMemoryCollapsedLimit);
        const groupTotalMem = Math.max(
          1,
          Number(activeGroup.memoryBytes) || processes.reduce((sum, item) => sum + (Number(item.memoryBytes) || 0), 0),
        );
        for (const process of visible) {
          const procMem = Math.max(0, Number(process.memoryBytes) || 0);
          const procCpu = Math.max(0, Number(process.cpuPercent) || 0);
          const share = Math.min(100, (procMem / groupTotalMem) * 100);

          const row = codexPlusMemoryElement("div", "codex-plus-mg-row");
          row.style.setProperty("--mg-share-ratio", share >= 1.5 ? (share / 100).toFixed(3) : "0");
          if (activeKey === "codex" && share >= 35 && codexPlusMemoryState.level !== "ok") {
            row.style.setProperty("--mg-bar", "var(--mg-tone)");
          } else {
            row.style.setProperty("--mg-bar", "var(--mg-accent)");
          }

          const main = codexPlusMemoryElement("div", "codex-plus-mg-row-main");
          main.title = `${process.name}（PID ${process.pid} · 占本组 ${share.toFixed(1)}%）`;
          main.appendChild(codexPlusMemoryElement("span", "codex-plus-mg-row-name", process.name));
          main.appendChild(codexPlusMemoryElement("span", "codex-plus-mg-row-pid", `#${process.pid}`));
          row.appendChild(main);

          row.appendChild(codexPlusMemoryElement("span", "codex-plus-mg-row-mem", codexPlusMemoryFormatBytes(procMem)));

          const cpuNode = codexPlusMemoryElement("span", "codex-plus-mg-row-cpu", codexPlusMemoryFormatPercent(procCpu, 1));
          if (procCpu < 0.1) cpuNode.dataset.idle = "true";
          else if (procCpu >= 50) cpuNode.dataset.hot = "danger";
          else if (procCpu >= 20) cpuNode.dataset.hot = "warn";
          row.appendChild(cpuNode);

          list.appendChild(row);
        }

        const hiddenCount = processes.length - codexPlusMemoryCollapsedLimit;
        if (hiddenCount > 0) {
          const hiddenBytes = processes
            .slice(codexPlusMemoryCollapsedLimit)
            .reduce((sum, item) => sum + (Number(item.memoryBytes) || 0), 0);
          const toggle = codexPlusMemoryElement("button", "codex-plus-mg-more");
          toggle.type = "button";
          toggle.setAttribute("aria-expanded", String(expanded));
          toggle.appendChild(codexPlusMemoryIcon(["M4 6l4 4 4-4"], 12));
          toggle.appendChild(document.createTextNode(
            expanded
              ? "收起低占用进程"
              : `展开其余 ${hiddenCount} 个低占用进程（合计 ${codexPlusMemoryFormatBytes(hiddenBytes)}）`,
          ));
          toggle.addEventListener("click", () => {
            if (expanded) codexPlusMemoryState.expandedGroups.delete(activeKey);
            else codexPlusMemoryState.expandedGroups.add(activeKey);
            codexPlusMemoryRenderPopover();
          });
          list.appendChild(toggle);
        }
      }
      popover.appendChild(list);
      if (previousScrollTop > 0) list.scrollTop = previousScrollTop;
    } else {
      const empty = codexPlusMemoryElement("div", "codex-plus-mg-list");
      empty.appendChild(codexPlusMemoryElement(
        "div",
        "codex-plus-mg-empty",
        sample?.message || "还没有采样到数据",
      ));
      popover.appendChild(empty);
    }

    // 5. 固定底栏：独立反馈条（完整折行不截断）+ 明确动作按钮 + 安全说明
    const foot = codexPlusMemoryElement("div", "codex-plus-mg-foot");
    if (codexPlusMemoryState.reclaimResult) {
      const feedback = codexPlusMemoryElement("div", "codex-plus-mg-feedback");
      if (codexPlusMemoryState.reclaimTone) feedback.dataset.tone = codexPlusMemoryState.reclaimTone;
      const body = codexPlusMemoryElement("div", "codex-plus-mg-feedback-body");
      const iconPaths = codexPlusMemoryState.reclaimTone === "ok"
        ? ["M3.5 8.5 6.5 11.5 12.5 4.5"]
        : ["M8 4.2v4.3", "M8 11.4h.01", "M8 1.8a6.2 6.2 0 1 0 0 12.4 6.2 6.2 0 0 0 0-12.4Z"];
      body.appendChild(codexPlusMemoryIcon(iconPaths, 13));
      body.appendChild(codexPlusMemoryElement("span", "", codexPlusMemoryState.reclaimResult));
      feedback.appendChild(body);
      const dismiss = codexPlusMemoryElement("button", "codex-plus-mg-feedback-dismiss");
      dismiss.type = "button";
      dismiss.setAttribute("aria-label", "关闭提示");
      dismiss.appendChild(codexPlusMemoryIcon(["M4.5 4.5 11.5 11.5", "M11.5 4.5 4.5 11.5"], 11));
      dismiss.addEventListener("click", () => {
        codexPlusMemoryState.reclaimResult = "";
        codexPlusMemoryState.reclaimTone = "";
        codexPlusMemoryRenderPopover();
      });
      feedback.appendChild(dismiss);
      foot.appendChild(feedback);
    }

    const actions = codexPlusMemoryElement("div", "codex-plus-mg-actions");
    const busy = codexPlusMemoryState.reclaiming || codexPlusMemoryState.deepReclaiming;
    const buttons = codexPlusMemoryElement("div", "codex-plus-mg-title-wrap");
    const button = codexPlusMemoryElement("button", "codex-plus-memory-reclaim");
    button.type = "button";
    button.disabled = busy;
    const icon = codexPlusMemoryIcon(
      ["M13.2 8a5.2 5.2 0 1 1-1.3-3.4", "M13.2 2.8v2.5h-2.5"],
      13,
    );
    if (codexPlusMemoryState.reclaiming) icon.classList.add("codex-plus-mg-spin");
    button.appendChild(icon);
    button.appendChild(document.createTextNode(codexPlusMemoryState.reclaiming ? "回收中…" : "回收"));
    button.title = "页面 JS 垃圾回收 + 让 Chromium 丢掉图片、字体等缓存，不打断任何东西";
    button.addEventListener("click", codexPlusMemoryReclaim);
    buttons.appendChild(button);
    const deepButton = codexPlusMemoryElement(
      "button",
      "codex-plus-memory-reclaim",
      codexPlusMemoryState.deepReclaiming ? "深度回收中…" : "深度回收",
    );
    deepButton.type = "button";
    deepButton.disabled = busy;
    deepButton.title = "重新加载 Codex 页面，渲染进程内存降得最多";
    deepButton.addEventListener("click", codexPlusMemoryDeepReclaim);
    buttons.appendChild(deepButton);
    actions.appendChild(buttons);
    actions.appendChild(codexPlusMemoryElement("span", "codex-plus-memory-note", "不结束 Codex 进程；深度回收会重新加载页面"));
    foot.appendChild(actions);

    popover.appendChild(foot);
    codexPlusMemoryPositionPopover();
  }

  async function codexPlusMemoryReclaim() {
    if (codexPlusMemoryState.reclaiming || codexPlusMemoryState.deepReclaiming) return;
    codexPlusMemoryState.reclaiming = true;
    codexPlusMemoryState.reclaimResult = "";
    codexPlusMemoryState.reclaimTone = "";
    codexPlusMemoryRenderPopover();
    try {
      const result = await codexPlusMemoryHost.call("/memory/reclaim", {});
      codexPlusMemoryState.reclaimTone = "ok";
      codexPlusMemoryState.reclaimResult = codexPlusMemoryReclaimSummary(result);
    } catch (error) {
      codexPlusMemoryState.reclaimTone = "error";
      codexPlusMemoryState.reclaimResult = `回收失败：${error?.message || error}`;
    } finally {
      codexPlusMemoryState.reclaiming = false;
      codexPlusMemoryRenderPopover();
    }
  }

  async function codexPlusMemoryDeepReclaim() {
    if (codexPlusMemoryState.reclaiming || codexPlusMemoryState.deepReclaiming) return;
    const answer = await codexPlusMemoryHost.ask({
      title: "深度回收会重新加载 Codex 页面：窗口会闪一下，后台任务继续运行；输入框里还没发送的草稿可能丢失。继续吗？",
      options: [{ value: "no", label: "取消" }, { value: "yes", label: "继续" }],
    });
    if (answer?.value !== "yes") return;
    codexPlusMemoryState.deepReclaiming = true;
    codexPlusMemoryState.reclaimResult = "";
    codexPlusMemoryState.reclaimTone = "";
    codexPlusMemoryRenderPopover();
    try {
      const result = await codexPlusMemoryHost.call("/memory/reclaim-deep", {});
      // 页面通常会在这条结果返回前就刷新掉；刷新后由 /memory/stats 的 lastDeepReclaim 补提示。
      const rss = codexPlusMemoryBytesChange(result?.rssBeforeBytes, result?.rssAfterBytes);
      codexPlusMemoryState.reclaimTone = "ok";
      codexPlusMemoryState.reclaimResult = rss ? `已重新加载 · 渲染进程 ${rss}` : "已重新加载 Codex 页面";
    } catch (error) {
      codexPlusMemoryState.reclaimTone = "error";
      codexPlusMemoryState.reclaimResult = `深度回收失败：${error?.message || error}`;
    } finally {
      codexPlusMemoryState.deepReclaiming = false;
      codexPlusMemoryRenderPopover();
    }
  }

  async function codexPlusMemoryTerminateOrphans() {
    const count = Number(codexPlusMemoryState.sample?.groups?.orphans?.processes?.length) || 0;
    if (!count || codexPlusMemoryState.terminating) return;
    const answer = await codexPlusMemoryHost.ask({
      title: `结束这 ${count} 个疑似残留进程？只发送 SIGTERM，Codex 正在使用的进程不受影响。`,
      options: [{ value: "no", label: "取消" }, { value: "yes", label: "继续" }],
    });
    if (answer?.value !== "yes") return;
    codexPlusMemoryState.terminating = true;
    codexPlusMemoryState.reclaimResult = "";
    codexPlusMemoryState.reclaimTone = "";
    codexPlusMemoryRenderPopover();
    try {
      const result = await codexPlusMemoryHost.call("/memory/orphans/terminate", {});
      codexPlusMemoryState.reclaimTone = "ok";
      codexPlusMemoryState.reclaimResult = `已结束 ${Number(result?.terminated) || 0} 个进程`;
      codexPlusMemorySchedule(0);
    } catch (error) {
      codexPlusMemoryState.reclaimTone = "error";
      codexPlusMemoryState.reclaimResult = `结束进程失败：${error?.message || error}`;
    } finally {
      codexPlusMemoryState.terminating = false;
      codexPlusMemoryRenderPopover();
    }
  }

  async function codexPlusMemoryOpenServers() {
    try {
      const result = await codexPlusMemoryHost.call("/manager/open", { page: "servers" });
      codexPlusMemoryHost.toast(result?.status === "ok" ? "已打开服务器页" : result?.message || "打开服务器页失败");
    } catch (error) {
      codexPlusMemoryHost.toast(`打开服务器页失败：${error?.message || error}`);
    }
  }

  /** 页面刷新后拓展会重新注入，这里补一次深度回收结果提示；每个结果只提示一次。 */
  function codexPlusMemoryNotifyDeepReclaim(sample) {
    const last = sample?.lastDeepReclaim;
    const at = Number(last?.at) || 0;
    if (!at || at === codexPlusMemoryState.lastDeepReclaimAt) return;
    codexPlusMemoryState.lastDeepReclaimAt = at;
    const rss = codexPlusMemoryBytesChange(last?.rssBeforeBytes, last?.rssAfterBytes);
    if (!rss) return;
    codexPlusMemoryState.reclaimTone = "ok";
    codexPlusMemoryState.reclaimResult = `上次深度回收：渲染进程 ${rss}`;
    codexPlusMemoryHost.toast(`深度回收完成：渲染进程 ${rss}`);
  }

  function codexPlusMemorySchedule(delay) {
    if (!codexPlusMemoryState.running) return;
    clearTimeout(codexPlusMemoryState.timer);
    codexPlusMemoryState.timer = window.setTimeout(codexPlusMemoryTick, delay);
  }

  async function codexPlusMemoryTick() {
    if (!codexPlusMemoryState.running) return;
    // 窗口不可见时不采样，但保留定时器，切回来下一拍继续。
    if (document.hidden) {
      codexPlusMemorySchedule(codexPlusMemorySampleMs);
      return;
    }
    if (codexPlusMemoryState.inFlight) {
      codexPlusMemorySchedule(codexPlusMemorySampleMs);
      return;
    }
    codexPlusMemoryState.inFlight = true;
    try {
      const sample = await codexPlusMemoryHost.call("/memory/stats", {});
      if (!codexPlusMemoryState.running) return;
      codexPlusMemoryState.sample = sample || null;
    } catch (error) {
      if (!codexPlusMemoryState.running) return;
      codexPlusMemoryState.sample = {
        status: "failed",
        message: `内存采样失败：${error?.message || error}`,
      };
    } finally {
      codexPlusMemoryState.inFlight = false;
    }
    codexPlusMemoryEnsureNode();
    codexPlusMemoryNotifyDeepReclaim(codexPlusMemoryState.sample);
    codexPlusMemoryRender();
    codexPlusMemorySchedule(codexPlusMemorySampleMs);
  }

  function startCodexPlusMemoryGuard() {
    if (codexPlusMemoryState.running) return;
    codexPlusMemoryState.running = true;
    codexPlusMemoryInstallStyle();
    codexPlusMemoryEnsureNode();
    codexPlusMemorySchedule(600);
  }

  function syncCodexPlusMemoryGuard() {
    codexPlusMemoryEnsureNode();
    codexPlusMemoryRender();
    codexPlusMemorySchedule(0);
  }

  function stopCodexPlusMemoryGuard() {
    codexPlusMemoryState.running = false;
    clearTimeout(codexPlusMemoryState.timer);
    codexPlusMemoryState.timer = 0;
    codexPlusMemoryClosePopover();
    codexPlusMemoryState.node?.remove();
    codexPlusMemoryState.node = null;
    codexPlusMemoryState.sample = null;
    codexPlusMemoryState.yellowSince = 0;
    codexPlusMemoryState.redSince = 0;
    codexPlusMemoryState.inFlight = false;
    codexPlusMemoryState.reclaiming = false;
    codexPlusMemoryState.deepReclaiming = false;
    codexPlusMemoryState.terminating = false;
    codexPlusMemoryState.reclaimResult = "";
    codexPlusMemoryState.reclaimTone = "";
    codexPlusMemoryState.lastDeepReclaimAt = 0;
    codexPlusMemoryState.activeGroup = "codex";
    codexPlusMemoryState.expandedGroups.clear();
    document.getElementById(codexPlusMemoryStyleId)?.remove();
  }
