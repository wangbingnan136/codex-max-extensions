// 配色主题的调色板与 Codex 变量映射。
//
// 颜色方向取自 agy-max 的 aurora / vesper / kanagawa / everforest 四套主题（MIT），
// 这里只借颜色，不借它的 Antigravity 选择器：只覆盖 Codex 自己的 CSS 颜色变量，
// 不写任何组件选择器，Codex 改组件结构时仍然生效。
//
// 每套主题分 light / dark 两版，由 Codex 写在 <html data-theme="…"> 上的外观设置驱动。
// 正文、次要文字、链接色都按 WCAG AA（正文 4.5:1）校准；codex-max 测试会逐套复算。

/** 主题 id → 调色板。light / dark 的键是 Codex 语义层里的角色名。 */
const codexPlusColorThemes = {
  aurora: {
    name: "极光琉璃",
    description: "青绿极光，冷色浅底",
    light: {
      bg: "#F2FAF8",
      sidebar: "#E6F3F0",
      card: "#FFFFFF",
      popover: "#FFFFFF",
      fg: "#0B2220",
      muted: "#4D6F6A",
      border: "#CBE0DC",
      accent: "#0D9488",
      accentText: "#0C7269",
      accentFg: "#041311",
    },
    dark: {
      bg: "#080D14",
      sidebar: "#05080D",
      card: "#0F1722",
      popover: "#121C2A",
      fg: "#E6F4F1",
      muted: "#7DA09B",
      border: "#1C2B3B",
      accent: "#2DD4BF",
      accentText: "#2DD4BF",
      accentFg: "#041311",
    },
  },
  vesper: {
    name: "黑金暮影",
    description: "暖金与墨黑",
    light: {
      bg: "#FAF8F5",
      sidebar: "#F2EFE9",
      card: "#FFFFFF",
      popover: "#FFFFFF",
      fg: "#181614",
      muted: "#6E665B",
      border: "#E5DEC9",
      accent: "#A16207",
      accentText: "#86530A",
      accentFg: "#FFFFFF",
    },
    dark: {
      bg: "#101010",
      sidebar: "#0A0A0A",
      card: "#171717",
      popover: "#1C1C1C",
      fg: "#F5F5F4",
      muted: "#8C877E",
      border: "#282624",
      accent: "#EEB678",
      accentText: "#EEB678",
      accentFg: "#120E0A",
    },
  },
  kanagawa: {
    name: "神奈川浪",
    description: "靛蓝浪色，米白和风",
    light: {
      bg: "#F4EFE1",
      sidebar: "#EAE3D2",
      card: "#FAF7EE",
      popover: "#FAF7EE",
      fg: "#22262D",
      muted: "#656155",
      border: "#D7CEB8",
      accent: "#2D4F67",
      accentText: "#2D4F67",
      accentFg: "#FAF7EE",
    },
    dark: {
      bg: "#1F1F28",
      sidebar: "#16161D",
      card: "#2A2A37",
      popover: "#2A2A37",
      fg: "#DCD7BA",
      muted: "#9A91B0",
      border: "#363646",
      accent: "#7E9CD8",
      accentText: "#7E9CD8",
      accentFg: "#16161D",
    },
  },
  everforest: {
    name: "苍松雾林",
    description: "松林绿意，低饱和",
    light: {
      bg: "#F5F1E6",
      sidebar: "#EAE4D3",
      card: "#FCF9F2",
      popover: "#FCF9F2",
      fg: "#434D52",
      muted: "#5A665F",
      border: "#D8D1C0",
      accent: "#52762D",
      accentText: "#52762D",
      accentFg: "#FFFFFF",
    },
    dark: {
      bg: "#272E33",
      sidebar: "#1E2326",
      card: "#2E383C",
      popover: "#374145",
      fg: "#D3C6AA",
      muted: "#99A69C",
      border: "#414B50",
      accent: "#A7C080",
      accentText: "#A7C080",
      accentFg: "#1E2326",
    },
  },
};

// 主题包只接收颜色和短文本。手动编辑的坏包不影响其他卡片。
function codexPlusReadCustomTheme(raw) {
  if (typeof raw !== "string" || raw.length > 8192) return null;
  let t;
  try { t = JSON.parse(raw); } catch { return null; }
  const label = (s, n) => typeof s === "string" && s.trim() && [...s].length <= n && !/[\x00-\x1f<>]/.test(s);
  if (t?.schema !== 1 || typeof t.id !== "string" || !/^[a-z][a-z0-9-]{0,23}$/.test(t.id) ||
      !label(t.name, 32) || !label(t.description, 80) || (!t.light && !t.dark)) return null;
  const roles = ["bg", "sidebar", "card", "popover", "fg", "muted", "border", "accent", "accentText", "accentFg",
    "buttonHover", "buttonActive", "code", "comment", "keyword", "string", "added", "removed", "skill"];
  for (const mode of ["light", "dark"]) {
    if (!(mode in t)) continue;
    const p = t[mode];
    if (!p || Object.keys(p).length !== roles.length ||
        !roles.every((k) => typeof p[k] === "string" && /^#[0-9a-f]{6}$/i.test(p[k]))) return null;
    const surfaces = [p.bg, p.sidebar, p.card, p.popover, p.code];
    const passes = (fg, bgs, minimum) => bgs.every((bg) => codexPlusContrast(fg, bg) >= minimum);
    if (![p.fg, p.muted, p.accentText, p.skill, p.added, p.removed].every((fg) => passes(fg, surfaces, 4.5)) ||
        !passes(p.accent, surfaces, 3) || !passes(p.accentFg, [p.accent, p.buttonHover, p.buttonActive], 4.5) ||
        !passes(p.comment, [p.code, p.bg], 3) || ![p.keyword, p.string].every((fg) => passes(fg, [p.code, p.bg], 4.5))) return null;
  }
  return t;
}

// 只扩展生成的主题，保留内置主题的外观。数据不包含 CSS 或选择器。
function codexPlusCustomVariables(p) {
  const vars = {};
  const set = (value, ...names) => { for (const name of names) vars["--" + name] = value; };
  for (const [suffix, value] of [["", p.accent], ["-hover", p.buttonHover], ["-active", p.buttonActive]]) {
    for (const token of ["app-color-background-button-primary", "color-background-primary-solid",
      "color-background-accent-solid", "color-background-accent-action", "color-button-accent"]) {
      vars["--" + token + suffix] = value;
    }
  }
  set(p.accentFg, "app-color-text-button-primary", "app-color-text-on-accent", "color-text-primary-solid",
    "color-text-accent-solid", "color-text-accent-action", "color-text-on-accent", "button-text-on-primary");
  set(p.accent, "button-primary-background");
  set(p.buttonHover, "button-primary-hover");
  set(p.accentText, "color-text-accent-hover", "color-text-accent-ghost", "color-text-accent-outline");
  set(p.card, "app-color-background-button-secondary", "color-background-primary-surface");
  set(p.fg, "app-color-text-button-secondary", "app-color-text-button-tertiary", "app-color-icon-primary",
    "color-text-primary", "color-codex-editor-inline-code-foreground", "color-codex-syntax-variable");
  set(p.bg, "color-background-surface", "color-background-primary", "color-codex-diff-surface");
  set(p.sidebar, "color-background-secondary", "color-background-tertiary");
  set(p.code, "color-token-text-code-block-background", "codeblock-background-color", "color-codex-editor-inline-code-background");
  set(p.comment, "color-codex-syntax-comment");
  set(p.keyword, "color-codex-syntax-keyword", "color-codex-syntax-attribute");
  set(p.string, "color-codex-syntax-string");
  set(p.accentText, "color-codex-syntax-name", "color-codex-syntax-literal");
  set(p.added, "color-codex-diff-added", "app-color-editor-added", "app-color-decoration-added", "color-codex-git-added");
  set(p.removed, "color-codex-diff-deleted", "app-color-editor-deleted", "app-color-decoration-deleted", "color-codex-syntax-error");
  set(p.skill, "app-color-accent-purple");
  return vars;
}

/** 代码块 / 用户气泡的底色：浅色主题用侧栏色，深色主题用卡片色，和主背景拉开一点。 */
function codexPlusColorThemeCodeBackground(palette, mode) {
  return mode === "dark" ? palette.card : palette.sidebar;
}

/**
 * 把一个主题的某个模式展开成 Codex 的变量表。
 * 只写颜色变量；布局、圆角、字体一概不碰。
 */
function codexPlusColorThemeVariables(theme, mode) {
  const p = theme[mode];
  const code = codexPlusColorThemeCodeBackground(p, mode);
  const mix = (color, percent) => `color-mix(in srgb, ${color} ${percent}%, transparent)`;
  const hover = mix(p.fg, 6);
  const selected = mix(p.fg, 10);
  const accentSubtle = mix(p.accent, 12);
  const accentHover = mix(p.accent, 20);
  const accentPressed = mix(p.accent, 28);
  return {
    // 主界面：聊天区、侧栏、下拉、代码块
    "--color-token-main-surface-primary": p.bg,
    "--color-token-side-bar-background": p.sidebar,
    "--color-token-bg-primary": p.sidebar,
    "--color-token-bg-secondary": p.sidebar,
    "--color-token-bg-tertiary": p.sidebar,
    "--color-token-diff-surface": p.bg,
    "--color-token-dropdown-background": p.popover,
    "--color-token-text-code-block-background": code,
    "--color-token-bg-fog": p.fg,
    "--color-surface": p.bg,
    "--color-surface-secondary": p.sidebar,
    "--color-surface-tertiary": p.sidebar,
    "--color-surface-elevated": p.card,
    "--color-surface-elevated-secondary": p.card,
    "--color-background-composer-surface": p.card,
    "--color-background-composer-action-bar": p.sidebar,
    "--color-background-user-message": code,
    "--color-text-user-message": p.fg,
    "--chat-background-color": p.bg,
    "--codeblock-background-color": code,
    "--app-shell-page-window-fill": p.sidebar,
    "--app-shell-sidebar-docked-background": p.sidebar,
    "--app-shell-panel-background": p.panelBg || p.bg,
    "--wallpaper-chrome-fill": p.chromeFill || p.sidebar,
    "--wallpaper-sidebar-text": p.fg,
    "--wallpaper-rail-icon-color": p.muted,
    "--app-color-background-surface": p.bg,
    "--app-color-background-surface-under": p.sidebar,
    "--app-color-background-elevated-primary-opaque": p.popover,
    "--app-color-background-elevated-secondary-opaque": p.popover,

    // 文字
    "--color-token-foreground": p.fg,
    "--color-token-text-primary": p.fg,
    "--color-token-text-secondary": p.muted,
    "--color-token-text-tertiary": p.muted,
    "--color-token-description-foreground": p.muted,
    "--color-token-dropdown-foreground": p.fg,
    "--color-token-text-link-foreground": p.accentText,
    "--color-token-on-accent": p.accentFg,
    "--color-text": p.fg,
    "--color-text-secondary": p.muted,
    "--color-text-tertiary": p.muted,
    "--color-text-accent": p.accentText,
    "--app-color-text-foreground": p.fg,
    "--app-color-text-foreground-secondary": p.muted,
    "--app-color-text-foreground-tertiary": p.muted,
    "--app-color-text-accent": p.accentText,

    // 边框与滚动条
    "--color-token-border": p.border,
    "--color-token-border-default": p.border,
    "--color-token-border-subtle": p.border,
    "--color-token-border-heavy": p.border,
    "--color-token-border-light": p.border,
    "--color-token-input-border": p.border,
    "--color-token-scrollbar-slider-background": p.border,
    "--color-token-scrollbar-slider-hover-background": p.border,
    "--color-token-scrollbar-slider-active-background": p.border,
    "--color-border": p.border,
    "--color-border-subtle": p.border,
    "--color-border-strong": p.border,

    // 强调色：焦点、链接、图标与选中态
    "--color-token-focus-border": p.accent,
    "--color-accent": p.accent,
    "--focus-outline-color": p.accent,
    "--codex-theme-accent-color": p.accent,
    "--codex-theme-accent-text": p.accentText,
    "--codex-theme-accent-icon": p.accent,
    "--codex-theme-accent-background-subtle": accentSubtle,
    "--codex-theme-accent-background-hover": accentHover,
    "--codex-theme-accent-background-pressed": accentPressed,
    "--app-color-icon-accent": p.accent,
    "--app-color-border-focus": p.accent,
    "--app-color-background-accent": accentSubtle,
    "--app-color-background-accent-hover": accentHover,

    // 悬停与选中：用前景色叠透明度，深浅两版都自然
    "--color-token-list-hover-background": hover,
    "--color-token-interactive-bg-secondary-hover": hover,
    "--color-token-interactive-bg-secondary-selected": selected,
    "--color-token-editor-find-match-background": accentSubtle,
    ...(p.buttonHover ? codexPlusCustomVariables(p) : {}),
  };
}

/** 一个主题的完整 CSS：浅色写在 data-theme="light"（以及还没标主题时），深色写在 data-theme="dark"。 */
function codexPlusColorThemeCss(theme) {
  const rule = (selector, mode) => {
    if (!theme[mode]) return "";
    const body = Object.entries(codexPlusColorThemeVariables(theme, mode))
      .map(([name, value]) => `${name}:${value};`)
      .join("");
    return `${selector}{${body}}`;
  };
  return [
    rule(':root[data-theme="light"],:root:not([data-theme="dark"])', "light"),
    rule(':root[data-theme="dark"]', "dark"),
    rule(':root [data-theme="light"]', "light"),
    rule(':root [data-theme="dark"]', "dark"),
  ].filter(Boolean).join("\n");
}

// 只在主题有图片时使用。黑白两端覆盖了任意 sRGB 像素与纯色遮罩混合后的亮度范围。
// 正文与主按钮保留设计色，较浅的辅助文字和链接仅在阅读区加强对比度。
function codexPlusPhotoSurface(p, mode) {
  const extreme = mode === "dark" ? "#FFFFFF" : "#000000";
  let percent = mode === "dark" ? 26 : 30;
  while (percent > 0) {
    const worst = codexPlusMixHex(p.bg, extreme, percent / 100);
    if (codexPlusContrast(p.fg, worst) >= 4.6 && codexPlusContrast(p.accent, worst) >= 3.1) break;
    percent--;
  }
  const surfaces = [p.bg, p.card, p.sidebar, p.popover, p.code,
    ...["#000000", "#FFFFFF"].map((c) => codexPlusMixHex(p.bg, c, percent / 100))];
  const adjust = (color) => codexPlusEnsureContrast(color, surfaces, 4.55, mode);
  return {
    percent,
    muted: adjust(p.muted),
    link: adjust(p.accentText),
    added: adjust(p.added),
    removed: adjust(p.removed),
    skill: adjust(p.skill),
  };
}

// 只在当前主题对应的工作区绘制一次静态背景。浮层、输入框、代码块和侧栏保留自己的实色。
function codexPlusPhotoCss(key, p, mode, url) {
  const colors = codexPlusPhotoSurface(p, mode);
  const root = ':root[data-codex-plus-theme="' + key + '"]';
  const surface = root + ' :is([data-app-shell-main-surface],main.main-surface:not([data-app-shell-main-surface] *))';
  const { r, g, b } = codexPlusHexToRgb(p.bg);
  const veil = "rgba(" + [r, g, b, 1 - colors.percent / 100].join(",") + ")";
  const vars = codexPlusColorThemeVariables({ [mode]: { ...p, muted: colors.muted, accentText: colors.link,
    added: colors.added, removed: colors.removed, skill: colors.skill } }, mode);
  const original = codexPlusColorThemeVariables({ [mode]: p }, mode);
  const text = Object.entries(vars).filter(([k, v]) => original[k] !== v)
    .map(([k, v]) => k + ":" + v + ";").join("");
  return surface + "{background:" + "linear-gradient(" + veil + "," + veil + "),url(" +
    JSON.stringify(url) + ") center 42% / cover no-repeat " + p.bg + " !important;" +
    "--chat-background-color:transparent;--color-token-main-surface-primary:transparent;" +
    "--app-shell-panel-background:transparent;--color-surface:transparent;" +
    "--color-background-surface:transparent;--app-color-background-surface:transparent;" + text + "}\n" +
    surface + " [data-new-tab-scroll-root]{background-color:transparent!important;}\n" +
    surface + " :is(.composer-surface-chrome,[role=dialog],[role=menu],[role=listbox]){--color-surface:" +
    p.card + ";--app-color-background-surface:" + p.card + ";--color-background-surface:" + p.card + ";}\n" +
    surface + " .composer-surface-chrome{background-color:" + p.card + "!important;}\n" +
    surface + " pre{background-color:" + p.code + ";}";
}

// 壁纸主题：表面色随显影度变化，真实值由 main.js 取色后写到 --ct-wp-<模式>-<角色> 上。
// 这里的兜底值只在图片还没读出来时顶一下，避免变量落空。
const codexPlusWallpaperFallback = {
  light: {
    bg: "#F5F5F4",
    sidebar: "#ECECEA",
    card: "#FFFFFF",
    popover: "#FFFFFF",
    fg: "#1A1A19",
    muted: "#5C5B58",
    border: "#D9D8D4",
    accent: "#0F766E",
    accentText: "#0F766E",
    accentFg: "#FFFFFF",
  },
  dark: {
    bg: "#121417",
    sidebar: "#0C0E11",
    card: "#1A1D21",
    popover: "#202429",
    fg: "#ECECEC",
    muted: "#A3A7AC",
    border: "#2E3238",
    accent: "#5EEAD4",
    accentText: "#5EEAD4",
    accentFg: "#041311",
  },
};

function codexPlusWallpaperPaletteRefs(mode) {
  const fallback = codexPlusWallpaperFallback[mode];
  const roles = ["bg", "sidebar", "card", "popover", "fg", "muted", "border", "accent", "accentText", "accentFg"];
  return {
    ...Object.fromEntries(roles.map((role) => [role, `var(--ct-wp-${mode}-${role}, ${fallback[role]})`])),
    chromeFill: "transparent",
    panelBg: "transparent",
  };
}

/** 壁纸主题的 CSS：复用同一套变量映射，只是所有颜色换成运行时的 var()。 */
function codexPlusWallpaperThemeCss() {
  const rule = (selector, mode) => {
    const body = Object.entries(codexPlusColorThemeVariables({ [mode]: codexPlusWallpaperPaletteRefs(mode) }, mode))
      .map(([name, value]) => `${name}:${value};`)
      .join("");
    return `${selector}{${body}}`;
  };
  return [
    rule(':root[data-theme="light"],:root:not([data-theme="dark"])', "light"),
    rule(':root[data-theme="dark"]', "dark"),
    rule(':root [data-theme="light"]', "light"),
    rule(':root [data-theme="dark"]', "dark"),
  ].join("\n");
}
