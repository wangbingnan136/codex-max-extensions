  function normalizeCodexSshGuardMaxFailures(value) {
    const num = Number(value);
    if (!Number.isFinite(num)) return 3;
    return Math.max(1, Math.min(20, Math.round(num)));
  }

  function isCodexSshRemoteHostId(id) {
    return typeof id === "string" && /^remote-ssh(?:-discovered|-codex-managed)?:[^\s]+$/.test(id);
  }

  // 计数归属主机，不能随原生 app-server 的 stop_process 清零。
  function createCodexSshConnectionGuard({ failures, bootReconnected, maxFailures, getState, setAutoConnect, onPaused, onConnected, onAutoConnect, scheduleAutoConnect, onError, onChange }) {
    let disposed = false;
    let hosts = new Map();
    const attempts = new Map();
    const liveStates = new Map();
    const bootSeen = bootReconnected || new Set();
    const queued = new Map(); // 排队只属于本次加载，实际拨号才跨热重载去重。
    const sshHost = isCodexSshRemoteHostId;
    const threshold = () => normalizeCodexSshGuardMaxFailures(typeof maxFailures === "function" ? maxFailures() : maxFailures);
    const notify = () => {
      if (disposed || typeof onChange !== "function") return;
      try { onChange(); } catch {}
    };
    const notifyConnected = (id) => {
      if (disposed || typeof onConnected !== "function") return;
      const host = hosts.get(id);
      if (!host) return;
      try { onConnected(id, host); } catch {}
    };
    // Codex 重启时原生会把已开自动连接的 SSH 主机登记为 disconnected 而不主动拨号；
    // 仅在首次观察到 disconnected 且未曾连接/出错过时唤醒一次，失败后绝不循环补连。
    const eligible = id => !disposed && hosts.get(id)?.autoConnect === true
      && liveStates.get(id) === "disconnected" && !bootSeen.has(id) && !failures.get(id);
    const maybeAutoConnect = (id) => {
      if (typeof onAutoConnect !== "function" || !eligible(id) || queued.has(id)) return;
      const run = () => {
        if (queued.get(id) !== run) return;
        queued.delete(id);
        if (!eligible(id)) return;
        bootSeen.add(id);
        try { onAutoConnect(id, hosts.get(id)); } catch {}
      };
      queued.set(id, run);
      if (scheduleAutoConnect) scheduleAutoConnect(run);
      else run();
    };
    const reset = (id) => {
      queued.delete(id);
      failures.delete(id);
      const attempt = attempts.get(id);
      if (attempt) {
        attempt.armed = false;
        attempt.state = null;
        attempt.revision += 1;
        attempt.lastReset = attempt.revision;
      }
    };
    const pause = async (id, attempt, limit) => {
      // 核对期间可能又完成了一次失败。只保留最新一轮，避免并发暂停或漏掉暂停。
      if (attempt.stopping) {
        attempt.pendingRevision = attempt.revision;
        return;
      }
      attempt.stopping = true;
      const revision = attempt.revision;
      const current = () => !disposed && hosts.get(id)?.autoConnect === true
        && attempts.get(id) === attempt && attempt.revision === revision && (failures.get(id) || 0) >= threshold();
      try {
        const snapshot = await getState(id);
        // 核对原生最新状态，避免最后一次失败之后已经连上的主机被断开。
        if (!current()) return;
        if (snapshot?.state === "connected") { reset(id); notify(); return; }
        if (!["error", "disconnected"].includes(snapshot?.state)) return;
        const result = await setAutoConnect({ hostId: id, autoConnect: false });
        const saved = result?.remoteConnections?.find((host) => host.hostId === id);
        if (saved?.autoConnect !== false) throw Error("SSH 自动连接关闭结果未确认");
        // 写入期间新增的失败已被这次暂停覆盖，除非中间成功连接过或手动重开。
        const covered = attempt.lastReset <= revision && attempt.pendingRevision === attempt.revision;
        if (!disposed && attempts.get(id) === attempt &&
            (attempt.revision === revision || covered || hosts.get(id).autoConnect === false)) {
          const host = hosts.get(id);
          hosts.set(id, { ...host, autoConnect: false });
          reset(id);
          notify();
          onPaused(host.displayName || id, limit);
        }
      } catch (error) {
        if (!disposed) onError(error);
      } finally {
        attempt.stopping = false;
        const pending = attempt.pendingRevision;
        attempt.pendingRevision = null;
        if (!disposed && pending === attempt.revision && attempts.get(id) === attempt
            && hosts.get(id)?.autoConnect === true && (failures.get(id) || 0) >= threshold()) {
          void pause(id, attempt, threshold());
        }
      }
    };
    return {
      catalog(snapshot) {
        if (disposed || !Array.isArray(snapshot?.ssh)) return;
        const next = new Map(snapshot.ssh
          .filter((host) => sshHost(host?.hostId) && typeof host.autoConnect === "boolean")
          .map((host) => [host.hostId, { autoConnect: host.autoConnect, displayName: host.displayName }]));
        for (const [id, host] of next) {
          const prev = hosts.get(id);
          if (!host.autoConnect || (prev && prev.autoConnect !== host.autoConnect)) reset(id);
          // 用户手动从关切到开时，原生开关本身就会发起连接，无需再补发启动重连。
          if (prev && prev.autoConnect === false && host.autoConnect === true) bootSeen.add(id);
        }
        for (const id of hosts.keys()) {
          if (!next.has(id)) { reset(id); attempts.delete(id); liveStates.delete(id); bootSeen.delete(id); }
        }
        hosts = next;
        for (const [id, host] of hosts) {
          if (host.autoConnect && liveStates.get(id) === "connected") notifyConnected(id);
          else if (host.autoConnect && liveStates.get(id) === "disconnected") maybeAutoConnect(id);
        }
        notify();
      },
      state(id, snapshot) {
        if (disposed || !sshHost(id)) return;
        if (snapshot?.state) liveStates.set(id, snapshot.state);
        else liveStates.delete(id);
        if (snapshot?.state === "connected" || snapshot?.state === "connecting" || snapshot?.state === "error") {
          bootSeen.add(id);
        }
        if (snapshot?.state === "connected") {
          reset(id);
          notifyConnected(id);
          notify();
          return;
        }
        if (hosts.get(id)?.autoConnect !== true) { notify(); return; }
        let attempt = attempts.get(id);
        if (!attempt) {
          attempt = { state: null, armed: false, revision: 0, lastReset: 0, stopping: false, pendingRevision: null };
          attempts.set(id, attempt);
        }
        const previous = attempt.state;
        attempt.state = snapshot?.state ?? null;
        if (snapshot?.state === "connecting" && previous !== "connecting") {
          attempt.armed = true;
          attempt.revision += 1;
        } else if (snapshot?.state === "error" && attempt.armed) {
          attempt.armed = false;
          const limit = threshold();
          const count = Math.min(limit, (failures.get(id) || 0) + 1);
          failures.set(id, count);
          if (count >= limit) void pause(id, attempt, limit);
        } else if (snapshot == null || snapshot.state === "disconnected") {
          // 原生清理连接既不是成功，也不是新的失败；保留已经累计的次数。
          attempt.armed = false;
          if (snapshot?.state === "disconnected") maybeAutoConnect(id);
        }
        notify();
      },
      snapshot() {
        return {
          maxFailures: threshold(),
          hosts: Object.fromEntries([...hosts.entries()].map(([id, host]) => [id, {
            autoConnect: host.autoConnect,
            displayName: host.displayName,
            state: liveStates.get(id) || null,
            failures: failures.get(id) || 0,
          }])),
        };
      },
      dispose() { disposed = true; queued.clear(); attempts.clear(); hosts.clear(); liveStates.clear(); },
    };
  }
