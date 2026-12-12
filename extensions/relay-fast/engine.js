// 闪电加速纯逻辑引擎（与 DOM / codexPlus 运行时解耦，供 main.js 与单元测试共用）。

const RELAY_FAST_DEFAULT_PATTERN =
  "(?:^|[^a-z0-9])(?:chat)?gpt(?:$|[^a-z0-9]|\\d)|^(?:5\\.[2-9]|6(?:\\.[0-9])?)(?:\\s+(?:sol|astra|terra|luna|codex|mini)|\\s*·|$)|(?:^|[\\s/:_·.-])codex-auto-review(?:$|[\\s/:_·.-])";
const RELAY_FAST_RESERVED_PROVIDERS = new Set(["", "openai", "amazon-bedrock", "amazonbedrock"]);
const RELAY_FAST_NON_GPT_FAMILY_REGEX =
  /(?:^|[\s/:_·.-])(?:claude|anthropic|deepseek|gemini|gemma|kimi|moonshot|qwen|tongyi|glm|chatglm|zhipu|minimax|abab|doubao|ernie|hunyuan|hy\d+|grok|llama|mistral|mixtral|baichuan|step)(?:$|[\s/:_·.\d-])/i;
const RELAY_FAST_DOWNGRADE_TTL_MS = 12 * 60 * 60 * 1000;
const RELAY_FAST_REPLY_SUGGESTION_MARKER = "[[codex-max-next-instruction]]";

function relayFastNormalizeTier(tier, fallback = "fast") {
  const value = String(tier || "").trim().toLowerCase();
  if (value === "ultrafast" || value === "fast" || value === "off") return value;
  return fallback;
}

/** 点击切换顺序：Fast（默认稳妥加速） -> Ultra（极速档） -> Off（关闭） -> Fast。 */
function relayFastNextTier(currentTier) {
  const tier = relayFastNormalizeTier(currentTier, "fast");
  if (tier === "fast") return "ultrafast";
  if (tier === "ultrafast") return "off";
  return "fast";
}

function relayFastStripProviderPrefix(modelName) {
  const value = String(modelName || "").trim();
  if (!value || /\s/.test(value)) return value;
  const slash = value.lastIndexOf("/");
  return slash >= 0 ? value.slice(slash + 1) : value;
}

function relayFastCompilePattern(pattern) {
  const source = typeof pattern === "string" && pattern.trim() ? pattern.trim() : RELAY_FAST_DEFAULT_PATTERN;
  try {
    return new RegExp(source, "i");
  } catch {
    return new RegExp(RELAY_FAST_DEFAULT_PATTERN, "i");
  }
}

/**
 * 严格判定是否属于 GPT 系列模型：
 * 1. 先剥离 `<provider>/` 渠道前缀（防止名为 `gpt-proxy/deepseek-v4` 的非 GPT 模型被渠道名误命中）；
 * 2. 明确排除 Claude / DeepSeek / Gemini / Kimi / Qwen / GLM / Hy4 / Grok 等非 GPT 家族；
 * 3. 命中 GPT 系列模型名（gpt-*、gpt4o、GPT 6.2、chatgpt-*、codex-auto-review 等）返回 true。
 */
function relayFastMatchesModel(modelName, pattern) {
  const base = relayFastStripProviderPrefix(modelName);
  if (!base) return false;
  if (RELAY_FAST_NON_GPT_FAMILY_REGEX.test(base)) return false;
  return relayFastCompilePattern(pattern).test(base);
}

function relayFastScopeKey(modelName, providerName = "") {
  const raw = String(modelName || "").trim().toLowerCase();
  if (!raw) return String(providerName || "relay").trim().toLowerCase() || "relay";
  const slash = raw.indexOf("/");
  if (slash > 0) {
    const prefix = raw.slice(0, slash);
    if (prefix === "auto" || prefix === "group") return raw;
    return prefix;
  }
  const provider = String(providerName || "").trim().toLowerCase();
  return provider ? `${provider}:${raw}` : raw;
}

function relayFastIsScopeDowngraded(downgradedMap, scopeKey, now = Date.now()) {
  if (!downgradedMap || typeof downgradedMap !== "object" || !scopeKey) return false;
  const at = Number(downgradedMap[scopeKey]);
  if (!Number.isFinite(at) || at <= 0) return false;
  return now - at < RELAY_FAST_DOWNGRADE_TTL_MS;
}

function relayFastResolveEffectiveTier({ desiredTier, downgradedMap, scopeKey, autoDowngrade = true, now = Date.now() }) {
  const desired = relayFastNormalizeTier(desiredTier, "fast");
  if (desired === "ultrafast" && autoDowngrade !== false && relayFastIsScopeDowngraded(downgradedMap, scopeKey, now)) {
    return { effectiveTier: "fast", downgraded: true };
  }
  return { effectiveTier: desired, downgraded: false };
}

function relayFastIsUnsupportedError(errorText, isVerifiedUltrafast = false) {
  const text = String(errorText || "").trim();
  if (!text) return false;

  const nonTierFailure =
    /(?:rate[_ -]?limit|too many requests|\b429\b|at capacity|server[_ -]?overloaded|overloaded|insufficient[_ -]?quota|quota[_ -]?exceeded|billing|context[_ -]?length|maximum context|max[_ -]?tokens|image[_ -]?url|unauthorized|invalid[_ -]?api[_ -]?key|\b401\b|econnrefused|etimedout|enotfound|network error|socket hang up|stream was interrupted|turn[_ -]?aborted|余额不足|额度不足|上下文超长)/i;
  if (nonTierFailure.test(text)) return false;

  if (/(?:ultrafast|service[_ -]?tier|speed[_ -]?tier)/i.test(text)) {
    return true;
  }

  const planRejected =
    /(?:plan|subscription|entitlement|pro\s*(?:100|200)?|coding\s+plan|套餐|订阅|等级)[^.\n]{0,90}(?:not\s+support|unsupported|not\s+available|unavailable|not\s+eligible|ineligible|require|only\s+available|不支持|不可用|未开放|仅对|仅限)/i.test(text) ||
    /(?:not\s+support|unsupported|not\s+available|unavailable|not\s+eligible|requires?)[^.\n]{0,60}(?:plan|pro\b|tier|套餐)/i.test(text);
  if (planRejected) return true;

  if (!isVerifiedUltrafast) {
    if (/(?:\b(?:http|status(?:\s+code)?)\s*[:=]?\s*(?:400|422)\b|"detail"\s*:\s*"bad request"|\binvalid_request_error\b|^bad request$)/i.test(text)) {
      return true;
    }
  }
  return false;
}

/**
 * 将生效档位写入发往 codex app-server 的请求参数（turn/start 或 thread/start）：
 * - 非 GPT 模型（isTargetModel=false）绝不注入加速；若当前会话此前曾由 GPT 轮次注入过加速档位
 *   （threadWasInjected=true），显式写回 serviceTier="default" 彻底清除会话粘性加速，避免影响其他模型！
 */
function relayFastApplyToTurnParams(params, effectiveTier, threadWasInjected = false, isTargetModel = true) {
  if (!params || typeof params !== "object") return { params, injected: false };
  const tier = isTargetModel ? relayFastNormalizeTier(effectiveTier, "off") : "off";

  if (tier === "off") {
    if (!threadWasInjected) return { params, injected: false };
    return {
      params: { ...params, serviceTier: "default", serviceTierForTurn: "default" },
      injected: false,
    };
  }

  const wireTier = tier === "ultrafast" ? "ultrafast" : "priority";
  const next = { ...params, serviceTier: wireTier };
  if (Object.prototype.hasOwnProperty.call(next, "serviceTierForTurn")) {
    if (next.serviceTierForTurn != null) {
      next.serviceTierForTurn = wireTier;
    } else {
      delete next.serviceTierForTurn;
    }
  }
  return { params: next, injected: true };
}

function relayFastCleanInputForRetry(input) {
  if (!Array.isArray(input)) return [];
  return input
    .filter((item) => {
      if (!item || typeof item !== "object") return false;
      if (item.type === "text" && typeof item.text === "string" && item.text.includes(RELAY_FAST_REPLY_SUGGESTION_MARKER)) {
        return false;
      }
      return true;
    })
    .map((item) => ({ ...item }));
}

/**
 * 解析当前输入框选中的模型：
 * - 优先以输入框模型按钮当前显示的文字 / aria-label 为准（用户在对话中途或中断后于下拉框切到非 GPT 模型时，
 *   按钮文案已变，但尚未发消息前 threadModel 仍是上一轮的 GPT——若优先读 threadModel 会导致闪电不消失！）；
 * - 仅当按钮读不到文字时，才回退到 threadModel 或全局默认模型。
 */
function relayFastResolveUiModel({ buttonText = "", threadModel = "", catalog = null }) {
  const label = String(buttonText || "").trim();
  const models = Array.isArray(catalog?.models) ? catalog.models : [];
  const metadata = catalog?.modelMetadata && typeof catalog.modelMetadata === "object" ? catalog.modelMetadata : {};

  if (label) {
    if (models.length) {
      const lowered = label.toLowerCase();
      let bestSlug = "";
      let bestScore = 0;
      for (const slug of models) {
        const displayName = String(metadata[slug]?.displayName || "").trim();
        const strippedDisplay = displayName.replace(/^gpt[-_\s]+/i, "");
        const baseSlug = slug.includes("/") ? slug.slice(slug.indexOf("/") + 1) : slug;
        const strippedSlug = baseSlug.replace(/^gpt[-_\s]+/i, "");
        for (const candidate of [displayName, strippedDisplay, slug, baseSlug, strippedSlug]) {
          const token = candidate.trim().toLowerCase();
          if (!token) continue;
          const score = lowered.startsWith(token)
            ? token.length + 1000
            : lowered.includes(token)
              ? token.length
              : 0;
          if (score > bestScore) {
            bestSlug = slug;
            bestScore = score;
          }
        }
      }
      if (bestSlug) return bestSlug;
    }
    return label;
  }

  return String(threadModel || catalog?.model || catalog?.default_model || "").trim();
}
