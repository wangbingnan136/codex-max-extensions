function codexMaxInstalledPlugins(native, inventory) {
  const rows = new Map();
  for (const marketplace of native?.marketplaces || []) {
    for (const plugin of marketplace.plugins || []) {
      if (plugin.installed !== true || !plugin.id || !plugin.name) continue;
      const official = /^openai-(?:bundled|primary-runtime|curated|api-curated)(?:-|$)/.test(marketplace.name || "");
      const iface = plugin.interface || {};
      const row = {
        key: `native:${plugin.id}`,
        kind: "native",
        id: plugin.id,
        name: plugin.name,
        title: iface.displayName || plugin.name,
        description: iface.shortDescription || "",
        source: marketplace.name || "",
        group: official ? "official" : "custom",
        enabled: plugin.enabled === true,
        version: plugin.localVersion || plugin.version || "",
        category: iface.category || "",
        brandColor: /^#[0-9a-f]{3,8}$/i.test(iface.brandColor || "") ? iface.brandColor : "",
        marketplacePath: marketplace.path,
        summary: plugin,
      };
      rows.set(row.key, row);
    }
  }
  for (const script of inventory?.scripts || []) {
    if (!script.key || script.source === "builtin") continue;
    const pkg = script.package || {};
    rows.set(`extension:${script.key}`, {
      key: `extension:${script.key}`,
      kind: "extension",
      id: script.key,
      name: pkg.id || script.name,
      title: script.name || pkg.id || script.key,
      description: pkg.description || "",
      source: "codex-max",
      group: "extensions",
      enabled: script.enabled === true && inventory.enabled !== false,
      version: pkg.version || "",
      category: "",
      brandColor: "",
      script,
    });
  }
  return [...rows.values()].sort((a, b) => a.title.localeCompare(b.title));
}

const codexMaxPluginSvgPaths = {
  spark: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z"/><path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8Z"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18"/>',
  chrome: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="3.5"/><path d="M12 8.5h8.2M8.9 13.8l-4.1-7M15.1 13.8l-4.1 7"/>',
  desktop: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  sigma: '<path d="M18 5H7l6 7-6 7h11"/>',
  doc: '<path d="M7 3h7l5 5v13H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M14 3v5h5M9 13h6M9 17h4"/>',
  pdf: '<path d="M7 3h7l5 5v13H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="M14 3v5h5M9 15h6"/>',
  slides: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8M8 10h8"/>',
  sheet: '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 10h16M10 4v16"/>',
  grid: '<rect x="4" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5"/>',
  chart: '<path d="M5 20v-6M12 20V5M19 20v-10"/>',
  wrench: '<path d="M14.7 6.3a4.5 4.5 0 0 0-5.8 5.8L4 17l3 3 4.9-4.9a4.5 4.5 0 0 0 5.8-5.8l-2.6 2.6-2.2-2.2Z"/>',
  scissors: '<circle cx="6.5" cy="7" r="2.5"/><circle cx="6.5" cy="17" r="2.5"/><path d="M20 5 8.7 15.3M14.5 14.5 20 19M8.7 8.7 12 12"/>',
  record: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none"/>',
  plug: '<path d="M12 22v-5"/><path d="M9 8V2"/><path d="M15 8V2"/><path d="M18 8v5a4 4 0 0 1-4 4h-4a4 4 0 0 1-4-4V8Z"/>',
};

function codexMaxPluginVisual(item) {
  const key = `${item.name || ""} ${item.title || ""} ${item.id || ""}`.toLowerCase();
  const rules = [
    [/\bchrome\b/, "chrome", "#10a37f"],
    [/\bbrowser\b/, "globe", "#013b7b"],
    [/computer[- ]?use/, "desktop", "#334155"],
    [/latex/, "sigma", "#2563eb"],
    [/\bpdf\b/, "pdf", "#dc2626"],
    [/presentation|slide|pptx/, "slides", "#ea580c"],
    [/spreadsheet|excel|xlsx/, "sheet", "#16a34a"],
    [/document|pages|docx/, "doc", "#2563eb"],
    [/template/, "grid", "#0d9488"],
    [/visual|chart/, "chart", "#0169cc"],
    [/ponytail/, "scissors", "#d97706"],
    [/record/, "record", "#e11d48"],
    [/app-tools|tools/, "wrench", "#475569"],
  ];
  for (const [pattern, icon, fallbackColor] of rules) {
    if (pattern.test(key)) return { icon, color: item.brandColor || fallbackColor };
  }
  const palette = ["#2563eb", "#0d9488", "#7c3aed", "#d97706", "#059669", "#db2777"];
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) hash = (hash * 31 + key.charCodeAt(index)) >>> 0;
  return {
    icon: item.kind === "extension" ? "spark" : "plug",
    color: item.brandColor || palette[hash % palette.length],
  };
}

function codexMaxPluginIconHtml(item, large = false) {
  const { icon, color } = codexMaxPluginVisual(item);
  const paths = codexMaxPluginSvgPaths[icon] || codexMaxPluginSvgPaths.plug;
  return `<span class="cmp-ico${large ? " is-lg" : ""}" style="--cmp-c:${color}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${paths}</svg></span>`;
}

const codexMaxPluginTileSvg = '<svg aria-hidden="true" focusable="false" height="16" viewBox="0 0 16 16" width="16" xmlns="http://www.w3.org/2000/svg"><path fill-rule="evenodd" clip-rule="evenodd" d="M8.25031 1.46094C12.2175 1.46116 14.7053 4.56317 14.4573 8.11328C14.3646 9.44154 13.6395 10.4315 12.6556 10.834C11.7842 11.1903 10.7744 11.0568 9.95637 10.3848C9.43406 10.8255 8.8274 11.1141 8.19465 11.167C7.46206 11.2281 6.74478 10.9691 6.16535 10.3672L6.16145 10.3623C6.16145 10.3623 6.15859 10.3586 6.15656 10.3564C6.15204 10.3517 6.14556 10.344 6.13703 10.335C6.11976 10.3167 6.09427 10.29 6.06281 10.2568C5.9996 10.1901 5.90986 10.0966 5.80793 9.98926C5.60368 9.77412 5.34664 9.50307 5.1341 9.28125C4.86457 8.99958 4.87183 8.55158 5.15363 8.28027L5.31672 8.12207L4.72004 7.50195C4.5193 7.29309 4.52604 6.96077 4.73469 6.75977C4.94359 6.55869 5.27678 6.56454 5.47785 6.77344L6.07453 7.39355L7.51789 6.00391L6.92121 5.38379C6.72021 5.17497 6.72621 4.8427 6.93488 4.6416C7.14378 4.44052 7.47697 4.44638 7.67805 4.65527L8.27473 5.27539L8.44465 5.1123C8.72754 4.84001 9.17872 4.85048 9.44953 5.13477L10.4808 6.21777C11.074 6.8285 11.3084 7.55474 11.2132 8.28613C11.1518 8.75707 10.9544 9.20384 10.6683 9.60938C11.1897 10.0141 11.7752 10.0597 12.2581 9.8623C12.8307 9.6281 13.3423 9.01591 13.4105 8.04004C13.6191 5.05211 11.5645 2.51194 8.25031 2.51172C5.3194 2.51172 2.78634 4.7507 2.58918 7.57031C2.36888 10.7251 4.6005 13.3876 7.99836 13.3877C9.02878 13.3877 10.0514 13.1687 10.8314 12.7041C11.0805 12.5558 11.4027 12.6377 11.5511 12.8867C11.6992 13.1357 11.6174 13.4581 11.3685 13.6064C10.3813 14.1943 9.15795 14.4375 7.99836 14.4375C3.956 14.4374 1.28142 11.2234 1.54133 7.49805C1.77976 4.08387 4.81315 1.46094 8.25031 1.46094ZM6.12727 8.80176C6.27942 8.9613 6.43614 9.12597 6.56965 9.2666C6.67197 9.37438 6.76112 9.4683 6.82453 9.53516C6.856 9.56836 6.88138 9.59493 6.89875 9.61328L6.9261 9.6416C7.2937 10.0219 7.7023 10.154 8.10774 10.1201C8.52986 10.0848 8.998 9.86387 9.43293 9.44531C9.87269 9.02201 10.1181 8.56488 10.1722 8.14941C10.2235 7.75361 10.1099 7.34127 9.72492 6.94629L9.72102 6.94238L8.9261 6.10742L6.12727 8.80176Z" fill="currentColor"></path></svg>';

const codexMaxInstalledPluginsCss = `
  .cm-insights{--cm-bg:var(--codex-plus-settings-card-bg,var(--color-background-panel,var(--color-surface,#fff)));--cm-canvas:var(--codex-plus-settings-page-bg,var(--color-surface,transparent));--cm-soft:color-mix(in srgb,currentColor 4.5%,transparent);--cm-hover:color-mix(in srgb,currentColor 7.5%,transparent);--cm-muted:var(--codex-plus-text-secondary,var(--color-text-secondary,#66736e));--cm-faint:var(--codex-plus-text-tertiary,color-mix(in srgb,currentColor 48%,transparent));--cm-line:var(--codex-plus-settings-card-border,color-mix(in srgb,currentColor 11%,transparent));--cm-line-strong:color-mix(in srgb,currentColor 18%,transparent);--cm-accent:#0284c7;--cm-ok:var(--codex-plus-success,#16a34a);--cm-warn:var(--codex-plus-warning,#d97706);color:var(--codex-plus-text,var(--color-text-primary,inherit));font-family:inherit;font-size:13px;line-height:1.5;min-width:0;container-type:inline-size}
  .dark .cm-insights,[data-theme="dark"] .cm-insights{--cm-accent:#38bdf8}
  @media (prefers-color-scheme:dark){:root:not([data-theme="light"]):not(.light) .cm-insights{--cm-accent:#38bdf8}}
  .cm-insights,.cm-insights *{box-sizing:border-box}.cm-insights h2{font-size:21px;margin:0;font-weight:650}.cm-insights h3{font-size:14px;margin:0 0 12px}.cm-insights p{margin:8px 0;overflow-wrap:anywhere}
  .cm-insights button,.cm-insights select,.cm-insights input{font:inherit;color:inherit;background:var(--cm-bg);border:1px solid var(--cm-line);border-radius:8px;padding:6px 10px;min-width:0}.cm-insights button{cursor:pointer}.cm-insights button:hover{background:var(--cm-hover)}.cm-insights button:disabled{opacity:.45;cursor:default}.cm-insights :focus-visible{outline:2px solid var(--cm-accent);outline-offset:2px}.cm-insights button[aria-selected=true]{background:color-mix(in srgb,var(--cm-accent) 13%,var(--cm-bg));border-color:var(--cm-accent)}
  .cm-insights .cm-muted{color:var(--cm-muted);font-size:12px}.cm-insights .cm-card{border:1px solid var(--cm-line);border-radius:12px;padding:16px;background:var(--cm-bg);margin-bottom:14px}.cm-insights .cm-note{padding:10px 12px;border-left:3px solid var(--cm-warn);border-radius:0 8px 8px 0;background:color-mix(in srgb,var(--cm-warn) 9%,transparent);margin-bottom:12px;white-space:pre-wrap;font-size:12px}
  [data-codex-max-plugin-host]>:not([data-codex-max-plugin-content]){display:none!important}.cm-plugin-native{position:absolute;inset:0;z-index:20;overflow:hidden;display:flex;flex-direction:column;background:var(--color-surface,#fff)}
  .cm-plugins{display:flex;flex-direction:column;height:100%;min-height:0;width:100%}
  .cm-plugins .cmp-head{flex:none;padding:14px 20px 12px;border-bottom:1px solid var(--cm-line);display:flex;flex-direction:column;gap:10px}
  .cm-plugins .cmp-head-row{display:flex;align-items:center;justify-content:space-between;gap:10px}.cm-plugins .cmp-title-wrap{display:flex;align-items:center;gap:8px;min-width:0}.cm-plugins .cmp-title-wrap h2{font-size:16px;font-weight:650;margin:0;line-height:1.3}
  .cm-plugins .cmp-count{font-size:11.5px;font-variant-numeric:tabular-nums;padding:1px 8px;border-radius:999px;background:var(--cm-soft);color:var(--cm-muted)}
  .cm-plugins .cmp-icon-btn{width:28px;height:28px;padding:0;border:0;border-radius:8px;background:var(--cm-soft);color:inherit;display:inline-flex;align-items:center;justify-content:center;flex:none}.cm-plugins .cmp-icon-btn:hover{background:var(--cm-hover)}
  .cm-plugins .cmp-controls{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.cm-plugins .cmp-search-wrap{position:relative;flex:1;min-width:170px}.cm-plugins .cmp-search-ico{position:absolute;left:11px;top:50%;transform:translateY(-50%);width:14px;height:14px;color:var(--cm-faint);pointer-events:none;display:inline-flex;align-items:center;justify-content:center}
  .cm-plugins .cmp-search{width:100%;padding:6px 12px 6px 30px;border-radius:999px;font-size:12.5px;background:var(--cm-bg);border:1px solid var(--cm-line);outline:none}.cm-plugins .cmp-search:focus{border-color:var(--cm-accent)}
  .cm-plugins .cmp-pills{display:inline-flex;align-items:center;gap:2px;padding:2px;border-radius:999px;background:var(--cm-soft);border:1px solid var(--cm-line);overflow-x:auto;max-width:100%}.cm-plugins .cmp-pills button{border:0;background:transparent;color:var(--cm-muted);padding:4px 10px;border-radius:999px;font-size:12px;line-height:16px;white-space:nowrap}.cm-plugins .cmp-pills button:hover{color:inherit;background:transparent}.cm-plugins .cmp-pills button[aria-pressed=true]{background:var(--cm-bg);color:inherit;font-weight:600;box-shadow:0 1px 2px rgba(0,0,0,.07)}
  .cm-plugins .cmp-status{margin:0;padding:0 20px}.cm-plugins .cmp-status:empty{display:none}.cm-plugins .cmp-status.cm-note{margin:10px 20px 0;padding:8px 12px}.cm-plugins .cmp-split{flex:1;min-height:0;display:flex;overflow:hidden}
  .cm-plugins .cmp-nav{width:264px;flex:none;border-right:1px solid var(--cm-line);overflow-y:auto;padding:10px;display:flex;flex-direction:column;gap:2px;background:color-mix(in srgb,currentColor 2%,transparent)}.cm-plugins .cmp-group-title{font-size:11px;font-weight:600;color:var(--cm-faint);padding:8px 8px 4px;display:flex;align-items:center;justify-content:space-between}.cm-plugins .cmp-group-title:first-child{padding-top:2px}
  .cm-plugins .cmp-row{width:100%;text-align:left;border:1px solid transparent;border-radius:11px;padding:8px 9px;background:transparent;display:flex;align-items:center;gap:10px;transition:background-color .12s,border-color .12s}.cm-plugins .cmp-row:hover{background:var(--cm-soft)}.cm-plugins .cmp-row[aria-selected=true]{background:var(--cm-bg);border-color:var(--cm-line-strong);box-shadow:0 1px 3px rgba(0,0,0,.05)}
  .cm-plugins .cmp-row-copy{min-width:0;flex:1}.cm-plugins .cmp-row-top{display:flex;align-items:center;justify-content:space-between;gap:6px}.cm-plugins .cmp-row-name{font-size:12.5px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.cm-plugins .cmp-row-sub{font-size:11.5px;color:var(--cm-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:1px}
  .cm-plugins .cmp-dot{width:6px;height:6px;border-radius:999px;flex:none;background:var(--cm-ok)}.cm-plugins .cmp-dot.is-off{background:var(--cm-faint);opacity:.55}
  .cm-plugins .cmp-ico{--cmp-ink:var(--cmp-c,var(--cm-accent));width:28px;height:28px;border-radius:8px;flex:none;display:inline-flex;align-items:center;justify-content:center;color:var(--cmp-ink);background:color-mix(in srgb,var(--cmp-ink) 14%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--cmp-ink) 22%,transparent)}.cm-plugins .cmp-ico.is-lg{width:46px;height:46px;border-radius:13px}.cm-plugins .cmp-ico svg{width:15px;height:15px;display:block}.cm-plugins .cmp-ico.is-lg svg{width:23px;height:23px}
  .dark .cm-plugins .cmp-ico,[data-theme="dark"] .cm-plugins .cmp-ico{--cmp-ink:color-mix(in srgb,var(--cmp-c,var(--cm-accent)) 62%,#fff)}@media (prefers-color-scheme:dark){:root:not([data-theme="light"]):not(.light) .cm-plugins .cmp-ico{--cmp-ink:color-mix(in srgb,var(--cmp-c,var(--cm-accent)) 62%,#fff)}}
  .cm-plugins .cmp-main{flex:1;min-width:0;overflow-y:auto;padding:20px 24px}.cm-plugins .cmp-detail-wrap{max-width:680px;display:flex;flex-direction:column;gap:14px}.cm-plugins .cmp-mobile-back{display:none;align-self:flex-start;padding:5px 10px;border-radius:8px;font-size:12px;background:var(--cm-soft);border:0}
  .cm-plugins .cmp-card{background:var(--cm-bg);border:1px solid var(--cm-line);border-radius:14px;padding:16px 18px}.cm-plugins .cmp-hero{display:flex;align-items:flex-start;gap:14px}.cm-plugins .cmp-hero-copy{min-width:0;flex:1}.cm-plugins .cmp-hero-title{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.cm-plugins .cmp-hero-title h3{font-size:17px;font-weight:650;margin:0;line-height:1.3}
  .cm-plugins .cmp-tag{font-size:11.5px;padding:2px 8px;border-radius:999px;background:var(--cm-soft);color:var(--cm-muted);white-space:nowrap}.cm-plugins .cmp-tag.is-on{background:color-mix(in srgb,var(--cm-ok) 13%,transparent);color:var(--cm-ok)}.cm-plugins .cmp-hero-meta{font-size:12px;color:var(--cm-muted);margin-top:3px}.cm-plugins .cmp-hero-desc{font-size:13px;line-height:1.6;margin:10px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
  .cm-plugins .cmp-act-head{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;margin-bottom:12px}.cm-plugins .cmp-act-head strong{font-size:13px}.cm-plugins .cmp-target{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--cm-muted)}.cm-plugins .cmp-target select{padding:4px 8px;font-size:12px;border-radius:8px;max-width:210px}
  .cm-plugins .cmp-btn-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.cm-plugins .cmp-btn-primary{background:var(--color-accent,var(--cm-accent));color:var(--color-token-on-accent,#fff);border-color:transparent;font-weight:550;padding:6px 14px;border-radius:9px}.cm-plugins .cmp-btn-primary:hover{filter:brightness(1.07);background:var(--color-accent,var(--cm-accent))}.cm-plugins .cmp-btn-soft{background:var(--cm-soft);border-color:transparent;padding:6px 12px;border-radius:9px}.cm-plugins .cmp-btn-soft:hover{background:var(--cm-hover)}
  .cm-plugins .cmp-sec-title{font-size:12px;font-weight:600;color:var(--cm-muted);margin:2px 2px 8px}.cm-plugins .cmp-prompt-list{display:flex;flex-direction:column;gap:8px}.cm-plugins .cmp-prompt{width:100%;text-align:left;padding:11px 14px;border-radius:12px;background:var(--cm-bg);border:1px solid var(--cm-line);display:flex;align-items:center;justify-content:space-between;gap:12px}.cm-plugins .cmp-prompt:hover{border-color:var(--cm-line-strong);background:var(--cm-hover)}.cm-plugins .cmp-prompt-txt{font-size:12.5px;line-height:1.5;overflow-wrap:anywhere}.cm-plugins .cmp-prompt-act{flex:none;font-size:11.5px;padding:3px 9px;border-radius:7px;background:var(--cm-soft);color:var(--color-accent,var(--cm-accent));font-weight:550}
  .cm-plugins .cmp-skill-grid{display:flex;flex-direction:column;gap:8px}.cm-plugins .cmp-skill-card{padding:12px 14px;border-radius:12px;background:var(--cm-bg);border:1px solid var(--cm-line);display:flex;align-items:flex-start;justify-content:space-between;gap:12px}.cm-plugins .cmp-skill-copy{min-width:0;flex:1}.cm-plugins .cmp-skill-copy strong{display:block;font-size:12.5px}.cm-plugins .cmp-skill-copy p{margin:3px 0 0;font-size:12px;color:var(--cm-muted)}.cm-plugins .cmp-meta-pills{display:flex;flex-wrap:wrap;gap:6px}.cm-plugins .cmp-empty{padding:40px 16px;text-align:center;color:var(--cm-muted);font-size:12.5px}
  :root[data-codex-plus-theme="color-theme-wallpaper"] .cm-plugins .cmp-card,:root[data-codex-plus-theme="color-theme-wallpaper"] .cm-plugins .cmp-prompt,:root[data-codex-plus-theme="color-theme-wallpaper"] .cm-plugins .cmp-skill-card,:root[data-codex-plus-theme="color-theme-wallpaper"] .cm-plugins .cmp-row[aria-selected=true]{backdrop-filter:blur(12px)}
  @container(max-width:640px){.cm-plugins .cmp-head{padding:12px 14px}.cm-plugins .cmp-nav{width:100%;border-right:0;background:transparent}.cm-plugins .cmp-main{display:none;padding:14px}.cm-plugins.is-detail .cmp-nav{display:none}.cm-plugins.is-detail .cmp-main{display:block}.cm-plugins .cmp-mobile-back{display:inline-flex}}
`;

const codexMaxUi = {
  text(zh, en) {
    return /^zh/i.test(document.documentElement.lang || navigator.language || "") ? zh : en;
  },
  escape(value) {
    return String(value ?? "").replace(/[&<>"']/g, (character) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[character]);
  },
  button(label, action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", action);
    return button;
  },
  style() {
    let style = document.getElementById("codex-max-installed-plugins-style");
    if (style) {
      if (style.textContent !== codexMaxInstalledPluginsCss) style.textContent = codexMaxInstalledPluginsCss;
      return style;
    }
    style = document.createElement("style");
    style.id = "codex-max-installed-plugins-style";
    style.setAttribute("data-codex-plus-ext", "installed-plugins");
    style.textContent = codexMaxInstalledPluginsCss;
    (document.head || document.documentElement).appendChild(style);
    return style;
  },
  removeStyle() {
    document.getElementById("codex-max-installed-plugins-style")?.remove();
  },
};

function codexMaxVisibleElement(node) {
  if (!node || typeof node.getBoundingClientRect !== "function") return false;
  const rect = node.getBoundingClientRect();
  return !!rect && rect.width > 0 && rect.height > 0;
}

function codexMaxInsertPluginDraft({ ctx, editor, text, close, status, t }) {
  close?.();
  if (!editor?.isConnected || !codexMaxVisibleElement(editor)) {
    ctx.toast(t("目标聊天已变化，未填入草稿。", "The target chat changed; draft was not modified."), { type: "warn" });
    return false;
  }
  editor.focus?.();
  if (editor.tagName === "TEXTAREA") {
    editor.setSelectionRange?.(editor.value.length, editor.value.length);
  } else {
    const selection = window.getSelection?.();
    if (selection && typeof document.createRange === "function") {
      const range = document.createRange();
      range.selectNodeContents(editor);
      range.collapse(false);
      selection.removeAllRanges?.();
      selection.addRange?.(range);
    }
  }
  if (!ctx.composer.insertText(editor, ` ${text} `)) {
    if (status) {
      status.className = "cmp-status cm-note";
      status.textContent = t("无法填入输入框，请复制下面的提示词。", "Cannot insert text. Copy the prompt below.");
    }
    return false;
  }
  ctx.toast(t("已填入带插件链接的草稿，检查后发送。", "Added a draft with the plugin link. Review before sending."));
  return true;
}

function codexMaxCreatePluginTile(sample, label, onOpen) {
  const tile = sample && typeof sample.cloneNode === "function" ? sample.cloneNode(true) : document.createElement("button");
  tile.type = "button";
  tile.removeAttribute?.("id");
  tile.removeAttribute?.("data-state");
  tile.removeAttribute?.("aria-describedby");
  tile.setAttribute("data-codex-max-plugin-tile", "");
  tile.setAttribute("data-codex-plus-ext", "installed-plugins");
  const oldSvg = tile.querySelector?.("svg");
  if (oldSvg && oldSvg.parentElement) {
    const svgClass = oldSvg.getAttribute?.("class") || "";
    const holder = document.createElement("span");
    holder.innerHTML = codexMaxPluginTileSvg;
    const nextSvg = holder.firstElementChild;
    if (nextSvg && svgClass) nextSvg.setAttribute("class", svgClass);
    if (nextSvg) oldSvg.replaceWith(nextSvg);
  }
  const labelNode = tile.querySelector?.("[data-tooltip-enablement-target]")
    || [...(tile.querySelectorAll?.("span") || [])].reverse().find((node) => !node.querySelector?.("svg"));
  if (labelNode) labelNode.textContent = label;
  else tile.textContent = label;
  tile.addEventListener("click", onOpen);
  return tile;
}

function codexMaxPluginsExtension(ctx) {
  codexMaxUi.style();
  let closeNative = null;
  let lastEditor = null;
  ctx.listen(document, "focusin", (event) => {
    const editor = ctx.composer.editorFrom(event.target);
    if (editor) lastEditor = editor;
  });

  function open(host) {
    closeNative?.();
    if (!host?.isConnected) return;
    const panel = document.createElement("section");
    panel.className = "cm-plugin-native cm-insights";
    panel.setAttribute("data-codex-plus-ext", "installed-plugins");
    panel.setAttribute("data-codex-max-plugin-content", "");
    panel.setAttribute("aria-label", codexMaxUi.text("插件", "Plugins"));
    panel.setAttribute("role", "region");
    const editors = ctx.composer.hosts();
    const position = host.style.position;
    host.style.position = "relative";
    host.setAttribute("data-codex-max-plugin-host", "");
    host.appendChild(panel);
    const clean = codexMaxRenderPlugins(panel, ctx, () => lastEditor, () => closeNative?.(), editors, true);
    closeNative = () => {
      if (!closeNative) return;
      closeNative = null;
      clean();
      panel.remove();
      host.removeAttribute("data-codex-max-plugin-host");
      host.style.position = position;
    };
    panel.querySelector("input")?.focus();
  }

  const tilePattern = /^(文件|终端|变更|侧边聊天|Files?|Terminal|Changes?|Side chat)$/i;
  function sync() {
    document.querySelectorAll("[data-codex-max-plugin-launcher]").forEach((node) => node.remove());
    if (ctx.enhancementsEnabled === false) {
      closeNative?.();
      document.querySelectorAll("[data-codex-max-plugin-tile]").forEach((node) => node.remove());
      return;
    }
    const roots = new Set([...document.querySelectorAll("[data-new-tab-scroll-root]")]);
    if (!roots.size) {
      for (const input of document.querySelectorAll("input[placeholder]")) {
        if (!/搜索文件或输入|Search files or (?:enter|type)/i.test(input.getAttribute("placeholder"))
          || !codexMaxVisibleElement(input)) continue;
        for (let parent = input.parentElement, depth = 0; parent && depth < 5; parent = parent.parentElement, depth += 1) {
          const buttons = [...parent.querySelectorAll("button")]
            .filter((button) => codexMaxVisibleElement(button)
              && !button.closest("[data-codex-plus-ext]")
              && tilePattern.test(button.textContent.trim()));
          if (buttons.length >= 2) {
            roots.add(parent);
            break;
          }
        }
      }
    }
    const groups = new Map();
    for (const root of roots) {
      const isKnownRoot = root.hasAttribute?.("data-new-tab-scroll-root");
      for (const button of root.querySelectorAll("button")) {
        if ((!isKnownRoot && !codexMaxVisibleElement(button))
          || button.closest("[data-codex-plus-ext]")
          || !tilePattern.test(button.textContent.trim())) continue;
        const group = button.parentElement;
        if (!group) continue;
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(button);
      }
    }
    for (const [group, buttons] of groups) {
      if (buttons.length < 2 || group.querySelector("[data-codex-max-plugin-tile]")) continue;
      const sample = buttons[buttons.length - 1];
      const tile = codexMaxCreatePluginTile(sample, codexMaxUi.text("插件", "Plugins"), () => {
        const host = tile.closest('[data-app-shell-tab-panel-controller="right"]')
          || group.closest("[data-new-tab-scroll-root]")?.parentElement
          || group.parentElement;
        open(host);
      });
      group.appendChild(tile);
    }
  }

  ctx.onScan(sync, { phase: "deferred" });
  ctx.on("settings/loaded", sync);
  ctx.on("settings/changed", sync);
  ctx.listen(document, "click", (event) => {
    const tab = event.target.closest?.('[role="tab"]');
    if (closeNative && tab && !tab.closest?.("[data-codex-max-plugin-content]")) closeNative();
  }, true);
  ctx.listen(document, "keydown", (event) => {
    if (event.key === "Escape" && closeNative) closeNative();
  });
  ctx.effect(() => {
    sync();
    return () => {
      closeNative?.();
      document.querySelectorAll("[data-codex-max-plugin-launcher],[data-codex-max-plugin-tile]").forEach((node) => node.remove());
      codexMaxUi.removeStyle();
    };
  });
}

function codexMaxRenderPlugins(container, ctx, currentEditor, close = () => {}, initialEditors = null, showClose = false) {
  codexMaxUi.style();
  const { escape: e, text: t } = codexMaxUi;
  const root = document.createElement("div");
  root.className = "cm-insights cm-plugins";
  container.appendChild(root);
  let disposed = false;
  let seq = 0;
  let detailSeq = 0;
  let items = [];
  let query = "";
  let filter = "all";
  let selectedKey = "";
  let mobileDetail = false;
  let cleanupDetail = null;
  const detailCache = new Map();
  const filters = [
    ["all", t("全部", "All")],
    ["official", t("官方", "Official")],
    ["custom", t("自定义", "Custom")],
    ["extensions", t("随附拓展", "Extensions")],
  ];
  root.innerHTML = `
    <div class="cmp-head">
      <div class="cmp-head-row">
        <div class="cmp-title-wrap">
          ${showClose ? `<button type="button" class="cmp-icon-btn" data-close-plugins aria-label="${t("返回", "Back")}" title="${t("返回", "Back")}"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg></button>` : ""}
          <h2>${t("插件工作台", "Plugins")}</h2>
          <span class="cmp-count" data-count>—</span>
        </div>
        <button type="button" class="cmp-icon-btn" data-refresh aria-label="${t("刷新", "Refresh")}" title="${t("刷新", "Refresh")}"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg></button>
      </div>
      <div class="cmp-controls">
        <div class="cmp-search-wrap">
          <span class="cmp-search-ico" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></span>
          <input class="cmp-search" data-search placeholder="${t("搜索插件、功能或来源…", "Search installed plugins…")}" aria-label="${t("搜索已安装插件", "Search installed plugins")}">
        </div>
        <div class="cmp-pills" role="group" aria-label="${t("来源筛选", "Filter source")}">${filters.map(([id, label]) => `<button type="button" data-filter="${id}" aria-pressed="${id === filter}">${label}</button>`).join("")}</div>
      </div>
    </div>
    <div class="cmp-status" data-status role="status"></div>
    <div class="cmp-split">
      <nav class="cmp-nav" data-nav aria-label="${t("已安装插件列表", "Installed plugins")}"></nav>
      <div class="cmp-main" data-detail></div>
    </div>`;
  const countNode = root.querySelector("[data-count]");
  const status = root.querySelector("[data-status]");
  const nav = root.querySelector("[data-nav]");
  const detailHost = root.querySelector("[data-detail]");
  const searchInput = root.querySelector("[data-search]");
  root.querySelector("[data-close-plugins]")?.addEventListener("click", () => close());
  const identity = (editor) => editor.closest("[data-codex-composer-root]")
    ?.querySelector("[data-above-composer-conversation-id]")
    ?.getAttribute("data-above-composer-conversation-id")
    || editor.closest("[data-app-shell-tab-panel-controller]")?.getAttribute("data-tab-id")
    || ctx.currentSessionId?.()
    || "";
  const editorChoices = () => (initialEditors || ctx.composer.hosts())
    .filter(({ editor }) => editor.isConnected)
    .map((choice) => ({ ...choice, identity: identity(choice.editor) }));

  function use(text, select, editors) {
    const choice = editors[Number(select?.value ?? 0)];
    if (!choice
      || !choice.editor.isConnected
      || identity(choice.editor) !== choice.identity
      || !editorChoices().some((candidate) => candidate.editor === choice.editor)) {
      status.className = "cmp-status cm-note";
      status.textContent = t("目标聊天输入框已变化，请关闭插件面板后重新打开。", "The target composer changed. Close and reopen Plugins.");
      return;
    }
    const editor = choice.editor;
    codexMaxInsertPluginDraft({
      ctx,
      editor,
      text,
      close,
      status,
      t,
    });
  }

  const filteredRows = () => items.filter((plugin) => (filter === "all" || plugin.group === filter)
    && `${plugin.title} ${plugin.name} ${plugin.description} ${plugin.source} ${plugin.category || ""}`
      .toLocaleLowerCase()
      .includes(query.toLocaleLowerCase()));
  const groupLabel = (group) => group === "official"
    ? t("官方插件", "Official")
    : group === "custom"
      ? t("自定义插件", "Custom")
      : t("随附拓展", "Extensions");

  function drawNav() {
    const rows = filteredRows();
    countNode.textContent = String(rows.length);
    nav.textContent = "";
    if (!rows.length) {
      selectedKey = "";
      mobileDetail = false;
      root.classList.remove("is-detail");
      nav.innerHTML = `<div class="cmp-empty">${t("没有匹配的已安装插件", "No matching installed plugins")}</div>`;
      cleanupDetail?.();
      cleanupDetail = null;
      detailHost.innerHTML = `<div class="cmp-empty">${t("调整搜索词或筛选条件查看插件", "Adjust search or filter to view plugins")}</div>`;
      return;
    }
    const order = filter === "all" ? ["official", "custom", "extensions"] : [filter];
    const orderedRows = order.flatMap((group) => rows.filter((plugin) => plugin.group === group));
    const nextSelected = orderedRows.find((plugin) => plugin.key === selectedKey) || orderedRows[0];
    const changed = nextSelected.key !== selectedKey;
    selectedKey = nextSelected.key;
    for (const group of order) {
      const list = rows.filter((plugin) => plugin.group === group);
      if (!list.length) continue;
      if (filter === "all") {
        const head = document.createElement("div");
        head.className = "cmp-group-title";
        head.innerHTML = `<span>${e(groupLabel(group))}</span><span>${list.length}</span>`;
        nav.appendChild(head);
      }
      for (const plugin of list) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "cmp-row";
        button.setAttribute("aria-selected", String(plugin.key === selectedKey));
        const subtitle = plugin.group === "extensions"
          ? t("codex-max 随附拓展", "codex-max extension")
          : (plugin.category || plugin.source);
        button.innerHTML = `${codexMaxPluginIconHtml(plugin, false)}<span class="cmp-row-copy"><span class="cmp-row-top"><span class="cmp-row-name">${e(plugin.title)}</span><span class="cmp-dot${plugin.enabled ? "" : " is-off"}" title="${plugin.enabled ? t("已启用", "Enabled") : t("已停用", "Disabled")}"></span></span><span class="cmp-row-sub">${e(subtitle)}</span></span>`;
        button.addEventListener("click", () => {
          const switched = selectedKey !== plugin.key;
          selectedKey = plugin.key;
          mobileDetail = true;
          root.classList.add("is-detail");
          nav.querySelectorAll(".cmp-row").forEach((node) => node.setAttribute("aria-selected", String(node === button)));
          if (switched || !detailHost.firstElementChild) void showDetail(plugin);
        });
        nav.appendChild(button);
      }
    }
    if (changed || !detailHost.firstElementChild) void showDetail(nextSelected);
  }

  async function showDetail(item) {
    cleanupDetail?.();
    cleanupDetail = null;
    const id = ++detailSeq;
    detailHost.textContent = "";
    const wrap = document.createElement("div");
    wrap.className = "cmp-detail-wrap";
    detailHost.appendChild(wrap);
    const backButton = codexMaxUi.button(`← ${t("返回列表", "Back to list")}`, () => {
      mobileDetail = false;
      root.classList.remove("is-detail");
    });
    backButton.className = "cmp-mobile-back";
    wrap.appendChild(backButton);
    const hero = document.createElement("div");
    hero.className = "cmp-card cmp-hero";
    const metaParts = [item.source, item.category].filter(Boolean).join(" / ");
    hero.innerHTML = `${codexMaxPluginIconHtml(item, true)}<div class="cmp-hero-copy"><div class="cmp-hero-title"><h3>${e(item.title)}</h3>${item.version ? `<span class="cmp-tag">v${e(item.version)}</span>` : ""}<span class="cmp-tag${item.enabled ? " is-on" : ""}">${item.enabled ? t("已启用", "Enabled") : t("已停用", "Disabled")}</span></div>${metaParts ? `<div class="cmp-hero-meta">${e(metaParts)}</div>` : ""}<p class="cmp-hero-desc" data-desc>${e(item.description)}</p></div>`;
    wrap.appendChild(hero);
    const bodyArea = document.createElement("div");
    bodyArea.className = "cmp-detail-wrap";
    bodyArea.innerHTML = `<div class="cmp-card cm-muted">${t("读取详情…", "Loading details…")}</div>`;
    wrap.appendChild(bodyArea);
    try {
      let result = null;
      if (item.kind === "native") {
        if (detailCache.has(item.key)) result = detailCache.get(item.key);
        else {
          result = await ctx.call("/plugins/read", {
            pluginName: item.name,
            marketplacePath: item.marketplacePath,
          });
          detailCache.set(item.key, result);
        }
      }
      if (disposed || detailSeq !== id) return;
      const plugin = result?.plugin;
      bodyArea.textContent = "";
      const description = plugin?.summary?.interface?.longDescription || plugin?.description || item.description;
      const descNode = hero.querySelector("[data-desc]");
      if (descNode) descNode.textContent = description;
      if (item.kind === "extension") {
        const card = document.createElement("div");
        card.className = "cmp-card";
        const panels = ctx.panelsFor(item.id);
        const actions = document.createElement("div");
        actions.className = "cmp-btn-row";
        for (const panel of panels) {
          const button = codexMaxUi.button(`${t("打开", "Open")} ${panel.title || item.title}`, () => {
            cleanupDetail?.();
            cleanupDetail = null;
            bodyArea.textContent = "";
            try {
              const cleanup = panel.render({
                container: bodyArea,
                close: () => void showDetail(item),
              });
              if (typeof cleanup === "function") cleanupDetail = cleanup;
            } catch (error) {
              bodyArea.innerHTML = `<div class="cm-note">${e(String(error?.message || error))}</div>`;
            }
          });
          button.className = "cmp-btn-primary";
          actions.appendChild(button);
        }
        const note = document.createElement("p");
        note.className = "cm-muted";
        note.style.margin = actions.childElementCount ? "10px 0 0" : "0";
        note.textContent = panels.length
          ? t("此处使用拓展已注册的界面。", "Uses the extension’s registered interface.")
          : t("此拓展没有独立操作界面，启用后会在原有界面位置自动生效；如需启停或调整配置，请在 codex-max 管理器或设置页中操作。", "This extension runs automatically in its original UI slot. Manage or configure it in codex-max.");
        if (actions.childElementCount) card.appendChild(actions);
        card.appendChild(note);
        bodyArea.appendChild(card);
        return;
      }
      const choices = editorChoices();
      const mention = `[@${item.title.replace(/[\[\]()]/g, "")}](plugin://${encodeURIComponent(item.id).replace(/%40/g, "@")})`;
      const select = document.createElement("select");
      select.setAttribute("aria-label", t("使用插件的目标聊天", "Target chat"));
      choices.forEach(({ editor }, index) => {
        const option = document.createElement("option");
        option.value = String(index);
        option.textContent = editor.closest('[data-app-shell-tab-panel-controller="right"]')?.getAttribute("aria-label") || t("主聊天", "Main chat");
        select.appendChild(option);
        if (editor === currentEditor()) select.value = String(index);
      });
      const actionCard = document.createElement("div");
      actionCard.className = "cmp-card";
      const actionHead = document.createElement("div");
      actionHead.className = "cmp-act-head";
      const actionTitle = document.createElement("strong");
      actionTitle.textContent = t("在对话中调用", "Use in conversation");
      actionHead.appendChild(actionTitle);
      if (choices.length) {
        const targetWrap = document.createElement("label");
        targetWrap.className = "cmp-target";
        targetWrap.append(t("目标聊天", "Target"), select);
        actionHead.appendChild(targetWrap);
      }
      const buttonRow = document.createElement("div");
      buttonRow.className = "cmp-btn-row";
      const primaryButton = codexMaxUi.button(t("@ 在聊天中使用", "@ Use in chat"), () => use(mention, select, choices));
      primaryButton.className = "cmp-btn-primary";
      primaryButton.disabled = !item.enabled || !choices.length;
      const copyButton = codexMaxUi.button(t("复制提及链接", "Copy mention"), async () => {
        try {
          await navigator.clipboard?.writeText(mention);
          ctx.toast(t("已复制插件提及链接", "Copied plugin mention link"));
        } catch {
          ctx.toast(t("复制失败，请手动使用", "Copy failed"), { type: "warn" });
        }
      });
      copyButton.className = "cmp-btn-soft";
      buttonRow.append(primaryButton, copyButton);
      actionCard.append(actionHead, buttonRow);
      if (!choices.length || !item.enabled) {
        const note = document.createElement("p");
        note.className = "cm-muted";
        note.style.margin = "10px 0 0";
        note.textContent = t("需有可编辑的聊天输入框，且插件已启用。", "Requires an available composer and an enabled plugin.");
        actionCard.appendChild(note);
      }
      bodyArea.appendChild(actionCard);
      const rawPrompts = plugin?.summary?.interface?.defaultPrompt || [];
      const prompts = (Array.isArray(rawPrompts) ? rawPrompts : [rawPrompts])
        .filter((value) => typeof value === "string" && value.trim())
        .slice(0, 8);
      if (prompts.length) {
        const section = document.createElement("div");
        section.innerHTML = `<div class="cmp-sec-title">${t("示例提示词（点击填入草稿）", "Example prompts (click to insert draft)")}</div><div class="cmp-prompt-list"></div>`;
        const list = section.querySelector(".cmp-prompt-list");
        for (const prompt of prompts) {
          const button = document.createElement("button");
          button.type = "button";
          button.className = "cmp-prompt";
          button.disabled = !item.enabled || !choices.length;
          button.innerHTML = `<span class="cmp-prompt-txt">${e(prompt)}</span><span class="cmp-prompt-act">${t("填入", "Insert")}</span>`;
          button.addEventListener("click", () => use(`${mention} ${prompt}`, select, choices));
          list.appendChild(button);
        }
        bodyArea.appendChild(section);
      }
      const skills = plugin?.skills || [];
      if (skills.length) {
        const section = document.createElement("div");
        section.innerHTML = `<div class="cmp-sec-title">${t("内置技能", "Skills")} (${skills.length})</div><div class="cmp-skill-grid"></div>`;
        const grid = section.querySelector(".cmp-skill-grid");
        for (const skill of skills) {
          const card = document.createElement("div");
          card.className = "cmp-skill-card";
          const copy = document.createElement("div");
          copy.className = "cmp-skill-copy";
          copy.innerHTML = `<strong>${e(skill.interface?.displayName || skill.name)}</strong>${skill.description || skill.shortDescription ? `<p>${e(skill.description || skill.shortDescription)}</p>` : ""}`;
          const prompt = skill.interface?.defaultPrompt || `$${skill.name}`;
          const button = codexMaxUi.button(t("使用技能", "Use"), () => use(`${mention} ${prompt}`, select, choices));
          button.className = "cmp-btn-soft";
          button.disabled = !item.enabled || !choices.length;
          card.append(copy, button);
          grid.appendChild(card);
        }
        bodyArea.appendChild(section);
      }
      const capabilities = [];
      for (const [label, values] of [
        [t("MCP 服务", "MCP"), plugin?.mcpServers],
        [t("应用", "Apps"), plugin?.apps],
        [t("Hooks", "Hooks"), plugin?.hooks],
      ]) {
        if (!Array.isArray(values) || !values.length) continue;
        const named = [...new Set(values.map((value) => typeof value === "string" ? value : (value.name || value.id || value.event || "")).filter(Boolean))];
        capabilities.push(`${label}: ${named.length ? named.join(", ") : `${values.length} ${t("项已配置", "configured")}`}`);
      }
      if (capabilities.length) {
        const section = document.createElement("div");
        section.innerHTML = `<div class="cmp-sec-title">${t("声明能力", "Capabilities")}</div><div class="cmp-meta-pills">${capabilities.map((capability) => `<span class="cmp-tag">${e(capability)}</span>`).join("")}</div>`;
        bodyArea.appendChild(section);
      }
    } catch (error) {
      if (!disposed && detailSeq === id) {
        bodyArea.innerHTML = `<div class="cm-note">${e(String(error?.message || error))}</div>`;
      }
    }
  }

  searchInput.addEventListener("input", () => {
    query = searchInput.value;
    drawNav();
  });
  root.querySelectorAll("[data-filter]").forEach((button) => button.addEventListener("click", () => {
    filter = button.getAttribute("data-filter") || "all";
    root.querySelectorAll("[data-filter]").forEach((candidate) => candidate.setAttribute("aria-pressed", String(candidate === button)));
    drawNav();
  }));
  async function refresh() {
    const id = ++seq;
    detailCache.clear();
    root.querySelector("[data-refresh]").disabled = true;
    status.className = "cmp-status";
    status.textContent = "";
    if (!items.length) {
      nav.innerHTML = `<div class="cmp-empty">${t("读取已安装插件…", "Reading installed plugins…")}</div>`;
      detailHost.innerHTML = "";
    }
    try {
      const [native, custom] = await Promise.allSettled([
        ctx.call("/plugins/installed", {}),
        ctx.call("/user-scripts/list", {}),
      ]);
      if (disposed || id !== seq) return;
      items = codexMaxInstalledPlugins(
        native.status === "fulfilled" ? native.value : null,
        custom.status === "fulfilled" ? custom.value : null,
      );
      const failures = [native, custom]
        .filter((result) => result.status === "rejected")
        .map((result) => String(result.reason?.message || result.reason));
      const loads = native.status === "fulfilled" ? native.value.marketplaceLoadErrors || [] : [];
      if (failures.length || loads.length) {
        status.className = "cmp-status cm-note";
        status.textContent = `${t("部分列表读取失败，请重试", "Partial list; retry")}${failures.length ? `\n${failures.join("\n")}` : ""}`;
      }
      drawNav();
    } catch (error) {
      if (!disposed) {
        status.className = "cmp-status cm-note";
        status.textContent = String(error?.message || error);
      }
    } finally {
      if (!disposed) root.querySelector("[data-refresh]").disabled = false;
    }
  }
  root.querySelector("[data-refresh]").addEventListener("click", refresh);
  void refresh();
  return () => {
    disposed = true;
    seq += 1;
    detailSeq += 1;
    cleanupDetail?.();
    cleanupDetail = null;
    root.remove();
  };
}

codexPlus.extension(codexMaxPluginsExtension);
