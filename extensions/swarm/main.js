/// <reference path="../../types/codex-plus-extensions.d.ts" />
codexPlus.extension(ctx => {
  const current = () => String(ctx.currentSessionId() || '').replace(/^local:/, '');
  const icon = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="5" r="3"/><circle cx="5" cy="18" r="3"/><circle cx="19" cy="18" r="3"/><path d="M10.5 8 6.5 15M13.5 8l4 7M8 18h8"/></svg>';
  const report = error => ctx.toast('蜂群 · ' + error.message, { type: 'error' });
  const connect = typeof swarmDesktop === 'function' ? swarmDesktop(ctx,report) : async () => {};
  const known = new Set();
  const refreshIds = event => {
    for (const id of event.ids || []) known.add(id);
  };
  ctx.backend.on('changed',refreshIds);
  if (ctx.native?.services) {
    void ctx.backend.call('rosterIds').then(ids => {
      if (ctx.disposed) return;
      refreshIds({ids});
      return connect();
    }).catch(report);
  }
  const signal = (id, fields) => {
    if (id && known.has(id)) void ctx.backend.call('signal',{id,...fields}).catch(report);
  };
  for (const method of ['item/tool/requestUserInput','item/commandExecution/requestApproval',
    'item/fileChange/requestApproval','item/permissions/requestApproval','mcpServer/elicitation/request']) {
    ctx.on('codex/'+method,p => signal(p?.threadId,{turn:p.turnId,waiting:true}));
  }
  ctx.on('codex/serverRequest/resolved',p => signal(p?.threadId,{turn:p.turnId,waiting:false}));
  // Keep private replies in the original thread. Missing text requires a history check.
  const waitMarker = text => typeof text !== 'string' ? undefined :
    /^\[\[swarm_wait(:any)?\]\]$/.test(text.trim()) ? text.trim() : '';
  ctx.on('codex/turn/completed',p => {
    const turn = p?.turn;
    const last = turn?.items?.findLast(item => item.type === 'agentMessage');
    signal(p?.threadId,{turn:turn?.id,status:turn?.status,error:turn?.error?.message,
      lastMessage:last?.phase === 'final_answer' ? waitMarker(last.text) : undefined});
  });
  ctx.on('codex/thread/tokenUsage/updated',p => signal(p?.threadId,{turn:p.turnId,total:p.tokenUsage?.total?.totalTokens}));
  const requested = input => Array.isArray(input) &&
    /^\s*\/swarm(?:\s|$)/.test(input.find(i => i.type === 'text')?.text || '');
  const attempts = new Map();
  ctx.on('session/event', (event, {sessionId}) => {
    const turn = event.data?.turn;
    if (!turn) return;
    if (event.type === 'turn/start') signal(sessionId,{turn,start:true});
    if (event.type === 'tool/call') signal(sessionId,{turn,activity:event.data.name});
    if (event.type === 'token/usage') signal(sessionId,{turn,total:event.data.total?.total_tokens});
    if (event.type === 'turn/complete')
      signal(sessionId,{turn,status:'completed',lastMessage:waitMarker(event.data.lastMessage)});
    if (event.type === 'turn/aborted') signal(sessionId,{turn,settle:true});
    if (event.type === 'user/message' && /^\s*\/swarm(?:\s|$)/.test(event.data.text || '')) {
      if (attempts.size >= 64) attempts.delete(attempts.keys().next().value);
      attempts.set(sessionId,turn);
    }
    if (attempts.get(sessionId) !== turn || !['turn/complete','turn/aborted'].includes(event.type)) return;
    attempts.delete(sessionId);
    if (event.type === 'turn/complete') ctx.backend.call('verify',{id:sessionId}).then(ok => {
      if (!ok && !ctx.disposed) report(Error('没有收到蜂群名单，未通过蜂群派工。请检查拓展工具是否可用及 MCP 审批设置。'));
    }).catch(report);
  });
  ctx.on('agent/pre-step', async ({ messages, conversationId }, next) => {
    const message = messages?.at(-1);
    if (message?.role !== 'user') return next();
    if (!requested(message.content)) return next();
    const text = message.content.find(i => i.type === 'text').text.trim();
    if (/^\/swarm\s+board\s*$/i.test(text.split('[[codex-max-next-instruction]]')[0].trim())) {
      sidebar.open();
      return { kind:'reject', reason:'已打开蜂群面板' };
    }
    try {
      await connect();
      const reason = await ctx.backend.call('access', { id: conversationId?.replace(/^local:/,'') });
      if (reason) return { kind:'reject', reason };
    } catch (e) {
      return { kind:'reject', reason:'蜂群服务不可用，未派工。' + e.message };
    }
    return next();
  });
  // The first desktop turn also carries thread creation options. Never enable MCP globally.
  ctx.intercept('codex/request', async (value, next) => {
    const { method, params } = value;
    if (method !== 'turn/start' || !requested(params?.input) || (params.hostId && params.hostId !== 'local')) return next(value);
    const rule = '[Swarm API 5] For /swarm work you are @coordinator. First call swarm__swarm action=propose with title and workers [{name, role, brief}]. Leave model and workspace to the user unless specified. Keep monitor and narrator out of proposals. Find tools by suffix if deferred. Never use spawn_agent, wait_agent, file handoffs or polling. On failure report the tool or permission error and stop. End your turn while awaiting review or reports. On wake read via swarm__read_board and finish via swarm__post_message with [done].';
    const scoped = { ...params };
    if (params.collaborationMode?.mode === 'plan') {
      return next({...value,params:{...params,input:[...params.input,{type:'text',text:'[Swarm] Plan mode only. Do not create, launch or delegate work. Describe the proposed team and ask to run in execution mode.',text_elements:[]}]}});
    }
    if (!params.threadId) {
      scoped.config = { ...await ctx.backend.call('threadConfig',{}), ...params.config, 'features.multi_agent':false };
      if (!params.additionalDeveloperInstructions?.includes('[Swarm API 5]')) {
        scoped.additionalDeveloperInstructions = [params.additionalDeveloperInstructions, rule].filter(Boolean).join('\n\n');
      }
      if (!params.developerInstructions?.includes('[Swarm API 5]')) {
        scoped.developerInstructions = [params.developerInstructions, rule].filter(Boolean).join('\n\n');
      }
    } else if (!params.input.some(p => p.text?.includes('[Swarm API 5]'))) {
      scoped.input = [...params.input, {type:'text',text:rule,text_elements:[]}];
    }
    return next({ ...value, params:scoped });
  });
  const sidebar = ctx.registerSidePanel({ title: '蜂群', icon, width: 425, render({ container }) {
    void connect().catch(report);
    let alive = true, id, version = 0, view, changing = false;
    const panel = swarmPanel(container, {
      open: target => ctx.navigate('/local/' + target).catch(report),
      older: () => refresh(true),
      async control(action, extra = {}) {
        if (id !== current() || changing) return false;
        changing = true;
        try {
          const result = await ctx.backend.call('control', { ...extra, id, action }, {timeout:24000});
          if (result?.errors?.length) report(Error(result.errors.map(v => v.name + ' ' + v.error).join('\n')));
          return true;
        }
        catch (e) { report(e); return false; }
        finally { changing = false; if (alive) void refresh(); }
      },
    });
    async function refresh(older = false) {
      const key = current(), token = ++version;
      if (key !== id) {
        id = key;
        view = null;
        panel.render(null);
      }
      if (!id) return;
      const valid = () => alive && token === version && key === current();
      try {
        const data = await ctx.backend.call('snapshot', { id, before: older ? view?.posts[0]?.seq : undefined, after: view?.head });
        if (!valid()) return;
        if (view && data && data.id === view.id) {
          if (data.timelineFrom === view.head) data.timeline = view.timeline.concat(data.timeline);
          if (older) data.posts.push(...view.posts);
          else if (view.posts.length && data.posts.length && view.head >= data.posts[0].seq - 1) {
            data.posts = view.posts.filter(p => p.seq < data.posts[0].seq).concat(data.posts);
            data.more = view.more && data.more;
          }
        }
        view = data;
        panel.render(view);
      } catch (e) { if (valid()) panel.render(null, e.message); }
    }
    let frame;
    const off = ctx.backend.on('changed', event => {
      if (frame != null || !event.ids?.includes(current())) return;
      frame = requestAnimationFrame(() => { frame = null; if (alive) void refresh(); });
    });
    const timer = ctx.setInterval(() => { if (id !== current()) void refresh(); }, 400);
    void refresh();
    return () => { alive = false; if (frame != null) cancelAnimationFrame(frame); off(); timer(); panel.dispose(); };
  } });
  ctx.registerShortcut?.({key:'Alt+S',run:()=>sidebar.toggle()});
  if (ctx.registerCommand && ctx.listen && ctx.composer) {
    const hint = {name:'swarm', description:'启动蜂群协作，空格后输入任务',
      run(args, {insertText}) { insertText('/swarm ' + args); }};
    let removeHint = ctx.registerCommand(hint);
    // 宿主在 document 捕获回车并清空命令。带任务时让原生编辑器直接发送。
    ctx.listen(window, 'keydown', event => {
      if (event.key !== 'Enter' || event.isComposing || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
      const editor = ctx.composer.editorFrom(event.target);
      if (!removeHint || !/^\s*\/swarm\s+\S/.test(editor?.innerText || '')) return;
      removeHint();
      removeHint = null;
      ctx.setTimeout(() => { removeHint = ctx.registerCommand(hint); }, 0);
    }, true);
  }
  ctx.registerCommand?.({name:'swarm-board', order:1001, description:'打开当前会话的蜂群',run:()=>sidebar.open()});
  ctx.backend.on('problem', ({error}) => report(Error(error)));
  ctx.registerSlot?.({slot:'composer.above',render({container}) {
    let id, frame, token = 0, disposed = false;
    const button = document.createElement('button');
    button.type = 'button';
    button.style.cssText = 'font:inherit;font-size:12px;max-width:100%;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;border:1px solid color-mix(in srgb,currentColor 18%,transparent);color:inherit;background:transparent;padding:4px 10px;border-radius:8px;cursor:pointer';
    button.onclick = () => sidebar.open();
    async function refresh() {
      const seq = ++token;
      const key = current();
      if (key !== id) button.remove();
      id = key;
      if (!id || !known.has(id)) return;
      try {
        const state = await ctx.backend.call('indicator',{id});
        if (!state || disposed || token !== seq || key !== current()) return;
        const text = ['蜂群',state.title,state.label,state.head ? '#' + state.head + ' · ' + state.last : ''].filter(Boolean).join('  ·  ');
        if (button.textContent !== text) button.title = button.textContent = text;
        if (!button.parentNode) container.append(button);
      } catch { button.remove(); }
    }
    const off = ctx.backend.on('changed',e=>{
      if (!e.ids.includes(current()) || frame != null) return;
      frame = requestAnimationFrame(()=>{frame=null;if (!disposed) void refresh();});
    });
    const timer = ctx.setInterval(()=>{if (id !== current() || (known.has(id) && !button.parentNode)) void refresh();},900);
    void refresh();
    return ()=>{ disposed=true; if (frame != null) cancelAnimationFrame(frame); off(); timer(); button.remove(); };
  }});
  ctx.backend.on('review', ({ id }) => {
    if (current() === id) sidebar.open();
    else ctx.toast('蜂群名单待确认，请回到队长对话打开蜂群面板。');
  });
});
