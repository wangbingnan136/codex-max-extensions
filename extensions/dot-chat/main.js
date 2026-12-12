// Dot 协作者页面渲染脚本（v1.4.0）
// 1) 未开启时在输入框左下角「+ 完全访问」旁放一颗极简 Dot 胶囊；
// 2) 开启后保留原文本输入区，仅隐藏普通对话按钮（防误操作），换成专属 Dot 底栏（退出胶囊 + 顶层自定义提示词弹窗 + 上下文开关 + 专属绿发送键）；
// 3) 自动抓取当前 Codex 会话的本地项目目录与最近对话记录一并带给云端 Dot；提示词统一存于 dataDir/prompt.json（默认 gpt-6.3-astra）。

const DOT_CHAT_STYLE_ID = "codex-plus-ext-dot-chat-style";
const DOT_POPOVER_ID = "codex-dot-prompt-popover";
const DOT_STORAGE_MODES = "dotDirectModes";
const DOT_STORAGE_TURNS = "dotDirectTurns";
const DOT_STORAGE_CTX_ON = "dotDirectIncludeContext";
const DOT_STORAGE_LAST_CTX_SEQ = "dotDirectLastContextSeq";
const DOT_HOME_SCOPE = "__home__";
const DOT_REPLY_MARKER = "[☁️ Dot 云端回复]";
const DOT_DEFAULT_PREFIX =
  "请直接派发你内部的 gpt-6.3-astra 子代理完成以下任务（不要调用 Codex，不要调用外部插件，直接把完整结果回复在这个对话里）：";

const DOT_CLOUD_SVG =
  '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.6 12.5h7.1a2.8 2.8 0 0 0 .35-5.58A4.1 4.1 0 0 0 4.2 5.95a2.7 2.7 0 0 0 .4 6.55Z"/></svg>';

function dotChatExtractPrefixBadge(prefix) {
  const s = String(prefix || "").trim();
  if (!s) return "无前缀";
  const astra = s.match(/(?:gpt[- ]?)?(6\.\d+[- ]?astra)/i);
  if (astra) return `gpt-${astra[1].replace(/\s+/g, "-").toLowerCase()}`;
  const sol = s.match(/(?:gpt[- ]?)?(6\.\d+[- ]?sol|\bsol\b)/i);
  if (sol) return sol[1].replace(/\s+/g, "-");
  const terra = s.match(/(?:gpt[- ]?)?(6\.\d+[- ]?terra|\bterra\b)/i);
  if (terra) return terra[1].replace(/\s+/g, "-");
  if (/astra/i.test(s)) return "Astra";
  return s.length > 12 ? `${s.slice(0, 10)}…` : s;
}

function dotChatEscapeHtml(raw) {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function dotChatRenderInline(raw) {
  const codeSpans = [];
  let text = dotChatEscapeHtml(raw).replace(/`([^`\n]+)`/g, (_, code) => {
    const idx = codeSpans.length;
    codeSpans.push(`<code class="codex-dot-inline-code">${code}</code>`);
    return `\u0000CODE${idx}\u0000`;
  });
  text = text.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeSpans[Number(idx)] || "");
  return text;
}

function dotChatRenderMarkdownHtml(raw) {
  const src = String(raw || "").replace(/\r\n/g, "\n");
  if (!src.trim()) return "";
  const blocks = [];
  const fenceRe = /```([^\n`]*)\n([\s\S]*?)```/g;
  let last = 0;
  let m;
  while ((m = fenceRe.exec(src)) !== null) {
    if (m.index > last) blocks.push({ type: "text", content: src.slice(last, m.index) });
    blocks.push({ type: "code", lang: String(m[1] || "").trim(), content: m[2] });
    last = m.index + m[0].length;
  }
  if (last < src.length) blocks.push({ type: "text", content: src.slice(last) });

  return blocks
    .map((b) => {
      if (b.type === "code") {
        const lang = b.lang ? dotChatEscapeHtml(b.lang) : "code";
        return `<div class="codex-dot-code-wrap"><div class="codex-dot-code-head"><span>${lang}</span><button type="button" class="codex-dot-copy-code">复制代码</button></div><pre class="codex-dot-pre"><code>${dotChatEscapeHtml(b.content)}</code></pre></div>`;
      }
      const lines = b.content.split("\n");
      const out = [];
      let inUl = false;
      const closeUl = () => {
        if (inUl) {
          out.push("</ul>");
          inUl = false;
        }
      };
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) {
          closeUl();
          continue;
        }
        const heading = trimmed.match(/^(#{1,3})\s+(.+)$/);
        if (heading) {
          closeUl();
          out.push(`<div class="codex-dot-h">${dotChatRenderInline(heading[2])}</div>`);
          continue;
        }
        const bullet = trimmed.match(/^[-*•]\s+(.+)$/);
        if (bullet) {
          if (!inUl) {
            out.push('<ul class="codex-dot-ul">');
            inUl = true;
          }
          out.push(`<li>${dotChatRenderInline(bullet[1])}</li>`);
          continue;
        }
        closeUl();
        out.push(`<p class="codex-dot-p">${dotChatRenderInline(trimmed)}</p>`);
      }
      closeUl();
      return out.join("");
    })
    .join("");
}

/**
 * Pure helper: turn Codex sessionQuery history (or DOM fallback messages) into a bounded,
 * high-signal context block for cloud Dot. Keeps the newest turns within `maxChars`.
 */
function dotChatBuildContextBlock({
  session = null,
  events = [],
  domMessages = [],
  afterSeq = 0,
  maxChars = 10000,
  projectHint = "",
} = {}) {
  const cleanText = (v, limit = 2400) => {
    const s = String(v ?? "")
      .replace(/\[\[codex-max-next-instruction\]\][\s\S]*$/i, "")
      .replace(/\[\[next:[^\]]+\]\]/g, "")
      .trim();
    if (!s) return "";
    return s.length > limit ? `${s.slice(0, limit)}…（已截断）` : s;
  };

  let latestSeq = Number(afterSeq) || 0;
  const entries = [];

  if (Array.isArray(events) && events.length > 0) {
    for (const ev of events) {
      const seq = Number(ev?.seq || 0);
      if (seq > latestSeq) latestSeq = seq;
      if (seq <= afterSeq) continue;
      if (ev.type === "user/message") {
        const text = cleanText(ev.data?.text, 2200);
        if (text) entries.push(`[用户]\n${text}`);
      } else if (ev.type === "assistant/message") {
        const raw = String(ev.data?.text || "").trim();
        if (!raw || raw.startsWith(DOT_REPLY_MARKER)) continue;
        const text = cleanText(raw, 2800);
        if (text) entries.push(`[助手]\n${text}`);
      } else if (ev.type === "tool/call") {
        const name = String(ev.data?.name || "").trim();
        const input = cleanText(typeof ev.data?.input === "string" ? ev.data.input : JSON.stringify(ev.data?.input ?? ""), 240);
        if (name) entries.push(`[调用工具 ${name}] ${input}`);
      } else if (ev.type === "tool/result") {
        const out = cleanText(ev.data?.output, 320);
        if (out) entries.push(`[工具输出] ${out}`);
      }
    }
  }

  // Fallback to live visible DOM messages when sessionQuery has no unsent turns on first sync (e.g. remote SSH threads).
  let usedDomFallback = false;
  if (entries.length === 0 && afterSeq === 0 && Array.isArray(domMessages) && domMessages.length > 0) {
    usedDomFallback = true;
    for (const m of domMessages) {
      const raw = String(m?.text || "").trim();
      if (!raw || raw.startsWith(DOT_REPLY_MARKER)) continue;
      const text = cleanText(raw, m.role === "assistant" ? 2600 : 1800);
      if (text) entries.push(`${m.role === "assistant" ? "[助手]" : "[用户]"}\n${text}`);
    }
  }

  const kept = [];
  let total = 0;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const chunk = entries[i];
    if (kept.length > 0 && total + chunk.length + 2 > maxChars) break;
    kept.push(chunk);
    total += chunk.length + 2;
  }
  kept.reverse();

  const headerLines = [];
  const cwd = String(session?.cwd || "").trim();
  const branch = String(session?.gitBranch || "").trim();
  const title = String(session?.title || "").trim();
  if (cwd) headerLines.push(`- 本地项目目录：${cwd}${branch ? `（分支：${branch}）` : ""}`);
  else if (projectHint) headerLines.push(`- 当前本地项目：${projectHint}`);
  if (title) headerLines.push(`- 当前会话标题：${title}`);

  if (kept.length === 0) {
    if (afterSeq === 0 && headerLines.length > 0) {
      return {
        contextBlock: `【当前本地 Codex 上下文】\n${headerLines.join("\n")}`,
        turnCount: 0,
        latestSeq,
        usedDomFallback,
      };
    }
    return { contextBlock: "", turnCount: 0, latestSeq, usedDomFallback };
  }

  const metaPart = headerLines.length > 0 ? `${headerLines.join("\n")}\n` : "";
  const contextBlock =
    `【当前本地 Codex 对话上下文（请紧接下方记录继续处理用户本轮消息）】\n` +
    `${metaPart}- 最近本地对话记录（共 ${kept.length} 条）：\n\n` +
    kept.join("\n\n");

  return {
    contextBlock,
    turnCount: kept.length,
    latestSeq,
    usedDomFallback,
  };
}

if (typeof codexPlus !== "undefined" && typeof codexPlus.extension === "function") {
  codexPlus.extension({
    inject: {
      sessions: { required: false },
      sessionQuery: { required: false },
    },
    apply(ctx) {
      let modeByScope = { ...(ctx.storage.get(DOT_STORAGE_MODES, {}) || {}) };
      let turnsByScope = { ...(ctx.storage.get(DOT_STORAGE_TURNS, {}) || {}) };
      let lastCtxSeqByScope = { ...(ctx.storage.get(DOT_STORAGE_LAST_CTX_SEQ, {}) || {}) };
      let includeLocalContext = ctx.storage.get(DOT_STORAGE_CTX_ON, true) !== false;
      // Single source of truth synced with backend dataDir/prompt.json
      let promptPrefs = { enabled: true, text: DOT_DEFAULT_PREFIX, isDefault: true };
      let promptPrefsLoaded = false;

      let accountLabel = "";
      let collapsedScopes = new Set();
      let statusChecked = false;
      let syncInFlight = false;
      const activeJobScopes = new Map(); // jobId -> { scopeKey, turnId }
      const syncedDomSigByScope = new Map();

      function bareId(raw) {
        return String(raw || "").trim().replace(/^local:/i, "");
      }

      function currentScopeFromDom(composerRoot) {
        if (composerRoot?.getAttribute?.("data-composer-placement") === "home") return DOT_HOME_SCOPE;
        const marked = composerRoot
          ?.querySelector?.("[data-above-composer-conversation-id]")
          ?.getAttribute?.("data-above-composer-conversation-id");
        if (marked) return bareId(marked) || DOT_HOME_SCOPE;
        const liveId = bareId(ctx.currentSessionId?.() || "");
        return liveId || DOT_HOME_SCOPE;
      }

      function isDotActive(scopeKey) {
        return Boolean(modeByScope[scopeKey || DOT_HOME_SCOPE]);
      }

      function saveModes() {
        const entries = Object.entries(modeByScope).filter(([, v]) => Boolean(v)).slice(-32);
        modeByScope = Object.fromEntries(entries);
        ctx.storage.set(DOT_STORAGE_MODES, modeByScope);
      }

      function saveTurns() {
        const entries = Object.entries(turnsByScope)
          .filter(([, list]) => Array.isArray(list) && list.length > 0)
          .slice(-16)
          .map(([k, list]) => [k, list.slice(-24)]);
        turnsByScope = Object.fromEntries(entries);
        ctx.storage.set(DOT_STORAGE_TURNS, turnsByScope);
      }

      function saveCtxSeqs() {
        const entries = Object.entries(lastCtxSeqByScope)
          .filter(([, v]) => Number(v) > 0)
          .slice(-32);
        lastCtxSeqByScope = Object.fromEntries(entries);
        ctx.storage.set(DOT_STORAGE_LAST_CTX_SEQ, lastCtxSeqByScope);
      }

      function getTurns(scopeKey) {
        const list = turnsByScope[scopeKey];
        return Array.isArray(list) ? list : [];
      }

      function effectivePrefixText() {
        return typeof promptPrefs.text === "string" ? promptPrefs.text : DOT_DEFAULT_PREFIX;
      }

      function activePrefixLabel() {
        if (!promptPrefs.enabled) return "无前缀";
        return dotChatExtractPrefixBadge(effectivePrefixText());
      }

      async function ensurePromptPrefsLoaded() {
        if (promptPrefsLoaded) return;
        promptPrefsLoaded = true;
        try {
          const loaded = await ctx.backend.call("getPromptPrefs", {});
          if (loaded && typeof loaded.text === "string") {
            promptPrefs = {
              enabled: Boolean(loaded.enabled),
              text: loaded.text,
              isDefault: Boolean(loaded.isDefault),
            };
            syncAllComposers(true);
          }
        } catch {
          promptPrefsLoaded = false;
        }
      }

      function findEditorIn(root) {
        if (!root) return null;
        return root.querySelector('[data-codex-composer], .ProseMirror, [contenteditable="true"], textarea');
      }

      function readEditorText(editor) {
        if (!editor) return "";
        return String(editor.tagName === "TEXTAREA" ? editor.value : editor.innerText || "").trim();
      }

      function clearEditor(editor) {
        if (!editor) return;
        if (editor.tagName === "TEXTAREA") {
          editor.value = "";
          editor.dispatchEvent(new Event("input", { bubbles: true }));
          return;
        }
        editor.focus();
        document.execCommand("selectAll");
        document.execCommand("delete");
      }

      function setEditorText(editor, text) {
        if (!editor) return;
        clearEditor(editor);
        if (editor.tagName === "TEXTAREA") {
          editor.value = text;
          editor.dispatchEvent(new Event("input", { bubbles: true }));
          return;
        }
        editor.focus();
        document.execCommand("insertText", false, text);
      }

      function visibleComposerRoots() {
        return [...document.querySelectorAll("[data-codex-composer-root]")].filter(
          (n) => !n.closest("[data-codex-plus-ext]") && (n.getBoundingClientRect?.().width ?? 0) > 0,
        );
      }

      function readHomeProjectHint(composerRoot) {
        if (!composerRoot) return "";
        const parent = composerRoot.parentElement;
        if (!parent) return "";
        const candidates = [...parent.querySelectorAll("button, [role='button'], span")].filter(
          (n) => !composerRoot.contains(n) && !n.closest("[data-codex-plus-ext]"),
        );
        for (const el of candidates) {
          const txt = String(el.textContent || "").trim();
          if (!txt || txt.length > 64) continue;
          if (/^(此计算机|本机|Local|···|\.\.\.|全部环境)$/.test(txt)) continue;
          if (/^[A-Za-z0-9._-]+$/.test(txt) || txt.includes("/")) return txt;
        }
        return "";
      }

      function scrapeDomConversationMessages() {
        const scroll = document.querySelector(".thread-scroll-container");
        if (!scroll) return [];
        const nodes = [...scroll.querySelectorAll("[data-local-conversation-user-anchor], [data-response-annotation-target]")]
          .filter((n) => !n.closest("[data-codex-plus-ext]"));
        const out = [];
        for (const node of nodes) {
          const isUser = node.matches("[data-local-conversation-user-anchor]");
          if (!isUser && !node.querySelector(':scope > [data-conversation-role="assistant"]')) continue;
          const body = isUser
            ? node.querySelector("[data-user-message-bubble]") || node
            : node.querySelector('[data-markdown-text-style="assistant-message"]') ||
              node.querySelector('[class*="MarkdownRoot"]') ||
              node;
          const text = String(body?.innerText || body?.textContent || "").trim();
          if (text) out.push({ role: isUser ? "user" : "assistant", text });
        }
        return out.slice(-12);
      }

      async function collectLocalContext(scopeKey, composerRoot) {
        if (!includeLocalContext) {
          return { contextBlock: "", turnCount: 0, latestSeq: lastCtxSeqByScope[scopeKey] || 0, domSig: "" };
        }
        if (scopeKey === DOT_HOME_SCOPE) {
          const projectHint = readHomeProjectHint(composerRoot);
          if (!projectHint || syncedDomSigByScope.get(DOT_HOME_SCOPE) === projectHint) {
            return { contextBlock: "", turnCount: 0, latestSeq: 0, domSig: projectHint };
          }
          return {
            contextBlock: `【当前本地 Codex 上下文】\n- 当前选中的本地项目：${projectHint}`,
            turnCount: 0,
            latestSeq: 0,
            domSig: projectHint,
          };
        }

        const prevSeq = Number(lastCtxSeqByScope[scopeKey] || 0);
        let session = null;
        let events = [];
        if (typeof ctx.sessionQuery?.readSession === "function") {
          try {
            const res = await ctx.sessionQuery.readSession(scopeKey);
            session = res?.session || null;
            events = Array.isArray(res?.events) ? res.events : [];
          } catch {
            // Fall through to DOM scrape fallback
          }
        }

        const domMessages = scrapeDomConversationMessages();
        const domSig = domMessages.map((m) => `${m.role}:${m.text.length}:${m.text.slice(-24)}`).join("|");
        // If sessionQuery gave nothing new AND DOM has changed since last sync, use DOM delta!
        const effectiveDom = prevSeq === 0 || (events.length === 0 && domSig && syncedDomSigByScope.get(scopeKey) !== domSig)
          ? domMessages
          : [];
        const built = dotChatBuildContextBlock({
          session,
          events,
          domMessages: effectiveDom,
          afterSeq: effectiveDom.length > 0 && events.length === 0 ? 0 : prevSeq,
        });
        return { ...built, domSig };
      }

      // ---------------------------------------------------------------- Composer Footer Mounting
      // 1) OFF state: mount idle pill immediately AFTER `完全访问` (or `+`) on the bottom-left.
      // 2) ON state: hide all native footer children via CSS and show our dedicated full-width Dot bar!
      function findLeftInsertPoint(footer) {
        const target =
          footer.querySelector('[data-composer-navigation-target="permissions"]') ||
          footer.querySelector('[data-composer-navigation-target="add-context"]');
        if (!target) return null;
        let node = target;
        while (node.parentElement && node.parentElement !== footer) {
          const disp = getComputedStyle(node.parentElement).display || "";
          if (disp.includes("flex") && node.parentElement.children.length >= 2) {
            return { parent: node.parentElement, after: node };
          }
          node = node.parentElement;
        }
        return target.parentElement ? { parent: target.parentElement, after: target } : null;
      }

      function closePromptPopover() {
        document.getElementById(DOT_POPOVER_ID)?.remove();
      }

      function openPromptPopover(anchorBtn) {
        const existing = document.getElementById(DOT_POPOVER_ID);
        if (existing) {
          existing.remove();
          return;
        }
        void ensurePromptPrefsLoaded();

        const pop = document.createElement("div");
        pop.id = DOT_POPOVER_ID;
        pop.className = "codex-dot-popover";
        pop.setAttribute("data-codex-plus-ext", "dot-chat");
        pop.addEventListener("click", (e) => e.stopPropagation());
        pop.addEventListener("keydown", (e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            closePromptPopover();
          }
        });

        let draftEnabled = Boolean(promptPrefs.enabled);

        const head = document.createElement("div");
        head.className = "codex-dot-pop-head";
        const title = document.createElement("span");
        title.textContent = "自定义发给 Dot 的提示词";
        const toggleBtn = document.createElement("button");
        toggleBtn.type = "button";
        const syncToggleText = () => {
          toggleBtn.className = "codex-dot-mini-btn" + (draftEnabled ? " primary" : "");
          toggleBtn.textContent = draftEnabled ? "附加前缀：开" : "附加前缀：关（原话）";
        };
        syncToggleText();
        toggleBtn.addEventListener("click", () => {
          draftEnabled = !draftEnabled;
          syncToggleText();
        });
        head.appendChild(title);
        head.appendChild(toggleBtn);
        pop.appendChild(head);

        const ta = document.createElement("textarea");
        ta.className = "codex-dot-pop-ta";
        ta.rows = 4;
        ta.placeholder = "留空则按原话直发；默认派发 gpt-6.3-astra 子代理…";
        ta.value = effectivePrefixText();
        pop.appendChild(ta);

        const tip = document.createElement("div");
        tip.className = "codex-dot-pop-tip";
        tip.textContent = "保存后同时作用于直连 Dot 对话与 MCP 工具（⌘/Ctrl+Enter 保存，Esc 关闭）。";
        pop.appendChild(tip);

        const saveNow = async () => {
          const val = ta.value;
          const nextEnabled = draftEnabled && val.trim().length > 0;
          try {
            const saved = await ctx.backend.call("setPromptPrefs", { enabled: nextEnabled, text: val });
            if (saved && typeof saved.text === "string") {
              promptPrefs = { enabled: Boolean(saved.enabled), text: saved.text, isDefault: Boolean(saved.isDefault) };
            } else {
              promptPrefs = { enabled: nextEnabled, text: val, isDefault: false };
            }
            promptPrefsLoaded = true;
            closePromptPopover();
            syncAllComposers(true);
            ctx.toast(promptPrefs.enabled ? `提示词已保存（${activePrefixLabel()}）` : "已关闭前缀，将按原话直发", { type: "success" });
          } catch (err) {
            ctx.toast(`保存提示词失败：${String(err?.message || err)}`, { type: "error" });
          }
        };

        ta.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            void saveNow();
          }
        });

        const foot = document.createElement("div");
        foot.className = "codex-dot-pop-foot";

        const resetBtn = document.createElement("button");
        resetBtn.type = "button";
        resetBtn.className = "codex-dot-mini-btn";
        resetBtn.textContent = "恢复默认 (gpt-6.3-astra)";
        resetBtn.addEventListener("click", async () => {
          try {
            const saved = await ctx.backend.call("setPromptPrefs", { reset: true });
            promptPrefs = saved && typeof saved.text === "string"
              ? { enabled: Boolean(saved.enabled), text: saved.text, isDefault: true }
              : { enabled: true, text: DOT_DEFAULT_PREFIX, isDefault: true };
            promptPrefsLoaded = true;
            closePromptPopover();
            syncAllComposers(true);
            ctx.toast("已恢复默认提示词（gpt-6.3-astra）", { type: "info" });
          } catch (err) {
            ctx.toast(`恢复失败：${String(err?.message || err)}`, { type: "error" });
          }
        });

        const rightBtns = document.createElement("div");
        rightBtns.style.cssText = "display:inline-flex;gap:6px;";
        const cancelBtn = document.createElement("button");
        cancelBtn.type = "button";
        cancelBtn.className = "codex-dot-mini-btn";
        cancelBtn.textContent = "取消";
        cancelBtn.addEventListener("click", closePromptPopover);

        const saveBtn = document.createElement("button");
        saveBtn.type = "button";
        saveBtn.className = "codex-dot-mini-btn primary";
        saveBtn.textContent = "保存";
        saveBtn.addEventListener("click", () => void saveNow());

        rightBtns.appendChild(cancelBtn);
        rightBtns.appendChild(saveBtn);
        foot.appendChild(resetBtn);
        foot.appendChild(rightBtns);
        pop.appendChild(foot);

        document.body.appendChild(pop);
        const rect = anchorBtn.getBoundingClientRect();
        const width = Math.min(380, window.innerWidth - 24);
        const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
        const bottom = Math.max(12, window.innerHeight - rect.top + 8);
        pop.style.width = `${Math.round(width)}px`;
        pop.style.left = `${Math.round(left)}px`;
        pop.style.bottom = `${Math.round(bottom)}px`;
        requestAnimationFrame(() => ta.focus());
      }

      function renderDotActiveBar(bar, root, scopeKey) {
        const running = getTurns(scopeKey).find((t) => t.status === "waiting" || t.status === "streaming");
        const renderSig = `${scopeKey}|${promptPrefs.enabled}|${activePrefixLabel()}|${includeLocalContext}|${lastCtxSeqByScope[scopeKey] || 0}|${running ? running.elapsedSeconds : "idle"}`;
        if (bar.dataset.renderSig === renderSig) return;
        bar.dataset.renderSig = renderSig;
        bar.textContent = "";

        const left = document.createElement("div");
        left.className = "codex-dot-bar-left";

        // 1. Active Dot pill (click to exit back to normal Codex controls)
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className = "codex-dot-v1-pill";
        pill.dataset.active = "true";
        pill.setAttribute("aria-pressed", "true");
        pill.title = "当前处于云端 Dot 直连模式，点击切回普通 Codex 对话";
        pill.innerHTML = `<span class="codex-dot-v1-led"></span>${DOT_CLOUD_SVG}<span>Dot</span>`;
        pill.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          closePromptPopover();
          toggleDotMode(scopeKey, false);
        });
        left.appendChild(pill);

        // 2. Customizable prompt prefix trigger (opens top-level fixed popover on document.body)
        const promptChip = document.createElement("button");
        promptChip.type = "button";
        promptChip.className = "codex-dot-v1-sub codex-dot-prompt-trigger";
        promptChip.textContent = `提示词: ${activePrefixLabel()} ⌄`;
        promptChip.title = "点击打开编辑框，自定义发给 Dot 的前缀提示词或关闭前缀";
        promptChip.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          openPromptPopover(promptChip);
        });
        left.appendChild(promptChip);

        // 3. Local conversation context toggle (shown in existing sessions)
        if (scopeKey !== DOT_HOME_SCOPE) {
          const ctxBtn = document.createElement("button");
          ctxBtn.type = "button";
          ctxBtn.className = "codex-dot-v1-sub" + (includeLocalContext ? " is-on" : "");
          ctxBtn.textContent = includeLocalContext ? "📎 自动带上下文" : "📎 不带上下文";
          ctxBtn.title = includeLocalContext
            ? "发给 Dot 时自动附带当前 Codex 会话的本地目录和最近对话；点击可关闭（Shift+点击重传完整上下文）"
            : "当前仅发本轮文本，不附带本地对话；点击重新开启";
          ctxBtn.addEventListener("click", (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (e.shiftKey) {
              delete lastCtxSeqByScope[scopeKey];
              syncedDomSigByScope.delete(scopeKey);
              saveCtxSeqs();
              includeLocalContext = true;
              ctx.storage.set(DOT_STORAGE_CTX_ON, true);
              syncAllComposers(true);
              ctx.toast("下次发给 Dot 将重新附带完整本地对话上下文", { type: "info" });
              return;
            }
            includeLocalContext = !includeLocalContext;
            ctx.storage.set(DOT_STORAGE_CTX_ON, includeLocalContext);
            syncAllComposers(true);
            ctx.toast(includeLocalContext ? "已开启：发给 Dot 自动带当前会话上下文" : "已关闭：仅发本句给 Dot", { type: "info" });
          });
          left.appendChild(ctxBtn);
        }

        const right = document.createElement("div");
        right.className = "codex-dot-bar-right";

        const statusChip = document.createElement("span");
        statusChip.className = "codex-dot-right-chip";
        statusChip.textContent = running ? `⏳ Dot 思考中 ${running.elapsedSeconds || 0}s` : "☁️ 云端已连";
        statusChip.title = accountLabel ? `已授权账号：${accountLabel}` : "直连官方 ChatGPT Dot 主房间";
        right.appendChild(statusChip);

        // Dedicated emerald Dot send button (zero risk of hitting normal Codex submit!)
        const sendBtn = document.createElement("button");
        sendBtn.type = "button";
        sendBtn.className = "codex-dot-send-btn";
        sendBtn.setAttribute("aria-label", "发送给云端 Dot");
        sendBtn.title = "直接发送给云端 Dot（Enter）";
        sendBtn.textContent = "↑";
        sendBtn.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
          const editor = findEditorIn(root);
          const text = readEditorText(editor);
          if (!text) {
            ctx.toast("请先在上方输入框输入要发给 Dot 的文本", { type: "info" });
            editor?.focus?.();
            return;
          }
          clearEditor(editor);
          void submitDotPrompt(text, scopeKey, root);
        });
        right.appendChild(sendBtn);

        bar.appendChild(left);
        bar.appendChild(right);
      }

      function syncAllComposers(forceBarRefresh = false) {
        for (const root of document.querySelectorAll("[data-codex-composer-root]")) {
          if (root.closest("[data-codex-plus-ext]")) continue;
          const scopeKey = currentScopeFromDom(root);
          const on = isDotActive(scopeKey);
          const want = on ? "on" : "off";
          if (root.getAttribute("data-codex-dot-mode") !== want) {
            root.setAttribute("data-codex-dot-mode", want);
          }

          const footer = root.querySelector("[data-composer-footer-responsive]");
          if (!footer) continue;

          // Ensure idle trigger pill sits right after `完全访问` on the bottom-left
          let idlePill = footer.querySelector(':scope [data-codex-dot-idle-trigger="true"]');
          if (!idlePill) {
            const point = findLeftInsertPoint(footer);
            if (point?.parent) {
              idlePill = document.createElement("button");
              idlePill.type = "button";
              idlePill.className = "codex-dot-v1-pill";
              idlePill.dataset.active = "false";
              idlePill.setAttribute("data-codex-dot-idle-trigger", "true");
              idlePill.setAttribute("data-codex-plus-ext", "dot-chat");
              idlePill.title = "点击切到云端 Dot 直连模式（不经当前模型传话、0% Codex 额度）";
              idlePill.innerHTML = `<span class="codex-dot-v1-led"></span>${DOT_CLOUD_SVG}<span>Dot</span>`;
              idlePill.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                toggleDotMode(currentScopeFromDom(root), true);
              });
              point.parent.insertBefore(idlePill, point.after.nextSibling);
            }
          }

          // Ensure dedicated active Dot bar exists as direct child of footer
          let bar = footer.querySelector(':scope > [data-codex-dot-bar="true"]');
          if (!bar) {
            bar = document.createElement("div");
            bar.className = "codex-dot-active-bar";
            bar.setAttribute("data-codex-dot-bar", "true");
            bar.setAttribute("data-codex-plus-ext", "dot-chat");
            footer.appendChild(bar);
          }
          if (on) {
            if (forceBarRefresh) bar.dataset.renderSig = "";
            renderDotActiveBar(bar, root, scopeKey);
          }
        }
      }

      let threadSlot = null;
      let homeSlot = null;

      function refreshAllUi() {
        syncAllComposers(true);
        threadSlot?.refresh?.();
        homeSlot?.refresh?.();
      }

      function refreshStreamsOnly() {
        syncAllComposers(false);
        threadSlot?.refresh?.();
        homeSlot?.refresh?.();
      }

      async function probeLightStatus() {
        void ensurePromptPrefsLoaded();
        if (statusChecked) return;
        statusChecked = true;
        try {
          const st = await ctx.backend.call("status", { live: true });
          if (st?.account?.emailMasked) accountLabel = st.account.emailMasked;
          if (st?.authorized && st?.dot && !st.dot.available) {
            ctx.toast("当前账号尚未开通主 Dot，请先在设置页点击「去网页端开通 Dot」", { type: "warn" });
          } else if (!st?.authorized && !st?.fallbackActive) {
            ctx.toast("尚未登录 ChatGPT 账号，请先在管理器「Dot 协作者」里授权登录", { type: "warn" });
          }
          syncAllComposers(true);
        } catch {
          statusChecked = false;
        }
      }

      function toggleDotMode(scopeKey, explicitNext) {
        const key = scopeKey || DOT_HOME_SCOPE;
        const next = typeof explicitNext === "boolean" ? explicitNext : !isDotActive(key);
        modeByScope[key] = next;
        if (!next) closePromptPopover();
        saveModes();
        refreshAllUi();
        if (next) {
          void probeLightStatus();
          const root = visibleComposerRoots()[0];
          requestAnimationFrame(() => findEditorIn(root)?.focus?.());
        }
      }

      function hasRunningJobs() {
        for (const list of Object.values(turnsByScope)) {
          if (Array.isArray(list) && list.some((t) => t.status === "waiting" || t.status === "streaming")) return true;
        }
        return false;
      }

      async function maybeSyncTurnToCodexSession(scopeKey, turn) {
        if (!scopeKey || scopeKey === DOT_HOME_SCOPE || turn.syncedToCodex || !turn.replyText) return;
        if (typeof ctx.sessions?.append !== "function") return;
        try {
          await ctx.sessions.append(scopeKey, [
            turn.prompt,
            { role: "assistant", text: `${DOT_REPLY_MARKER}\n\n${turn.replyText}` },
          ]);
          turn.syncedToCodex = true;
          saveTurns();
          refreshStreamsOnly();
        } catch {
          // Non-fatal: reply stays visible in thread.bottom & persisted in ctx.storage.
        }
      }

      function applyJobSnapshot(snap) {
        if (!snap || !snap.jobId) return;
        const ref = activeJobScopes.get(snap.jobId);
        const scopeKey = ref?.scopeKey || snap.scopeKey || DOT_HOME_SCOPE;
        const list = getTurns(scopeKey);
        const turn = (ref && list.find((t) => t.id === ref.turnId)) || list.find((t) => t.jobId === snap.jobId);
        if (!turn) return;

        const prevTextLen = String(turn.replyText || "").length;
        const prevStatus = turn.status;
        turn.status = snap.status || turn.status;
        turn.phase = snap.phase || turn.phase;
        turn.elapsedSeconds = Number(snap.elapsedSeconds ?? turn.elapsedSeconds ?? 0);
        if (snap.ackText) turn.ackText = snap.ackText;
        if (typeof snap.replyText === "string" && snap.replyText) turn.replyText = snap.replyText;
        if (snap.sentAt) turn.sentAt = snap.sentAt;
        if (snap.error) turn.error = snap.error;
        if (snap.account) accountLabel = snap.account;

        if (turn.status === "done" || turn.status === "timeout" || turn.status === "cancelled" || turn.status === "error") {
          activeJobScopes.delete(snap.jobId);
        }
        saveTurns();

        if (turn.status === "done" && prevStatus !== "done") {
          void maybeSyncTurnToCodexSession(scopeKey, turn);
        }

        const shouldAutoScroll = String(turn.replyText || "").length !== prevTextLen || prevStatus !== turn.status;
        refreshStreamsOnly();
        if (shouldAutoScroll) scrollStreamToBottom(scopeKey);
      }

      function scrollStreamToBottom(scopeKey) {
        requestAnimationFrame(() => {
          if (scopeKey === DOT_HOME_SCOPE) {
            const box = document.querySelector(".codex-dot-home-scroll");
            if (box) box.scrollTop = box.scrollHeight;
          } else {
            const scroll = document.querySelector(".thread-scroll-container");
            if (scroll) scroll.scrollTop = scroll.scrollHeight;
          }
        });
      }

      async function submitDotPrompt(rawText, scopeKey, composerRoot = null) {
        const prompt = String(rawText || "").trim();
        if (!prompt) return;
        const key = scopeKey || DOT_HOME_SCOPE;
        closePromptPopover();
        collapsedScopes.delete(key);
        await ensurePromptPrefsLoaded();

        const ctxPacket = await collectLocalContext(key, composerRoot || visibleComposerRoots()[0]);

        const turn = {
          id: `dt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          jobId: "",
          prompt,
          replyText: "",
          ackText: "",
          status: "waiting",
          phase: "sending",
          elapsedSeconds: 0,
          useDefaultPrefix: Boolean(promptPrefs.enabled && effectivePrefixText().trim()),
          prefixLabel: activePrefixLabel(),
          contextCount: ctxPacket.turnCount || 0,
          contextIncluded: Boolean(ctxPacket.contextBlock),
          sentAt: "",
          error: "",
          syncedToCodex: false,
          fromHistory: false,
          createdAt: new Date().toISOString(),
        };
        turnsByScope[key] = [...getTurns(key), turn];
        saveTurns();
        refreshStreamsOnly();
        scrollStreamToBottom(key);

        try {
          const snap = await ctx.backend.call("sendMessage", {
            prompt,
            contextBlock: ctxPacket.contextBlock || "",
            useDefaultPrefix: Boolean(promptPrefs.enabled),
            prefixOverride: effectivePrefixText(),
            scopeKey: key,
          });
          if (ctxPacket.latestSeq > 0) {
            lastCtxSeqByScope[key] = ctxPacket.latestSeq;
            saveCtxSeqs();
          }
          if (ctxPacket.domSig) syncedDomSigByScope.set(key, ctxPacket.domSig);

          turn.jobId = snap.jobId || "";
          if (turn.jobId) activeJobScopes.set(turn.jobId, { scopeKey: key, turnId: turn.id });
          applyJobSnapshot(snap);
        } catch (err) {
          turn.status = "error";
          turn.phase = "error";
          turn.error = String(err?.message || err || "发送失败");
          saveTurns();
          refreshStreamsOnly();
          ctx.toast(`Dot 发送失败：${turn.error}`, { type: "error" });
        }
      }

      async function syncCloudHistory(scopeKey) {
        if (syncInFlight) return;
        syncInFlight = true;
        refreshStreamsOnly();
        try {
          const res = await ctx.backend.call("fetchHistory", { limit: 12 });
          if (res?.account) accountLabel = res.account;
          const msgs = Array.isArray(res?.messages) ? res.messages : [];
          if (msgs.length === 0) {
            ctx.toast("云端主 Dot 房间暂无历史消息", { type: "info" });
            return;
          }
          const paired = [];
          for (const m of msgs) {
            if (m.role === "user") {
              paired.push({
                id: `hist_${m.id}`,
                jobId: "",
                prompt: m.text,
                replyText: "",
                ackText: "",
                status: "done",
                phase: "done",
                elapsedSeconds: 0,
                useDefaultPrefix: false,
                prefixLabel: "云端同步",
                contextCount: 0,
                contextIncluded: false,
                sentAt: m.created_at,
                error: "",
                syncedToCodex: true,
                fromHistory: true,
                createdAt: m.created_at,
              });
            } else {
              const last = paired[paired.length - 1];
              if (last && !last.replyText) {
                last.replyText = m.text;
              } else if (last && last.fromHistory) {
                last.replyText = `${last.replyText}\n\n${m.text}`;
              } else {
                paired.push({
                  id: `hist_${m.id}`,
                  jobId: "",
                  prompt: "",
                  replyText: m.text,
                  ackText: "",
                  status: "done",
                  phase: "done",
                  elapsedSeconds: 0,
                  useDefaultPrefix: false,
                  prefixLabel: "云端同步",
                  contextCount: 0,
                  contextIncluded: false,
                  sentAt: m.created_at,
                  error: "",
                  syncedToCodex: true,
                  fromHistory: true,
                  createdAt: m.created_at,
                });
              }
            }
          }
          const key = scopeKey || DOT_HOME_SCOPE;
          const localActive = getTurns(key).filter((t) => !t.fromHistory);
          const localSentTimes = localActive.map((t) => Date.parse(t.sentAt || "")).filter(Number.isFinite);
          const dedupedHistory = paired.filter((h) => {
            const ht = Date.parse(h.sentAt || "");
            if (Number.isFinite(ht) && localSentTimes.some((lt) => Math.abs(lt - ht) < 3000)) return false;
            return !localActive.some((l) => l.prompt && h.prompt && h.prompt.endsWith(l.prompt));
          });
          turnsByScope[key] = [...dedupedHistory.slice(-8), ...localActive];
          collapsedScopes.delete(key);
          saveTurns();
          refreshStreamsOnly();
          scrollStreamToBottom(key);
          ctx.toast(`已同步云端最近 ${msgs.length} 条 Dot 消息`, { type: "success" });
        } catch (err) {
          ctx.toast(`同步云端失败：${String(err?.message || err)}`, { type: "error" });
        } finally {
          syncInFlight = false;
          refreshStreamsOnly();
        }
      }

      async function copyText(text, okMsg = "已复制到剪贴板") {
        try {
          await navigator.clipboard.writeText(String(text || ""));
          ctx.toast(okMsg, { type: "success" });
        } catch {
          ctx.toast("复制失败，请手动选中复制", { type: "warn" });
        }
      }

      function handoffReplyToLocalCodex(turn, scopeKey) {
        toggleDotMode(scopeKey, false);
        const root = visibleComposerRoots()[0];
        const editor = findEditorIn(root);
        const snippet = `请参考下面云端 Dot 给出的方案，帮我在当前本地项目里检查并落地修改：\n\n${turn.replyText}`;
        if (editor) {
          setEditorText(editor, snippet);
          ctx.toast("已切回本地 Codex 并填入输入框，按回车即可让本地模型落地", { type: "info" });
        } else {
          void copyText(snippet, "已切回本地 Codex，方案已复制到剪贴板");
        }
      }

      // ---------------------------------------------------------------- Styles
      ctx.effect(() => {
        let style = document.getElementById(DOT_CHAT_STYLE_ID);
        if (!style) {
          style = document.createElement("style");
          style.id = DOT_CHAT_STYLE_ID;
          style.setAttribute("data-codex-plus-ext", "dot-chat");
          document.head.appendChild(style);
        }
        style.textContent = `
          /* Keep the text editor row 100% visible & untouched; hide ONLY non-editor normal-chat control elements! */
          [data-codex-composer-root][data-codex-dot-mode="on"] [data-composer-footer-responsive] > :not([data-codex-dot-bar="true"]):not([data-codex-composer]):not(.ProseMirror):not([contenteditable="true"]):not(textarea):not(:has([data-codex-composer], .ProseMirror, [contenteditable="true"], textarea)) {
            display: none !important;
          }
          [data-codex-composer-root][data-codex-dot-mode="on"] [data-composer-navigation-target="add-context"],
          [data-codex-composer-root][data-codex-dot-mode="on"] [data-composer-navigation-target="permissions"],
          [data-codex-composer-root][data-codex-dot-mode="on"] [data-composer-navigation-target="reasoning"],
          [data-codex-composer-root][data-codex-dot-mode="on"] .codex-plus-relay-fast-btn,
          [data-codex-composer-root][data-codex-dot-mode="on"] [data-codex-dot-idle-trigger="true"] {
            display: none !important;
          }
          [data-codex-composer-root][data-codex-dot-mode="on"] [data-composer-footer-responsive] > [data-codex-dot-bar="true"] {
            grid-column: 1 / -1 !important;
            width: 100% !important;
            display: flex !important;
            align-items: center !important;
            justify-content: space-between !important;
            padding-top: 4px;
          }
          [data-codex-composer-root][data-codex-dot-mode="off"] [data-codex-dot-bar="true"],
          [data-codex-composer-root]:not([data-codex-dot-mode="on"]) [data-codex-dot-bar="true"] {
            display: none !important;
          }
          [data-codex-composer-root][data-codex-dot-mode="on"] [data-composer-surface-variant],
          [data-codex-composer-root][data-codex-dot-mode="on"]:not(:has([data-composer-surface-variant])) form {
            box-shadow: 0 0 0 1.5px color-mix(in srgb, #10b981 42%, transparent);
          }

          .codex-dot-active-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            width: 100%;
            min-height: 28px;
          }
          .codex-dot-bar-left,
          .codex-dot-bar-right {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            flex-wrap: wrap;
          }
          .codex-dot-v1-pill {
            display: inline-flex;
            align-items: center;
            gap: 5px;
            height: 26px;
            padding: 0 9px;
            margin-left: 2px;
            border-radius: 999px;
            border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
            background: transparent;
            color: var(--color-token-text-secondary, currentColor);
            font-size: 12px;
            font-weight: 550;
            line-height: 1;
            cursor: pointer;
            user-select: none;
            transition: background-color 120ms ease, color 120ms ease, border-color 120ms ease, opacity 120ms ease;
          }
          .codex-dot-v1-pill:hover {
            background: var(--color-token-list-hover-background, color-mix(in srgb, currentColor 8%, transparent));
          }
          .codex-dot-v1-pill[data-active="false"] {
            opacity: 0.78;
          }
          .codex-dot-v1-pill[data-active="true"] {
            opacity: 1;
            margin-left: 0;
            color: #059669;
            background: color-mix(in srgb, #10b981 13%, transparent);
            border-color: color-mix(in srgb, #10b981 38%, transparent);
          }
          .dark .codex-dot-v1-pill[data-active="true"],
          html[data-theme="dark"] .codex-dot-v1-pill[data-active="true"] {
            color: #34d399;
          }
          .codex-dot-v1-led {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background: currentColor;
            opacity: 0.5;
            flex: none;
          }
          .codex-dot-v1-pill[data-active="true"] .codex-dot-v1-led {
            opacity: 1;
            background: #10b981;
            animation: codexDotPulse 1.8s ease-in-out infinite;
          }
          @keyframes codexDotPulse {
            0%, 100% { opacity: 1; transform: scale(1); }
            50% { opacity: 0.42; transform: scale(0.85); }
          }
          .codex-dot-v1-sub {
            display: inline-flex;
            align-items: center;
            height: 24px;
            padding: 0 8px;
            border-radius: 999px;
            border: 1px solid color-mix(in srgb, currentColor 11%, transparent);
            background: transparent;
            color: var(--color-token-text-secondary, currentColor);
            font-size: 11.5px;
            cursor: pointer;
            opacity: 0.88;
          }
          .codex-dot-v1-sub:hover {
            opacity: 1;
            background: var(--color-token-list-hover-background, color-mix(in srgb, currentColor 8%, transparent));
          }
          .codex-dot-v1-sub.is-on {
            color: #059669;
            border-color: color-mix(in srgb, #10b981 30%, transparent);
            background: color-mix(in srgb, #10b981 8%, transparent);
          }
          .dark .codex-dot-v1-sub.is-on,
          html[data-theme="dark"] .codex-dot-v1-sub.is-on {
            color: #34d399;
          }
          .codex-dot-right-chip {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            height: 24px;
            padding: 0 8px;
            border-radius: 999px;
            font-size: 11.5px;
            font-weight: 550;
            color: #059669;
            background: color-mix(in srgb, #10b981 11%, transparent);
            white-space: nowrap;
          }
          .dark .codex-dot-right-chip,
          html[data-theme="dark"] .codex-dot-right-chip {
            color: #34d399;
          }
          .codex-dot-send-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 28px;
            height: 28px;
            border: 0;
            border-radius: 999px;
            background: #059669;
            color: #ffffff;
            font-size: 14px;
            font-weight: 700;
            line-height: 1;
            cursor: pointer;
            flex: none;
            transition: background-color 120ms ease, transform 100ms ease;
          }
          .codex-dot-send-btn:hover { background: #047857; }
          .codex-dot-send-btn:active { transform: scale(0.95); }

          /* Top-level fixed custom prompt popover (mounted on document.body so never clipped by overflow:hidden) */
          .codex-dot-popover {
            position: fixed;
            z-index: 2147483645;
            padding: 12px 13px;
            border-radius: 14px;
            border: 1px solid var(--color-token-border-light, color-mix(in srgb, currentColor 16%, transparent));
            background: var(--color-token-main-surface-primary, var(--codex-plus-bg-elevated, #ffffff));
            color: var(--color-token-text-primary, #111827);
            box-shadow: 0 14px 36px rgba(0, 0, 0, 0.24);
            display: flex;
            flex-direction: column;
            gap: 8px;
          }
          .codex-dot-pop-head,
          .codex-dot-pop-foot {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 6px;
            font-size: 12px;
            font-weight: 600;
          }
          .codex-dot-pop-ta {
            width: 100%;
            box-sizing: border-box;
            resize: vertical;
            min-height: 76px;
            padding: 8px 10px;
            border-radius: 9px;
            border: 1px solid var(--color-token-border-light, color-mix(in srgb, currentColor 18%, transparent));
            background: var(--color-token-bg-primary, transparent);
            color: inherit;
            font: 12.5px/1.5 -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif;
            outline: none;
          }
          .codex-dot-pop-ta:focus { border-color: #10b981; }
          .codex-dot-pop-tip {
            font-size: 11px;
            color: var(--color-token-text-secondary, currentColor);
            opacity: 0.78;
          }

          /* In-place conversation stream */
          .codex-dot-stream {
            width: min(100%, var(--thread-content-max-width, 768px));
            margin: 0 auto 10px;
            display: flex;
            flex-direction: column;
            gap: 10px;
            font-size: 13.5px;
            line-height: 1.6;
            color: var(--color-token-text-primary, inherit);
          }
          .codex-dot-stream-bar {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 6px 11px;
            border-radius: 12px;
            border: 1px solid color-mix(in srgb, #10b981 28%, transparent);
            background: color-mix(in srgb, #10b981 7%, transparent);
            font-size: 12px;
          }
          .codex-dot-stream-title {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            font-weight: 600;
            color: #059669;
          }
          .dark .codex-dot-stream-title,
          html[data-theme="dark"] .codex-dot-stream-title {
            color: #34d399;
          }
          .codex-dot-bar-actions {
            display: inline-flex;
            align-items: center;
            gap: 6px;
          }
          .codex-dot-mini-btn {
            border: 1px solid color-mix(in srgb, currentColor 14%, transparent);
            background: transparent;
            color: var(--color-token-text-secondary, currentColor);
            border-radius: 7px;
            padding: 2px 8px;
            font-size: 11.5px;
            cursor: pointer;
          }
          .codex-dot-mini-btn:hover {
            background: var(--color-token-list-hover-background, color-mix(in srgb, currentColor 9%, transparent));
            color: var(--color-token-text-primary, currentColor);
          }
          .codex-dot-mini-btn.primary {
            border-color: color-mix(in srgb, #10b981 40%, transparent);
            color: #059669;
          }
          .codex-dot-home-scroll {
            max-height: min(46vh, 420px);
            overflow-y: auto;
            padding-right: 2px;
            display: flex;
            flex-direction: column;
            gap: 12px;
          }
          .codex-dot-turn { display: flex; flex-direction: column; gap: 8px; }
          .codex-dot-user-row { display: flex; justify-content: flex-end; }
          .codex-dot-user-bubble {
            max-width: 85%;
            padding: 8px 13px;
            border-radius: 16px 16px 4px 16px;
            background: var(--color-token-list-hover-background, color-mix(in srgb, currentColor 7%, transparent));
            white-space: pre-wrap;
            word-break: break-word;
            font-size: 13.5px;
          }
          .codex-dot-reply-card {
            display: flex;
            flex-direction: column;
            gap: 6px;
            padding: 10px 13px;
            border-radius: 14px;
            border: 1px solid var(--color-token-border-light, color-mix(in srgb, currentColor 12%, transparent));
            background: var(--color-token-main-surface-primary, transparent);
          }
          .codex-dot-reply-head {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 6px;
            font-size: 11.5px;
            color: var(--color-token-text-secondary, currentColor);
          }
          .codex-dot-reply-badge {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            padding: 1px 7px;
            border-radius: 999px;
            font-weight: 600;
            color: #059669;
            background: color-mix(in srgb, #10b981 12%, transparent);
          }
          .dark .codex-dot-reply-badge,
          html[data-theme="dark"] .codex-dot-reply-badge {
            color: #34d399;
          }
          .codex-dot-reply-body { word-break: break-word; }
          .codex-dot-p { margin: 0 0 6px; }
          .codex-dot-p:last-child { margin-bottom: 0; }
          .codex-dot-h { font-weight: 650; margin: 6px 0 4px; font-size: 14px; }
          .codex-dot-ul { margin: 4px 0 6px; padding-left: 18px; }
          .codex-dot-ul li { margin: 2px 0; }
          .codex-dot-inline-code {
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 12px;
            padding: 1px 5px;
            border-radius: 5px;
            background: color-mix(in srgb, currentColor 8%, transparent);
          }
          .codex-dot-code-wrap {
            margin: 6px 0;
            border-radius: 10px;
            overflow: hidden;
            border: 1px solid var(--color-token-border-light, color-mix(in srgb, currentColor 12%, transparent));
            background: color-mix(in srgb, currentColor 4%, transparent);
          }
          .codex-dot-code-head {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 4px 10px;
            font-size: 11px;
            color: var(--color-token-text-secondary, currentColor);
            border-bottom: 1px solid var(--color-token-border-light, color-mix(in srgb, currentColor 10%, transparent));
          }
          .codex-dot-copy-code {
            border: 0;
            background: transparent;
            color: inherit;
            cursor: pointer;
            font-size: 11px;
          }
          .codex-dot-copy-code:hover { text-decoration: underline; }
          .codex-dot-pre {
            margin: 0;
            padding: 9px 11px;
            overflow-x: auto;
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 12px;
            line-height: 1.5;
          }
          .codex-dot-reply-foot {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 6px;
            padding-top: 4px;
          }
          .codex-dot-err { color: #dc2626; font-size: 12.5px; }
        `;
        return () => {
          closePromptPopover();
          document.getElementById(DOT_CHAT_STYLE_ID)?.remove();
          for (const el of document.querySelectorAll("[data-codex-dot-idle-trigger], [data-codex-dot-bar]")) {
            el.remove();
          }
          for (const root of document.querySelectorAll("[data-codex-dot-mode]")) {
            root.removeAttribute("data-codex-dot-mode");
          }
        };
      });

      // ---------------------------------------------------------------- In-Place Conversation Stream
      function renderStream(container, scopeKey, isHome) {
        const turns = getTurns(scopeKey);
        const on = isDotActive(scopeKey);
        if (!on && turns.length === 0) return;

        const root = document.createElement("div");
        root.className = "codex-dot-stream";
        root.setAttribute("data-codex-plus-ext", "dot-chat");

        const collapsed = collapsedScopes.has(scopeKey);

        const bar = document.createElement("div");
        bar.className = "codex-dot-stream-bar";
        bar.innerHTML = `<span class="codex-dot-stream-title">${DOT_CLOUD_SVG}<span>${
          on
            ? `云端 Dot 直连${scopeKey !== DOT_HOME_SCOPE && includeLocalContext ? " · 自动带当前会话上下文" : ""}`
            : `云端 Dot 记录（${turns.length} 轮）`
        }</span></span>`;

        const barActions = document.createElement("div");
        barActions.className = "codex-dot-bar-actions";

        const syncBtn = document.createElement("button");
        syncBtn.type = "button";
        syncBtn.className = "codex-dot-mini-btn";
        syncBtn.textContent = syncInFlight ? "同步中…" : "↻ 同步云端";
        syncBtn.disabled = syncInFlight;
        syncBtn.addEventListener("click", () => void syncCloudHistory(scopeKey));
        barActions.appendChild(syncBtn);

        if (turns.length > 0) {
          const foldBtn = document.createElement("button");
          foldBtn.type = "button";
          foldBtn.className = "codex-dot-mini-btn";
          foldBtn.textContent = collapsed ? `展开 (${turns.length})` : "收起";
          foldBtn.addEventListener("click", () => {
            if (collapsed) collapsedScopes.delete(scopeKey);
            else collapsedScopes.add(scopeKey);
            refreshStreamsOnly();
          });
          barActions.appendChild(foldBtn);

          const clearBtn = document.createElement("button");
          clearBtn.type = "button";
          clearBtn.className = "codex-dot-mini-btn";
          clearBtn.textContent = "清屏";
          clearBtn.title = "仅清空本页显示，不会删除云端 Dot 聊天记录";
          clearBtn.addEventListener("click", () => {
            delete turnsByScope[scopeKey];
            saveTurns();
            refreshStreamsOnly();
          });
          barActions.appendChild(clearBtn);
        }

        bar.appendChild(barActions);
        root.appendChild(bar);

        if (!collapsed && turns.length > 0) {
          const listWrap = document.createElement("div");
          if (isHome) listWrap.className = "codex-dot-home-scroll";
          else listWrap.style.cssText = "display:flex;flex-direction:column;gap:12px;";

          for (const turn of turns) {
            const item = document.createElement("div");
            item.className = "codex-dot-turn";

            if (turn.prompt) {
              const uRow = document.createElement("div");
              uRow.className = "codex-dot-user-row";
              const uBubble = document.createElement("div");
              uBubble.className = "codex-dot-user-bubble";
              uBubble.textContent = turn.prompt;
              uRow.appendChild(uBubble);
              item.appendChild(uRow);
            }

            const card = document.createElement("div");
            card.className = "codex-dot-reply-card";

            const head = document.createElement("div");
            head.className = "codex-dot-reply-head";
            let statusLabel = "";
            if (turn.status === "waiting") {
              statusLabel =
                turn.phase === "ack"
                  ? `已接单，子代理处理中… ${turn.elapsedSeconds || 0}s`
                  : `等待云端 Dot 回复… ${turn.elapsedSeconds || 0}s`;
            } else if (turn.status === "streaming") {
              statusLabel = `正在接收分段回复… ${turn.elapsedSeconds || 0}s`;
            } else if (turn.status === "done") {
              statusLabel = turn.fromHistory
                ? "来自 chatgpt.com/dots"
                : turn.syncedToCodex
                  ? "已完成 · 已写入本会话上下文"
                  : "已完成";
            } else if (turn.status === "timeout") {
              statusLabel = "等待超时（云端可能仍在输出）";
            } else if (turn.status === "cancelled") {
              statusLabel = "已取消等待";
            } else if (turn.status === "error") {
              statusLabel = "请求失败";
            }
            const ctxBadge = turn.contextCount > 0
              ? ` · 📎 已带 ${turn.contextCount} 条上下文`
              : turn.contextIncluded
                ? " · 📎 已带项目信息"
                : "";
            head.innerHTML = `<span class="codex-dot-reply-badge">☁️ Dot · ${dotChatEscapeHtml(turn.prefixLabel || "直连")}</span><span>${dotChatEscapeHtml(statusLabel + ctxBadge)}</span>`;
            card.appendChild(head);

            const body = document.createElement("div");
            body.className = "codex-dot-reply-body";
            if (turn.error) {
              body.innerHTML = `<div class="codex-dot-err">${dotChatEscapeHtml(turn.error)}</div>`;
            } else if (turn.replyText) {
              body.innerHTML = dotChatRenderMarkdownHtml(turn.replyText);
              body.querySelectorAll(".codex-dot-copy-code").forEach((btn) => {
                btn.addEventListener("click", () => {
                  const code = btn.closest(".codex-dot-code-wrap")?.querySelector("code")?.textContent || "";
                  void copyText(code, "已复制代码");
                });
              });
            } else if (turn.ackText) {
              body.innerHTML = `<p class="codex-dot-p">${dotChatEscapeHtml(turn.ackText)}</p>`;
            } else if (turn.status === "waiting") {
              body.innerHTML = `<p class="codex-dot-p" style="opacity:0.65">已直接发往官方 Dot 主房间，复杂任务通常需要 20～90 秒…</p>`;
            }
            card.appendChild(body);

            const foot = document.createElement("div");
            foot.className = "codex-dot-reply-foot";
            if (turn.status === "waiting" || turn.status === "streaming") {
              const cancelBtn = document.createElement("button");
              cancelBtn.type = "button";
              cancelBtn.className = "codex-dot-mini-btn";
              cancelBtn.textContent = "取消等待";
              cancelBtn.addEventListener("click", async () => {
                if (turn.jobId) await ctx.backend.call("cancelJob", { jobId: turn.jobId }).catch(() => {});
                turn.status = "cancelled";
                turn.phase = "cancelled";
                saveTurns();
                refreshStreamsOnly();
              });
              foot.appendChild(cancelBtn);
            }
            if (turn.status === "timeout" && turn.jobId) {
              const moreBtn = document.createElement("button");
              moreBtn.type = "button";
              moreBtn.className = "codex-dot-mini-btn primary";
              moreBtn.textContent = "继续拉取最新回复";
              moreBtn.addEventListener("click", async () => {
                try {
                  const snap = await ctx.backend.call("pollJob", { jobId: turn.jobId, refreshRoom: true });
                  if (snap && snap.status !== "not_found") applyJobSnapshot(snap);
                } catch (err) {
                  ctx.toast(`拉取失败：${String(err?.message || err)}`, { type: "error" });
                }
              });
              foot.appendChild(moreBtn);
            }
            if (turn.replyText) {
              const copyBtn = document.createElement("button");
              copyBtn.type = "button";
              copyBtn.className = "codex-dot-mini-btn";
              copyBtn.textContent = "复制";
              copyBtn.addEventListener("click", () => void copyText(turn.replyText));
              foot.appendChild(copyBtn);

              const handoffBtn = document.createElement("button");
              handoffBtn.type = "button";
              handoffBtn.className = "codex-dot-mini-btn primary";
              handoffBtn.textContent = "↗ 交给本地 Codex 落地";
              handoffBtn.addEventListener("click", () => handoffReplyToLocalCodex(turn, scopeKey));
              foot.appendChild(handoffBtn);
            }
            if (foot.childElementCount > 0) card.appendChild(foot);
            item.appendChild(card);
            listWrap.appendChild(item);
          }
          root.appendChild(listWrap);
        }

        container.appendChild(root);
      }

      threadSlot = ctx.registerSlot({
        slot: "thread.bottom",
        order: 30,
        render: ({ container }) => {
          const sid = bareId(ctx.currentSessionId?.() || "");
          if (!sid) return;
          renderStream(container, sid, false);
        },
      });

      homeSlot = ctx.registerSlot({
        slot: "home.above",
        order: 30,
        render: ({ container }) => {
          renderStream(container, DOT_HOME_SCOPE, true);
        },
      });

      // ---------------------------------------------------------------- Enter Interception & Popover Close
      ctx.listen(
        document,
        "keydown",
        (event) => {
          if (event.isComposing || event.key !== "Enter" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
          const editor = event.target?.closest?.('[data-codex-composer], .ProseMirror, [contenteditable="true"], textarea');
          if (!editor || editor.closest("[data-codex-plus-ext]")) return;
          const root = editor.closest("[data-codex-composer-root]");
          if (!root) return;
          const scopeKey = currentScopeFromDom(root);
          if (!isDotActive(scopeKey)) return;
          const text = readEditorText(editor);
          if (!text || text.startsWith("/")) return;

          event.preventDefault();
          event.stopImmediatePropagation();
          clearEditor(editor);
          void submitDotPrompt(text, scopeKey, root);
        },
        true,
      );

      ctx.listen(document, "click", (event) => {
        const pop = document.getElementById(DOT_POPOVER_ID);
        if (!pop) return;
        if (pop.contains(event.target) || event.target?.closest?.(".codex-dot-prompt-trigger")) return;
        closePromptPopover();
      });

      // ---------------------------------------------------------------- Slash Command & Backend Events
      ctx.registerCommand({
        name: "dot",
        description: "一键切换左下角云端 Dot 直连模式（或 /dot 问题 直接发送）",
        run: (args, { sessionId }) => {
          const scopeKey = bareId(sessionId) || DOT_HOME_SCOPE;
          const trimmed = String(args || "").trim();
          if (trimmed) {
            toggleDotMode(scopeKey, true);
            void submitDotPrompt(trimmed, scopeKey);
            return;
          }
          toggleDotMode(scopeKey);
        },
      });

      ctx.backend.on("dot/job", (snap) => {
        applyJobSnapshot(snap);
      });

      ctx.setInterval(async () => {
        if (!hasRunningJobs()) return;
        for (const [jobId] of activeJobScopes.entries()) {
          try {
            const snap = await ctx.backend.call("pollJob", { jobId });
            if (snap && snap.status !== "not_found") applyJobSnapshot(snap);
          } catch {
            // ignore transient poll hiccup
          }
        }
      }, 4500);

      let lastObservedScope = "";
      ctx.onScan(() => {
        const firstRoot = visibleComposerRoots()[0];
        const nextScope = firstRoot
          ? currentScopeFromDom(firstRoot)
          : bareId(ctx.currentSessionId?.() || "") || DOT_HOME_SCOPE;
        const scopeChanged = nextScope !== lastObservedScope;
        if (scopeChanged) {
          lastObservedScope = nextScope;
          closePromptPopover();
        }
        syncAllComposers(scopeChanged);
        if (scopeChanged) {
          threadSlot?.refresh?.();
          homeSlot?.refresh?.();
        }
      });

      void ensurePromptPrefsLoaded();
      syncAllComposers(true);
    },
  });
}
