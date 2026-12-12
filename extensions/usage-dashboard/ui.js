  const codexMaxUi = {
    text(zh, en) { return /^zh/i.test(document.documentElement.lang || navigator.language || "") ? zh : en; },
    escape(value) { return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); },
    number(value) { return Number.isFinite(value) ? new Intl.NumberFormat(navigator.language, { notation: "compact", maximumFractionDigits: 2 }).format(value) : "—"; },
    button(label, action) { const b = document.createElement("button"); b.type = "button"; b.textContent = label; b.addEventListener("click", action); return b; },
    style() {
      const css = `
        .cm-insights.cm-usage{--cm-bg:var(--codex-plus-settings-card-bg,var(--color-background-panel,var(--color-surface,#fff)));--cm-canvas:var(--codex-plus-settings-page-bg,var(--color-surface,transparent));--cm-soft:color-mix(in srgb,currentColor 4.5%,transparent);--cm-hover:color-mix(in srgb,currentColor 7.5%,transparent);--cm-muted:var(--codex-plus-text-secondary,var(--color-text-secondary,#66736e));--cm-faint:var(--codex-plus-text-tertiary,color-mix(in srgb,currentColor 48%,transparent));--cm-line:var(--codex-plus-settings-card-border,color-mix(in srgb,currentColor 11%,transparent));--cm-line-strong:color-mix(in srgb,currentColor 18%,transparent);--cm-accent:#0284c7;--cm-accent-2:#16a34a;--cm-accent-3:#7c3aed;--cm-ok:var(--codex-plus-success,#16a34a);--cm-warn:var(--codex-plus-warning,#d97706);--cm-err:var(--codex-plus-danger,#dc2626);color:var(--codex-plus-text,var(--color-text-primary,inherit));font-family:inherit;font-size:13px;line-height:1.5;min-width:0;container-type:inline-size}
        .dark .cm-insights.cm-usage,[data-theme="dark"] .cm-insights.cm-usage{--cm-accent:#38bdf8;--cm-accent-2:#4ade80;--cm-accent-3:#a78bfa}
        @media (prefers-color-scheme:dark){:root:not([data-theme="light"]):not(.light) .cm-insights.cm-usage{--cm-accent:#38bdf8;--cm-accent-2:#4ade80;--cm-accent-3:#a78bfa}}
        .cm-insights.cm-usage,.cm-insights.cm-usage *{box-sizing:border-box}.cm-insights.cm-usage h2{font-size:21px;margin:0;font-weight:650}.cm-insights.cm-usage h3{font-size:14px;margin:0 0 12px}.cm-insights.cm-usage p{margin:8px 0;overflow-wrap:anywhere}
        .cm-insights.cm-usage button,.cm-insights.cm-usage select,.cm-insights.cm-usage input{font:inherit;color:inherit;background:var(--cm-bg);border:1px solid var(--cm-line);border-radius:8px;padding:6px 10px;min-width:0}.cm-insights.cm-usage button{cursor:pointer}.cm-insights.cm-usage button:hover{background:var(--cm-hover)}.cm-insights.cm-usage button:disabled{opacity:.45;cursor:default}.cm-insights.cm-usage :focus-visible{outline:2px solid var(--cm-accent);outline-offset:2px}.cm-insights.cm-usage button[aria-selected=true]{background:color-mix(in srgb,var(--cm-accent) 13%,var(--cm-bg));border-color:var(--cm-accent)}
        .cm-insights.cm-usage .cm-toolbar{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:16px}.cm-insights.cm-usage .cm-toolbar h2{flex:1}.cm-insights.cm-usage .cm-muted{color:var(--cm-muted);font-size:12px}.cm-insights.cm-usage .cm-card{border:1px solid var(--cm-line);border-radius:12px;padding:16px;background:var(--cm-bg);margin-bottom:14px}.cm-insights.cm-usage .cm-note{padding:10px 12px;border-left:3px solid var(--cm-warn);border-radius:0 8px 8px 0;background:color-mix(in srgb,var(--cm-warn) 9%,transparent);margin-bottom:12px;white-space:pre-wrap;font-size:12px}.cm-insights.cm-usage .cm-table{overflow:auto}.cm-insights.cm-usage table{border-collapse:collapse;width:100%;text-align:left;font-size:12px}.cm-insights.cm-usage th,.cm-insights.cm-usage td{padding:8px 9px;border-bottom:1px solid var(--cm-line);white-space:nowrap}.cm-insights.cm-usage td:first-child{white-space:normal;overflow-wrap:anywhere;max-width:320px}.cm-insights.cm-usage th{font-weight:550;color:var(--cm-muted)}
        /* 用量统计：高密监控台（方案 D） */
        .cm-usage{padding:16px 20px 28px;max-width:1460px;margin:0 auto;width:100%;position:relative}
        .cm-usage .cmu-num{font-variant-numeric:tabular-nums}.cm-usage .cmu-mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-variant-numeric:tabular-nums}
        .cm-usage .cmu-topbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:8px 12px;border-radius:11px;background:var(--cm-bg);border:1px solid var(--cm-line);margin-bottom:12px}
        .cm-usage .cmu-topbar-right{margin-left:auto;display:flex;align-items:center;gap:7px;flex-wrap:wrap}
        .cm-usage .cmu-seg{display:inline-flex;padding:2px;border-radius:8px;background:var(--cm-soft);border:1px solid var(--cm-line);gap:2px}
        .cm-usage .cmu-seg button{border:0;background:transparent;color:var(--cm-muted);padding:4px 9px;border-radius:6px;font-size:12px;font-weight:500}
        .cm-usage .cmu-seg button:hover{color:inherit;background:transparent}.cm-usage .cmu-seg button[aria-selected=true]{background:var(--cm-bg);color:inherit;box-shadow:0 1px 2px rgba(0,0,0,.08)}
        .cm-usage .cmu-select{padding:5px 10px;font-size:12px;max-width:190px}.cm-usage .cmu-btn{padding:5px 10px;font-size:12px;font-weight:500}
        .cm-usage .cmu-btn-primary{background:var(--cm-accent);border-color:transparent;color:#fff;font-weight:550;padding:6px 13px}.cm-usage .cmu-btn-primary:hover{filter:brightness(1.07);background:var(--cm-accent)}
        .cm-usage .cmu-btn-ghost{border-color:transparent;background:transparent;color:var(--cm-accent);padding:3px 7px;font-size:12px}.cm-usage .cmu-btn-ghost:hover{background:var(--cm-soft)}
        .cm-usage .cmu-pill{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;font-weight:500;padding:3px 9px;border-radius:999px;white-space:nowrap;border:1px solid transparent;background:var(--cm-soft);color:var(--cm-muted)}
        .cm-usage button.cmu-pill{cursor:pointer}.cm-usage button.cmu-pill:hover{filter:brightness(.96)}
        .cm-usage .cmu-pill-ok{background:color-mix(in srgb,var(--cm-ok) 12%,transparent);color:var(--cm-ok)}.cm-usage .cmu-pill-warn{background:color-mix(in srgb,var(--cm-warn) 13%,transparent);color:var(--cm-warn)}.cm-usage .cmu-pill-err{background:color-mix(in srgb,var(--cm-err) 13%,transparent);color:var(--cm-err)}
        .cm-usage .cmu-dot{width:6px;height:6px;border-radius:50%;background:currentColor;flex:none}
        .cm-usage .cmu-mini-prog{width:42px;height:4px;border-radius:99px;background:color-mix(in srgb,currentColor 20%,transparent);overflow:hidden;display:inline-block;vertical-align:middle}
        .cm-usage .cmu-mini-prog>i{display:block;height:100%;background:currentColor;border-radius:99px}
        .cm-usage .cmu-popover{background:var(--cm-bg);border:1px solid var(--cm-line);border-radius:10px;padding:10px 14px;margin-bottom:12px;font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
        .cm-usage .cmu-kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px;margin-bottom:12px}
        .cm-usage .cmu-kpi{background:var(--cm-bg);border:1px solid var(--cm-line);border-radius:10px;padding:11px 14px;min-width:0}
        .cm-usage .cmu-kpi-k{font-size:11.5px;color:var(--cm-muted);display:flex;justify-content:space-between;align-items:center;gap:6px}
        .cm-usage .cmu-kpi-v{font-size:23px;font-weight:700;letter-spacing:-.02em;line-height:1.25;margin:3px 0 2px;font-variant-numeric:tabular-nums}
        .cm-usage .cmu-kpi-s{font-size:11px;color:var(--cm-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
        .cm-usage .cmu-spotlight{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:9px 13px;border-radius:10px;background:color-mix(in srgb,var(--cm-accent) 10%,var(--cm-bg));border:1px solid color-mix(in srgb,var(--cm-accent) 30%,transparent);margin-bottom:12px;font-size:12px}
        .cm-usage .cmu-bento{display:grid;grid-template-columns:repeat(12,minmax(0,1fr));gap:12px}
        .cm-usage .cmu-panel{background:var(--cm-bg);border:1px solid var(--cm-line);border-radius:11px;padding:14px 16px;min-width:0}
        .cm-usage .cmu-span-7{grid-column:span 7}.cm-usage .cmu-span-5{grid-column:span 5}.cm-usage .cmu-span-12{grid-column:span 12}
        .cm-usage .cmu-panel-h{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:11px;flex-wrap:wrap}
        .cm-usage .cmu-panel-h h3{margin:0;font-size:13px;font-weight:620}
        .cm-usage .cmu-r{text-align:right}.cm-usage tr.cmu-row-sel td{background:color-mix(in srgb,var(--cm-accent) 10%,transparent)}
        .cm-usage tbody tr[data-click]:hover td{background:var(--cm-soft);cursor:pointer}
        .cm-usage .cmu-bar-track{height:3px;width:100%;max-width:120px;background:var(--cm-line);border-radius:99px;margin-top:4px;overflow:hidden}.cm-usage .cmu-bar-track>i{display:block;height:100%;background:var(--cm-accent);border-radius:99px}
        .cm-usage .cmu-cal-layout{display:flex;justify-content:space-between;align-items:flex-start;gap:14px;flex-wrap:wrap}
        .cm-usage .cmu-cal-main{flex:1;min-width:220px;overflow-x:auto}
        .cm-usage .cmu-cal-grid{display:flex;gap:6px;align-items:flex-start}
        .cm-usage .cmu-cal-days{display:grid;grid-template-rows:repeat(7,13px);gap:3px;padding-top:17px;font-size:10px;color:var(--cm-faint);user-select:none}
        .cm-usage .cmu-cal-days span{line-height:13px}
        .cm-usage .cmu-cal-months{display:flex;gap:3px;height:14px;margin-bottom:3px;font-size:10px;color:var(--cm-faint)}
        .cm-usage .cmu-cal-months span{width:13px;flex:none;white-space:nowrap;overflow:visible}
        .cm-usage .cmu-cal-cols{display:flex;gap:3px}.cm-usage .cmu-cal-col{display:grid;grid-template-rows:repeat(7,13px);gap:3px}
        .cm-usage .cmu-cell{width:13px;height:13px;border-radius:3px;border:1px solid transparent;cursor:pointer}
        .cm-usage .cmu-cell.empty{opacity:0;pointer-events:none}
        .cm-usage .cmu-cell.l0{background:var(--cm-soft);border-color:var(--cm-line)}
        .cm-usage .cmu-cell.l1{background:color-mix(in srgb,var(--cm-accent) 24%,var(--cm-bg))}
        .cm-usage .cmu-cell.l2{background:color-mix(in srgb,var(--cm-accent) 46%,var(--cm-bg))}
        .cm-usage .cmu-cell.l3{background:color-mix(in srgb,var(--cm-accent) 72%,var(--cm-bg))}
        .cm-usage .cmu-cell.l4{background:var(--cm-accent)}
        .cm-usage .cmu-cell:hover,.cm-usage .cmu-cell.sel{border-color:currentColor;transform:scale(1.18)}
        .cm-usage .cmu-cal-legend{display:flex;align-items:center;gap:4px;font-size:10.5px;color:var(--cm-faint);margin-top:8px}
        .cm-usage .cmu-cal-legend i{width:10px;height:10px;border-radius:2px;display:inline-block}
        .cm-usage .cmu-cal-side{width:136px;flex:none;display:flex;flex-direction:column;gap:8px;padding-left:12px;border-left:1px solid var(--cm-line)}
        .cm-usage .cmu-stat-tile{background:var(--cm-soft);border-radius:8px;padding:8px 10px}
        .cm-usage .cmu-stat-tile strong{display:block;font-size:15px;font-weight:700;margin-top:2px;font-variant-numeric:tabular-nums}
        .cm-usage .cmu-hb{display:flex;gap:3px;height:24px;align-items:stretch;margin-bottom:10px}
        .cm-usage .cmu-hb-bar{flex:1;min-width:3px;max-width:28px;border-radius:3px;cursor:pointer;opacity:.88;border:0;padding:0}
        .cm-usage .cmu-hb-bar:hover,.cm-usage .cmu-hb-bar.sel{opacity:1;outline:1.5px solid currentColor}
        .cm-usage .cmu-hb-ok{background:var(--cm-ok)}.cm-usage .cmu-hb-retry{background:var(--cm-warn)}.cm-usage .cmu-hb-err{background:var(--cm-err)}
        .cm-usage .cmu-req-split{display:grid;grid-template-columns:1.15fr .85fr;gap:10px;align-items:start}
        .cm-usage .cmu-req-list{max-height:190px;overflow:auto;border:1px solid var(--cm-line);border-radius:8px}
        .cm-usage .cmu-req-detail{background:var(--cm-soft);border:1px solid var(--cm-line);border-radius:8px;padding:10px 12px;font-size:12px;min-height:190px}
        .cm-usage .cmu-err-box{margin-top:7px;padding:8px 10px;border-radius:7px;background:color-mix(in srgb,var(--cm-err) 11%,transparent);color:var(--cm-err);font-size:11px;white-space:pre-wrap;word-break:break-word;max-height:120px;overflow:auto}
        .cm-usage .cmu-drawer-mask{position:fixed;inset:0;z-index:2147482900;background:rgba(0,0,0,.32);display:flex;justify-content:flex-end}
        .cm-usage .cmu-drawer{width:min(520px,96vw);height:100%;background:var(--cm-bg);border-left:1px solid var(--cm-line);padding:18px 20px;overflow-y:auto;box-shadow:-8px 0 28px rgba(0,0,0,.2)}
        .cm-usage .cmu-price-in{width:76px;padding:4px 7px;text-align:right;font-size:12px}
        .cm-usage .cmu-tip{position:fixed;z-index:2147482950;pointer-events:none;background:#161c19;color:#f3f7f5;padding:8px 11px;border-radius:8px;font-size:11.5px;line-height:1.5;box-shadow:0 8px 24px rgba(0,0,0,.3);max-width:250px;display:none}
        .cm-usage .cmu-tip.show{display:block}.cm-usage .cmu-tip-row{display:flex;justify-content:space-between;gap:12px}
        .cm-usage .cmu-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap}
        @container(max-width:980px){.cm-usage .cmu-kpis{grid-template-columns:repeat(3,minmax(0,1fr))}.cm-usage .cmu-span-7,.cm-usage .cmu-span-5{grid-column:span 12}.cm-usage .cmu-req-split{grid-template-columns:1fr}}
        @container(max-width:560px){.cm-usage{padding:12px}.cm-usage .cmu-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.cm-usage .cmu-kpi-v{font-size:19px}.cm-usage .cmu-cal-side{width:100%;flex-direction:row;border-left:0;border-top:1px solid var(--cm-line);padding:10px 0 0}.cm-usage .cmu-stat-tile{flex:1}.cm-usage .cmu-topbar-right{margin-left:0}}
      `;
      let style = document.getElementById("codex-max-usage-style");
      if (style) { if (style.textContent !== css) style.textContent = css; return; }
      style = document.createElement("style"); style.id = "codex-max-usage-style";
      style.setAttribute("data-codex-plus-ext", "usage-dashboard");
      style.textContent = css;
      document.head.appendChild(style);
    },
  };
