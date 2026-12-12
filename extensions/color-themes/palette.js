// 「我的壁纸」主题的取色、调色与对比度工具（纯函数，node 里可直接测试）。
//
// 输入是从图片采样出的像素，输出浅色 / 深色两套调色板。正文、次要文字、链接色
// 都在派生表面上按 WCAG AA（正文 4.5:1）校准；Codex 的浅深模式仍由它自己的
// 外观设置决定，这里只分别给出两套配色。

const codexPlusClamp = (value, min, max) => Math.min(max, Math.max(min, value));

function codexPlusHexToRgb(hex) {
  const match = String(hex || "").trim().replace(/^#/, "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!match) return { r: 0, g: 0, b: 0 };
  return { r: parseInt(match[1], 16), g: parseInt(match[2], 16), b: parseInt(match[3], 16) };
}

function codexPlusRgbToHex({ r, g, b }) {
  const channel = (value) => codexPlusClamp(Math.round(value), 0, 255).toString(16).padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`.toUpperCase();
}

function codexPlusMixRgb(a, b, t) {
  const k = codexPlusClamp(t, 0, 1);
  return { r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k };
}

function codexPlusMixHex(a, b, t) {
  return codexPlusRgbToHex(codexPlusMixRgb(codexPlusHexToRgb(a), codexPlusHexToRgb(b), t));
}

function codexPlusChannelLuminance(channel) {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function codexPlusLuminance(color) {
  const rgb = typeof color === "string" ? codexPlusHexToRgb(color) : color;
  return 0.2126 * codexPlusChannelLuminance(rgb.r) + 0.7152 * codexPlusChannelLuminance(rgb.g) + 0.0722 * codexPlusChannelLuminance(rgb.b);
}

function codexPlusContrast(a, b) {
  const la = codexPlusLuminance(a);
  const lb = codexPlusLuminance(b);
  const high = Math.max(la, lb);
  const low = Math.min(la, lb);
  return (high + 0.05) / (low + 0.05);
}

function codexPlusRgbToHsl({ r, g, b }) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return { h: h * 60, s, l };
}

function codexPlusHslToRgb({ h, s, l }) {
  const hue = ((h % 360) + 360) % 360;
  const hueToChannel = (p, q, t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  if (s === 0) {
    const value = Math.round(l * 255);
    return { r: value, g: value, b: value };
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return {
    r: Math.round(hueToChannel(p, q, hue / 360 + 1 / 3) * 255),
    g: Math.round(hueToChannel(p, q, hue / 360) * 255),
    b: Math.round(hueToChannel(p, q, hue / 360 - 1 / 3) * 255),
  };
}

/** 朝更亮（dark 模式）或更暗（light 模式）微调明度，直到对所有给定表面都达到 target。 */
function codexPlusEnsureContrast(color, backgrounds, target, mode) {
  const start = typeof color === "string" ? codexPlusHexToRgb(color) : color;
  const surfaces = backgrounds.map((item) => (typeof item === "string" ? codexPlusHexToRgb(item) : item));
  const hsl = codexPlusRgbToHsl(start);
  const direction = mode === "dark" ? 1 : -1;
  for (let step = 0; step <= 100; step += 1) {
    const candidate = codexPlusHslToRgb({ ...hsl, l: codexPlusClamp(hsl.l + direction * step * 0.01, 0, 1) });
    if (surfaces.every((surface) => codexPlusContrast(candidate, surface) >= target)) return codexPlusRgbToHex(candidate);
  }
  return codexPlusRgbToHex(codexPlusHslToRgb({ ...hsl, l: mode === "dark" ? 1 : 0 }));
}

/** 强调色上的文字：黑或白里取对比度更高的一个（任何颜色都至少有一边 ≥ 4.58:1）。 */
function codexPlusBestForeground(color) {
  const rgb = typeof color === "string" ? codexPlusHexToRgb(color) : color;
  return codexPlusContrast({ r: 255, g: 255, b: 255 }, rgb) >= codexPlusContrast({ r: 0, g: 0, b: 0 }, rgb) ? "#FFFFFF" : "#000000";
}

/**
 * 从像素里找一个平均底色和一个高饱和强调色。
 * pixels 是 [r,g,b] 或 {r,g,b} 的数组（canvas 采样后传进来）。
 */
function codexPlusSamplePixels(pixels) {
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let count = 0;
  const buckets = new Map();
  for (const pixel of pixels || []) {
    const r = Array.isArray(pixel) ? pixel[0] : pixel.r;
    const g = Array.isArray(pixel) ? pixel[1] : pixel.g;
    const b = Array.isArray(pixel) ? pixel[2] : pixel.b;
    if (![r, g, b].every((value) => Number.isFinite(value))) continue;
    sumR += r;
    sumG += g;
    sumB += b;
    count += 1;
    const key = `${r >> 5}|${g >> 5}|${b >> 5}`;
    let bucket = buckets.get(key);
    if (!bucket) buckets.set(key, (bucket = { r: 0, g: 0, b: 0, n: 0, saturation: 0 }));
    bucket.r += r;
    bucket.g += g;
    bucket.b += b;
    bucket.n += 1;
    bucket.saturation += Math.max(r, g, b) - Math.min(r, g, b);
  }
  if (!count) return { base: "#808080", accent: "#0F766E" };
  const base = codexPlusRgbToHex({ r: sumR / count, g: sumG / count, b: sumB / count });
  let best = null;
  let bestScore = -1;
  for (const bucket of buckets.values()) {
    if (bucket.n < 1) continue;
    const average = { r: bucket.r / bucket.n, g: bucket.g / bucket.n, b: bucket.b / bucket.n };
    const saturation = bucket.saturation / bucket.n;
    const luminance = codexPlusLuminance(average);
    if (saturation < 12 || luminance < 0.04 || luminance > 0.96) continue;
    // 平方权重让高饱和的强调色压过面积大但发灰的背景。
    const score = bucket.n * (saturation / 255) ** 2;
    if (score > bestScore) {
      bestScore = score;
      best = average;
    }
  }
  return { base, accent: codexPlusRgbToHex(best || { r: 13, g: 148, b: 136 }) };
}

/**
 * 由采样结果派生一套调色板。表面色向白（浅色）或近黑（深色）靠拢，
 * 文字与链接色再按对比度校准；accentOverride 来自智能吸色的预设。
 */
function codexPlusDerivePalette(sample, mode, accentOverride) {
  const base = codexPlusHexToRgb(sample && sample.base ? sample.base : "#808080");
  const rawAccent = codexPlusHexToRgb(accentOverride || (sample && sample.accent) || "#0F766E");
  const white = { r: 255, g: 255, b: 255 };
  const black = { r: 0, g: 0, b: 0 };
  const shadow = { r: 10, g: 15, b: 20 };
  const dark = mode === "dark";
  const bg = codexPlusRgbToHex(dark ? codexPlusMixRgb(base, shadow, 0.86) : codexPlusMixRgb(base, white, 0.88));
  const sidebar = codexPlusRgbToHex(dark ? codexPlusMixRgb(base, shadow, 0.9) : codexPlusMixRgb(base, white, 0.82));
  const card = codexPlusRgbToHex(dark ? codexPlusMixRgb(base, shadow, 0.8) : codexPlusMixRgb(base, white, 0.94));
  const popover = codexPlusRgbToHex(dark ? codexPlusMixRgb(base, shadow, 0.74) : codexPlusMixRgb(base, white, 0.97));
  const border = codexPlusRgbToHex(dark ? codexPlusMixRgb(codexPlusHexToRgb(bg), white, 0.16) : codexPlusMixRgb(codexPlusHexToRgb(bg), black, 0.12));
  const surfaces = [bg, sidebar, card];
  const fgSeed = dark ? codexPlusMixRgb(base, white, 0.88) : codexPlusMixRgb(base, black, 0.82);
  const mutedSeed = dark ? codexPlusMixRgb(base, white, 0.55) : codexPlusMixRgb(base, black, 0.5);
  const fg = codexPlusEnsureContrast(fgSeed, surfaces, 4.5, mode);
  const muted = codexPlusEnsureContrast(mutedSeed, surfaces, 4.5, mode);
  // 强调色先保证在背景上看得见（3:1），链接文字再抬到 4.5:1。
  const accent = codexPlusEnsureContrast(rawAccent, [bg], 3, mode);
  const accentText = codexPlusEnsureContrast(rawAccent, surfaces, 4.5, mode);
  return {
    bg,
    sidebar,
    card,
    popover,
    fg,
    muted,
    border,
    accent,
    accentText,
    accentFg: codexPlusBestForeground(accent),
  };
}

/**
 * 壁纸主题的表面变量：显影度越高，表面越透明，壁纸越明显。
 * 100% 时主区近乎全透明直出原图，侧栏保留极轻区分；其余角色保持不透明。
 */
function codexPlusSurfaceVariables(palette, reveal) {
  const t = codexPlusClamp(Number(reveal) || 0, 0, 100) / 100;
  const rgba = (hex, start, end) => {
    const { r, g, b } = codexPlusHexToRgb(hex);
    return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${(start + (end - start) * t).toFixed(3)})`;
  };
  return {
    bg: rgba(palette.bg, 0.85, 0.02),
    sidebar: rgba(palette.sidebar, 0.85, 0.08),
    card: rgba(palette.card, 0.95, 0.68),
    popover: rgba(palette.popover, 0.99, 0.94),
    fg: palette.fg,
    muted: palette.muted,
    border: palette.border,
    accent: palette.accent,
    accentText: palette.accentText,
    accentFg: palette.accentFg,
  };
}

/** 壁纸层上的柔和遮罩：高显影度时不额外盖白纱，低显影度时温和加深以保证可读。 */
function codexPlusWallpaperScrim(palette, reveal) {
  const t = codexPlusClamp(Number(reveal) || 0, 0, 100) / 100;
  const { r, g, b } = codexPlusHexToRgb(palette.bg);
  const alpha = (1 - t) ** 2 * 0.3;
  return `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha.toFixed(3)})`;
}

/** 智能吸色的预设；auto 用图片自己的强调色，其余只替换强调色。 */
const codexPlusWallpaperAccents = Object.freeze({
  auto: { name: "智能吸色", light: null, dark: null },
  moon: { name: "月光冰银", light: "#1D4ED8", dark: "#96BCD8" },
  sakura: { name: "暮色绯樱", light: "#9D2A57", dark: "#F0A6C0" },
  amber: { name: "琥珀暖金", light: "#9A5B12", dark: "#E8B77D" },
});
