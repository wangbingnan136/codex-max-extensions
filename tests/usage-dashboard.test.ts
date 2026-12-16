import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const folder = path.resolve(import.meta.dirname, "../extensions/usage-dashboard");
const source = ["dashboard.js"].map(name => readFileSync(path.join(folder, name), "utf8")).join("\n");
const api = vm.runInNewContext(`${source}\n({summary:codexMaxUsageSummary, defaultRate:codexMaxDefaultModelRate, requests:codexMaxUsageRequests})`);
const usage = (inputTokens: number, cachedInputTokens: number, outputTokens: number, cachedKnown = true) => ({ inputTokens, cachedInputTokens, outputTokens, cachedKnown });
const row = (provider: string, model: string, tokens = usage(1000, 600, 200)) => ({ provider, model, recordCount: 1, usage: tokens });

test("daily, model and provider layers never double count; cached input is included in input", () => {
  const breakdowns = [row("a", "model"), row("b", "model")];
  const result = api.summary([{ date: "2026-12-07", usage: usage(2000, 1200, 400), models: breakdowns, breakdowns }]);
  assert.equal(result.input + result.output, 2400);
  assert.equal(result.records, 2);
  assert.equal(result.models.length, 2);
  assert.equal(result.days[0].cached, 1200);
  assert.equal(result.days[0].cacheKnown, true);
  assert.equal(result.days[0].items.length, 2);
  assert.equal(api.summary([{date:"2026-12-07",breakdowns}],"a","model").input,1000);
  const unknownDay = api.summary([{ date: "2026-12-07", breakdowns: [row("b", "model", usage(2000, 500, 300, false))] }]);
  assert.equal(unknownDay.days[0].cached, 0);
  assert.equal(unknownDay.days[0].cacheKnown, false);
});

test("pricing is scoped to provider/model, unknown rates and cache remain unpriced", () => {
  const a = JSON.stringify(["a", "model"]), b = JSON.stringify(["b", "model"]);
  const days = [{ date: "2026-12-07", breakdowns: [row("a", "model"), row("b", "model", usage(2000, 0, 300, false))] }];
  const result = api.summary(days, "", "", { [a]: { input: 10, cached: 1, output: 20 }, [b]: { input: 10, cached: 0, output: 20 } });
  assert.ok(Math.abs(result.estimatedCost - 0.0086) < 1e-12);
  assert.equal(result.pricedTokens, 1200);
  assert.equal(result.cacheKnown, false);
  assert.equal(api.summary(days,"","",{[a]:{input:0,cached:0,output:0}}).pricedTokens,1200);
  for (const cached of [null, "", -1, Infinity]) assert.equal(api.summary(days,"","",{[a]:{input:10,cached,output:20}}).pricedTokens,0);
});

test("official default model rates match across channel prefixes and stay overridable by user edits or blanking", () => {
  const rate = (m: string) => ({ ...api.defaultRate(m) });
  assert.deepEqual(rate("openai/gpt-6.2-sol"), { input: 2, cached: 0.1, output: 10 });
  assert.deepEqual(rate("sub2api-dreamking-eu/gpt-6-astra"), { input: 10, cached: 1, output: 50 });
  assert.deepEqual(rate("openai/gpt-6.2-astra"), { input: 8, cached: 0.4, output: 40 });
  assert.deepEqual(rate("workbuddys/cn:deepseek-v4.1-flash"), { input: 0.3, cached: 0.006, output: 1.2 });
  assert.deepEqual(rate("hub-loomy/deepseek-v4.1-flash-1017"), { input: 0.3, cached: 0.006, output: 1.2 });
  assert.deepEqual(rate("workbuddys/cn:kimi-k3.1-pro"), { input: 3, cached: 0.3, output: 15 });
  assert.deepEqual(rate("hub-linuxdo/gemini-4-argon"), { input: 4, cached: 0.2, output: 20 });
  assert.deepEqual(rate("agy-cli/gemini-4-carbon"), { input: 4, cached: 0.2, output: 20 });
  assert.deepEqual(rate("hub-linuxdo/31433/claude-opus-5.5"), { input: 4, cached: 0.2, output: 20 });
  assert.deepEqual(rate("kiro-rs/claude-opus-4-8"), { input: 5, cached: 0.5, output: 25 });
  assert.deepEqual(rate("km/k3"), { input: 3, cached: 0.3, output: 15 });
  assert.deepEqual(rate("zcode/glm-5.3-flashx"), { input: 0.15, cached: 0.03, output: 0.5 });
  assert.deepEqual(rate("claudecode/claude-fable-5-2"), { input: 8, cached: 0.2, output: 40 });

  const key = JSON.stringify(["magpie", "openai/gpt-6.2-sol"]);
  const days = [{ date: "2026-12-07", breakdowns: [row("magpie", "openai/gpt-6.2-sol", usage(1_000_000, 500_000, 100_000))] }];
  const byDefault = api.summary(days, "", "", {});
  assert.equal(byDefault.pricedTokens, 1_100_000);
  assert.ok(Math.abs(byDefault.estimatedCost - (0.5 * 2 + 0.5 * 0.1 + 0.1 * 10)) < 1e-12);

  const overridden = api.summary(days, "", "", { [key]: { input: 1, cached: 0.05, output: 5 } });
  assert.ok(Math.abs(overridden.estimatedCost - (0.5 * 1 + 0.5 * 0.05 + 0.1 * 5)) < 1e-12);

  const blanked = api.summary(days, "", "", { [key]: { input: null, cached: null, output: null } });
  assert.equal(blanked.pricedTokens, 0);
  assert.equal(blanked.estimatedCost, 0);
});

test("rates drawer pre-fills official defaults, omits top-right close button, and closes on backdrop click", async () => {
  let drawerHtml = "";
  let maskClick = null as ((ev: any) => void) | null;
  let openRatesClick = null as (() => void) | null;
  const maskEl: any = { addEventListener: (_e: string, fn: (ev: any) => void) => { maskClick = fn; } };
  const drawerHost: any = {
    get innerHTML() { return drawerHtml; },
    set innerHTML(v: string) { drawerHtml = v; },
    querySelectorAll: (sel: string) => sel === "[data-close-drawer]" && drawerHtml ? [maskEl] : [],
    querySelector: () => null,
  };
  const makeStub = (): any => ({ value: "week", style: {}, querySelector: () => makeStub(), querySelectorAll: () => [], addEventListener() {}, appendChild() {}, remove() {} });
  const root: any = {
    innerHTML: "",
    querySelector: (sel: string) => {
      if (sel === "[data-drawer]") return drawerHost;
      if (sel === "[data-open-rates]") return { addEventListener: (_e: string, fn: () => void) => { openRatesClick = fn; } };
      return makeStub();
    },
    querySelectorAll: () => [],
    remove() {},
  };
  const context = vm.createContext({
    document: { createElement: () => root },
    codexMaxUi: { style() {}, text: (zh: string) => zh, escape: String, number: String, native: async () => ({}) },
    setTimeout: () => 1,
    clearTimeout() {},
  });
  vm.runInContext(source, context);
  const dispose = context.codexMaxRenderUsage({ appendChild() {} }, {
    storage: { get: () => ({}), set() {} },
    call: async (route: string) => route === "/usage/history"
      ? { status: "ok", complete: true, days: [{ date: "2026-12-07", breakdowns: [row("magpie", "openai/gpt-6.2-sol")] }], scan: { processing: false, indexedFiles: 1, discoveredFiles: 1, pendingFiles: 0 } }
      : { entries: [] },
  });
  await new Promise((r) => setImmediate(r));
  openRatesClick!();
  assert.ok(drawerHtml.includes('value="2"') && drawerHtml.includes('value="0.1"') && drawerHtml.includes('value="10"'), "抽屉应默认填入官方单价");
  assert.ok(!drawerHtml.includes("cmu-btn-ghost\" data-close-drawer"), "抽屉右上角不应再显示关闭按钮");
  const target = drawerHost.querySelectorAll("[data-close-drawer]")[0];
  maskClick!({ target });
  assert.equal(drawerHtml, "", "点击遮罩空白处应关闭抽屉");
  dispose();
});

test("rates drawer is not rebuilt and preserves the entered price during index polling", async () => {
  const nodes = new Map<string, any>();
  const node = (selector: string): any => {
    if (!nodes.has(selector)) nodes.set(selector, {
      value: selector === "[data-period]" ? "week" : "",
      style: {}, querySelector: node, querySelectorAll: () => [],
      addEventListener(event: string, callback: () => void) { this[`${event}Handler`] = callback; },
      click() { this.clickHandler?.(); }, appendChild() {}, remove() {},
    });
    return nodes.get(selector);
  };
  let resetCount = 0, draft = "", drawerHtml = "";
  const drawerHost: any = {
    get innerHTML() { return drawerHtml; },
    set innerHTML(html: string) { if (html) { resetCount += 1; draft = ""; } drawerHtml = html; },
    querySelector: node,
    querySelectorAll: () => [],
  };
  const root: any = node("root");
  root.querySelector = (selector: string) => selector === "[data-drawer]" ? drawerHost : node(selector);
  const timers: Array<() => Promise<void>> = [];
  let historyReads = 0;
  const context = vm.createContext({
    document: { createElement: () => root },
    codexMaxUi: { style() {}, text: (zh: string) => zh, escape: String, number: String, native: async () => ({}) },
    setTimeout: (callback: () => Promise<void>) => { timers.push(callback); return timers.length; },
    clearTimeout() {},
  });
  vm.runInContext(source, context);
  const dispose = context.codexMaxRenderUsage({ appendChild() {} }, {
    storage: { get: () => ({}) },
    call: async (route: string) => route === "/usage/history"
      ? {
          status: "partial",
          days: [{ date: "2026-12-07", breakdowns: [row("magpie", "openai/gpt-6.2-sol")] }],
          scan: { processing: true, indexedFiles: historyReads++, discoveredFiles: 2, pendingFiles: 2 - historyReads },
        }
      : { entries: [] },
  });
  await new Promise(resolve => setImmediate(resolve));
  node("[data-open-rates]").click();
  assert.equal(resetCount, 1, "打开抽屉应渲染一次");
  const renderedDrawer = drawerHtml;
  draft = "0.65";
  assert.equal(timers.length, 1, "索引未完成时应安排轮询");
  await timers.shift()!();
  assert.equal(historyReads, 2, "应完成一次索引轮询");
  assert.equal(resetCount, 1, "索引轮询不应重建价格抽屉");
  assert.equal(drawerHtml, renderedDrawer, "索引轮询不应改写价格抽屉内容");
  assert.equal(draft, "0.65", "索引轮询应保留已输入的价格");
  dispose();
});

test("recent requests obey selected date, model and provider without counting future records", () => {
  const now = new Date("2026-12-07T12:00:00");
  const entries = [{timestampMs:new Date("2026-12-07T10:00:00").getTime(),model:"m",relayId:"p"},{timestampMs:new Date("2026-12-01T10:00:00").getTime(),model:"m",relayId:"p"},{timestampMs:now.getTime()+1000,model:"m",relayId:"p"}];
  assert.equal(api.requests(entries,"today","p","m",now).length,1);
  assert.equal(api.requests(entries,"week","p","m",now).length,2);
  assert.equal(api.requests(entries,"all","other","m",now).length,0);
});

test("usage page releases its reader on close and respects the master enhancement switch", () => {
  let registered = 0, removed = 0, cleaned = 0;
  let page: any;
  const listeners: Array<() => void> = [];
  const disposers: Array<() => void> = [];
  const settings = { enhancementsEnabled: true };
  const context = vm.createContext({ codexMaxUi: { text: (zh: string) => zh } });
  vm.runInContext(source, context);
  context.codexMaxRenderUsage = () => () => { cleaned += 1; };
  context.codexMaxUsageDashboardExtension({
    get enhancementsEnabled() { return settings.enhancementsEnabled; },
    registerPage(definition: any) { registered += 1; page = definition; return () => { removed += 1; }; },
    on(_event: string, listener: () => void) { listeners.push(listener); },
    effect(fn: () => () => void) { disposers.push(fn()); },
  });
  assert.equal(registered, 1);
  assert.match(page.icon, /^<svg[\s>]/i, "用量统计图标应为矢量 SVG，不再使用模糊字符");
  page.render({ container: {} });
  page.onCleanup();
  assert.equal(cleaned, 1);
  settings.enhancementsEnabled = false;
  listeners.forEach(fn => fn());
  assert.equal(removed, 1);
  settings.enhancementsEnabled = true;
  listeners.forEach(fn => fn());
  assert.equal(registered, 2);
  page.render({ container: {} });
  disposers.forEach(fn => fn());
  assert.equal(cleaned, 2);
});

test("usage page keeps reading between index batches until pending files are exhausted", async () => {
  const nodes = new Map<string, any>();
  const node = (selector: string): any => {
    if (!nodes.has(selector)) nodes.set(selector, {
      value: selector === "[data-period]" ? "week" : "",
      style: {}, querySelector: node, querySelectorAll: () => [],
      addEventListener() {}, appendChild() {}, remove() {},
    });
    return nodes.get(selector);
  };
  const timers = new Map<number, () => Promise<void>>();
  let timerId = 0, reads = 0;
  const replies = [
    { complete: false, scan: { processing: true, indexedFiles: 0, discoveredFiles: 0, pendingFiles: 0 } },
    { complete: false, scan: { processing: false, indexedFiles: 4, discoveredFiles: 2317, pendingFiles: 2313 } },
    { complete: false, scan: { processing: false, indexedFiles: 1200, discoveredFiles: 2317, pendingFiles: 1117 } },
    { complete: true, scan: { processing: false, indexedFiles: 2317, discoveredFiles: 2317, pendingFiles: 0 } },
  ];
  const context = vm.createContext({
    document: { createElement: () => node("root") },
    codexMaxUi: { style() {}, text: (zh: string) => zh, escape: String, number: String, native: async () => ({}) },
    setTimeout: (fn: () => Promise<void>) => { timers.set(++timerId, fn); return timerId; },
    clearTimeout: (id: number) => timers.delete(id),
  });
  vm.runInContext(source, context);
  const dispose = context.codexMaxRenderUsage(node("container"), {
    storage: { get: () => ({}) },
    call: async (route: string) => route === "/usage/history"
      ? { status: "partial", days: [], ...replies[reads++] }
      : { entries: [] },
  });
  await new Promise(resolve => setImmediate(resolve));
  while (reads < replies.length) {
    assert.equal(timers.size, 1, `stopped polling after batch ${reads}: missing history remains`);
    await timers.values().next().value!();
  }
  assert.equal(timers.size, 0, "complete history should stop background reads");
  dispose();
});
