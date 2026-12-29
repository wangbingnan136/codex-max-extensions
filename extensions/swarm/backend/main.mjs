import { randomUUID } from 'node:crypto';
import { LEAD, assignments, member, message } from './board.mjs';
import { createStore, valid } from './store.mjs';
import { createDelivery } from './delivery.mjs';
import { models, worktree, claim, transport, leaderScope } from './workers.mjs';

import { lead, worker, roster, supports } from './roles.mjs';

const command = /^\s*\/swarm(?!\s+board\s*(?:\[\[codex-max-next-instruction\]\]|$))(?:\s+|$)/;
const turnTypes = ['turn/start', 'turn/complete', 'turn/aborted'];
const errorText = e => String(e?.message || e).slice(0, 600);
// Thread-local overrides. Never pre-approve the entire shared extension server.
function threadConfig() {
  const config = {'mcp_servers.codex_plus_extensions.enabled':true,'features.multi_agent':false};
  for (const name of ['swarm','post_message','read_board','swarm_wait'])
    config['mcp_servers.codex_plus_extensions.tools.swarm__'+name+'.approval_mode']='approve';
  return config;
}

export default function runtime({ dataDir, codexHome, config = {}, sessions, sessionQuery, provide, emit, log = () => {}, interval = 2000 }) {
  const monitors = new Map();
  const store = createStore(dataDir, emit, log);
  const delivery = createDelivery(emit, sessions);
  const creating = new Set(), launching = new Map(), watches = new Map(), stopping = new Set();
  const starting = new Map();
  const options = () => models(codexHome);
  function choose(requested, list = options()) {
    const choice = requested ? list.find(o => o.model === requested) : list[0];
    if (!choice) throw Error('工人模型不可用。当前目录允许的模型为 ' + (list.map(o => o.model).join(', ') || '无'));
    return choice;
  }
  function planRoster(b, rows, support = false) {
    const available = options();
    return roster(b,rows,id => choose(id,available),support);
  }
  function requireMember(id) {
    const { b, m } = store.get(id);
    if (!m) throw Error('请由用户在本机项目中输入 /swarm 和任务，并信任 UserPromptSubmit 钩子');
    if (m.killed) throw Error('该工人已结束');
    return { b, m };
  }
  function snapshot(id, before, statusOnly = false, after) {
    const { b, m } = store.get(id);
    if (!b) return null;
    const {members, tasks} = b.summary();
    const end = Number.isSafeInteger(before) && before > 0 ? Math.min(before - 1, b.head) : b.head;
    const posts = statusOnly ? [] : b.posts.slice(Math.max(0, end - 80), end).map(p => ({...p,recipients:b.recipients(p)}));
    const timelineFrom = Number.isSafeInteger(after) && after >= 0 && after <= b.head ? after : 0;
    const timeline = statusOnly ? undefined : b.posts.slice(timelineFrom).map(p => ({
      seq:p.seq, agent:p.agent, time:p.time, kind:p.kind, recipients:b.recipients(p), broadcast:p.broadcast,
      ...(p.broadcast ? {direct:b.recipients(p,true)} : {})
    }));
    syncMonitor(b);
    return { id: b.id, draft: b.draft, overview: b.overview, launchErrors: b.launchErrors, starting:starting.get(b),
      me: m.name, title: b.title, held: b.held, finished: b.finished,
      retryStop: b.held && b.live.some(u => u.wake_mode === 'working') && !stopping.has(b),
      paused: b.held || b.live.every(u => u.wake_mode !== 'working') && b.live.some(u => u.cut_off && !u.held),
      head: b.head, members, posts, tasks, timeline, timelineFrom, more: end > posts.length };
  }
  function stopWatch(m) {
    clearTimeout(watches.get(m)?.timer);
    watches.delete(m);
  }
  function monitorReady(b) {
    const m = b.members.get('monitor');
    return m?.support === 'monitor' && !m.killed && !m.held && !m.cut_off && !m.failure &&
      b.authors.length && !b.held && !b.finished && !b.members.get(LEAD).held && !b.members.get(LEAD).plan && !b.authors.some(u => u.held);
  }
  function checkMonitor(b) {
    if (!monitorReady(b) || !b.quiet) return;
    const m = b.members.get('monitor');
    if (m.wake_mode === 'working') return;
    const progress = b.posts.findLast(p => p.agent !== m.name)?.seq || 0;
    if (progress !== b.monitor?.progress) b.monitor = { progress, ticks: 0, checks: 0 };
    if (b.monitor.checks >= 3 || b.monitor.ticks++ % 3) return;
    b.lastAlert = -1;
    b.monitor.checks++;
    dispatch(b, m, '[swarm] Check for a stall at #' + b.head + '. Read the board and status. Check ' + b.monitor.checks + ' of 3.');
  }
  function syncMonitor(b) {
    if (!interval || !monitorReady(b)) {
      clearInterval(monitors.get(b));
      monitors.delete(b);
    } else if (!monitors.has(b)) {
      monitors.set(b, setInterval(() => {
        try { checkMonitor(b); } catch (e) { log(errorText(e)); }
      }, 180000).unref());
    }
  }
  function checkStall(b) {
    if (monitorReady(b) || b.members.get(LEAD).plan || b.feedback || b.live.some(u => u.held)) return;
    const reason = b.stall();
    if (reason) dispatch(b, b.members.get(LEAD), '[swarm] All workers are waiting. Inspect status and read_board. Unresolved reports:\n' + reason);
  }
  function wake(b, m, post) {
    const text = '[swarm] new board message #' + post.seq + ' from @' + post.agent +
      '. You have read through #' + m.last_read_seq + '. Use read_board without since.';
    dispatch(b, m, text, 'automation', post.seq);
  }
  function settle(b, m, how, said) {
    stopWatch(m);
    const ring = b.end(m, how, said);
    if (how === 'complete' && !m.held && !b.held && !b.finished) {
      if (m.inbox?.length) return dispatch(b, m, m.inbox.shift(), 'direct');
      if (m.name === LEAD && b.feedback) {
        const text = b.feedback;
        delete b.feedback;
        return dispatch(b, m, text);
      }
      if (ring) return wake(b,m,ring);
    }
    store.save(b);
    if (how !== 'stopped') checkStall(b);
  }
  function followUser(b,m,turn) {
    stopWatch(m);
    b.release(m);
    if (m.turn) m.lastTurn = m.turn;
    b.start(m,turn);
    m.direct = true;
    watch(b,m);
    store.save(b);
  }
  // Observe only active members. A late completion from a previous turn cannot park a new one.
  async function inspect(b, m) {
    const watch = watches.get(m);
    if (!watch || watch.checking) return;
    watch.checking = true;
    try {
      let [event] = await sessionQuery.listEvents(m.conversation_id, { types: turnTypes, fromEnd: true, limit: 1 });
      if (watches.get(m) !== watch) return;
      if (event?.data?.turn && event.data.turn !== m.turn &&
          event.data.turn !== m.lastTurn && Date.parse(event.time) > watch.since && !b.held && !m.held && !stopping.has(m)) {
        if (event.type === 'turn/start') return followUser(b,m,event.data.turn);
        // A short manual turn can start and finish between two observer ticks.
        if (m.turn && event.type === 'turn/complete') {
          b.start(m,event.data.turn);
          m.direct = true;
          return settle(b,m,'complete',event.data.lastMessage);
        }
      }
      if (watch.terminal && m.turn === watch.terminal.data.turn && (!event || event.type === 'turn/start' || event.data?.turn !== m.turn))
        event = watch.terminal;
      if (!event?.data?.turn) return;
      const { turn, reason, lastMessage } = event.data;
      if (m.turn ? m.turn !== turn : turn === m.lastTurn || Date.parse(event.time) < watch.since - 1500) return;
      if (event.type === 'turn/start') { m.turn = turn; return; }
      const how = b.held || stopping.has(m) || watch.interrupted ? 'stopped' : watch.error ? 'failed' :
        event.type === 'turn/complete' ? 'complete' : /fail|error|quota|limit|429/i.test(reason || '') ? 'failed' : 'stopped';
      settle(b,m,how,watch.error || reason || lastMessage || '');
    } finally { watch.checking = false; }
  }
  function watch(b, m) {
    stopWatch(m);
    const state = { since: Date.now() };
    watches.set(m, state);
    state.schedule = () => {
      if (!interval || watches.get(m) !== state) return;
      clearTimeout(state.timer);
      state.timer = setTimeout(async () => {
        try { await inspect(b, m); } catch (e) { log('Swarm', errorText(e)); }
        state.schedule();
      }, interval).unref();
    };
    state.schedule();
  }
  // A queued desktop request belongs to one leader turn, even if the turn has since ended.
  function admission(b, leader) {
    const turn = leader.turn || leader.lastTurn;
    return () => !b.held && !leader.plan && !b.finished && (leader.turn || leader.lastTurn) === turn;
  }
  function dispatch(b, m, text, kind = 'automation', wakeSeq) {
    if (b.held || m.held || m.killed || launching.has(m) || stopping.has(m)) return;
    if (b.members.get(LEAD).plan) {
      b.end(m, 'stopped');
      store.save(b);
      return;
    }
    const id = m.conversation_id;
    const previous = m.lastTurn;
    const recovery = m.recovering;
    function attach(turn) {
      m.turn = turn;
      if (turn === recovery?.turn) {
        m.asked = recovery.asked;
        m.posted = recovery.posted;
        m.direct = recovery.direct;
        m.startedAt = recovery.since;
      } else m.direct = true;
    }
    if (kind === 'direct') m.assignmentSeq = b.head + 1;
    b.start(m);
    m.direct = kind === 'direct';
    store.save(b);
    const marker = {};
    launching.set(m, marker);
    // startTurn itself invokes UserPromptSubmit. Do not hold the MCP call open while it does.
    marker.ready = (async () => {
      try {
        // Codex steers an already-running turn on startTurn. A user can have
        // opened the member directly between the last notification and now.
        if ((previous || recovery) && sessionQuery?.listEvents) {
          const [last] = await sessionQuery.listEvents(id, { types: turnTypes, fromEnd:true, limit:1 });
          // The process may have exited between turn/start admission and saving its ID.
          if (recovery && last?.type === 'turn/complete' && last.data?.turn &&
              (last.data.turn === (recovery === true ? previous : recovery.turn) ||
              (recovery.since && Date.parse(last.time) > recovery.since))) {
            delete m.recovering;
            attach(last.data.turn);
            // Release this delivery before draining a queued private turn or a late mention.
            launching.delete(m);
            settle(b,m,b.held || m.held || stopping.has(m) ? 'stopped' : 'complete',last.data.lastMessage);
            return;
          }
          delete m.recovering;
          if (last?.type === 'turn/start' && last.data?.turn && last.data.turn !== previous) {
            attach(last.data.turn);
            if (kind === 'direct') (m.inbox ||= []).unshift(text);
            watch(b, m);
            return;
          }
          if (b.held || m.held || stopping.has(m) || b.finished || b.members.get(LEAD).plan) {
            b.end(m,'stopped');
            return;
          }
        }
        const params = m.name === LEAD ? {} : choose(m.model);
        const leader = b.members.get(LEAD);
        const current = admission(b, leader);
        const scope = m.name === LEAD ? {} : leaderScope(codexHome, leader);
        const resume = { config:threadConfig(),
          ...(m.name === LEAD ? {} : { model:m.model, developerInstructions:worker(m), ...scope }) };
        // Both the desktop and sessions.startTurn paths must apply the current leader policy.
        if (scope.sandbox) {
          const type = {'danger-full-access':'dangerFullAccess','workspace-write':'workspaceWrite','read-only':'readOnly'}[scope.sandbox];
          if (!type) throw Error('无法确定成员权限');
          params.sandboxPolicy = {type};
          params.approvalPolicy = scope.approvalPolicy;
        }
        const turn = await delivery.send({id,text,kind,params,resume,fresh:kind === 'delegation'},
          () => current() && !m.held && !m.killed && !stopping.has(m));
        if (turn?.cancelled) {
          b.end(m,'stopped');
          return;
        }
        if (!turn?.id || turn.status === 'failed') throw Error(turn?.error?.message || '未能启动会话');
        if (turn.busy) {
          if (kind === 'direct') (m.inbox ||= []).unshift(text);
          attach(turn.id);
        } else {
          m.turn = turn.id;
          if (wakeSeq) {
            m.last_wake_seq = wakeSeq;
            m.last_nudged_seq = Math.max(m.last_nudged_seq,wakeSeq);
          }
        }
        watch(b, m);
      } catch (e) {
        stopWatch(m);
        const detail = errorText(e);
        b.end(m, 'failed', /thread not found/i.test(detail) ? '请先打开成员对话恢复历史，再点击继续。' + detail : detail);
      } finally {
        if (launching.get(m) === marker) {
          launching.delete(m);
          store.save(b);
          if (m.failure) checkStall(b);
        }
      }
    })().catch(e => log('Swarm', errorText(e)));
  }
  function prompt({ id, text, cwd, turn, mode, sandbox, approval, model, effort }) {
    let { b, m } = store.get(id);
    if (!b) {
      if (!command.test(text)) return null;
      b = store.open(id, cwd, text.replace(command, '').trim().slice(0, 60) || '蜂群');
      m = b.members.get(LEAD);
    }
    if (m.killed) return 'This swarm worker was ended. Do not resume its assignment.';
    if (m.name === LEAD && b.finished) {
      if (!command.test(text)) return null;
      m.reopened = true;
      delete b.overview;
      delete b.monitor;
    }
    if (m.held && !b.held && !b.finished && turn && turn !== m.lastTurn && !text.startsWith('[swarm]') &&
        !launching.has(m) && !stopping.has(m)) m.held = false;
    if (b.held || m.held) return '蜂群已暂停，请在蜂群面板点击继续。';
    if (m.name === LEAD) {
      if (typeof model === 'string' && model.trim()) {
        m.model = model.slice(0,160);
        m.effort = typeof effort === 'string' ? effort.slice(0,24) : undefined;
      }
      m.plan = /^(plan|ask)$/i.test(mode);
      const policy = { readOnly:'read-only', workspaceWrite:'workspace-write', dangerFullAccess:'danger-full-access' }[sandbox] || sandbox;
      m.scopeTurn = turn;
      m.sandbox = ['read-only','workspace-write','danger-full-access'].includes(policy) ? policy : undefined;
      m.approval = approval;
    }
    if (command.test(text) && m.name === LEAD && !b.authors.length) delete b.feedback;
    if (!launching.has(m) && (!turn || turn !== m.turn)) {
      if (m.turn) {
        b.release(m);
        m.lastTurn = m.turn;
      }
      b.start(m, turn);
      m.direct = !text.startsWith('[swarm]');
      watch(b, m);
    }
    let extra = '';
    if (m.last_nudged_seq < b.head && b.pending(m, 'anything').length) {
      m.last_nudged_seq = b.head;
      extra = ' Board now #' + b.head + ', last read #' + m.last_read_seq + '. Call read_board first.';
    }
    if (!launching.has(m)) store.save(b);
    syncMonitor(b);
    if (m.name === LEAD && b.authors.length) extra += ' A team exists. Use status, then direct existing workers or add a specific new one. Do not propose again.';
    return (m.name === LEAD ? lead : worker(m)) + extra;
  }
  async function requestTeam(b, by, args) {
    if (creating.has(b)) throw Error('已有启动请求，请等待');
    const proposal = args.action === 'propose';
    const rows = proposal ? args.workers : assignments(b, args).map(job => ({
      name: job.name, brief: job.text.slice(job.name.length + 2), model: args.model,
      workspace: args.workspace, fork: args.fork,
    }));
    if (proposal && b.authors.length) throw Error('已有工人，请用 add 补充成员');
    let chosen = planRoster(b, rows);
    if (b.members.size === 1 && (!b.draft || proposal)) {
      const turn = by.turn;
      creating.add(b);
      try {
        const skills = await delivery.send({kind:'support',id:b.id,
          params:{cwd:b.cwd,review:config.confirmBeforeLaunch === true}}, () => !b.held && !by.plan && by.turn === turn)
          .catch(e => { log('Swarm',errorText(e)); return []; });
        if (b.held || by.plan || by.turn !== turn || b.finished || skills?.cancelled) throw Error('蜂群启动已取消');
        const extra = Object.keys(supports).filter(name => Array.isArray(skills) && skills.includes('swarm_' + name));
        if (extra.length) chosen = planRoster(b,[...chosen,...extra.map(name=>({name}))],true);
      } finally { creating.delete(b); }
    }
    if (proposal && args.title?.trim()) b.title = args.title.trim().slice(0,120);
    if (b.draft || b.revising || (config.confirmBeforeLaunch === true && !b.authors.length) || chosen.length > 8) {
      const workers = proposal || !b.draft ? chosen : planRoster(b, [...b.draft.workers, ...chosen],true);
      b.draft = { key: randomUUID(), workers };
      delete b.revising;
      store.save(b);
      emit('review', { id:b.id });
      return { status:'pending', workers, instruction:'请用户在蜂群面板确认名单。结束本轮，禁止轮询或调用其他派工工具。' };
    }
    return launch(b, by, chosen);
  }
  function launch(b, by, jobs) {
    if (creating.has(b)) throw Error('上一组工人正在创建，请等待创建完成');
    const work = createTeam(b, by, jobs);
    if (jobs.length <= 6 && !jobs.some(job=>job.workspace !== 'inherit')) return work;
    // The MCP bridge times out after 20s. Large teams and Git copies can take longer.
    if (interval === 0) return work;
    work.catch(e => {
      b.launchErrors = [{name:LEAD,error:errorText(e)}];
      store.save(b);
      emit('problem',{id:b.id,error:errorText(e)});
    });
    return {status:'starting',count:jobs.length,instruction:'创建中，请结束当前回合。失败会在蜂群面板显示。'};
  }
  async function createTeam(b, by, jobs) {
    if (creating.has(b)) throw Error('上一组工人正在创建，请等待创建完成');
    const current = admission(b, by);
    const scope = leaderScope(codexHome, by);
    if (scope.sandbox === 'read-only' && jobs.some(w => w.workspace !== 'inherit'))
      throw Error('当前为只读权限，不能创建 Git 工作副本。请选择共用目录。');
    creating.add(b);
    starting.set(b,{count:jobs.length,created:0});
    delete b.launchErrors;
    try {
      const errors = [], ids = new Set();
      const workers = [];
      // Bound concurrent clones and thread/start RPCs even for a large confirmed roster.
      for (let offset = 0; offset < jobs.length; offset += 6) {
        const batch = await Promise.all(jobs.slice(offset, offset + 6).map(async job => {
          let copy = {};
          try {
            const { model, support, role, fork } = job;
            if (!current()) throw Error('蜂群已暂停、完成或切换回合');
            if (job.workspace !== 'inherit') copy = await worktree(b.cwd, job.name, job.workspace);
            if (!current()) throw Error('蜂群已暂停、完成或切换回合');
            const w = member(job.name, null, { added_by: by.name, model, label: role, support, fork, ...copy });
            const opts = { cwd: copy.workspace || b.cwd, model, developerInstructions: worker(w),
              config: threadConfig(),
              ...scope };
            const thread = await delivery.send({kind:fork ? 'fork' : 'create',
              id:fork ? b.members.get(fork).conversation_id : b.id,params:opts}, current);
            if (thread?.cancelled) throw Error('蜂群启动已取消');
            if (!valid(thread?.id) || ids.has(thread.id) || store.get(thread.id).b) throw Error('无法绑定独立的工人会话');
            ids.add(thread.id);
            w.conversation_id = thread.id;
            return { text: '@' + job.name + ' ' + job.brief, worker: w };
          } catch (e) {
            errors.push({ name: job.name, ...copy, error: errorText(e) });
          }
        }));
        workers.push(...batch.filter(Boolean));
        starting.get(b).created = workers.length;
        if (offset+6 < jobs.length) emit('changed',{id:b.id,ids:[b.id]});
        if (!current()) {
          for (const row of jobs.slice(offset+6)) errors.push({name:row.name,error:'启动已取消，尚未创建'});
          break;
        }
      }
      // A late brief would replace the coordinator's [done] and wake the team again.
      if (b.finished) {
        for (const {worker: {name,workspace,branch}} of workers)
          errors.push({name,workspace,branch,error:'蜂群已完成，未派工'});
        b.launchErrors = errors;
        store.save(b);
        return {workers:[],errors};
      }
      if (!workers.some(w => !w.worker.support)) throw Error(JSON.stringify(errors));
      delete b.draft;
      b.launchErrors = errors;
      b.add(by, workers);
      syncMonitor(b);
      if (!current()) for (const { worker: w } of workers) b.end(w, 'stopped');
      store.save(b);
      const assign = async () => {
        for (let offset = 0; offset < workers.length; offset += 6) {
          await Promise.all(workers.slice(offset,offset+6).map(({ worker:w, text }) => {
            if (w.cut_off || w.killed || b.held || w.held || b.finished || w.turn || w.lastTurn || launching.has(w)) return;
            dispatch(b, w, '[swarm] Assignment #' + w.brief + ' from @coordinator\n' + text, 'delegation');
            void sessions.rename(w.conversation_id, 'Swarm · @' + w.name + ' · ' + b.title).catch(e => log(errorText(e)));
            return launching.get(w)?.ready;
          }));
        }
      };
      void assign().catch(e => log('Swarm', errorText(e)));
      return { workers: workers.map(({ worker: w }) => ({ name: w.name, model: w.model, brief: w.brief, workspace: w.workspace, branch: w.branch })), errors };
    } finally {
      creating.delete(b);
      starting.delete(b);
      emit('changed',{id:b.id,ids:[b.id]});
    }
  }
  async function interrupt(b, m, kill = false) {
    if (stopping.has(m)) throw Error('成员正在停止');
    stopping.add(m);
    try {
      const starting = launching.get(m);
      delivery.cancel(m.conversation_id);
      if (starting) await starting.ready;
      if (m.wake_mode === 'working') {
        const turn = m.turn;
        if (turn) await delivery.send({kind:'interrupt',id:m.conversation_id,params:{turnId:turn}},() => true);
        else if (m.name === LEAD) await sessions.interrupt(m.conversation_id, turn);
        if (m.turn && m.turn !== turn) throw Error('会话已切换轮次，请重试');
        stopWatch(m);
        b.end(m, 'stopped');
      }
      if (kill) {
        m.killed = true;
        m.retiredAt = b.head;
        delete m.inbox;
        syncMonitor(b);
      }
    } finally {
      stopping.delete(m);
      if (kill) store.save(b);
    }
  }
  async function manage(b, {action,name,model}, user) {
    const target = typeof name === 'string' ? name.replace(/^@/,'') : '';
    if (b.held || (b.finished && action !== 'kill')) throw Error('蜂群已暂停或完成');
    const exact = b.members.get(target);
    const members = b.live.filter(u => u.name !== LEAD && (exact ? u === exact :
      (target === 'all' && !u.support) || (target && u.name.replace(/-\d+$/,'') === target)));
    if (!members.length || members.some(u => stopping.has(u))) throw Error('请指定在册工人');
    if (action === 'kill') {
      if (!user && members.some(u => u.support)) throw Error('辅助角色仅能由用户结束');
      const results = [];
      for (const u of members) {
        await interrupt(b, u, true);
        results.push({ended:u.name, workspace:u.workspace, branch:u.branch});
      }
      return exact ? results[0] : results;
    }
    if (action !== 'model' || !model) throw Error('请指定操作和模型');
    const selected = choose(model).model;
    if (!user && members.some(u => u.wake_mode === 'working' || u.held)) throw Error('请等工人待命后换模型');
    for (const u of members) {
      if (u.model === selected && !u.failure && !u.cut_off) continue;
      if (u.wake_mode === 'working') await interrupt(b, u);
      u.model = selected;
      if (!u.held && (u.failure || u.cut_off)) dispatch(b, u, '[swarm] Model changed. Resume interrupted work.');
    }
    store.save(b);
    return selected;
  }
  function post(b, m, text, requestId) {
    if (requestId != null) {
      if (typeof requestId !== 'string' || !requestId.trim() || requestId.length > 128) throw Error('request_id 无效');
      const previous = b.posts.find(p => p.agent === m.name && p.request_id === requestId);
      if (previous) {
        if (previous.text !== message(text)) throw Error('request_id 已用于其他消息');
        return {seq:previous.seq, warnings:[], woke:[], duplicate:true};
      }
    }
    const { post, warnings, rings } = b.post(m, text);
    if (requestId) post.request_id = requestId;
    store.save(b);
    syncMonitor(b);
    for (const u of rings) wake(b, u, post);
    return { seq: post.seq, warnings, woke: rings.map(u => u.name) };
  }
  async function control({ id, action, name, key, workers, text, model }) {
    const { b, m } = requireMember(id);
    if (stopping.has(b)) throw Error('正在停止，请稍后继续');
    const coordinator = b.members.get(LEAD);
    if (action !== 'stop' && coordinator.plan) throw Error('请切到执行模式再派工');
    if (action === 'add') {
      if (b.held || b.finished || b.draft || b.revising || !b.head) throw Error('请先启动或恢复蜂群');
      return launch(b, coordinator, planRoster(b, workers, true));
    }
    if (action === 'model' || action === 'kill') return manage(b, {action,name,model}, true);
    if (action === 'direct') {
      const u = b.members.get(name);
      if (b.held || b.finished || b.draft || !u || u.killed || stopping.has(u)) throw Error('成员不可用');
      const body = message(text);
      if (u.held) {
        u.held = false;
        syncMonitor(b);
      }
      if (u.wake_mode === 'working' || launching.has(u)) {
        if (u.inbox?.length >= 20) throw Error('待发私信过多，请等待当前回合完成');
        (u.inbox ||= []).push(body);
        store.save(b);
        return {queued:true};
      }
      dispatch(b, u, body, 'direct');
      return {queued:false};
    }
    if (action === 'launch' || action === 'revise') {
      if (m !== coordinator || b.held || creating.has(b) || !b.draft || key !== b.draft.key) throw Error('名单已变动或无法启动，请刷新');
      if (action === 'launch') return launch(b, m, planRoster(b, workers ?? b.draft.workers, true));
      if (typeof text !== 'string' || !text.trim() || text.length > 4000) throw Error('请填写修改意见');
      delete b.draft;
      const feedback = '[swarm] User requested a revised roster. Submit the full proposal again.\n' + text;
      b.revising = true;
      if (m.wake_mode === 'working') b.feedback = feedback;
      else dispatch(b, m, feedback);
      store.save(b);
      return;
    }
    if (action === 'post') {
      if (b.held || b.finished || b.draft || !b.authors.length) throw Error('蜂群尚未启动、暂停或已完成');
      return post(b, { name:'user' }, text);
    }
    if (name) {
      const u = b.members.get(name);
      if (!u || u.killed || stopping.has(u)) throw Error('请指定在册成员');
      if (u === coordinator && (b.held || b.finished || b.draft || creating.has(b) || !b.authors.length))
        throw Error('仅运行中的蜂群可单独控制主控');
      if (action === 'stop') {
        u.held = true;
        store.save(b);
        try { await interrupt(b, u); }
        catch (e) { u.held = false; store.save(b); throw e; }
      } else if (action === 'resume') {
        if (u.wake_mode === 'working' || b.finished) throw Error('工人正在运行或蜂群已结束');
        u.held = false;
        if (!b.held) {
          if (u === coordinator && b.feedback) {
            const feedback = b.feedback;
            delete b.feedback;
            dispatch(b,u,feedback);
          } else if (u.cut_off || u.failure) dispatch(b, u, '[swarm] User resumed your assignment. Read the board and continue.');
          else {
            const p = b.ringPending(u);
            if (p) wake(b,u,p);
          }
        }
      } else throw Error('未知操作');
      syncMonitor(b);
      store.save(b);
      return;
    }
    if (action === 'stop') {
      b.held = true;
      syncMonitor(b);
      store.save(b);
      stopping.add(b);
      const results = await Promise.allSettled(b.live.map(m => interrupt(b, m)));
      stopping.delete(b);
      store.save(b);
      const failed = results.filter(r => r.status === 'rejected');
      if (failed.length) throw Error('已暂停派工，部分会话未能中断，请检查对应会话。' + errorText(failed[0].reason));
    } else if (action === 'resume') {
      if (b.live.some(m => launching.has(m)) || creating.has(b)) throw Error('正在停止，请稍后继续');
      if (b.held && b.live.some(m => m.wake_mode === 'working')) throw Error('部分会话未能中断，请重试停止');
      if (!b.held && !b.live.some(m => m.cut_off)) return;
      b.held = false;
      for (const m of b.live) {
        if (m.held || m.wake_mode === 'working') continue;
        if (m.cut_off) {
          const brief = b.posts[m.brief - 1];
          if (m.name === LEAD && b.feedback) {
            const feedback = b.feedback;
            delete b.feedback;
            dispatch(b,m,feedback);
          } else dispatch(b, m, '[swarm] User resumed interrupted work. Continue from where you stopped.' + (brief ? '\n' + brief.text : ''));
        } else {
          const p = b.ringPending(m);
          if (p) wake(b,m,p);
        }
      }
      syncMonitor(b);
      store.save(b);
    } else throw Error('未知操作');
  }
  // A launcher may not have a trusted UserPromptSubmit hook. Only the same
  // live turn's persisted user command can enroll it, never an MCP argument.
  async function enroll(id) {
    if (!valid(id) || !sessionQuery?.filterSessions) return;
    const [session] = await sessionQuery.filterSessions({ id, archived:false });
    if (session?.id !== id || !session.cwd) return;
    const events = await sessionQuery.listEvents(id, { types:[...turnTypes, 'user/message'], fromEnd:true, limit:8 });
    const active = events.findLast(e => turnTypes.includes(e.type));
    const user = events.findLast(e => e.type === 'user/message')?.data;
    if (active?.type !== 'turn/start' || !user?.turn || user.turn !== active.data.turn ||
        !command.test(user.text) || store.known(id)) return;
    prompt({ id, text:user.text.split('\n')[0], cwd:session.cwd, turn:user.turn });
  }
  async function call(id, tool, args = {}) {
    if (!store.known(id) && tool === 'swarm') await enroll(id);
    const { b, m } = requireMember(id);
    if (tool === 'swarm' && args.action === 'models') {
      const choices = options();
      return { models: choices.map(o => o.model), choices };
    }
    if ((tool === 'swarm' && args.action === 'status') || (tool === 'read_board' && args.status === true)) {
      const { posts, ...state } = snapshot(id, undefined, true);
      return { ...state, availableModels: options().map(o => o.model) };
    }
    if (b.held || m.held) throw Error('蜂群已暂停');
    if (m.name === LEAD && b.finished && (tool === 'post_message' || tool === 'swarm' && args.action !== 'kill')) throw Error('蜂群已完成，请重新输入 /swarm 和任务');
    if ((b.draft || b.revising) && tool === 'post_message') throw Error('请先确认名单');
    if (b.members.get(LEAD).plan && (tool === 'post_message' || tool === 'swarm' && ['add','propose','model'].includes(args.action))) throw Error('请切到执行模式再派工');
    if (tool === 'read_board') {
      const before = m.last_read_seq;
      const page = b.read(m, args);
      if (m.last_read_seq !== before) store.save(b);
      return { ...page, head:b.head, last_read_seq:m.last_read_seq,
        ...(!page.more && !page.missed && !page.posts.length && !args.seqs && m.name !== LEAD && !m.support ?
          { hint:'没有新的留言。需要等同伴时直接结束本轮，被点名会自动唤醒。不要重复读板或调用等待工具。' } : {}) };
    }
    let result;
    if (tool === 'swarm_wait') result = b.wait(m, args.mentions_only, args.since);
    else if (tool === 'post_message') return post(b, m, args.text, args.request_id);
    else if (tool === 'swarm' && args.action === 'overview') {
      const { headline, as_of_seq: seq } = args;
      if (m.support !== 'narrator' || typeof headline !== 'string' || !headline.trim() || headline.length > 1600 ||
          !Number.isSafeInteger(seq) || seq < 1 || seq < (b.overview?.as_of_seq || 0) || seq > m.last_read_seq || seq > b.head)
        throw Error('仅解说员可用已读的有效序号发布 1–1600 字总览');
      result = b.overview = { headline: headline.trim(), as_of_seq:seq };
    } else if (tool === 'swarm') {
      if (m.name !== LEAD) throw Error('仅队长可管理蜂群，工人不能继续派工');
      if (args.action === 'add' || args.action === 'propose') return requestTeam(b, m, args);
      if (args.action === 'title') {
        if (!args.title?.trim()) throw Error('标题不能为空');
        result = b.title = args.title.trim().slice(0, 120);
      } else return manage(b, args, false);
    } else throw Error('未知蜂群工具');
    store.save(b);
    return result;
  }
  provide('swarm', {
    prompt, call,
    gate({ id, tool, input, cwd }) {
      const { b, m } = store.get(id);
      if (!m || (m.name === LEAD && b.finished)) return null;
      if (/(?:^|__)(spawn_agent|invoke_subagent|wait_agent|send_input|close_agent|resume_agent)$/.test(tool))
        return '蜂群请使用 swarm__swarm 的 propose/add、post_message 和 read_board，禁止普通子 Agent。';
      if (m.name !== LEAD && /(?:^|__)(?:session_.*|schedule_.*|plugin_.*)$/.test(tool)) return '蜂群工人不能管理其它会话';
      if (m.killed || b.held || m.held) return '蜂群暂停或成员已结束';
      if (m.support) return '辅助角色仅负责蜂群状态，不能编辑项目';
      return claim(b, m, input, cwd);
    },
  });
  return {
    indicator({id}) {
      const {b,m} = store.get(id);
      if (!m) return null;
      const busy = b.live.filter(u=>u.name !== LEAD && u.wake_mode === 'working').length;
      const total = b.live.length - 1;
      const last = b.posts.at(-1);
      const progress = starting.get(b);
      return {title:b.title,head:b.head,last:last?.agent,total,busy,review:!!b.draft,
        label:progress ? '创建中 ' + progress.created + '/' + progress.count : b.held ? '已暂停' :
          b.draft ? '待确认' : b.finished ? '已完成' : busy ? busy + '/' + total + ' 工作中' :
          b.live.some(u=>u.failure) ? '有成员出错' : total ? '待命' : '准备中'};
    },
    rosterIds: store.ids, threadConfig,
    async signal({id,turn,start,waiting,status,error,total,activity,settle:checkHistory,lastMessage}) {
      const {b,m} = store.get(id);
      if (!m || m.killed || b.held || m.held || launching.has(m)) return;
      if (start && turn && !b.finished && turn !== m.turn && turn !== m.lastTurn) {
        const observed = m.turn;
        const [latest] = await sessionQuery.listEvents(id, {types:turnTypes,fromEnd:true,limit:1});
        if (latest?.type !== 'turn/start' || latest.data.turn !== turn || m.turn !== observed ||
            launching.has(m) || stopping.has(m) || m.killed || b.held || m.held || b.finished) return;
        followUser(b,m,turn);
      }
      const state = watches.get(m);
      if (!state || (turn && turn !== m.turn)) return;
      if (turn && turn === m.turn && status === 'completed' && !state.terminal && !stopping.has(m) &&
          (typeof lastMessage === 'string' || m.posted || m.direct || m.support || m.name === LEAD || m.asked))
        return settle(b,m,'complete',lastMessage);
      if (status === 'failed' || status === 'interrupted') {
        state.terminal = {type:'turn/aborted',data:{turn,reason:error || status}};
        if (status === 'failed') state.error = errorText(error || '执行失败');
        else state.interrupted = true;
      }
      if (checkHistory || status) return inspect(b,m);
      // Fall back to the log only when live updates for this turn go quiet.
      if (turn && (activity || typeof waiting === 'boolean' || Number.isSafeInteger(total))) state.schedule();
      if (typeof waiting === 'boolean') m.waitingForUser = waiting;
      if (typeof activity === 'string') m.activity = activity.slice(0,100);
      if (Number.isSafeInteger(total) && total >= 0) m.totalTokens = total;
      emit('changed',{id:b.id,ids:b.live.map(u=>u.conversation_id)});
    },
    connectDesktop: () => delivery.connect(),
    claimTurn: ({key}) => delivery.claim(key),
    finishTurn: args => delivery.finish(args),
    access({ id }) {
      if (!options().length) return '模型目录里没有可用的蜂群工人模型。';
      const state = transport(codexHome);
      if (state === 'missing') return '未配置 codex_plus_extensions，请先在 codex-max 启用拓展工具。';
      if (id && !store.known(id) && state === 'disabled') return '当前对话未启用拓展工具，请在新对话首条消息发送 /swarm 任务。';
      return null;
    },
    snapshot: ({ id, before, after }) => {
      const view = snapshot(id, before, false, after);
      if (view) view.choices = options();
      return view;
    }, control,
    ...(interval === 0 ? { check: id => checkMonitor(requireMember(id).b) } : {}),
    async verify({id}) {
      const { b } = store.get(id);
      return !!(b && (b.draft || b.authors.length || b.feedback || b.revising || creating.has(b) || b.finished));
    },
    async sync({ id }) {
      const { b, m } = store.get(id);
      if (m) await inspect(b, m);
    },
  };
}
