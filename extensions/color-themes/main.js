// 配色主题（随附拓展）：在 codex-max 设置页画一个两列卡片画廊。
// 四套精选主题各带一个用色块画的 Codex 窗口预览；「我的壁纸」支持上传一张本地图片，
// 在 Codex 页面里取色生成浅深两套调色板，并把图片作为一层固定背景垫在 Codex 界面后面。
// 图片存在 IndexedDB（localStorage 装不下），设置存 ctx.storage，选中项走主题接口。
codexPlus.extension((ctx) => {
  const THEME_PREFIX = "color-theme-";
  const WALLPAPER_THEME = `${THEME_PREFIX}wallpaper`;
  const themeId = (key) => `${THEME_PREFIX}${key}`;
  const PRESETS = codexPlusWallpaperAccents;
  const STORAGE_KEY = "wallpaperSettings";
  const IDB_NAME = "codex-plus-color-themes";
  const IDB_STORE = "wallpaper";
  const IDB_KEY = "image";
  const DEFAULTS = { fit: "auto", reveal: 78, blur: 0, preset: "auto" };
  const FIT_OPTIONS = [["auto", "智能居中"], ["contain", "完整显示"], ["cover", "铺满屏幕"]];
  // 「原生跟随」卡片的示意配色；只在设置页里画预览用。
  const NATIVE_PREVIEW = {
    light: { bg: "#F7F7F8", sidebar: "#EFEFF1", card: "#FFFFFF", fg: "#202024", muted: "#6B6B73", border: "#DCDCE1", accent: "#3B82F6" },
    dark: { bg: "#131316", sidebar: "#0B0B0D", card: "#1B1B1F", fg: "#ECECEE", muted: "#9B9BA4", border: "#2C2C32", accent: "#60A5FA" },
  };

  const readSettings = () => {
    let saved = {};
    try {
      saved = (ctx.storage && ctx.storage.get(STORAGE_KEY, {})) || {};
    } catch {
      saved = {};
    }
    return {
      fit: ["auto", "contain", "cover"].includes(saved.fit) ? saved.fit : DEFAULTS.fit,
      reveal: codexPlusClamp(Number(saved.reveal ?? DEFAULTS.reveal), 0, 100),
      blur: codexPlusClamp(Number(saved.blur ?? DEFAULTS.blur), 0, 40),
      preset: Object.prototype.hasOwnProperty.call(PRESETS, saved.preset) ? saved.preset : DEFAULTS.preset,
    };
  };

  const state = {
    settings: readSettings(),
    record: null,
    loaded: false,
    current: ctx.themes ? ctx.themes.current : null,
    palettes: null,
    container: null,
    layer: null,
  };
  let visualFrame = 0;
  let saveTimer = 0;
  let loadPromise = null;
  let uploadSeq = 0;

  // ---------------------------------------------------------------- 主题注册
  for (const [key, theme] of Object.entries(codexPlusColorThemes)) {
    ctx.registerTheme({
      id: themeId(key),
      name: theme.name,
      css: codexPlusColorThemeCss(theme),
    });
  }
  ctx.registerTheme({
    id: WALLPAPER_THEME,
    name: "我的壁纸",
    css: codexPlusWallpaperThemeCss(),
  });

  // Skill 写入的是本扩展的配置。启动用现成快照，打开画廊时才向宿主读一次最新值。
  const custom = new Map();
  const photos = new Map();
  const saving = new Set();
  let photoStyle = null;
  let revision = 0;
  let previous = null;
  try { previous = ctx.storage?.get("previousTheme", null); } catch {}
  function canUndo() {
    const key = previous?.id;
    if (key === undefined || key === state.current) return false;
    if (key === null) return true;
    if (key === WALLPAPER_THEME) return !!state.record?.dataUrl;
    return custom.has(key) || Object.keys(codexPlusColorThemes).some((k) => themeId(k) === key) ||
      !!ctx.themes?.list?.().some((t) => t.id === key);
  }

  function syncCustomThemes(entries) {
    if (!Array.isArray(entries)) return;
    const keep = new Set();
    const skipped = [];
    let changed = false;
    for (const [index, raw] of entries.entries()) {
      const theme = codexPlusReadCustomTheme(raw);
      const key = theme && themeId("user-" + theme.id);
      if (!key || keep.has(key)) {
        skipped.push(index + 1);
        continue;
      }
      keep.add(key);
      const old = custom.get(key);
      if (old?.raw === raw) continue;
      old?.dispose?.();
      const dispose = ctx.registerTheme({ id: key, name: theme.name, css: codexPlusColorThemeCss(theme) });
      custom.set(key, { theme, raw, dispose });
      changed = true;
    }
    for (const [key, item] of custom) {
      if (keep.has(key)) continue;
      item.dispose?.();
      custom.delete(key);
      changed = true;
    }
    if (changed && typeof document !== "undefined") {
      releasePhotos();
      if (state.container) draw();
      if (state.current?.startsWith(themeId("user-"))) {
        loadPhoto(state.current);
        applyPhoto();
      }
    }
    return skipped;
  }

  async function refreshCustomThemes(manual = false) {
    if (!ctx.call) return;
    const request = ++revision;
    try {
      const inventory = await ctx.call("/user-scripts/list", {});
      if (ctx.disposed || request !== revision) return;
      const pkg = inventory?.scripts?.find((s) => s.key === (ctx.scriptKey || "installed:color-themes"))?.package;
      if (!Array.isArray(pkg?.config?.customThemes)) throw new Error("无法读取主题包");
      const skipped = syncCustomThemes(pkg.config.customThemes);
      if (manual) {
        const summary = "已刷新，现有 " + custom.size + " 套自定义主题";
        const positions = skipped.slice(0, 8).join("、") + (skipped.length > 8 ? "…" : "");
        if (skipped.length) ctx.toast(summary + "，已跳过无效或重复的第 " + positions + " 条", { type: "warn" });
        else ctx.toast(summary, { type: "success" });
      }
    } catch {
      if (manual && !ctx.disposed && request === revision) ctx.toast("刷新失败，已保留现有卡片", { type: "warn" });
    }
  }

  syncCustomThemes(ctx.config?.customThemes);
  ctx.onConfigUpdate?.((next) => {
    revision++;
    syncCustomThemes(next.customThemes);
    return true;
  });

  // ---------------------------------------------------------------- 设置页分区
  // 注册项 id 用 appearance：sectionKey 跟着变成 appearance，沿用 Codex 原生「外观」分区的图标。
  ctx.registerSettingsSection({
    title: "配色主题",
    render: ({ container }) => renderSection(container),
  }, { id: "appearance" });

  // 纯 node 测试只验证注册与纯函数，没有 document 时到此为止。
  if (typeof document === "undefined" || typeof window === "undefined") return;

  // ---------------------------------------------------------------- 运行时
  function currentMode() {
    return document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
  }

  function currentPalettes() {
    if (!state.record || !state.record.sample) return null;
    const preset = PRESETS[state.settings.preset];
    return {
      light: codexPlusDerivePalette(state.record.sample, "light", preset && preset.light),
      dark: codexPlusDerivePalette(state.record.sample, "dark", preset && preset.dark),
    };
  }

  function ensureStyle() {
    let style = document.getElementById("codex-plus-ext-color-themes-style");
    if (!style) {
      style = document.createElement("style");
      style.id = "codex-plus-ext-color-themes-style";
      style.setAttribute("data-codex-plus-ext", "color-themes");
      style.textContent = galleryCss();
      (document.head || document.documentElement).appendChild(style);
    }
    return style;
  }

  function varsStyle() {
    let style = document.getElementById("codex-plus-ext-color-themes-vars");
    if (!style) {
      style = document.createElement("style");
      style.id = "codex-plus-ext-color-themes-vars";
      style.setAttribute("data-codex-plus-ext", "color-themes");
      (document.head || document.documentElement).appendChild(style);
    }
    return style;
  }

  function clearVars() {
    const style = document.getElementById("codex-plus-ext-color-themes-vars");
    if (style) style.textContent = "";
  }

  function updateVars() {
    const palettes = currentPalettes();
    state.palettes = palettes;
    if (!palettes) {
      clearVars();
      return;
    }
    const lines = [];
    for (const mode of ["light", "dark"]) {
      const variables = codexPlusSurfaceVariables(palettes[mode], state.settings.reveal);
      const body = Object.entries(variables).map(([role, value]) => `--ct-wp-${mode}-${role}:${value};`).join("");
      lines.push(`:root{${body}}`);
    }
    lines.push(`:root{--ctg-settings-solid:${palettes[currentMode()].bg};}`);
    varsStyle().textContent = lines.join("\n");
  }

  function ensureLayer() {
    if (state.layer && state.layer.isConnected) return state.layer;
    let layer = document.querySelector("[data-ctg-wallpaper]");
    if (!layer || !layer.querySelector(".ctg-wallpaper-main")) {
      if (layer) layer.remove();
      layer = document.createElement("div");
      layer.setAttribute("data-codex-plus-ext", "color-themes");
      layer.setAttribute("data-ctg-wallpaper", "");
      layer.className = "ctg-wallpaper";
      layer.innerHTML = '<img class="ctg-wallpaper-ambient" alt="" draggable="false"><img class="ctg-wallpaper-main" alt="" draggable="false"><div class="ctg-wallpaper-scrim"></div>';
      document.body.appendChild(layer);
    }
    state.layer = layer;
    return layer;
  }

  function removeLayer() {
    if (state.layer) {
      state.layer.remove();
      state.layer = null;
    }
    document.querySelectorAll("[data-ctg-wallpaper]").forEach((node) => node.remove());
  }

  function resolveObjectFit() {
    if (state.settings.fit === "contain") return "contain";
    if (state.settings.fit === "cover") return "cover";
    // 智能居中：横图配横屏、竖图配竖屏时铺满，否则完整显示。
    const record = state.record;
    const portrait = !!record && record.height > record.width * 1.05;
    const viewportPortrait = window.innerHeight > window.innerWidth * 1.05;
    return portrait === viewportPortrait ? "cover" : "contain";
  }

  function updateLayer() {
    const palettes = state.palettes;
    if (!palettes || !state.record || !state.record.dataUrl) return;
    const layer = ensureLayer();
    const image = layer.querySelector(".ctg-wallpaper-main");
    const ambient = layer.querySelector(".ctg-wallpaper-ambient");
    if (image.__ctgSrc !== state.record.dataUrl) {
      image.__ctgSrc = state.record.dataUrl;
      image.src = state.record.dataUrl;
    }
    const fit = resolveObjectFit();
    image.style.objectFit = fit;
    image.style.objectPosition = "center 50%";
    const blur = state.settings.blur;
    const minEdge = Math.max(320, Math.min(window.innerWidth || 1280, window.innerHeight || 800));
    if (ambient) {
      if (fit === "contain") {
        if (ambient.__ctgSrc !== state.record.dataUrl) {
          ambient.__ctgSrc = state.record.dataUrl;
          ambient.src = state.record.dataUrl;
        }
        const ambientBlur = Math.max(38, blur + 28);
        const ambientScale = (1 + (ambientBlur * 3) / minEdge).toFixed(4);
        ambient.style.display = "block";
        ambient.style.filter = `saturate(1.08) blur(${ambientBlur}px)`;
        ambient.style.transform = `scale(${ambientScale})`;
      } else {
        ambient.style.display = "none";
      }
    }
    // 智能居中遇到竖图配宽屏（或横图配竖屏）时，用轻度边缘羽化把主图融进同图氛围底，避免在正文中间切出一条生硬竖线。
    let mask = "none";
    if (fit === "contain" && state.settings.fit === "auto") {
      const portrait = state.record.height > state.record.width * 1.05;
      if (portrait) {
        const imgW = (window.innerHeight || 800) * (state.record.width / Math.max(1, state.record.height));
        const pad = Math.max(0, ((window.innerWidth || 1280) - imgW) / 2);
        const feather = Math.round(Math.min(96, imgW * 0.14));
        const left0 = Math.round(pad);
        const right1 = Math.round((window.innerWidth || 1280) - pad);
        mask = `linear-gradient(90deg, transparent ${left0}px, #000 ${left0 + feather}px, #000 ${right1 - feather}px, transparent ${right1}px)`;
      } else {
        mask = "linear-gradient(180deg, transparent 4%, #000 14%, #000 86%, transparent 96%)";
      }
    }
    image.style.webkitMaskImage = mask;
    image.style.maskImage = mask;
    // 柔焦加在图片自身并按模糊半径外扩出血边，外层固定铺满底色，避免窗口边缘卷入透明空气发虚。
    const scale = blur > 0 && fit === "cover" ? (1 + (blur * 3) / minEdge).toFixed(4) : "1";
    image.style.filter = blur > 0 ? `saturate(1.03) blur(${blur}px)` : "saturate(1.03)";
    image.style.transform = scale === "1" ? "none" : `scale(${scale})`;
    layer.style.filter = "none";
    layer.style.transform = "none";
    const mode = currentMode();
    layer.style.background = palettes[mode].bg;
    const scrim = layer.querySelector(".ctg-wallpaper-scrim");
    if (scrim) scrim.style.background = codexPlusWallpaperScrim(palettes[mode], state.settings.reveal);
  }

  function refreshWallpaper() {
    releasePhotos();
    loadPhoto(state.current);
    applyPhoto();
    const active = state.current === WALLPAPER_THEME && state.record && state.record.dataUrl;
    if (!active) {
      removeLayer();
      clearVars();
      return;
    }
    updateVars();
    if (!state.palettes) return;
    updateLayer();
  }

  function scheduleVisual() {
    if (typeof requestAnimationFrame !== "function") {
      refreshWallpaper();
      return;
    }
    if (visualFrame) return;
    visualFrame = requestAnimationFrame(() => {
      visualFrame = 0;
      refreshWallpaper();
    });
  }

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = 0;
      try {
        if (ctx.storage) ctx.storage.set(STORAGE_KEY, state.settings);
      } catch {}
    }, 300);
  }

  // ---------------------------------------------------------------- 图片存储（IndexedDB）
  function openDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(IDB_STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function readImageRecord(key = IDB_KEY) {
    const db = await openDb();
    try {
      return await new Promise((resolve, reject) => {
        const request = db.transaction(IDB_STORE, "readonly").objectStore(IDB_STORE).get(key);
        request.onsuccess = () => resolve(request.result || null);
        request.onerror = () => reject(request.error);
      });
    } finally {
      db.close();
    }
  }

  async function writeImageRecord(record, key = IDB_KEY) {
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).put(record, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }

  async function deleteImageRecord(key = IDB_KEY) {
    const db = await openDb();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, "readwrite");
        tx.objectStore(IDB_STORE).delete(key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error || new Error("壁纸删除事务已中止"));
      });
    } finally {
      db.close();
    }
  }

  function ensureRecordLoaded() {
    if (state.loaded) return Promise.resolve(state.record);
    if (!loadPromise) {
      loadPromise = readImageRecord()
        .then((record) => {
          state.record = record;
          state.loaded = true;
          state.palettes = currentPalettes();
          return record;
        })
        .catch((error) => {
          state.loaded = true;
          ctx.fail(error);
          return null;
        });
    }
    return loadPromise;
  }

  // 每张自定义卡片单独存原始图片，和「我的壁纸」的 image 记录互不覆盖。
  // 只给当前主题及已打开的画廊保留本地对象 URL，不把大图塞进配置或发给后台。
  function clearPhoto(key) {
    const record = photos.get(key);
    if (record?.url) URL.revokeObjectURL(record.url);
    photos.delete(key);
  }

  function releasePhotos(all = false) {
    for (const key of photos.keys()) {
      if (all || !custom.has(key) || (!state.container && key !== state.current)) clearPhoto(key);
    }
  }

  function applyPhoto() {
    const entry = custom.get(state.current);
    const url = photos.get(state.current)?.url;
    const mode = currentMode();
    const p = entry?.theme[mode];
    if (!url || !p) {
      if (photoStyle) { photoStyle.remove(); photoStyle = null; }
      return;
    }
    if (!photoStyle) {
      photoStyle = document.createElement("style");
      photoStyle.setAttribute("data-codex-plus-ext", "color-themes");
      photoStyle.setAttribute("data-ctg-active-photo", "");
      (document.head || document.documentElement).appendChild(photoStyle);
    }
    const css = codexPlusPhotoCss(state.current, p, mode, url);
    if (photoStyle.textContent !== css) photoStyle.textContent = css;
  }

  function loadPhoto(key) {
    if (!custom.has(key) || photos.has(key)) return;
    const pending = {};
    photos.set(key, pending);
    readImageRecord("theme:" + key).then((blob) => {
      if (ctx.disposed || photos.get(key) !== pending || !(blob instanceof Blob)) return;
      pending.url = URL.createObjectURL(blob);
      if (state.current === key) applyPhoto();
      if (state.container) draw();
    }).catch(() => { if (photos.get(key) === pending) photos.delete(key); });
  }

  async function bindPhoto(key, file) {
    const entry = custom.get(key);
    if (!entry || saving.has(key)) return;
    saving.add(key);
    let url;
    try {
      if (file) {
        if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("请选择 PNG、JPG 或 WebP");
        // File 可能指向临时剪贴板路径。保存字节副本，确保清理临时文件后仍能显示。
        const blob = new Blob([await file.arrayBuffer()], { type: file.type });
        url = URL.createObjectURL(blob);
        await loadImageElement(url);
        await writeImageRecord(blob, "theme:" + key);
      } else {
        await deleteImageRecord("theme:" + key);
      }
      if (ctx.disposed || !custom.has(key)) return;
      clearPhoto(key);
      photos.set(key, { url });
      url = null;
      if (state.current === key) applyPhoto();
      releasePhotos();
      draw();
      ctx.toast(entry.theme.name + (file ? "已绑定背景图" : "已移除背景图"), { type: "success" });
    } catch (error) {
      ctx.toast("背景图保存失败，请重试", { type: "error" });
      ctx.fail(error);
    } finally {
      if (url) URL.revokeObjectURL(url);
      saving.delete(key);
    }
  }

  // ---------------------------------------------------------------- 图片处理
  function loadImageElement(url) {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("图片无法解码"));
      image.src = url;
    });
  }

  function scaleToCanvas(image, maxEdge, fillWhite = false) {
    const scale = Math.min(1, maxEdge / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.max(1, Math.round(image.naturalWidth * scale));
    const height = Math.max(1, Math.round(image.naturalHeight * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (fillWhite) {
      context.fillStyle = "#FFFFFF";
      context.fillRect(0, 0, width, height);
    }
    context.drawImage(image, 0, 0, width, height);
    return { canvas, width, height };
  }

  async function buildRecord(file) {
    const url = URL.createObjectURL(file);
    try {
      const image = await loadImageElement(url);
      const tiny = scaleToCanvas(image, 64, false);
      const data = tiny.canvas.getContext("2d").getImageData(0, 0, tiny.width, tiny.height).data;
      const pixels = [];
      let hasAlpha = false;
      for (let index = 0; index + 3 < data.length; index += 4) {
        const alpha = data[index + 3];
        if (alpha < 250) hasAlpha = true;
        if (alpha >= 32) pixels.push([data[index], data[index + 1], data[index + 2]]);
      }
      const mime = hasAlpha ? "image/webp" : "image/jpeg";
      const main = scaleToCanvas(image, 2560, !hasAlpha);
      const thumb = scaleToCanvas(image, 480, !hasAlpha);
      return {
        dataUrl: main.canvas.toDataURL(mime, 0.9),
        thumb: thumb.canvas.toDataURL(mime, 0.8),
        name: file.name || "wallpaper",
        width: image.naturalWidth,
        height: image.naturalHeight,
        sample: codexPlusSamplePixels(pixels),
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function processFile(file) {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
      ctx.toast("请选择 PNG / JPG / WebP 图片", { type: "warn" });
      return;
    }
    const seq = ++uploadSeq;
    try {
      const record = await buildRecord(file);
      if (seq !== uploadSeq) return;
      await writeImageRecord(record);
      if (seq !== uploadSeq) return;
      state.record = record;
      state.loaded = true;
      state.palettes = currentPalettes();
      selectTheme(WALLPAPER_THEME, true);
      ctx.toast("壁纸已应用", { type: "success" });
    } catch (error) {
      if (seq !== uploadSeq) return;
      ctx.toast(`图片处理失败：${error.message}`, { type: "error" });
      ctx.fail(error);
    }
  }

  async function clearWallpaper() {
    uploadSeq += 1;
    try {
      await deleteImageRecord();
    } catch (error) {
      ctx.fail(error);
      ctx.toast("壁纸清除失败，当前壁纸已保留，请重试", { type: "error" });
      return;
    }
    state.record = null;
    state.loaded = true;
    state.palettes = null;
    selectTheme(null, true);
    ctx.toast("已清除壁纸，恢复原生外观", { type: "success" });
  }

  // ---------------------------------------------------------------- 选择与设置
  /** redraw：壁纸图片换了（上传 / 清除）才整块重画；只换选中项时原地改标记，免得重建整个画廊。 */
  function selectTheme(key, redraw = false) {
    if (key === WALLPAPER_THEME && !(state.record && state.record.dataUrl)) {
      openPicker();
      return;
    }
    if ((key || null) !== state.current) {
      previous = { id: state.current };
      try { ctx.storage?.set("previousTheme", previous); } catch {}
    }
    state.current = key || null;
    refreshWallpaper();
    if (ctx.themes) ctx.themes.apply(key || null);
    if (redraw) draw();
    else markSelected();
  }

  function markSelected() {
    const container = state.container;
    if (!container || !container.isConnected) return;
    const selected = state.current || "";
    const undo = container.querySelector("[data-ctg-undo]");
    if (undo) undo.disabled = !canUndo();
    container.querySelectorAll("[data-ctg-key]").forEach((card) => {
      const active = (card.getAttribute("data-ctg-key") || "") === selected;
      card.classList.toggle("is-active", active);
      card.setAttribute("aria-pressed", String(active));
      const meta = card.querySelector(".ctg-meta");
      const check = meta && meta.querySelector(".ctg-check");
      if (active && meta && !check) {
        const mark = document.createElement("span");
        mark.className = "ctg-check";
        mark.setAttribute("aria-hidden", "true");
        mark.textContent = "✓";
        meta.appendChild(mark);
      } else if (!active && check) check.remove();
    });
  }

  function setSetting(key, value) {
    state.settings[key] = value;
    state.palettes = currentPalettes();
    scheduleSave();
    if (state.current === WALLPAPER_THEME) {
      refreshWallpaper();
      if (key === "preset" && ctx.themes) ctx.themes.apply(WALLPAPER_THEME);
    }
    draw();
  }

  function openPicker() {
    const input = state.container && state.container.querySelector("[data-ctg-file]");
    if (input) input.click();
  }

  // ---------------------------------------------------------------- 设置页渲染
  function dotsHtml(palette) {
    return ["bg", "sidebar", "accent", "fg"]
      .map((role) => `<i style="background:${palette[role]}"></i>`)
      .join("");
  }

  function previewHtml(palette, options = {}) {
    return `<span class="ctg-preview${options.wallpaper ? " is-wallpaper" : ""}" style="--pv-bg:${palette.bg};--pv-sidebar:${palette.sidebar};--pv-card:${palette.card};--pv-fg:${palette.fg};--pv-muted:${palette.muted};--pv-border:${palette.border};--pv-accent:${palette.accent}">
      ${options.scene ? '<img class="ctg-scene" loading="lazy" decoding="async" src="' + options.scene + '" alt="">' : ""}
      ${options.photo ? '<span class="ctg-preview-photo" data-ctg-photo></span>' : ""}
      ${options.hd ? '<span class="ctg-hd">HD</span>' : ""}
      <span class="ctg-window">
        <span class="ctg-winbar"><i></i><i></i><i></i></span>
        <span class="ctg-winbody">
          <span class="ctg-side"><i class="ctg-side-line"></i><i class="ctg-side-line"></i><i class="ctg-side-line is-short"></i></span>
          <span class="ctg-chat"><i class="ctg-msg is-user"></i><i class="ctg-msg"></i><i class="ctg-msg is-short"></i><span class="ctg-composer"><i></i></span></span>
        </span>
      </span>
    </span>`;
  }

  function cardHtml(card, selected) {
    const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const button = `<button type="button" class="ctg-card${selected ? " is-active" : ""}" data-ctg-key="${card.key}" aria-pressed="${selected}">
      ${previewHtml(card.palette, { wallpaper: card.wallpaper, photo: card.photo, hd: card.photo, scene: photos.get(card.key)?.url })}
      <span class="ctg-meta"><span class="ctg-name">${escape(card.name)}</span><span class="ctg-dots">${dotsHtml(card.palette)}</span>${selected ? '<span class="ctg-check" aria-hidden="true">✓</span>' : ""}</span>
      <span class="ctg-desc">${escape(card.description)}</span>
    </button>`;
    if (!custom.has(card.key)) return button;
    const bound = !!photos.get(card.key)?.url;
    return `<div class="ctg-personal">${button}
      <div class="ctg-scene-actions">
        <button type="button" class="ctg-btn" data-ctg-choose="${card.key}">${bound ? "更换背景图" : "添加背景图"}</button>
        ${bound ? '<button type="button" class="ctg-btn" data-ctg-unbind="' + card.key + '">移除背景图</button>' : ""}
        <input type="file" hidden accept="image/png,image/jpeg,image/webp" data-ctg-bind="${card.key}">
      </div>
    </div>`;
  }

  function draw() {
    const container = state.container;
    if (!container || !container.isConnected) return;
    const mode = currentMode();
    const selected = state.current || "";
    const hasPhoto = !!(state.record && state.record.dataUrl);
    const wallpaperPalette = (state.palettes && state.palettes[mode]) || NATIVE_PREVIEW[mode];

    const cards = [
      { key: "", name: "原生跟随", description: "恢复与 Codex 一致的默认外观", palette: NATIVE_PREVIEW[mode] },
      ...Array.from(custom, ([key, { theme }]) => ({
        key, name: theme.name, palette: theme[mode] || theme.light || theme.dark,
        description: (theme.light && theme.dark ? "" : theme.light ? "仅浅色 · " : "仅深色 · ") + theme.description,
      })).reverse(),
      ...Object.entries(codexPlusColorThemes).map(([key, theme]) => ({
        key: themeId(key),
        name: theme.name,
        description: theme.description,
        palette: theme[mode],
      })),
      {
        key: WALLPAPER_THEME,
        name: "我的壁纸",
        description: hasPhoto ? "已按图片自动配色" : "上传图片后可用",
        palette: wallpaperPalette,
        wallpaper: true,
        photo: hasPhoto,
      },
    ].map((card) => cardHtml(card, selected === card.key)).join("");

    const presetPills = Object.entries(PRESETS).map(([key, preset]) => {
      const active = state.settings.preset === key;
      const accent = mode === "light" ? preset.light : preset.dark;
      const dot = accent ? `<i style="background:${accent}"></i>` : "";
      return `<button type="button" class="ctg-pill${active ? " is-active" : ""}" data-ctg-preset="${key}" ${hasPhoto ? "" : "disabled"}>${dot}${preset.name}</button>`;
    }).join("");

    const fitPills = FIT_OPTIONS.map(([value, label]) =>
      `<button type="button" class="ctg-pill${state.settings.fit === value ? " is-active" : ""}" data-ctg-fit="${value}" ${hasPhoto ? "" : "disabled"}>${label}</button>`,
    ).join("");

    container.innerHTML = `<div class="ctg">
      <div class="ctg-toolbar">
        <p class="ctg-intro">${custom.size ? "自定义主题 " + custom.size + " 套 · " : ""}深浅模式跟随 Codex</p>
        <div class="ctg-actions">
          <button type="button" class="ctg-btn" data-ctg-refresh>刷新主题</button>
          <button type="button" class="ctg-btn" data-ctg-undo ${canUndo() ? "" : "disabled"}>恢复上次</button>
        </div>
      </div>
      <div class="ctg-grid" role="radiogroup" aria-label="配色主题">${cards}</div>
      <div class="ctg-custom">
        <div class="ctg-custom-head">
          <div>
            <div class="ctg-custom-title">自定义高清图片主题</div>
            <div class="ctg-custom-sub">支持 PNG / JPG / WebP，本地离线保存并自动吸取画面光影主色</div>
          </div>
          <div class="ctg-actions">
            <button type="button" class="ctg-btn is-primary" data-ctg-upload>上传新图</button>
            <button type="button" class="ctg-btn" data-ctg-clear ${hasPhoto ? "" : "disabled"}>清除</button>
          </div>
        </div>
        ${hasPhoto ? "" : '<div class="ctg-empty">还没有图片：上传一张后才会生成壁纸主题。</div>'}
        <input type="file" accept="image/png,image/jpeg,image/webp" data-ctg-file hidden>
        <div class="ctg-field">
          <span class="ctg-label">智能吸色</span>
          <span class="ctg-pills" data-ctg-presets>${presetPills}</span>
        </div>
        <div class="ctg-field">
          <span class="ctg-label">画幅铺放</span>
          <span class="ctg-pills" data-ctg-fit-group>${fitPills}</span>
        </div>
        <div class="ctg-field">
          <span class="ctg-label">壁纸显影度</span>
          <input type="range" min="0" max="100" step="1" value="${Math.round(state.settings.reveal)}" data-ctg-reveal aria-label="壁纸显影度" ${hasPhoto ? "" : "disabled"}>
          <span class="ctg-value" data-ctg-reveal-value>${Math.round(state.settings.reveal)}%</span>
        </div>
        <div class="ctg-field">
          <span class="ctg-label">背景柔焦度</span>
          <input type="range" min="0" max="40" step="1" value="${Math.round(state.settings.blur)}" data-ctg-blur aria-label="背景柔焦度" ${hasPhoto ? "" : "disabled"}>
          <span class="ctg-value" data-ctg-blur-value>${Math.round(state.settings.blur)}px</span>
        </div>
      </div>
    </div>`;

    syncPreviewCard();
    for (const input of container.querySelectorAll("[data-ctg-bind]")) loadPhoto(input.dataset.ctgBind);
  }

  /** 让设置页里的「我的壁纸」预览卡实时反映显影度、柔焦度与铺放方式，免得被设置页挡住主界面时只能盲调。 */
  function syncPreviewCard() {
    const container = state.container;
    if (!container || !container.isConnected) return;
    const thumb = state.record && (state.record.thumb || state.record.dataUrl);
    const fit = resolveObjectFit();
    const blur = state.settings.blur;
    const t = codexPlusClamp(Number(state.settings.reveal) || 0, 0, 100) / 100;
    const winMix = `${Math.round(85 - t * 81)}%`;
    const sideMix = `${Math.round(85 - t * 73)}%`;
    container.querySelectorAll(".ctg-preview.is-wallpaper").forEach((preview) => {
      preview.style.setProperty("--pv-win-mix", winMix);
      preview.style.setProperty("--pv-side-mix", sideMix);
    });
    if (!thumb) return;
    const previewBlur = blur > 0 ? (blur * 0.25).toFixed(2) : "0";
    const previewScale = blur > 0 && fit === "cover" ? (1 + (blur * 0.75) / 118).toFixed(3) : "1";
    container.querySelectorAll("[data-ctg-photo]").forEach((node) => {
      if (node.__ctgThumb !== thumb) {
        node.__ctgThumb = thumb;
        node.style.backgroundImage = `url(${JSON.stringify(thumb)})`;
      }
      node.style.backgroundSize = fit;
      node.style.backgroundRepeat = "no-repeat";
      node.style.filter = blur > 0 ? `saturate(1.05) blur(${previewBlur}px)` : "saturate(1.05)";
      node.style.transform = previewScale === "1" ? "none" : `scale(${previewScale})`;
    });
  }

  function renderSection(container) {
    ensureStyle();
    state.container = container;
    draw();
    void refreshCustomThemes();
    if (!container.__ctgBound) {
      container.__ctgBound = true;
      container.addEventListener("click", onClick);
      container.addEventListener("input", onInput);
      container.addEventListener("change", onChange);
    }
    if (!state.loaded) {
      ensureRecordLoaded().then(() => {
        if (state.container !== container) return;
        draw();
        refreshWallpaper();
      });
    }
    return () => {
      if (state.container === container) {
        state.container = null;
        releasePhotos();
      }
      container.removeEventListener("click", onClick);
      container.removeEventListener("input", onInput);
      container.removeEventListener("change", onChange);
      container.__ctgBound = false;
    };
  }

  function onClick(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const container = state.container;
    const choose = target.closest("[data-ctg-choose]")?.dataset.ctgChoose;
    if (choose && custom.has(choose)) return container.querySelector('[data-ctg-bind="' + choose + '"]')?.click();
    const remove = target.closest("[data-ctg-unbind]")?.dataset.ctgUnbind;
    if (remove && custom.has(remove)) return void bindPhoto(remove, null);
    if (target.closest("[data-ctg-refresh]")) return void refreshCustomThemes(true);
    if (target.closest("[data-ctg-undo]")) {
      if (canUndo()) selectTheme(previous.id);
      return;
    }
    const card = target.closest("[data-ctg-key]");
    if (card && container && container.contains(card)) {
      const key = card.getAttribute("data-ctg-key") || "";
      if (key === WALLPAPER_THEME && !(state.record && state.record.dataUrl)) {
        openPicker();
        return;
      }
      selectTheme(key);
      const entry = custom.get(key);
      if (entry && !entry.theme[currentMode()]) ctx.toast("该主题仅在另一种深浅模式下生效，当前沿用原生配色", { type: "info" });
      return;
    }
    if (target.closest("[data-ctg-upload]")) {
      openPicker();
      return;
    }
    if (target.closest("[data-ctg-clear]")) {
      clearWallpaper();
      return;
    }
    const preset = target.closest("[data-ctg-preset]");
    if (preset && !preset.disabled) {
      setSetting("preset", preset.getAttribute("data-ctg-preset"));
      return;
    }
    const fit = target.closest("[data-ctg-fit]");
    if (fit && !fit.disabled) setSetting("fit", fit.getAttribute("data-ctg-fit"));
  }

  function onInput(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const reveal = target.closest("[data-ctg-reveal]");
    if (reveal) {
      state.settings.reveal = codexPlusClamp(Number(reveal.value), 0, 100);
      const label = state.container && state.container.querySelector("[data-ctg-reveal-value]");
      if (label) label.textContent = `${Math.round(state.settings.reveal)}%`;
      syncPreviewCard();
      scheduleVisual();
      scheduleSave();
      return;
    }
    const blur = target.closest("[data-ctg-blur]");
    if (blur) {
      state.settings.blur = codexPlusClamp(Number(blur.value), 0, 40);
      const label = state.container && state.container.querySelector("[data-ctg-blur-value]");
      if (label) label.textContent = `${Math.round(state.settings.blur)}px`;
      syncPreviewCard();
      scheduleVisual();
      scheduleSave();
    }
  }

  function onChange(event) {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const binding = target.closest("[data-ctg-bind]");
    if (binding?.files?.[0]) {
      void bindPhoto(binding.dataset.ctgBind, binding.files[0]);
      binding.value = "";
      return;
    }
    const input = target.closest("[data-ctg-file]");
    if (input && input.files && input.files[0]) {
      processFile(input.files[0]);
      input.value = "";
    }
  }

  // ---------------------------------------------------------------- 生命周期
  ctx.effect(() => {
    const style = ensureStyle();
    varsStyle();
    return () => {
      releasePhotos(true);
      photoStyle?.remove();
      photoStyle = null;
      removeLayer();
      clearVars();
      style.remove();
      const vars = document.getElementById("codex-plus-ext-color-themes-vars");
      if (vars) vars.remove();
      if (saveTimer) clearTimeout(saveTimer);
    };
  });

  if (ctx.on) {
    ctx.on("theme/change", ({ id }) => {
      const next = id || null;
      if (next === state.current) return;
      state.current = next;
      refreshWallpaper();
      draw();
    });
  }

  ctx.effect(() => {
    const observer = new MutationObserver((mutations) => {
      if (!mutations.some((mutation) => mutation.attributeName === "data-theme")) return;
      refreshWallpaper();
      draw();
    });
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  });

  ctx.listen(window, "resize", () => {
    if (state.current === WALLPAPER_THEME) scheduleVisual();
  });

  if (ctx.onScan) {
    ctx.onScan(() => {
      if (state.current !== WALLPAPER_THEME) return;
      if (!state.layer || !state.layer.isConnected) {
        state.layer = null;
        refreshWallpaper();
      }
    }, { phase: "light" });
  }

  if (state.current === WALLPAPER_THEME) ensureRecordLoaded().then((record) => {
    // 选着壁纸主题但图片已经不在了（例如用户清了站点数据）：回到原生跟随。
    if (!record && state.current === WALLPAPER_THEME) {
      state.current = null;
      if (ctx.themes) ctx.themes.apply(null);
    }
    if (state.container) draw();
    refreshWallpaper();
  });

  function galleryCss() {
    return `
.ctg{display:flex;flex-direction:column;gap:16px;color:var(--codex-plus-text);}
.ctg-toolbar{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;}
.ctg-intro{margin:0 2px;font-size:13px;line-height:18px;color:var(--codex-plus-text-secondary);}
.ctg-personal{display:flex;flex-direction:column;gap:8px;min-width:0;}
.ctg-personal .ctg-card{flex:1;}
.ctg-scene-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;}
.ctg-scene-actions .ctg-btn{padding:3px 10px;}
.ctg-scene{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;object-position:center 42%;}
.ctg-scene+.ctg-window{background:color-mix(in srgb,var(--pv-bg) 36%,transparent);}
.ctg-scene+.ctg-window :is(.ctg-side,.ctg-winbar){background:color-mix(in srgb,var(--pv-sidebar) 70%,transparent);}
.ctg-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;}
.ctg-card{display:flex;flex-direction:column;gap:8px;padding:0;border:1px solid var(--codex-plus-settings-card-border);border-radius:var(--codex-plus-card-radius);background:var(--codex-plus-settings-card-bg);color:inherit;font:inherit;text-align:left;cursor:pointer;overflow:hidden;transition:border-color .15s,box-shadow .15s;}
.ctg-card:hover{border-color:var(--codex-plus-focus);}
.ctg-grid button.ctg-card.is-active{background:var(--codex-plus-settings-card-bg);color:var(--codex-plus-text);border-color:var(--codex-plus-focus);box-shadow:0 0 0 1px var(--codex-plus-focus);}
.ctg-preview{align-self:stretch;position:relative;display:block;height:118px;padding:12px;box-sizing:border-box;background:var(--pv-bg);overflow:hidden;}
.ctg-preview-photo{position:absolute;inset:0;background-size:cover;background-position:center;background-repeat:no-repeat;filter:saturate(1.05);}
.ctg-preview.is-wallpaper .ctg-window{background:color-mix(in srgb,var(--pv-bg) var(--pv-win-mix,52%),transparent);}
.ctg-window{position:relative;display:flex;flex-direction:column;height:100%;border-radius:8px;overflow:hidden;background:color-mix(in srgb,var(--pv-bg) 82%,transparent);box-shadow:0 1px 0 rgba(0,0,0,.12);}
.ctg-winbar{display:flex;gap:4px;padding:6px 8px;background:var(--pv-sidebar);}
.ctg-preview.is-wallpaper .ctg-winbar{background:color-mix(in srgb,var(--pv-sidebar) var(--pv-side-mix,60%),transparent);}
.ctg-winbar i{width:5px;height:5px;border-radius:50%;background:var(--pv-muted);opacity:.7;}
.ctg-winbar i:first-child{background:var(--pv-accent);}
.ctg-winbody{display:flex;flex:1;min-height:0;}
.ctg-side{display:flex;flex-direction:column;gap:5px;width:34%;padding:7px 6px;background:var(--pv-sidebar);}
.ctg-preview.is-wallpaper .ctg-side{background:color-mix(in srgb,var(--pv-sidebar) var(--pv-side-mix,52%),transparent);}
.ctg-side-line{display:block;height:4px;border-radius:2px;background:var(--pv-muted);opacity:.5;}
.ctg-side-line.is-short{width:60%;}
.ctg-chat{display:flex;flex-direction:column;gap:5px;flex:1;padding:8px;}
.ctg-msg{display:block;height:5px;border-radius:3px;background:var(--pv-muted);opacity:.45;}
.ctg-msg.is-user{width:52%;align-self:flex-end;background:var(--pv-accent);opacity:.75;}
.ctg-msg.is-short{width:64%;}
.ctg-composer{display:flex;align-items:center;margin-top:auto;height:16px;padding:0 6px;border:1px solid var(--pv-border);border-radius:6px;background:var(--pv-card);}
.ctg-composer i{width:40%;height:3px;border-radius:2px;background:var(--pv-muted);opacity:.45;}
.ctg-hd{position:absolute;top:8px;right:8px;z-index:1;padding:1px 6px;border-radius:6px;background:rgba(0,0,0,.5);color:#fff;font-size:10px;line-height:16px;letter-spacing:.04em;}
.ctg-meta{align-self:stretch;display:flex;align-items:center;gap:8px;padding:0 12px;}
.ctg-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:600;}
.ctg-dots{display:inline-flex;gap:3px;flex:none;}
.ctg-dots i{width:8px;height:8px;border-radius:50%;box-shadow:inset 0 0 0 1px rgba(127,127,127,.35);}
.ctg-check{display:inline-flex;align-items:center;justify-content:center;flex:none;width:16px;height:16px;border-radius:50%;background:var(--codex-plus-focus);color:#fff;font-size:11px;line-height:1;}
.ctg-desc{overflow-wrap:anywhere;display:block;padding:0 12px 12px;font-size:12px;line-height:16px;color:var(--codex-plus-text-secondary);}
.ctg-custom{display:flex;flex-direction:column;gap:14px;padding:16px;border:1px solid var(--codex-plus-settings-card-border);border-radius:var(--codex-plus-card-radius);background:var(--codex-plus-settings-card-bg);}
.ctg-custom-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;}
.ctg-custom-title{font-size:13px;font-weight:600;}
.ctg-custom-sub{margin-top:3px;font-size:12px;line-height:17px;color:var(--codex-plus-text-secondary);}
.ctg-actions{display:flex;gap:8px;flex:none;}
.ctg-btn{box-sizing:border-box;padding:5px 12px;border:1px solid var(--codex-plus-settings-card-border);border-radius:999px;background:transparent;color:inherit;font:inherit;font-size:12px;line-height:18px;cursor:pointer;}
.ctg-btn:hover{border-color:var(--codex-plus-focus);}
.ctg-btn.is-primary{border-color:transparent;background:var(--codex-plus-focus);color:#fff;}
.ctg-btn[disabled]{opacity:.5;cursor:not-allowed;}
.ctg-empty{padding:8px 10px;border-radius:8px;background:var(--codex-plus-bg-secondary);color:var(--codex-plus-text-secondary);font-size:12px;line-height:17px;}
.ctg-field{display:flex;flex-wrap:wrap;align-items:center;gap:12px;}
.ctg-label{flex:none;width:84px;font-size:12px;color:var(--codex-plus-text-secondary);}
.ctg-pills{display:flex;flex-wrap:wrap;gap:8px;}
.ctg-pill{display:inline-flex;align-items:center;gap:6px;padding:4px 10px;border:1px solid var(--codex-plus-settings-card-border);border-radius:999px;background:transparent;color:inherit;font:inherit;font-size:12px;line-height:16px;cursor:pointer;}
.ctg-pill i{width:8px;height:8px;border-radius:50%;flex:none;}
.ctg-pill:hover{border-color:var(--codex-plus-focus);}
.ctg-pill.is-active{border-color:var(--codex-plus-focus);box-shadow:inset 0 0 0 1px var(--codex-plus-focus);}
.ctg-pill[disabled]{opacity:.5;cursor:not-allowed;}
.ctg-field input[type=range]{flex:1;min-width:120px;accent-color:var(--codex-plus-focus);}
.ctg-field input[type=range][disabled]{opacity:.5;cursor:not-allowed;}
.ctg-value{width:44px;flex:none;text-align:right;font-size:12px;color:var(--codex-plus-text-secondary);font-variant-numeric:tabular-nums;}
/* 旧版宿主会把壁纸的半透明表面直接传给设置页，确保不会透出底层对话。 */
:root[data-codex-plus-theme="color-theme-wallpaper"] .codex-plus-page-layout{background-color:var(--ctg-settings-solid,Canvas)!important;}
.ctg-wallpaper{position:fixed;inset:0;z-index:-1;pointer-events:none;overflow:hidden;}
.ctg-wallpaper>img{position:absolute;inset:0;width:100%;height:100%;display:block;object-fit:cover;object-position:center 50%;}
.ctg-wallpaper>.ctg-wallpaper-ambient{display:none;opacity:.88;}
.ctg-wallpaper-scrim{position:absolute;inset:0;pointer-events:none;}
:root[data-codex-plus-theme="color-theme-wallpaper"] [data-app-shell-frame]:has([data-app-shell-surface-backing]) :is([data-app-shell-main-surface],[data-new-tab-scroll-root]){background-color:transparent;}
html:root[data-codex-plus-theme="color-theme-wallpaper"] [data-app-shell-frame][data-app-shell-page-surface="true"]{background-image:none;}
html:root[data-codex-plus-theme="color-theme-wallpaper"] [data-app-shell-frame][data-app-shell-page-surface="true"][data-app-shell-sidebar-open="true"] aside.app-shell-left-panel{background-color:var(--app-shell-sidebar-docked-background);}
@media (max-width:520px){.ctg-grid{grid-template-columns:1fr;}}
`;
  }
});
