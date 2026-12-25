// 连接状态由宿主按页面复用，只有拿到窗口锁的实例可以执行暂停。
codexPlus.extension((ctx) => {
  const connections = ctx.connections;
  if (!connections) throw Error("需要支持连接目录的第四阶段宿主");
  let owner = null;
  let closed = false;
  const failures = new Map();
  // 同一次 Codex 启动周期内热重载插件不重复拨号；完全重启 Codex 后自动清空。
  const bootReconnected = typeof window !== "undefined"
    ? (window.__codexMaxSshBootReconnected ||= new Set())
    : new Set();
  const stop = () => {
    const previous = owner;
    owner = null;
    previous?.abort();
    failures.clear();
  };
  function sync() {
    if (closed || !ctx.enhancementsEnabled || !connections.ready) { stop(); return; }
    if (owner) return;
    if (typeof navigator.locks?.request !== "function") {
      ctx.fail("此页面不支持窗口锁，已跳过 SSH 自动暂停。");
      return;
    }
    const token = owner = new AbortController();
    const active = () => owner === token && !token.signal.aborted;
    const report = error => { if (active()) ctx.fail(error); };
    void navigator.locks.request("codex-max:ssh-connection-guard", { signal: token.signal }, async () => {
      if (!active()) return;
      const bootTimers = new Set();
      let bootIndex = 0;
      const guard = createCodexSshConnectionGuard({
        failures,
        bootReconnected,
        maxFailures: () => connections.failureLimit,
        getState: id => connections.state(id),
        setAutoConnect: async ({ hostId }) => {
          if (!active()) return;
          const paused = await connections.pause(hostId);
          return { remoteConnections: paused ? [{ hostId, autoConnect: false }] : [] };
        },
        onPaused: (name, limit) => {
          if (active()) ctx.toast(`SSH「${name}」连续 ${limit} 次连接失败，已暂停自动连接。可在远程连接页重新开启。`);
        },
        onConnected: id => {
          if (!active()) return;
          void connections.ensureProject(id).then(entry => {
            if (entry && active()) ctx.toast(`已为远程 SSH「${entry.label}」显示项目（${entry.remotePath}）`);
          }).catch(report);
        },
        onAutoConnect: id => {
          if (!active() || typeof connections.connect !== "function") return;
          const delay = bootIndex++ * 250;
          const run = () => {
            if (!active()) return;
            // 启动自动恢复是尽力拨号；远端离线时 Codex 会发 connecting->error 给守护计数，不误报拓展故障。
            void connections.connect(id).catch(() => {});
          };
          if (delay <= 0) { run(); return; }
          const timer = setTimeout(() => {
            bootTimers.delete(timer);
            run();
          }, delay);
          bootTimers.add(timer);
        },
        onError: report,
        onChange: () => {
          if (active()) connections.reportFailures(Object.fromEntries(failures));
        },
      });
      const release = connections.subscribe(({ hosts }, event) => {
        if (!active() || event?.type === "progress") return;
        if (event?.type === "state") {
          guard.state(event.hostId, event.state ? { state: event.state } : null);
          return;
        }
        guard.catalog({ ssh: Object.entries(hosts).map(([hostId, host]) => ({ hostId, ...host })) });
        for (const [id, host] of Object.entries(hosts)) {
          if (host.state) guard.state(id, {state:host.state});
        }
      }, report);
      const dispose = () => {
        for (const timer of bootTimers) clearTimeout(timer);
        bootTimers.clear();
        guard.dispose();
        release();
        // 目录可能仍由侧栏使用，不保留已退出守护的失败计数。
        try { connections.reportFailures({}); } catch {}
      };
      if (!active()) { dispose(); return; }
      await new Promise(resolve => token.signal.addEventListener("abort", () => {
        try { dispose(); } finally { resolve(); }
      }, {once:true}));
    }).catch(report).finally(() => { if (owner === token) owner = null; });
  }
  ctx.on("settings/loaded", sync);
  ctx.on("settings/changed", sync);
  ctx.effect(() => () => { closed = true; stop(); });
  sync();
});
