/// <reference path="../../types/codex-plus-extensions.d.ts" />
// Keep the app-server client on the desktop. The backend never passes an arbitrary method or endpoint.
async function swarmSendTurn(client, job) {
  const {id:threadId, text, kind, params, resume, fresh} = job;
  if (kind === 'support') {
    const {data} = await client.sendRequest('skills/list',{cwds:[params.cwd]});
    const skills = data?.find(entry => entry.cwd === params.cwd)?.skills || [];
    return skills.filter(s => s.enabled === true && (params.review || ['user','system','admin'].includes(s.scope)) &&
      ['swarm_monitor','swarm_narrator'].includes(s.name)).map(s => s.name);
  }
  if (kind === 'create' || kind === 'fork') {
    const result = kind === 'create' ? await client.sendRequest('thread/start',params) :
      await client.sendRequest('thread/fork',{...params,threadId,excludeTurns:true});
    return {id:result?.thread?.id};
  }
  if (kind === 'interrupt') {
    await client.sendRequest('turn/interrupt',{threadId,turnId:params.turnId});
    return {interrupted:true};
  }
  const readActive = async () => {
    const {thread} = await client.sendRequest('thread/read', {threadId, includeTurns:false});
    if (thread?.id !== threadId) throw Error('工人会话身份不匹配');
    if (thread.status?.type !== 'active') return null;
    const {data} = await client.sendRequest('thread/turns/list', {threadId,limit:1,sortDirection:'desc',itemsView:'notLoaded'});
    if (data?.[0]?.status !== 'inProgress') throw Error('成员状态变化中，已取消重复投递');
    return {busy:true, id:data[0].id};
  };
  const unloaded = e => /thread not found|thread is not loaded|thread not loaded/i.test(e.message);
  const restore = async () => {
    const restored = await client.sendRequest('thread/resume', {threadId,...resume,excludeTurns:true});
    if (restored?.thread?.id !== threadId) throw Error('无法恢复原会话');
    return readActive();
  };
  let resumed = false;
  if (!fresh) {
    const active = await readActive().catch(e => {
      if (!unloaded(e)) throw e;
      resumed = true;
      return restore();
    });
    if (active) return active;
  }
  const payload = kind === 'direct' ? {input:[{type:'text',text,text_elements:[]}]} :
    {input:[],toolOutput:{kind, name:'swarm_board', output:text, retain:true}};
  const policy = {};
  // Recheck leader permissions on every wake. The application still owns live approval prompts.
  if (job.scope?.sandbox) {
    const type = {'danger-full-access':'dangerFullAccess','workspace-write':'workspaceWrite','read-only':'readOnly'}[job.scope.sandbox];
    if (!type) throw Error('无法确定成员权限');
    policy.sandboxPolicy = {type};
    policy.approvalPolicy = job.scope.approvalPolicy;
  }
  const send = () => client.sendRequest('turn/start',{threadId,...payload,...params,...policy});
  let result;
  try { result = await send(); }
  catch (e) {
    if (resumed || !unloaded(e)) throw e;
    // Retry only an explicit refusal before admission, never a network timeout.
    const active = await restore();
    if (active) return active;
    result = await send();
  }
  const turn = result?.turn;
  if (!turn?.id) throw Error('宿主没有返回有效轮次');
  return { id:turn.id, status:turn.status, error:turn.error };
}

function swarmDesktop(ctx, report) {
  const connect = async () => {
    const services = await ctx.native.services();
    if (typeof services?.appServerManagers?.open !== 'function') return null;
    const operation = services.appServerManagers.open('local');
    let client;
    const close = () => {
      try { client?.[Symbol.dispose]?.(); } catch {}
      try { operation?.[Symbol.dispose]?.(); } catch {}
    };
    try {
      const connection = await operation;
      client = connection?.manager;
      if (connection?.status !== 'ready' || !client || await client.getHostId() !== 'local')
        throw Error('本机 Codex 会话管理器尚未就绪');
      return { client, close };
    } catch (e) { close(); throw e; }
  };
  ctx.backend.on('deliver', async ({key}) => {
    let connection;
    try {
      connection = await connect();
      if (ctx.disposed || !connection) return;
      const job = await ctx.backend.call('claimTurn',{key});
      if (!job) return;
      let result, error;
      try { result = await swarmSendTurn(connection.client,job); }
      catch (e) { error = e.message || '本地投递失败'; }
      await ctx.backend.call('finishTurn',{key,result,error});
    } catch (e) { if (!ctx.disposed) report(e); }
    finally { connection?.close(); }
  });
  return async () => {
    if (!ctx.native?.services) return;
    const services = await ctx.native.services();
    if (typeof services?.appServerManagers?.open === 'function' && !ctx.disposed)
      await ctx.backend.call('connectDesktop');
  };
}
