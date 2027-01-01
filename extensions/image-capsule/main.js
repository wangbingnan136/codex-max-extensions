// 行内图片胶囊拓展（参考 agy-max）：
// 1. 粘贴/添加图片时，在 Codex 输入框（ProseMirror）光标处插入原生 attachmentReference 行内胶囊 [🖼️ 图片 N]；
//    退格删除胶囊会同步移除底层图片附件，移除附件也会同步删掉胶囊；点击胶囊调用原生图片预览，悬停显示浮层预览。
// 2. 在 codex/request（turn/start 与 turn/steer）中间件中，将 @Image #N 规范为 [Image #N]，
//    按正文引用顺序重排并去重附带图片，同时在文末注入一行隐藏映射说明（[[codex-max-image-map]]），
//    让模型明确知道用户说的 [Image #6] / [Image #7] 严格对应哪张图（即使 Codex 底层每轮把 <image name=...> 重置为 #1）。
// 3. 在已发送的用户气泡里隐藏映射行，并将正文中的 [Image #N] 渲染为行内胶囊；复制与重新编辑时自动剔除隐藏映射行。

const codexPlusImageCapsuleNodeKeyPrefix = "codex-plus-img:";
const codexPlusImageCapsuleMapMarker = "[[codex-max-image-map]]";
const codexPlusImageCapsuleMapOpening = `${codexPlusImageCapsuleMapMarker} Inline image references (\`[Image #N]\` / 图片N / 图N) in this user message map strictly to the attached images below (NOTE: Codex resets its raw \`<image name=[Image #1]>\` tag per turn, so always follow this explicit mapping instead of raw per-turn tag numbers):`;
const codexPlusImageCapsuleMapClosing = "Always resolve every `[Image #N]`, `图片N`, or `图N` mentioned by the user to its exact mapped image above.";
const codexPlusImageCapsuleLegacyMapOpening = `${codexPlusImageCapsuleMapMarker} Inline image references ([Image #N] / 图片N / 图N)`;
const codexPlusImageCapsuleLegacyMapClosing = "Always resolve every [Image #N], 图片N, or 图N mentioned by the user to its exact mapped image above.";
const codexPlusImageCapsuleStyleId = "codex-plus-image-capsule-style";
const codexPlusImageCapsuleHiddenAttr = "data-codex-plus-image-map-hidden";
const codexPlusImageCapsuleMapTextAttr = "data-codex-plus-image-map-text";
// 打在被藏掉的映射块的前一个元素上，样式据此去掉它的下边距。不用 :has() 配相邻兄弟的写法选它：
// 那种写法会被浏览器拿去试页面上每一个元素，之后页面任何一处增删节点都要重算几百个元素的样式。
const codexPlusImageCapsuleBeforeHiddenAttr = "data-codex-plus-image-map-before-hidden";
const codexPlusImageCapsuleTileHiddenAttr = "data-codex-plus-inline-tile-hidden";
const codexPlusImageCapsuleSentTileHiddenAttr = "data-codex-plus-sent-tile-hidden";
const codexPlusImageCapsuleLaneCollapsedAttr = "data-codex-plus-inline-lane-collapsed";
const codexPlusImageCapsuleFallbackAttr = "data-codex-plus-image-capsule";
const codexPlusImageCapsuleChipAttr = "data-codex-plus-inline-img";
const codexPlusImageCapsuleChipLabelAttr = "data-codex-plus-inline-img-label";

const codexPlusImageCapsuleMentionTokenRe = /@Image #(\d+)\b/g;
const codexPlusImageCapsuleRefRe = /\[Image #(\d+)\]/g;
const codexPlusImageCapsuleNodeFileRe = /^Image #(\d+)$/;

function codexPlusImageCapsuleIsZh() {
  try {
    return /^zh(?:-|$)/i.test(document.documentElement?.lang || navigator?.language || "zh");
  } catch {
    return true;
  }
}

function codexPlusImageCapsuleFormatLabel(num, zh = codexPlusImageCapsuleIsZh()) {
  return `${zh ? "图片" : "Image"} ${num}`;
}

function codexPlusImageCapsuleUtf8Bytes(str) {
  let bytes = 0;
  for (const ch of String(str || "")) {
    const code = ch.codePointAt(0);
    if (code <= 0x7f) bytes += 1;
    else if (code <= 0x7ff) bytes += 2;
    else if (code <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

function codexPlusImageCapsuleNormalizePath(raw) {
  const s = String(raw || "").trim();
  if (!s) return "";
  if (/^file:\/\//i.test(s)) {
    try {
      return decodeURIComponent(s.replace(/^file:\/\//i, ""));
    } catch {
      return s.replace(/^file:\/\//i, "");
    }
  }
  return s;
}

function codexPlusImageCapsuleBasename(raw) {
  const clean = codexPlusImageCapsuleNormalizePath(raw);
  if (!clean || /^data:|^blob:/i.test(clean)) return "";
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] || "";
}

function codexPlusImageCapsuleCssUrl(src) {
  const safe = String(src || "").replace(/["\\\r\n()]/g, "\\$&");
  return safe ? `url("${safe}")` : "";
}

/**
 * 将 ProseMirror attachmentReference 序列化出的 `@Image #N` 统一替换为 `[Image #N]`，
 * 并同步修正 Codex `text_elements` 的 UTF-8 byteRange，避免同条消息里的文件/技能引用错位。
 */
function codexPlusImageCapsuleNormalizeTextAndElements(text, textElements) {
  const src = String(text ?? "");
  if (!src.includes("@Image #")) {
    return { text: src, text_elements: Array.isArray(textElements) ? textElements : [] };
  }
  const shifts = [];
  let utf8Pos = 0;
  let lastIdx = 0;
  let out = "";
  codexPlusImageCapsuleMentionTokenRe.lastIndex = 0;
  let match;
  while ((match = codexPlusImageCapsuleMentionTokenRe.exec(src)) !== null) {
    const before = src.slice(lastIdx, match.index);
    utf8Pos += codexPlusImageCapsuleUtf8Bytes(before);
    const oldToken = match[0];
    const newToken = `[Image #${match[1]}]`;
    const oldLen = codexPlusImageCapsuleUtf8Bytes(oldToken);
    const newLen = codexPlusImageCapsuleUtf8Bytes(newToken);
    if (newLen !== oldLen) {
      shifts.push({ at: utf8Pos + oldLen, delta: newLen - oldLen });
    }
    utf8Pos += oldLen;
    out += before + newToken;
    lastIdx = match.index + oldToken.length;
  }
  out += src.slice(lastIdx);

  if (!Array.isArray(textElements) || textElements.length === 0 || shifts.length === 0) {
    return { text: out, text_elements: Array.isArray(textElements) ? textElements : [] };
  }
  const shiftByte = (offset) => {
    let delta = 0;
    for (const s of shifts) {
      if (offset >= s.at) delta += s.delta;
    }
    return offset + delta;
  };
  const nextElements = textElements.map((el) => {
    if (!el || typeof el !== "object" || !el.byteRange) return el;
    const start = Number(el.byteRange.start);
    const end = Number(el.byteRange.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return el;
    return { ...el, byteRange: { ...el.byteRange, start: shiftByte(start), end: shiftByte(end) } };
  });
  return { text: out, text_elements: nextElements };
}

/** 按正文从左到右出现顺序提取 `[Image #N]`（以及尚未替换的 `@Image #N`）。 */
function codexPlusImageCapsuleExtractImageNumbers(text) {
  const ordered = [];
  const all = [];
  const seen = new Set();
  const re = /(?:\[Image #(\d+)\]|@Image #(\d+)\b)/g;
  const src = String(text ?? "");
  let match;
  while ((match = re.exec(src)) !== null) {
    const num = Number.parseInt(match[1] || match[2], 10);
    if (!Number.isInteger(num) || num <= 0) continue;
    all.push(num);
    if (!seen.has(num)) {
      seen.add(num);
      ordered.push(num);
    }
  }
  return { ordered, all };
}

/** 识别 Codex 官方结构化控制信封（提问卡片、心跳、委派等），避免向控制信封末尾追加映射说明。 */
function codexPlusImageCapsuleIsStructuredControlInput(input) {
  const textParts = [];
  for (const item of input) {
    if (
      [item?.text_elements, item?.textElements].some((elements) => Array.isArray(elements)
        && elements.some((el) => typeof el?.placeholder === "string" && el.placeholder.startsWith("codex-question-reply:")))
    ) {
      return true;
    }
    if (item?.type === "text" && typeof item.text === "string") textParts.push(item.text);
  }
  if (!textParts.length) return false;
  const joined = textParts.join("\n");
  const bridge = /^\[DOT_BRIDGE[ \t]+[^\]\r\n]+\](?:\s|$)/;
  const isEnvelope = text => bridge.test(text.trimStart())
    || /^<codex_multi_user_message>[\s\S]*?<body>\s*\[DOT_BRIDGE[ \t]+[^\]\r\n]+\](?:\s|$)/i.test(text.trimStart());
  if (isEnvelope(joined)) return true;
  const requestHeader = /(?:^|\r?\n)## My request(?: for Codex)?:\r?\n/g;
  let offset = 0;
  let m;
  while ((m = requestHeader.exec(joined))) {
    offset = m.index + m[0].length;
    if (isEnvelope(joined.slice(offset))) return true;
  }
  const body = joined.slice(offset).trim();
  return /^<(send_user_message_question_reply|heartbeat|realtime_delegation|codex_delegation|codex_delegation_content)\b[^>]*>[\s\S]*<\/\1>$/.test(body)
    || /^<(?:external_event|codex_automation_message)\b/.test(body);
}

/**
 * 构建无空行的隐藏映射说明，兼容 Markdown 将其拆成段落和列表的情况，
 * 同时向模型明确标出本轮每张附带图片（及 Codex 底层每轮重置的 [Image #k] 标签）对应的用户编号 [Image #N]。
 */
function codexPlusImageCapsuleBuildMapBlock({ currentImages = [], historyImages = [] } = {}) {
  const cur = currentImages.filter((e) => Number.isInteger(e?.number) && e.number > 0);
  const curNums = new Set(cur.map((e) => e.number));
  const hist = historyImages.filter((e) => Number.isInteger(e?.number) && e.number > 0 && !curNums.has(e.number));
  if (!cur.length && !hist.length) return "";

  const lines = [
    codexPlusImageCapsuleMapOpening,
  ];
  if (cur.length) {
    lines.push("Current turn attached images (exact attachment order):");
    cur.forEach((entry, idx) => {
      const name = entry.filename || codexPlusImageCapsuleBasename(entry.path) || "";
      const suffix = name ? ` (${name})` : "";
      lines.push(`- Attached image ${idx + 1} (raw tag [Image #${idx + 1}]) = user's [Image #${entry.number}]${suffix}`);
    });
  }
  if (hist.length) {
    lines.push("Earlier turns in this conversation:");
    for (const entry of hist.slice(-24)) {
      const name = entry.filename || codexPlusImageCapsuleBasename(entry.path) || "uploaded image";
      lines.push(`- [Image #${entry.number}] = ${name}`);
    }
  }
  lines.push(codexPlusImageCapsuleMapClosing);
  return lines.join("\n");
}

// 只删除插件生成的完整行块。代码围栏、示例和未闭合的标记保留原文。
function codexPlusImageCapsuleMapBlockRanges(text) {
  const src = String(text ?? "");
  if (!src.includes(codexPlusImageCapsuleMapMarker)) return [];
  const ranges = [];
  const lines = [...src.matchAll(/[^\r\n]*(?:\r\n?|\n|$)/g)];
  const line = i => lines[i]?.[0].replace(/(?:\r\n?|\n)$/, "");
  let fence = "";
  for (let i = 0; i < lines.length; i++) {
    const opening = line(i);
    const delimiter = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(opening);
    if (delimiter) {
      if (!fence) fence = delimiter[1];
      else if (delimiter[1].startsWith(fence) && !delimiter[2].trim()) fence = "";
      continue;
    }
    if (fence || (opening !== codexPlusImageCapsuleMapOpening
      && opening.replaceAll("`", "") !== codexPlusImageCapsuleLegacyMapOpening)) continue;
    let j = i + 1;
    if (line(j) === "Current turn attached images (exact attachment order):") {
      j++;
      let n = 0;
      while (j < lines.length) {
        const row = /^- Attached image (\d+) \(raw tag \[Image #\1\]\) = user's \[Image #\d+\](?: \(.*\))?$/.exec(line(j));
        if (!row || Number(row[1]) !== n + 1) break;
        n++;
        j++;
      }
      if (!n) continue;
    }
    if (line(j) === "Earlier turns in this conversation:") {
      const start = ++j;
      while (j < lines.length && /^- \[Image #\d+\] = .+$/.test(line(j))) j++;
      if (j === start) continue;
    }
    if (j === i + 1 || (line(j) !== codexPlusImageCapsuleMapClosing && line(j) !== codexPlusImageCapsuleLegacyMapClosing)) continue;
    // 跟随一起注入的前置换行。若映射位于文首，保留后面的正文而不多出空行。
    const start = i ? lines[i - 1].index + line(i - 1).length : 0;
    const end = lines[j].index + (i && lines[j + 1]?.[0] ? line(j).length : lines[j][0].length);
    ranges.push({ start, end });
    i = j;
  }
  return ranges;
}

function codexPlusImageCapsuleStripMapLines(text, ranges = codexPlusImageCapsuleMapBlockRanges(text)) {
  const src = String(text ?? "");
  if (!ranges.length) return src;
  let out = "";
  let cursor = 0;
  for (const range of ranges) {
    out += src.slice(cursor, range.start);
    cursor = range.end;
  }
  return out + src.slice(cursor);
}

function codexPlusImageCapsuleStripMapLinesAndElements(text, textElements) {
  const src = String(text ?? "");
  const ranges = codexPlusImageCapsuleMapBlockRanges(src);
  if (!ranges.length) return { text: src, text_elements: textElements };
  const byteRanges = ranges.map((range) => ({
    start: codexPlusImageCapsuleUtf8Bytes(src.slice(0, range.start)),
    end: codexPlusImageCapsuleUtf8Bytes(src.slice(0, range.end)),
  }));
  const mapOffset = (offset) => {
    let removed = 0;
    for (const range of byteRanges) {
      if (offset <= range.start) break;
      if (offset >= range.end) removed += range.end - range.start;
      else return range.start - removed;
    }
    return offset - removed;
  };
  const nextElements = Array.isArray(textElements) ? textElements.map((element) => {
    if (!element || typeof element !== "object" || !element.byteRange) return element;
    const start = Number(element.byteRange.start);
    const end = Number(element.byteRange.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return element;
    return { ...element, byteRange: { ...element.byteRange, start: mapOffset(start), end: mapOffset(end) } };
  }) : textElements;
  return { text: codexPlusImageCapsuleStripMapLines(src, ranges), text_elements: nextElements };
}

function codexPlusImageCapsuleStripMapFromEditor(view) {
  const state = view?.state;
  const doc = state?.doc;
  const tr = state?.tr;
  if (!doc || typeof doc.childCount !== "number" || typeof tr?.delete !== "function") return false;
  const blocks = [];
  let position = 0;
  for (let index = 0; index < doc.childCount; index += 1) {
    const block = doc.child(index);
    blocks.push({ block, position });
    position += block.nodeSize;
  }
  let changed = false;
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const { block, position: blockPosition } = blocks[index];
    if (!block.isTextblock || block.type?.spec?.code || typeof block.forEach !== "function") continue;
    let text = "";
    const positions = [];
    let hasInlineNode = false;
    block.forEach((child, offset) => {
      if (!child.isText) {
        hasInlineNode = true;
        positions.push(blockPosition + 1 + offset);
        text += child.type?.name === "hard_break" || child.type?.name === "hardBreak" ? "\n" : "\uFFFC";
        return;
      }
      const value = String(child.textContent || "");
      for (let charIndex = 0; charIndex < value.length; charIndex += 1) {
        positions.push(blockPosition + 1 + offset + charIndex);
      }
      text += value;
    });
    const ranges = codexPlusImageCapsuleMapBlockRanges(text);
    if (!ranges.length) continue;
    const cleaned = codexPlusImageCapsuleStripMapLines(text, ranges);
    if (!hasInlineNode && !cleaned.trim()) {
      tr.delete(blockPosition, blockPosition + block.nodeSize);
      changed = true;
      continue;
    }
    for (let rangeIndex = ranges.length - 1; rangeIndex >= 0; rangeIndex -= 1) {
      const range = ranges[rangeIndex];
      const from = positions[range.start] ?? blockPosition + 1;
      const to = range.end < positions.length ? positions[range.end] : blockPosition + block.nodeSize - 1;
      if (to > from) {
        tr.delete(from, to);
        changed = true;
      }
    }
  }
  if (changed) view.dispatch(tr.setMeta("addToHistory", false));
  return changed;
}

// Markdown may split the generated mapping into a paragraph, lists, and a closing paragraph.
// Keep the original nodes so the host can still re-render them and disabling the extension restores display.
/** 给每个被藏掉的映射块的前一个元素打标记，并摘掉 root 里过期的标记；只在变化时写 DOM。 */
function codexPlusImageCapsuleSyncBeforeHidden(root, hiddenBlocks) {
  const before = new Set();
  for (const block of hiddenBlocks) {
    const prev = block.previousElementSibling;
    if (!prev) continue;
    before.add(prev);
    if (prev.getAttribute(codexPlusImageCapsuleBeforeHiddenAttr) !== "true") prev.setAttribute(codexPlusImageCapsuleBeforeHiddenAttr, "true");
  }
  for (const el of root.querySelectorAll(`[${codexPlusImageCapsuleBeforeHiddenAttr}]`)) {
    if (!before.has(el)) el.removeAttribute(codexPlusImageCapsuleBeforeHiddenAttr);
  }
}

// PlainMessage 把反引号内的文字渲染成 code。按原文校验整段，避免误藏用户写的标记或代码示例。
function codexPlusImageCapsulePlainMap(root) {
  if (root.closest?.("p, pre, code, blockquote, [contenteditable]")) return null;
  let text = "";
  const parts = [];
  for (const node of root.childNodes) {
    const start = text.length;
    if (node.nodeType === 3) text += node.nodeValue;
    else if (node.tagName === "CODE") text += "`" + node.textContent + "`";
    else if (node.matches?.(`[${codexPlusImageCapsuleMapTextAttr}]`)) text += node.textContent;
    else {
      const number = node.getAttribute?.(codexPlusImageCapsuleChipAttr);
      text += number ? `[Image #${number}]` : "\uFFFC";
    }
    if (text.length > start) parts.push({ node, start, end: text.length });
  }
  const ranges = codexPlusImageCapsuleMapBlockRanges(text)
    .filter(({ start, end }) => !text.slice(start, end).includes("\uFFFC"));
  if (!ranges.length) return null;
  const blocks = [];
  // 从后向前分割，只包装命中的文字，保持行内节点和正文原位，下一次扫描可复用。
  for (const range of ranges.toReversed()) {
    // Codex 拼接文本项时可能额外插入一行分隔。
    const start = range.start - (text.endsWith("\r\n", range.start) ? 2 : text.endsWith("\n", range.start) ? 1 : 0);
    for (const part of parts) {
      if (part.end <= start || part.start >= range.end) continue;
      if (part.node.nodeType !== 3) {
        blocks.push(part.node);
        continue;
      }
      const from = Math.max(0, start - part.start);
      const piece = part.node.splitText(from);
      const length = range.end - part.start - from;
      if (piece.nodeValue.length > length) piece.splitText(length);
      const span = root.ownerDocument.createElement("span");
      span.setAttribute(codexPlusImageCapsuleMapTextAttr, "");
      piece.replaceWith(span);
      span.append(piece);
      blocks.push(span);
    }
  }
  return { blocks, text: ranges.map(({ start, end }) => text.slice(start, end)).join("\n") };
}

function codexPlusImageCapsuleFindRenderedMap(bubble, text = bubble.textContent) {
  const none = { blocks: [], text: "" };
  if (text?.includes(codexPlusImageCapsuleMapMarker)) {
    const plain = bubble.querySelector('[class*="PlainMessage-"]');
    if (plain || !bubble.querySelector("p, pre, code")) {
      const map = codexPlusImageCapsulePlainMap(plain || bubble);
      if (map) return map;
    }
  }
  const normalize = (value) => String(value || "").replaceAll(String.fromCharCode(96), "").replace(/\s+/g, " ").trim();
  const openings = [codexPlusImageCapsuleMapOpening, codexPlusImageCapsuleLegacyMapOpening].map(normalize);
  const closing = normalize(codexPlusImageCapsuleMapClosing);
  const currentHeading = "Current turn attached images (exact attachment order):";
  const historyHeading = "Earlier turns in this conversation:";
  const currentRow = /^Attached image (\d+) \(raw tag \[Image #\1\]\) = user's \[Image #\d+\](?: \(.+\))?$/;
  const historyRow = /^\[Image #\d+\] = .+$/;
  for (const start of bubble.querySelectorAll("p, li, div, span")) {
    if (start.closest("pre, code, blockquote") || start.querySelector("p, li, div, ul, ol")) continue;
    const first = normalize(start.textContent);
    const opening = openings.find(header => first.startsWith(header));
    if (!opening) continue;
    const heading = first.slice(opening.length).trim();
    if (heading && heading !== currentHeading && heading !== historyHeading) continue;
    const blocks = [start];
    let history = heading === historyHeading;
    let expected = 1;
    let rows = 0;
    const result = () => ({ blocks, text: blocks.map(node => node.textContent || "").join("\n") });
    // CommonMark 可把下一节标题、结束语并入前一个 li，br 在 textContent 中不占字符。
    // 必须逐项验证，不能只凭整个列表的开头和结尾把用户内容一起隐藏。
    for (let block = start.nextElementSibling; block && blocks.length < 40; block = block.nextElementSibling) {
      if (block.matches?.("pre, blockquote")) break;
      const body = normalize(block.textContent);
      blocks.push(block);
      if (body === closing) {
        if (rows) return result();
        break;
      }
      if (body === currentHeading || body === historyHeading) {
        history = body === historyHeading;
        continue;
      }
      const list = block.tagName === "UL" || block.tagName === "OL";
      const items = list ? [...block.children] : [block];
      if (!items.length || (list && items.some(item => item.tagName !== "LI"))) break;
      let valid = true;
      for (const [index, item] of items.entries()) {
        let line = normalize(item.textContent).replace(/^- /, "");
        const ends = line.endsWith(closing);
        if (ends) line = line.slice(0, -closing.length).trimEnd();
        const nextSection = !history && line.endsWith(historyHeading);
        if (nextSection) line = line.slice(0, -historyHeading.length).trimEnd();
        if (history ? !historyRow.test(line) : Number(currentRow.exec(line)?.[1]) !== expected) {
          valid = false;
          break;
        }
        rows++;
        if (!history) expected++;
        if (nextSection) history = true;
        if (ends) {
          if (index === items.length - 1 && !nextSection) return result();
          valid = false;
          break;
        }
      }
      if (!valid) break;
    }
  }
  return none;
}

function codexPlusImageCapsuleMappedNumbers(text) {
  const out = [];
  for (const match of text.matchAll(/Attached image (\d+)\s*\(raw tag\s*\[Image #\d+\]\)\s*=\s*user's\s*\[Image #(\d+)\]/g)) {
    if (Number(match[1]) !== out.length + 1) return [];
    out.push(Number(match[2]));
  }
  return new Set(out).size === out.length ? out : [];
}

function codexPlusImageCapsuleSentTiles(bubble, mappedCount) {
  const selector = ".composer-attachment-surface, [data-message-attachment]";
  for (let box = bubble.parentElement, depth = 0; box && depth < 4; box = box.parentElement, depth++) {
    if (box.querySelectorAll("[data-user-message-bubble]").length !== 1) break;
    const collect = (query) => [...box.querySelectorAll(query)].filter((tile) =>
      !tile.contains(bubble) && !bubble.contains(tile)
      && !tile.closest("[data-codex-composer-root], [data-markdown-text-style], [data-response-annotation-target]")
      && (tile.compareDocumentPosition(bubble) & 4) !== 0
      && !tile.parentElement?.closest(query) && tile.querySelector("img")
    );
    const native = collect(selector);
    if (native.length) return native;
    if (mappedCount > 0) {
      const buttons = collect("button:has(img), [role='button']:has(img)").filter((tile) =>
        !tile.textContent?.trim()
      );
      if (buttons.length === mappedCount) return buttons;
    }
  }
  return [];
}

function codexPlusImageCapsuleIsImageInputItem(item) {
  return Boolean(item && typeof item === "object" && (item.type === "localImage" || item.type === "image"));
}

function codexPlusImageCapsuleItemKey(item) {
  if (!item || typeof item !== "object") return "";
  if (item.type === "localImage") return codexPlusImageCapsuleNormalizePath(item.path);
  if (item.type === "image") return String(item.url || "").trim();
  return "";
}

function codexPlusImageCapsulePoolMatchesItem(poolEntry, item) {
  if (!poolEntry || !item) return false;
  if (item.type === "localImage") {
    const itemPath = codexPlusImageCapsuleNormalizePath(item.path);
    if (!itemPath) return false;
    const poolPath = codexPlusImageCapsuleNormalizePath(poolEntry.localPath);
    if (poolPath && poolPath === itemPath) return true;
    const poolSrcPath = codexPlusImageCapsuleNormalizePath(poolEntry.src);
    if (poolSrcPath && !/^data:|^blob:/i.test(poolSrcPath) && poolSrcPath === itemPath) return true;
    return false;
  }
  if (item.type === "image") {
    const url = String(item.url || "").trim();
    if (!url) return false;
    return (poolEntry.src && poolEntry.src === url)
      || (poolEntry.downloadSrc && poolEntry.downloadSrc === url);
  }
  return false;
}

/**
 * 纯函数：重写 `turn/start` / `turn/steer` 的 `params.input`：
 * 1. 把文本项中的 `@Image #N` 转为 `[Image #N]`（同步修正 `text_elements` 字节偏移）；
 * 2. 根据正文 `[Image #N]` 的出现顺序重排附带图片（并裁剪已删胶囊对应的托管图片）；
 * 3. 在需要时附加 `[[codex-max-image-map]]` 映射块，确保模型在跨轮/跳号/乱序场景下零歧义。
 */
function codexPlusImageCapsuleSyncTurnParams(params, { poolEntries = [], historyEntries = [] } = {}) {
  if (!Array.isArray(params?.input) || !params.input.length) {
    return { params, matchedImages: [] };
  }
  if (params.outputSchema != null || params.output_schema != null) return { params, matchedImages: [] };
  if (codexPlusImageCapsuleIsStructuredControlInput(params.input)) {
    return { params, matchedImages: [] };
  }

  let textNormalized = false;
  const previousNumbers = new Set();
  const normalizedInput = params.input.map((item) => {
    if (item?.type !== "text" || typeof item.text !== "string") return item;
    const elementKey = Array.isArray(item.text_elements) ? "text_elements"
      : Array.isArray(item.textElements) ? "textElements" : null;
    const stripped = codexPlusImageCapsuleStripMapLinesAndElements(item.text, elementKey ? item[elementKey] : undefined);
    if (stripped.text === item.text && !item.text.includes("@Image #")) return item;
    if (stripped.text !== item.text && !stripped.text.trim()) {
      // 仅从完整的独立映射读回本轮编号，文件名始终从新附件取。
      for (const number of codexPlusImageCapsuleMappedNumbers(item.text)) previousNumbers.add(number);
    }
    const normalized = codexPlusImageCapsuleNormalizeTextAndElements(stripped.text, stripped.text_elements);
    textNormalized = true;
    return {
      ...item,
      text: normalized.text,
      ...(elementKey ? { [elementKey]: normalized.text_elements } : normalized.text_elements?.length ? { text_elements: normalized.text_elements } : {}),
    };
  });

  const combinedText = normalizedInput
    .filter((it) => it?.type === "text" && typeof it.text === "string")
    .map((it) => it.text)
    .join("\n");
  const refs = codexPlusImageCapsuleExtractImageNumbers(combinedText);

  const imageSlots = [];
  normalizedInput.forEach((item, idx) => {
    if (codexPlusImageCapsuleIsImageInputItem(item)) imageSlots.push({ idx, item });
  });

  const managedPool = Array.isArray(poolEntries) ? poolEntries.filter((e) => e && Number.isInteger(e.num) && e.num > 0) : [];
  const hasPool = managedPool.length > 0;
  const historyList = Array.isArray(historyEntries) ? historyEntries : [];
  const historyByNumber = new Map(historyList.map((h) => [h.number, h]));

  // 没有行内图片引用、没有托管池、也没有待映射图片时原样返回。
  if (!refs.ordered.length && !hasPool && !textNormalized) {
    return { params, matchedImages: [] };
  }

  const poolByNum = new Map();
  for (const entry of managedPool) {
    if (!poolByNum.has(entry.num)) poolByNum.set(entry.num, entry);
  }

  // 把输入里的每个图片项与托管池配对（1 对 1 消费，兼容重复粘贴同一张图）。
  const usedSlotIndices = new Set();
  const matchedImages = []; // { number, item, filename, path, refKey }

  // Pass 1：精确匹配每个被引用的 [Image #N] -> 对应的 input 图片项
  for (const num of refs.ordered) {
    const poolEntry = poolByNum.get(num);
    if (!poolEntry) continue;
    let foundSlot = null;
    for (let s = 0; s < imageSlots.length; s++) {
      if (usedSlotIndices.has(s)) continue;
      if (codexPlusImageCapsulePoolMatchesItem(poolEntry, imageSlots[s].item)) {
        foundSlot = s;
        break;
      }
    }
    // Pass 1b：若 localPath 尚未同步到 DOM，按原生附件栏位次兜底匹配
    if (foundSlot === null && !poolEntry.localPath && Number.isInteger(poolEntry.orderIndex)) {
      const candidate = poolEntry.orderIndex;
      if (imageSlots[candidate]?.item.type === "localImage" && !usedSlotIndices.has(candidate)) {
        foundSlot = candidate;
      }
    }
    if (foundSlot !== null) {
      usedSlotIndices.add(foundSlot);
      const item = imageSlots[foundSlot].item;
      matchedImages.push({
        number: num,
        item,
        filename: poolEntry.filename || codexPlusImageCapsuleBasename(item.path) || "",
        path: codexPlusImageCapsuleItemKey(item),
        refKey: poolEntry.refKey || "",
      });
    }
  }

  // 没有编辑器快照时，先满足新编号。若剩余编号与附件一一对应，重发或换图以本轮附件为准。
  const unmatched = refs.ordered.filter(num => !matchedImages.some(m => m.number === num));
  const remaining = imageSlots.length - usedSlotIndices.size;
  const fresh = unmatched.filter(num => !historyByNumber.has(num));
  const replay = unmatched.filter(num => previousNumbers.has(num));
  const current = unmatched.length === remaining ? unmatched
    : fresh.length < remaining && replay.length === remaining ? replay : fresh;
  for (const num of current) {
    const nextSlot = imageSlots.findIndex((_, s) => !usedSlotIndices.has(s));
    if (nextSlot < 0) break;
    usedSlotIndices.add(nextSlot);
    const item = imageSlots[nextSlot].item;
    matchedImages.push({
      number: num,
      item,
      filename: codexPlusImageCapsuleBasename(item.path) || "",
      path: codexPlusImageCapsuleItemKey(item),
      refKey: "",
    });
  }
  matchedImages.sort((a, b) => refs.ordered.indexOf(a.number) - refs.ordered.indexOf(b.number));

  // Pass 3：检查剩余未消费的 input 图片项——
  // 若属于曾确认插入过行内胶囊但后来被用户删除的托管图片则裁剪掉；否则原样保留（绝不误删非托管图片）。
  const unmanagedRemaining = [];
  for (let s = 0; s < imageSlots.length; s++) {
    if (usedSlotIndices.has(s)) continue;
    const slotItem = imageSlots[s].item;
    const matchedDeletedChip = managedPool.find(
      (entry) => entry.chipConfirmed && !refs.ordered.includes(entry.num) && codexPlusImageCapsulePoolMatchesItem(entry, slotItem),
    );
    if (matchedDeletedChip) continue;
    unmanagedRemaining.push(slotItem);
  }

  // 重组 input：保留所有非图片项原相对顺序，并将重排后的图片项放回原图片区位置。
  const finalImages = [...matchedImages.map((m) => m.item), ...unmanagedRemaining];
  const nextInput = [];
  let imagesInserted = false;
  const firstImagePos = imageSlots.length ? imageSlots[0].idx : -1;
  for (let i = 0; i < normalizedInput.length; i++) {
    if (i === firstImagePos) {
      nextInput.push(...finalImages);
      imagesInserted = true;
    }
    if (!codexPlusImageCapsuleIsImageInputItem(normalizedInput[i])) {
      if (normalizedInput[i]?.type === "text" && !normalizedInput[i].text?.trim() && params.input[i]?.text?.includes(codexPlusImageCapsuleMapMarker)) continue;
      nextInput.push(normalizedInput[i]);
    }
  }
  if (!imagesInserted && finalImages.length) {
    nextInput.push(...finalImages);
  }

  // 决定是否需要注入映射说明：
  // 只要正文中引用了 [Image #N]（包含引用本轮或较早轮次），且本轮尚未注入过映射，就注入明确的一对一映射表。
  const referencedHistory = refs.ordered
    .filter(num => !matchedImages.some(m => m.number === num))
    .map(num => historyByNumber.get(num)).filter(Boolean);
  const shouldInjectMap = matchedImages.length > 0 || referencedHistory.length > 0;
  if (shouldInjectMap) {
    const mapBody = codexPlusImageCapsuleBuildMapBlock({
      currentImages: matchedImages,
      historyImages: referencedHistory,
    });
    if (mapBody) {
      let lastText = "";
      for (const item of nextInput) {
        if (item?.type === "text" && typeof item.text === "string") lastText = item.text;
      }
      const mapText = lastText.endsWith("\n") ? mapBody : `\n${mapBody}`;
      nextInput.push({ type: "text", text: mapText, text_elements: [] });
    }
  }

  return {
    params: { ...params, input: nextInput },
    matchedImages,
  };
}

function codexPlusImageCapsuleFindComposerController(editor) {
  if (!editor) return null;
  for (let el = editor; el; el = el.parentElement) {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
    if (!key) continue;
    for (let fiber = el[key], depth = 0; fiber && depth < 45; fiber = fiber.return, depth++) {
      const ctrl = fiber.memoizedProps?.composerController;
      if (ctrl?.view?.dom === editor) return ctrl;
    }
    break;
  }
  return null;
}

function codexPlusImageCapsuleReadTileMeta(tileEl, img, orderIndex) {
  const domSrc = img.currentSrc || img.getAttribute("src") || "";
  const domName = tileEl.getAttribute("aria-label") || img.getAttribute("alt") || "image.png";
  const domTargetId = tileEl.getAttribute("data-attachment-transition-target") || tileEl.id || "";
  const domLocalPath = tileEl.getAttribute("data-local-path") || "";

  let refKey = "";
  let localPath = domLocalPath;
  let src = domSrc;
  let downloadSrc = "";
  let filename = domName;
  let onRemove = null;

  const fiberKey = Object.keys(tileEl).find((k) => k.startsWith("__reactFiber$"));
  if (fiberKey) {
    for (let f = tileEl[fiberKey], depth = 0; f && depth < 14; f = f.return, depth++) {
      const props = f.memoizedProps;
      if (!props || typeof props !== "object") continue;
      if (props.variant === "composer" && ("referenceKey" in props || "onRemove" in props || "previewItems" in props)) {
        if (typeof props.referenceKey === "string" && props.referenceKey) refKey = props.referenceKey;
        if (typeof props.src === "string" && props.src) src = props.src;
        if (typeof props.filename === "string" && props.filename) filename = props.filename;
        if (typeof props.onRemove === "function") onRemove = props.onRemove;
        const pItems = Array.isArray(props.previewItems) ? props.previewItems : null;
        const pIdx = Number.isInteger(props.previewIndex) ? props.previewIndex : 0;
        const pItem = pItems?.[pIdx];
        if (pItem && typeof pItem === "object") {
          if (!refKey && typeof pItem.attachmentId === "string" && pItem.attachmentId) refKey = pItem.attachmentId;
          if (typeof pItem.attachmentSrc === "string" && pItem.attachmentSrc && !/^data:|^blob:/i.test(pItem.attachmentSrc)) {
            localPath = pItem.attachmentSrc;
          }
          if (typeof pItem.downloadSrc === "string" && pItem.downloadSrc) downloadSrc = pItem.downloadSrc;
          if (!filename && typeof pItem.title === "string" && pItem.title) filename = pItem.title;
        }
        break;
      }
    }
  }

  if (!refKey) {
    refKey = domTargetId || `dom:${orderIndex}:${domSrc.slice(0, 48)}`;
  }
  return { refKey, localPath, src, downloadSrc, filename, onRemove, tileEl, orderIndex };
}

function codexPlusImageCapsuleRemoveNativeTile(meta) {
  if (!meta) return;
  if (typeof meta.onRemove === "function") {
    try {
      meta.onRemove();
      return;
    } catch {}
  }
  const tile = meta.tileEl;
  if (!tile?.isConnected) return;
  const btn =
    tile.querySelector('button[aria-label*="Remove"], button[aria-label*="移除"], button[aria-label*="Delete"]')
    || tile.querySelector("button");
  btn?.click?.();
}

function codexPlusImageCapsuleInsertNode(ctrl, nodeKey, filename) {
  if (!ctrl?.view?.state?.schema?.nodes?.attachmentReference) return false;
  const { view } = ctrl;
  if (!view.editable || view.composing) return false;

  // 优先走 Codex 原生 insertAttachmentReference（带空格与光标推进处理）
  if (typeof ctrl.insertAttachmentReference === "function") {
    try {
      if (ctrl.insertAttachmentReference(nodeKey, filename)) return true;
    } catch {}
  }

  // 若拖拽或点“+ 添加文件”导致编辑器短暂失焦，isInputActive 为 false 时直接发 ProseMirror 事务插入。
  try {
    const { state } = view;
    if (state.selection.$from.parent.type.spec.code) return false;
    const nodeType = state.schema.nodes.attachmentReference;
    const node = nodeType.create({ key: nodeKey, filename, colorIndex: 0 });
    let tr = state.tr.replaceSelectionWith(node, false);
    const beforePos = tr.selection.from - node.nodeSize;
    const textBefore = tr.doc.resolve(beforePos).nodeBefore?.textContent ?? "";
    if (/\S$/.test(textBefore)) {
      tr = tr.insert(beforePos, state.schema.text(" "));
    }
    tr = tr.insertText(" ");
    view.dispatch(tr.scrollIntoView());
    return true;
  } catch {
    return false;
  }
}

function codexPlusImageCapsuleCollectDocChips(view) {
  const chips = [];
  if (!view?.state?.doc) return chips;
  view.state.doc.descendants((node, pos) => {
    if (node.type?.name !== "attachmentReference") return;
    const key = String(node.attrs?.key || "");
    if (!key.startsWith(codexPlusImageCapsuleNodeKeyPrefix)) return;
    const refKey = key.slice(codexPlusImageCapsuleNodeKeyPrefix.length);
    const fnMatch = codexPlusImageCapsuleNodeFileRe.exec(String(node.attrs?.filename || ""));
    const num = fnMatch ? Number.parseInt(fnMatch[1], 10) : 0;
    chips.push({ pos, nodeKey: key, refKey, num, node });
  });
  return chips;
}

// 恢复草稿时编辑器可能只留下序列化的 @Image #N。先找回仍有附件的引用，再判断是否退格删除。
function codexPlusImageCapsuleRestoreReferences(view, missing) {
  const pending = new Map(missing.map(entry => [entry.num, entry]));
  const matches = new Map();
  const { state } = view;
  state.doc.descendants((node, pos, parent) => {
    if (!node.isText || parent?.type?.spec?.code || node.marks?.some(mark => mark.type.spec.code)) return;
    for (const match of node.text.matchAll(codexPlusImageCapsuleMentionTokenRe)) {
      const entry = pending.get(Number(match[1]));
      if (!entry || match[1] !== String(entry.num)) continue;
      const from = pos + match.index;
      // 同一编号在正文中出现多次时，无法证明哪一处是原来的胶囊。
      matches.set(entry, matches.has(entry) ? null : { from, to: from + match[0].length });
    }
  });
  if (!matches.size) return matches;
  const tr = state.tr;
  let changed = false;
  for (const [entry, range] of [...matches].reverse()) {
    if (!range) continue;
    const node = state.schema.nodes.attachmentReference.create({
      key: codexPlusImageCapsuleNodeKeyPrefix + entry.refKey,
      filename: `Image #${entry.num}`,
      colorIndex: entry.colorIndex ?? 0,
    });
    tr.replaceWith(range.from, range.to, node);
    changed = true;
  }
  if (changed) view.dispatch(tr.setMeta("addToHistory", false));
  return matches;
}

function codexPlusImageCapsuleGetConvId(composerRoot) {
  const raw = String(
    composerRoot?.querySelector?.("[data-above-composer-conversation-id]")
      ?.getAttribute?.("data-above-composer-conversation-id") || "",
  ).trim();
  if (raw) return raw.replace(/^local:/i, "");
  if (composerRoot?.getAttribute?.("data-composer-placement") === "home") return "home";
  return "";
}

function codexPlusImageCapsuleIsVisibleEl(el) {
  if (!el || !el.isConnected) return false;
  const r = el.getBoundingClientRect?.();
  if (!r || r.width <= 0 || r.height <= 0) return false;
  try {
    return getComputedStyle(el).visibility === "visible";
  } catch {
    return true;
  }
}

function codexPlusImageCapsuleFindThreadScroller(composerRoot, convId) {
  if (!composerRoot) return null;
  if (composerRoot.getAttribute?.("data-composer-placement") === "home" || /^(?:local:)?client-new-thread:/i.test(convId)) {
    return null;
  }
  const direct = composerRoot.closest?.(".thread-scroll-container");
  if (direct) return codexPlusImageCapsuleIsVisibleEl(direct) ? direct : null;
  const tabController = composerRoot.closest?.("[data-app-shell-tab-panel-controller]") || null;
  for (let scope = composerRoot.parentElement; scope; scope = scope.parentElement) {
    const otherVisibleComposer = [...(scope.querySelectorAll?.("[data-codex-composer-root]") || [])]
      .some((node) => node !== composerRoot && codexPlusImageCapsuleIsVisibleEl(node));
    if (otherVisibleComposer) break;
    const scrollers = [...(scope.querySelectorAll?.(".thread-scroll-container") || [])]
      .filter((el) =>
        codexPlusImageCapsuleIsVisibleEl(el)
        && (el.closest?.("[data-app-shell-tab-panel-controller]") || null) === tabController,
      );
    if (scrollers.length === 1) return scrollers[0];
    if (scrollers.length > 1) return null;
    if (tabController && scope === tabController) break;
  }
  return null;
}

function codexPlusImageCapsuleScanHistoryMaxNumber(composerRoot, convId) {
  let max = 0;
  const scroller = codexPlusImageCapsuleFindThreadScroller(composerRoot, convId);
  if (!scroller) return 0;
  for (const bubble of scroller.querySelectorAll("[data-user-message-bubble]")) {
    const nums = codexPlusImageCapsuleExtractImageNumbers(bubble.textContent || "");
    for (const n of nums.ordered) {
      if (n > max) max = n;
    }
    for (const chip of bubble.querySelectorAll(`[${codexPlusImageCapsuleChipAttr}]`)) {
      const n = Number.parseInt(chip.getAttribute(codexPlusImageCapsuleChipAttr) || "", 10);
      if (Number.isInteger(n) && n > max) max = n;
    }
  }
  return max;
}

// 导出纯函数供单元测试直接验证；在 Codex 渲染进程中挂到 codexPlus.extension。
if (typeof globalThis !== "undefined") {
  globalThis.__codexPlusImageCapsuleCore = {
    codexPlusImageCapsuleMapMarker,
    codexPlusImageCapsuleNormalizeTextAndElements,
    codexPlusImageCapsuleExtractImageNumbers,
    codexPlusImageCapsuleBuildMapBlock,
    codexPlusImageCapsuleStripMapLines,
    codexPlusImageCapsuleMapBlockRanges,
    codexPlusImageCapsuleStripMapFromEditor,
    codexPlusImageCapsuleFindRenderedMap,
    codexPlusImageCapsuleSyncBeforeHidden,
    codexPlusImageCapsuleMappedNumbers,
    codexPlusImageCapsuleSentTiles,
    codexPlusImageCapsuleSyncTurnParams,
    codexPlusImageCapsuleInsertNode,
    codexPlusImageCapsuleCollectDocChips,
  };
}

if (typeof codexPlus !== "undefined" && typeof codexPlus.extension === "function") {
  codexPlus.extension((ctx) => {
    const rootSelector = "[data-codex-composer-root]";
    const rowSelector = "[data-composer-attachments-row]";
    const tileSelector = '.composer-attachment-surface[class~="group/composer-attachment"]';
    // 新版将预览和移除拆为两个按钮。整张卡片负责隐藏，只有缩略图所在的按钮负责预览。
    const thumbnailSelector = ":scope > .composer-attachment-surface img, :scope > button > .composer-attachment-surface img";
    // 原生 attachmentReference 忽略 style 变更，但写 data-* 会触发节点重建，露出 @Image #N。
    const editorChipSelector = '.ProseMirror [style*="--codex-plus-img-label:"]';
    const chipSelector = `${editorChipSelector}, [${codexPlusImageCapsuleChipAttr}]`;
    const editorChipRefs = new WeakMap();
    const fallbackScope = `${rootSelector} [data-composer-attachments] ${rowSelector} ${tileSelector}[${codexPlusImageCapsuleFallbackAttr}]`;

    // 每个输入框的实时状态；外加按 conversationId 保存的跨轮历史编号与最近提交快照（应对发送瞬间清空 DOM）。
    const composerStates = new WeakMap();
    const activeComposers = new Set();
    const historyByConv = new Map(); // 每个会话只保留编号、文件名和消息 ID。
    const recentPoolsByConv = new Map(); // convId -> { savedAt, entries: [...] }
    const fallbackMarked = new Set();

    let hoverPopup = null;
    let hoverOwner = null;

    const style = document.createElement("style");
    style.id = codexPlusImageCapsuleStyleId;
    style.setAttribute("data-codex-plus-ext", "image-capsule");
    style.textContent = `
      [${codexPlusImageCapsuleHiddenAttr}="true"] {
        display: none !important;
      }
      .rich-text-user-turn > [${codexPlusImageCapsuleBeforeHiddenAttr}="true"] {
        margin-bottom: 0 !important;
        margin-block-end: 0 !important;
      }
      [${codexPlusImageCapsuleTileHiddenAttr}="true"],
      [${codexPlusImageCapsuleSentTileHiddenAttr}="true"] {
        display: none !important;
      }
      [data-composer-attachments][${codexPlusImageCapsuleLaneCollapsedAttr}="true"] {
        padding: var(--padding-composer-empty-attachments, 8px 8px 6px) !important;
        min-block-size: 0 !important;
      }
      [data-composer-attachments][${codexPlusImageCapsuleLaneCollapsedAttr}="true"] > [data-composer-attachments-scroll-container] {
        display: none !important;
      }
      /* ProseMirror 内联图片胶囊（参考 agy-max，纯伪元素渲染不改动 NodeView 子节点） */
      ${editorChipSelector},
      .codex-plus-sent-img-chip {
        display: inline-flex !important;
        align-items: center !important;
        gap: 5px !important;
        height: 22px !important;
        padding: 0 7px 0 3px !important;
        margin: 0 2px !important;
        vertical-align: -4px !important;
        box-sizing: border-box !important;
        border: 1px solid var(--color-token-border-default, var(--wb-border, color-mix(in srgb, currentColor 16%, transparent))) !important;
        border-radius: 6px !important;
        background: var(--color-surface-secondary, var(--wb-surface-secondary, color-mix(in srgb, currentColor 5%, transparent))) !important;
        color: var(--wb-text-primary, inherit) !important;
        font-size: 12px !important;
        font-weight: 500 !important;
        line-height: 1 !important;
        text-decoration: none !important;
        white-space: nowrap !important;
        cursor: pointer !important;
        user-select: none !important;
      }
      ${editorChipSelector}:hover,
      .codex-plus-sent-img-chip:hover {
        border-color: var(--wb-border-hover, color-mix(in srgb, currentColor 28%, transparent)) !important;
        background: color-mix(in srgb, var(--color-surface-secondary, #f5f5f5) 85%, currentColor 5%) !important;
      }
      ${editorChipSelector} > * {
        display: none !important;
      }
      ${editorChipSelector}::before,
      .codex-plus-sent-img-chip::before {
        content: "";
        display: inline-block;
        width: 16px;
        height: 16px;
        flex: none;
        border-radius: 3px;
        background-color: color-mix(in srgb, currentColor 10%, transparent);
        background-image: var(--codex-plus-thumb, none);
        background-position: center;
        background-size: cover;
        background-repeat: no-repeat;
      }
      ${editorChipSelector}::after,
      .codex-plus-sent-img-chip::after {
        content: var(--codex-plus-img-label, attr(${codexPlusImageCapsuleChipLabelAttr}));
        white-space: nowrap;
        pointer-events: none;
      }
      /* 悬停大图预览浮层 */
      .codex-plus-img-hover {
        position: fixed;
        z-index: 99999;
        pointer-events: none;
        padding: 6px;
        border-radius: 10px;
        border: 1px solid var(--color-token-border-default, rgba(128, 128, 128, 0.2));
        background: var(--color-surface-elevated, var(--wb-surface-primary, #fff));
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.18);
        max-width: 280px;
      }
      .codex-plus-img-hover img {
        display: block;
        max-width: 264px;
        max-height: 200px;
        border-radius: 6px;
        object-fit: contain;
        background: var(--color-surface-secondary, #f5f5f5);
      }
      .codex-plus-img-hover-cap {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-top: 5px;
        font-size: 11px;
        color: var(--wb-text-secondary, #666);
      }
      .codex-plus-img-hover-num {
        font-weight: 600;
        color: var(--wb-text-primary, inherit);
        white-space: nowrap;
      }
      .codex-plus-img-hover-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      /* 兜底紧凑胶囊样式（用于尚在上传或无 ProseMirror 时） */
      ${fallbackScope} {
        inline-size: auto;
        block-size: 24px;
        min-inline-size: 0;
        box-sizing: border-box;
        align-items: center;
        padding-inline: 24px 8px;
        border: 1px solid var(--color-token-border-default, var(--wb-border, color-mix(in srgb, currentColor 16%, transparent)));
        border-radius: 6px;
        background: var(--color-surface-secondary, var(--wb-surface-secondary, color-mix(in srgb, currentColor 5%, transparent)));
      }
      ${fallbackScope} > .composer-attachment-surface,
      ${fallbackScope} > button:has(> .composer-attachment-surface img) {
        position: absolute;
        inset: 3px auto 3px 4px;
        inset-inline-start: 4px;
        inset-inline-end: auto;
        inline-size: 16px;
        block-size: 16px;
        border-radius: 3px;
      }
      ${fallbackScope}::after {
        content: attr(${codexPlusImageCapsuleFallbackAttr}) / "";
        white-space: nowrap;
        font-size: 12px;
        font-weight: 500;
        line-height: 1;
        pointer-events: none;
      }
    `;

    function getConvHistory(convId) {
      let map = historyByConv.get(convId);
      if (!map) {
        map = new Map();
        historyByConv.set(convId, map);
      }
      return map;
    }

    function getComposerState(composerRoot) {
      let st = composerStates.get(composerRoot);
      if (!st) {
        st = {
          root: composerRoot,
          convId: codexPlusImageCapsuleGetConvId(composerRoot),
          pool: new Map(), // refKey -> { refKey, num, localPath, src, downloadSrc, filename, onRemove, tileEl, orderIndex, chipConfirmed }
          nextNum: 0,
          syncing: false,
          lastHadTiles: false,
        };
        composerStates.set(composerRoot, st);
      }
      activeComposers.add(st);
      return st;
    }

    function hideHoverPreview() {
      if (hoverPopup) {
        hoverPopup.remove();
        hoverPopup = null;
      }
      hoverOwner = null;
    }

    function showHoverPreview(anchorEl, { src, label, filename }) {
      if (!src || !anchorEl?.isConnected) {
        hideHoverPreview();
        return;
      }
      if (hoverOwner === anchorEl && hoverPopup?.isConnected) return;
      hideHoverPreview();
      const rect = anchorEl.getBoundingClientRect();
      if (!rect.width && !rect.height) return;
      const vw = window.innerWidth || 1200;
      const placeBelow = rect.top < 230;
      const centerX = Math.max(148, Math.min(vw - 148, rect.left + rect.width / 2));

      const popup = document.createElement("div");
      popup.className = "codex-plus-img-hover";
      popup.setAttribute("data-codex-plus-ext", "image-capsule");
      popup.style.left = `${Math.round(centerX)}px`;
      if (placeBelow) {
        popup.style.top = `${Math.round(rect.bottom + 8)}px`;
        popup.style.transform = "translateX(-50%)";
      } else {
        popup.style.top = `${Math.round(rect.top - 8)}px`;
        popup.style.transform = "translate(-50%, -100%)";
      }

      const img = document.createElement("img");
      img.src = src;
      img.alt = label;
      popup.appendChild(img);

      const cap = document.createElement("div");
      cap.className = "codex-plus-img-hover-cap";
      const numSpan = document.createElement("span");
      numSpan.className = "codex-plus-img-hover-num";
      numSpan.textContent = label;
      cap.appendChild(numSpan);
      if (filename) {
        const nameSpan = document.createElement("span");
        nameSpan.className = "codex-plus-img-hover-name";
        nameSpan.textContent = filename;
        cap.appendChild(nameSpan);
      }
      popup.appendChild(cap);
      document.body.appendChild(popup);
      hoverPopup = popup;
      hoverOwner = anchorEl;
    }

    function snapshotPoolForRequest(st) {
      if (!st.convId || st.convId === "home" || !st.pool.size) return;
      // 快照只用于在编辑器清空后按附件本身认回编号，不能推断删除或按旧位置猜测。
      recentPoolsByConv.set(st.convId, {
        savedAt: Date.now(),
        entries: [...st.pool.values()].map(({ num, localPath, src, downloadSrc, filename }) =>
          ({ num, localPath, src, downloadSrc, filename })),
      });
    }

    function syncComposer(composerRoot, nextFallbackSet) {
      const st = getComposerState(composerRoot);
      const convId = codexPlusImageCapsuleGetConvId(composerRoot);
      if (convId !== st.convId) {
        st.convId = convId;
        st.pool.clear();
        st.nextNum = 0;
      }

      const editor = composerRoot.querySelector('.ProseMirror[data-codex-composer][contenteditable="true"]');
      const ctrl = editor ? codexPlusImageCapsuleFindComposerController(editor) : null;
      const view = ctrl?.view || null;
      const canInline = Boolean(view?.state?.schema?.nodes?.attachmentReference);
      const zh = codexPlusImageCapsuleIsZh();

      const lane = composerRoot.querySelector("[data-composer-attachments]");
      const row = lane?.querySelector(rowSelector) || null;
      const rawTiles = row
        ? [...row.querySelectorAll(tileSelector)].filter(
            (el) => el.closest(rootSelector) === composerRoot && !el.closest('[contenteditable="true"], [hidden], [inert]'),
          )
        : [];

      const readyTiles = [];
      let orderIndex = 0;
      for (const el of rawTiles) {
        const img = el.querySelector(thumbnailSelector);
        if (!img || el.querySelector('[role="progressbar"]')) continue;
        readyTiles.push(codexPlusImageCapsuleReadTileMeta(el, img, orderIndex++));
      }

      // 兜底：无 ProseMirror attachmentReference 能力时，仅做紧凑胶囊美化
      if (!canInline) {
        let idx = 0;
        for (const meta of readyTiles) {
          meta.tileEl.removeAttribute(codexPlusImageCapsuleTileHiddenAttr);
          const label = codexPlusImageCapsuleFormatLabel(++idx, zh);
          if (meta.tileEl.getAttribute(codexPlusImageCapsuleFallbackAttr) !== label) {
            meta.tileEl.setAttribute(codexPlusImageCapsuleFallbackAttr, label);
          }
          nextFallbackSet.add(meta.tileEl);
        }
        lane?.removeAttribute(codexPlusImageCapsuleLaneCollapsedAttr);
        return;
      }

      if (st.syncing || view.composing) return;
      st.syncing = true;
      try {
        const docChips = codexPlusImageCapsuleCollectDocChips(view);
        const docChipByRef = new Map();
        for (const ch of docChips) {
          if (!docChipByRef.has(ch.refKey)) docChipByRef.set(ch.refKey, ch);
        }

        const isNewThread = !convId || convId === "home" || /^(?:local:)?client-new-thread:/i.test(convId);
        const histMap = isNewThread ? null : getConvHistory(convId);
        const historyMax = isNewThread ? 0 : codexPlusImageCapsuleScanHistoryMaxNumber(composerRoot, convId);
        if (readyTiles.length === 0 && docChips.length === 0 && st.pool.size === 0 && historyMax === 0 && (!histMap || histMap.size === 0)) {
          st.nextNum = 0;
        }
        let maxNum = Math.max(st.nextNum, historyMax);
        if (histMap) {
          for (const n of histMap.keys()) if (n > maxNum) maxNum = n;
        }
        for (const e of st.pool.values()) if (e.num > maxNum) maxNum = e.num;
        for (const ch of docChips) if (ch.num > maxNum) maxNum = ch.num;

        const liveRefKeys = new Set();
        const newlyAdded = [];

        for (const meta of readyTiles) {
          liveRefKeys.add(meta.refKey);
          let entry = st.pool.get(meta.refKey);
          if (!entry) {
            const existingDocChip = docChipByRef.get(meta.refKey);
            const num = existingDocChip?.num > 0 ? existingDocChip.num : ++maxNum;
            if (num > maxNum) maxNum = num;
            entry = {
              ...meta,
              num,
              chipConfirmed: Boolean(existingDocChip),
            };
            st.pool.set(meta.refKey, entry);
            if (!existingDocChip) newlyAdded.push(entry);
          } else {
            entry.localPath = meta.localPath || entry.localPath;
            entry.src = meta.src || entry.src;
            entry.downloadSrc = meta.downloadSrc || entry.downloadSrc;
            entry.filename = meta.filename || entry.filename;
            entry.onRemove = meta.onRemove || entry.onRemove;
            entry.tileEl = meta.tileEl;
            entry.orderIndex = meta.orderIndex;
            if (docChipByRef.has(meta.refKey)) entry.chipConfirmed = true;
          }
        }
        st.nextNum = maxNum;

        // 1. 新粘贴/添加的图片：立刻在光标处插入原生 attachmentReference 行内胶囊
        for (const entry of newlyAdded) {
          const nodeKey = `${codexPlusImageCapsuleNodeKeyPrefix}${entry.refKey}`;
          if (codexPlusImageCapsuleInsertNode(ctrl, nodeKey, `Image #${entry.num}`)) {
            entry.chipConfirmed = true;
          }
        }

        // 真正删除与草稿降为纯文本都会让节点消失。只处理当前输入框里已经确认过的引用。
        let updatedChips = codexPlusImageCapsuleCollectDocChips(view);
        let updatedRefSet = new Set(updatedChips.map((c) => c.refKey));
        const missing = [...st.pool.values()].filter(entry =>
          liveRefKeys.has(entry.refKey) && entry.chipConfirmed && !updatedRefSet.has(entry.refKey));
        const mentions = missing.length ? codexPlusImageCapsuleRestoreReferences(view, missing) : null;
        if (mentions?.size) {
          updatedChips = codexPlusImageCapsuleCollectDocChips(view);
          updatedRefSet = new Set(updatedChips.map((c) => c.refKey));
        }

        // 2. 双向同步删除：
        // (a) 用户在编辑器里退格删掉了曾经确认插入的胶囊 -> 同步移除底层 Codex 图片附件
        for (const entry of missing) {
          // 多处同号引用不能原位恢复，也不能据此删除原图，保留顶部附件。
          if (mentions.has(entry) || updatedRefSet.has(entry.refKey)) continue;
          st.pool.delete(entry.refKey);
          codexPlusImageCapsuleRemoveNativeTile(entry);
          liveRefKeys.delete(entry.refKey);
        }
        // (b) 用户在预览弹窗或其他入口移除了底层附件 -> 同步删掉编辑器里对应的残留胶囊
        const editorHasText = Boolean(editor.textContent?.trim());
        if (st.lastHadTiles && !editorHasText && !liveRefKeys.size) snapshotPoolForRequest(st);
        for (const [refKey, entry] of [...st.pool.entries()]) {
          if (!liveRefKeys.has(refKey)) {
            if (updatedRefSet.has(refKey)) {
              try {
                ctrl.removeAttachmentReferences?.(`${codexPlusImageCapsuleNodeKeyPrefix}${refKey}`);
              } catch {}
            }
            st.pool.delete(refKey);
          }
        }
        // 清理草稿中无对应附件的孤立胶囊（如切换草稿或取消上传）
        for (const ch of updatedChips) {
          if (!liveRefKeys.has(ch.refKey) && !st.pool.has(ch.refKey)) {
            try {
              ctrl.removeAttachmentReferences?.(ch.nodeKey);
            } catch {}
          }
        }

        st.lastHadTiles = liveRefKeys.size > 0;
        if (st.pool.size > 0) snapshotPoolForRequest(st);

        // 3. 只改外层 style，图片身份保存在 WeakMap，交给编辑器管理内容和节点生命周期。
        const finalChips = codexPlusImageCapsuleCollectDocChips(view);
        const confirmedInDoc = new Set();
        for (const ch of finalChips) {
          const entry = st.pool.get(ch.refKey);
          if (!entry) continue;
          entry.chipConfirmed = true;
          entry.colorIndex = ch.node.attrs.colorIndex;
          const dom = view.nodeDOM?.(ch.pos);
          if (!dom || dom.nodeType !== 1) continue;
          confirmedInDoc.add(ch.refKey);
          editorChipRefs.set(dom, entry.refKey);
          const label = JSON.stringify(codexPlusImageCapsuleFormatLabel(entry.num, zh));
          if (dom.style.getPropertyValue("--codex-plus-img-label") !== label) {
            dom.style.setProperty("--codex-plus-img-label", label);
          }
          const thumbCss = codexPlusImageCapsuleCssUrl(entry.src);
          if (thumbCss && dom.style.getPropertyValue("--codex-plus-thumb") !== thumbCss) {
            dom.style.setProperty("--codex-plus-thumb", thumbCss);
          }
        }

        // 4. 仅隐藏已确认在编辑器中呈现行内胶囊的原生顶部图片卡片；未确认的保留紧凑胶囊兜底
        for (const meta of readyTiles) {
          if (confirmedInDoc.has(meta.refKey)) {
            meta.tileEl.setAttribute(codexPlusImageCapsuleTileHiddenAttr, "true");
            meta.tileEl.removeAttribute(codexPlusImageCapsuleFallbackAttr);
          } else {
            meta.tileEl.removeAttribute(codexPlusImageCapsuleTileHiddenAttr);
            const label = codexPlusImageCapsuleFormatLabel(st.pool.get(meta.refKey)?.num ?? meta.orderIndex + 1, zh);
            if (meta.tileEl.getAttribute(codexPlusImageCapsuleFallbackAttr) !== label) {
              meta.tileEl.setAttribute(codexPlusImageCapsuleFallbackAttr, label);
            }
            nextFallbackSet.add(meta.tileEl);
          }
        }

        // 若顶部附件栏里所有可见子项都已转为行内胶囊，则折叠回空附件留白（保留 PDF 等非图片附件）
        if (lane && row) {
          const hasVisibleRowChild = [...row.children].some((child) => {
            if (child.getAttribute(codexPlusImageCapsuleTileHiddenAttr) === "true") return false;
            if (child.children.length === 1 && child.firstElementChild?.getAttribute(codexPlusImageCapsuleTileHiddenAttr) === "true") {
              return false;
            }
            return true;
          });
          if (!hasVisibleRowChild && confirmedInDoc.size > 0) {
            lane.setAttribute(codexPlusImageCapsuleLaneCollapsedAttr, "true");
          } else {
            lane.removeAttribute(codexPlusImageCapsuleLaneCollapsedAttr);
          }
        }
      } finally {
        st.syncing = false;
      }
    }

    /** 清理已发送气泡和重新编辑输入框里的隐藏映射段，并把已发气泡中的 [Image #N] 渲染为行内胶囊。 */
    function enhanceSentBubbles() {
      const zh = codexPlusImageCapsuleIsZh();

      // 1. 清理“重新编辑已发消息”时编辑器里的隐藏映射块
      for (const editEl of document.querySelectorAll('form [data-codex-escape-boundary] [contenteditable="true"]')) {
        if (!editEl.closest(".thread-scroll-container") || !editEl.textContent?.includes(codexPlusImageCapsuleMapMarker)) continue;
        const ctrl = codexPlusImageCapsuleFindComposerController(editEl);
        const view = ctrl?.view;
        if (!view) continue;
        codexPlusImageCapsuleStripMapFromEditor(view);
      }

      // 2. 隐藏已发用户气泡中的 [[codex-max-image-map]] 段落，并把 [Image #N] 渲染成胶囊
      const hiddenNow = new Set();
      const hiddenTilesNow = new Set();
      for (const bubble of document.querySelectorAll("[data-user-message-bubble]")) {
        // 普通文本无需查询所有子段落、关联缩略图、遍历全部文本节点。
        const text = bubble.textContent;
        if (typeof text === "string" && !text.includes(codexPlusImageCapsuleMapMarker)
          && !text.includes("[Image #") && !bubble.querySelector(".codex-plus-sent-img-chip")) continue;
        const map = codexPlusImageCapsuleFindRenderedMap(bubble, text);
        const preceding = map.blocks[0]?.previousElementSibling;
        if (preceding?.getAttribute("data-markdown-copy") === "blank-lines") {
          map.blocks.unshift(preceding);
        }
        for (const block of map.blocks) {
          if (block.getAttribute(codexPlusImageCapsuleHiddenAttr) !== "true") {
            block.setAttribute(codexPlusImageCapsuleHiddenAttr, "true");
          }
          hiddenNow.add(block);
        }

        // 把已发用户气泡里的 [Image #N] 渲染为紧凑胶囊，并关联同条消息的缩略图（点击调用原生放大）
        const mapped = codexPlusImageCapsuleMappedNumbers(map.text);
        const turnTiles = codexPlusImageCapsuleSentTiles(bubble, mapped.length);
        const numToTile = new Map();
        if (mapped.length && turnTiles.length === mapped.length) {
          mapped.forEach((num, idx) => numToTile.set(num, turnTiles[idx]));
        }

        // 替换纯文本节点里的 [Image #N] 为行内胶囊 span
        const walker = document.createTreeWalker(bubble, 4);
        const textNodes = [];
        while (walker.nextNode()) {
          const tn = walker.currentNode;
          const parent = tn.parentElement;
          if (!parent || parent.closest("pre, code, .codex-plus-sent-img-chip") || parent.closest(`[${codexPlusImageCapsuleHiddenAttr}="true"]`)) continue;
          if (tn.nodeValue && /\[Image #\d+\]/.test(tn.nodeValue)) textNodes.push(tn);
        }
        for (const tn of textNodes) {
          const raw = tn.nodeValue || "";
          codexPlusImageCapsuleRefRe.lastIndex = 0;
          let last = 0;
          let m;
          const frag = document.createDocumentFragment();
          let changed = false;
          while ((m = codexPlusImageCapsuleRefRe.exec(raw)) !== null) {
            changed = true;
            if (m.index > last) frag.appendChild(document.createTextNode(raw.slice(last, m.index)));
            const num = Number.parseInt(m[1], 10);
            const chip = document.createElement("span");
            chip.className = "codex-plus-sent-img-chip";
            chip.setAttribute("data-codex-plus-ext", "image-capsule");
            chip.setAttribute(codexPlusImageCapsuleChipAttr, String(num));
            chip.setAttribute(codexPlusImageCapsuleChipLabelAttr, codexPlusImageCapsuleFormatLabel(num, zh));
            chip.setAttribute("role", "button");
            chip.setAttribute("tabindex", "0");
            frag.appendChild(chip);
            last = m.index + m[0].length;
          }
          if (changed) {
            if (last < raw.length) frag.appendChild(document.createTextNode(raw.slice(last)));
            tn.parentNode?.replaceChild(frag, tn);
          }
        }

        const chips = [...bubble.querySelectorAll(".codex-plus-sent-img-chip")].filter(
          (chip) => !chip.closest(`[${codexPlusImageCapsuleHiddenAttr}="true"]`)
        );
        // Older turns can lack a map. Keep the native cards if any pairing is ambiguous.
        if (!map.blocks.length && !bubble.textContent?.includes(codexPlusImageCapsuleMapMarker)) {
          const numbers = [...new Set(chips.map((chip) => Number(chip.getAttribute(codexPlusImageCapsuleChipAttr))))];
          if (turnTiles.length === numbers.length) {
            numbers.forEach((num, idx) => numToTile.set(num, turnTiles[idx]));
          }
        }
        for (const chip of chips) {
          const tile = numToTile.get(Number(chip.getAttribute(codexPlusImageCapsuleChipAttr)));
          const img = tile?.querySelector("img");
          const src = img?.currentSrc || img?.getAttribute("src") || "";
          if (!tile || !src) {
            chip.style.removeProperty("--codex-plus-thumb");
            delete chip.dataset.codexPlusThumbSrc;
            delete chip.dataset.codexPlusThumbName;
            delete chip._codexPlusLinkedTile;
            continue;
          }
          if (chip.dataset.codexPlusThumbSrc !== src) {
            chip.style.setProperty("--codex-plus-thumb", codexPlusImageCapsuleCssUrl(src));
            chip.dataset.codexPlusThumbSrc = src;
          }
          chip.dataset.codexPlusThumbName = tile.getAttribute("aria-label") || img.getAttribute("alt") || "";
          chip._codexPlusLinkedTile = tile;
          if (tile.getAttribute(codexPlusImageCapsuleSentTileHiddenAttr) !== "true") {
            tile.setAttribute(codexPlusImageCapsuleSentTileHiddenAttr, "true");
          }
          hiddenTilesNow.add(tile);
        }
      }

      for (const tile of document.querySelectorAll(`[${codexPlusImageCapsuleSentTileHiddenAttr}]`)) {
        if (!hiddenTilesNow.has(tile)) tile.removeAttribute(codexPlusImageCapsuleSentTileHiddenAttr);
      }
      for (const el of document.querySelectorAll(`[${codexPlusImageCapsuleHiddenAttr}="true"]`)) {
        if (!hiddenNow.has(el)) el.removeAttribute(codexPlusImageCapsuleHiddenAttr);
      }
      codexPlusImageCapsuleSyncBeforeHidden(document, hiddenNow);
    }

    function resolvePoolForOutgoingRequest(convId) {
      if (!convId) return [];
      const now = Date.now();
      for (const [id, snap] of recentPoolsByConv) {
        if (now - snap.savedAt > 15_000) recentPoolsByConv.delete(id);
      }
      // 路径相同、编号相同、窗口可见都不能证明图片来自当前会话。
      const live = [...activeComposers].filter(st => st.root.isConnected && st.convId === convId
        && codexPlusImageCapsuleGetConvId(st.root) === convId && st.pool.size);
      if (live.length > 1) return [];
      if (live.length === 1) return [...live[0].pool.values()];
      return recentPoolsByConv.get(convId)?.entries || [];
    }

    // codex/request 中间件：order=-10 确保在 reply-suggestions(0) 之前运行，重排图片并注入一对一编号映射，
    // 保证模型永远精准识别 [Image #6] / [Image #7] 等编号。
    ctx.intercept("codex/request", (value, next) => {
      if (value?.method !== "turn/start" && value?.method !== "turn/steer") return next(value);
      const params = value.params;
      const rawId = String(params?.threadId || params?.conversationId || "").trim().replace(/^local:/i, "");
      const convId = rawId === "home" ? "" : rawId;
      const messageId = params?.clientUserMessageId;
      const histMap = convId ? getConvHistory(convId) : null;
      // start 和 steer 可能是同一消息的候选，不能用第一个候选的结果解释第二个。
      const historyEntries = histMap ? [...histMap.values()].filter(h => !messageId || h.messageId !== messageId) : [];
      const { params: nextParams, matchedImages } = codexPlusImageCapsuleSyncTurnParams(params, {
        poolEntries: resolvePoolForOutgoingRequest(convId), historyEntries,
      });
      if (histMap) {
        for (const { number, filename } of matchedImages) histMap.set(number, { number, filename, messageId });
      }
      return nextParams === value.params ? next(value) : next({ ...value, params: nextParams });
    }, { order: -10 });

    function lookupChipVisual(chipEl) {
      if (!chipEl) return null;
      if (chipEl.classList.contains("codex-plus-sent-img-chip")) {
        return {
          src: chipEl.dataset.codexPlusThumbSrc || "",
          label: chipEl.getAttribute(codexPlusImageCapsuleChipLabelAttr) || "",
          filename: chipEl.dataset.codexPlusThumbName || "",
          linkedTile: chipEl._codexPlusLinkedTile || null,
        };
      }
      const refKey = editorChipRefs.get(chipEl);
      const composerRoot = chipEl.closest(rootSelector);
      const st = composerRoot ? composerStates.get(composerRoot) : null;
      const entry = refKey ? st?.pool?.get(refKey) : null;
      if (!entry) return null;
      return {
        src: entry.src,
        label: codexPlusImageCapsuleFormatLabel(entry.num),
        filename: entry.filename,
        linkedTile: entry.tileEl.querySelector(thumbnailSelector)?.closest("button") || entry.tileEl,
      };
    }

    function onCopy(event) {
      const data = event.clipboardData;
      if (!data) return;
      const set = data.setData.bind(data);
      data.setData = (type, text) => {
        if (typeof text === "string" && text.includes(codexPlusImageCapsuleMapMarker)) {
          if (type === "text/plain") {
            text = codexPlusImageCapsuleStripMapLines(text);
          } else if (type === "text/html") {
            const tpl = document.createElement("template");
            tpl.innerHTML = text;
            const map = codexPlusImageCapsuleFindRenderedMap(tpl.content);
            for (const block of map.blocks) block.remove();
            for (const node of tpl.content.querySelectorAll("p, div, span")) {
              if (node.childElementCount || node.closest("pre, code, blockquote")) continue;
              const original = node.textContent || "";
              const cleaned = codexPlusImageCapsuleStripMapLines(original);
              if (cleaned !== original) node.textContent = cleaned;
            }
            text = tpl.innerHTML;
          }
        }
        return set(type, text);
      };
    }

    function refreshComposers() {
      // 已经排队的输入微任务无法取消，停用后不能再写入气泡或编辑器。
      if (ctx.disposed) return;
      const nextFallback = new Set();
      for (const st of [...activeComposers]) {
        if (!st.root?.isConnected) activeComposers.delete(st);
      }
      for (const composerRoot of document.querySelectorAll(rootSelector)) {
        syncComposer(composerRoot, nextFallback);
      }
      for (const el of fallbackMarked) {
        if (!nextFallback.has(el)) el.removeAttribute(codexPlusImageCapsuleFallbackAttr);
      }
      fallbackMarked.clear();
      for (const el of nextFallback) fallbackMarked.add(el);
    }

    function refreshAll() {
      if (ctx.disposed) return;
      refreshComposers();
      enhanceSentBubbles();
    }

    // 同一批输入只同步一次编辑框，历史消息由挂载扫描处理。重编旧消息仍清理映射。
    let inputQueued = false;
    let editingHistory = false;
    function scheduleInput(event) {
      editingHistory ||= !!event?.target?.closest?.(".thread-scroll-container");
      if (inputQueued) return;
      inputQueued = true;
      queueMicrotask(() => {
        inputQueued = false;
        const full = editingHistory;
        editingHistory = false;
        if (full) refreshAll();
        else refreshComposers();
      });
    }

    ctx.listen(document.defaultView, "copy", onCopy, true);

    ctx.listen(
      document,
      "mouseover",
      (event) => {
        const chip = event.target?.closest?.(chipSelector);
        if (!chip) {
          if (hoverOwner) hideHoverPreview();
          return;
        }
        const vis = lookupChipVisual(chip);
        if (vis?.src) showHoverPreview(chip, vis);
      },
      true,
    );

    ctx.listen(
      document,
      "mouseout",
      (event) => {
        if (!hoverOwner) return;
        const related = event.relatedTarget;
        if (!related || !hoverOwner.contains(related)) hideHoverPreview();
      },
      true,
    );

    ctx.listen(
      document,
      "click",
      (event) => {
        const chip = event.target?.closest?.(chipSelector);
        if (!chip) return;
        const vis = lookupChipVisual(chip);
        if (!vis?.linkedTile?.isConnected) return;
        event.preventDefault();
        event.stopPropagation();
        hideHoverPreview();
        vis.linkedTile.click();
      },
      true,
    );

    let refreshFrame = null;
    const scheduleFastSync = () => {
      if (refreshFrame !== null) return;
      if (typeof requestAnimationFrame !== "function") return queueMicrotask(refreshAll);
      refreshFrame = requestAnimationFrame(() => {
        refreshFrame = null;
        refreshAll();
      });
    };
    ctx.listen(document, "input", scheduleInput, { capture: true, passive: true });
    ctx.listen(document, "compositionend", scheduleFastSync, { capture: true, passive: true });
    ctx.listen(document, "paste", () => {
      scheduleFastSync();
      ctx.setTimeout(refreshAll, 60);
      ctx.setTimeout(refreshAll, 220);
    }, { capture: true, passive: true });
    ctx.listen(document, "drop", () => {
      scheduleFastSync();
      ctx.setTimeout(refreshAll, 80);
    }, { capture: true, passive: true });
    ctx.listen(document, "keyup", (e) => {
      if (e.key === "Backspace" || e.key === "Delete" || e.key === "z" || e.key === "Z") {
        scheduleInput(e);
      }
    }, { capture: true, passive: true });

    ctx.effect(() => {
      document.head.append(style);
      return () => {
        if (refreshFrame !== null) cancelAnimationFrame(refreshFrame);
        hideHoverPreview();
        style.remove();
        for (const el of fallbackMarked) el.removeAttribute(codexPlusImageCapsuleFallbackAttr);
        fallbackMarked.clear();
        for (const el of document.querySelectorAll(`[${codexPlusImageCapsuleTileHiddenAttr}]`)) {
          el.removeAttribute(codexPlusImageCapsuleTileHiddenAttr);
        }
        for (const el of document.querySelectorAll(`[${codexPlusImageCapsuleSentTileHiddenAttr}]`)) {
          el.removeAttribute(codexPlusImageCapsuleSentTileHiddenAttr);
        }
        for (const el of document.querySelectorAll(`[${codexPlusImageCapsuleLaneCollapsedAttr}]`)) {
          el.removeAttribute(codexPlusImageCapsuleLaneCollapsedAttr);
        }
        for (const el of document.querySelectorAll(`[${codexPlusImageCapsuleHiddenAttr}]`)) {
          el.removeAttribute(codexPlusImageCapsuleHiddenAttr);
        }
        codexPlusImageCapsuleSyncBeforeHidden(document, []);
        for (const el of document.querySelectorAll(chipSelector)) {
          if (el.classList.contains("codex-plus-sent-img-chip")) {
            const num = el.getAttribute(codexPlusImageCapsuleChipAttr);
            el.replaceWith(document.createTextNode(`[Image #${num}]`));
          } else {
            el.style.removeProperty("--codex-plus-img-label");
            el.style.removeProperty("--codex-plus-thumb");
          }
        }
        for (const span of document.querySelectorAll(`[${codexPlusImageCapsuleMapTextAttr}]`)) {
          span.replaceWith(...span.childNodes);
        }
        activeComposers.clear();
        recentPoolsByConv.clear();
        historyByConv.clear();
      };
    });

    ctx.onScan(refreshAll).run();
  });
}
