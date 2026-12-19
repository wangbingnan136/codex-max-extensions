/// <reference path="../../types/codex-plus-extensions.d.ts" />
// 角落计划便签：将原生 update_plan 悬浮待办搬到右上角「更改」卡片下方（无更改卡时退回对话区右上角浮层），
// 不挡聊天记录和输入框；停用或拿不到计划数据时自动恢复原生显示。

const EXT_ID = "plan-corner-note";
const EXT_ATTR = "data-codex-plus-ext";
const STYLE_ID = "codex-plus-ext-plan-corner-note-style";
const CARD_ATTR = "data-codex-plus-plan-corner-card";
const NATIVE_HIDDEN_ATTR = "data-codex-plus-plan-native-hidden";
const STORAGE_EXPANDED_KEY = "expanded";
const STORAGE_POSITION_KEY = "position";
const DRAG_THRESHOLD_PX = 5;
const DEFAULT_CARD_WIDTH = 300;
const VIEWPORT_MARGIN_PX = 8;

const STEP_STATUS_SET = new Set(["completed", "in_progress", "pending"]);

function normalizeStepStatus(raw) {
  const value = String(raw || "").trim().toLowerCase().replace(/-/g, "_");
  if (STEP_STATUS_SET.has(value)) return value;
  if (value === "done" || value === "complete" || value === "finished") return "completed";
  if (value === "running" || value === "inprogress" || value === "active") return "in_progress";
  return "pending";
}

function normalizePlanStep(raw) {
  if (!raw || typeof raw !== "object") return null;
  const text = String(raw.step ?? raw.title ?? raw.text ?? raw.label ?? "").trim();
  if (!text) return null;
  return {
    step: text,
    status: normalizeStepStatus(raw.status),
  };
}

// 宿主返回裸会话 ID，输入框和 React 有时带 local: 前缀。新建页的临时 ID 不属于对话。
function normalizeSessionId(value) {
  const id = String(value || "").trim().replace(/^local:/i, "");
  return /^client-new-thread:/i.test(id) ? "" : id;
}

function normalizePlanSnapshot(raw, meta = {}) {
  const rawSteps = Array.isArray(raw?.plan)
    ? raw.plan
    : Array.isArray(raw?.steps)
      ? raw.steps
      : Array.isArray(raw)
        ? raw
        : [];
  const steps = rawSteps.map(normalizePlanStep).filter(Boolean);
  if (!steps.length) return null;

  const doneCount = steps.filter((s) => s.status === "completed").length;
  const total = steps.length;
  const inProgressIndex = steps.findIndex((s) => s.status === "in_progress");
  const allDone = doneCount === total;
  const explanation = typeof raw?.explanation === "string" && raw.explanation.trim()
    ? raw.explanation.trim()
    : "";
  const sessionId = normalizeSessionId(meta.sessionId);
  const turnId = String(meta.turnId || "").trim();
  const isTurnInProgress = Boolean(meta.isTurnInProgress);
  const isTurnCancelled = Boolean(meta.isTurnCancelled);

  const stepDigest = steps.map((s) => `${s.status}:${s.step}`).join("\n");
  const textDigest = steps.map((s) => s.step).join("\n");

  return {
    sessionId,
    turnId,
    explanation,
    steps,
    doneCount,
    total,
    allDone,
    inProgressIndex,
    inProgressStep: inProgressIndex >= 0 ? steps[inProgressIndex] : null,
    pct: Math.round((doneCount / total) * 100),
    isTurnInProgress,
    isTurnCancelled,
    signature: `${sessionId}|${turnId}|${isTurnInProgress ? 1 : 0}|${isTurnCancelled ? 1 : 0}|${explanation}|${stepDigest}`,
    dismissKey: `${sessionId}|${turnId}|${textDigest}`,
  };
}

function shouldShowPlanSnapshot(snapshot, config, dismissedKeys) {
  if (!snapshot || !snapshot.steps.length) return false;
  const active = snapshot.isTurnInProgress || (!snapshot.allDone && !snapshot.isTurnCancelled);
  if (active) return true;
  if (config.keepAfterComplete === false) return false;
  if (dismissedKeys && dismissedKeys.has(snapshot.dismissKey)) return false;
  return true;
}

function canDismissPlanSnapshot(snapshot) {
  return Boolean(snapshot) && !snapshot.isTurnInProgress && (snapshot.allDone || snapshot.isTurnCancelled);
}

function formatStepDuration(ms) {
  if (!Number.isFinite(ms) || ms < 0) return "";
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`;
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = String(totalSec % 60).padStart(2, "0");
  return `${mins}m ${secs}s`;
}

function buildStepOccurrenceKeys(steps) {
  const counts = new Map();
  return steps.map((item) => {
    const n = (counts.get(item.step) || 0) + 1;
    counts.set(item.step, n);
    return `${item.step}#${n}`;
  });
}

function createStepTimingTracker(nowFn = () => Date.now()) {
  const scopes = new Map();

  const ensureScope = (scopeKey) => {
    let map = scopes.get(scopeKey);
    if (!map) {
      map = new Map();
      scopes.set(scopeKey, map);
      if (scopes.size > 24) {
        const oldest = scopes.keys().next().value;
        if (oldest !== undefined) scopes.delete(oldest);
      }
    }
    return map;
  };

  const observe = (snapshot) => {
    if (!snapshot || !snapshot.steps.length) return [];
    const now = nowFn();
    const scopeKey = `${snapshot.sessionId}|${snapshot.turnId}`;
    const map = ensureScope(scopeKey);
    const keys = buildStepOccurrenceKeys(snapshot.steps);

    return snapshot.steps.map((item, idx) => {
      const key = keys[idx];
      let rec = map.get(key);
      if (item.status === "in_progress") {
        if (!rec || rec.lastStatus !== "in_progress") {
          rec = { startedAt: now, durationMs: null, lastStatus: "in_progress" };
          map.set(key, rec);
        }
        return {
          key,
          running: true,
          startedAt: rec.startedAt,
          durationMs: Math.max(0, now - rec.startedAt),
        };
      }
      if (item.status === "completed") {
        if (rec && rec.startedAt != null && rec.durationMs == null) {
          rec.durationMs = Math.max(0, now - rec.startedAt);
          rec.lastStatus = "completed";
        } else if (rec) {
          rec.lastStatus = "completed";
        }
        return {
          key,
          running: false,
          startedAt: rec?.startedAt ?? null,
          durationMs: rec?.durationMs ?? null,
        };
      }
      if (rec) rec.lastStatus = "pending";
      return { key, running: false, startedAt: null, durationMs: null };
    });
  };

  return { observe, clear: () => scopes.clear() };
}

function isNativeStepText(text) {
  const value = String(text || "").trim();
  if (!value || value.length > 64) return false;
  return /第\s*\d+\s*\/\s*\d+\s*步|\b\d+\s*\/\s*\d+\s*steps?\b|\bstep\s*\d+\s*(?:of|\/)\s*\d+\b/i.test(value);
}

function readReactFiber(node) {
  if (!node || typeof node !== "object") return null;
  const key = Object.getOwnPropertyNames(node).find((name) => name.startsWith("__reactFiber$"));
  return key ? node[key] : null;
}

function extractTodoFromFiberChain(node, options = {}) {
  const maxUp = options.maxUp ?? 20;
  const maxDown = options.maxDown ?? 36;
  const root = readReactFiber(node);
  if (!root) return null;

  let todo = null;
  let conversationId = "";
  let turnId = "";
  let isTurnInProgress = null;
  let isTurnCancelled = false;

  const inspectProps = (props) => {
    if (!props || typeof props !== "object") return;
    if (!conversationId && typeof props.conversationId === "string" && props.conversationId) {
      conversationId = props.conversationId;
    }
    if (!turnId && typeof props.turnId === "string" && props.turnId) {
      turnId = props.turnId;
    }
    if (!todo && props.todoListItem && Array.isArray(props.todoListItem.plan) && props.todoListItem.plan.length) {
      todo = props.todoListItem;
      if (typeof props.isTurnInProgress === "boolean") isTurnInProgress = props.isTurnInProgress;
      if (typeof props.isTurnCancelled === "boolean") isTurnCancelled = props.isTurnCancelled;
    }
    if (!todo && props.turn && Array.isArray(props.turn.items)) {
      const items = props.turn.items;
      for (let i = items.length - 1; i >= 0; i -= 1) {
        const item = items[i];
        if (item?.type === "todo-list" && Array.isArray(item.plan) && item.plan.length) {
          todo = item;
          const status = String(props.turn.status || "").toLowerCase();
          isTurnInProgress = status === "in_progress" || status === "inprogress" || status === "running";
          isTurnCancelled = status === "cancelled" || status === "canceled" || status === "aborted";
          break;
        }
      }
    }
  };

  // 先沿父链查找（原生进行中固定条的父组件 tD 直接挂着 todoListItem，再往上两层挂着 turnId）
  for (let cur = root, step = 0; cur && step < maxUp; cur = cur.return, step += 1) {
    inspectProps(cur.memoizedProps);
    if (todo && turnId && conversationId) break;
  }

  // 若未找到，向下做有界广度搜索（兼容对话轮次容器 [data-content-search-turn-key]）
  if (!todo && maxDown > 0) {
    const queue = [root];
    for (let seen = 0; queue.length && seen < maxDown; seen += 1) {
      const cur = queue.shift();
      inspectProps(cur.memoizedProps);
      if (todo) break;
      if (cur.child) queue.push(cur.child);
      if (cur.sibling && cur !== root) queue.push(cur.sibling);
    }
  }

  if (!todo) return null;
  return normalizePlanSnapshot(todo, {
    sessionId: conversationId || options.fallbackSessionId || "",
    turnId: turnId || options.fallbackTurnId || "",
    isTurnInProgress: isTurnInProgress ?? false,
    isTurnCancelled,
  });
}

function isVisibleElement(node) {
  if (!node || typeof node.getBoundingClientRect !== "function") return false;
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isOwnExtNode(node) {
  if (!node) return false;
  const el = node.nodeType === 1 ? node : node.parentElement;
  return Boolean(el?.closest?.(`[${EXT_ATTR}]`));
}

function findSummaryStackHost(doc) {
  const panels = Array.from(doc.querySelectorAll('[data-summary-panel-variant="summary"]'))
    .filter((el) => !isOwnExtNode(el) && isVisibleElement(el));
  for (const panel of panels) {
    let cur = panel.parentElement;
    for (let depth = 0; cur && depth < 5; depth += 1, cur = cur.parentElement) {
      const cls = String(cur.className || "");
      const style = typeof getComputedStyle === "function" ? getComputedStyle(cur) : null;
      const isContents = style ? style.display === "contents" : cls.includes("contents");
      if (isContents) continue;
      const isFlexCol = cls.includes("flex-col") || (style && style.display.includes("flex") && style.flexDirection === "column");
      if (!isFlexCol) continue;
      const rect = cur.getBoundingClientRect();
      if (rect.width >= 200 && rect.width <= 440) {
        return { container: cur, panel };
      }
    }
  }
  return null;
}

function findActiveThreadScroller(doc) {
  const scrollers = Array.from(doc.querySelectorAll(".thread-scroll-container"))
    .filter((el) => !isOwnExtNode(el) && isVisibleElement(el));
  return scrollers.length ? scrollers[scrollers.length - 1] : null;
}

const COMPOSER_ID_ATTR = "data-above-composer-conversation-id";

function findNativeInProgressPlan(doc, sessionId, composer) {
  for (const bar of doc.querySelectorAll('[data-in-progress-fixed-content="true"]')) {
    if (isOwnExtNode(bar)) continue;
    // 自己隐藏过的固定栏仍可读取，但隐藏标记不能证明它属于当前标签页。
    const owner = bar.closest("[data-codex-composer-root]");
    if (owner && owner !== composer) continue;
    const portal = bar.closest(`[${COMPOSER_ID_ATTR}]`);
    const portalId = normalizeSessionId(portal?.getAttribute(COMPOSER_ID_ATTR));
    if (portal && portalId !== sessionId) continue;
    if (!isVisibleElement(bar) && bar.getAttribute(NATIVE_HIDDEN_ATTR) !== "true") continue;
    const snapshot = extractTodoFromFiberChain(bar, { maxUp: 22, maxDown: 8, fallbackSessionId: portalId });
    if (snapshot?.sessionId === sessionId) return { snapshot, nativeBar: bar };
  }
  return null;
}

function locateNativePlanTargets(bar) {
  if (!bar) return { triggerWrap: null, hideOuterBar: false };
  const fixedPortal = bar.querySelector('[data-above-composer-fixed-content-portal="true"]');

  // 触发器本体通常是带 [data-state] 的 span，位于 .shrink-0 包裹块内
  let triggerWrap = null;
  const triggers = Array.from(bar.querySelectorAll("[data-state], span, button"));
  for (const el of triggers) {
    if (fixedPortal && fixedPortal.contains(el)) continue;
    const text = (el.textContent || "").trim();
    const hasRingSvg = Boolean(el.querySelector?.("svg circle"));
    if (isNativeStepText(text) && (hasRingSvg || el.hasAttribute("data-state"))) {
      triggerWrap = el.closest(".shrink-0") || el.parentElement || el;
      break;
    }
  }

  // 如果因为多语言文案差异没命中正则，退回到 fixedPortal 的紧邻兄弟节点
  if (!triggerWrap && fixedPortal?.parentElement) {
    const sibling = Array.from(fixedPortal.parentElement.children).find(
      (child) => child !== fixedPortal && !isOwnExtNode(child) && child.querySelector?.("svg circle"),
    );
    if (sibling) triggerWrap = sibling;
  }

  const portalHasOtherContent = Boolean(
    fixedPortal && (fixedPortal.childElementCount > 0 || (fixedPortal.textContent || "").trim().length > 0),
  );
  return {
    triggerWrap,
    hideOuterBar: Boolean(triggerWrap) && !portalHasOtherContent,
  };
}

function resolveCurrentPlanFromDom(doc, currentSessionId) {
  const empty = { snapshot: null, nativeBar: null };
  const sessionId = normalizeSessionId(currentSessionId);
  if (!sessionId) return empty;

  // 切换时侧栏可能仍指向上个对话。首页、草稿或输入框与侧栏不一致时先撤下便签。
  const composer = Array.from(doc.querySelectorAll("[data-codex-composer-root]")).find((el) => {
    const placement = el.getAttribute("data-composer-placement");
    return (!placement || placement === "thread" || placement === "home") && !isOwnExtNode(el) && isVisibleElement(el);
  });
  if (composer?.getAttribute("data-composer-placement") === "home") return empty;
  const marker = composer?.querySelector(`[${COMPOSER_ID_ATTR}]`);
  if (marker && normalizeSessionId(marker.getAttribute(COMPOSER_ID_ATTR)) !== sessionId) return empty;

  const running = findNativeInProgressPlan(doc, sessionId, composer);
  if (running) return running;

  // 只用滚动区自身的标记补全缺失的 ID，不能把未知来源的旧轮次直接归给当前会话。
  const scroller = composer?.closest(".thread-scroll-container") || findActiveThreadScroller(doc);
  if (!scroller) return empty;
  const scrollMarker = scroller.querySelector(`[${COMPOSER_ID_ATTR}]`);
  const scrollId = normalizeSessionId(scrollMarker?.getAttribute(COMPOSER_ID_ATTR));
  if (scrollMarker && scrollId !== sessionId) return empty;

  const turns = Array.from(scroller.querySelectorAll("[data-content-search-turn-key]"))
    .filter((el) => !isOwnExtNode(el));

  // 只看最新一轮（最多往回兼容 1 个没有 fiber 的占位节点），避免把更早轮次的老计划拖到新对话轮次里
  for (let i = turns.length - 1, checked = 0; i >= 0 && checked < 2; i -= 1) {
    const turnNode = turns[i];
    const key = turnNode.getAttribute("data-content-search-turn-key") || "";
    const fiber = readReactFiber(turnNode);
    if (!fiber) continue;
    checked += 1;

    const snapshot = extractTodoFromFiberChain(turnNode, {
      maxUp: 10,
      maxDown: 36,
      fallbackSessionId: scrollId,
      fallbackTurnId: key,
    });
    if (snapshot) {
      return snapshot.sessionId === sessionId ? { snapshot, nativeBar: null } : empty;
    }
    // 明确识别到最新一轮已经有自己的消息但没有 todo-list，立即停止向上回溯旧轮次
    if (i === turns.length - 1 && (turnNode.textContent || "").trim().length > 0) {
      break;
    }
  }

  return empty;
}

function createLocaleStrings(lang) {
  const isZh = /^zh\b/i.test(String(lang || ""));
  if (isZh) {
    return {
      title: "执行计划",
      allDone: (n) => `全部 ${n} 个步骤已完成`,
      currentPrefix: "当前：",
      collapsedFallback: "点击展开查看步骤",
      expandLabel: "展开步骤列表",
      collapseLabel: "收起步骤列表",
      dismissLabel: "关闭已完成便签",
      dragHint: "按住拖动位置，点击展开或收起",
      resetPositionLabel: "贴回右上角",
    };
  }
  return {
    title: "Plan",
    allDone: (n) => `All ${n} steps completed`,
    currentPrefix: "Now: ",
    collapsedFallback: "Click to expand steps",
    expandLabel: "Expand plan steps",
    collapseLabel: "Collapse plan steps",
    dismissLabel: "Dismiss completed plan",
    dragHint: "Drag to move, click to collapse or expand",
    resetPositionLabel: "Snap back to top-right",
  };
}

function normalizeStoredPosition(raw) {
  if (!raw || typeof raw !== "object") return null;
  const left = Number(raw.left);
  const top = Number(raw.top);
  if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
  return { left: Math.round(left), top: Math.round(top) };
}

function clampFloatingPosition(left, top, width, height, viewportW, viewportH, margin = VIEWPORT_MARGIN_PX) {
  const vw = Number.isFinite(viewportW) && viewportW > 0 ? viewportW : 1280;
  const vh = Number.isFinite(viewportH) && viewportH > 0 ? viewportH : 800;
  const w = Number.isFinite(width) && width > 0 ? width : DEFAULT_CARD_WIDTH;
  const h = Number.isFinite(height) && height > 0 ? height : 120;
  const maxLeft = Math.max(margin, vw - w - margin);
  const maxTop = Math.max(margin, vh - Math.min(h, Math.max(48, vh - margin * 2)) - margin);
  return {
    left: Math.round(Math.min(maxLeft, Math.max(margin, left))),
    top: Math.round(Math.min(maxTop, Math.max(margin, top))),
  };
}

function buildStyleText() {
  return `
[${NATIVE_HIDDEN_ATTR}="true"] {
  display: none !important;
}

.codex-plus-plan-corner-host {
  pointer-events: auto;
  flex: 0 0 auto;
  width: 100%;
  box-sizing: border-box;
  font-family: inherit;
}

.codex-plus-plan-corner-host[data-placement="overlay"],
.codex-plus-plan-corner-host[data-placement="custom"] {
  position: fixed;
  z-index: 2147483500;
  width: 300px;
  max-width: calc(100vw - 16px);
}

.codex-plus-plan-corner-host[data-dragging="true"] {
  user-select: none;
  -webkit-user-select: none;
}

.codex-plus-plan-corner-host[data-dragging="true"] .codex-plus-plan-corner-card {
  box-shadow: var(--shadow-lg, 0 18px 42px -10px rgba(0, 0, 0, 0.24), 0 4px 12px rgba(0, 0, 0, 0.1));
}

.codex-plus-plan-corner-host[data-dragging="true"] .codex-plus-plan-corner-head,
.codex-plus-plan-corner-host[data-dragging="true"] .codex-plus-plan-corner-toggle {
  cursor: grabbing;
}

.codex-plus-plan-corner-card {
  --cpn-bg: var(--color-surface-elevated-secondary, var(--codex-plus-bg-elevated, #ffffff));
  --cpn-header-bg: var(--color-token-bg-secondary, var(--codex-plus-bg-secondary, color-mix(in srgb, currentColor 3.5%, transparent)));
  --cpn-border: var(--color-border-default, var(--codex-plus-border, color-mix(in srgb, currentColor 12%, transparent)));
  --cpn-divider: var(--color-token-border-light, color-mix(in srgb, currentColor 8%, transparent));
  --cpn-text: var(--color-token-text-primary, var(--codex-plus-text, inherit));
  --cpn-text-2: var(--color-token-text-secondary, var(--codex-plus-text-secondary, color-mix(in srgb, currentColor 72%, transparent)));
  --cpn-text-3: var(--color-token-text-tertiary, var(--codex-plus-text-tertiary, color-mix(in srgb, currentColor 48%, transparent)));
  --cpn-done: #15803d;
  --cpn-run: var(--color-chart-blue, #2563eb);
  --cpn-pending: color-mix(in srgb, currentColor 28%, transparent);
  --cpn-track: color-mix(in srgb, currentColor 9%, transparent);
  --cpn-run-bg: color-mix(in srgb, var(--cpn-run) 11%, transparent);
  --cpn-done-bg: color-mix(in srgb, var(--cpn-done) 12%, transparent);

  width: 100%;
  border-radius: 16px;
  overflow: hidden;
  background: var(--cpn-bg);
  color: var(--cpn-text);
  border: 1px solid var(--cpn-border);
  box-shadow: var(--shadow-md, 0 10px 28px -8px rgba(0, 0, 0, 0.14), 0 2px 6px rgba(0, 0, 0, 0.05));
  font-size: 12px;
  line-height: 1.45;
  box-sizing: border-box;
}

:is(html.dark, body.dark, [data-theme="dark"], [data-color-scheme="dark"]) .codex-plus-plan-corner-card {
  --cpn-done: #34d399;
  --cpn-run: var(--color-chart-blue, #60a5fa);
  box-shadow: var(--shadow-md, 0 12px 32px -8px rgba(0, 0, 0, 0.52), 0 2px 8px rgba(0, 0, 0, 0.28));
}

.codex-plus-plan-corner-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 9px 10px 9px 10px;
  background: var(--cpn-header-bg);
  cursor: grab;
  touch-action: none;
}

.codex-plus-plan-corner-toggle {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border: 0;
  padding: 0;
  margin: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: grab;
}

.codex-plus-plan-corner-grip {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  color: var(--cpn-text-3);
  opacity: 0.55;
  transition: opacity 140ms ease;
}

.codex-plus-plan-corner-head:hover .codex-plus-plan-corner-grip {
  opacity: 0.95;
}

.codex-plus-plan-corner-title-wrap {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

.codex-plus-plan-corner-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--cpn-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.codex-plus-plan-corner-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
  font-weight: 500;
  color: var(--cpn-text-2);
}

.codex-plus-plan-corner-meta[data-done="true"] {
  color: var(--cpn-done);
}

.codex-plus-plan-corner-chevron {
  display: inline-flex;
  color: var(--cpn-text-3);
  transition: transform 160ms ease;
}

.codex-plus-plan-corner-chevron[data-expanded="true"] {
  transform: rotate(180deg);
}

.codex-plus-plan-corner-reset,
.codex-plus-plan-corner-close {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  border: 0;
  border-radius: 6px;
  padding: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--cpn-text-3);
  cursor: pointer;
  transition: background-color 140ms ease, color 140ms ease;
}

.codex-plus-plan-corner-reset:hover,
.codex-plus-plan-corner-close:hover {
  background: color-mix(in srgb, currentColor 10%, transparent);
  color: var(--cpn-text);
}

.codex-plus-plan-corner-bar {
  height: 2px;
  width: 100%;
  background: var(--cpn-track);
  overflow: hidden;
}

.codex-plus-plan-corner-bar-fill {
  height: 100%;
  width: 0%;
  background: var(--cpn-run);
  transition: width 240ms ease, background-color 200ms ease;
}

.codex-plus-plan-corner-bar-fill[data-done="true"] {
  background: var(--cpn-done);
}

.codex-plus-plan-corner-explanation {
  padding: 7px 12px 2px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--cpn-text-3);
}

.codex-plus-plan-corner-list {
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 3px;
  max-height: min(280px, 40vh);
  overflow-y: auto;
}

.codex-plus-plan-corner-list::-webkit-scrollbar {
  width: 4px;
}

.codex-plus-plan-corner-list::-webkit-scrollbar-thumb {
  background: var(--cpn-border);
  border-radius: 999px;
}

.codex-plus-plan-corner-item {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 5px 8px;
  border-radius: 9px;
  transition: background-color 160ms ease;
}

.codex-plus-plan-corner-item[data-status="in_progress"] {
  background: var(--cpn-run-bg);
}

.codex-plus-plan-corner-icon {
  flex: 0 0 auto;
  display: inline-flex;
  margin-top: 2px;
}

.codex-plus-plan-corner-step {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12px;
  line-height: 1.45;
  word-break: break-word;
  color: var(--cpn-text-2);
}

.codex-plus-plan-corner-item[data-status="completed"] .codex-plus-plan-corner-step {
  color: var(--cpn-text-3);
  text-decoration: line-through;
  text-decoration-color: color-mix(in srgb, currentColor 55%, transparent);
}

.codex-plus-plan-corner-item[data-status="in_progress"] .codex-plus-plan-corner-step {
  color: var(--cpn-text);
  font-weight: 500;
}

.codex-plus-plan-corner-duration {
  flex: 0 0 auto;
  font-size: 12px;
  line-height: 1.45;
  font-variant-numeric: tabular-nums;
  color: var(--cpn-text-3);
  white-space: nowrap;
}

.codex-plus-plan-corner-duration[data-running="true"] {
  color: var(--cpn-run);
  font-weight: 500;
}

.codex-plus-plan-corner-collapsed {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 12px;
  font-size: 12px;
  line-height: 1.4;
  color: var(--cpn-text-2);
}

.codex-plus-plan-corner-collapsed-text {
  flex: 1 1 auto;
  min-width: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

@keyframes codexPlusPlanCornerSpin {
  to { transform: rotate(360deg); }
}

.codex-plus-plan-corner-spin {
  animation: codexPlusPlanCornerSpin 0.9s linear infinite;
}

@media (prefers-reduced-motion: reduce) {
  .codex-plus-plan-corner-spin {
    animation: none !important;
  }
}
`;
}

function svgDone(size = 14) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="8" cy="8" r="6.4" fill="var(--cpn-done-bg)" stroke="var(--cpn-done)" stroke-width="1.35"/>
    <path d="M5.2 8.2L7.1 10.1L10.9 6.1" stroke="var(--cpn-done)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

function svgRunning(size = 14) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" aria-hidden="true" class="codex-plus-plan-corner-spin">
    <circle cx="8" cy="8" r="6" stroke="var(--cpn-track)" stroke-width="1.8"/>
    <path d="M8 2A6 6 0 0 1 14 8" stroke="var(--cpn-run)" stroke-width="1.8" stroke-linecap="round"/>
  </svg>`;
}

function svgPending(size = 14) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <circle cx="8" cy="8" r="5.8" stroke="var(--cpn-pending)" stroke-width="1.45"/>
  </svg>`;
}

function svgChevron() {
  return `<svg width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4.2 6.2L8 10L11.8 6.2" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

function svgClose() {
  return `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="M4.5 4.5L11.5 11.5M11.5 4.5L4.5 11.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
  </svg>`;
}

function svgGrip() {
  return `<svg width="8" height="12" viewBox="0 0 8 12" fill="none" aria-hidden="true">
    <circle cx="2" cy="2.5" r="1" fill="currentColor"/>
    <circle cx="6" cy="2.5" r="1" fill="currentColor"/>
    <circle cx="2" cy="6" r="1" fill="currentColor"/>
    <circle cx="6" cy="6" r="1" fill="currentColor"/>
    <circle cx="2" cy="9.5" r="1" fill="currentColor"/>
    <circle cx="6" cy="9.5" r="1" fill="currentColor"/>
  </svg>`;
}

function svgSnapCorner() {
  return `<svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2.5" stroke="currentColor" stroke-width="1.35"/>
    <rect x="8.3" y="4.2" width="3.5" height="3.5" rx="0.8" fill="currentColor"/>
  </svg>`;
}

function createPlanCornerController(ctx, env = {}) {
  const doc = env.document || document;
  const win = env.window || window;
  const nowFn = env.now || (() => Date.now());

  let config = {
    hideNative: ctx.config?.hideNative !== false,
    keepAfterComplete: ctx.config?.keepAfterComplete !== false,
    defaultExpanded: ctx.config?.defaultExpanded !== false,
    showStepDuration: ctx.config?.showStepDuration !== false,
  };

  let expanded = Boolean(ctx.storage?.get?.(STORAGE_EXPANDED_KEY, config.defaultExpanded));
  let customPosition = normalizeStoredPosition(ctx.storage?.get?.(STORAGE_POSITION_KEY, null));
  const dismissedKeys = new Set();
  const timingTracker = createStepTimingTracker(nowFn);

  let overlayContainer = null;
  let hostEl = null;
  let currentPlacement = null;
  let lastRenderKey = "";
  let lastSnapshot = null;
  let lastTimings = [];
  let portalObserver = null;
  let observedPortals = [];
  let heartbeatDispose = null;
  let timerTickDispose = null;
  let dragCleanup = null;
  let isDragging = false;
  let suppressToggleClick = false;
  let syncScheduled = false;
  let disposed = false;

  const currentLang = () => ctx.locale?.current || doc.documentElement?.lang || win.navigator?.language || "zh-CN";

  const clearNativeHidden = () => {
    doc.querySelectorAll(`[${NATIVE_HIDDEN_ATTR}="true"]`).forEach((node) => {
      node.removeAttribute(NATIVE_HIDDEN_ATTR);
    });
  };

  const syncNativeHidden = (shouldHide, nativeBar) => {
    if (!shouldHide || !config.hideNative || !nativeBar) {
      clearNativeHidden();
      return;
    }
    const { triggerWrap, hideOuterBar } = locateNativePlanTargets(nativeBar);
    const keepSet = new Set();
    if (triggerWrap) keepSet.add(triggerWrap);
    if (hideOuterBar) keepSet.add(nativeBar);

    doc.querySelectorAll(`[${NATIVE_HIDDEN_ATTR}="true"]`).forEach((node) => {
      if (!keepSet.has(node)) node.removeAttribute(NATIVE_HIDDEN_ATTR);
    });
    keepSet.forEach((node) => {
      if (node.getAttribute(NATIVE_HIDDEN_ATTR) !== "true") {
        node.setAttribute(NATIVE_HIDDEN_ATTR, "true");
      }
    });
  };

  const unmountCard = () => {
    if (hostEl && hostEl.parentElement) {
      hostEl.remove();
    }
    currentPlacement = null;
    lastRenderKey = "";
  };

  const ensureHostElement = () => {
    if (hostEl) return hostEl;
    const el = doc.createElement("div");
    el.className = "codex-plus-plan-corner-host";
    el.setAttribute(EXT_ATTR, EXT_ID);
    el.setAttribute(CARD_ATTR, "true");
    hostEl = el;
    return el;
  };

  const floatingParent = () => {
    if (overlayContainer && overlayContainer.isConnected) return overlayContainer;
    return doc.body || null;
  };

  const applyCustomPositionStyle = (el, pos) => {
    const rect = typeof el.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
    const width = rect && rect.width > 0 ? rect.width : DEFAULT_CARD_WIDTH;
    const height = rect && rect.height > 0 ? rect.height : 120;
    const clamped = clampFloatingPosition(
      pos.left,
      pos.top,
      width,
      height,
      win.innerWidth || 1280,
      win.innerHeight || 800,
    );
    el.style.left = `${clamped.left}px`;
    el.style.top = `${clamped.top}px`;
    el.style.right = "";
    return clamped;
  };

  const positionOverlayHost = (el) => {
    const main = Array.from(doc.querySelectorAll("main[data-app-shell-main-surface]")).find(isVisibleElement)
      || findActiveThreadScroller(doc);
    el.style.left = "";
    if (!main) {
      el.style.top = "54px";
      el.style.right = "16px";
      return;
    }
    const rect = main.getBoundingClientRect();
    const top = Math.max(52, Math.round(rect.top + 10));
    const right = Math.max(16, Math.round((win.innerWidth || 1280) - rect.right + 16));
    el.style.top = `${top}px`;
    el.style.right = `${right}px`;
  };

  const mountCardHost = () => {
    const el = ensureHostElement();
    if (customPosition) {
      const parent = floatingParent();
      if (!parent) return false;
      el.dataset.placement = "custom";
      if (el.parentElement !== parent) {
        parent.appendChild(el);
      }
      customPosition = applyCustomPositionStyle(el, customPosition);
      currentPlacement = "custom";
      return true;
    }
    const summaryStack = findSummaryStackHost(doc);
    if (summaryStack) {
      el.dataset.placement = "summary";
      el.style.left = "";
      el.style.top = "";
      el.style.right = "";
      if (el.parentElement !== summaryStack.container) {
        summaryStack.container.appendChild(el);
      }
      currentPlacement = "summary";
      return true;
    }
    const parent = floatingParent();
    if (parent) {
      el.dataset.placement = "overlay";
      positionOverlayHost(el);
      if (el.parentElement !== parent) {
        parent.appendChild(el);
      }
      currentPlacement = "overlay";
      return true;
    }
    return false;
  };

  const stopDrag = () => {
    if (dragCleanup) {
      dragCleanup();
      dragCleanup = null;
    }
    isDragging = false;
    if (hostEl) hostEl.removeAttribute("data-dragging");
  };

  const beginDragFromHead = (startEvent) => {
    if (disposed || startEvent.button !== 0) return;
    if (startEvent.target?.closest?.(".codex-plus-plan-corner-reset, .codex-plus-plan-corner-close")) return;
    const el = ensureHostElement();
    const rect = el.getBoundingClientRect();
    const startX = Number(startEvent.clientX);
    const startY = Number(startEvent.clientY);
    if (!Number.isFinite(startX) || !Number.isFinite(startY)) return;
    const originLeft = rect.left;
    const originTop = rect.top;
    const cardWidth = rect.width > 0 ? rect.width : DEFAULT_CARD_WIDTH;
    const cardHeight = rect.height > 0 ? rect.height : 120;
    let moved = false;
    let latestPos = { left: Math.round(originLeft), top: Math.round(originTop) };

    stopDrag();

    const onMove = (moveEvent) => {
      const dx = Number(moveEvent.clientX) - startX;
      const dy = Number(moveEvent.clientY) - startY;
      if (!moved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
      if (!moved) {
        moved = true;
        isDragging = true;
        suppressToggleClick = true;
        const parent = floatingParent();
        if (parent && el.parentElement !== parent) {
          parent.appendChild(el);
        }
        el.dataset.placement = "custom";
        el.setAttribute("data-dragging", "true");
        currentPlacement = "custom";
      }
      moveEvent.preventDefault?.();
      latestPos = clampFloatingPosition(
        originLeft + dx,
        originTop + dy,
        cardWidth,
        cardHeight,
        win.innerWidth || 1280,
        win.innerHeight || 800,
      );
      el.style.left = `${latestPos.left}px`;
      el.style.top = `${latestPos.top}px`;
      el.style.right = "";
    };

    const onEnd = () => {
      stopDrag();
      if (!moved) return;
      customPosition = latestPos;
      ctx.storage?.set?.(STORAGE_POSITION_KEY, customPosition);
      if (lastSnapshot) renderCard(lastSnapshot, lastTimings);
      setTimeout(() => {
        suppressToggleClick = false;
      }, 0);
    };

    win.addEventListener("pointermove", onMove);
    win.addEventListener("pointerup", onEnd);
    win.addEventListener("pointercancel", onEnd);
    dragCleanup = () => {
      win.removeEventListener("pointermove", onMove);
      win.removeEventListener("pointerup", onEnd);
      win.removeEventListener("pointercancel", onEnd);
    };
  };

  const refreshLiveDurationTexts = () => {
    if (!hostEl || !config.showStepDuration) return;
    const now = nowFn();
    hostEl.querySelectorAll('[data-cpn-step-timer="running"]').forEach((node) => {
      const startedAt = Number(node.getAttribute("data-started-at"));
      if (Number.isFinite(startedAt)) {
        // 原地改文字节点：textContent 会把节点换掉，每换一次 Codex 都要重算上百个元素的样式，而这里每 200ms 跑一次。
        const text = formatStepDuration(Math.max(0, now - startedAt));
        const first = node.firstChild;
        if (first?.nodeType === 3 && !first.nextSibling) {
          if (first.data !== text) first.data = text;
        } else {
          node.textContent = text;
        }
      }
    });
  };

  const syncDurationTick = (hasRunningStep) => {
    const active = Boolean(hasRunningStep && config.showStepDuration && !disposed);
    if (active && !timerTickDispose && typeof ctx.setInterval === "function") {
      timerTickDispose = ctx.setInterval(() => {
        if (!doc.hidden) refreshLiveDurationTexts();
      }, 200);
    } else if (!active && timerTickDispose) {
      timerTickDispose();
      timerTickDispose = null;
    }
  };

  const renderCard = (snapshot, timings = lastTimings) => {
    const el = ensureHostElement();
    const strings = createLocaleStrings(currentLang());
    const canDismiss = canDismissPlanSnapshot(snapshot);
    const hasCustomPos = Boolean(customPosition);
    const doneDurDigest = config.showStepDuration
      ? timings.map((t) => (t?.running ? "r" : t?.durationMs != null ? Math.round(t.durationMs / 100) : "")).join(",")
      : "off";
    const renderKey = `${snapshot.signature}|exp:${expanded ? 1 : 0}|dismiss:${canDismiss ? 1 : 0}|custom:${hasCustomPos ? 1 : 0}|dur:${doneDurDigest}|lang:${strings.title}`;
    if (renderKey === lastRenderKey && el.firstElementChild) {
      refreshLiveDurationTexts();
      return;
    }
    lastRenderKey = renderKey;

    const card = doc.createElement("section");
    card.className = "codex-plus-plan-corner-card";
    card.setAttribute("aria-label", strings.title);
    card.setAttribute(EXT_ATTR, EXT_ID);

    // 头部（按住拖动，轻点展开/收起）
    const head = doc.createElement("div");
    head.className = "codex-plus-plan-corner-head";
    head.title = strings.dragHint;
    head.addEventListener("pointerdown", beginDragFromHead);

    const toggleBtn = doc.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "codex-plus-plan-corner-toggle";
    toggleBtn.setAttribute("aria-expanded", String(expanded));
    toggleBtn.setAttribute("aria-label", expanded ? strings.collapseLabel : strings.expandLabel);
    toggleBtn.addEventListener("click", (event) => {
      if (suppressToggleClick) {
        suppressToggleClick = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      expanded = !expanded;
      ctx.storage?.set?.(STORAGE_EXPANDED_KEY, expanded);
      if (lastSnapshot) {
        renderCard(lastSnapshot, lastTimings);
        if (customPosition && hostEl) {
          customPosition = applyCustomPositionStyle(hostEl, customPosition);
        }
      }
    });

    const titleWrap = doc.createElement("span");
    titleWrap.className = "codex-plus-plan-corner-title-wrap";
    const gripSpan = doc.createElement("span");
    gripSpan.className = "codex-plus-plan-corner-grip";
    gripSpan.innerHTML = svgGrip();
    const statusIcon = doc.createElement("span");
    statusIcon.className = "codex-plus-plan-corner-icon";
    statusIcon.style.marginTop = "0";
    statusIcon.innerHTML = snapshot.allDone ? svgDone(15) : svgRunning(15);
    const titleSpan = doc.createElement("span");
    titleSpan.className = "codex-plus-plan-corner-title";
    titleSpan.textContent = strings.title;
    titleWrap.append(gripSpan, statusIcon, titleSpan);

    const metaSpan = doc.createElement("span");
    metaSpan.className = "codex-plus-plan-corner-meta";
    metaSpan.dataset.done = String(snapshot.allDone);
    const countSpan = doc.createElement("span");
    countSpan.textContent = `${snapshot.doneCount} / ${snapshot.total}`;
    const chevronSpan = doc.createElement("span");
    chevronSpan.className = "codex-plus-plan-corner-chevron";
    chevronSpan.dataset.expanded = String(expanded);
    chevronSpan.innerHTML = svgChevron();
    metaSpan.append(countSpan, chevronSpan);

    toggleBtn.append(titleWrap, metaSpan);
    head.appendChild(toggleBtn);

    if (hasCustomPos) {
      const resetBtn = doc.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "codex-plus-plan-corner-reset";
      resetBtn.setAttribute("aria-label", strings.resetPositionLabel);
      resetBtn.title = strings.resetPositionLabel;
      resetBtn.innerHTML = svgSnapCorner();
      resetBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        customPosition = null;
        ctx.storage?.remove?.(STORAGE_POSITION_KEY);
        syncNow();
      });
      head.appendChild(resetBtn);
    }

    if (canDismiss) {
      const closeBtn = doc.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "codex-plus-plan-corner-close";
      closeBtn.setAttribute("aria-label", strings.dismissLabel);
      closeBtn.title = strings.dismissLabel;
      closeBtn.innerHTML = svgClose();
      closeBtn.addEventListener("click", (event) => {
        event.stopPropagation();
        dismissedKeys.add(snapshot.dismissKey);
        syncNow();
      });
      head.appendChild(closeBtn);
    }

    // 顶部细进度条
    const bar = doc.createElement("div");
    bar.className = "codex-plus-plan-corner-bar";
    const barFill = doc.createElement("div");
    barFill.className = "codex-plus-plan-corner-bar-fill";
    barFill.dataset.done = String(snapshot.allDone);
    barFill.style.width = `${snapshot.pct}%`;
    bar.appendChild(barFill);

    card.append(head, bar);

    if (expanded) {
      if (snapshot.explanation) {
        const expEl = doc.createElement("div");
        expEl.className = "codex-plus-plan-corner-explanation";
        expEl.textContent = snapshot.explanation;
        card.appendChild(expEl);
      }

      const list = doc.createElement("div");
      list.className = "codex-plus-plan-corner-list";
      let activeRow = null;

      for (let idx = 0; idx < snapshot.steps.length; idx += 1) {
        const item = snapshot.steps[idx];
        const timing = timings[idx] || null;
        const row = doc.createElement("div");
        row.className = "codex-plus-plan-corner-item";
        row.dataset.status = item.status;

        const icon = doc.createElement("span");
        icon.className = "codex-plus-plan-corner-icon";
        icon.innerHTML = item.status === "completed"
          ? svgDone(14)
          : item.status === "in_progress"
            ? svgRunning(14)
            : svgPending(14);

        const stepText = doc.createElement("span");
        stepText.className = "codex-plus-plan-corner-step";
        stepText.textContent = item.step;

        row.append(icon, stepText);

        if (config.showStepDuration && timing && timing.durationMs != null) {
          const durEl = doc.createElement("span");
          durEl.className = "codex-plus-plan-corner-duration";
          if (timing.running) {
            durEl.dataset.running = "true";
            durEl.setAttribute("data-cpn-step-timer", "running");
            durEl.setAttribute("data-started-at", String(timing.startedAt));
          }
          durEl.textContent = formatStepDuration(timing.durationMs);
          row.appendChild(durEl);
        }

        list.appendChild(row);
        if (item.status === "in_progress") activeRow = row;
      }

      card.appendChild(list);
      el.textContent = "";
      el.appendChild(card);

      // 仅在便签内部把当前进行中步骤滚进可见区，避免 scrollIntoView 牵动外层容器
      if (activeRow && list.scrollHeight > list.clientHeight) {
        const rowTop = activeRow.offsetTop;
        const rowBottom = rowTop + activeRow.offsetHeight;
        if (rowTop < list.scrollTop) {
          list.scrollTop = Math.max(0, rowTop - 6);
        } else if (rowBottom > list.scrollTop + list.clientHeight) {
          list.scrollTop = rowBottom - list.clientHeight + 6;
        }
      }
    } else {
      const collapsed = doc.createElement("div");
      collapsed.className = "codex-plus-plan-corner-collapsed";
      const textEl = doc.createElement("span");
      textEl.className = "codex-plus-plan-corner-collapsed-text";
      if (snapshot.allDone) {
        textEl.textContent = strings.allDone(snapshot.total);
      } else if (snapshot.inProgressStep) {
        textEl.textContent = `${strings.currentPrefix}${snapshot.inProgressStep.step}`;
      } else {
        const nextPending = snapshot.steps.find((s) => s.status === "pending");
        textEl.textContent = nextPending
          ? `${strings.currentPrefix}${nextPending.step}`
          : strings.collapsedFallback;
      }
      collapsed.appendChild(textEl);

      const runningTiming = snapshot.inProgressIndex >= 0 ? timings[snapshot.inProgressIndex] : null;
      if (config.showStepDuration && runningTiming?.running && runningTiming.durationMs != null) {
        const durEl = doc.createElement("span");
        durEl.className = "codex-plus-plan-corner-duration";
        durEl.dataset.running = "true";
        durEl.setAttribute("data-cpn-step-timer", "running");
        durEl.setAttribute("data-started-at", String(runningTiming.startedAt));
        durEl.textContent = formatStepDuration(runningTiming.durationMs);
        collapsed.appendChild(durEl);
      }

      card.appendChild(collapsed);
      el.textContent = "";
      el.appendChild(card);
    }
  };

  const syncPortalObserver = () => {
    if (typeof MutationObserver !== "function" || disposed) return;
    const targets = Array.from(doc.querySelectorAll("[data-above-composer-portal]")).filter((n) => !isOwnExtNode(n));
    if (targets.length === observedPortals.length && targets.every((n, i) => n === observedPortals[i])) return;
    portalObserver?.disconnect();
    observedPortals = targets;
    if (!targets.length) return;
    portalObserver ||= new MutationObserver((mutations) => {
      if (mutations.some((m) => !isOwnExtNode(m.target))) scheduleSync();
    });
    for (const target of targets) {
      portalObserver.observe(target, { childList: true, subtree: true, characterData: true });
    }
  };

  const syncHeartbeat = (active) => {
    if (active && !heartbeatDispose && !disposed && typeof ctx.setInterval === "function") {
      // 同步要量原生进度条可见性（读布局）：心跳排到下一帧绘制前，避免流式输出时每 600ms 强制整页重排。
      heartbeatDispose = ctx.setInterval(() => {
        if (!doc.hidden) scheduleSync();
      }, 600);
    } else if (!active && heartbeatDispose) {
      heartbeatDispose();
      heartbeatDispose = null;
    }
  };

  const syncNow = () => {
    syncScheduled = false;
    if (disposed || ctx.disposed || ctx.enhancementsEnabled === false) {
      stopDrag();
      syncHeartbeat(false);
      syncDurationTick(false);
      syncNativeHidden(false, null);
      unmountCard();
      return;
    }

    syncPortalObserver();

    const domResult = resolveCurrentPlanFromDom(doc, ctx.currentSessionId?.());
    const snapshot = domResult.snapshot;
    if (lastSnapshot && lastSnapshot.sessionId !== snapshot?.sessionId) {
      stopDrag();
      suppressToggleClick = false;
    }
    if (isDragging) return;

    const visible = shouldShowPlanSnapshot(snapshot, config, dismissedKeys);
    if (!visible) {
      lastSnapshot = null;
      lastTimings = [];
      syncHeartbeat(false);
      syncDurationTick(false);
      syncNativeHidden(false, null);
      unmountCard();
      return;
    }

    const mounted = mountCardHost();
    if (!mounted) {
      // 挂不上去时绝不隐藏原生，防止进度完全丢失
      syncDurationTick(false);
      syncNativeHidden(false, null);
      return;
    }

    const timings = timingTracker.observe(snapshot);
    lastSnapshot = snapshot;
    lastTimings = timings;
    renderCard(snapshot, timings);
    if (customPosition && hostEl) {
      customPosition = applyCustomPositionStyle(hostEl, customPosition);
    }
    syncNativeHidden(true, domResult.nativeBar);
    syncHeartbeat(Boolean(snapshot.isTurnInProgress || domResult.nativeBar));
    syncDurationTick(timings.some((t) => t.running));
  };

  const scheduleSync = () => {
    if (syncScheduled || disposed) return;
    syncScheduled = true;
    const defer = (!doc.hidden && typeof win.requestAnimationFrame === "function")
      ? win.requestAnimationFrame.bind(win)
      : (fn) => setTimeout(fn, 80);
    defer(() => {
      if (!disposed) syncNow();
    });
  };

  const applyConfig = (next) => {
    config = {
      hideNative: next?.hideNative !== false,
      keepAfterComplete: next?.keepAfterComplete !== false,
      defaultExpanded: next?.defaultExpanded !== false,
      showStepDuration: next?.showStepDuration !== false,
    };
    if (ctx.storage?.get?.(STORAGE_EXPANDED_KEY, undefined) === undefined) {
      expanded = config.defaultExpanded;
    }
    syncNow();
    return true;
  };

  const setOverlayContainer = (container) => {
    overlayContainer = container;
    if (container) scheduleSync();
    return () => {
      if (overlayContainer === container) overlayContainer = null;
      if (currentPlacement === "overlay" || currentPlacement === "custom") unmountCard();
    };
  };

  const dispose = () => {
    disposed = true;
    stopDrag();
    syncHeartbeat(false);
    syncDurationTick(false);
    portalObserver?.disconnect();
    portalObserver = null;
    observedPortals = [];
    timingTracker.clear();
    clearNativeHidden();
    unmountCard();
    hostEl = null;
  };

  return {
    syncNow,
    scheduleSync,
    applyConfig,
    setOverlayContainer,
    dispose,
    getState: () => ({ expanded, placement: currentPlacement, customPosition, lastSnapshot, lastTimings }),
  };
}

// 导出纯核心供 node:test 单元测试直接验证，不影响真实页面运行。
globalThis.__codexPlusPlanCornerNoteCore = {
  EXT_ID,
  EXT_ATTR,
  STYLE_ID,
  CARD_ATTR,
  NATIVE_HIDDEN_ATTR,
  normalizePlanStep,
  normalizePlanSnapshot,
  shouldShowPlanSnapshot,
  canDismissPlanSnapshot,
  formatStepDuration,
  createStepTimingTracker,
  normalizeStoredPosition,
  clampFloatingPosition,
  isNativeStepText,
  extractTodoFromFiberChain,
  findSummaryStackHost,
  locateNativePlanTargets,
  resolveCurrentPlanFromDom,
  buildStyleText,
  createPlanCornerController,
};

if (typeof codexPlus !== "undefined" && typeof codexPlus.extension === "function") {
  codexPlus.extension((ctx) => {
    ctx.effect(() => {
      const existing = document.getElementById(STYLE_ID);
      if (existing) existing.remove();
      const style = document.createElement("style");
      style.id = STYLE_ID;
      style.setAttribute(EXT_ATTR, EXT_ID);
      style.textContent = buildStyleText();
      document.head.appendChild(style);
      return () => style.remove();
    });

    const controller = createPlanCornerController(ctx);
    ctx.effect(() => () => controller.dispose());

    if (typeof ctx.registerSlot === "function") {
      ctx.registerSlot({
        slot: "overlay",
        render: ({ container }) => controller.setOverlayContainer(container),
      });
    }

    if (typeof ctx.onConfigUpdate === "function") {
      ctx.onConfigUpdate((next) => controller.applyConfig(next));
    }

    ctx.on("settings/loaded", () => controller.scheduleSync());
    ctx.on("settings/changed", () => controller.scheduleSync());
    ctx.on("theme/change", () => controller.scheduleSync());
    ctx.on("locale/change", () => controller.scheduleSync());
    ctx.listen(window, "resize", () => {
      const p = controller.getState().placement;
      if (p === "overlay" || p === "custom") controller.scheduleSync();
    });
    ctx.listen(document, "visibilitychange", () => {
      if (!document.hidden) controller.scheduleSync();
    });

    const scan = ctx.onScan(() => controller.scheduleSync(), { phase: "light" });
    scan.run();
  });
}
