  const CODEX_MAX_DEFAULT_RATES = [
    [/\bgpt-6\.2-astra\b/, 8, 0.4, 40],
    [/\bgpt-6(?:\.[01])?-astra\b/, 10, 1, 50],
    [/\bgpt-6(?:\.\d+)?-sol\b/, 2, 0.1, 10],
    [/\bgpt-6(?:\.\d+)?-terra\b/, 1, 0.05, 5],
    [/\bgpt-6(?:\.\d+)?-luna\b/, 0.1, 0.01, 0.5],
    [/\bgpt-5\.6-sol\b/, 5, 0.5, 30],
    [/\bgpt-5\.6-terra\b/, 2, 0.2, 12],
    [/\bgpt-5\.6-luna\b/, 0.2, 0.02, 1.2],
    [/\bgpt-5(?:\.\d+)?(?:-[a-z]+)*-mini\b/, 0.25, 0.025, 2],
    [/\bgpt-5(?:\.\d+)?(?:-[a-z]+)*-nano\b/, 0.05, 0.005, 0.4],
    [/\bgpt-5\.5(?=$|-[a-z])/, 5, 0.5, 30],
    [/\bgpt-5\.4(?=$|-[a-z])/, 2.5, 0.25, 15],
    [/\bgpt-5\.[23](?=$|-[a-z])/, 1.75, 0.175, 14],
    [/\bgpt-5(?:\.[01])?(?=$|-[a-z])/, 1.25, 0.125, 10],
    [/\bgpt-4\.1-mini\b/, 0.4, 0.1, 1.6],
    [/\bgpt-4\.1-nano\b/, 0.1, 0.025, 0.4],
    [/\bgpt-4\.1(?=$|-[a-z])/, 2, 0.5, 8],
    [/\bgpt-4o-mini\b/, 0.15, 0.075, 0.6],
    [/\bgpt-4o(?=$|-[a-z])/, 2.5, 1.25, 10],
    [/\bcodex-mini\b/, 1.5, 0.375, 6],
    [/\bo4-mini\b/, 1.1, 0.275, 4.4],
    [/\bo3-mini\b/, 1.1, 0.55, 4.4],
    [/\bo3-pro\b/, 20, 5, 80],
    [/\bo3(?=$|-[a-z])/, 2, 0.5, 8],
    [/\bo1-mini\b/, 1.1, 0.55, 4.4],
    [/\bo1(?=$|-[a-z])/, 15, 7.5, 60],
    [/\bclaude-fable-5(?=$|\.\d|-[a-z])/, 8, 0.2, 40],
    [/\bclaude-(?:opus-5(?=$|\.\d|-[a-z])|5(?:\.\d+)?-opus\b)/, 4, 0.2, 20],
    [/\bclaude-(?:sonnet-5(?=$|\.\d|-[a-z])|5(?:\.\d+)?-sonnet\b)/, 2, 0.1, 10],
    [/\bclaude-(?:haiku-5(?=$|\.\d|-[a-z])|5(?:\.\d+)?-haiku\b)/, 0.1, 0.01, 0.5],
    [/\bclaude-(?:opus-4\.[5-9](?=$|-[a-z])|4\.[5-9]-opus\b)/, 5, 0.5, 25],
    [/\bclaude-(?:opus-4(?:\.[01])?(?=$|-[a-z])|4(?:\.[01])?-opus\b)/, 15, 1.5, 75],
    [/\bclaude-(?:sonnet-4(?=$|\.\d|-[a-z])|4(?:\.\d+)?-sonnet\b|3\.[57]-sonnet\b|sonnet-3\.[57](?=$|-[a-z]))/, 3, 0.3, 15],
    [/\bclaude-(?:haiku-4(?=$|\.\d|-[a-z])|4(?:\.\d+)?-haiku\b)/, 1, 0.1, 5],
    [/\bclaude-(?:3\.5-haiku\b|haiku-3\.5(?=$|-[a-z]))/, 0.8, 0.08, 4],
    [/\bgemini-4(?:\.\d+)?-(?:carbon|argon)\b/, 4, 0.2, 20],
    [/\bgemini-4(?:\.\d+)?-neon\b/, 3, 0.15, 15],
    [/\bgemini-4(?:\.\d+)?-hydrogen\b/, 1.5, 0.075, 7.5],
    [/\bgemini-3\.8-flash\b/, 0.75, 0.075, 3.75],
    [/\bgemini-3(?:\.\d+)?-pro\b/, 2, 0.2, 12],
    [/\bgemini-3(?:\.\d+)?-flash-lite\b/, 0.1, 0.01, 0.4],
    [/\bgemini-3(?:\.\d+)?-flash\b/, 0.5, 0.05, 3],
    [/\bgemini-2\.5-pro\b/, 1.25, 0.125, 10],
    [/\bgemini-2\.5-flash-lite\b/, 0.1, 0.01, 0.4],
    [/\bgemini-2\.5-flash\b/, 0.3, 0.03, 2.5],
    [/\bdeepseek-(?:v4(?:\.\d+)?-)?flash\b/, 0.3, 0.006, 1.2],
    [/\bdeepseek-v4(?=$|\.\d|-[a-z])/, 1.32, 0.044, 3.96],
    [/\bdeepseek-(?:r1|reasoner)\b/, 0.55, 0.14, 2.19],
    [/\bdeepseek-(?:v3(?=$|\.\d|-[a-z])|chat\b)/, 0.28, 0.028, 0.42],
    [/^(?:kimi-)?k3(?=$|\.\d|-[a-z0-9])|\bkimi-(?:k3(?=$|\.\d|-[a-z0-9])|for-coding\b)/, 3, 0.3, 15],
    [/^(?:kimi-)?k2(?=$|\.\d|-[a-z0-9])|\bkimi-k2(?=$|\.\d|-[a-z0-9])/, 0.95, 0.15, 4],
    [/\bglm-[45](?:\.\d+)?-flashx?\b/, 0.15, 0.03, 0.5],
    [/\bglm-5(?=$|\.\d|-[a-z])/, 1.4, 0.26, 4.4],
    [/\bglm-4(?=$|\.\d|-[a-z])/, 0.6, 0.11, 2.2],
    [/\bminimax-m4(?=$|\.\d|-[a-z])/, 0.8, 0.05, 3.1],
    [/\bminimax-m2(?=$|\.\d|-[a-z])/, 0.3, 0.03, 1.2],
    [/\bqwen-?3(?:\.\d+)?-flash\b/, 0.15, 0.018, 0.47],
    [/\bqwen-?3(?:\.\d+)?-max\b/, 2, 0.4, 6],
    [/\bqwen-?3(?:\.\d+)?-(?:plus|coder)\b/, 0.4, 0.08, 1.2],
    [/\bstep-5(?=$|\.\d|-[a-z])/, 1, 0.1, 2.7],
    [/\bhy4-?flash\b/, 0.07, 0.003, 0.281],
    [/\bgrok-code-fast\b/, 0.2, 0.02, 1.5],
    [/\bgrok-4\.[5-9](?=$|-[a-z])/, 2, 0.5, 6],
    [/\bgrok-4(?:\.0)?(?=$|-[a-z])/, 3, 0.75, 15],
    [/\bgrok-3-mini\b/, 0.3, 0.075, 0.5],
    [/\bgrok-3(?=$|-[a-z])/, 3, 0.75, 15],
  ];

  function codexMaxDefaultModelRate(model) {
    let id = String(model || "").trim().toLowerCase().split("/").pop() || "";
    if (!id) return null;
    id = id.replace(/^[a-z]{2,4}:/, "").replace(/^(?:us|eu|ap|global)\./, "").replace(/^(?:anthropic|openai|google|deepseek|meta|qwen|zhipu)\./, "");
    id = id.replace(/:[a-z0-9._-]+$/, "").replace(/_/g, "-").replace(/-(?:20\d{6}|\d{4})(?:-v\d+)?$/, "").replace(/(\d)-(\d)(?=$|-[a-z])/g, "$1.$2");
    for (const [re, input, cached, output] of CODEX_MAX_DEFAULT_RATES) {
      if (re.test(id)) return { input, cached, output };
    }
    return null;
  }

  function codexMaxResolveModelRate(prices, key, model) {
    if (prices && Object.prototype.hasOwnProperty.call(prices, key)) return prices[key];
    return codexMaxDefaultModelRate(model);
  }

  function codexMaxUsageSummary(days, provider = "", model = "", prices = {}) {
    const total = { input: 0, output: 0, cached: 0, cacheKnown: true, records: 0, estimatedCost: 0, pricedTokens: 0, models: [], days: [] };
    const models = new Map();
    for (const day of days || []) {
      const daily = { date: day.date, input: 0, output: 0, cached: 0, cacheKnown: true, records: 0, cost: 0, items: [] };
      // breakdowns已互斥划分；不能同时加days/models两层，避免重复计费。
      const rows = Array.isArray(day.breakdowns) ? day.breakdowns : (day.models || []).map((row) => ({ ...row, provider: "" }));
      for (const row of rows) {
        if ((provider && row.provider !== provider) || (model && row.model !== model)) continue;
        const usage = row.usage || {};
        const input = Number(usage.inputTokens) || 0, output = Number(usage.outputTokens) || 0;
        const cached = Number(usage.cachedInputTokens) || 0;
        const known = usage.cachedKnown === true && cached <= input;
        const count = Number(row.recordCount) || 0;
        const key = JSON.stringify([row.provider || "", row.model || ""]);
        const entry = models.get(key) || { key, provider: row.provider || "", model: row.model || "", input: 0, output: 0, cached: 0, cacheKnown: true, records: 0, cost: 0, pricedTokens: 0 };
        let cost = 0, priced = 0;
        const rate = codexMaxResolveModelRate(prices, key, row.model);
        if (known && rate && [rate.input, rate.cached, rate.output].every((v) => typeof v === "number" && Number.isFinite(v) && v >= 0)) {
          cost = ((input - cached) * rate.input + cached * rate.cached + output * rate.output) / 1e6;
          priced = input + output;
        }
        for (const target of [total, entry]) {
          target.input += input; target.output += output; target.cached += cached;
          target.cacheKnown &&= known; target.records += count; target.pricedTokens += priced;
        }
        total.estimatedCost += cost; entry.cost += cost; models.set(key, entry);
        daily.input += input; daily.output += output; daily.cached += known ? cached : 0;
        daily.cacheKnown &&= known; daily.records += count; daily.cost += cost;
        daily.items.push({ provider: row.provider || "", model: row.model || "", input, output, cached: known ? cached : 0, records: count, cost });
      }
      total.days.push(daily);
    }
    total.models = [...models.values()].sort((a, b) => (b.input + b.output) - (a.input + a.output));
    return total;
  }

  function codexMaxUsageDashboardExtension(ctx) {
    const title = codexMaxUi.text("用量统计", "Usage analytics");
    // 开放式三柱图 SVG：与上方带外框的「任务面板」区分清晰，尺寸与原生 20px 图标栏一致。
    const icon = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 20v-6"/><path d="M12 20V4"/><path d="M19 20v-10"/></svg>';
    let cleanup = null, page = null;
    const dispose = () => { cleanup?.(); cleanup = null; };
    const sync = () => {
      if (ctx.enhancementsEnabled === false) { dispose(); page?.(); page = null; }
      else if (!page) page = ctx.registerPage({ title, icon, render: ({ container }) => { dispose(); cleanup = codexMaxRenderUsage(container, ctx); }, onCleanup: dispose }, { id: "usage-dashboard", navLabel: title });
    };
    ctx.on("settings/loaded", sync); ctx.on("settings/changed", sync);
    ctx.effect(() => { sync(); return () => { dispose(); page?.(); page = null; }; });
  }

  function codexMaxUsageRequests(entries, period, provider, model, now = new Date()) {
    const start = new Date(now); start.setHours(0, 0, 0, 0);
    if (period === "week") start.setDate(start.getDate() - 6);
    if (period === "month") start.setDate(1);
    return entries.filter((r) => (period === "all" || r.timestampMs >= start.getTime()) && r.timestampMs <= now.getTime() && (!provider || r.relayId === provider) && (!model || r.model === model || r.upstreamModel === model));
  }

  // 每个时间范围上一次读完的结果。后端闲置后会丢掉内存里的索引，再打开要几秒重建，
  // 重建期间返回的是空的或只读了一部分的结果——有上次的就先显示上次的，读完再换。
  // 只放内存里：页面关掉再开还在，Codex 窗口重载后清空。
  const codexMaxUsageSettled = new Map();

  function codexMaxRenderUsage(container, ctx) {
    codexMaxUi.style();
    const { escape: e, number: n, text: t } = codexMaxUi;
    const root = document.createElement("div"); root.className = "cm-insights cm-usage";
    container.appendChild(root);
    let disposed = false, seq = 0, timer, data = null, requests = [], requestError = "";
    let countRetries = 0;
    let provider = "", model = "", chartMode = "stack", selectedDate = "", reqFilter = "all", selectedReqKey = "";
    let drawerOpen = false, drawerRenderKey = "", quotaOpen = false, quotaState = { kind: "loading", label: t("读取额度…", "Allowance…"), detail: t("正在读取官方额度…", "Reading official allowance…"), windows: [] };
    let prices = ctx.storage.get("prices", {}) || {};
    const cash = (v) => `$${v.toFixed(2)}`;
    const fmtDateTime = (ms) => {
      const d = new Date(ms); if (Number.isNaN(d.getTime())) return "—";
      const pad = (x) => String(x).padStart(2, "0");
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    };
    const fmtWin = (mins) => !Number.isFinite(mins) ? "" : mins >= 1440 && mins % 1440 === 0 ? `${mins / 1440}d` : `${mins / 60}h`;
    const providerLabel = (id) => data?.providerNames?.[id] || id || t("未知", "Unknown");
    const reqKey = (r, idx) => `${r.timestampMs || 0}:${r.statusCode || 0}:${r.model || ""}:${idx}`;

    root.innerHTML = `<div class="cmu-topbar">
        <div class="cmu-seg" role="group" aria-label="${t("时间范围", "Date range")}">${[["today", t("今天", "Today")], ["week", t("7天", "7d")], ["month", t("本月", "Month")], ["all", t("全部", "All")]].map(([k, l]) => `<button type="button" data-set-period="${k}" aria-selected="${k === "week"}">${l}</button>`).join("")}</div>
        <input type="hidden" data-period value="week">
        <select class="cmu-select" data-provider aria-label="${t("供应商", "Provider")}"></select>
        <select class="cmu-select" data-model aria-label="${t("模型", "Model")}"></select>
        <div class="cmu-topbar-right">
          <button type="button" class="cmu-pill" data-quota aria-expanded="false">${t("读取额度…", "Allowance…")}</button>
          <span class="cmu-pill" data-index-pill style="display:none"></span>
          <button type="button" class="cmu-btn" data-open-rates>${t("配置单价", "Rates")}</button>
          <button type="button" class="cmu-btn" data-refresh>${t("刷新", "Refresh")}</button>
        </div>
      </div>
      <div data-quota-detail></div>
      <div data-status role="status"></div>
      <div data-body></div>
      <div data-drawer></div>
      <div class="cmu-tip" data-tip role="tooltip"></div>`;

    const periodInput = root.querySelector("[data-period]");
    const providerSel = root.querySelector("[data-provider]");
    const modelSel = root.querySelector("[data-model]");
    const quotaBtn = root.querySelector("[data-quota]");
    const quotaDetail = root.querySelector("[data-quota-detail]");
    const indexPill = root.querySelector("[data-index-pill]");
    const status = root.querySelector("[data-status]");
    const body = root.querySelector("[data-body]");
    const drawerHost = root.querySelector("[data-drawer]");
    const tip = root.querySelector("[data-tip]");
    const optionList = (node, values, value, label) => { node.innerHTML = `<option value="">${e(label)}</option>` + values.map(([k, name]) => `<option value="${e(k)}">${e(name)}</option>`).join(""); node.value = value; };
    optionList(providerSel, [], "", t("全部供应商", "All providers"));
    optionList(modelSel, [], "", t("全部模型", "All models"));

    const hideTip = () => { if (tip?.classList) tip.classList.remove("show"); };
    const moveTip = (ev) => {
      if (!tip?.style || typeof window === "undefined") return;
      const pad = 12, w = tip.offsetWidth || 200, h = tip.offsetHeight || 72;
      let x = ev.clientX + pad, y = ev.clientY - h / 2;
      if (x + w > window.innerWidth - 10) x = ev.clientX - w - pad;
      if (y < 8) y = 8;
      if (y + h > window.innerHeight - 8) y = window.innerHeight - h - 8;
      tip.style.left = `${x}px`; tip.style.top = `${y}px`;
    };
    const showTip = (ev, html) => { if (!tip?.classList) return; tip.innerHTML = html; tip.classList.add("show"); moveTip(ev); };

    function renderQuota() {
      if (!quotaBtn) return;
      quotaBtn.className = `cmu-pill ${quotaState.kind === "ok" ? "cmu-pill-ok" : ""}`;
      quotaBtn.innerHTML = `${quotaState.kind === "ok" ? '<span class="cmu-dot"></span>' : ""}${e(quotaState.label)}`;
      quotaBtn.title = quotaState.detail;
      quotaBtn.setAttribute?.("aria-expanded", String(quotaOpen));
      if (!quotaDetail) return;
      if (!quotaOpen) { quotaDetail.innerHTML = ""; return; }
      if (quotaState.windows.length) {
        quotaDetail.innerHTML = `<div class="cmu-popover"><div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap"><strong>${t("官方额度", "Official allowance")}</strong>${quotaState.windows.map((w) => {
          const pct = Number.isFinite(w.usedPercent) ? Math.max(0, Math.min(100, w.usedPercent)) : null;
          return `<span class="cmu-num">${e(w.name)}${Number.isFinite(w.windowDurationMins) ? ` ${fmtWin(w.windowDurationMins)}` : ""}: <strong>${pct === null ? "—" : `${pct.toFixed(1)}%`}</strong>${pct === null ? "" : ` <span class="cmu-mini-prog" style="color:var(--cm-accent)"><i style="width:${pct.toFixed(1)}%"></i></span>`}${w.resetsAt ? ` <span class="cm-muted">(${t("重置", "Resets")} ${e(fmtDateTime(w.resetsAt * 1000))})</span>` : ""}</span>`;
        }).join("")}</div><button type="button" class="cmu-btn-ghost" data-close-quota>${t("收起", "Hide")}</button></div>`;
      } else {
        quotaDetail.innerHTML = `<div class="cmu-popover"><span class="cm-muted">${e(quotaState.detail)}</span><button type="button" class="cmu-btn-ghost" data-close-quota>${t("收起", "Hide")}</button></div>`;
      }
      quotaDetail.querySelector("[data-close-quota]")?.addEventListener("click", () => { quotaOpen = false; renderQuota(); });
    }

    function renderTrendSvg(days) {
      if (!days.length) return `<p class="cm-muted" style="padding:28px 0;text-align:center">${t("此范围没有已确认的用量记录", "No confirmed usage in this range")}</p>`;
      const W = 720, H = 216, padL = 50, padR = 12, padT = 14, padB = 26, plotW = W - padL - padR, plotH = H - padT - padB;
      const totals = days.map((d) => d.input + d.output);
      const maxVal = Math.max(1, ...totals);
      const activeTotals = totals.filter((v) => v > 0);
      const avgVal = activeTotals.length ? activeTotals.reduce((a, b) => a + b, 0) / activeTotals.length : 0;
      let grid = "";
      for (const frac of [0, 0.33, 0.66, 1]) {
        const y = padT + plotH * (1 - frac);
        grid += `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="var(--cm-line)"${frac ? ' stroke-dasharray="3 3"' : ""}/>`;
        grid += `<text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10.5" fill="var(--cm-faint)" class="cmu-num">${frac ? e(n(maxVal * frac)) : "0"}</text>`;
      }
      const step = plotW / days.length, barW = Math.max(2, Math.min(34, step * 0.66)), labelEvery = days.length <= 8 ? 1 : Math.ceil(days.length / 7);
      let bars = "", xLabels = "";
      days.forEach((d, i) => {
        const tot = d.input + d.output, cx = padL + step * (i + 0.5), x = cx - barW / 2, isSel = selectedDate === d.date;
        if (isSel) bars += `<rect x="${(cx - step / 2).toFixed(1)}" y="${padT}" width="${step.toFixed(1)}" height="${plotH}" fill="color-mix(in srgb,var(--cm-accent) 13%,transparent)" rx="4"/>`;
        if (tot > 0) {
          if (chartMode === "stack") {
            const cached = d.cacheKnown ? d.cached : 0, direct = Math.max(0, d.input - cached);
            const hC = (cached / maxVal) * plotH, hD = (direct / maxVal) * plotH, hO = Math.max(1.5, (d.output / maxVal) * plotH);
            const yC = padT + plotH - hC, yD = yC - hD, yO = Math.max(padT, yD - hO);
            if (hC > 0.2) bars += `<rect x="${x.toFixed(1)}" y="${yC.toFixed(1)}" width="${barW.toFixed(1)}" height="${hC.toFixed(1)}" fill="var(--cm-accent-2)" opacity="${isSel ? 1 : 0.88}"/>`;
            if (hD > 0.2) bars += `<rect x="${x.toFixed(1)}" y="${yD.toFixed(1)}" width="${barW.toFixed(1)}" height="${hD.toFixed(1)}" fill="var(--cm-accent)" opacity="${isSel ? 1 : 0.9}"/>`;
            bars += `<rect x="${x.toFixed(1)}" y="${yO.toFixed(1)}" width="${barW.toFixed(1)}" height="${hO.toFixed(1)}" fill="var(--cm-accent-3)" rx="1.5"/>`;
          } else {
            const hT = Math.max(2, (tot / maxVal) * plotH);
            bars += `<rect x="${x.toFixed(1)}" y="${(padT + plotH - hT).toFixed(1)}" width="${barW.toFixed(1)}" height="${hT.toFixed(1)}" fill="var(--cm-accent)" rx="2.5" opacity="${isSel ? 1 : 0.88}"/>`;
          }
        } else {
          bars += `<rect x="${x.toFixed(1)}" y="${(padT + plotH - 2).toFixed(1)}" width="${barW.toFixed(1)}" height="2" fill="var(--cm-line)" rx="1"/>`;
        }
        bars += `<rect data-chart-day="${e(d.date)}" x="${(cx - step / 2).toFixed(1)}" y="${padT}" width="${step.toFixed(1)}" height="${plotH}" fill="transparent" style="cursor:pointer"/>`;
        if (i % labelEvery === 0 || i === days.length - 1) {
          xLabels += `<text x="${cx.toFixed(1)}" y="${H - 6}" text-anchor="middle" font-size="10.5" fill="${isSel ? "currentColor" : "var(--cm-faint)"}" font-weight="${isSel ? "600" : "400"}">${e(String(d.date || "").slice(5))}</text>`;
        }
      });
      let avgLine = "";
      if (avgVal > 0 && days.length > 1) {
        const yA = padT + plotH - (avgVal / maxVal) * plotH;
        const label = `${t("活跃日均", "Active avg")} ${n(avgVal)}`;
        const pillW = Math.max(88, label.length * 8 + 16);
        avgLine = `<line x1="${padL}" y1="${yA.toFixed(1)}" x2="${W - padR}" y2="${yA.toFixed(1)}" stroke="var(--cm-warn)" stroke-width="1.2" stroke-dasharray="4 4" opacity=".85"/>
          <rect x="${(padL + 6).toFixed(1)}" y="${Math.max(2, yA - 19).toFixed(1)}" width="${pillW}" height="16" rx="4" fill="var(--cm-bg)" stroke="var(--cm-warn)" stroke-opacity=".5"/>
          <text x="${(padL + 13).toFixed(1)}" y="${Math.max(13, yA - 7.5).toFixed(1)}" font-size="10" font-weight="600" fill="var(--cm-warn)">${e(label)}</text>`;
      }
      return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${t("按日累计 Token，具体数值见下方明细表", "Daily totals, exact values in the table below")}" style="width:100%;height:auto;display:block;overflow:visible">${grid}${bars}${avgLine}${xLabels}</svg>`;
    }

    function renderCalendar(days, totalTokens) {
      if (!days.length) return `<p class="cm-muted">${t("暂无日历记录", "No calendar data")}</p>`;
      const byDate = new Map(days.map((d) => [d.date, d]));
      const validDates = days.map((d) => d.date).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s)).sort();
      if (!validDates.length) return `<p class="cm-muted">${t("暂无日历记录", "No calendar data")}</p>`;
      const toUtc = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(Date.UTC(y, m - 1, d)); };
      const fmtUtc = (dt) => dt.toISOString().slice(0, 10);
      const endDt = toUtc(validDates[validDates.length - 1]);
      let startDt = toUtc(validDates[0]);
      const maxSpanMs = 139 * 86400000;
      let capped = false;
      if (endDt - startDt > maxSpanMs) { startDt = new Date(endDt - maxSpanMs); capped = true; }
      const calendarDays = [];
      for (let cur = new Date(startDt); cur <= endDt; cur.setUTCDate(cur.getUTCDate() + 1)) {
        const ds = fmtUtc(cur);
        calendarDays.push(byDate.get(ds) || { date: ds, input: 0, output: 0, cached: 0, cacheKnown: true, records: 0, cost: 0, items: [] });
      }
      const maxVal = Math.max(1, ...calendarDays.map((d) => d.input + d.output));
      const padStart = (startDt.getUTCDay() + 6) % 7;
      const padded = Array(padStart).fill(null).concat(calendarDays);
      const weeks = [];
      for (let i = 0; i < padded.length; i += 7) weeks.push(padded.slice(i, i + 7));
      let monthsHtml = "", lastM = "";
      for (const w of weeks) {
        const first = w.find(Boolean), m = first ? `${Number(first.date.slice(5, 7))}${t("月", "")}` : "";
        monthsHtml += `<span>${m && m !== lastM ? e(m) : ""}</span>`;
        if (m) lastM = m;
      }
      const colsHtml = weeks.map((w) => `<div class="cmu-cal-col">${Array.from({ length: 7 }, (_, r) => {
        const d = w[r]; if (!d) return '<div class="cmu-cell empty"></div>';
        const tot = d.input + d.output, ratio = tot / maxVal;
        const lvl = tot === 0 ? 0 : ratio < 0.2 ? 1 : ratio < 0.45 ? 2 : ratio < 0.72 ? 3 : 4;
        return `<div class="cmu-cell l${lvl}${selectedDate === d.date ? " sel" : ""}" data-heat-day="${e(d.date)}" tabindex="0" role="button" aria-label="${e(d.date)}: ${tot} Token"></div>`;
      }).join("")}</div>`).join("");
      const peak = days.reduce((b, d) => (d.input + d.output) > (b.input + b.output) ? d : b, { date: "—", input: 0, output: 0 });
      const activeCount = days.filter((d) => d.records > 0 || (d.input + d.output) > 0).length;
      const avgDay = activeCount ? totalTokens / activeCount : 0;
      const wkLabels = [t("一", "M"), "", t("三", "W"), "", t("五", "F"), "", t("日", "S")];
      return `<div class="cmu-cal-layout">
        <div class="cmu-cal-main">
          <div class="cmu-cal-grid">
            <div class="cmu-cal-days">${wkLabels.map((l) => `<span>${l}</span>`).join("")}</div>
            <div><div class="cmu-cal-months">${monthsHtml}</div><div class="cmu-cal-cols">${colsHtml}</div></div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <span class="cm-muted" style="font-size:11px;margin-top:8px">${capped ? t("近 20 周日历 · 点击格子查当日", "Last 20 weeks · click a day") : t("点击任意日期格子查看当日拆解", "Click any day for breakdown")}</span>
            <div class="cmu-cal-legend"><span>${t("少", "Less")}</span><i class="cmu-cell l0" style="width:10px;height:10px"></i><i class="cmu-cell l1" style="width:10px;height:10px"></i><i class="cmu-cell l2" style="width:10px;height:10px"></i><i class="cmu-cell l3" style="width:10px;height:10px"></i><i class="cmu-cell l4" style="width:10px;height:10px"></i><span>${t("多", "More")}</span></div>
          </div>
        </div>
        <div class="cmu-cal-side">
          <div class="cmu-stat-tile"><span class="cm-muted" style="font-size:10.5px">${t("单日峰值", "Peak day")}</span><strong>${e(n(peak.input + peak.output))}</strong><span class="cm-muted cmu-num" style="font-size:10.5px">${e(peak.date)}</span></div>
          <div class="cmu-stat-tile"><span class="cm-muted" style="font-size:10.5px">${t("活跃日均", "Active daily avg")}</span><strong>${e(n(avgDay))}</strong><span class="cm-muted" style="font-size:10.5px">${activeCount} ${t("天有记录", "active days")}</span></div>
        </div>
      </div>`;
    }

    const drawerInputRate = (input) => input?.getAttribute?.("data-rate") ?? input?.dataset?.rate ?? "";

    function captureDrawerState() {
      if (!drawerHost || !drawerRenderKey) return null;
      const drafts = new Map();
      for (const row of Array.from(drawerHost.querySelectorAll?.("[data-price-key]") || [])) {
        const key = row?.getAttribute?.("data-price-key") ?? row?.dataset?.priceKey;
        if (!key) continue;
        const rates = {};
        for (const input of Array.from(row.querySelectorAll?.("input[data-rate]") || [])) {
          const rate = drawerInputRate(input);
          if (rate) rates[rate] = String(input?.value ?? "");
        }
        if (Object.keys(rates).length) drafts.set(key, rates);
      }
      let focus = null;
      const active = typeof document !== "undefined" ? document.activeElement : null;
      if (active && drawerHost.contains?.(active)) {
        const rate = drawerInputRate(active);
        const row = active.closest?.("[data-price-key]");
        const key = row?.getAttribute?.("data-price-key") ?? row?.dataset?.priceKey;
        if (rate && key) {
          focus = { key, rate };
          if (typeof active.selectionStart === "number") focus.selectionStart = active.selectionStart;
          if (typeof active.selectionEnd === "number") focus.selectionEnd = active.selectionEnd;
        }
      }
      return { drafts, focus };
    }

    function restoreDrawerState(captured) {
      if (!captured || !drawerHost) return;
      const rowNodes = new Map();
      for (const row of Array.from(drawerHost.querySelectorAll?.("[data-price-key]") || [])) {
        const key = row?.getAttribute?.("data-price-key") ?? row?.dataset?.priceKey;
        if (key) rowNodes.set(key, row);
      }
      if (captured.drafts?.size) {
        for (const [key, rates] of captured.drafts) {
          const row = rowNodes.get(key);
          if (!row) continue;
          for (const input of Array.from(row.querySelectorAll?.("input[data-rate]") || [])) {
            const rate = drawerInputRate(input);
            if (rate && Object.prototype.hasOwnProperty.call(rates, rate)) input.value = rates[rate];
          }
        }
      }
      if (!captured.focus) return;
      const row = rowNodes.get(captured.focus.key);
      const target = row
        ? Array.from(row.querySelectorAll?.("input[data-rate]") || []).find((input) => drawerInputRate(input) === captured.focus.rate)
        : null;
      if (!target) return;
      try { target.focus?.({ preventScroll: true }); } catch { try { target.focus?.(); } catch {} }
      if (typeof captured.focus.selectionStart === "number" && typeof target.setSelectionRange === "function" && target.type !== "number") {
        try { target.setSelectionRange(captured.focus.selectionStart, captured.focus.selectionEnd ?? captured.focus.selectionStart); } catch {}
      }
    }

    function renderDrawer(summary, { force = false, preserveDraft = true } = {}) {
      if (!drawerHost) return;
      if (!drawerOpen || !data) {
        drawerHost.innerHTML = "";
        drawerRenderKey = "";
        return;
      }
      const list = summary.models.length ? summary.models : codexMaxUsageSummary(data.days, "", "", prices).models;
      const nextKey = JSON.stringify(list.map((m) => [m.key, m.model || "", m.provider || "", providerLabel(m.provider)]));
      if (!force && drawerRenderKey === nextKey) return;
      const captured = preserveDraft && drawerRenderKey ? captureDrawerState() : null;
      drawerHost.innerHTML = `<div class="cmu-drawer-mask" data-close-drawer>
        <div class="cmu-drawer" data-drawer-card>
          <div class="cmu-panel-h"><h3>${t("自定义单价 · USD / 百万 Token", "Custom rates · USD / 1M tokens")}</h3></div>
          <p class="cm-muted" style="margin:0 0 12px">${t("默认填入模型官方单价（不区分渠道），可直接修改；留空不估算，0 表示免费，仅保存在本机。", "Defaults to official model rates across providers and can be edited; blank = unpriced, 0 = free, stored locally.")}</p>
          <form data-rates>
            ${list.length ? `<div class="cm-table"><table><thead><tr><th>${t("模型 / 供应商", "Model / provider")}</th><th class="cmu-r">${t("输入", "Input")}</th><th class="cmu-r">${t("缓存", "Cached")}</th><th class="cmu-r">${t("输出", "Output")}</th></tr></thead><tbody>${list.map((m) => {
              const r = codexMaxResolveModelRate(prices, m.key, m.model) || {};
              return `<tr data-price-key="${e(m.key)}" data-price-model="${e(m.model || "")}"><td><strong>${e(m.model || t("未知模型", "Unknown model"))}</strong><br><small class="cm-muted">${e(providerLabel(m.provider))}</small></td>
                <td class="cmu-r"><input class="cmu-price-in cmu-num" type="number" min="0" step="any" data-rate="input" placeholder="—" aria-label="${e(`${m.model} ${m.provider} input`)}" value="${e(r.input ?? "")}"></td>
                <td class="cmu-r"><input class="cmu-price-in cmu-num" type="number" min="0" step="any" data-rate="cached" placeholder="—" aria-label="${e(`${m.model} ${m.provider} cached`)}" value="${e(r.cached ?? "")}"></td>
                <td class="cmu-r"><input class="cmu-price-in cmu-num" type="number" min="0" step="any" data-rate="output" placeholder="—" aria-label="${e(`${m.model} ${m.provider} output`)}" value="${e(r.output ?? "")}"></td></tr>`;
            }).join("")}</tbody></table></div>` : `<p class="cm-muted">${t("当前范围暂无模型记录", "No models in this range")}</p>`}
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:14px">
              <button type="button" class="cmu-btn" data-clear-rates>${t("恢复默认", "Reset defaults")}</button>
              <button type="submit" class="cmu-btn-primary">${t("保存并重算", "Save & recalculate")}</button>
            </div>
          </form>
        </div>
      </div>`;
      drawerRenderKey = nextKey;
      drawerHost.querySelectorAll("[data-close-drawer]").forEach((el) => el.addEventListener("click", (ev) => { if (ev.target === el) { drawerOpen = false; renderDrawer(summary); } }));
      drawerHost.querySelector("[data-clear-rates]")?.addEventListener("click", () => {
        try { ctx.storage.set("prices", {}); prices = {}; draw({ forceDrawer: true, preserveDrawerDraft: false }); } catch (err) { status.className = "cm-note"; status.textContent = String(err?.message || err); }
      });
      drawerHost.querySelector("[data-rates]")?.addEventListener("submit", (ev) => {
        ev.preventDefault();
        const next = { ...prices };
        for (const row of drawerHost.querySelectorAll("[data-price-key]")) {
          const rate = {};
          for (const input of row.querySelectorAll("input[data-rate]")) rate[input.dataset.rate] = input.value === "" ? null : Number(input.value);
          if (Object.values(rate).some((v) => v !== null && (!Number.isFinite(v) || v < 0))) return;
          const def = codexMaxDefaultModelRate(row.dataset.priceModel || "") || { input: null, cached: null, output: null };
          if (rate.input === def.input && rate.cached === def.cached && rate.output === def.output) delete next[row.dataset.priceKey];
          else next[row.dataset.priceKey] = rate;
        }
        try { ctx.storage.set("prices", next); prices = next; drawerOpen = false; draw(); }
        catch (err) { status.className = "cm-note"; status.textContent = String(err?.message || err); }
      });
      restoreDrawerState(captured);
    }

    function draw({ forceDrawer = false, preserveDrawerDraft = true } = {}) {
      if (!data) return;
      hideTip();
      const summary = codexMaxUsageSummary(data.days, provider, model, prices);
      const tokens = summary.input + summary.output;
      const cache = summary.cacheKnown && summary.input ? `${(summary.cached / summary.input * 100).toFixed(1)}%` : t("未知", "Unknown");
      const cost = summary.pricedTokens ? cash(summary.estimatedCost) : "—";
      const pricedPct = tokens ? `${(summary.pricedTokens / tokens * 100).toFixed(1)}%` : "0%";
      const reqRows = codexMaxUsageRequests(requests, periodInput.value, provider, model).map((r, idx) => ({ ...r, _k: reqKey(r, idx) }));
      const okReqs = reqRows.filter((r) => r.success), errReqs = reqRows.filter((r) => !r.success);
      const ttfts = okReqs.map((r) => r.firstTokenMs).filter(Number.isFinite).sort((a, b) => a - b);
      const p50Ttft = ttfts.length ? `${(ttfts[Math.floor(ttfts.length / 2)] / 1000).toFixed(2)}s` : "—";
      const filteredReqs = reqRows.filter((r) => reqFilter === "all" ? true : reqFilter === "err" ? !r.success : (Number(r.autoRetries) || 0) > 0);
      const selReq = reqRows.find((r) => r._k === selectedReqKey) || errReqs[0] || reqRows[0] || null;
      const maxModelTok = Math.max(1, ...summary.models.map((m) => m.input + m.output));
      const selDay = selectedDate ? summary.days.find((d) => d.date === selectedDate) : null;

      body.innerHTML = `<section class="cmu-kpis">
          <div class="cmu-kpi"><div class="cmu-kpi-k"><span>${t("累计 Token", "Total tokens")}</span><span class="cmu-pill">${t("本机", "Local")}</span></div><div class="cmu-kpi-v">${e(n(tokens))}</div><div class="cmu-kpi-s cmu-num">${t("输入", "In")} ${e(n(summary.input))} · ${t("输出", "Out")} ${e(n(summary.output))}</div></div>
          <div class="cmu-kpi"><div class="cmu-kpi-k"><span>${t("缓存命中率", "Cache hit")}</span>${summary.cacheKnown && summary.cached > 0 ? `<span style="color:var(--cm-ok);font-weight:600;font-size:11px">${t("节省", "Saved")}</span>` : ""}</div><div class="cmu-kpi-v" style="color:var(--cm-accent-2)">${e(cache)}</div><div class="cmu-kpi-s cmu-num">${summary.cacheKnown ? `${t("命中", "Hit")} ${e(n(summary.cached))}` : t("部分记录缺少缓存明细", "Cache breakdown unavailable")}</div></div>
          <div class="cmu-kpi"><div class="cmu-kpi-k"><span>${t("有效记录", "Usage records")}</span></div><div class="cmu-kpi-v">${e(n(summary.records))}</div><div class="cmu-kpi-s">${t("有可核验 Token，非完整请求数", "Verified token records, not all requests")}</div></div>
          <div class="cmu-kpi"><div class="cmu-kpi-k"><span>${t("样本健康度", "Sample health")}</span>${reqRows.length ? `<span class="cmu-pill ${errReqs.length ? "cmu-pill-err" : "cmu-pill-ok"}">${errReqs.length ? `${errReqs.length} ${t("失败", "failed")}` : t("稳定", "Healthy")}</span>` : `<span class="cmu-pill">${t("无样本", "None")}</span>`}</div><div class="cmu-kpi-v">${reqRows.length ? `${Math.round(okReqs.length / reqRows.length * 100)}%` : "—"}</div><div class="cmu-kpi-s cmu-num">${t("首字中位", "Median TTFT")} ${e(p50Ttft)} · ${reqRows.length} ${t("条样本", "samples")}</div></div>
          <div class="cmu-kpi" data-open-rates style="cursor:pointer"><div class="cmu-kpi-k"><span>${t("估算费用", "Estimated cost")}</span><span style="color:var(--cm-accent);font-size:11.5px;font-weight:500">${t("编辑", "Edit")}</span></div><div class="cmu-kpi-v">${e(cost)}</div><div class="cmu-kpi-s">${e(pricedPct)} ${t("已定价 · 非订阅账单", "priced · not billing")}</div></div>
        </section>
        ${selDay ? `<div class="cmu-spotlight"><div><strong>${e(selDay.date)}</strong> <span class="cmu-num" style="margin-left:8px">${t("共", "Total")} ${e(n(selDay.input + selDay.output))} (${t("输入", "In")} ${e(n(selDay.input))} / ${t("缓存", "Cache")} ${selDay.cacheKnown && selDay.input ? `${(selDay.cached / selDay.input * 100).toFixed(1)}%` : "—"} / ${t("输出", "Out")} ${e(n(selDay.output))} / ${selDay.records} ${t("条", "rec")})</span></div><div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">${selDay.items.slice(0, 3).map((it) => `<span class="cmu-pill">${e(it.model || "?")} ${e(n(it.input + it.output))}</span>`).join("")}<button type="button" class="cmu-btn-ghost" data-clear-day>${t("取消选中", "Clear")}</button></div></div>` : ""}
        <div class="cmu-bento">
          <section class="cmu-panel cmu-span-7">
            <div class="cmu-panel-h"><h3>${t("每日 Token 趋势与日均基线", "Daily token trend")}</h3><div class="cmu-seg"><button type="button" data-chart-mode="stack" aria-selected="${chartMode === "stack"}">${t("堆叠", "Stack")}</button><button type="button" data-chart-mode="total" aria-selected="${chartMode === "total"}">${t("总量", "Total")}</button></div></div>
            ${renderTrendSvg(summary.days)}
          </section>
          <section class="cmu-panel cmu-span-5">
            <div class="cmu-panel-h"><h3>${t("模型矩阵（点击联动筛选）", "Models (click to filter)")}</h3><button type="button" class="cmu-btn-ghost" data-open-rates>${t("单价设置", "Rates")}</button></div>
            ${summary.models.length ? `<div class="cm-table" style="max-height:226px;overflow:auto"><table><thead><tr><th>${t("模型", "Model")}</th><th class="cmu-r">${t("用量", "Tokens")}</th><th class="cmu-r">${t("缓存", "Cache")}</th><th class="cmu-r">${t("估价", "Cost")}</th></tr></thead><tbody>${summary.models.map((m) => {
              const tok = m.input + m.output, pct = Math.max(2, Math.round(tok / maxModelTok * 100));
              const sel = model && model === m.model ? "cmu-row-sel" : "";
              return `<tr class="${sel}" data-click data-toggle-model="${e(m.model)}"><td><div style="display:flex;align-items:baseline;gap:6px;flex-wrap:wrap"><strong>${e(m.model || t("未知模型", "Unknown"))}</strong><small class="cm-muted">${e(providerLabel(m.provider))}</small></div><div class="cmu-bar-track"><i style="width:${pct}%"></i></div></td><td class="cmu-r cmu-num">${e(n(tok))}</td><td class="cmu-r cmu-num">${m.cacheKnown && m.input ? `${(m.cached / m.input * 100).toFixed(0)}%` : "—"}</td><td class="cmu-r cmu-num">${m.pricedTokens ? e(cash(m.cost)) : "—"}</td></tr>`;
            }).join("")}</tbody></table></div>` : `<p class="cm-muted">${t("此范围暂无模型记录", "No model usage in this range")}</p>`}
          </section>
          <section class="cmu-panel cmu-span-5">
            <div class="cmu-panel-h"><h3>${t("活跃热力日历", "Activity heatmap")}</h3><span class="cm-muted">${summary.days.filter((d) => d.records > 0).length} / ${summary.days.length} ${t("天活跃", "active days")}</span></div>
            ${renderCalendar(summary.days, tokens)}
          </section>
          <section class="cmu-panel cmu-span-7">
            <div class="cmu-panel-h"><h3>${t("最近请求心电图与异常快检", "Recent requests & diagnostics")}</h3><div class="cmu-seg"><button type="button" data-req-filter="all" aria-selected="${reqFilter === "all"}">${t("全部", "All")}</button><button type="button" data-req-filter="err" aria-selected="${reqFilter === "err"}">${t("仅失败", "Failed")} ${errReqs.length}</button><button type="button" data-req-filter="retry" aria-selected="${reqFilter === "retry"}">${t("含重试", "Retried")}</button></div></div>
            ${requestError ? `<p class="cm-note">${e(requestError)}</p>` : ""}
            ${reqRows.length ? `<div class="cmu-hb">${reqRows.slice().reverse().map((r) => `<button type="button" class="cmu-hb-bar ${!r.success ? "cmu-hb-err" : (Number(r.autoRetries) || 0) > 0 ? "cmu-hb-retry" : "cmu-hb-ok"}${selReq && selReq._k === r._k ? " sel" : ""}" data-pick-req="${e(r._k)}" aria-label="${e(r.upstreamModel || r.model || "?")} ${r.success ? t("成功", "OK") : t("失败", "Failed")}"></button>`).join("")}</div>
              <div class="cmu-req-split">
                <div class="cmu-req-list"><table><tbody>${filteredReqs.length ? filteredReqs.map((r) => `<tr data-click data-pick-req="${e(r._k)}" class="${selReq && selReq._k === r._k ? "cmu-row-sel" : ""}"><td class="cmu-num cm-muted">${e(fmtDateTime(r.timestampMs).slice(6))}</td><td><strong>${e(r.upstreamModel || r.model || "—")}</strong></td><td><span class="cmu-pill ${r.success ? "cmu-pill-ok" : "cmu-pill-err"}">${e(r.statusCode ?? (r.success ? "OK" : "ERR"))}</span></td><td class="cmu-r cmu-num">${Number.isFinite(r.durationMs) ? `${(r.durationMs / 1000).toFixed(1)}s` : "—"}</td></tr>`).join("") : `<tr><td colspan="4" class="cm-muted" style="text-align:center;padding:24px">${t("当前筛选下无匹配请求", "No matching requests")}</td></tr>`}</tbody></table></div>
                <div class="cmu-req-detail">${selReq ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px"><strong>${e(selReq.upstreamModel || selReq.model || "—")}</strong><span class="cmu-pill ${selReq.success ? "cmu-pill-ok" : "cmu-pill-err"}">${selReq.success ? t("成功", "OK") : t("失败", "Error")} ${e(selReq.statusCode ?? "")}</span></div><div class="cm-muted cmu-num" style="margin-bottom:6px">${e(fmtDateTime(selReq.timestampMs))} · ${e(providerLabel(selReq.relayId))}</div><div class="cmu-num" style="font-size:11.5px">${t("总耗时", "Duration")} ${Number.isFinite(selReq.durationMs) ? `${(selReq.durationMs / 1000).toFixed(2)}s` : "—"} · ${t("首字", "TTFT")} ${Number.isFinite(selReq.firstTokenMs) ? `${(selReq.firstTokenMs / 1000).toFixed(2)}s` : "—"} · ${t("重试", "Retries")} ${Number(selReq.autoRetries) || 0}</div>${selReq.error ? `<div class="cmu-err-box cmu-mono">${e(selReq.error)}</div>` : `<p class="cm-muted" style="margin-top:10px">${t("最近捕获的最多 100 条本机请求样本，不与上方 Token 重复相加。", "Latest up to 100 local requests; not added to token totals.")}</p>`}` : ""}</div>
              </div>` : `<p class="cm-muted" style="padding:18px 0">${t("暂无本机捕获的最近请求日志（最多保留最近 100 条样本）", "No recent captured local requests (keeps up to 100 samples)")}</p>`}
          </section>
          <section class="cmu-panel cmu-span-12">
            <div class="cmu-panel-h"><h3>${t("按日明细", "Daily breakdown")}</h3><span class="cm-muted">${t("本机记录 · 含已记录的子任务 · 点击行联动高亮", "Local records · includes recorded subagents · click row to inspect")}</span></div>
            <div class="cm-table" style="max-height:240px;overflow:auto"><table><thead><tr><th>${t("日期", "Date")}</th><th class="cmu-r">${t("输入", "Input")}</th><th class="cmu-r">${t("缓存命中", "Cache hit")}</th><th class="cmu-r">${t("输出", "Output")}</th><th class="cmu-r">${t("记录", "Records")}</th><th class="cmu-r">${t("估算费用", "Est. cost")}</th></tr></thead><tbody>${summary.days.slice().reverse().map((d) => `<tr data-click data-pick-day="${e(d.date)}" class="${selectedDate === d.date ? "cmu-row-sel" : ""}"><td class="cmu-num"><strong>${e(d.date)}</strong></td><td class="cmu-r cmu-num">${e(n(d.input))}</td><td class="cmu-r cmu-num">${d.cacheKnown && d.input ? `${(d.cached / d.input * 100).toFixed(1)}%` : "—"}</td><td class="cmu-r cmu-num">${e(n(d.output))}</td><td class="cmu-r cmu-num">${e(n(d.records))}</td><td class="cmu-r cmu-num">${d.cost > 0 ? e(cash(d.cost)) : "—"}</td></tr>`).join("")}</tbody></table></div>
          </section>
        </div>`;

      // Bind body interactions
      body.querySelectorAll("[data-open-rates]").forEach((el) => el.addEventListener("click", () => {
        const wasOpen = drawerOpen;
        drawerOpen = true;
        renderDrawer(summary, { force: !wasOpen, preserveDraft: wasOpen });
      }));
      body.querySelectorAll("[data-chart-mode]").forEach((el) => el.addEventListener("click", () => { chartMode = el.dataset.chartMode; draw(); }));
      body.querySelectorAll("[data-clear-day]").forEach((el) => el.addEventListener("click", () => { selectedDate = ""; draw(); }));
      body.querySelectorAll("[data-pick-day]").forEach((el) => el.addEventListener("click", () => { const d = el.dataset.pickDay; selectedDate = selectedDate === d ? "" : d; draw(); }));
      body.querySelectorAll("[data-toggle-model]").forEach((el) => el.addEventListener("click", () => {
        const m = el.dataset.toggleModel;
        model = model === m ? "" : m;
        modelSel.value = model;
        draw();
      }));
      body.querySelectorAll("[data-req-filter]").forEach((el) => el.addEventListener("click", () => { reqFilter = el.dataset.reqFilter; draw(); }));
      body.querySelectorAll("[data-pick-req]").forEach((el) => el.addEventListener("click", () => { hideTip(); selectedReqKey = el.dataset.pickReq; draw(); }));

      const dayMap = new Map(summary.days.map((d) => [d.date, d]));
      const bindDayNodes = (sel, attr) => body.querySelectorAll(sel).forEach((el) => {
        const ds = el.getAttribute(attr), d = dayMap.get(ds);
        el.addEventListener("click", () => { hideTip(); selectedDate = selectedDate === ds ? "" : ds; draw(); });
        el.addEventListener("mouseenter", (ev) => {
          const tot = d ? d.input + d.output : 0, cached = d && d.cacheKnown ? d.cached : 0;
          showTip(ev, `<strong>${e(ds)}</strong><div class="cmu-tip-row"><span>${t("总计", "Total")}</span><span class="cmu-num">${e(n(tot))}</span></div><div class="cmu-tip-row"><span>${t("输入", "Input")}</span><span class="cmu-num">${e(n(d ? d.input : 0))}</span></div><div class="cmu-tip-row"><span>${t("缓存", "Cached")}</span><span class="cmu-num">${d && d.cacheKnown ? e(n(cached)) : "—"}</span></div><div class="cmu-tip-row"><span>${t("输出", "Output")}</span><span class="cmu-num">${e(n(d ? d.output : 0))}</span></div>`);
        });
        el.addEventListener("mousemove", moveTip);
        el.addEventListener("mouseleave", hideTip);
      });
      bindDayNodes("[data-chart-day]", "data-chart-day");
      bindDayNodes("[data-heat-day]", "data-heat-day");

      const reqMap = new Map(reqRows.map((r) => [r._k, r]));
      body.querySelectorAll(".cmu-hb-bar").forEach((el) => {
        const r = reqMap.get(el.dataset.pickReq); if (!r) return;
        el.addEventListener("mouseenter", (ev) => showTip(ev, `<strong>${e(r.upstreamModel || r.model || "—")} · ${e(r.statusCode ?? "")}</strong><div class="cmu-tip-row"><span>${t("时间", "Time")}</span><span>${e(fmtDateTime(r.timestampMs))}</span></div><div class="cmu-tip-row"><span>${t("耗时", "Duration")}</span><span>${Number.isFinite(r.durationMs) ? `${(r.durationMs / 1000).toFixed(2)}s` : "—"}</span></div>`));
        el.addEventListener("mousemove", moveTip);
        el.addEventListener("mouseleave", hideTip);
      });
      renderDrawer(summary, { force: forceDrawer, preserveDraft: preserveDrawerDraft });
    }

    async function refresh(continuation = false) {
      if (disposed) return;
      if (!continuation) countRetries = 0;
      clearTimeout(timer); const id = ++seq; root.querySelector("[data-refresh]").disabled = true;
      const period = periodInput.value;
      if (!data) { status.className = "cm-muted"; status.textContent = t("正在读取本机用量…", "Reading local usage…"); }
      try {
        // 续读索引时只问进度，最近请求已在打开面板/手动刷新时读取。
        const [usage, log] = await Promise.allSettled([
          ctx.call("/usage/history", { period, tokenSnapshot: true, dashboard: true }),
          continuation ? null : ctx.call("/request-log/recent", { limit: 100 }),
        ]);
        if (disposed || id !== seq) return;
        if (usage.status !== "fulfilled") throw usage.reason;
        const fresh = usage.value;
        if (fresh.status === "failed" || fresh.status === "unavailable") {
          if (fresh.status === "unavailable") codexMaxUsageSettled.clear();
          throw Error(fresh.message || t("请先在 codex-max 设置的拓展权限中开启「本机用量历史」", "Enable local usage history in codex-max extension permissions"));
        }
        const scan = fresh.scan || {};
        const busy = Boolean(scan.processing || scan.pendingFiles > 0);
        if (!continuation) {
          requests = log.status === "fulfilled" ? (log.value?.entries || []) : [];
          requestError = log.status === "rejected" ? String(log.reason?.message || log.reason) : "";
        }
        // 后台可能正与证据采集器交错写入。短暂缺少计数依据时不覆盖上次统计，也不显示零消费。
        if (scan.countCacheAvailable === false && !scan.processing && !scan.pendingFiles) {
          if (countRetries++ >= 2) throw Error(t("暂时无法核验用量，请稍后刷新。", "Usage could not be verified. Refresh later."));
          status.className = "cm-muted";
          status.textContent = t("正在核验本机用量…", "Verifying local usage…");
          timer = setTimeout(() => refresh(true), 500 * countRetries);
          return;
        }
        if (!busy) codexMaxUsageSettled.set(period, { days: fresh.days, providerNames: fresh.providerNames });
        const held = busy ? codexMaxUsageSettled.get(period) : null;
        if (!held && busy && (scan.countCacheAvailable === false ||
            (scan.ready === false && !fresh.days?.length))) {
          status.className = "cm-muted";
          status.textContent = t("正在读取本机用量…", "Reading local usage…");
          const stalled = !scan.processing && scan.bytesRead === 0 && scan.errors > 0;
          timer = setTimeout(() => refresh(true), stalled ? 5000 : 350);
          return;
        }
        const reuseView = continuation && held && data === held;
        data = held || fresh;
        const all = codexMaxUsageSummary(data.days);
        const providers = [...new Set(all.models.map((m) => m.provider).filter(Boolean))];
        const models = [...new Set(all.models.map((m) => m.model).filter(Boolean))];
        if (!providers.includes(provider)) provider = "";
        if (!models.includes(model)) model = "";
        optionList(providerSel, providers.map((k) => [k, data.providerNames?.[k] || k]), provider, t("全部供应商", "All providers"));
        optionList(modelSel, models.map((k) => [k, k]), model, t("全部模型", "All models"));
        const indexed = scan.indexedFiles ?? 0, discovered = scan.discoveredFiles ?? 0;
        const pct = discovered > 0 ? Math.max(4, Math.min(100, Math.round(indexed / discovered * 100))) : 10;
        // 索引读完但 complete 仍为 false：有记录没法核验而没计入。这时不该再显示成「还没读完」。
        const leftOut = [
          scan.uncertainCountEvents > 0 && `${scan.uncertainCountEvents} ${t("条未计入", "records left out")}`,
          scan.errors > 0 && `${scan.errors} ${t("个文件未读完", "files unread")}`,
          scan.malformedRecords > 0 && `${scan.malformedRecords} ${t("条记录损坏", "malformed records")}`,
        ].filter(Boolean).join(" · ");
        const progress = discovered ? ` ${indexed}/${discovered}` : "…";
        const [pillLabel, pillTitle] = busy
          ? held
            ? [`${t("更新中", "Updating")}${progress}`, t("正在更新，先显示上次读完的结果", "Updating; showing the last finished result")]
            : [`${t("索引中", "Indexing")}${progress}`, `${t("部分数据，索引进度", "Partial data, indexing")} ${indexed}/${discovered} · ${t("不代表全部消费", "not all usage")}`]
          : fresh.complete
            ? [`${t("索引完整", "Indexed")}${discovered ? ` (${indexed}/${discovered})` : ""}`, t("本机用量已更新", "Local usage updated")]
            : leftOut
              ? [`${t("已完成", "Done")} · ${leftOut}`, `${t("索引已读完", "Indexing finished")} (${indexed}/${discovered})${t("；全部历史里无法核验的记录没有计入合计", "; records that could not be verified are left out of the totals")}`]
              : [t("部分数据", "Partial"), t("索引已读完，但结果不完整，不代表全部消费", "Indexing finished but the result is incomplete")];
        if (indexPill?.style) {
          indexPill.style.display = "inline-flex";
          indexPill.className = `cmu-pill ${!busy && fresh.complete ? "cmu-pill-ok" : "cmu-pill-warn"}`;
          indexPill.innerHTML = `<span class="cmu-dot"></span>${pillLabel}${busy ? ` <span class="cmu-mini-prog"><i style="width:${pct}%"></i></span>` : ""}`;
          indexPill.title = pillTitle;
        }
        status.className = "cmu-sr";
        status.textContent = pillTitle;
        if (!reuseView) draw();
        // processing 只表示当前批次在运行，批次间立即续扫未完成文件，停滞异常时退回慢轮询。
        if (busy && !disposed) {
          const stalled = !scan.processing && scan.bytesRead === 0 && scan.errors > 0;
          timer = setTimeout(() => refresh(true), stalled ? 5000 : scan.processing ? 750 : 180);
        }
      } catch (error) {
        if (!disposed && id === seq) {
          if (indexPill?.style) indexPill.style.display = "none";
          data = null;
          drawerOpen = false;
          renderDrawer();
          hideTip();
          status.className = "cm-note"; status.textContent = String(error?.message || error); body.textContent = "";
        }
      } finally {
        if (!disposed && id === seq) root.querySelector("[data-refresh]").disabled = false;
      }
    }

    function refreshQuota() {
      return ctx.call("/usage/rate-limits", {}).then((result) => {
        if (disposed) return;
        const limits = result.rateLimitsByLimitId ? Object.values(result.rateLimitsByLimitId) : [result.rateLimits];
        const windows = limits.filter(Boolean).flatMap((limit) => [limit.primary, limit.secondary].filter(Boolean).map((w) => ({ name: limit.limitName || limit.planType || "Codex", ...w })));
        if (windows.length) {
          const brief = windows.slice(0, 2).map((w) => `${Number.isFinite(w.windowDurationMins) ? fmtWin(w.windowDurationMins) : w.name} ${Number.isFinite(w.usedPercent) ? `${w.usedPercent.toFixed(0)}%` : "—"}`).join(" · ");
          quotaState = { kind: "ok", label: `${t("官方额度", "Allowance")} ${brief}`, detail: t("点击展开官方额度窗口与重置时间", "Click to view official allowance windows"), windows };
        } else {
          quotaState = { kind: "muted", label: t("无官方额度", "No allowance"), detail: t("官方未返回可用额度；本机 Token 统计独立显示。", "No official allowance returned; local token usage is shown separately."), windows: [] };
        }
        renderQuota();
      }).catch(() => {
        if (disposed) return;
        quotaState = { kind: "muted", label: t("官方额度不可用", "Allowance unavailable"), detail: t("官方额度不可用：当前账号认证或接入方式不支持读取。本机 Token 与单价估算可继续使用。", "Official allowance unavailable for this authentication or provider. Local tokens and rate estimates remain available."), windows: [] };
        renderQuota();
      });
    }

    root.querySelectorAll("[data-set-period]").forEach((btn) => btn.addEventListener("click", () => {
      const next = btn.dataset.setPeriod;
      if (periodInput.value === next) return;
      periodInput.value = next;
      data = null;
      body.textContent = "";
      if (indexPill?.style) indexPill.style.display = "none";
      selectedDate = "";
      root.querySelectorAll("[data-set-period]").forEach((b) => b.setAttribute?.("aria-selected", String(b.dataset.setPeriod === next)));
      void refresh();
    }));
    root.querySelector("[data-refresh]").addEventListener("click", () => { void refresh(); void refreshQuota(); });
    root.querySelector("[data-open-rates]").addEventListener("click", () => {
      if (!data) return;
      const wasOpen = drawerOpen;
      drawerOpen = true;
      renderDrawer(codexMaxUsageSummary(data.days, provider, model, prices), { force: !wasOpen, preserveDraft: wasOpen });
    });
    quotaBtn?.addEventListener("click", () => { quotaOpen = !quotaOpen; renderQuota(); });
    providerSel.addEventListener("change", (ev) => { provider = ev.target.value; draw(); });
    modelSel.addEventListener("change", (ev) => { model = ev.target.value; draw(); });
    const onKey = (ev) => { if (ev.key === "Escape" && drawerOpen) { drawerOpen = false; if (data) renderDrawer(codexMaxUsageSummary(data.days, provider, model, prices)); } };
    document.addEventListener?.("keydown", onKey);
    renderQuota();
    void refreshQuota();
    void refresh();
    return () => { disposed = true; seq++; clearTimeout(timer); document.removeEventListener?.("keydown", onKey); root.remove(); };
  }
