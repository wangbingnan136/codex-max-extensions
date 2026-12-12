// Resident backend for dot-chat settings page & in-Codex direct chat:
// handles ChatGPT OAuth login, status/quota checks, sign-out, and async Dot room messaging.

import {
  DOTS_WEB_URL,
  DotDirectChatRunner,
  DotOAuthController,
  clearOwnedAuth,
  createDotRoomClient,
  detectSystemProxy,
  fetchQuotaSnapshot,
  openExternalAuthUrl,
  probePrimaryDot,
  readOwnedAuth,
  readPromptPrefs,
  resolveCredentialsList,
  writePromptPrefs,
} from "../lib/dot-core.mjs";

export default ({ config, dataDir, emit }) => {
  const getProxy = () => String(config?.proxy || "");
  const oauth = new DotOAuthController({ dataDir, getProxy });
  const roomClient = createDotRoomClient({ dataDir, getProxy });
  const runner = new DotDirectChatRunner({
    roomClient,
    getConfig: () => config || {},
    getPromptPrefs: () => readPromptPrefs(dataDir),
    emit: typeof emit === "function" ? emit : () => {},
  });

  async function buildStatus({ probeLive = true } = {}) {
    const proxy = await detectSystemProxy(getProxy());
    const owned = readOwnedAuth(dataDir);
    const list = await resolveCredentialsList(dataDir, { proxyOverride: getProxy() }).catch(() => []);
    const active = list[0] || null;

    if (!active) {
      return {
        authorized: false,
        fallbackActive: false,
        proxy: proxy || "direct",
        account: null,
        dot: null,
        quota: null,
        login: oauth.active ? await oauth.pollLogin(oauth.active.id) : { status: "idle" },
      };
    }

    let dot = null;
    let quota = null;
    if (probeLive) {
      for (const candidate of list) {
        const probed = await probePrimaryDot(candidate, { proxyOverride: getProxy() }).catch((err) => ({
          ok: false,
          available: false,
          reason: String(err?.message || err),
        }));
        if (probed.available || candidate.owned || candidate === list[list.length - 1]) {
          dot = probed;
          quota = await fetchQuotaSnapshot(candidate, { proxyOverride: getProxy() }).catch(() => null);
          return {
            authorized: Boolean(owned),
            fallbackActive: !owned && Boolean(candidate),
            source: candidate.source,
            proxy: proxy || "direct",
            account: {
              emailMasked: candidate.emailMasked || `${candidate.accountId.slice(0, 8)}...`,
              plan: candidate.plan || quota?.plan || "",
              accountIdShort: `${candidate.accountId.slice(0, 8)}...`,
              hasRefreshToken: Boolean(candidate.refreshToken),
              updatedAt: candidate.updatedAt || "",
            },
            dot,
            quota,
            login: oauth.active ? await oauth.pollLogin(oauth.active.id) : { status: "idle" },
          };
        }
      }
    }

    return {
      authorized: Boolean(owned),
      fallbackActive: !owned,
      source: active.source,
      proxy: proxy || "direct",
      account: {
        emailMasked: active.emailMasked || `${active.accountId.slice(0, 8)}...`,
        plan: active.plan || "",
        accountIdShort: `${active.accountId.slice(0, 8)}...`,
        hasRefreshToken: Boolean(active.refreshToken),
      },
      dot,
      quota,
      login: oauth.active ? await oauth.pollLogin(oauth.active.id) : { status: "idle" },
    };
  }

  return {
    async status(params) {
      return buildStatus({ probeLive: params?.live !== false });
    },
    async startBrowserLogin() {
      return oauth.startBrowserLogin();
    },
    async startDeviceLogin() {
      return oauth.startDeviceLogin();
    },
    async pollLogin(params) {
      const state = await oauth.pollLogin(params?.id);
      if (state.status === "connected") {
        roomClient.invalidateCache();
        return { ...state, fullStatus: await buildStatus({ probeLive: true }) };
      }
      return state;
    },
    async cancelLogin() {
      return oauth.cancel();
    },
    async logout() {
      oauth.cancel();
      clearOwnedAuth(dataDir);
      roomClient.invalidateCache();
      return buildStatus({ probeLive: false });
    },
    async openDotsPage() {
      return { opened: openExternalAuthUrl(DOTS_WEB_URL), url: DOTS_WEB_URL };
    },
    async sendMessage(params) {
      return runner.sendMessage(params || {});
    },
    async pollJob(params) {
      return runner.pollJob(params || {});
    },
    async cancelJob(params) {
      return runner.cancelJob(params || {});
    },
    async fetchHistory(params) {
      return runner.fetchHistory(params || {});
    },
    async getPromptPrefs() {
      return readPromptPrefs(dataDir);
    },
    async setPromptPrefs(params) {
      return writePromptPrefs(dataDir, params || {});
    },
  };
};
