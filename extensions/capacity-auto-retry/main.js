const capacityAutoRetryChipId = "codex-plus-capacity-auto-retry";
const capacityAutoRetryIdlePollMs = 2000;
const capacityAutoRetryWaitingPollMs = 1000;
const capacityAutoRetryAbsenceTicksBeforeReset = 3;
const capacityAutoRetryMinIntervalMs = 1000;
const capacityAutoRetryDefaultIntervalSeconds = 0;
const capacityAutoRetryIntervalCeilingSeconds = 600;
const capacityAutoRetryDefaultMaxAttempts = 15;
const capacityAutoRetryMaxAttemptsCeiling = 200;
const capacityAutoRetryCountdownPattern = /(?:\d+\s*(?:秒|s|S)\s*后\s*(?:重试|再试)|Retry\s+in\s+\d+\s*s)/;
const capacityAutoRetryLabelPattern = /^(?:重试|再试一次|重新尝试|Retry|Try again)$/;
const capacityAutoRetryErrorPattern = /(?:selected\s+model\s+is\s+at\s+capacity|模型容量不足|模型已满|当前模型.{0,12}(?:容量不足|负载过高|繁忙)|model.{0,40}at capacity)/i;
const capacityAutoRetrySessionAttributes = [
  "data-above-composer-conversation-id",
  "data-conversation-id",
  "data-thread-id",
];

codexPlus.extension((ctx) => {
  // 仅保存仍有容量错误的会话。计时器和浮标始终只有一份。
  const runs = new Map();
  let activeSession = "";
  const state = { timer: null, disposed: false };
  resetRun();

  let chip = null;
  let chipText = null;
  let resumeButton = null;
  let stopButton = null;
  let debugApi = null;

  function configNumber(key, fallback, minimum, maximum) {
    const raw = Number(ctx.config?.[key]);
    if (!Number.isFinite(raw)) return fallback;
    return Math.min(maximum, Math.max(minimum, Math.round(raw)));
  }

  function intervalSeconds() {
    return configNumber(
      "intervalSeconds",
      capacityAutoRetryDefaultIntervalSeconds,
      0,
      capacityAutoRetryIntervalCeilingSeconds,
    );
  }

  function maxAttempts() {
    return configNumber(
      "maxAttempts",
      capacityAutoRetryDefaultMaxAttempts,
      1,
      capacityAutoRetryMaxAttemptsCeiling,
    );
  }

  function waitMs() {
    return Math.max(capacityAutoRetryMinIntervalMs, intervalSeconds() * 1000);
  }

  function visibleElement(node) {
    if (!node?.isConnected || node.hidden || node.getAttribute("aria-hidden") === "true") return false;
    const box = node.getBoundingClientRect?.();
    if (!box) return true;
    return box.width > 0 && box.height > 0;
  }

  function bannerSessionId(aside) {
    const marker = aside.closest(capacityAutoRetrySessionAttributes.map((name) => `[${name}]`).join(","));
    if (!marker) return "";
    for (const name of capacityAutoRetrySessionAttributes) {
      const value = marker.getAttribute(name);
      if (value) return value.trim().replace(/^local:/i, "");
    }
    return "";
  }

  function currentSession() {
    return String(ctx.currentSessionId?.() || "").trim().replace(/^local:/i, "");
  }

  function findBanner(sessionId = currentSession()) {
    const roots = [];
    const main = document.querySelector("main");
    if (main) roots.push(main);
    roots.push(document.body);
    if (!sessionId) return null;
    let latest = null;
    for (const root of roots) {
      if (!root) continue;
      const asides = root.querySelectorAll("aside");
      for (let index = asides.length - 1; index >= 0; index -= 1) {
        const aside = asides[index];
        if (aside.closest?.('[role="dialog"], [role="menu"], [aria-modal="true"]')) continue;
        if (!visibleElement(aside)) continue;
        if (bannerSessionId(aside) !== sessionId) continue;
        latest = aside;
        break;
      }
      if (latest) break;
    }
    if (!latest || !capacityAutoRetryErrorPattern.test(latest.textContent || "")) return null;
    const button = Array.from(latest.querySelectorAll("button"))
      .find((node) => visibleElement(node) && capacityAutoRetryLabelPattern.test((node.textContent || "").trim()));
    return button ? { aside: latest, button } : null;
  }

  function nativeCountdownRunning(aside) {
    return capacityAutoRetryCountdownPattern.test(aside.textContent || "");
  }

  function selectSession(id) {
    if (id === activeSession) return;
    if (activeSession && (state.attempts || state.userPaused)) {
      const { timer, disposed, ...run } = state;
      runs.set(activeSession, run);
    }
    activeSession = id;
    resetRun();
    if (runs.has(id)) {
      Object.assign(state, runs.get(id));
      runs.delete(id);
    }
    if (chip) chip.style.display = "none";
  }

  function resetAll() {
    runs.clear();
    activeSession = "";
    resetRun();
    if (chip) chip.style.display = "none";
  }

  function resetRun() {
    state.absenceTicks = 0;
    state.attempts = 0;
    state.nextAttemptAt = 0;
    state.nativeCountdown = false;
    state.exhausted = false;
    state.userPaused = false;
  }

  function ensureChip() {
    if (chip) return chip;
    if (!document.body) return null;
    chip = document.createElement("div");
    chip.id = capacityAutoRetryChipId;
    chip.setAttribute("data-codex-plus-ext", "capacity-auto-retry");
    chip.setAttribute("role", "status");
    chip.style.cssText = [
      "position:fixed",
      "z-index:2147483600",
      "inset-inline-end:24px",
      "bottom:148px",
      "display:none",
      "align-items:center",
      "gap:8px",
      "max-width:min(60vw,420px)",
      "padding:6px 10px",
      "border:1px solid color-mix(in srgb,currentColor 22%,transparent)",
      "border-radius:999px",
      "background:color-mix(in srgb,var(--color-token-bg-primary,#202020) 92%,transparent)",
      "color:var(--color-token-text-secondary,rgba(210,210,220,.9))",
      "font:12px/16px ui-sans-serif,system-ui,-apple-system,'PingFang SC',sans-serif",
      "box-shadow:0 4px 16px rgba(0,0,0,.28)",
      "user-select:none",
    ].join(";");

    chipText = document.createElement("span");
    chipText.setAttribute("data-codex-plus-capacity-retry-text", "true");

    resumeButton = document.createElement("button");
    resumeButton.type = "button";
    resumeButton.setAttribute("data-codex-plus-capacity-retry-resume", "true");
    resumeButton.textContent = "继续";
    resumeButton.style.cssText =
      "display:none;cursor:pointer;color:inherit;background:transparent;border:0;font:inherit;text-decoration:underline;padding:0";
    resumeButton.addEventListener("click", handleResume);

    stopButton = document.createElement("button");
    stopButton.type = "button";
    stopButton.setAttribute("data-codex-plus-capacity-retry-stop", "true");
    stopButton.textContent = "停止";
    stopButton.style.cssText =
      "display:none;cursor:pointer;color:inherit;background:transparent;border:0;font:inherit;text-decoration:underline;padding:0";
    stopButton.addEventListener("click", handleStop);

    chip.appendChild(chipText);
    chip.appendChild(resumeButton);
    chip.appendChild(stopButton);
    document.body.appendChild(chip);
    return chip;
  }

  function handleResume() {
    if (state.disposed || !activeSession || currentSession() !== activeSession) return;
    state.userPaused = false;
    state.exhausted = false;
    state.attempts = 0;
    state.nextAttemptAt = 0;
    tick();
  }

  function handleStop() {
    if (state.disposed || !activeSession || currentSession() !== activeSession) return;
    state.userPaused = true;
    state.nextAttemptAt = 0;
    renderChip("paused");
  }

  function renderChip(mode, detail) {
    const node = ensureChip();
    if (!node) return;
    if (!mode) {
      node.style.display = "none";
      return;
    }
    if (!chipText || !resumeButton || !stopButton) {
      node.style.display = "inline-flex";
      return;
    }
    const maximum = maxAttempts();
    const remaining =
      state.nextAttemptAt > Date.now()
        ? Math.max(0, Math.ceil((state.nextAttemptAt - Date.now()) / 1000))
        : 0;
    let label;
    if (mode === "paused") {
      label = `自动重试已暂停（已试 ${state.attempts}/${maximum} 次）`;
    } else if (mode === "exhausted") {
      label = `自动重试已达上限 ${maximum} 次`;
    } else if (mode === "waiting") {
      label =
        `模型容量不足 · 自动重试第 ${Math.min(state.attempts + 1, maximum)}/${maximum} 次` +
        `${remaining > 0 ? ` · ${remaining} 秒后` : ""}` +
        `${state.nativeCountdown ? " · 已接管原生倒计时" : ""}`;
    } else {
      label = detail || "模型容量不足 · 自动重试中";
    }
    chipText.textContent = label;
    resumeButton.style.display = mode === "paused" || mode === "exhausted" ? "inline" : "none";
    stopButton.style.display = mode === "paused" || mode === "exhausted" ? "none" : "inline";
    node.style.display = "inline-flex";
  }

  function clearTimer() {
    if (state.timer === null) return;
    window.clearTimeout(state.timer);
    state.timer = null;
  }

  function schedule(delayMs) {
    if (state.disposed) return;
    clearTimer();
    state.timer = window.setTimeout(() => {
      state.timer = null;
      tick();
    }, Math.max(200, delayMs));
  }

  function tick() {
    if (state.disposed) return;
    clearTimer();
    if (ctx.enhancementsEnabled === false) {
      resetAll();
      return;
    }
    selectSession(currentSession());
    const banner = findBanner(activeSession);
    if (!banner) {
      state.absenceTicks += 1;
      if (state.absenceTicks >= capacityAutoRetryAbsenceTicksBeforeReset) {
        resetRun();
        renderChip("");
      }
      schedule(capacityAutoRetryIdlePollMs);
      return;
    }

    state.absenceTicks = 0;
    state.nativeCountdown = nativeCountdownRunning(banner.aside);
    if (state.userPaused) {
      renderChip("paused");
      schedule(capacityAutoRetryIdlePollMs);
      return;
    }
    if (state.exhausted) {
      renderChip("exhausted");
      schedule(capacityAutoRetryIdlePollMs * 2);
      return;
    }
    if (banner.button.disabled) {
      renderChip("waiting");
      schedule(capacityAutoRetryIdlePollMs);
      return;
    }

    const maximum = maxAttempts();
    if (state.attempts >= maximum) {
      state.exhausted = true;
      try {
        ctx.toast(`自动重试已达上限 ${maximum} 次，仍未抢到模型容量；可点浮标上的「继续」再试。`, {
          type: "warn",
        });
      } catch {}
      renderChip("exhausted");
      schedule(capacityAutoRetryIdlePollMs * 2);
      return;
    }

    const now = Date.now();
    if (now < state.nextAttemptAt) {
      renderChip("waiting");
      schedule(Math.min(capacityAutoRetryWaitingPollMs, state.nextAttemptAt - now));
      return;
    }
    try {
      banner.button.click();
    } catch {}
    state.attempts += 1;
    state.nextAttemptAt = Date.now() + waitMs();
    renderChip("waiting");
    schedule(capacityAutoRetryWaitingPollMs);
  }

  function sync() {
    if (state.disposed) return;
    if (ctx.enhancementsEnabled === false) {
      clearTimer();
      resetAll();
      return;
    }
    if (state.timer !== null) return;
    schedule(capacityAutoRetryIdlePollMs);
  }

  debugApi = {
    state,
    tick,
    sync,
    find: findBanner,
    intervalSeconds,
    maxAttempts,
    waitMs,
  };

  ctx.on("settings/changed", sync);
  ctx.on("settings/loaded", sync);
  ctx.effect(() => {
    window.__codexPlusCapacityAutoRetry = debugApi;
    sync();
    return () => {
      if (state.disposed) return;
      state.disposed = true;
      clearTimer();
      resetAll();
      resumeButton?.removeEventListener("click", handleResume);
      stopButton?.removeEventListener("click", handleStop);
      chip?.remove();
      chip = null;
      chipText = null;
      resumeButton = null;
      stopButton = null;
      if (window.__codexPlusCapacityAutoRetry === debugApi) {
        delete window.__codexPlusCapacityAutoRetry;
      }
      debugApi = null;
    };
  });
});
