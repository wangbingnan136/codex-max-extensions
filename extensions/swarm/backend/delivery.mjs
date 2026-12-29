import { randomUUID } from 'node:crypto';

// One renderer claims a dispatch. Once claimed a timeout must never resend it through another window.
export function createDelivery(emit, sessions) {
  const pending = new Map();
  let connected = false;
  return {
    connect() { connected = true; },
    cancel(id) {
      for (const [key, job] of pending) {
        if (job.claimed || job.request.id !== id || ['create','fork','interrupt'].includes(job.request.kind)) continue;
        pending.delete(key);
        clearTimeout(job.timer);
        job.resolve({cancelled:true});
      }
    },
    claim(key) {
      const entry = pending.get(key);
      if (!entry || entry.claimed) return null;
      if (!entry.current()) {
        clearTimeout(entry.timer);
        pending.delete(key);
        entry.resolve({cancelled:true});
        return null;
      }
      entry.claimed = true;
      return entry.request;
    },
    finish({key, result, error}) {
      const job = pending.get(key);
      if (!job?.claimed) return false;
      pending.delete(key);
      clearTimeout(job.timer);
      if (error) job.reject(Error(error));
      else job.resolve(result);
      return true;
    },
    async send(request, current) {
      const { id, text, params } = request;
      if (!connected) {
        if (request.kind === 'support') return [];
        if (request.kind === 'create') return (await sessions.create(null,params)).thread;
        if (request.kind === 'fork') return sessions.fork(id,params);
        if (request.kind === 'interrupt') return sessions.interrupt(id,params.turnId);
        return sessions.startTurn(id, text, params);
      }
      const key = randomUUID();
      return new Promise((resolve, reject) => {
        const entry = { request, current, resolve, reject };
        entry.timer = setTimeout(() => {
          pending.delete(key);
          reject(Error(entry.claimed ? '未收到投递回执，请核对成员会话后再继续' : '本地会话管理器未连接，请重新打开蜂群面板'));
        }, request.kind === 'support' ? 2000 : 18000).unref();
        pending.set(key, entry);
        emit('deliver', { key });
      });
    },
  };
}
