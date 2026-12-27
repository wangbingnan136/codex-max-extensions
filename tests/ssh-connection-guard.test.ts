import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const source = readFileSync(new URL("../extensions/ssh-connection-guard/guard.js", import.meta.url), "utf8");
const { create } = new Function(`${source}\nreturn { create: createCodexSshConnectionGuard };`)();
const A = "remote-ssh-discovered:alpha";
const B = "remote-ssh-codex-managed:beta";
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const host = (id: string, autoConnect = true) => ({ hostId: id, displayName: id, autoConnect });

function harness(options: { failures?: Map<string, number>; getState?: (id: string) => Promise<unknown>; setAutoConnect?: (request: any) => Promise<unknown> } = {}) {
  const failures = options.failures ?? new Map<string, number>();
  const writes: any[] = [];
  const paused: string[] = [];
  const errors: unknown[] = [];
  const guard = create({
    failures,
    getState: options.getState ?? (async () => ({ state: "disconnected" })),
    setAutoConnect: options.setAutoConnect ?? (async (request: any) => {
      writes.push(request);
      return { remoteConnections: [host(request.hostId, false)] };
    }),
    onPaused: (id: string) => paused.push(id),
    onError: (error: unknown) => errors.push(error),
  });
  guard.catalog({ ssh: [host(A), host(B)] });
  const state = (id: string, value: string | null) => guard.state(id, value === null ? null : { state: value });
  const fail = (id = A) => {
    state(id, "connecting");
    state(id, "error");
    state(id, "disconnected");
  };
  return { guard, failures, writes, paused, errors, state, fail };
}

test("真实连接事件序列：第三次失败才关闭，进程清理不清零，同一错误不重复计数", async () => {
  const h = harness();
  h.state(A, "error"); // 订阅时的旧快照不是一次新失败。
  h.fail();
  h.state(A, "error");
  h.state(A, "error");
  h.state(A, null);
  h.fail();
  await flush();
  assert.equal(h.failures.get(A), 2);
  assert.deepEqual(h.writes, []);
  h.fail();
  await flush();
  assert.deepEqual(h.writes, [{ hostId: A, autoConnect: false }]);
  assert.deepEqual(h.paused, [A]);
  h.fail();
  await flush();
  assert.equal(h.writes.length, 1);
});

test("不同主机独立计数，成功连接清零，手动重新启用有新的三次机会", async () => {
  const h = harness();
  h.fail(A); h.fail(B); h.fail(A);
  h.state(A, "connected");
  assert.equal(h.failures.has(A), false);
  h.fail(A); h.fail(A);
  await flush();
  assert.equal(h.writes.length, 0);
  assert.equal(h.failures.get(B), 1);
  h.fail(A);
  await flush();
  h.guard.catalog({ ssh: [host(A, false), host(B)] });
  h.guard.catalog({ ssh: [host(A), host(B)] });
  h.fail(A); h.fail(A);
  await flush();
  assert.equal(h.writes.length, 1);
  h.fail(A);
  await flush();
  assert.equal(h.writes.length, 2);
});

test("不处理本地、WSL、手机远控、已停用或不在SSH目录内的主机", async () => {
  const h = harness();
  const ignored = ["local", "remote-wsl:ubuntu", "remote-control:phone", "remote-ssh:missing", B];
  h.guard.catalog({ ssh: [host(A), host(B, false), ...ignored.slice(0, 3).map((id) => host(id))] });
  for (const id of ignored) for (let i = 0; i < 4; i++) h.fail(id);
  await flush();
  assert.equal(h.writes.length, 0);
  assert.equal(h.failures.size, 0);
});

test("重注入保留主机次数；暂停时仍核对最新状态", async () => {
  const h = harness();
  h.fail(); h.fail(); h.guard.dispose();
  const next = harness({ failures: h.failures });
  next.fail();
  await flush();
  assert.equal(next.writes.length, 1);
  const recovered = harness({ getState: async () => ({ state: "connected" }) });
  recovered.fail(); recovered.fail(); recovered.fail();
  await flush();
  assert.equal(recovered.writes.length, 0);
  assert.equal(recovered.failures.has(A), false);
});

test("异步核对期间成功、手动开关、卸载或新一轮连接时，不执行过期的暂停", async () => {
  for (const action of ["connected", "manual-toggle", "dispose", "connecting"]) {
    let resolve!: (snapshot: unknown) => void;
    const h = harness({ getState: () => new Promise((r) => { resolve = r; }) });
    h.fail(); h.fail(); h.fail();
    if (action === "manual-toggle") {
      h.guard.catalog({ ssh: [host(A, false), host(B)] });
      h.guard.catalog({ ssh: [host(A), host(B)] });
    } else if (action === "dispose") h.guard.dispose();
    else h.state(A, action);
    resolve({ state: "disconnected" });
    await flush();
    assert.deepEqual(h.writes, [], action);
  }
});

test("关闭失败或回执不确认时不报成功；下一次真实失败可以重试关闭", async () => {
  let calls = 0;
  const h = harness({ setAutoConnect: async () => {
    calls += 1;
    if (calls === 1) throw Error("RPC unavailable");
    return { remoteConnections: [host(A, calls === 2)] };
  } });
  h.fail(); h.fail(); h.fail(); await flush();
  assert.equal(h.paused.length, 0);
  h.fail(); await flush();
  assert.equal(h.paused.length, 0);
  h.fail(); await flush();
  assert.equal(h.errors.length, 2);
  assert.deepEqual(h.paused, [A]);
});

test("关闭请求返回前先收到目录变化，仍只通知一次；随后手动开启不被旧回执覆盖", async () => {
  for (const reenable of [false, true]) {
    let resolve!: (result: unknown) => void;
    const h = harness({ setAutoConnect: () => new Promise((r) => { resolve = r; }) });
    h.fail(); h.fail(); h.fail(); await flush();
    h.guard.catalog({ ssh: [host(A, false), host(B)] });
    if (reenable) h.guard.catalog({ ssh: [host(A), host(B)] });
    resolve({ remoteConnections: [host(A, false)] });
    await flush();
    assert.equal(h.paused.length, reenable ? 0 : 1);
    assert.equal(h.failures.has(A), false);
  }
});

test("支持自定义连接守护失败次数并向外暴露实时主机快照", async () => {
  let limit = 2;
  const writes: any[] = [];
  const paused: Array<[string, number]> = [];
  let changes = 0;
  const guard = create({
    failures: new Map(),
    maxFailures: () => limit,
    getState: async () => ({ state: "disconnected" }),
    setAutoConnect: async (request: any) => {
      writes.push(request);
      return { remoteConnections: [host(request.hostId, false)] };
    },
    onPaused: (id: string, count: number) => paused.push([id, count]),
    onError: () => {},
    onChange: () => { changes += 1; },
  });
  guard.catalog({ ssh: [host(A), host(B)] });
  guard.state(A, { state: "connecting" });
  guard.state(A, { state: "error" });
  guard.state(A, { state: "disconnected" });
  await flush();
  assert.equal(writes.length, 0);
  assert.equal(guard.snapshot().hosts[A].failures, 1);
  assert.equal(guard.snapshot().maxFailures, 2);

  guard.state(A, { state: "connecting" });
  guard.state(A, { state: "error" });
  await flush();
  assert.equal(writes.length, 1);
  assert.deepEqual(paused, [[A, 2]]);
  assert.equal(guard.snapshot().hosts[A].autoConnect, false);
  assert.ok(changes > 0);

  // 动态调高阈值到 5 后，B 在第 2 次不会暂停，第 5 次才暂停。
  limit = 5;
  for (let i = 0; i < 4; i += 1) {
    guard.state(B, { state: "connecting" });
    guard.state(B, { state: "error" });
    guard.state(B, { state: "disconnected" });
  }
  await flush();
  assert.equal(writes.length, 1);
  guard.state(B, { state: "connecting" });
  guard.state(B, { state: "error" });
  await flush();
  assert.equal(writes.length, 2);
  assert.deepEqual(paused[1], [B, 5]);
});

test("仅在目录中的 SSH 主机连接成功后触发项目检查", () => {
  // 6. 与 SSH 连接守护联动：state 变为 connected 时自动触发 onConnected。
  const connectedIds: string[] = [];
  const guard = create({
    failures: new Map(),
    getState: async () => ({ state: "disconnected" }),
    setAutoConnect: async () => ({ remoteConnections: [] }),
    onPaused: () => {},
    onConnected: (id: string) => connectedIds.push(id),
    onError: () => {},
  });
  guard.catalog({ ssh: [host(A), host(B)] });
  guard.state(A, { state: "connected" });
  guard.state("local", { state: "connected" });
  assert.deepEqual(connectedIds, [A]);
});

test("真实包只在设置加载后启动，关闭与卸载释放窗口锁、计数和订阅",async()=>{
  const main = readFileSync(new URL("../extensions/ssh-connection-guard/main.js", import.meta.url), "utf8");
  const handlers = new Map<string,Function>();
  const cleanup:Function[]=[];
  const errors:any[]=[];
  const created:string[]=[];
  let update:Function=()=>{}, locks=0, released=0, pauses=0, unlocks=0, counts:any={};
  const scope = {
    enhancementsEnabled:true,
    connections:{
      ready:false,failureLimit:2,
      subscribe(fn:Function) {update=fn;fn({hosts:{[A]:host(A)}},{type:"catalog"});return ()=>{released++;};},
      reportFailures(value:any) {counts=value;},
      state:async()=>({state:"error"}),
      pause:async(id:string)=>{assert.equal(id,A);pauses++;return true;},
      ensureProject:async(id:string)=>{created.push(id);return null;},
    },
    toast(){},fail(e:any){errors.push(e);},
    on(event:string,fn:Function){handlers.set(event,fn);},
    effect(fn:Function){cleanup.push(fn());},
  };
  const navigator={locks:{request:async(_id:string,_args:any,fn:Function)=>{locks++;try{await fn();}finally{unlocks++;}}}};
  new Function("codexPlus","navigator",source+"\n"+main)({extension:(fn:Function)=>fn(scope)},navigator);
  const emit=(state:string)=>update({hosts:{[A]:host(A)}},{type:"state",hostId:A,state});
  assert.equal(locks,0); scope.connections.ready=true;
  handlers.get("settings/loaded")!(); handlers.get("settings/loaded")!();
  assert.equal(locks,1);
  emit("connected");await flush();assert.deepEqual(created,[A]);
  emit("connecting");emit("error");assert.equal(counts[A],1);assert.equal(pauses,0);
  emit("connecting");emit("error");await flush();assert.equal(pauses,1);
  scope.enhancementsEnabled=false;handlers.get("settings/changed")!();await flush();
  assert.deepEqual(counts,{});assert.equal(released,1);assert.equal(unlocks,1);
  scope.enhancementsEnabled=true;handlers.get("settings/changed")!();await flush();
  assert.equal(locks,2);
  emit("connecting");emit("error");emit("connecting");emit("error");
  cleanup.forEach(fn=>fn()); await flush();
  emit("connecting");emit("error");
  assert.equal(pauses,1);assert.equal(released,2);assert.equal(unlocks,2);assert.deepEqual(errors,[]);
});

test("重启 Codex 后仅对初始未连接且开启自动连接的主机唤醒一次，失败或手动关闭不循环", async () => {
  const woken: string[] = [];
  const bootReconnected = new Set<string>();
  const guard = create({
    failures: new Map(),
    bootReconnected,
    getState: async () => ({ state: "disconnected" }),
    setAutoConnect: async (request: any) => ({ remoteConnections: [host(request.hostId, false)] }),
    onPaused: () => {},
    onAutoConnect: (id: string) => woken.push(id),
    onError: () => {},
  });
  guard.catalog({ ssh: [host(A, true), host(B, false)] });
  // 初始观察到 A 为 disconnected → 触发一次启动自动重连；B 为手动主机 → 不唤醒。
  guard.state(A, { state: "disconnected" });
  guard.state(B, { state: "disconnected" });
  assert.deepEqual(woken, [A]);
  // 重复 disconnected 或连接失败后再 disconnected，都不能再次触发启动重连。
  guard.state(A, { state: "disconnected" });
  guard.state(A, { state: "connecting" });
  guard.state(A, { state: "error" });
  guard.state(A, { state: "disconnected" });
  assert.deepEqual(woken, [A]);

  // 热重载复用同一个 bootReconnected 集合时，不再重复拨号。
  guard.dispose();
  const reloaded = create({
    failures: new Map(),
    bootReconnected,
    getState: async () => ({ state: "disconnected" }),
    setAutoConnect: async () => ({ remoteConnections: [] }),
    onPaused: () => {},
    onAutoConnect: (id: string) => woken.push(id),
    onError: () => {},
  });
  reloaded.catalog({ ssh: [host(A, true)] });
  reloaded.state(A, { state: "disconnected" });
  assert.deepEqual(woken, [A]);
  reloaded.dispose();

  // state 先到、catalog 后到的顺序也能正确唤醒；已连接的主机不重复唤醒。
  const woken2: string[] = [];
  const g2 = create({
    failures: new Map(),
    getState: async () => ({ state: "disconnected" }),
    setAutoConnect: async () => ({ remoteConnections: [] }),
    onPaused: () => {},
    onAutoConnect: (id: string) => woken2.push(id),
    onError: () => {},
  });
  g2.state(A, { state: "disconnected" });
  g2.state(B, { state: "connected" });
  g2.catalog({ ssh: [host(A, true), host(B, true)] });
  assert.deepEqual(woken2, [A]);
});

test("真实包启动时通过 connections.connect 自动恢复断开主机，远端离线不误报拓展故障", async () => {
  const main = readFileSync(new URL("../extensions/ssh-connection-guard/main.js", import.meta.url), "utf8");
  const handlers = new Map<string, Function>();
  const cleanup: Function[] = [];
  const errors: any[] = [];
  const connectedCalls: string[] = [];
  let update: Function = () => {};
  const scope = {
    enhancementsEnabled: true,
    connections: {
      ready: true,
      failureLimit: 3,
      subscribe(fn: Function) {
        update = fn;
        fn({ hosts: { [A]: { ...host(A, true), state: "disconnected" }, [B]: { ...host(B, false), state: "disconnected" } } }, { type: "catalog" });
        return () => {};
      },
      reportFailures() {},
      state: async () => ({ state: "disconnected" }),
      connect: async (id: string) => {
        connectedCalls.push(id);
        throw new Error("remote offline");
      },
      pause: async () => true,
      ensureProject: async () => null,
    },
    toast() {},
    fail(e: any) { errors.push(e); },
    on(event: string, fn: Function) { handlers.set(event, fn); },
    effect(fn: Function) { cleanup.push(fn()); },
  };
  const navigator = { locks: { request: async (_id: string, _args: any, fn: Function) => { await fn(); } } };
  new Function("codexPlus", "navigator", source + "\n" + main)({ extension: (fn: Function) => fn(scope) }, navigator);
  await flush();
  assert.deepEqual(connectedCalls, [A]);
  assert.deepEqual(errors, []);
  // 二次断开事件不重复自动唤醒
  update({ hosts: { [A]: { ...host(A, true), state: "disconnected" } } }, { type: "state", hostId: A, state: "disconnected" });
  await flush();
  assert.deepEqual(connectedCalls, [A]);
  cleanup.forEach((fn) => fn());
});

test("排队恢复在热重载后补回未拨号的主机，并跳过排队期间手动关闭或已连接的主机", async () => {
  const main = readFileSync(new URL("../extensions/ssh-connection-guard/main.js", import.meta.url), "utf8");
  for (const action of ["reload", "disabled", "connected", "removed", "normal"]) {
    const win = {};
    const calls: string[] = [];
    const timers = new Map<number, Function>();
    const run = new Function("codexPlus", "navigator", "window", "setTimeout", "clearTimeout", source + "\n" + main);
    let update: Function, dispose: Function;
    const catalog = (b: any = host(B)) => ({ hosts: {
      [A]: { ...host(A), state: "disconnected" },
      ...(b ? { [B]: { ...b, state: "disconnected" } } : {}),
    } });
    const mount = () => {
      const ctx = {
        enhancementsEnabled: true, on() {}, effect(fn: Function) { dispose = fn(); }, fail: assert.fail,
        connections: {
          ready: true, failureLimit: 3, reportFailures() {}, ensureProject: async () => null,
          subscribe(fn: Function) { update = fn; fn(catalog(), { type: "catalog" }); return () => {}; },
          connect: async (id: string) => { calls.push(id); return true; },
        },
      };
      run({ extension: (init: Function) => init(ctx) },
        { locks: { request: async (_name: string, _opts: any, fn: Function) => fn() } }, win,
        (fn: Function, delay: number) => { timers.set(delay, fn); return delay; },
        (id: number) => timers.delete(id));
    };
    mount();
    update!(catalog(), { type: "catalog" });
    assert.deepEqual(calls, [A]);
    assert.deepEqual([...timers.keys()], [250]);
    if (action === "reload") {
      dispose!();
      await flush();
      assert.equal(timers.size, 0);
      mount();
    }
    if (action === "disabled") update!(catalog(host(B, false)), { type: "catalog" });
    if (action === "removed") update!(catalog(null), { type: "catalog" });
    if (action === "connected") update!(catalog(), { type: "state", hostId: B, state: "connected" });
    for (const fn of [...timers.values()]) fn();
    assert.deepEqual(calls, ["normal", "reload"].includes(action) ? [A, B] : [A], action);
    dispose!();
    await flush();
  }
});

test("核对失败次数期间又连续失败，合并到最新一次核对并只暂停一次", async () => {
  let release!: (state: unknown) => void;
  let checks = 0;
  const h = harness({ getState: async () => {
    if (++checks === 1) return new Promise(resolve => { release = resolve; });
    return { state: "error" };
  }});
  h.fail(); h.fail(); h.fail();
  h.fail(); h.fail();
  assert.equal(checks, 1);
  release({ state: "disconnected" });
  await flush();
  assert.equal(checks, 2);
  assert.deepEqual(h.paused, [A]);
  assert.equal(h.writes.length, 1);
});

test("排队核对的 SSH 失败在恢复连接或卸载后失效", async () => {
  for (const action of ["connected", "dispose", "manual", "connecting"]) {
    let release!: (state: unknown) => void;
    let checks = 0;
    const h = harness({ getState: () => {
      checks++;
      return new Promise(resolve => { release = resolve; });
    }});
    h.fail(); h.fail(); h.fail(); h.fail();
    if (action === "dispose") h.guard.dispose();
    else if (action === "manual") h.guard.catalog({ ssh: [host(A, false)] });
    else h.state(A, action);
    release({ state: "error" });
    await flush();
    assert.equal(checks, 1, action);
    assert.deepEqual(h.writes, [], action);
  }
});

test("暂停请求发出后再次失败，收到成功回执不重复写入", async () => {
  let release!: (value: unknown) => void;
  let writes = 0;
  const h = harness({ setAutoConnect: async () => {
    writes++;
    return new Promise(resolve => { release = resolve; });
  }});
  h.fail(); h.fail(); h.fail();
  await flush();
  h.fail();
  release({ remoteConnections: [host(A, false)] });
  await flush();
  assert.equal(writes, 1);
  assert.deepEqual(h.paused, [A]);
  assert.equal(h.failures.has(A), false);
});

test("重新开启后又达到失败上限，旧暂停回执不能代替新的暂停请求", async () => {
  let release!: (value: unknown) => void;
  let writes = 0;
  const h = harness({ setAutoConnect: async () => {
    if (++writes === 1) return new Promise(resolve => { release = resolve; });
    return { remoteConnections: [host(A, false)] };
  }});
  h.fail(); h.fail(); h.fail();
  await flush();
  h.guard.catalog({ ssh:[host(A, false)] });
  h.guard.catalog({ ssh:[host(A)] });
  h.fail(); h.fail(); h.fail();
  release({ remoteConnections:[host(A, false)] });
  await flush();
  assert.equal(writes, 2);
  assert.deepEqual(h.paused, [A]);
});
