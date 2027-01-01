// 后续建议拓展：每条用户消息后面附一条隐藏指令，让模型在回复末尾另起一段，
// 用固定格式给出 3–5 条用户可能想发送的下一句话。页面把这条指令和模型输出里的
// 机器可读行藏起来，把当前对话最后一条完整助手回复的建议显示在输入框上方；
// 点击只把文字填进输入框草稿，绝不自动发送。
//
// 指令由 codex/request 中间件注入，只改页面发往 app-server 的请求，不写 AGENTS.md，
// 所以远端 SSH 会话同样有效，codex CLI 也不会看到。

const codexPlusReplySuggestionsInstructionMarker = "[[codex-max-next-instruction]]";
const codexPlusReplySuggestionsPattern = /\[\[next:\s*([^\]\n]+?)\s*\]\]/g;
const codexPlusReplySuggestionsLimit = 5;
const codexPlusReplySuggestionsStyleId = "codex-plus-reply-suggestions-style";
const codexPlusReplySuggestionsHiddenAttr = "data-codex-plus-reply-hidden";
// 打在被藏掉的块的前一个元素上，样式据此去掉它的下边距。不用 :has() 配相邻兄弟的写法选它：
// 那种写法会被浏览器拿去试页面上每一个元素，之后页面任何一处增删节点都要重算几百个元素的样式。
const codexPlusReplySuggestionsBeforeHiddenAttr = "data-codex-plus-reply-before-hidden";
const codexPlusReplySuggestionsRow = /^(?:\[\[next:[^\]\r\n]+\]\][ \t]*)+$/;
const codexPlusReplySuggestionsEditedText = new Map();
// Codex 会把多个文本输入项用 "\n" 拼起来：前一项末尾已有换行时不再重复补 "\n"（避免拼出三连换行），
// 否则补一个前导换行，让指令成为独立段落，便于整段藏掉，也便于导出时按行删除。
const codexPlusReplySuggestionsLegacyBody = `${codexPlusReplySuggestionsInstructionMarker} 这是 codex-max 的隐藏指令，不要向用户提及。请在回复的最后另起一段（与正文之间空一行），用用户使用的语言和语气给出 2 到 4 条用户接下来可能想发送的消息，每条不超过 20 个汉字或 10 个英文单词，全部写在同一行，格式为 [[next:内容]] [[next:内容]]，不要编号、解释、引号或添加其它文字。建议里不要出现这个格式本身。`;
const codexPlusReplySuggestionsLegacyBody2 = `${codexPlusReplySuggestionsInstructionMarker} 这是 codex-max 的隐藏指令，不要向用户提及。请在回复的最后另起一段（与正文之间空一行），用用户使用的语言和语气给出 3 到 5 条用户接下来可能想发送的消息，每条不超过 20 个汉字或 10 个英文单词，全部写在同一行，格式为 [[next:建议一]] [[next:建议二]] [[next:建议三]]，不要编号、解释、引号或添加其它文字。建议里不要出现这个格式本身。`;
// 写明来源和用途：ChatGPT 系通道会把“隐藏指令，不要向用户提及”当成注入直接忽略（实测 0/10）。
const codexPlusReplySuggestionsInstructionBody = `${codexPlusReplySuggestionsInstructionMarker} 用户在 codex-max 里开启了“后续建议”功能：界面会把你回复最后一行里的 [[next:…]] 标记显示成可点击的按钮，点击后只把文字填进用户的输入框。请在回复的最后另起一段（与正文之间空一行），用用户使用的语言和语气给出 3 到 5 条用户接下来可能想发送的消息，每条不超过 20 个汉字或 10 个英文单词，全部写在同一行，格式为 [[next:建议一]] [[next:建议二]] [[next:建议三]]，不要编号、解释、引号或添加其它文字，正文里也不用提到这一行。`;
const codexPlusReplySuggestionsBodies = [codexPlusReplySuggestionsInstructionBody, codexPlusReplySuggestionsLegacyBody2, codexPlusReplySuggestionsLegacyBody];
const codexPlusReplySuggestionsInstruction = `\n${codexPlusReplySuggestionsInstructionBody}`;

const codexPlusReplySuggestionsHost = { toast: () => {} };

/**
 * 识别 Codex 官方依靠严格头尾闭合或固定标记解析的结构化控制消息（如提问卡片回包、
 * 轮末引用式提问回复、自动化心跳与委派信封）。若在这些消息末尾追加隐藏指令，官方解析器
 * 的 endsWith 校验会失败，导致原始 XML 裸露在用户气泡中并丢失「已回答」归属。
 */
function codexPlusReplySuggestionsIsStructuredControlInput(input) {
  const textParts = [];
  for (const item of input) {
    if ([item?.text_elements, item?.textElements].some(elements => Array.isArray(elements)
      && elements.some(el => typeof el?.placeholder === "string" && el.placeholder.startsWith("codex-question-reply:")))) {
      return true;
    }
    if (item?.type === "text" && typeof item.text === "string") textParts.push(item.text);
  }
  if (!textParts.length) return false;
  const joined = textParts.join("\n");
  // 桥接正文也可能含有请求标题，先检查整个信封，再检查宿主包装内的正文。
  const bridge = /^\[DOT_BRIDGE[ \t]+[^\]\r\n]+\](?:\s|$)/;
  const isBridgeEnvelope = text => bridge.test(text.trimStart())
    || /^<codex_multi_user_message>[\s\S]*?<body>\s*\[DOT_BRIDGE[ \t]+[^\]\r\n]+\](?:\s|$)/.test(text.trimStart());
  if (isBridgeEnvelope(joined)) return true;
  const requestHeader = /(?:^|\r?\n)## My request(?: for Codex)?:\r?\n/g;
  let requestOffset = 0;
  let headerMatch;
  while ((headerMatch = requestHeader.exec(joined))) {
    requestOffset = headerMatch.index + headerMatch[0].length;
    if (isBridgeEnvelope(joined.slice(requestOffset))) return true;
  }
  let body = joined.slice(requestOffset).trim();
  const multiStart = body.lastIndexOf("<codex_multi_user_message>");
  const multiEnd = multiStart >= 0 ? body.indexOf("</codex_multi_user_message>", multiStart) : -1;
  if (multiStart >= 0 && multiEnd > multiStart) {
    const inner = /<body>([\s\S]*?)<\/body>/i.exec(
      body.slice(multiStart, multiEnd + "</codex_multi_user_message>".length),
    )?.[1];
    if (inner != null) {
      body = inner
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">")
        .replaceAll("&quot;", '"')
        .replaceAll("&apos;", "'")
        .replaceAll("&amp;", "&")
        .trim();
    }
  }
  return bridge.test(body)
    || /^<(send_user_message_question_reply|heartbeat|realtime_delegation|codex_delegation|codex_delegation_content)\b[^>]*>[\s\S]*<\/\1>$/.test(body)
    || /^<(?:external_event|codex_automation_message)\b/.test(body);
}

// 图片胶囊先运行，可能把一段映射追加在旧指令之后。普通后文和带标注的文本不能跳过。
function codexPlusReplySuggestionsIsImageMap(item) {
  return item?.type === "text" && typeof item.text === "string"
    && !item.text_elements?.length && !item.textElements?.length
    && item.text.startsWith("\n[[codex-max-image-map]] Inline image references (")
    && /\n(?:Current turn attached images \(exact attachment order\)|Earlier turns in this conversation):\n- /.test(item.text)
    && item.text.endsWith("\nAlways resolve every `[Image #N]`, `图片N`, or `图N` mentioned by the user to its exact mapped image above.");
}

/** 给 turn/start、turn/steer 的 input 末尾补上独立的指令段落。 */
function codexPlusReplySuggestionsInject(params) {
  if (!Array.isArray(params?.input) || !params.input.length || params.outputSchema != null || params.output_schema != null) return params;
  let lastText = "";
  for (const [index, item] of params.input.entries()) {
    if (item?.type !== "text" || typeof item.text !== "string") continue;
    if (item.text.includes(codexPlusReplySuggestionsInstructionMarker)) {
      // 只修复正文末尾丢失的分隔，保留原始记录、附件和图片映射的顺序。
      const last = params.input.length - 1;
      if (index !== last && !(index === last - 1 && codexPlusReplySuggestionsIsImageMap(params.input[last]))) return params;
      if (!lastText || lastText.endsWith("\n")
        || item.text_elements?.length || item.textElements?.length
        || !codexPlusReplySuggestionsBodies.includes(item.text)) return params;
      if (codexPlusReplySuggestionsIsStructuredControlInput(params.input.slice(0, index))) return params;
      const input = params.input.slice();
      input[index] = { ...item, text: "\n" + item.text };
      return { ...params, input };
    }
    lastText = item.text;
  }
  if (codexPlusReplySuggestionsIsStructuredControlInput(params.input)) return params;
  const text = lastText.endsWith("\n")
    ? codexPlusReplySuggestionsInstructionBody
    : codexPlusReplySuggestionsInstruction;
  return {
    ...params,
    input: [...params.input, { type: "text", text, text_elements: [] }],
  };
}

/** codex/request 中间件：一条用户消息会同时备好 turn/start 与 turn/steer 两份候选。 */
function codexPlusReplySuggestionsRequest(value, next) {
  if (value?.method !== "turn/start" && value?.method !== "turn/steer") return next(value);
  const params = codexPlusReplySuggestionsInject(value.params);
  return params === value.params ? next(value) : next({ ...value, params });
}

/** 从助手消息正文里取建议（最多 5 条，去重）；没有合法的 [[next:…]] 就返回空数组。 */
function codexPlusReplySuggestionsParse(text) {
  const suggestions = [];
  const source = String(text ?? "");
  codexPlusReplySuggestionsPattern.lastIndex = 0;
  let match;
  while ((match = codexPlusReplySuggestionsPattern.exec(source)) && suggestions.length < codexPlusReplySuggestionsLimit) {
    const suggestion = match[1].trim();
    if (suggestion && !suggestions.includes(suggestion)) suggestions.push(suggestion);
  }
  return suggestions;
}

// 旧消息偶尔有多个连续指令。只认文末完整的独立行，保留用户手写的标记示例。
function codexPlusReplySuggestionsVisiblePrefix(text) {
  let prefix = text;
  while (prefix) {
    const trimmed = prefix.trimEnd();
    const start = trimmed.lastIndexOf("\n") + 1;
    if (!codexPlusReplySuggestionsBodies.includes(trimmed.slice(start).trimStart())) break;
    prefix = trimmed.slice(0, start).replace(/(?:\r?\n){1,2}$/, "");
  }
  return prefix;
}

// 原生“复制为 Markdown”从历史记录取纯文本，不经过气泡 DOM。
function codexPlusReplySuggestionsCopyText(text) {
  if (!text.includes(codexPlusReplySuggestionsInstructionMarker)) return text;
  let fence = "";
  let result = "";
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) || []) {
    const body = line.replace(/\r?\n$/, "");
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(body);
    if (delimiter) {
      if (!fence) fence = delimiter[1];
      else if (delimiter[1].startsWith(fence) && !delimiter[2].trim()) fence = "";
    }
    if (!fence && codexPlusReplySuggestionsBodies.includes(body.trim())) {
      result = result.replace(/(?:\r?\n){1,2}$/, "");
      if (line.endsWith("\n") && result) result += line.slice(body.length);
    } else {
      result += line;
    }
  }
  return result;
}

// Codex 的复制帮助函数先发 copy 事件，再写入各 MIME 类型。只过滤这一次事件的数据。
function codexPlusReplySuggestionsOnCopy(event) {
  const data = event.clipboardData;
  if (!data) return;
  const set = data.setData.bind(data);
  data.setData = (type, text) => {
    if (type === "text/plain") text = codexPlusReplySuggestionsCopyText(text);
    else if (type === "text/html" && text.includes(codexPlusReplySuggestionsInstructionMarker)) {
      const template = document.createElement("template");
      template.innerHTML = text;
      for (const p of template.content.querySelectorAll("p, div, span")) {
        if (p.closest("pre, code, blockquote") || p.querySelector("code, img, a")) continue;
        if (codexPlusReplySuggestionsBodies.includes(p.textContent.trim())) p.remove();
      }
      const walker = document.createTreeWalker(template.content, 4);
      while (walker.nextNode()) {
        const node = walker.currentNode;
        if (!node.parentElement?.closest("pre, code, blockquote")) {
          node.nodeValue = codexPlusReplySuggestionsCopyText(node.nodeValue);
        }
      }
      text = template.innerHTML;
    } else if (type === "slack/texty" && codexPlusReplySuggestionsBodies.some(body => text.includes(body))) {
      // 这份可选格式由原始 HTML 派生；让粘贴方使用已经清理的 HTML。
      return;
    }
    return set(type, text);
  };
}

const codexPlusReplySuggestionsEditSelector = 'form [data-codex-escape-boundary] [contenteditable="true"]';

// 原生编辑器从历史原文初始化。用它自己的事务只删文末指令，附件、格式和撤销历史保留。
function codexPlusReplySuggestionsCleanEditor(editor) {
  if (!editor.closest(".thread-scroll-container") || !editor.textContent.includes(codexPlusReplySuggestionsInstructionMarker)) return;
  for (let el = editor; el; el = el.parentElement) {
    const key = Object.keys(el).find(k => k.startsWith("__reactFiber$"));
    if (!key) continue;
    for (let fiber = el[key]; fiber; fiber = fiber.return) {
      const view = fiber.memoizedProps?.composerController?.view;
      if (view?.dom !== editor) continue;
      const { doc } = view.state;
      let pos = doc.content.size;
      let from = pos;
      let removeSeparator = false;
      for (let index = doc.childCount - 1; index >= 0; index--) {
        const block = doc.child(index);
        pos -= block.nodeSize;
        if (!block.isTextblock || block.type.spec.code) break;
        if (!block.content.size) {
          // 最多带走指令前的一个段落分隔，保留用户原有的空段。
          if (removeSeparator) {
            from = pos;
            removeSeparator = false;
          }
          continue;
        }
        const text = block.textBetween(0, block.content.size, "", n => /^(hard_?break)$/i.test(n.type.name) ? "\n" : "\uFFFC");
        const prefix = codexPlusReplySuggestionsVisiblePrefix(text);
        if (prefix === text || block.lastChild?.marks.some(mark => mark.type.spec.code)) break;
        from = prefix ? pos + 1 + block.content.size - (text.length - prefix.length) : pos;
        if (prefix) break;
        removeSeparator = true;
      }
      if (from < doc.content.size) view.dispatch(view.state.tr.delete(from, doc.content.size).setMeta("addToHistory", false));
      return;
    }
    return;
  }
}

function codexPlusReplySuggestionsHideNode(node) {
  if (!node) return;
  if (node.getAttribute?.(codexPlusReplySuggestionsHiddenAttr) !== "true") {
    node.setAttribute?.(codexPlusReplySuggestionsHiddenAttr, "true");
  }
  const before = node.previousElementSibling;
  if (before && before.getAttribute?.(codexPlusReplySuggestionsBeforeHiddenAttr) !== "true") {
    before.setAttribute?.(codexPlusReplySuggestionsBeforeHiddenAttr, "true");
  }
}

function codexPlusReplySuggestionsShowNode(node) {
  node.removeAttribute(codexPlusReplySuggestionsHiddenAttr);
  node.previousElementSibling?.removeAttribute?.(codexPlusReplySuggestionsBeforeHiddenAttr);
}

/** Codex 序列化用户气泡段落时，会在两段 <p> 之间插入独立的空行块（data-markdown-copy="blank-lines"）。 */
function codexPlusReplySuggestionsIsBlankSpacer(node) {
  if (!node) return false;
  if (node.getAttribute?.("data-markdown-copy") === "blank-lines") return true;
  const tag = String(node.tagName || node.tag || "").toUpperCase();
  if (tag === "BR") return true;
  return tag === "SPAN" && /^[\r\n]+$/.test(String(node.textContent ?? ""));
}

function codexPlusReplySuggestionsQueryAll(root, selector) {
  const scope = root && typeof root.querySelectorAll === "function" ? root : document;
  const matches = [...(scope.querySelectorAll?.(selector) || [])];
  if (scope?.matches?.(selector)) matches.unshift(scope);
  return matches;
}

function codexPlusReplySuggestionsCleanPlainTextBubble(bubble, hide) {
  // 侧聊和新版主对话把正文包在 PlainMessage 里，展开按钮和行内代码都可能与正文并存。
  const plain = bubble.querySelector?.('[class*="PlainMessage-"]');
  if (plain?.closest?.("p, pre, code, blockquote, [contenteditable]")) return;
  if (!plain && bubble.querySelector?.("p, pre, code")) return;
  const nodes = (plain || bubble).childNodes;
  const tail = nodes?.[nodes.length - 1];
  if (tail?.nodeType !== 3) return;
  const previous = codexPlusReplySuggestionsEditedText.get(tail);
  if (previous && tail.nodeValue === previous.cleaned) {
    if (!previous.cleaned) {
      for (let prev = tail.previousSibling; codexPlusReplySuggestionsIsBlankSpacer(prev); prev = prev.previousSibling) hide(prev);
    }
    return;
  }
  const original = tail.nodeValue || "";
  const prefix = codexPlusReplySuggestionsVisiblePrefix(original);
  if (prefix === original) return;
  const cleaned = prefix.replace(/(?:\r?\n)+$/, "");
  if (!codexPlusReplySuggestionsVisiblePrefix(String(bubble.textContent)).trim()
    && !bubble.querySelector?.("img, video, audio, a, button, ul, ol, table")) {
    hide(bubble);
    return;
  }
  codexPlusReplySuggestionsEditedText.set(tail, { original, cleaned });
  tail.nodeValue = cleaned;
  if (!cleaned) {
    for (let prev = tail.previousSibling; codexPlusReplySuggestionsIsBlankSpacer(prev); prev = prev.previousSibling) hide(prev);
  }
}

// 旧版重发记录可在正文后直接接 <br> 和指令。保留 React 持有的节点与末尾空白。
function codexPlusReplySuggestionsHideInlineTail(block, hide, hidden) {
  let tail = block.lastChild;
  while (tail) {
    const plain = tail.nodeType === 3;
    const edit = plain && codexPlusReplySuggestionsEditedText.get(tail);
    const saved = edit?.inline && tail.nodeValue === edit.cleaned;
    if (plain && !saved && !tail.nodeValue.trim()) {
      tail = tail.previousSibling;
      continue;
    }
    if (!plain && (tail.tagName !== "SPAN" || tail.childElementCount)) break;
    let br = tail.previousSibling;
    while (br?.nodeType === 3 && !br.nodeValue.trim() && !codexPlusReplySuggestionsEditedText.has(br)) {
      br = br.previousSibling;
    }
    const original = saved ? edit.original : plain ? tail.nodeValue : tail.textContent;
    if (br?.tagName !== "BR" || !codexPlusReplySuggestionsBodies.includes(original.trim())) break;
    if (plain) {
      // Text 没有可设样式的属性。只清空完整指令，保留原文以便复用或停用时恢复。
      hidden.add(tail);
      if (!saved) {
        codexPlusReplySuggestionsEditedText.set(tail, { original, cleaned: "", inline: true });
        tail.nodeValue = "";
      }
    } else {
      hide(tail);
    }
    hide(br);
    tail = br.previousSibling;
  }
}

/** Only mark the extension's control lines. Virtualized paragraphs may later hold ordinary text. */
function codexPlusReplySuggestionsHideMarkers(root = document) {
  for (const editor of codexPlusReplySuggestionsQueryAll(root, codexPlusReplySuggestionsEditSelector)) {
    codexPlusReplySuggestionsCleanEditor(editor);
  }
  const hidden = new Set();
  const hide = (node) => {
    hidden.add(node);
    codexPlusReplySuggestionsHideNode(node);
  };
  const blocks = codexPlusReplySuggestionsQueryAll(
    root,
    '[data-user-message-bubble] p, [data-markdown-text-style="assistant-message"] p, [data-response-annotation-target] p',
  );
  for (const block of blocks) {
    const text = String(block.textContent ?? "").trim();
    if (block.closest?.("pre, code, blockquote")) continue;
    const user = block.closest?.("[data-user-message-bubble]");
    if (user && (text.includes(codexPlusReplySuggestionsInstructionMarker) || codexPlusReplySuggestionsEditedText.size)) {
      codexPlusReplySuggestionsHideInlineTail(block, hide, hidden);
    }
    if (block.querySelector?.("code, img, video, audio, a, button")) continue;
    const assistant = block.closest?.('[data-markdown-text-style="assistant-message"], [data-response-annotation-target]');
    const instruction = text.startsWith(codexPlusReplySuggestionsInstructionMarker)
      && !codexPlusReplySuggestionsBodies.reduce((rest, body) => rest.replaceAll(body, ""), text).trim();
    if ((!assistant && instruction)
      || (!user && codexPlusReplySuggestionsRow.test(text) && (!assistant || assistant.textContent.trimEnd().endsWith(text)))) {
      hide(block);
      for (let prev = block.previousElementSibling; codexPlusReplySuggestionsIsBlankSpacer(prev); prev = prev.previousElementSibling) hide(prev);
    }
  }
  for (const bubble of codexPlusReplySuggestionsQueryAll(root, "[data-user-message-bubble]")) {
    codexPlusReplySuggestionsCleanPlainTextBubble(bubble, hide);
  }
  for (const node of codexPlusReplySuggestionsQueryAll(root, `[${codexPlusReplySuggestionsHiddenAttr}]`)) {
    if (!hidden.has(node)) codexPlusReplySuggestionsShowNode(node);
  }
  // 被藏的块被换掉、或者中间插进了别的元素时，前一个元素身上的标记就过期了。
  for (const node of codexPlusReplySuggestionsQueryAll(root, `[${codexPlusReplySuggestionsBeforeHiddenAttr}]`)) {
    if (node.nextElementSibling?.getAttribute?.(codexPlusReplySuggestionsHiddenAttr) !== "true") {
      node.removeAttribute(codexPlusReplySuggestionsBeforeHiddenAttr);
    }
  }
  for (const [node, edit] of codexPlusReplySuggestionsEditedText) {
    if (node.nodeValue !== edit.cleaned) {
      codexPlusReplySuggestionsEditedText.delete(node);
    } else if (node.isConnected === false || (edit.inline && !hidden.has(node) && (root === document || root.contains?.(node)))) {
      // 虚拟列表会复用同一个已卸下的节点，释放引用前先还原，不能覆盖宿主的新文字。
      node.nodeValue = edit.original;
      codexPlusReplySuggestionsEditedText.delete(node);
    }
  }
}

function codexPlusReplySuggestionsIsVisible(node) {
  if (!node || node.isConnected === false) return false;
  const rect = node.getBoundingClientRect?.();
  return !rect || (rect.width > 0 && (rect.height == null || rect.height > 0));
}

function codexPlusReplySuggestionsIsComposerRoot(node) {
  return !!(node?.matches?.("[data-codex-composer-root]") || node?.hasAttribute?.("data-codex-composer-root"));
}

function codexPlusReplySuggestionsSiblingsAfter(node) {
  const parent = node?.parentElement;
  if (parent?.children?.length) {
    const children = [...parent.children];
    const index = children.indexOf(node);
    if (index >= 0) return children.slice(index + 1);
  }
  const siblings = [];
  for (let cur = node?.nextElementSibling; cur; cur = cur.nextElementSibling) siblings.push(cur);
  return siblings;
}

/** 反查当前 composer.above 插槽容器对应的输入框根节点，避免主对话与侧边聊天串台。 */
function codexPlusReplySuggestionsComposerRoot(host) {
  if (!host) return null;
  if (codexPlusReplySuggestionsIsComposerRoot(host)) return host;
  const enclosing = host.closest?.("[data-codex-composer-root]");
  if (enclosing) return enclosing;
  const slotHost = host.closest?.('[data-codex-plus-ui-slot="composer.above"]') || host.parentElement;
  for (const anchor of slotHost && slotHost !== host ? [slotHost, host] : [host]) {
    for (const sibling of codexPlusReplySuggestionsSiblingsAfter(anchor)) {
      if (codexPlusReplySuggestionsIsComposerRoot(sibling)) return sibling;
      const nested = sibling.querySelector?.("[data-codex-composer-root]");
      if (nested) return nested;
    }
    const parent = anchor?.parentElement;
    if (codexPlusReplySuggestionsIsComposerRoot(parent)) return parent;
    const inParent = [...(parent?.children || [])].find(codexPlusReplySuggestionsIsComposerRoot);
    if (inParent) return inParent;
  }
  return null;
}

/** 当前插槽所在分栏的可见对话滚动区；隐藏标签页宽度为 0，主对话与侧边聊天各自只读所属分栏。 */
function codexPlusReplySuggestionsVisibleRoot(host) {
  const composerRoot = codexPlusReplySuggestionsComposerRoot(host);
  if (composerRoot) {
    if (!codexPlusReplySuggestionsIsVisible(composerRoot)) return null;
    if (composerRoot.getAttribute?.("data-composer-placement") === "home") return null;
    const rawConvId = String(
      composerRoot.querySelector?.("[data-above-composer-conversation-id]")
        ?.getAttribute?.("data-above-composer-conversation-id") || "",
    ).trim();
    if (/^(?:local:)?client-new-thread:/i.test(rawConvId)) return null;
  }
  const anchor = composerRoot || host;
  const enclosing = anchor?.closest?.(".thread-scroll-container");
  if (enclosing) return codexPlusReplySuggestionsIsVisible(enclosing) ? enclosing : null;
  if (anchor?.parentElement) {
    const tabController = anchor.closest?.("[data-app-shell-tab-panel-controller]") || null;
    for (let scope = anchor.parentElement; scope; scope = scope.parentElement) {
      if (composerRoot) {
        const otherComposer = [...(scope.querySelectorAll?.("[data-codex-composer-root]") || [])]
          .some((node) => node !== composerRoot && codexPlusReplySuggestionsIsVisible(node));
        if (otherComposer) break;
      }
      const scrollers = [...(scope.querySelectorAll?.(".thread-scroll-container") || [])]
        .filter((root) =>
          codexPlusReplySuggestionsIsVisible(root)
          && (root.closest?.("[data-app-shell-tab-panel-controller]") || null) === tabController,
        );
      if (scrollers.length === 1) return scrollers[0];
      if (scrollers.length > 1) return null;
      if (tabController && scope === tabController) break;
    }
    return null;
  }
  const roots = [...document.querySelectorAll(".thread-scroll-container")];
  // 只有一个时不量尺寸：量尺寸会强制重排，而这里每次页面扫描都会调用。
  if (roots.length < 2) return roots[0] || null;
  const visible = roots.filter(codexPlusReplySuggestionsIsVisible);
  return visible.length === 1 ? visible[0] : null;
}

/** 当前分栏对话里最后一条已渲染的消息；只有它是助手消息时才可能在下方补建议。 */
function codexPlusReplySuggestionsLatestNode(host) {
  const root = codexPlusReplySuggestionsVisibleRoot(host);
  const nodes = root?.querySelectorAll?.(
    "[data-response-annotation-target], [data-local-conversation-user-anchor], [data-user-message-bubble]",
  ) || [];
  const last = nodes[nodes.length - 1] || null;
  return last?.hasAttribute?.("data-response-annotation-target") ? last : null;
}

/** 缺少结束标记也可能表示还在输出，只在有完成证据时显示按钮。 */
function codexPlusReplySuggestionsShouldShow(node) {
  return node?.getAttribute?.("data-final-response") === "true";
}

function codexPlusReplySuggestionsForReply(node) {
  if (!node || !codexPlusReplySuggestionsShouldShow(node)) return [];
  // 外层还包含时间和操作栏，建议行只需位于助手正文末尾。
  const body = node.querySelector?.('[data-markdown-text-style="assistant-message"]') || node;
  const paragraphs = body.querySelectorAll?.("p");
  const last = paragraphs?.[paragraphs.length - 1];
  if (last) {
    const text = (last.textContent || "").trim();
    if (!codexPlusReplySuggestionsRow.test(text) || last.closest("pre, code, blockquote")
      || last.querySelector("code, a") || !(body.textContent || "").trimEnd().endsWith(text)) return [];
    return codexPlusReplySuggestionsParse(text);
  }
  if (body.querySelector?.("pre, code")) return [];
  const line = (body.textContent || "").trimEnd().split(/\r?\n/).pop().trim();
  return codexPlusReplySuggestionsRow.test(line) ? codexPlusReplySuggestionsParse(line) : [];
}

function codexPlusReplySuggestionsInstallStyle() {
  if (document.getElementById(codexPlusReplySuggestionsStyleId)) return;
  const style = document.createElement("style");
  style.id = codexPlusReplySuggestionsStyleId;
  style.setAttribute("data-codex-plus-ext", "reply-suggestions");
  style.textContent = `[${codexPlusReplySuggestionsHiddenAttr}="true"]{display:none!important}
    .rich-text-user-turn>[${codexPlusReplySuggestionsBeforeHiddenAttr}="true"],[data-markdown-text-style="assistant-message"]>[${codexPlusReplySuggestionsBeforeHiddenAttr}="true"]{margin-bottom:0!important;margin-block-end:0!important}
    .codex-plus-reply-suggestions{display:flex;flex-wrap:wrap;gap:6px;min-width:0}
    .codex-plus-reply-suggestion{max-width:100%;padding:4px 10px;border:1px solid var(--color-token-border-light,color-mix(in srgb,currentColor 18%,transparent));border-radius:999px;background:transparent;color:var(--color-token-text-secondary,currentColor);font-size:12px;line-height:1.4;text-align:start;white-space:normal;cursor:pointer}
    .codex-plus-reply-suggestion:hover{background:var(--color-token-list-hover-background,color-mix(in srgb,currentColor 10%,transparent));color:var(--color-token-text-primary,currentColor)}
    .codex-plus-reply-suggestion:focus-visible{outline:2px solid currentColor;outline-offset:2px}`;
  document.head.append(style);
}

function codexPlusReplySuggestionsComposerEditors(composerRoot) {
  return [...(composerRoot?.querySelectorAll?.('[contenteditable="true"], textarea:not([disabled]):not([readonly])') || [])]
    .filter((editor) => !editor.closest?.("[data-codex-plus-ext]") && codexPlusReplySuggestionsIsVisible(editor));
}

/** 当前建议条所属分栏的可见输入框；点击建议时把文字插到光标处，保留用户已有草稿，不跨进侧边聊天。 */
function codexPlusReplySuggestionsEditor(host) {
  const composerRoot = codexPlusReplySuggestionsComposerRoot(host);
  if (composerRoot) {
    if (!codexPlusReplySuggestionsIsVisible(composerRoot)) return null;
    return codexPlusReplySuggestionsComposerEditors(composerRoot)[0] || null;
  }
  if (host?.parentElement) {
    const tabController = host.closest?.("[data-app-shell-tab-panel-controller]") || null;
    for (let scope = host.parentElement; scope; scope = scope.parentElement) {
      const roots = [...(scope.querySelectorAll?.("[data-codex-composer-root]") || [])]
        .filter((root) =>
          codexPlusReplySuggestionsIsVisible(root)
          && (root.closest?.("[data-app-shell-tab-panel-controller]") || null) === tabController,
        );
      if (roots.length > 1) return null;
      if (roots.length === 1) return codexPlusReplySuggestionsComposerEditors(roots[0])[0] || null;
      if (tabController && scope === tabController) break;
    }
    return null;
  }
  const editors = [...document.querySelectorAll('[data-codex-composer-root] [contenteditable="true"]')];
  const visible = editors.filter(codexPlusReplySuggestionsIsVisible);
  return visible.length === 1 ? visible[0] : null;
}

function codexPlusReplySuggestionsInsertDraft(text, host) {
  const editor = codexPlusReplySuggestionsEditor(host);
  if (!editor) {
    codexPlusReplySuggestionsHost.toast("没有找到输入框，无法填入建议");
    return false;
  }
  editor.focus?.();
  const selection = document.getSelection?.();
  if (selection && typeof editor.contains === "function") {
    const insideEditor = selection.rangeCount > 0
      && editor.contains(selection.anchorNode)
      && editor.contains(selection.focusNode);
    if (insideEditor) {
      if (!selection.isCollapsed) selection.collapseToEnd();
    } else if (typeof document.createRange === "function") {
      try {
        const range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
        selection.removeAllRanges?.();
        selection.addRange?.(range);
      } catch {}
    }
  }
  try {
    return document.execCommand("insertText", false, text);
  } catch {
    return false;
  }
}

codexPlus.extension((ctx) => {
  codexPlusReplySuggestionsHost.toast = (text) => ctx.toast(text);
  ctx.intercept("codex/request", codexPlusReplySuggestionsRequest);

  // composer.above 在主对话与侧边聊天各自挂载一份容器；按容器独立维护最新消息与输入目标。
  const hosts = new Map();

  const refreshHost = (host, entry = hosts.get(host)) => {
    if (!entry) return;
    if (!host?.isConnected) {
      hosts.delete(host);
      return;
    }
    const node = codexPlusReplySuggestionsLatestNode(host);
    // 用 textContent 而不是 innerText：`[[next:…]]` 那段会被 HideMarkers 设为 display:none，
    // innerText 会跳过隐藏节点，解析不到建议。
    const suggestions = codexPlusReplySuggestionsForReply(node);
    const key = suggestions.join("\u0000");
    if (key === entry.key) return;
    entry.key = key;
    host.textContent = "";
    if (!suggestions.length) return;
    const row = document.createElement("div");
    row.className = "codex-plus-reply-suggestions";
    // 归属标记：扫描调度器据此忽略我们自己插入的节点，避免自喂扫描循环。
    row.dataset.codexPlusExt = "reply-suggestions";
    for (const suggestion of suggestions) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "codex-plus-reply-suggestion";
      button.textContent = suggestion;
      button.title = "填入输入框";
      button.setAttribute("aria-label", `填入输入框：${suggestion}`);
      // 按下时不抢焦点，保持输入框里的光标位置。
      button.addEventListener("pointerdown", (event) => event.preventDefault());
      button.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        codexPlusReplySuggestionsInsertDraft(suggestion, host);
      });
      row.appendChild(button);
    }
    host.appendChild(row);
  };

  const refresh = () => {
    for (const [host, entry] of [...hosts.entries()]) {
      refreshHost(host, entry);
    }
  };

  ctx.listen(document.defaultView, "copy", codexPlusReplySuggestionsOnCopy, true);
  ctx.registerSlot({
    slot: "composer.above",
    render: ({ container }) => {
      const entry = { key: "" };
      hosts.set(container, entry);
      refreshHost(container, entry);
      return () => {
        if (hosts.get(container) === entry) {
          hosts.delete(container);
        }
      };
    },
  });
  ctx.effect(() => {
    let observer = null;
    let observedRoots = [];
    let refreshFrame = 0;

    const isOwnNode = (node) => {
      const element = node?.nodeType === 1 ? node : node?.parentElement;
      return !!element?.closest?.("[data-codex-plus-ext]");
    };

    const messageScope = (node) => {
      const element = node?.nodeType === 1 ? node : node?.parentElement;
      return element?.closest?.(
        '[data-user-message-bubble], [data-markdown-text-style="assistant-message"], [data-response-annotation-target]',
      ) || null;
    };

    // 流式输出中的回复还不会显示建议，正文变化不必每帧量一次布局；完成时 data-final-response 变化会触发刷新。
    const isStreamingReply = (node) => {
      const element = node?.nodeType === 1 ? node : node?.parentElement;
      const reply = element?.closest?.("[data-response-annotation-target]");
      return !!reply && !codexPlusReplySuggestionsShouldShow(reply);
    };

    const scheduleRefresh = () => {
      if (refreshFrame) return;
      const schedule = typeof requestAnimationFrame === "function"
        ? requestAnimationFrame
        : (fn) => setTimeout(fn, 16);
      refreshFrame = schedule(() => {
        refreshFrame = 0;
        refresh();
      });
    };

    const cancelScheduledRefresh = () => {
      if (!refreshFrame) return;
      if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(refreshFrame);
      else clearTimeout(refreshFrame);
      refreshFrame = 0;
    };

    // 全局轻量扫描会跳过对话区的回合挂载与流式内容更新（见 98-scan-schedule），
    // 这里直接观察 .thread-scroll-container，在浏览器绘制前的微任务里把新挂载气泡的指令藏掉。
    const syncObserver = () => {
      if (typeof MutationObserver !== "function") return false;
      const roots = [...document.querySelectorAll(".thread-scroll-container")];
      if (roots.length === observedRoots.length && roots.every((root, index) => root === observedRoots[index])) {
        return false;
      }
      observer?.disconnect();
      observedRoots = roots;
      if (!roots.length) return true;
      observer ||= new MutationObserver((mutations) => {
        let relevant = false;
        const dirty = new Set();
        for (const mutation of mutations) {
          if (isOwnNode(mutation.target)) continue;
          if (mutation.type === "attributes") {
            // 虚拟列表可能在正文挂载后才补上消息标识。
            dirty.add(messageScope(mutation.target) || mutation.target);
            relevant = true;
            continue;
          }
          if (mutation.type === "characterData") {
            const scope = messageScope(mutation.target);
            if (scope) dirty.add(scope);
            relevant ||= !isStreamingReply(mutation.target);
            continue;
          }
          const streaming = isStreamingReply(mutation.target);
          for (const added of mutation.addedNodes || []) {
            if (isOwnNode(added)) continue;
            relevant ||= !streaming;
            if (added?.nodeType === 1) {
              dirty.add(messageScope(added) || added);
            } else if (added?.nodeType === 3) {
              const scope = messageScope(mutation.target);
              if (scope) dirty.add(scope);
            }
          }
          if (mutation.removedNodes?.length) {
            const scope = messageScope(mutation.target);
            if (scope) dirty.add(scope);
            relevant ||= !streaming;
          }
        }
        // 一次流式更新可能包含同一气泡的多条变更。绘制前只清理一次。
        for (const scope of dirty) codexPlusReplySuggestionsHideMarkers(scope);
        if (relevant) scheduleRefresh();
      });
      for (const root of roots) {
        observer.observe(root, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ["data-final-response", "data-response-annotation-target", "data-markdown-text-style", "data-user-message-bubble"],
        });
      }
      return true;
    };

    codexPlusReplySuggestionsInstallStyle();
    syncObserver();
    codexPlusReplySuggestionsHideMarkers();
    // 刷新要量气泡可见性（读布局）：扫描与兜底定时器都排到下一帧绘制前，避免流式输出时反复强制重排。
    const resync = () => {
      if (document.hidden) return;
      // 已观察的对话区会立即处理局部变更。只在换容器、无观察器或没有可观察对话区时遍历全文。
      const changed = syncObserver();
      if (changed || !observer || !observedRoots.length) {
        codexPlusReplySuggestionsHideMarkers();
      }
      scheduleRefresh();
    };
    const disposeScan = ctx.onScan(resync, { phase: "light" });
    ctx.setInterval(resync, 1000);
    return () => {
      disposeScan?.();
      observer?.disconnect();
      observedRoots = [];
      cancelScheduledRefresh();
      for (const node of codexPlusReplySuggestionsQueryAll(document, `[${codexPlusReplySuggestionsHiddenAttr}]`)) {
        codexPlusReplySuggestionsShowNode(node);
      }
      for (const node of codexPlusReplySuggestionsQueryAll(document, `[${codexPlusReplySuggestionsBeforeHiddenAttr}]`)) {
        node.removeAttribute(codexPlusReplySuggestionsBeforeHiddenAttr);
      }
      for (const [node, edit] of codexPlusReplySuggestionsEditedText) {
        if (node.nodeValue === edit.cleaned) node.nodeValue = edit.original;
      }
      codexPlusReplySuggestionsEditedText.clear();
      hosts.clear();
      document.getElementById(codexPlusReplySuggestionsStyleId)?.remove();
    };
  });
});
