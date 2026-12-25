// 配色主题拓展（extensions/color-themes）：
// - 四套精选主题都要有深浅两版，正文、次要文字、链接色按 WCAG AA（4.5:1）复算；
// - 「我的壁纸」的取色、调色、显影度也走纯函数，同样复算对比度；
// - CSS 只写 Codex 颜色变量，不写组件选择器。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (file: string) => readFileSync(new URL(`../extensions/color-themes/${file}`, import.meta.url), "utf8");
const tools = read("palette.js");
const palettes = read("themes.js");
const main = read("main.js");

type Palette = Record<"bg" | "sidebar" | "card" | "popover" | "fg" | "muted" | "border" | "accent" | "accentText" | "accentFg", string>;
type Theme = { name: string; description: string; light: Palette; dark: Palette };
type AccentPreset = { name: string; light: string | null; dark: string | null };
type Api = {
  codexPlusColorThemes: Record<string, Theme>;
  codexPlusColorThemeVariables: (theme: Theme, mode: "light" | "dark") => Record<string, string>;
  codexPlusColorThemeCss: (theme: Theme) => string;
  codexPlusWallpaperThemeCss: () => string;
  codexPlusWallpaperAccents: Record<string, AccentPreset>;
  codexPlusSamplePixels: (pixels: Array<[number, number, number]>) => { base: string; accent: string };
  codexPlusDerivePalette: (sample: { base: string; accent: string }, mode: "light" | "dark", accentOverride?: string | null) => Palette;
  codexPlusSurfaceVariables: (palette: Palette, reveal: number) => Record<string, string>;
  codexPlusWallpaperScrim: (palette: Palette, reveal: number) => string;
};

const scope = new Function(`${tools}\n${palettes}\nreturn {
  codexPlusColorThemes, codexPlusColorThemeVariables, codexPlusColorThemeCss,
  codexPlusWallpaperThemeCss, codexPlusWallpaperAccents,
  codexPlusSamplePixels, codexPlusDerivePalette, codexPlusSurfaceVariables, codexPlusWallpaperScrim,
};`)() as Api;

/** WCAG 相对亮度与对比度；主题颜色都是 #rrggbb。 */
function luminance(hex: string): number {
  const [r, g, b] = hex.replace("#", "").match(/../g)!.map((part) => parseInt(part, 16) / 255)
    .map((channel) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}
function alphaOf(rgba: string): number {
  return Number(rgba.match(/,\s*([0-9.]+)\)$/)?.[1]);
}
function rgb(hex: string): [number, number, number] {
  return hex.replace("#", "").match(/../g)!.map((part) => parseInt(part, 16)) as [number, number, number];
}

test("四套主题各有深浅两版，正文与次要文字达到 WCAG AA", () => {
  const ids = Object.keys(scope.codexPlusColorThemes);
  assert.deepEqual(ids, ["aurora", "vesper", "kanagawa", "everforest"]);

  for (const id of ids) {
    const theme = scope.codexPlusColorThemes[id];
    assert.ok(theme.name && theme.description, `${id} 需要名称与说明`);
    for (const mode of ["light", "dark"] as const) {
      const palette = theme[mode];
      const code = mode === "dark" ? palette.card : palette.sidebar;
      const label = `${theme.name}/${mode}`;
      assert.ok(contrast(palette.fg, palette.bg) >= 4.5, `${label} 正文对比度不足`);
      assert.ok(contrast(palette.muted, palette.bg) >= 4.5, `${label} 次要文字对比度不足`);
      assert.ok(contrast(palette.muted, code) >= 4.5, `${label} 代码块上的次要文字对比度不足`);
      assert.ok(contrast(palette.accentText, palette.bg) >= 4.5, `${label} 链接色对比度不足`);
      assert.ok(contrast(palette.accentFg, palette.accent) >= 4.5, `${label} 强调色上的文字对比度不足`);
    }

    const css = scope.codexPlusColorThemeCss(theme);
    // 每条规则都从 :root 起头，只有变量，没有组件选择器。
    assert.ok(css.split("\n").every((line) => line.startsWith(":root")), `${theme.name} 写了组件选择器`);
    assert.match(css, /^:root\[data-theme="light"\],:root:not\(\[data-theme="dark"\]\)\{/m);
    assert.match(css, /^:root\[data-theme="dark"\]\{/m);
  }
});

test("主题映射覆盖 Codex 的主表面、文字、边框与强调色变量", () => {
  for (const theme of Object.values(scope.codexPlusColorThemes)) {
    for (const mode of ["light", "dark"] as const) {
      const palette = theme[mode];
      const variables = scope.codexPlusColorThemeVariables(theme, mode);
      assert.equal(variables["--color-surface"], palette.bg, "聊天主表面");
      assert.equal(variables["--color-token-main-surface-primary"], palette.bg);
      assert.equal(variables["--color-token-side-bar-background"], palette.sidebar, "侧栏");
      assert.equal(variables["--color-surface-tertiary"], palette.sidebar, "页面外框");
      assert.equal(variables["--color-surface-elevated-secondary"], palette.card, "输入框");
      assert.equal(variables["--color-token-text-primary"], palette.fg, "正文");
      assert.equal(variables["--color-token-text-secondary"], palette.muted, "次要文字");
      assert.equal(variables["--color-token-border"], palette.border, "边框");
      assert.equal(variables["--color-accent"], palette.accent, "强调色");
      assert.equal(variables["--color-token-focus-border"], palette.accent);
    }
  }
});

test("拓展注册四套主题与壁纸主题，并在设置页加「配色主题」分区", () => {
  const registered: Array<{ id: string; name: string; css: string }> = [];
  const section: { value: { title?: string; render?: unknown; options?: { id?: string } } | null } = { value: null };
  const ctx = {
    registerTheme: (definition: { id: string; name: string; css: string }) => registered.push(definition),
    registerSettingsSection: (definition: { title?: string; render?: unknown }, options?: { id?: string }) => {
      section.value = { ...definition, options };
    },
    themes: { current: null },
  };
  new Function("codexPlus", `${tools}\n${palettes}\n${main}`)({ extension: (apply: (value: typeof ctx) => void) => apply(ctx) });

  assert.deepEqual(registered.map((theme) => theme.id), [
    "color-theme-aurora", "color-theme-vesper", "color-theme-kanagawa", "color-theme-everforest",
    "color-theme-wallpaper",
  ]);
  assert.deepEqual(registered.map((theme) => theme.name), ["极光琉璃", "黑金暮影", "神奈川浪", "苍松雾林", "我的壁纸"]);
  assert.ok(registered.every((theme) => theme.css.includes("data-theme")));
  const wallpaper = registered.find((theme) => theme.id === "color-theme-wallpaper")!;
  assert.match(wallpaper.css, /--ct-wp-light-bg/, "壁纸主题的颜色来自运行时变量");
  assert.ok(wallpaper.css.split("\n").every((line) => line.startsWith(":root")), "壁纸主题也不写组件选择器");
  assert.equal(section.value?.title, "配色主题");
  assert.equal(section.value?.options?.id, "appearance", "沿用原生「外观」分区的图标");
  assert.equal(typeof section.value?.render, "function");
});

test("从图片像素里取出底色与高饱和强调色", () => {
  const pixels: Array<[number, number, number]> = [];
  for (let index = 0; index < 400; index += 1) pixels.push([160, 160, 160]);
  for (let index = 0; index < 20; index += 1) pixels.push([230, 80, 40]);
  const sample = scope.codexPlusSamplePixels(pixels);
  assert.match(sample.base, /^#[0-9A-F]{6}$/);
  assert.match(sample.accent, /^#[0-9A-F]{6}$/);
  const [ar, , ab] = rgb(sample.accent);
  assert.ok(ar > 180 && ar > ab, `强调色应接近画面里的橙色，实际 ${sample.accent}`);
});

test("壁纸调色板在派生表面上满足 WCAG AA（含三种智能吸色）", () => {
  const sample = scope.codexPlusSamplePixels([[60, 90, 130], [60, 90, 130], [230, 120, 40]]);
  for (const mode of ["light", "dark"] as const) {
    const overrides: Array<string | null> = [null, ...Object.values(scope.codexPlusWallpaperAccents).map((preset) => preset[mode])];
    for (const override of overrides) {
      const palette = scope.codexPlusDerivePalette(sample, mode, override);
      const label = `${mode}/${override || "auto"}`;
      assert.ok(contrast(palette.fg, palette.bg) >= 4.5, `${label} 正文对比度不足`);
      assert.ok(contrast(palette.muted, palette.bg) >= 4.5, `${label} 次要文字对比度不足`);
      assert.ok(contrast(palette.muted, palette.card) >= 4.5, `${label} 卡片上的次要文字对比度不足`);
      assert.ok(contrast(palette.accentText, palette.bg) >= 4.5, `${label} 链接色对比度不足`);
      assert.ok(contrast(palette.accentFg, palette.accent) >= 4.5, `${label} 强调色上的文字对比度不足`);
    }
  }
});

test("显影度越高表面越透明，下拉菜单仍接近不透明，遮罩随之变淡", () => {
  const palette = scope.codexPlusDerivePalette({ base: "#8090A0", accent: "#3060C0" }, "dark", null);
  const opaque = scope.codexPlusSurfaceVariables(palette, 0);
  const clear = scope.codexPlusSurfaceVariables(palette, 100);
  for (const role of ["bg", "sidebar", "card"]) {
    assert.ok(alphaOf(clear[role]) < alphaOf(opaque[role]), `${role} 应随显影度变透明`);
  }
  assert.ok(alphaOf(clear.popover) >= 0.9, "下拉菜单不跟着变透明");
  assert.equal(clear.fg, palette.fg, "文字色保持不透明");
  assert.ok(alphaOf(clear.bg) <= 0.05, "100% 显影度时主表面应近乎全透明，不再蒙白纱");
  assert.ok(alphaOf(clear.sidebar) <= 0.12, "100% 显影度时侧栏只保留极轻区分");
  assert.equal(alphaOf(scope.codexPlusWallpaperScrim(palette, 100)), 0, "100% 显影度时不额外叠加全屏蒙层");
  assert.ok(alphaOf(scope.codexPlusWallpaperScrim(palette, 100)) < alphaOf(scope.codexPlusWallpaperScrim(palette, 0)));
  assert.match(main, /\[data-app-shell-frame\]\[data-app-shell-page-surface="true"\]\{background-image:none;\}/, "壁纸模式下必须清空铺满全屏的侧栏渐变，禁止叠加第二层纱");
  assert.match(main, /aside\.app-shell-left-panel\{background-color:var\(--app-shell-sidebar-docked-background\);\}/, "侧栏底色应仅作用在左侧栏元素本身");
});

test("覆盖 Codex 外框壁纸底色、侧栏文字与嵌套 data-theme 代码块变量", () => {
  const aurora = scope.codexPlusColorThemes.aurora;
  const auroraVars = scope.codexPlusColorThemeVariables(aurora, "light");
  assert.equal(auroraVars["--wallpaper-chrome-fill"], aurora.light.sidebar);
  assert.equal(auroraVars["--wallpaper-sidebar-text"], aurora.light.fg);
  assert.equal(auroraVars["--color-border-subtle"], aurora.light.border);
  assert.match(scope.codexPlusColorThemeCss(aurora), /^:root \[data-theme="light"\]\{/m);
  assert.match(scope.codexPlusColorThemeCss(aurora), /^:root \[data-theme="dark"\]\{/m);

  const wallpaperCss = scope.codexPlusWallpaperThemeCss();
  assert.match(wallpaperCss, /--wallpaper-chrome-fill:transparent;/, "壁纸主题必须清空 body 外框底色，避免叠出 80% 灰白遮罩");
  assert.match(wallpaperCss, /^:root \[data-theme="light"\]\{/m);
  assert.match(wallpaperCss, /^:root \[data-theme="dark"\]\{/m);
});

test("浅底暗点缀色在深色模式提亮后，强调色上的文字仍满足 WCAG AA", () => {
  for (const rawAccent of ["#000000", "#000080", "#200080", "#206000", "#006080"]) {
    for (const base of ["#FFFFFF", "#808080", "#000000"]) {
      for (const mode of ["light", "dark"] as const) {
        const palette = scope.codexPlusDerivePalette({ base, accent: rawAccent }, mode, null);
        assert.ok(
          contrast(palette.accentFg, palette.accent) >= 4.5,
          `${base}/${rawAccent}/${mode} 派生强调色 ${palette.accent} 配 ${palette.accentFg} 对比度不足`,
        );
      }
    }
  }
});

test("设置页开着时同步触发 renderSection 不踩 loadPromise 死区，无图片时禁用滑块", () => {
  let renderedHtml = "";
  let cleanup: unknown = null;
  const fakeStyle = () => ({ id: "", textContent: "", setAttribute() {}, remove() {} });
  const fakeDoc = {
    documentElement: { getAttribute: () => "light", appendChild() {} },
    head: { appendChild() {} },
    body: { appendChild() {} },
    getElementById: () => null,
    createElement: () => fakeStyle(),
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const container = {
    isConnected: true,
    innerHTML: "",
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const fakeIdb = {
    open: () => {
      const req: Record<string, unknown> = {};
      queueMicrotask(() => {
        req.error = new Error("offline");
        if (typeof req.onerror === "function") (req.onerror as () => void)();
      });
      return req;
    },
  };
  class FakeMutationObserver {
    observe() {}
    disconnect() {}
  }
  const ctx = {
    registerTheme() {},
    registerSettingsSection(definition: { render: (arg: { container: typeof container }) => unknown }) {
      // 模拟设置页已打开时宿主在 registerSettingsSection 内立刻同步挂载分区。
      cleanup = definition.render({ container });
      renderedHtml = container.innerHTML;
    },
    themes: { current: null, apply() {} },
    effect() {},
    listen() {},
    on() {},
    onScan() {},
    fail() {},
    toast() {},
  };
  new Function("codexPlus", "document", "window", "indexedDB", "MutationObserver", `${tools}\n${palettes}\n${main}`)(
    { extension: (apply: (value: typeof ctx) => void) => apply(ctx) },
    fakeDoc,
    { innerWidth: 1440, innerHeight: 900, addEventListener() {}, removeEventListener() {} },
    fakeIdb,
    FakeMutationObserver,
  );

  assert.equal(typeof cleanup, "function", "renderSection 应正常返回卸载清理函数，不抛 ReferenceError");
  assert.match(renderedHtml, /data-ctg-reveal[^>]*disabled/, "未上传图片时显影度滑块应禁用");
  assert.match(renderedHtml, /data-ctg-blur[^>]*disabled/, "未上传图片时柔焦度滑块应禁用");
});

test("壁纸删除失败时保留记录与选中状态，事务完成后才提示成功", async () => {
  const record = { dataUrl: "data:image/png;base64,old", thumb: "old", sample: { base: "#000000", accent: "#FFFFFF" } };
  const stored = new Map([["image", record]]);
  const toasts: Array<{ message: string; options: any }> = [];
  const failures: unknown[] = [];
  const applied: Array<string | null> = [];
  let clickHandler: ((event: any) => void) | null = null;
  let renderedHtml = "";
  let failDelete = true;
  let onDeleteComplete: (() => void) | null = null;
  const container = {
    isConnected: true,
    __ctgBound: false,
    addEventListener(type: string, handler: (event: any) => void) { if (type === "click") clickHandler = handler; },
    querySelector: () => null,
    querySelectorAll: () => [],
  };
  const containerPrototype = {
    get innerHTML() { return renderedHtml; },
    set innerHTML(value: string) { renderedHtml = value; },
  };
  Object.setPrototypeOf(container, containerPrototype);
  const fakeDoc = {
    documentElement: { getAttribute: () => "light", appendChild() {} },
    head: { appendChild() {} },
    body: { appendChild() {} },
    getElementById: () => null,
    createElement: () => ({
      id: "", textContent: "", setAttribute() {}, remove() {},
      querySelector: () => ({ style: {} }), querySelectorAll: () => [], style: {},
    }),
    querySelector: () => null,
    querySelectorAll: (selector: string) => selector === "[data-ctg-wallpaper]" ? [{
      querySelector: () => null, remove() {},
    }] : [],
  };
  const fakeIdb = {
    open: () => {
      const request: any = {};
      queueMicrotask(() => { request.result = fakeDb; request.onsuccess?.(); });
      return request;
    },
  };
  const fakeDb = {
    close() {},
    transaction: (_store: string, mode: string) => {
      const transaction: any = {};
      transaction.objectStore = () => ({
        get: () => {
          const request: any = {};
          queueMicrotask(() => { request.result = record; request.onsuccess?.(); });
          return request;
        },
        delete: () => {
          if (failDelete) queueMicrotask(() => {
            transaction.error = new Error("delete failed");
            transaction.onerror?.();
          });
          else onDeleteComplete = () => {
            stored.delete("image");
            transaction.oncomplete?.();
          };
        },
      });
      if (mode === "readwrite" && failDelete) queueMicrotask(() => transaction.onabort?.());
      return transaction;
    },
  };
  class FakeMutationObserver {
    observe() {}
    disconnect() {}
  }
  const ctx = {
    registerTheme() {},
    registerSettingsSection(definition: { render: (arg: { container: typeof container }) => unknown }) {
      definition.render({ container });
    },
    themes: { current: "color-theme-wallpaper", apply: (id: string | null) => applied.push(id) },
    storage: { get: () => ({}), set() {} },
    effect() {},
    listen() {},
    on() {},
    onScan() {},
    fail: (error: unknown) => failures.push(error),
    toast: (message: string, options: any) => toasts.push({ message, options }),
  };
  class FakeButton { closest(selector: string) { return selector === "[data-ctg-clear]" ? this : null; } }
  new Function("codexPlus", "document", "window", "indexedDB", "MutationObserver", "Element", `${tools}\n${palettes}\n${main}`)(
    { extension: (apply: (value: typeof ctx) => void) => apply(ctx) },
    fakeDoc,
    { innerWidth: 1440, innerHeight: 900, addEventListener() {}, removeEventListener() {} },
    fakeIdb,
    FakeMutationObserver, FakeButton,
  );
  await new Promise<void>((resolve) => setImmediate(resolve));

  const clearButton = new FakeButton();
  clickHandler!({ target: clearButton });
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(stored.get("image"), record);
  assert.deepEqual(applied, [], "失败时不能切回原生主题");
  assert.match(renderedHtml, /已按图片自动配色/);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].message, /重试/);
  assert.equal(toasts[0].options.type, "error");
  assert.equal(failures.length, 1);

  failDelete = false;
  clickHandler!({ target: clearButton });
  assert.match(renderedHtml, /已按图片自动配色/, "事务完成前不能清空记录或提示成功");
  assert.deepEqual(applied, []);
  await new Promise<void>((resolve) => setImmediate(resolve));
  onDeleteComplete!();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(stored.has("image"), false);
  assert.deepEqual(applied, [null]);
  assert.match(renderedHtml, /还没有图片/);
  assert.equal(toasts.length, 2);
  assert.match(toasts[1].message, /已清除壁纸/);
  assert.equal(toasts[1].options.type, "success");
});

const fog = JSON.parse(readFileSync(new URL("../skills/codex-theme/examples/mist-harbor.json", import.meta.url), "utf8"));
function mountGallery(entries: string[]) {
  const themes = new Map<string, any>();
  const selections: unknown[] = [];
  const notices: string[] = [];
  let render: any, update: any, click: any, reads = 0, writes = 0, dbReads = 0;
  const undo = { disabled: true };
  const container = {
    isConnected: true, innerHTML: "",
    querySelector: (key: string) => key === "[data-ctg-undo]" ? undo : null,
    querySelectorAll: () => [],
    addEventListener(name: string, handler: any) { if (name === "click") click = handler; },
  };
  const doc = {
    documentElement: { getAttribute: () => "light" },
    querySelectorAll: () => [], getElementById() { return null; }, createElement() { return { setAttribute() {} }; },
    head: { appendChild() {} },
  };
  class Target {
    constructorKey = "";
    closest(name: string) {
      if (name === "[data-ctg-refresh]" && this.constructorKey === "refresh") return this;
      if (name === "[data-ctg-key]" && this.constructorKey !== "undo") return this;
      if (name === "[data-ctg-undo]" && this.constructorKey === "undo") return this;
      return null;
    }
    getAttribute() { return this.constructorKey; }
  }
  Object.assign(container, { contains: () => true });
  const ctx = {
    config: { customThemes: entries }, themes: { current: null, apply: (id: unknown) => selections.push(id) },
    registerTheme(t: any) {
      assert.ok(!themes.has(t.id));
      writes++;
      themes.set(t.id, t);
      return () => themes.delete(t.id);
    },
    registerSettingsSection(section: any) { render = section.render; },
    onConfigUpdate(handler: any) { update = handler; },
    effect() {}, listen() {}, on() {}, toast(text: string) { notices.push(text); }, fail() {},
    call(path: string) {
      reads++;
      assert.equal(path, "/user-scripts/list");
      return Promise.resolve({ scripts: [{ key: "installed:color-themes", package: { config: { customThemes: entries } } }] });
    },
  };
  const idb = { open() { dbReads++; throw Error("test: no image"); } };
  new Function("codexPlus", "document", "window", "indexedDB", "Element", [tools, palettes, main].join("\n"))(
    { extension: (init: any) => init(ctx) }, doc, {}, idb, Target,
  );
  return {
    themes, selections, container, undo, notices, counts: () => [reads, writes, dbReads],
    open: () => render({ container }), update: (list: string[]) => update({ customThemes: list }),
    select: (id: string) => click({ target: Object.assign(new Target(), { constructorKey: id }) }),
  };
}

test("Skill 主题随配置注册，颜色、按钮交互与代码变量齐全，单模式不写另一版", () => {
  const light = { ...fog, id: "light", dark: undefined };
  const gallery = mountGallery([JSON.stringify(fog), JSON.stringify(light)]);
  assert.deepEqual(gallery.counts(), [0, 7, 0], "启动不扫清单或打开壁纸数据库");
  assert.deepEqual(gallery.selections, []);
  assert.doesNotMatch(gallery.themes.get("color-theme-user-light").css, /:root\[data-theme="dark"\]/);
  const css = gallery.themes.get("color-theme-user-mist-harbor").css;
  for (const p of [fog.light, fog.dark]) {
    for (const [token, role] of Object.entries({
      "color-background-primary-solid": "accent", "color-text-accent-solid": "accentFg",
      "app-color-background-button-primary-hover": "buttonHover", "color-button-accent-active": "buttonActive",
      "color-codex-syntax-comment": "comment", "color-codex-syntax-string": "string", "color-codex-diff-added": "added",
      "color-token-side-bar-background": "sidebar", "codeblock-background-color": "code",
    })) assert.ok(css.includes("--" + token + ":" + p[role] + ";"), token);
  }
});

test("坏包、CSS、HTML、重复 ID 和低对比度被隔离，原有主题可选", () => {
  const bad = [
    "}", "null", JSON.stringify({ ...fog, id: "bad", name: "<img onerror=0>" }),
    JSON.stringify({ ...fog, id: "bad", light: { ...fog.light, bg: "url(test)" } }),
    JSON.stringify({ ...fog, id: "bad", dark: { ...fog.dark, accentFg: fog.dark.buttonHover } }),
    JSON.stringify({ ...fog, id: "bad", light: { ...fog.light, comment: fog.light.code } }),
    JSON.stringify({ ...fog, id: "bad", light: { ...fog.light, panelBg: "url(test)" } }),
  ];
  const gallery = mountGallery([...bad, JSON.stringify(fog), JSON.stringify(fog)]);
  assert.deepEqual(gallery.counts(), [0, 6, 0]);
  assert.ok(gallery.themes.has("color-theme-aurora"));
  assert.ok(gallery.themes.has("color-theme-user-mist-harbor"));
  assert.equal(gallery.update([]), true);
  assert.equal(gallery.themes.size, 5);
});

test("打开画廊发现新卡片，不自动选中，切换和恢复上次均通过宿主", async () => {
  const list: string[] = [];
  const g = mountGallery(list);
  list.push(JSON.stringify(fog));
  g.open();
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.match(g.container.innerHTML, /雾港蓝/);
  assert.deepEqual(g.selections, []);
  assert.deepEqual(g.counts(), [1, 6, 1]);
  g.select("color-theme-user-mist-harbor");
  assert.equal(g.undo.disabled, false);
  g.select("undo");
  g.select("color-theme-aurora");
  g.select("color-theme-user-mist-harbor");
  g.select("undo");
  g.select("");
  assert.deepEqual(g.selections, ["color-theme-user-mist-harbor", null, "color-theme-aurora", "color-theme-user-mist-harbor", "color-theme-aurora", null]);
  g.update(list);
  assert.deepEqual(g.counts(), [1, 6, 2], "选中时查一次专属背景图，期间不重新注册主题");
});

test("独立背景按图像两端核算遮罩，按钮和代码保留实色，作用域限于该卡片", () => {
  const photo = new Function([tools, palettes, "return {codexPlusPhotoSurface,codexPlusPhotoCss,codexPlusMixHex}"].join("\n"))();
  for (const mode of ["dark", "light"]) {
    const p = fog[mode];
    const s = photo.codexPlusPhotoSurface(p, mode);
    assert.ok(s.percent > 0 && s.percent <= 30);
    for (const pixel of ["#000000", "#FFFFFF", "#DD9D64", "#A4D0FF"]) {
      const behind = photo.codexPlusMixHex(p.bg, pixel, s.percent / 100);
      for (const color of [p.fg, s.muted, s.link, s.skill, s.added, s.removed]) {
        assert.ok(contrast(color, behind) >= 4.5);
      }
      assert.ok(contrast(p.accent, behind) >= 3);
    }
    const css = photo.codexPlusPhotoCss("color-theme-user-fog", p, mode, "blob:test");
    assert.match(css, /url\("blob:test"\)/);
    assert.match(css, /data-app-shell-main-surface/);
    assert.ok(css.split("\n").every((line: string) => line.startsWith(':root[data-codex-plus-theme="color-theme-user-fog"]')));
    assert.ok(css.includes(p.code) && css.includes(p.card));
    assert.doesNotMatch(css, /blur\(|animation:|backdrop-filter|https?:/);
  }
});

test("未选中的主题不加载背景；异步图片迟到不能污染已切回的原生界面", async () => {
  const requests: any[] = [], keys: string[] = [], mounted: any[] = [];
  let change: any;
  const mock = {
    config: { customThemes: [JSON.stringify(fog)] },
    themes: { current: null },
    registerTheme() {}, registerSettingsSection() {}, effect() {}, listen() {},
    on(name: string, callback: any) { if (name === "theme/change") change = callback; },
  };
  const doc = {
    documentElement: { getAttribute: () => "dark" }, querySelectorAll: () => [], getElementById: () => null,
    head: { appendChild(node: any) { mounted.push(node); } },
    createElement() { return { setAttribute() {}, remove() { mounted.splice(mounted.indexOf(this), 1); } }; },
  };
  const db = {
    open() {
      const req: any = { result: { close() {}, transaction: () => ({ objectStore: () => ({
        get(key: string) { keys.push(key); const get = { result: new Blob(["example"]) }; requests.push(get); return get; },
      }) }) } };
      queueMicrotask(() => req.onsuccess());
      return req;
    },
  };
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  new Function("codexPlus", "document", "window", "indexedDB", [tools, palettes, main].join("\n"))(
    { extension: (init: any) => init(mock) }, doc, {}, db,
  );
  const id = "color-theme-user-mist-harbor";
  assert.equal(keys.length, 0);
  change({ id });
  await tick();
  change({ id: null });
  requests[0].onsuccess();
  await tick();
  assert.equal(mounted.length, 0);
  change({ id });
  await tick();
  requests[1].onsuccess();
  await tick();
  assert.deepEqual(keys, ["theme:" + id, "theme:" + id]);
  assert.equal(mounted.length, 1);
  assert.match(mounted[0].textContent, /blob:/);
  change({ id: "color-theme-aurora" });
  assert.equal(mounted.length, 0);
});

test("手动刷新提示损坏卡片位置，保留可用主题且不自动切换", async () => {
  const gallery = mountGallery(["}", JSON.stringify(fog), "null"]);
  gallery.open();
  gallery.select("refresh");
  await new Promise<void>(resolve => setImmediate(resolve));
  assert.ok(gallery.themes.has("color-theme-user-mist-harbor"));
  assert.deepEqual(gallery.selections, []);
  assert.equal(gallery.notices.length, 1);
  assert.match(gallery.notices[0], /跳过.*1、3/);
});
