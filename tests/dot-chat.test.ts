// Dot 协作者随附拓展（extensions/dot-chat）单元测试：
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const manifest = JSON.parse(
  fs.readFileSync(new URL("../extensions/dot-chat/codexpp.json", import.meta.url), "utf8"),
);
const settingsHtml = fs.readFileSync(new URL("../extensions/dot-chat/settings.html", import.meta.url), "utf8");
const rendererJs = fs.readFileSync(new URL("../extensions/dot-chat/main.js", import.meta.url), "utf8");
const core = await import(new URL("../extensions/dot-chat/lib/dot-core.mjs", import.meta.url).href);
const server = await import(new URL("../extensions/dot-chat/mcp/server.mjs", import.meta.url).href);

function fakeJwt(accountId: string, email: string, expOffsetSec = 3600) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      exp: Math.floor(Date.now() / 1000) + expOffsetSec,
      "https://api.openai.com/auth": { chatgpt_account_id: accountId, chatgpt_plan_type: "plus" },
      "https://api.openai.com/profile": { email },
    }),
  ).toString("base64url");
  return `${header}.${payload}.sig`;
}

test("dot-chat 清单精简重复配置、主界面统一管理提示词并保护编辑区不被隐藏", () => {
  assert.equal(manifest.id, "dot-chat");
  assert.deepEqual(manifest.renderer, ["main.js"]);
  assert.equal(manifest.settings.page, "settings.html");
  assert.equal(manifest.backend.script, "backend/main.mjs");
  assert.match(rendererJs, /:not\(:has\(\[data-codex-composer\], \.ProseMirror, \[contenteditable="true"\], textarea\)\)/);
  assert.match(rendererJs, /document\.body\.appendChild\(pop\)/);
  assert.match(rendererJs, /codex-dot-send-btn/);
  assert.match(rendererJs, /sessionQuery/);
  assert.doesNotMatch(rendererJs, /quotaBadge/);
  assert.match(rendererJs, /slot:\s*"thread\.bottom"/);
  assert.match(rendererJs, /slot:\s*"home\.above"/);
  assert.match(rendererJs, /name:\s*"dot"/);
  assert.equal(manifest.mcpServers.dot.command, "node");
  assert.deepEqual(manifest.mcpServers.dot.args, ["${extensionDir}/mcp/server.mjs"]);
  assert.equal("DOT_PROMPT_PREFIX" in manifest.mcpServers.dot.env, false);
  assert.equal("defaultPromptPrefix" in manifest.config, false);
  assert.equal(manifest.mcpServers.dot.toolTimeoutSec, 360);
  assert.match(core.DEFAULT_PROMPT_PREFIX, /gpt-6\.3-astra/);
  assert.equal("accountId" in manifest.config, false);
  assert.equal("authFile" in manifest.config, false);
  assert.match(settingsHtml, /浏览器授权登录/);
  assert.match(settingsHtml, /设备码登录/);
  assert.doesNotMatch(settingsHtml, /<textarea id="prefix"/);
  assert.match(settingsHtml, /去网页端开通 Dot/);
  assert.match(settingsHtml, /https:\/\/chatgpt\.com\/dots/);
  assert.equal(core.DOTS_WEB_URL, "https://chatgpt.com/dots");
  assert.equal(core.openExternalAuthUrl("https://evil.example.com/phish"), false);
});

test("dot-chat MCP initialize 与 tools/list 暴露 4 个工具并支持 use_default_prefix", async () => {
  const init = await server.handleRpcMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1.0" } },
  });
  assert.equal(init.result.protocolVersion, "2025-11-25");
  assert.equal(init.result.serverInfo.name, "codex-max-dot-chat");

  const list = await server.handleRpcMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  assert.deepEqual(
    list.result.tools.map((t: { name: string }) => t.name),
    ["dot_ask", "dot_send", "dot_read", "dot_status"],
  );
  assert.ok("use_default_prefix" in list.result.tools[0].inputSchema.properties);
  assert.equal(await server.handleRpcMessage({ jsonrpc: "2.0", method: "notifications/initialized" }), null);
});

test("formatPrompt 支持自定义前置提示词（如 Sol / 6.3-Astra）、留空禁用及防重复拼接", () => {
  const custom = "请使用内部 6.3-Astra 或 Sol 子代理处理：";
  assert.equal(core.formatPrompt("设计缓存层", custom, true), `${custom}\n\n设计缓存层`);
  assert.equal(core.formatPrompt(`${custom}\n\n设计缓存层`, custom, true), `${custom}\n\n设计缓存层`);
  assert.equal(core.formatPrompt("原样发送", "", true), "原样发送");
  assert.equal(core.formatPrompt("原样发送", custom, false), "原样发送");
});

test("extractDotReplies 过滤己方/已删消息并识别短确认句", () => {
  const items = [
    { id: "m1", created_at: "2026-12-12T06:35:01Z", account_user_id: "user-1", content: { text: "my prompt" } },
    { id: "m2", created_at: "2026-12-12T06:35:07Z", account_user_id: "dot-1", content: { text: "收到，马上安排处理。" } },
    { id: "m3", created_at: "2026-12-12T06:36:17Z", account_user_id: "dot-1", content: { text: "完整代码：\n```py\nprint(1)\n```" } },
    { id: "m4", created_at: "2026-12-12T06:36:20Z", account_user_id: "dot-1", deleted_at: "2026-12-12T06:36:21Z", content: { text: "deleted" } },
  ];
  const ackOnly = core.extractDotReplies(items.slice(0, 2), { ownerUserId: "user-1" });
  assert.equal(ackOnly.length, 1);
  assert.equal(core.isShortAckOnly(ackOnly), true);

  const full = core.extractDotReplies(items, { ownerUserId: "user-1", seenIds: new Set(["m1"]) });
  assert.equal(full.length, 2);
  assert.equal(core.isShortAckOnly(full), false);
});

test("OAuth 凭据写入、自动续期与设备码登录状态机正常工作且脱敏", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dot-chat-oauth-"));
  try {
    const oldTok = fakeJwt("acct-test-1234", "alice@example.com", -60);
    const newTok = fakeJwt("acct-test-1234", "alice@example.com", 7200);
    core.writeOwnedAuth(tmp, {
      accessToken: oldTok,
      refreshToken: "rt-old",
      accountId: "acct-test-1234",
      plan: "plus",
      emailMasked: "ali***@example.com",
      expiresAt: Date.now() - 60_000,
    });
    const refreshed = await core.refreshOwnedAuth(tmp, {
      requestFn: async () => ({ status: 200, body: { access_token: newTok, refresh_token: "rt-new" } }),
    });
    assert.equal(refreshed.accessToken, newTok);
    assert.equal(refreshed.refreshToken, "rt-new");
    assert.equal(core.readOwnedAuth(tmp)?.refreshToken, "rt-new");

    // Device code login end-to-end state transitions (pending -> connected -> persisted)
    let pollStep = 0;
    const devTok = fakeJwt("acct-dev-5678", "bob@example.com", 7200);
    const ctrl = new core.DotOAuthController({
      dataDir: tmp,
      openUrl: () => true,
      requestFn: async ({ url }: { url: string }) => {
        if (url.endsWith("/deviceauth/usercode")) {
          return { status: 200, body: { device_auth_id: "da_1", user_code: "ABCD-1234", interval: 1 } };
        }
        if (url.endsWith("/deviceauth/token")) {
          pollStep += 1;
          if (pollStep === 1) return { status: 403, body: {} };
          return { status: 200, body: { authorization_code: "ac_1", code_verifier: "cv_1" } };
        }
        if (url.endsWith("/oauth/token")) {
          return { status: 200, body: { access_token: devTok, refresh_token: "rt-dev" } };
        }
        return { status: 404, body: {} };
      },
    });
    const started = await ctrl.startDeviceLogin();
    assert.equal(started.userCode, "ABCD-1234");
    ctrl.active.nextPollAt = 0;
    const p1 = await ctrl.pollLogin(started.id);
    assert.equal(p1.status, "pending");
    ctrl.active.nextPollAt = 0;
    const p2 = await ctrl.pollLogin(started.id);
    assert.equal(p2.status, "connected");
    assert.equal(core.readOwnedAuth(tmp)?.accountId, "acct-dev-5678");
    assert.equal(core.readOwnedAuth(tmp)?.emailMasked, "bob***@example.com");

    assert.equal(core.clearOwnedAuth(tmp), true);
    assert.equal(core.readOwnedAuth(tmp), null);

    // Unified prompt.json persistence & reset
    assert.equal(core.readPromptPrefs(tmp).isDefault, true);
    assert.match(core.readPromptPrefs(tmp).text, /gpt-6\.3-astra/);
    const savedPrompt = core.writePromptPrefs(tmp, { enabled: true, text: "用中文给要点：" });
    assert.equal(savedPrompt.text, "用中文给要点：");
    assert.equal(core.readPromptPrefs(tmp).text, "用中文给要点：");
    const resetPrompt = core.writePromptPrefs(tmp, { reset: true });
    assert.equal(resetPrompt.isDefault, true);
    assert.match(resetPrompt.text, /gpt-6\.3-astra/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("parseMacScutilProxy 解析 macOS 系统 HTTP/HTTPS/SOCKS 代理且 resolveDataDir 匹配 extension-data 规则", () => {
  assert.equal(
    core.parseMacScutilProxy("  HTTPSEnable : 1\n  HTTPSPort : 1082\n  HTTPSProxy : 127.0.0.1\n"),
    "http://127.0.0.1:1082",
  );
  assert.equal(
    core.parseMacScutilProxy("  HTTPSEnable : 0\n  HTTPEnable : 0\n  SOCKSEnable : 1\n  SOCKSProxy : 127.0.0.1\n  SOCKSPort : 1080\n"),
    "socks5h://127.0.0.1:1080",
  );
  assert.equal(
    core.resolveDataDirFromExtensionDir("/tmp/codex-max/bundled_extensions/dot-chat", "dot-chat"),
    "/tmp/codex-max/extension-data/dot-chat",
  );
  assert.equal(
    core.resolveDataDirFromExtensionDir("/tmp/codex-max/installed_extensions/dot-chat", "dot-chat"),
    "/tmp/codex-max/extension-data/dot-chat",
    "独立拓展安装到 installed_extensions 时同样推导到 extension-data",
  );
});

test("DotDirectChatRunner 异步发送立即返回、推送分段并剥离短确认句，支持取消与云端历史同步", async () => {
  const roomMessages: Array<Record<string, unknown>> = [
    { id: "m0", created_at: "2026-12-12T06:00:00Z", account_user_id: "owner-1", content: { text: "旧问题" } },
    { id: "m1", created_at: "2026-12-12T06:00:10Z", account_user_id: "dot-bot", content: { text: "旧回复" } },
  ];
  let pollCalls = 0;
  let postAttempt = 0;
  let postedBodyText = "";

  const roomClient = core.createDotRoomClient({
    dataDir: "/tmp/unused",
    resolveCredsFn: async (_dir: string, opts: { forceRefreshOwned?: boolean }) => [
      {
        accountId: "acct-1",
        accessToken: opts?.forceRefreshOwned ? "tok-fresh" : "tok-old",
        emailMasked: "qui***@googlemail.com",
        source: "authorized",
      },
    ],
    probeDotFn: async () => ({
      ok: true,
      available: true,
      roomId: "room-1",
      threadId: "thread-1",
      ownerUserId: "owner-1",
      dotStatus: "active",
    }),
    requestFn: async ({ method, url, token, body }: { method: string; url: string; token: string; body?: { content?: { text?: string } } }) => {
      if (method === "POST" && url.includes("/messages")) {
        postAttempt += 1;
        if (postAttempt === 1 && token === "tok-old") return { status: 401, body: {} };
        postedBodyText = String(body?.content?.text || "");
        const sent = {
          id: "m2",
          created_at: "2026-12-12T07:00:00Z",
          account_user_id: "owner-1",
          content: { text: "新任务" },
        };
        roomMessages.push(sent);
        return { status: 200, body: sent };
      }
      if (method === "GET" && url.includes("/messages")) {
        pollCalls += 1;
        if (pollCalls === 2) {
          roomMessages.push({
            id: "m3",
            created_at: "2026-12-12T07:00:05Z",
            account_user_id: "dot-bot",
            content: { text: "收到，马上处理。" },
          });
        } else if (pollCalls === 3) {
          roomMessages.push({
            id: "m4",
            created_at: "2026-12-12T07:00:15Z",
            account_user_id: "dot-bot",
            content: { text: "第一段完整分析结果。" },
          });
        } else if (pollCalls === 4) {
          roomMessages.push({
            id: "m5",
            created_at: "2026-12-12T07:00:25Z",
            account_user_id: "dot-bot",
            content: { text: "第二段代码：\n```ts\nexport const ok = true;\n```" },
          });
        }
        return { status: 200, body: { items: [...roomMessages] } };
      }
      return { status: 404, body: {} };
    },
  });

  const events: Array<Record<string, unknown>> = [];
  const runner = new core.DotDirectChatRunner({
    roomClient,
    getConfig: () => ({ defaultPromptPrefix: "使用 gpt-6.3-astra：", waitSeconds: 15, settleSeconds: 5 }),
    emit: (_ev: string, payload: Record<string, unknown>) => events.push(payload),
    pollIntervalMs: 1,
    sleepFn: async () => new Promise((r) => setTimeout(r, 10)),
  });

  // 1) sendMessage returns immediately without blocking, retries 401, and attaches local contextBlock
  const initial = await runner.sendMessage({
    prompt: "继续",
    contextBlock: "【当前本地 Codex 对话上下文】\n- 本地项目目录：/tmp/demo\n[用户]\n排查登录报错",
    useDefaultPrefix: true,
    scopeKey: "sess-1",
  });
  assert.equal(initial.status, "waiting");
  assert.equal(initial.prompt, "继续");
  assert.equal(postAttempt, 2);
  assert.match(postedBodyText, /gpt-6\.3-astra/);
  assert.match(postedBodyText, /排查登录报错/);
  assert.match(postedBodyText, /【用户本轮消息】\n继续/);

  // 2) Wait briefly for mocked polls to reach streaming & verify pollJob + cancelJob + history
  await new Promise((r) => setTimeout(r, 90));
  const polled = await runner.pollJob({ jobId: initial.jobId });
  assert.equal(polled.status, "streaming");
  assert.equal(polled.ackText, "收到，马上处理。");
  assert.equal(polled.replyText, "第一段完整分析结果。\n\n第二段代码：\n```ts\nexport const ok = true;\n```");

  const cancelled = runner.cancelJob({ jobId: initial.jobId });
  assert.equal(cancelled.cancelled, true);
  assert.equal(cancelled.job.status, "cancelled");

  const hist = await runner.fetchHistory({ limit: 10 });
  assert.equal(hist.account, "qui***@googlemail.com");
  assert.equal(hist.messages[0].role, "user");
  assert.equal(hist.messages[1].role, "dot");
  assert.ok(events.some((e) => e.phase === "ack"));
  assert.ok(events.some((e) => e.phase === "streaming"));
});

test("main.js dotChatBuildContextBlock 增量打包本地会话上下文、过滤隐藏指令并支持 DOM 兜底", () => {
  const sandbox: Record<string, unknown> = {};
  vm.runInNewContext(rendererJs, sandbox);
  const build = sandbox.dotChatBuildContextBlock as (arg: Record<string, unknown>) => {
    contextBlock: string;
    turnCount: number;
    latestSeq: number;
    usedDomFallback: boolean;
  };
  const badge = sandbox.dotChatExtractPrefixBadge as (s: string) => string;

  assert.equal(badge("请派发 gpt-6.3-astra 子代理"), "gpt-6.3-astra");
  assert.equal(badge("用中文简洁回答"), "用中文简洁回答");
  assert.equal(badge(""), "无前缀");

  const first = build({
    session: { title: "修复登录", cwd: "/repo/app", gitBranch: "main" },
    events: [
      { seq: 1, type: "user/message", data: { text: "帮我看下 auth.ts\n[[codex-max-next-instruction]] hidden" } },
      { seq: 2, type: "assistant/message", data: { text: "auth.ts 第 42 行缺少刷新锁。[[next:修一下]]" } },
      { seq: 3, type: "assistant/message", data: { text: "[☁️ Dot 云端回复]\n\n旧 Dot 回复不要回灌" } },
    ],
    afterSeq: 0,
  });
  assert.equal(first.turnCount, 2);
  assert.equal(first.latestSeq, 3);
  assert.match(first.contextBlock, /\/repo\/app（分支：main）/);
  assert.match(first.contextBlock, /auth\.ts 第 42 行缺少刷新锁/);
  assert.doesNotMatch(first.contextBlock, /codex-max-next-instruction/);
  assert.doesNotMatch(first.contextBlock, /旧 Dot 回复不要回灌/);

  // No new local turns after seq=3 -> empty delta
  const second = build({
    session: { title: "修复登录", cwd: "/repo/app" },
    events: [{ seq: 3, type: "assistant/message", data: { text: "old" } }],
    afterSeq: 3,
  });
  assert.equal(second.contextBlock, "");
  assert.equal(second.turnCount, 0);

  // Remote SSH / unsaved thread -> DOM fallback captures visible turns
  const domFallback = build({
    session: null,
    events: [],
    domMessages: [
      { role: "user", text: "排查远端 nginx 502" },
      { role: "assistant", text: "upstream 端口写成了 8081" },
    ],
    afterSeq: 0,
  });
  assert.equal(domFallback.usedDomFallback, true);
  assert.equal(domFallback.turnCount, 2);
  assert.match(domFallback.contextBlock, /upstream 端口写成了 8081/);
});
