import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { test, type TestContext } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';

const base = new URL('../extensions/swarm/', import.meta.url);
const load = (file: string) => import(new URL(file, base).href);
const manifest = JSON.parse(fs.readFileSync(new URL('codexpp.json', base), 'utf8'));
const { Board, member, assignments } = await load('backend/board.mjs');
const { default: create } = await load(manifest.backend.script);
const { default: submit } = await load(manifest.hooks.UserPromptSubmit[0].script);
const { default: gate } = await load(manifest.hooks.PreToolUse[0].script);
const { models } = await load('backend/workers.mjs');
const first = 'group/deepseekv4.1-flash', second = 'cn:step-5';
const catalog = { models: [{slug:first, supported_reasoning_levels:[{effort:'low'},{effort:'max'}]}, {slug:second}, {slug:'provider/gpt'}, {slug:'group/kimi-k3.2-flash'}] };
function fixture(t: TestContext, config: {confirmBeforeLaunch?:boolean} = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'swarm-test-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cwd = path.join(home, 'project');
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(home, 'magpie-models.json'), JSON.stringify(catalog));
  const starts: any[] = [], creates: any[] = [], interrupts: any[] = [];
  const events = new Map<string, any>();
  let service: any;
  const host = {
    dataDir: home, codexHome: home, config, interval: 0, emit() {},
    provide(name: string, impl: any) { assert.equal(name, 'swarm'); service = impl; },
    sessions: {
      async create(input: unknown, opts: any) { creates.push({ input, opts }); return {thread:{ id:'worker-' + creates.length }}; },
      async rename() {},
      async startTurn(id: string, text: string, opts: any) {
        const turn = 'turn-' + (starts.length + 1);
        starts.push({id, text, opts, turn});
        events.set(id, {type:'turn/start', data:{turn}});
        await prompt(id, text, turn);
        return {id:turn};
      },
      async interrupt(id: string, turn: string) { interrupts.push({id, turn}); },
    },
    sessionQuery: { async listEvents(id: string) { return [events.get(id)]; } },
  };
  const ctx = (id: string) => ({threadId:id, service:(name: string) => { assert.equal(name, 'swarm'); return service; }});
  const prompt = (id = 'root', prompt = '/swarm build', turn = 'root-1', extra = {}) => submit({session_id:id, cwd, prompt, turn_id:turn, ...extra}, ctx(id));
  let api = create(host);
  const call = async (id: string, tool: string, args: any = {}) => {
    const route = manifest.tools.find((x: any) => x.name === tool);
    const response = await (await load(route.script)).default(args, ctx(id));
    await tick();
    return response;
  };
  const snap = (id = 'root', args={}) => api.snapshot({id,...args});
  const finish = async (id: string, turn: string, reason?: string, lastMessage = '') => {
    events.set(id,{type:reason ? 'turn/aborted' : 'turn/complete', data:{turn, reason, lastMessage}});
    await api.sync({id});
    await tick();
  };
  const patch = async (id: string, input: string, tool = 'apply_patch') => gate({session_id:id, tool_name:tool, cwd, tool_input:{input}}, ctx(id));
  return {home, cwd, prompt, starts, creates, interrupts, snap, finish, call, host, patch,
    reload: () => { api = create(host); }, control: (action:string, extra = {}) => api.control({id:'root',action,...extra}),
    events, desktop: () => api.connectDesktop(), claim: (key:string) => api.claimTurn({key}),
    threadConfig: () => api.threadConfig(),
    delivered: (reply:any) => api.finishTurn(reply),
    signal: (data:any) => api.signal(data), check: () => api.check('root'), access: (id = '') => api.access({id}),
    add: (args = {}) => call('root','swarm',{action:'add',name:'fix',brief:'implement',...args}),
    post: (id: string,text: string) => call(id,'post_message',{text}),
  };
}
test('only a submitted /swarm enrolls the local conversation, never tool arguments', async t => {
  const f = fixture(t);
  for (const text of ['explain /swarm', '/swarmish', '[swarm] /swarm']) assert.equal(await f.prompt('a', text), null);
  await assert.rejects(f.add(), /用户/);
  assert.match((await f.prompt()).hookSpecificOutput.additionalContext,/coordinator/);
  await assert.rejects(f.call('a','swarm',{action:'status',threadId:'root'}), /用户/);
  await assert.rejects(f.prompt('../oops'), /无效/);
  await f.prompt('a','/swarm other');
  await f.post('root','only here');
  assert.equal(f.snap('a').head,0);
  assert.equal(f.snap('root').head,1);
});
test('catalog, profile, effort and plan restrictions are enforced before creation', async t => {
  const f = fixture(t);
  assert.deepEqual(models(f.home), [{model:first,effort:'max'},{model:second}]);
  fs.writeFileSync(path.join(f.home,'config.toml'), 'profile="dev"\nmodel_catalog_json="missing"\n[profiles.dev]\nmodel_catalog_json="magpie-models.json"');
  assert.equal(models(f.home).length,2);
  await f.prompt('root','/swarm one','plan',{permission_mode:'plan'});
  await assert.rejects(f.add(),/执行模式/);
  await f.prompt();
  await assert.rejects(f.add({model:'provider/gpt'}),/不可用/);
  assert.equal(f.creates.length,0);
  await f.add({n:2});
  assert.equal(f.creates.length,2);
  assert.deepEqual(f.starts[0].opts,{model:first,effort:'max',sandboxPolicy:{type:'readOnly'},approvalPolicy:'on-request'});
  assert.equal(f.creates[0].opts.cwd,f.cwd);
  assert.equal(f.snap('worker-2').me,'fix-2');
  await assert.rejects(f.call('worker-1','swarm',{action:'add', name:'nested',brief:'x'}),/队长/);
  assert.equal((await f.patch('worker-1','','multi_agent_v1__spawn_agent')).hookSpecificOutput.permissionDecision,'deny');
});
test('briefs, named groups, backticks, case and busy workers', async t => {
  const f = fixture(t);
  await f.prompt();
  await f.add({tasks:['a','b']});
  for (const i of [1,2]) {
    assert.equal(f.snap().members[i].last_read_seq,2);
    await f.post('worker-'+i,'noted');
    await f.finish('worker-'+i,'turn-'+i);
  }
  await f.add({name:'doc', brief:'notify @fix'});
  assert.equal(f.starts.length,3);
  assert.deepEqual((await f.post('root','say \x60@fix\x60 or\n\x60\x60\x60\n@all\n\x60\x60\x60 me@fix.dev')).woke,[]);
  const posted = await f.post('root','@FIX go @missing');
  assert.deepEqual(posted.woke,['fix-1','fix-2']);
  assert.equal(posted.warnings.length,1);
  assert.ok(!f.starts.at(-1).text.includes('missing'));
  assert.deepEqual((await f.post('root','@all again')).woke,[]);
  assert.equal(f.starts.length,5);
});
test('busy coordinator gets exactly one follow-up after its own turn ends, stale event ignored', async t => {
  const f = fixture(t);
  await f.prompt(); await f.add();
  await f.post('worker-1','@coordinator [done] ok');
  await f.finish('worker-1','turn-1');
  assert.equal(f.starts.length,1);
  await f.finish('root','root-1');
  assert.equal(f.starts[1].id,'root');
  await f.finish('root','root-1');
  assert.equal(f.snap().members[0].turn,'turn-2');
  const result = await f.call('root','read_board');
  assert.deepEqual(result.posts.map((p:any)=>p.seq),[2]);
  await f.post('root','[done]');
  await f.finish('root','turn-2');
  assert.equal(f.starts.length,2);
  assert.equal(f.snap().finished,true);
});
test('sleep checks once per head, exact reads preserve bookmark, skip cannot bury a mention', async t => {
  const f = fixture(t);
  await f.prompt(); await f.add();
  await f.post('root','@fix please check');
  const id = 'worker-1';
  assert.match(await f.call(id,'swarm_wait'),/read_board/);
  assert.match(await f.call(id,'swarm_wait'),/待命/);
  await f.call(id,'read_board',{seqs:[2]});
  assert.equal((await f.call(id,'read_board',{since:2})).missed,2);
  assert.equal(f.snap().members[1].last_read_seq,1);
  assert.equal((await f.call(id,'read_board')).posts.length,1);
  await f.call(id,'swarm_wait',{mentions_only:false});
  await f.finish(id,'turn-1');
  assert.deepEqual((await f.post('root','update')).woke,['fix']);
});
test('input bounds and long messages are paged, UTF-8 limit is in bytes', () => {
  const b = new Board('id','/','x'), lead = b.members.get('coordinator');
  for (const bad of [{name:'user'},{name:'coordinator-x'},{name:'all'},{name:'bad name'}, {n:601},{n:1.5},{tasks:['x'],n:1},{tasks:['']}])
    assert.throws(()=>assignments(b,{brief:'x',name:'fix',...bad}));
  const w = member('test','w'); b.add(lead,[{worker:w,text:'@test test'}]);
  assert.equal(assignments(b,{name:'fix',n:9,brief:'x'}).length,9);
  assert.throws(()=>assignments(b,{name:'fix',n:600,brief:'x'}));
  for (const bad of ['','@name x','@<foo>', '@mention','汉'.repeat(22000)]) assert.throws(()=>b.post(lead,bad));
  b.post(lead,'汉'.repeat(21000)); b.post(lead,'hi');
  assert.equal(b.read(w).more,true); assert.equal(b.read(w).posts[0].text,'hi');
});
test('kill ends permanently, idle model swap and failed wake handling', async t => {
  const f = fixture(t); await f.prompt(); await f.add();
  const change = () => f.call('root','swarm',{action:'model',name:'fix',model:second});
  await assert.rejects(change(),/待命/);
  await f.finish('worker-1','turn-1','quota 429');
  assert.equal(f.snap().members[1].failure,'quota 429');
  assert.equal(f.starts.length,1);
  await change();
  assert.deepEqual(f.starts[1].opts,{model:second,sandboxPolicy:{type:'readOnly'},approvalPolicy:'on-request'});
  await f.call('root','swarm',{action:'kill',name:'fix'});
  await assert.rejects(f.add(),/复用/);
  await assert.rejects(f.post('worker-1','hi'),/已结束/);
  assert.deepEqual(f.interrupts,[{id:'worker-1',turn:'turn-2'}]);
  assert.match((await f.post('root','@fix')).warnings[0],/已结束/);
});
test('locks are atomic for multi-file patches and released on completion', async t => {
  const f = fixture(t); await f.prompt(); await f.add({n:2});
  assert.equal(await f.patch('worker-1','*** Update File: a.txt'),null);
  assert.match((await f.patch('worker-2','*** Add File: b.txt\n*** Delete File: ./a.txt')).hookSpecificOutput.permissionDecisionReason,/fix-1/);
  assert.equal(await f.patch('root','*** Update File: b.txt'),null);
  await f.finish('worker-1','turn-1');
  assert.equal(await f.patch('root','*** Update File: a.txt'),null);
});
test('stop, restore from a partial tail, restart with no automatic spending, user resumes once', async t => {
  const f = fixture(t); await f.prompt(); await f.add();
  await f.control('stop');
  assert.equal(f.interrupts.length,2);
  await assert.rejects(f.post('worker-1','@all'),/暂停/);
  const file = path.join(f.home,'boards/root/board.jsonl');
  fs.appendFileSync(file,'{"seq":');
  f.reload(); assert.equal(f.snap().paused,true);
  await f.control('resume'); await tick();
  assert.equal(f.starts.length,3);
  await f.post('root','more'); f.reload();
  assert.equal(f.snap().head,2); assert.equal(f.snap().paused,true);
  assert.equal(f.starts.length,3);
});
test('a failed worker still triggers one stall notification per head', async t => {
  const f = fixture(t); await f.prompt(); await f.add();
  await f.finish('root','root-1');
  await f.finish('worker-1','turn-1','execution failed');
  assert.match(f.starts[1].text,/execution failed/);
  await f.finish('root','turn-2');
  assert.equal(f.starts.length,2);
});
test('ordinary unposted endings stay visible in status without waking the coordinator', async t => {
  const f=fixture(t);await f.prompt();await f.add();await f.finish('root','root-1');
  await f.finish('worker-1','turn-1',undefined,'blocked');
  assert.equal(f.snap().members[1].state,'waiting');
  assert.ok(f.snap().members[1].unposted);
  assert.equal(f.starts.length,1);
  assert.deepEqual((await f.post('root','@fix go')).woke,['fix']);
});
test('a peer handoff does not wake a sleeping coordinator just because the board has unread entries',async t=>{
  const f=fixture(t);await f.prompt();await f.add({n:2});await f.finish('root','root-1');
  await f.finish('worker-2','turn-2',undefined,'[[swarm_wait]]');
  await f.post('worker-1','@fix-2 review');await f.finish('worker-1','turn-1');
  await f.call('worker-2','read_board');await f.finish('worker-2','turn-3',undefined,'[[swarm_wait]]');
  assert.deepEqual(f.starts.map(s=>s.id),['worker-1','worker-2','worker-2']);
  assert.equal(f.snap().members[0].unread,1);
  assert.deepEqual((await f.post('worker-2','@coordinator report')).woke,['coordinator']);
});
test('a matching completed event parks immediately without waiting for a history read, stale notifications cannot park the next turn',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  const id='worker-1',turn='turn-1';
  const list=f.host.sessionQuery.listEvents;
  let reads=0;
  f.host.sessionQuery.listEvents=async key=>{reads++;return list(key)};
  const complete={id,turn,status:'completed',lastMessage:'[[swarm_wait:any]]'};
  await f.signal({...complete,turn:'other'});
  assert.equal(f.snap().members[1].state,'working');
  await f.signal(complete);
  assert.equal(reads,0);
  assert.equal(f.snap().members[1].wake_mode,'anything');
  assert.deepEqual((await f.post('root','news')).woke,['fix']);
  await f.signal(complete);
  assert.equal(f.snap().members[1].turn,'turn-2');
  assert.equal(f.starts.length,2);
});
test('desktop forwards only terminal answers, not progress text, and accepts the completed session event',async t=>{
  const handlers:any={}, signals:any[]=[];
  const ctx={on:(n:string,h:any)=>handlers[n]=h,intercept(){},registerComposerAction(){},registerSidePanel(){},
    backend:{on:(n:string,h:any)=>handlers[n]=h,call:async (n:string,p:any)=>{if(n==='signal')signals.push(p)}}};
  new Function('codexPlus',fs.readFileSync(new URL('main.js',base),'utf8'))({extension:(run:any)=>run(ctx)});
  handlers.changed({ids:['worker']});
  const done=(phase:string)=>handlers['codex/turn/completed']({threadId:'worker',turn:{id:'t',status:'completed',
    items:[{type:'agentMessage',phase,text:'[[swarm_wait:any]]'}]}});
  done('commentary');done('final_answer');
  handlers['session/event']({type:'turn/complete',data:{turn:'t',lastMessage:'[[swarm_wait]]'}},{sessionId:'worker'});
  assert.equal(signals[0].lastMessage,undefined);
  assert.equal(signals[1].lastMessage,'[[swarm_wait:any]]');
  assert.equal(signals[2].lastMessage,'[[swarm_wait]]');
  assert.equal(signals[2].status,'completed');
  handlers['session/event']({type:'turn/complete',data:{turn:'t',lastMessage:'private answer'}},{sessionId:'worker'});
  assert.equal(signals[3].lastMessage,'');
});
test('live progress postpones history polling, quiet turns still reconcile and sleeping turns perform no reads',async t=>{
  const f=fixture(t);
  t.mock.timers.enable({apis:['setTimeout']});
  f.host.interval=2000;
  const reads:string[]=[];
  const list=f.host.sessionQuery.listEvents;
  f.host.sessionQuery.listEvents=async id=>{reads.push(id);return list(id)};
  f.reload();await f.prompt();await f.add();
  await f.signal({id:'root',turn:'root-1',status:'completed'});
  const id='worker-1',turn='turn-1';
  t.mock.timers.tick(1500);
  await f.signal({id,turn,activity:'read_board'});
  t.mock.timers.tick(1000);await tick();
  assert.deepEqual(reads,[]);
  f.events.set(id,{type:'turn/complete',data:{turn,lastMessage:''}});
  t.mock.timers.tick(1100);await tick();
  assert.deepEqual(reads,[id]);
  assert.equal(f.snap().members[1].state,'waiting');
  t.mock.timers.tick(10000);await tick();
  assert.deepEqual(reads,[id]);
});
test('a completed signal supersedes a stale in-flight history read and delivers one pending mention',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  const id='worker-1',turn='turn-1';
  await f.post('root','@fix new');
  const read=Promise.withResolvers<any[]>();
  const list=f.host.sessionQuery.listEvents;
  f.host.sessionQuery.listEvents=()=>read.promise;
  const pending=f.signal({id,turn,settle:true});
  f.host.sessionQuery.listEvents=list;
  await f.signal({id,turn,status:'completed',lastMessage:''});
  await tick();
  read.resolve([{type:'turn/complete',data:{turn}}]);await pending;await tick();
  assert.equal(f.snap().members[1].turn,'turn-2');
  assert.equal(f.starts.length,2);
  assert.match(f.starts[1].text,/#2 /);
});
test('share copies local edits to real sibling worktrees and kill preserves work', async t => {
  const f = fixture(t);
  const git = (...args:string[]) => execFileSync('git',['-C',f.cwd,...args],{stdio:'pipe'});
  git('init');
  fs.writeFileSync(path.join(f.cwd,'dirty'),'committed');
  fs.writeFileSync(path.join(f.cwd,'.gitignore'),'ignored\n');
  git('add','.'); git('-c','user.name=test','-c','user.email=test@example.org','commit','--allow-empty','-m','fixture');
  fs.writeFileSync(path.join(f.cwd,'dirty'),'staged');
  git('add','dirty');
  fs.writeFileSync(path.join(f.cwd,'dirty'),'local');
  const index=fs.readFileSync(path.join(f.cwd,'.git/index'));
  fs.writeFileSync(path.join(f.cwd,'ignored'),'secret');
  fs.writeFileSync(path.join(f.cwd,'untracked'),'x');
  await f.prompt('root','/swarm test','root-1',{sandbox_policy:{type:'workspaceWrite'}});
  const result = await f.add({workspace:'share', n:2});
  const dirs = result.workers.map((w:any)=>w.workspace);
  assert.equal(new Set(dirs).size,2);
  assert.equal(fs.readFileSync(path.join(dirs[0],'untracked'),'utf8'),'x');
  assert.equal(fs.readFileSync(path.join(dirs[1],'dirty'),'utf8'),'local');
  assert.deepEqual(fs.readFileSync(path.join(f.cwd,'.git/index')),index);
  assert.equal(git('-C',dirs[1],'show',':dirty').toString(),'staged');
  assert.equal(fs.existsSync(path.join(dirs[1],'ignored')),false);
  assert.equal(f.creates.some(c=>c.opts.cwd===dirs[0]),true);
  fs.writeFileSync(path.join(dirs[0],'keep'),'change');
  await f.call('root','swarm',{action:'kill',name:'fix-1'});
  assert.ok(fs.existsSync(path.join(dirs[0],'keep')));
});

test('一次点名只唤醒一次，未读旧点名不能反复消耗额度', async t => {
  const f = fixture(t); await f.prompt(); await f.add();
  await f.post('worker-1','ready'); await f.finish('worker-1','turn-1');
  await f.post('root','@fix check');
  await f.post('worker-1','ok'); await f.finish('worker-1','turn-2');
  assert.equal(f.starts.length,2);
  assert.equal(f.snap().members[1].unread,1);
  assert.deepEqual((await f.post('root','@fix next')).woke,['fix']);
});

test('暂停进行中不能抢先恢复，失败的中断可以重试且保留原轮次', async t => {
  const f = fixture(t); await f.prompt(); await f.add();
  const stopped = Promise.withResolvers<void>();
  const interrupt = f.host.sessions.interrupt;
  f.host.sessions.interrupt = async (id,turn) => id === 'root' ? interrupt(id,turn) : stopped.promise;
  const stopping = f.control('stop');
  await assert.rejects(f.control('resume'),/停止/);
  stopped.reject(Error('timeout'));
  await assert.rejects(stopping,/未能中断/);
  assert.equal(f.snap().members[1].turn,'turn-1');
  await assert.rejects(f.control('resume'),/中断/);
  f.host.sessions.interrupt = interrupt;
  await f.control('stop'); await f.control('resume'); await tick();
  assert.deepEqual(f.interrupts,[{id:'root',turn:'root-1'},{id:'worker-1',turn:'turn-1'}]);
  assert.equal(f.starts.length,3);
});

test('结束工人失败时保留文件锁，重试成功再释放', async t => {
  const f = fixture(t); await f.prompt(); await f.add();
  const edit = '*** Update File: x';
  await f.patch('worker-1',edit);
  const interrupt = f.host.sessions.interrupt;
  f.host.sessions.interrupt = async () => { throw Error('timeout'); };
  const kill = () => f.call('root','swarm',{action:'kill',name:'fix'});
  await assert.rejects(kill(), /timeout/);
  assert.equal(f.snap().members[1].killed,false);
  assert.ok(await f.patch('root',edit));
  f.host.sessions.interrupt = interrupt;
  await kill(); assert.equal(await f.patch('root',edit),null);
});

test('同组不能绑定重复或无效的会话 ID，保留成功创建的成员', async t => {
  const f = fixture(t); await f.prompt();
  const ids = ['worker-1','worker-1','invalid:id'];
  f.host.sessions.create = async () => ({thread:{id:ids.shift()!}});
  const result = await f.add({n:3});
  assert.equal(result.errors.length,2); assert.equal(f.starts.length,1);
  assert.equal(f.snap('worker-1').me,'fix-1');
});

test('切换到计划模式后，发帖或更换模型均不会启动工人', async t => {
  const f = fixture(t); await f.prompt(); await f.add();
  await f.finish('worker-1','turn-1','quota');
  await f.prompt('root','plan','root-2',{collaboration_mode:{mode:'plan'}});
  await assert.rejects(f.call('root','swarm',{action:'model',name:'fix',model:second}), /执行模式/);
  await assert.rejects(f.post('root','@fix run'),/执行模式/);
  assert.equal(f.starts.length,1);
});

test('等所有新帖时，先补读再结束也保留唤醒方式',async t => {
  const f = fixture(t); await f.prompt(); await f.add();
  await f.post('root','update');
  assert.match(await f.call('worker-1','swarm_wait',{mentions_only:false}),/read_board/);
  await f.call('worker-1','read_board');
  await f.finish('worker-1','turn-1');
  assert.deepEqual((await f.post('root','next')).woke,['fix']);
});

test('指定序号不移动游标，限制超大查询和空数组', () => {
  const b = new Board('id','/','test'), lead = b.members.get('coordinator');
  const w = member('test','w'); b.add(lead,[{worker:w,text:'@test test'}]);
  b.post(lead,'@test new');
  for (const bad of [{seqs:[]},{seqs:[0]},{seqs:'2'},{seqs:Array(201).fill(1)},{limit:0},{limit:201}]) assert.throws(()=>b.read(w,bad));
  assert.equal(w.last_read_seq,1);
  assert.deepEqual(b.read(w,{seqs:[2,2,1]}).posts.map((p:any)=>p.seq),[1,2]);
  assert.equal(w.last_read_seq,1);
});

test('恢复中断写入后可以再次重启，已损坏的完整记录不能被静默跳过', async t => {
  const f = fixture(t); await f.prompt(); await f.post('root','one');
  const file = path.join(f.home,'boards/root/board.jsonl');
  fs.appendFileSync(file,'{"seq":'); f.reload();
  await f.control('resume'); await tick(); await f.post('root','two');
  f.reload(); assert.deepEqual(f.snap().posts.map((p:any)=>p.text),['one','two']);
  const damaged = fs.readFileSync(file,'utf8').replace('"one"','!');
  fs.writeFileSync(file,damaged); f.reload();
  assert.throws(()=>f.snap(),/留言/);
  assert.equal(fs.readFileSync(file,'utf8'),damaged);
});

test('启动过程中要求暂停，拿到轮次后只中断一次', async t => {
  const f = fixture(t); await f.prompt();
  const launch = Promise.withResolvers<{id:string}>();
  f.host.sessions.startTurn = async () => launch.promise;
  await f.add(); const stop = f.control('stop');
  launch.resolve({id:'delayed'}); await stop;
  assert.deepEqual(f.interrupts,[{id:'root',turn:'root-1'},{id:'worker-1',turn:'delayed'}]);
  assert.equal(f.snap().retryStop,false);
});

test('后台重启后旧工人不会被普通留言自动唤醒', async t => {
  const f = fixture(t); await f.prompt(); await f.add(); f.reload();
  assert.equal(f.snap().paused,true);
  await assert.rejects(f.post('root','@fix work'),/暂停/);
  assert.equal(f.starts.length,1);
});

test('本轮主动取消后，其他会话新留言不会自动重启它', async t => {
  const f = fixture(t); await f.prompt(); await f.add();
  await f.finish('worker-1','turn-1','interrupted');
  assert.deepEqual((await f.post('root','@fix work')).woke,[]);
  assert.equal(f.starts.length,1);
});

test('队长完成后，迟到的点名和普通对话不会重新启动蜂群', async t => {
  const f = fixture(t); await f.prompt(); await f.add();
  await f.post('root','[done] shipped'); await f.finish('root','root-1');
  assert.deepEqual((await f.post('worker-1','@coordinator late')).woke,[]);
  await f.finish('worker-1','turn-1');
  assert.equal(await f.prompt('root','ordinary question','root-2'),null);
  assert.equal(f.starts.length,1);
  await assert.rejects(f.add({name:'new'}),/swarm/);
  assert.match((await f.prompt('root','/swarm more','root-3')).hookSpecificOutput.additionalContext,/coordinator/);
  await f.add({name:'new'});
  assert.equal(f.starts.length,2);
});

test('切换到计划模式时，创建中的成员不会开工', async t => {
  const f = fixture(t); await f.prompt();
  const start = Promise.withResolvers<{thread:{id:string}}>();
  f.host.sessions.create = async () => start.promise;
  const adding = f.add(); await tick();
  await f.prompt('root','plan','root-2',{permission_mode:'plan'});
  start.resolve({thread:{id:'worker-1'}}); await adding;
  assert.equal(f.starts.length,0);
  assert.equal(f.snap().members[1].cut_off,true);
});

test('坏模型条目不会屏蔽有效模型，重复模型仅列一次', t => {
  const f = fixture(t);
  fs.writeFileSync(path.join(f.home,'magpie-models.json'),JSON.stringify({models:[{slug:42},...catalog.models,{slug:second}]}));
  assert.deepEqual(models(f.home),[{model:first,effort:'max'},{model:second}]);
});

test('无效的成员名和与已有组重名的成员不会占用会话',async t => {
  const f = fixture(t); await f.prompt();
  for (const name of ['name','mention',123]) await assert.rejects(f.add({name}));
  await f.add({n:2});
  await assert.rejects(f.add(),/组名/);
  assert.equal(f.creates.length,2);
});

test('查询已读或指定留言不触发重复保存和面板刷新',async t=>{
  const f = fixture(t);
  let changes = 0;
  f.host.emit = () => { changes++; }; f.reload();
  await f.prompt(); await f.add(); await f.post('root','update');
  const before = changes;
  await f.call('worker-1','read_board',{seqs:[2]});
  assert.equal(changes,before);
  await f.call('worker-1','read_board');
  assert.equal(changes,before+1);
  await f.call('worker-1','read_board');
  assert.equal(changes,before+1);
});

test('同一轮派工只用已验证的模型，同批启动后再次唤醒重查目录',async t=>{
  const f = fixture(t); await f.prompt(); await f.add({n:2});
  await f.post('worker-1','done'); await f.finish('worker-1','turn-1');
  fs.writeFileSync(path.join(f.home,'magpie-models.json'),JSON.stringify({models:[{slug:second}]}));
  await f.post('root','@fix-1 next');
  assert.equal(f.starts.length,2);
  assert.match(f.snap().members[1].failure,/模型不可用/);
});

const inspectTeam = [{name:'inspector',role:'检查工',brief:'Inspect and report to @writer'}, {name:'writer',role:'记录工',brief:'Record findings'}];
test('API 5 · draft survives reload and only a reviewed roster launches. Inspector wakes writer who wakes lead',async t=>{
  const f = fixture(t,{confirmBeforeLaunch:true});
  await f.prompt();
  const draft = await f.call('root','swarm',{action:'propose',title:'inspect',workers:inspectTeam});
  assert.equal(draft.status,'pending');
  assert.equal(f.snap().head,0);
  assert.equal(f.creates.length,0);
  await f.finish('root','root-1');
  f.reload();
  const {key,workers} = f.snap().draft;
  await assert.rejects(f.control('launch',{key:'old'}),/名单/);
  await assert.rejects(f.control('launch',{key,workers:[...workers,workers[0]]}),/重复/);
  await assert.rejects(f.control('launch',{key,workers:[{...workers[0],model:'provider/gpt'}]}),/不可用/);
  assert.equal(f.creates.length,0);
  workers[1].model=second;
  await f.control('launch',{key,workers}); await tick();
  await assert.rejects(f.control('launch',{key}),/名单/);
  assert.deepEqual(f.starts.map(s=>s.opts.model),[first,second]);
  assert.equal(f.creates[0].opts.config['features.multi_agent'],false);
  assert.equal(f.creates[1].opts.config['mcp_servers.codex_plus_extensions.enabled'],true);
  assert.equal(f.snap().draft,undefined);
  await f.post('worker-2','waiting for results');await f.call('worker-2','swarm_wait',{since:3});await f.finish('worker-2','turn-2');
  assert.equal(f.starts.length,2);
  assert.deepEqual((await f.post('worker-1','@writer [done] tests passed')).woke,['writer']);
  await f.finish('worker-1','turn-1');
  assert.equal(f.starts[2].id,'worker-2');
  assert.match(f.starts[2].text,/#4/);
  assert.equal((await f.call('worker-2','read_board')).posts[0].text,'@writer [done] tests passed');
  assert.deepEqual((await f.post('worker-2','@coordinator [done] recorded')).woke,['coordinator']);
  await f.finish('worker-2','turn-3');
  assert.equal(f.starts[3].id,'root');
  await f.call('root','read_board');
  await f.post('root','[done]');await f.finish('root','turn-4');
  assert.equal(f.snap().finished,true);
  assert.equal(f.starts.length,4);
  assert.equal(f.interrupts.length,0);
});
test('API 5 · no add bypass, revision deferred until idle, revised draft invalidates old key',async t=>{
  const f=fixture(t,{confirmBeforeLaunch:true});await f.prompt();
  assert.equal((await f.add()).status,'pending');
  const key=f.snap().draft.key;
  await f.control('revise',{key,text:'use two workers'});
  assert.equal(f.starts.length,0);
  await f.finish('root','root-1');
  assert.match(f.starts[0].text,/use two workers/);
  await f.call('root','swarm',{action:'propose',workers:inspectTeam});
  await assert.rejects(f.control('launch',{key}),/名单/);
  assert.equal(f.creates.length,0);
  assert.equal(f.snap().draft.workers.length,2);
});
test('API 5 · optional support agents, bounded stall alerts, narrator cursor and quiet updates',async t=>{
  const f=fixture(t,{confirmBeforeLaunch:true});await f.prompt();
  await assert.rejects(f.add({name:'monitor'}),/用户/);
  await f.add();
  const {key,workers}=f.snap().draft;
  await f.control('launch',{key,workers:[...workers,{name:'monitor'},{name:'narrator'}]});await tick();
  await f.finish('root','root-1');
  const monitor='worker-2', narrator='worker-3';
  const overview=(id:string,seq:number)=>f.call(id,'swarm',{action:'overview',headline:'summary',as_of_seq:seq});
  await assert.rejects(overview(monitor,3),/解说员/);
  await assert.rejects(overview(narrator,4),/已读/);
  await assert.rejects(f.post(narrator,'@all news'),/解说员/);
  await assert.rejects(f.post(monitor,'@fix [stall] stuck #1'),/停滞/);
  await overview(narrator,3);
  const file=path.join(f.home,'boards/root/view.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),{headline:'summary',as_of_seq:3});
  assert.equal(f.snap().head,3);
  await f.finish(monitor,'turn-2');await f.finish(narrator,'turn-3');
  f.check();assert.equal(f.starts.length,3);
  await f.finish('worker-1','turn-1');
  assert.equal(f.starts.length,3);
  f.check();await tick();
  assert.equal(f.starts.at(-1).id,monitor);
  await assert.rejects(f.post(monitor,'@all [stall] see #1'),/停滞/);
  await assert.rejects(f.post(monitor,'@fix [stall] see #999'),/停滞/);
  assert.deepEqual((await f.post(monitor,'@fix [stall] check #1')).woke,['fix','narrator']);
  await assert.rejects(f.post(monitor,'@fix [stall] check #1'),/停滞/);
  assert.equal((await f.call(narrator,'read_board',{status:true})).overview.headline,'summary');
  await assert.rejects(overview(narrator,4),/已读/);
  await f.call(narrator,'read_board');await overview(narrator,4);
  assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).as_of_seq,4);
  assert.equal(f.snap().head,4);
  await f.finish(monitor,'turn-4');await f.finish('worker-1','turn-5');await f.finish(narrator,'turn-6');
  for(let i=0;i<15;i++){
    const len = f.starts.length; f.check();await tick();
    if(f.starts.length>len) await f.finish(monitor,f.starts.at(-1).turn);
  }
  assert.equal(f.starts.filter(s=>s.id===monitor).length,4);
  await f.post('root','[done]');
  await f.prompt('root','/swarm follow-up','root-next');
  assert.equal(fs.existsSync(file),false);
});
test('user board posts, targeted pause and resume, stopped users never become @all',async t=>{
  const f=fixture(t);await f.prompt();await f.add({n:2});
  await f.control('stop',{name:'fix-1'});
  await f.post('worker-2','ready');await f.finish('worker-2','turn-2');
  await assert.rejects(f.control('post',{text:'@missing do it'}),/不在/);
  assert.deepEqual((await f.control('post',{text:'new task'})).woke,['fix-2']);
  assert.equal(f.snap().posts.at(-1).agent,'user');
  assert.equal(f.snap().posts.at(-1).text,'@all new task');
  await f.control('resume',{name:'fix-1'});await tick();
  assert.equal(f.starts.at(-1).id,'worker-1');
  f.reload();assert.equal(f.snap().head,4);
});
test('paused targets are reported, only user input resumes one and a global pause still wins',async t=>{
  const f=fixture(t);await f.prompt();await f.add({n:2});
  for(const name of ['fix-1','fix-2']) await f.control('stop',{name});
  const result=await f.post('root','@fix new task');
  assert.deepEqual(result.woke,[]);
  assert.match(result.warnings.join(' '),/@fix-1.*暂停.*@fix-2/);
  await f.prompt('worker-1','[swarm] notice','fake');
  assert.equal(f.snap().members[1].held,true);
  await assert.rejects(f.control('direct',{name:'fix-1',text:' '}),/空/);
  assert.equal(f.snap().members[1].held,true);
  await f.control('direct',{name:'fix-1',text:'private'});await tick();
  assert.equal(f.starts.at(-1).text,'private');
  assert.equal(f.snap().members[1].held,false);
  assert.equal(f.snap().members[2].held,true);
  await f.prompt('worker-2','hello','user-turn');
  assert.equal(f.snap().members[2].held,false);
  assert.equal(f.snap().members[2].turn,'user-turn');
  await f.control('stop');
  await assert.rejects(f.control('direct',{name:'fix-1',text:'more'}),/不可用/);
  await f.prompt('worker-2','hello','other-turn');
  assert.equal(f.snap().held,true);
});
test('desktop support suggestions use enabled skills in this project only and remain removable',async t=>{
  const f=fixture(t,{confirmBeforeLaunch:true});
  const send=new Function(fs.readFileSync(new URL('desktop.js',base),'utf8')+'\nreturn swarmSendTurn')();
  const monitor={name:'swarm_monitor',enabled:true,scope:'user'};
  const narrator={name:'swarm_narrator',enabled:true,scope:'user'};
  let calls=0;
  const client={async sendRequest(method:string,params:any){
    assert.equal(method,'skills/list');assert.deepEqual(params.cwds,[f.cwd]);calls++;
    return {data:[{cwd:'/other',skills:[narrator]},{cwd:f.cwd,skills:[
      monitor,monitor,{...narrator,enabled:false},{...monitor,name:'swarm_helper'}]}]};
  }};
  f.host.emit=async (type?:string,{key}:any={})=>{
    if(type!=='deliver')return;
    const job=f.claim(key);
    const result=job.kind==='support'?await send(client,job):{id:job.kind==='create'?'worker':'turn'};
    f.delivered({key,result});
  };
  f.reload();f.desktop();await f.prompt();
  await assert.rejects(f.add({name:'narrator'}),/用户/);
  await f.add();await f.add({name:'editor'});
  const {key,workers}=f.snap().draft;
  assert.equal(calls,1);
  assert.deepEqual(workers.filter((w:any)=>w.support).map((w:any)=>w.name),['monitor']);
  await f.control('launch',{key,workers:workers.slice(0,1)});await tick();
  assert.equal(f.snap().members.length,2);
  assert.equal(f.snap().members[1].name,'fix');
  const repoSkill={sendRequest:async()=>({data:[{cwd:f.cwd,skills:[{...narrator,scope:'repo'}]}]})};
  const discover=(review:boolean)=>send(repoSkill,{kind:'support',params:{cwd:f.cwd,review}});
  assert.deepEqual(await discover(false),[]);
  assert.deepEqual(await discover(true),['swarm_narrator']);
});
test('trusted identity, enrollment without submit hook, standard tool_input.command and native agent guard',async t=>{
  const f=fixture(t);const q:any=f.host.sessionQuery;
  q.filterSessions=async({id}:any)=>[{id,cwd:f.cwd}];
  let turn='stale';
  q.listEvents=async()=>[{type:'turn/start',data:{turn:'one'}},{type:'user/message',data:{turn,text:'/swarm task'}}];
  await assert.rejects(f.add(),/用户/);
  turn='one';await f.add();
  assert.deepEqual((await f.call('root','swarm',{action:'models',all:true})).models,[first,second]);
  for(const name of ['spawn_agent','multi_agent_v1__spawn_agent','wait_agent','mcp__tools__send_input']) {
    assert.equal((await f.patch('root','',name)).hookSpecificOutput.permissionDecision,'deny');
    assert.equal(await f.patch('other','',name),null);
  }
  const {claim}=await load('backend/workers.mjs');
  const b=new Board('id',f.cwd,'sample'); const u=member('writer','xx');
  claim(b,u,{command:'*** Update File: a.txt'});
  assert.match(claim(b,b.members.get('coordinator'),{command:'*** Delete File: a.txt'}),/writer/);
});
const approvals = ['post_message','read_board','swarm','swarm_wait'].map(
  name=>'mcp_servers.codex_plus_extensions.tools.swarm__'+name+'.approval_mode'
);
test('default team starts without review and only four Swarm tools get native approval',async t=>{
  assert.equal(manifest.config.confirmBeforeLaunch.default,false);
  const f=fixture(t);await f.prompt();await f.add();
  assert.equal(f.snap().draft,undefined);
  assert.equal(f.starts.length,1);
  const opts=f.creates[0].opts;
  assert.equal(opts.sandbox,'read-only');
  assert.equal(opts.approvalPolicy,'on-request');
  assert.deepEqual(Object.keys(opts.config).filter(k=>opts.config[k]==='approve').sort(),approvals);
  assert.deepEqual(opts.config,f.threadConfig());
  assert.equal(opts.config['mcp_servers.codex_plus_extensions.default_tools_approval_mode'],undefined);
});
test('worker resumes carry the same four per-tool approvals without changing the leader policy',async t=>{
  const f=fixture(t);
  const jobs:any[]=[];
  f.host.emit=(type?:string,{key}:any={})=>{
    if(type!=='deliver')return;
    const job=f.claim(key); jobs.push(job);
    const result=job.kind==='support'?[]:{id:job.kind==='create'?'child':'t'+jobs.length};
    f.delivered({key,result});
  };
  f.reload();f.desktop();
  await f.prompt('root','/swarm inspect','r1',{sandbox_policy:{type:'readOnly'},approval_policy:'never'});
  await f.add();
  const task=jobs.find(j=>j.kind==='delegation');
  assert.deepEqual(task.params.sandboxPolicy,{type:'readOnly'});
  assert.equal(task.params.approvalPolicy,'never');
  assert.deepEqual(task.resume.config,f.threadConfig());
  await f.finish('child',f.snap().members[1].turn);
  await f.post('root','@fix inspect again');
  const wake=jobs.at(-1);
  assert.equal(wake.kind,'automation');
  assert.deepEqual(wake.resume.config,task.resume.config);
  assert.deepEqual(wake.params,task.params);
});
test('a large model-requested roster keeps the batch review limit',async t=>{
  const f=fixture(t);await f.prompt();
  assert.equal((await f.add({n:9})).status,'pending');
  assert.equal(f.creates.length,0);
});
test('Codex new conversation scopes enabled tools and suppresses native dispatch without rewriting normal traffic',async t=>{
  const f=fixture(t);
  const manifestRoot=new URL('../extensions/swarm/',import.meta.url);
  const source=fs.readFileSync(new URL('main.js',manifestRoot),'utf8');
  const hooks:any={};
  const ctx={on:(n:string,h:any)=>hooks[n]=h,intercept:(n:string,h:any)=>hooks[n]=h,
    registerComposerAction(){},registerSidePanel(){},backend:{on(){},call:async (name:string,{id}:any)=>name==='threadConfig'?f.threadConfig():f.access(id)}};
  new Function('codexPlus',source)({extension:(run:any)=>run(ctx)});
  const params={input:[{type:'text',text:'/swarm inspect'}],config:{keep:42},developerInstructions:'keep'};
  const req=(p:any)=>hooks['codex/request']({method:'turn/start',params:p},(v:any)=>v.params);
  const started=await req(params);
  assert.equal(started.config['features.multi_agent'],false);
  assert.equal(started.config['mcp_servers.codex_plus_extensions.enabled'],true);
  assert.equal(started.config.keep,42);
  assert.deepEqual(Object.keys(started.config).filter(k=>started.config[k]==='approve').sort(),approvals);
  assert.ok(started.developerInstructions.startsWith('keep'));
  assert.equal((await req(started)).developerInstructions,started.developerInstructions);
  const explicit=await req({...params,config:{[approvals[1]]:'prompt'},approvalPolicy:'never'});
  assert.equal(explicit.config[approvals[1]],'prompt');
  assert.equal(explicit.approvalPolicy,'never');
  for(const extra of [{hostId:'remote'},{threadId:'existing'},{collaborationMode:{mode:'plan'}}])
    assert.deepEqual((await req({...params,...extra})).config,{keep:42});
  for(const s of ['hello','test /swarm','/swarmish']){
    const normal={input:[{type:'text',text:s}]};assert.equal(await req(normal),normal);
  }
  const pre=(id:string)=>hooks['agent/pre-step']({conversationId:id,messages:[{role:'user',content:params.input}]},()=>true);
  assert.equal((await pre('')).kind,'reject');
  fs.writeFileSync(path.join(f.home,'config.toml'),'[mcp_servers.codex_plus_extensions]\ncommand="local"\nenabled = false\n');
  assert.equal(await pre(''),true);
  assert.equal((await pre('existing')).kind,'reject');
  assert.equal(f.access(),null);
});

test('direct work started while a member slept is not steered, and multiple mentions coalesce after it finishes', async t => {
  const f=fixture(t);
  await f.prompt(); await f.add();
  await f.post('worker-1','ready'); await f.finish('worker-1','turn-1');
  const read=f.host.sessionQuery.listEvents;
  f.host.sessionQuery.listEvents=async id=>id==='worker-1'?[{type:'turn/start',data:{turn:'user-turn'}}]:read(id);
  await f.post('root','@fix one'); await f.post('root','@fix two');
  assert.equal(f.starts.length,1);
  f.host.sessionQuery.listEvents=read;
  await f.finish('worker-1','user-turn');
  assert.equal(f.starts.length,2);
  assert.match(f.starts.at(-1).text,/#4 /);
  assert.deepEqual((await f.call('worker-1','read_board')).posts.map((p:any)=>p.seq),[3,4]);
});
test('no duplicate starts on simultaneous confirmation, waiting alone does not trigger a stall',async t=>{
  const f=fixture(t,{confirmBeforeLaunch:true});await f.prompt();await f.add();
  const {key}=f.snap().draft;
  const original=f.host.sessions.create;
  const gate=Promise.withResolvers<void>();
  f.host.sessions.create=async (input,opts)=>{await gate.promise;return original(input,opts)};
  const start=f.control('launch',{key});
  await assert.rejects(f.control('launch',{key}),/名单/);
  gate.resolve();await start;await tick();
  assert.equal(f.creates.length,1);
  await f.call('worker-1','swarm_wait',{since:1});
  await f.finish('root','root-1');await f.finish('worker-1','turn-1');
  assert.equal(f.starts.length,1);
});
test('an edited roster survives a failed model validation and only selected members are created',async t=>{
  const f=fixture(t,{confirmBeforeLaunch:true});await f.prompt();
  await f.call('root','swarm',{action:'propose',workers:inspectTeam});
  const {key,workers}=f.snap().draft;
  fs.writeFileSync(path.join(f.home,'magpie-models.json'),JSON.stringify({models:[{slug:second}]}));
  await assert.rejects(f.control('launch',{key}),/模型不可用/);
  assert.equal(f.snap().draft.key,key);
  await f.control('launch',{key,workers:[{...workers[1],model:second,brief:'edited'}]});
  await tick();
  assert.equal(f.snap().members.length,2);assert.equal(f.starts[0].opts.model,second);
  assert.equal(f.snap().posts[0].text,'@writer edited');
});
test('fork accepts only a named member and does not lose the worker instruction or permission scope',async t=>{
  const f=fixture(t);await f.prompt('root','/swarm test','root-1',{sandbox_policy:{type:'workspaceWrite'},approval_policy:'on-request'});
  await assert.rejects(f.add({fork:'unrelated'}),/来源/);
  let source;
  (f.host.sessions as any).fork=async (id:string,opts:any)=>{
    source=id;assert.equal(opts.sandbox,'workspace-write');assert.equal(opts.approvalPolicy,'on-request');
    assert.deepEqual(opts.config,f.threadConfig());
    assert.match(opts.developerInstructions,/@fix/);return {id:'child'};
  };
  await f.add({fork:'coordinator'});
  assert.equal(source,'root');assert.equal(f.starts[0].id,'child');
});
test('suspended worker resumes separately even after the coordinator and other workers are idle',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  await f.control('stop',{name:'fix'});
  await f.finish('root','root-1');
  assert.equal(f.snap().paused,false);
  assert.equal(f.snap().members[1].held,true);
  await f.control('resume',{name:'fix'});await tick();
  assert.equal(f.starts.length,2);assert.equal(f.starts[1].id,'worker-1');
});
test('暂停主控只中断队长，工人可以交稿，继续后只收一次报告',async t=>{
  const f=fixture(t);
  await f.prompt('root','/swarm review','root-1',{model:'lead-model',reasoning_effort:'high'});
  await f.add();
  assert.equal(f.snap().members[0].model,'lead-model');
  assert.equal(f.snap().members[0].effort,'high');
  assert.equal(f.starts[0].opts.model,first);
  await f.control('stop',{name:'coordinator'});
  assert.deepEqual(f.interrupts,[{id:'root',turn:'root-1'}]);
  assert.equal(f.snap().held,false);
  assert.deepEqual((await f.post('worker-1','@coordinator [done] verified')).woke,[]);
  await f.finish('worker-1','turn-1');
  assert.equal(f.starts.length,1);
  await f.control('resume',{name:'coordinator'});await tick();
  assert.equal(f.starts[1].id,'root');
  assert.equal((await f.call('root','read_board')).posts[0].seq,2);
  await f.finish('root','turn-2');
  assert.equal(f.starts.length,2);
  await f.control('stop');
  await assert.rejects(f.control('resume',{name:'coordinator'}),/主控/);
});
test('主控单独暂停时监工静默，恢复后一次唤醒补读两份报告',async t=>{
  const f=fixture(t,{confirmBeforeLaunch:true});await f.prompt();await f.add();
  const {key,workers}=f.snap().draft;
  await f.control('launch',{key,workers:[...workers,{name:'monitor'}]});await tick();
  await f.finish('root','root-1');await f.finish('worker-2','turn-2');
  await f.control('stop',{name:'coordinator'});
  await f.post('worker-1','@coordinator part 1');
  await f.post('worker-1','@coordinator part 2');
  await f.finish('worker-1','turn-1');
  for(let i=0;i<5;i++) f.check();
  await tick();assert.equal(f.starts.length,2);
  await f.control('resume',{name:'coordinator'});await tick();
  assert.equal(f.starts.length,3);assert.equal(f.starts.at(-1).id,'root');
  assert.deepEqual((await f.call('root','read_board')).posts.map((p:any)=>p.seq),[3,4]);
  await f.finish('root','turn-3');assert.equal(f.starts.length,3);
});
test('关系图逐帖计数，广播仍投递但不产生虚假关系，混合点名和双向边分开',async t=>{
  const source=fs.readFileSync(new URL('panel.js',base),'utf8');
  const graph=new Function(source+'\nreturn swarmGraphData')();
  const f=fixture(t);await f.prompt();await f.add({n:2});
  await f.post('root','@all hello');
  await f.post('root','@all @fix-2 @fix-2 check');
  await f.post('worker-1','@coordinator reply');
  await f.control('post',{text:'@fix-1 feedback'});
  const {members,timeline}=f.snap();
  assert.deepEqual(timeline[2].recipients,['fix-1','fix-2']);
  const past=graph(members,timeline,3);
  assert.equal(past.edges.length,2);assert.equal(past.activePairs.size,0);
  const graphNow=graph(members,timeline,6);
  assert.deepEqual(graphNow.edges.map((e:any)=>[e.from,e.to,e.weight]),[
    ['coordinator','fix-1',1],['coordinator','fix-2',2],['fix-1','coordinator',1]]);
  assert.equal(graphNow.counts.get('coordinator'),4);
});
test('关系图随面板换列，指挥官居左，卡片不重叠，双向箭头分开',()=>{
  const source=fs.readFileSync(new URL('panel.js',base),'utf8');
  const [layout,link]=new Function(source+'\nreturn [swarmGraphLayout,swarmGraphLink]')();
  const team=[{name:'coordinator'},...Array.from({length:12},(_,i)=>({name:'worker-'+i}))];
  for(const width of [300,320,357,358,375,400,425,640,880,1022,1500]) {
    for(const n of [1,2,3,4,5,8,13]){
      const {nodes,width:w,height:h,card}=layout(team.slice(0,n),width);
      assert.ok(w<=width);assert.equal(nodes.length,n);
      for(const [i,a] of nodes.entries()){
        assert.ok(a.x>=card/2 && a.x+card/2<=w && a.y>=26 && a.y+26<=h);
        for(const b of nodes.slice(i+1)){
          assert.ok(Math.abs(a.x-b.x)>=card+24 || Math.abs(a.y-b.y)>=70);
          const forward=link(a,b,card,true),back=link(b,a,card,true);
          assert.notDeepEqual([forward.x,forward.y],[back.u,back.v]);
          assert.ok(!forward.d.includes('NaN'));
        }
      }
    }
  }
  const {nodes:[lead,a,b,c,d],height}=layout(team.slice(0,5),1022);
  assert.ok(height<=224-29);
  assert.ok(lead.x<a.x && a.x<c.x);
  assert.equal(lead.y,(a.y+b.y)/2);
  assert.equal(a.y,c.y);assert.equal(b.y,d.y);
  const side=layout(team.slice(0,5),425);
  assert.ok(side.nodes[0].x < side.nodes[1].x);
  assert.equal(new Set(side.nodes.slice(1).map((n:any)=>n.x)).size,1);
  assert.equal(new Set(layout(team,320).nodes.map((n:any)=>n.x)).size,1);
  const dragged={...a,moved:true,x:lead.x-210,y:lead.y+10};
  const moved=link(lead,dragged,168,false);
  assert.equal(moved.x,lead.x-84);
  assert.equal(moved.u,dragged.x+84);
  assert.ok(Number.isFinite(moved.mx) && Number.isFinite(moved.my));
});

test('permission lookup is scoped to the verified leader and rejects plan mode, sibling and stale turn',async t=>{
  const f=fixture(t);
  const {leaderScope}=await load('backend/workers.mjs');
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(path.join(f.home,'state_5.sqlite'));
  fs.mkdirSync(path.join(f.home,'sessions'));
  const file=path.join(f.home,'sessions','rollout-root.jsonl');
  db.exec('CREATE TABLE threads(id TEXT,rollout_path TEXT,archived INTEGER)');
  db.prepare('INSERT INTO threads VALUES(?,?,0)').run('root',file);
  db.close();
  const context={turn_id:'now',approval_policy:'untrusted',sandbox_policy:{type:'workspace-write'}};
  const put=(extra={})=>fs.writeFileSync(file,JSON.stringify({type:'turn_context',payload:{...context,...extra}})+'\n');
  const policy=(turn='now',conversation_id='root')=>leaderScope(f.home,{conversation_id,turn});
  put();
  assert.deepEqual(policy(),{sandbox:'workspace-write',approvalPolicy:'untrusted'});
  put({model:'lead-model',effort:'high'});
  const lead:any={conversation_id:'root',turn:'now'};
  assert.deepEqual(leaderScope(f.home,lead),{sandbox:'workspace-write',approvalPolicy:'untrusted'});
  assert.equal(lead.model,'lead-model');assert.equal(lead.effort,'high');
  assert.equal(policy('older').sandbox,'read-only');
  assert.equal(policy('now','other').sandbox,'read-only');
  put({collaboration_mode:{mode:'plan'}});
  assert.throws(()=>policy(),/执行模式/);
  put({sandbox_policy:{type:'read-only'}});
  await f.prompt();await assert.rejects(f.add({workspace:'share'}),/只读/);
  assert.equal(f.creates.length,0);
});

test('group selection, user add, private input and saved recipients remain isolated', async t=>{
  const f=fixture(t);await f.prompt();await f.add({n:2});
  await f.post('root','@fix hello');
  const reply=await f.control('direct',{name:'fix-1',text:'private message'});
  assert.equal(reply.queued,true);
  assert.ok(!JSON.stringify(f.snap()).includes('private message'));
  await f.call('worker-1','read_board'); await f.finish('worker-1','turn-1');
  assert.equal(f.starts.at(-1).text,'private message');
  assert.equal(f.snap().head,3);
  await f.finish('worker-1','turn-3');
  await f.call('worker-2','read_board'); await f.finish('worker-2','turn-2');
  await f.call('root','swarm',{action:'model',name:'fix',model:second});
  assert.deepEqual(f.snap().members.slice(1).map((u:any)=>u.model),[second,second]);
  await f.control('add',{workers:[{name:'qa',brief:'check'}]});await tick();
  assert.equal(f.snap().members.length,4);
  assert.deepEqual(f.snap().timeline[2].recipients,['fix-1','fix-2']);
  await f.control('kill',{name:'fix-1'});
  assert.equal(f.snap().members[1].state,'killed');
  await f.post('root','@all all remaining');
  assert.deepEqual(f.snap().posts.at(-1).recipients,['fix-2','qa']);
  await f.control('model',{name:'qa',model:second}); await tick();
  assert.equal(f.starts.at(-1).opts.model,second);
  assert.equal(f.snap().members.at(-1).model,second);
});
test('retrying a post cannot wake a second time, and task status uses actual posts',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  await f.post('worker-1','@coordinator [done] first');await f.finish('worker-1','turn-1');
  assert.equal(f.snap().tasks[0].status,'done');
  const post={text:'@fix new task',request_id:'delivery-test'};
  await f.call('root','post_message',post);
  assert.equal(f.snap().tasks[0].status,'working');
  await f.call('worker-1','read_board');await f.post('worker-1','@coordinator [blocked] need input');
  await f.finish('worker-1','turn-2');
  assert.equal(f.snap().tasks[0].status,'blocked');
  assert.equal((await f.call('root','post_message',post)).duplicate,true);
  await assert.rejects(f.call('root','post_message',{...post,text:'other'}),/request_id/);
  assert.equal(f.starts.length,2);
  assert.equal(f.snap().head,4);
});
test('approval, tool status, quota and tokens are bound to the right turn',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  const id='worker-1';
  await f.signal({id,turn:'wrong',waiting:true});
  assert.ok(!f.snap().members[1].waitingForUser);
  await f.signal({id,turn:'turn-1',waiting:true,total:71,activity:'test'});
  const w=f.snap().members[1];
  assert.equal(w.totalTokens,71);assert.equal(w.activity,'test');assert.equal(w.waitingForUser,true);
  await f.signal({id,turn:'turn-1',status:'failed',error:'429 quota'});
  await f.finish(id,'turn-1');
  assert.equal(f.snap().members[1].failure,'429 quota');
  assert.deepEqual((await f.post('root','@fix retry')).woke,[]);
});
test('an interrupted host rechecks late completion before resuming',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  f.reload();
  f.events.set('worker-1',{type:'turn/complete',data:{turn:'turn-1',lastMessage:'finished while offline'}});
  await f.control('resume');await tick();
  assert.equal(f.starts.filter(s=>s.id==='worker-1').length,1);
  assert.equal(f.snap().members[1].state,'waiting');
});
test('independent clone includes local edits and no shared Git storage',async t=>{
  const f=fixture(t);const git=(dir:string,...args:string[])=>execFileSync('git',['-C',dir,...args],{encoding:'utf8',stdio:'pipe'}).trim();
  git(f.cwd,'init');fs.writeFileSync(path.join(f.cwd,'source'),'old');
  git(f.cwd,'add','.');git(f.cwd,'-c','user.name=test','-c','user.email=lab@example.org','commit','-m','base');
  const staged=Buffer.from([0,128,255,10]);
  fs.writeFileSync(path.join(f.cwd,'staged image'),staged);
  git(f.cwd,'add','staged image');
  fs.unlinkSync(path.join(f.cwd,'staged image'));
  fs.writeFileSync(path.join(f.cwd,'source'),'dirty');
  await f.prompt('root','/swarm clone','root-1',{sandbox_policy:{type:'workspace-write'}});
  const {workers}=await f.add({workspace:'branch'});
  const {workspace,branch}=workers[0];
  assert.equal(git(workspace,'rev-parse','--git-common-dir'),'.git');
  assert.equal(git(workspace,'branch','--show-current'),branch);
  assert.equal(fs.readFileSync(path.join(workspace,'source'),'utf8'),'dirty');
  assert.deepEqual(execFileSync('git',['-C',workspace,'show',':staged image']),staged);
  assert.equal(fs.existsSync(path.join(workspace,'staged image')),false);
  assert.equal(git(f.cwd,'branch','--list',branch),'');
});
test('one delivery claim across windows, early cancellation and no ambiguous retry',async()=>{
  const {createDelivery}=await load('backend/delivery.mjs');
  let key='';
  const delivery=createDelivery((_:string,e:any)=>{key=e.key},{});
  delivery.connect();
  const job={id:'worker',kind:'automation',text:'new event'};
  const result=delivery.send(job,()=>true);
  assert.deepEqual(delivery.claim(key),job);
  assert.equal(delivery.claim(key),null);
  assert.equal(delivery.finish({key,result:{id:'turn'}}),true);
  assert.equal(delivery.finish({key,result:{id:'other'}}),false);
  assert.deepEqual(await result,{id:'turn'});
  const second=delivery.send(job,()=>true);
  delivery.cancel('worker');
  assert.equal((await second).cancelled,true);
  assert.equal(delivery.claim(key),null);
});
test('desktop only resumes an explicitly unloaded thread and never steers an active one',async()=>{
  const source=fs.readFileSync(new URL('desktop.js',base),'utf8');
  const send=new Function(source+'\nreturn swarmSendTurn')();
  const calls:any[]=[];
  let cold=true,active=false,timeout=false;
  const client={async sendRequest(method:string,params:any){
    calls.push([method,params]);
    if(method==='thread/read')return {thread:{id:'w',status:{type:active?'active':'idle'}}};
    if(method==='thread/turns/list')return {data:[{id:'busy',status:'inProgress'}]};
    if(method==='thread/resume'){cold=false;return {thread:{id:'w'}}}
    if(timeout)throw Error('timeout');
    if(cold)throw Error('thread not found');
    return {turn:{id:'new',status:'inProgress'}};
  }};
  const job={id:'w',text:'board notice',kind:'automation',resume:{config:{'features.multi_agent':false}}};
  assert.equal((await send(client,job)).id,'new');
  assert.deepEqual(calls.map(c=>c[0]),['thread/read','turn/start','thread/resume','thread/read','turn/start']);
  assert.deepEqual(calls[1][1].input,[]);assert.equal(calls[1][1].toolOutput.kind,'automation');
  active=true;
  assert.equal((await send(client,job)).busy,true);
  active=false;timeout=true;
  await assert.rejects(send(client,job),/timeout/);
  assert.equal(calls.filter(c=>c[0]==='thread/resume').length,1);
  timeout=false;
  await send(client,{...job,kind:'direct'});
  assert.equal(calls.at(-1)[1].input[0].text,'board notice');
  assert.equal(calls.at(-1)[1].toolOutput,undefined);
});

test('batch creation can be paused between slices without running a late worker',async t=>{
  const f=fixture(t,{confirmBeforeLaunch:true});await f.prompt();await f.add({n:10});
  const ready=Promise.withResolvers<void>();const create=f.host.sessions.create;
  f.host.sessions.create=async (input,opts)=>{await ready.promise;return create(input,opts)};
  const request=f.control('launch',{key:f.snap().draft.key});
  await tick();
  assert.equal(f.snap().starting.count,10);
  await f.control('stop');
  ready.resolve();await request;await tick();
  assert.equal(f.starts.length,0);
  assert.equal(f.creates.length,6);
  assert.equal(f.snap().launchErrors.length,4);
  assert.equal(f.snap().paused,true);
  assert.ok(f.snap().members.every((u:any)=>u.cut_off));
});
test('board paging and timeline deltas never change the member read cursor',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  for(let i=0;i<87;i++)await f.post('root','message '+i);
  const head=f.snap().head;
  const latest=f.snap('worker-1');
  assert.equal(latest.posts.length,80);
  assert.equal(latest.timeline.length,head);
  const older=f.snap('worker-1',{before:latest.posts[0].seq,after:head});
  assert.equal(older.timeline.length,0);
  assert.equal(older.posts.length+latest.posts.length,head);
  await f.post('root','@all update');
  const next=f.snap('worker-1',{after:head});
  assert.equal(next.timeline.length,1);
  assert.equal(next.timeline[0].broadcast,true);
  assert.equal(next.members[1].last_read_seq,1);
});
test('a native failure without an aborted history entry still parks and releases the edit lock',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  await f.patch('worker-1','*** Update File: target');
  await f.signal({id:'worker-1',turn:'turn-1',status:'failed',error:'quota reached'});
  assert.equal(f.snap().members[1].failure,'quota reached');
  assert.equal(await f.patch('root','*** Update File: target'),null);
});
test('/swarm completes first and leaves task submission to the native composer',()=>{
  const commands=new Map<string,any>();
  let keydown:any, restore:any;
  const ctx={on(){},intercept(){},backend:{on(){}},registerSidePanel(){},
    registerCommand(d:any){commands.set(d.name,d);return ()=>commands.delete(d.name)},
    composer:{editorFrom:(target:any)=>target},
    listen(_:any,key:string,fn:any,capture:boolean){assert.equal(key,'keydown');assert.equal(capture,true);keydown=fn},
    setTimeout(fn:any){restore=fn}};
  new Function('codexPlus','window',fs.readFileSync(new URL('main.js',base),'utf8'))({extension:(run:any)=>run(ctx)},{});
  const first=()=>[...commands.values()].sort((a,b)=>(a.order??1000)-(b.order??1000))[0].name;
  const enter=(innerText:string,extra={})=>keydown({target:{innerText},key:'Enter',...extra});
  assert.equal(first(),'swarm');
  enter('/swarm');
  let draft='';
  commands.get('swarm').run('',{insertText:(s:string)=>{draft=s}});
  assert.equal(draft,'/swarm ');
  enter('/swarm-board');
  enter('/swarm 任务',{isComposing:true});
  enter('/swarm 任务',{shiftKey:true});
  assert.ok(commands.has('swarm'));
  enter('/swarm 检查\n第二行');
  assert.deepEqual([...commands.keys()],['swarm-board']);
  restore();
  assert.equal(first(),'swarm');
});

test('native activation and account access fail closed without editing the global config',async t=>{
  const f=fixture(t);
  const file=path.join(f.home,'config.toml');
  const before='[mcp_servers.codex_plus_extensions]\ncommand="local"\nenabled=false\n';
  fs.writeFileSync(file,before);
  assert.equal(f.access(),null);
  const source=manifest.renderer.map((name:string)=>fs.readFileSync(new URL(name,base),'utf8')).join('\n');
  const handlers:any={};let opens=0;
  const ctx={on:(n:string,h:any)=>handlers[n]=h,intercept:(n:string,h:any)=>handlers[n]=h,
    registerComposerAction(){assert.fail('Swarm must not add a composer button')},registerSidePanel(){return {open:()=>opens++,toggle:()=>opens++}},
    registerShortcut(d:any){handlers['key']=d.run},registerCommand(d:any){handlers[d.name]=d.run},
    backend:{on(){},call:async()=>{throw Error('unavailable')}}};
  new Function('codexPlus',source)({extension:(run:any)=>run(ctx)});
  const pre=(text:string)=>handlers['agent/pre-step']({messages:[{role:'user',content:[{type:'text',text}]}]},()=>true);
  assert.equal((await pre('/swarm inspect')).kind,'reject');
  await pre('/swarm board'); handlers.key(); handlers['swarm-board']();
  assert.equal(opens,3);
  assert.equal(fs.readFileSync(file,'utf8'),before);
});

test('power loss midway through UTF-8 append recovers one complete post and its roster exactly once',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  const dir=path.join(f.home,'boards/root'), file=path.join(dir,'board.jsonl');
  const data=JSON.parse(fs.readFileSync(path.join(dir,'members.json'),'utf8'));
  const lines=JSON.stringify({seq:2,agent:'worker','text':'@coordinator 完成'})+'\n';
  data.members.worker={...data.members.fix,name:'worker',conversation_id:'other-worker'};
  data.head=2;
  fs.writeFileSync(path.join(dir,'pending.json'),JSON.stringify({data,lines,offset:fs.statSync(file).size}));
  fs.appendFileSync(file,Buffer.from(lines).subarray(0,Buffer.byteLength(lines)-5));
  f.reload();assert.equal(f.snap('other-worker').me,'worker');assert.equal(f.snap().posts[1].text,'@coordinator 完成');
  assert.equal(fs.existsSync(path.join(dir,'pending.json')),false);
  f.reload();assert.equal(f.snap().posts.length,2);
});

test('busy mention survives a blocked wait, then wakes once even when a later post is unrelated',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  await f.post('root','@fix first');
  assert.match(await f.call('worker-1','swarm_wait'),/read_board/);
  await f.finish('worker-1','turn-1');
  assert.equal(f.starts.length,2);
  assert.match(f.starts[1].text,/#2 /);
  await f.post('root','team log only');
  await f.finish('worker-1','turn-2');
  assert.equal(f.starts.length,2);
  assert.equal(f.snap().members[1].unread,2);
});
test('notification is not a read receipt, sleep checks the unread mention once per relevant seq',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  await f.call('worker-1','swarm_wait'); await f.finish('worker-1','turn-1');
  await f.post('root','@fix read me');
  assert.match(await f.call('worker-1','swarm_wait'),/read_board/);
  await f.post('root','not addressed');
  assert.doesNotMatch(await f.call('worker-1','swarm_wait'),/read_board/);
  await f.call('worker-1','read_board');
  assert.doesNotMatch(await f.call('worker-1','swarm_wait',{since:1}),/read_board/);
});
test('a final wait parks an assigned worker without a tool, honors any mode and wakes on a racing mention',async t=>{
  const f=fixture(t);await f.prompt();await f.add();await f.finish('root','root-1');
  await f.finish('worker-1','turn-1',undefined,'[[swarm_wait:any]]');
  assert.equal(f.starts.length,1);
  assert.equal(f.snap().members[1].wake_mode,'anything');
  await f.control('post',{text:'@coordinator ping'});
  assert.equal(f.starts.filter(s=>s.id==='worker-1').length,2);
  const workerTurn=f.starts.findLast(s=>s.id==='worker-1').turn;
  await f.call('worker-1','read_board');
  await f.post('root','@fix urgent');
  await f.finish('worker-1',workerTurn,undefined,'[[swarm_wait]]');
  assert.equal(f.starts.filter(s=>s.id==='worker-1').length,3);
  assert.equal(f.interrupts.length,0);
});
test('only exact worker finals can choose any-post mode, never quoted markers, direct turns or failures',()=>{
  const b=new Board('lead','/','test'),m=member('w','worker');
  b.add(b.members.get('coordinator'),[{worker:m,text:'@w test'}]);
  for(const [msg,direct,how] of [['example [[swarm_wait:any]]',false,'complete'],['[[swarm_wait:any]]',true,'complete'],['[[swarm_wait:any]]',false,'failed']]){
    b.start(m,'a');m.direct=direct;b.end(m,how,msg);assert.equal(m.wake_mode,'mentions');
  }
  b.start(m,'report');b.post(m,'@coordinator [done]');b.end(m,'complete','[[swarm_wait:any]]');
  assert.equal(m.wake_mode,'mentions');
});
test('escaped UTF-8 posts page by encoded size and keep the next unread post intact',()=>{
  const b=new Board('lead','/','test'),m=member('w','worker'),lead=b.members.get('coordinator');
  b.add(lead,[{worker:m,text:'@w test'}]);
  for(const c of ['a','b']) b.post(lead,c+'中"\n'.repeat(800));
  const page=b.read(m);
  assert.ok(Buffer.byteLength(JSON.stringify(page))<=10240);
  assert.equal(page.more,true);assert.equal(m.last_read_seq,2);
  assert.equal(b.read(m).posts[0].seq,3);
});
test('an unresolved Git merge cannot produce a worker copy, even after marking the conflict resolved',async t=>{
  const f=fixture(t);
  const git=(...args:string[])=>execFileSync('git',['-C',f.cwd,'-c','user.name=test','-c','user.email=test@example.org',...args],{stdio:'pipe'});
  const commit=(value:string)=>{
    fs.writeFileSync(path.join(f.cwd,'file'),value); git('add','file'); git('commit','-m',value);
  };
  git('init','-b','base');commit('original');git('checkout','-b','other');commit('other');
  git('checkout','base');commit('base');assert.throws(()=>git('merge','other'));
  await f.prompt('root','/swarm test','root-1',{sandbox_policy:{type:'workspaceWrite'}});
  await assert.rejects(f.add({workspace:'share'}),/合并|冲突/);
  git('add','file');
  await assert.rejects(f.add({workspace:'branch'}),/合并/);
  assert.equal(f.creates.length,0);
  assert.equal(fs.readdirSync(f.home).filter(p=>p.startsWith('project-swarm-')).length,0);
  assert.equal(git('branch','--list','swarm/*').length,0);
});
test('if an entire newer user turn eludes the watcher, settle it once and release the old lock',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  const id='worker-1';
  await f.patch(id,'*** Update File: target');
  const completed={type:'turn/complete',time:new Date(Date.now()+500).toISOString(),data:{turn:'user-next',lastMessage:'[[swarm_wait:any]]'}};
  f.events.set(id,completed);
  await f.signal({id,settle:true});
  assert.equal(f.snap().members[1].lastTurn,'user-next');
  assert.equal(f.snap().members[1].wake_mode,'mentions');
  assert.equal(await f.patch('root','*** Update File: target'),null);
  assert.deepEqual((await f.post('root','@fix follow up')).woke,['fix']);
  f.events.set(id,completed);
  await f.signal({id,settle:true});
  assert.equal(f.snap().members[1].turn,'turn-2');
});
test('a new active user turn supersedes a lingering watch even if the old completion was missed',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  await f.patch('worker-1','*** Update File: target');
  f.events.set('worker-1',{type:'turn/start',data:{turn:'user-next'}});
  await f.signal({id:'worker-1',turn:'user-next',start:true});
  assert.equal(f.snap().members[1].turn,'user-next');
  assert.equal(await f.patch('root','*** Update File: target'),null);
  await f.post('root','@fix 3'); await f.post('root','@fix 4');
  await f.finish('worker-1','turn-1');
  assert.equal(f.starts.length,1);
  await f.finish('worker-1','user-next');
  assert.equal(f.starts.length,2);assert.match(f.starts.at(-1).text,/#3 /);
});
test('restart preserves requested sleep and pending direct input on a turn that finished offline',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  await f.call('worker-1','swarm_wait',{mentions_only:false});
  await f.control('direct',{name:'fix',text:'private after restart'});
  f.reload();
  f.events.set('worker-1',{type:'turn/complete',data:{turn:'turn-1',lastMessage:'ok'}});
  await f.control('resume');await tick();
  assert.deepEqual(f.starts.filter(s=>s.id==='worker-1').map(s=>s.text).slice(1),['private after restart']);
  assert.ok(!JSON.stringify(f.snap()).includes('private after restart'));
});
test('late completion across restart preserves wait-any when no work is left',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  await f.call('worker-1','swarm_wait',{mentions_only:false});
  f.reload();
  f.events.set('worker-1',{type:'turn/complete',data:{turn:'turn-1',lastMessage:'ok'}});
  await f.control('resume');await tick();
  assert.equal(f.snap().members[1].wake_mode,'anything');
  assert.deepEqual((await f.post('root','news')).woke,['fix']);
});
test('reattaching the still-active original turn restores its wait intent without another assignment',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  await f.call('worker-1','swarm_wait',{mentions_only:false});
  await f.finish('root','root-1');
  f.reload();
  const original=f.host.sessions.startTurn;
  f.host.sessions.startTurn=async (id,text,params)=>id==='worker-1'?{id:'turn-1',busy:true}:original(id,text,params);
  await f.control('resume');await tick();
  assert.equal(f.snap().members[1].turn,'turn-1');
  assert.equal(f.starts.length,1);
  await f.finish('worker-1','turn-1');
  assert.equal(f.snap().members[1].wake_mode,'anything');
  assert.equal(f.starts.length,1);
});
test('a superseding complete turn seen after restart does not re-run the interrupted assignment',async t=>{
  const f=fixture(t);await f.prompt();await f.add();f.reload();
  f.events.set('worker-1',{type:'turn/complete',data:{turn:'manually-finished',lastMessage:'done'},time:new Date(Date.now()+1000).toISOString()});
  await f.control('resume');await tick();
  assert.equal(f.starts.filter(s=>s.id==='worker-1').length,1);
});
test('restart after the host accepted the first turn but before its id was persisted avoids repeating work',async t=>{
  const f=fixture(t);await f.prompt();await f.add();
  const file=path.join(f.home,'boards/root/members.json');
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  delete data.members.fix.turn;
  fs.writeFileSync(file,JSON.stringify(data));
  f.reload();
  f.events.set('worker-1',{type:'turn/complete',data:{turn:'turn-1',lastMessage:'done'},time:new Date(Date.now()+500).toISOString()});
  await f.control('resume');await tick();
  assert.equal(f.starts.filter(s=>s.id==='worker-1').length,1);
  assert.equal(f.snap().members[1].lastTurn,'turn-1');
});

test('队长换轮后缺失权限信息时，创建成员不得复用上一轮权限', async t => {
  const f = fixture(t);
  await f.prompt('root','/swarm first','one',{sandbox_policy:{type:'dangerFullAccess'},approval_policy:'never'});
  await f.prompt('root','next','two');
  await f.add();
  assert.equal(f.creates[0].opts.sandbox, 'read-only');
  assert.equal(f.creates[0].opts.approvalPolicy, 'on-request');
});

test('只有宿主回合事件时也不沿用旧钩子权限', async t => {
  const f = fixture(t);
  await f.prompt('root','/swarm first','one',{sandbox_policy:{type:'workspaceWrite'},approval_policy:'never'});
  f.events.set('root',{type:'turn/start',data:{turn:'two'}});
  await f.signal({id:'root',turn:'two',start:true});
  await f.add();
  assert.equal(f.creates[0].opts.sandbox,'read-only');
  assert.equal(f.creates[0].opts.approvalPolicy,'on-request');
});

test('旧宿主唤醒已有成员时传入队长最新的沙箱和审批设置', async t => {
  const f = fixture(t);
  await f.prompt('root','/swarm first','one',{sandbox_policy:{type:'workspaceWrite'},approval_policy:'never'});
  await f.add();
  await f.finish('worker-1','turn-1');
  await f.prompt('root','next','two',{sandbox_policy:{type:'readOnly'},approval_policy:'untrusted'});
  await f.post('root','@fix review');
  assert.equal(f.starts.length,2);
  assert.deepEqual(f.starts[1].opts.sandboxPolicy,{type:'readOnly'});
  assert.equal(f.starts[1].opts.approvalPolicy,'untrusted');
});

test('队长已收尾时，迟到的创建回执不能重开蜂群或开始计费回合', async t => {
  const f = fixture(t);
  await f.prompt(); await f.add();
  const created = Promise.withResolvers<{thread:{id:string}}>();
  f.host.sessions.create = async () => created.promise;
  const adding = f.add({name:'late'});
  await tick();
  await f.post('root','[done]');
  created.resolve({thread:{id:'late-worker'}});
  await adding;
  assert.equal(f.snap().finished,true);
  assert.equal(f.starts.length,1);
});

test('桌面还未领取的唤醒遇到队长换轮时作废', async t => {
  const f = fixture(t);
  let pending = '';
  f.host.emit = (type?:string, {key}:any={}) => { if (type === 'deliver') pending = key; };
  f.reload();
  await f.prompt('root','/swarm start','one',{sandbox_policy:{type:'workspaceWrite'},approval_policy:'never'});
  await f.add();
  await f.finish('worker-1','turn-1');
  f.desktop();
  await f.post('root','@fix check');
  assert.ok(pending);
  await f.prompt('root','next','two',{sandbox_policy:{type:'readOnly'}});
  assert.equal(f.claim(pending),null);
  await tick();
  assert.equal(f.snap().members[1].cut_off,true);
});
