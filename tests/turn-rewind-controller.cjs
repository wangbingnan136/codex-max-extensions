const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname,'..','extensions','turn-rewind','controller.js'),'utf8');

function makeApi() {
  const context = { module: {exports:{}}, setTimeout, clearTimeout, crypto: require('node:crypto').webcrypto };
  context.window = context;
  vm.runInNewContext(`${source}\nwindow.__api = createCodexPlusTurnRewindController(window);`, context);
  return context.__api;
}
function turn(id, prompt='', status='completed', items=[]) {
  return {turnId:id,status,params:{input:[{type:'text',text:prompt}]},items};
}
function indexedDbFixture({legacyRecords,currentRecords=[],readError=false,writeError=false}={}) {
  const databases=new Map();
  const deleted=[],closed=[];
  if(legacyRecords)databases.set('codexPlus.turnRewind.v1',new Map(legacyRecords.map(record=>[record.id,record])));
  databases.set('codex-plus-turn-rewind',new Map(currentRecords.map(record=>[record.id,record])));
  const connection=name=>({
    objectStoreNames:['runs'],closed:false,close(){this.closed=true;closed.push(name);},
    createObjectStore(){},
    transaction(_store,mode){
      const records=databases.get(name);
      const store={
        getAll(){const request={};queueMicrotask(()=>{if(readError&&name==='codexPlus.turnRewind.v1')request.onerror?.(new Error('legacy read failed'));else{request.result=[...records.values()];request.onsuccess?.();}});return request;},
        getAllKeys(){const request={};queueMicrotask(()=>{request.result=[...records.keys()];request.onsuccess?.();});return request;},
        add(record){if(writeError)tx.fail(Error('migration write failed'));else{if(records.has(record.id))tx.fail(Error('duplicate key'));else records.set(record.id,JSON.parse(JSON.stringify(record)));}},
        put(record){if(writeError)tx.fail(Error('record write failed'));else records.set(record.id,JSON.parse(JSON.stringify(record)));},
      };
      const tx={objectStore:()=>store,error:null,fail(error){this.error=error;}};
      if(mode==='readwrite')queueMicrotask(()=>{if(tx.error)tx.onerror?.();else tx.oncomplete?.();});
      return tx;
    },
  });
  return {
    databases,deleted,
    open(name,version){
      const request={};queueMicrotask(()=>{
        if(!databases.has(name)&&version===undefined){request.transaction={abort(){}};request.onupgradeneeded?.();request.error=Error('not found');request.onerror?.();return;}
        if(!databases.has(name))databases.set(name,new Map());
        const db=connection(name);request.result=db;
        if(version!==undefined)request.onupgradeneeded?.();
        request.onsuccess?.();
      });return request;
    },
    deleteDatabase(name){const request={};queueMicrotask(()=>{deleted.push({name,closed:closed.includes(name)});databases.delete(name);request.onsuccess?.();});return request;},
  };
}
async function migrationScenario(options={}) {
  const indexedDB=indexedDbFixture(options);
  const root={indexedDB,setTimeout,clearTimeout,crypto:require('node:crypto').webcrypto};
  const api=vm.runInNewContext(`${source}\ncreateCodexPlusTurnRewindController(root)`,{root});
  api.setEnabledCheck(()=>true);
  await api.run('chat','b',{manager:{getHostId:()=> 'local',getConversation:()=>({historyMode:'legacy',resumeState:'resumed'})},token:'new'});
  return indexedDB;
}
async function scenario({partial=false, malformed=false, concurrent=false, failed=false, readIncomplete=false, failBackup=false, legacy=false, revertFails=false, syncFails=false, timeout=false, disabled=false, follower=false, disabledBeforeRevert=false, disabledBeforePrompt=false, busy=false}={}) {
  const api=makeApi(), calls=[], saved=[];
  api.setEnabledCheck(() => !disabled);
  let turns=[turn('a','keep'),turn('b','remove'),turn('c','remove too')], listener;
  if(readIncomplete) turns[1].itemsPagination={hasLoadedOldest:false};
  const state={historyMode:legacy?'legacy':'paginated',resumeState:'resumed',threadRuntimeStatus:{type:busy?'active':'idle'},cwd:'/synthetic-workspace'};
  const manager={
    getHostId:()=> 'local',getConversation:()=>state,getStreamRole:()=>({role:follower?'follower':'owner'}),
    getCompleteConversationTurns:async()=>turns,
    loadRemainingTurnItems:async()=>{calls.push('hydrate');},
    addTurnCompletedListener:fn=>{listener=fn;return()=>{};},
    addConversationStateCallback:()=>()=>{},
    sendFollowUpMessage:async(id,options)=>{
      calls.push('prompt');
      assert.match(options.prompt,/目标轮次 ID：b/);
      const report={status:partial?'partial':'complete',undone:['file restored'],unresolved:partial?['missing backup']:[],verification:['checked']};
      const text=malformed?'done':`CODEX_REWIND_RESULT_test=${JSON.stringify(report)}`;
      turns.push(turn('undo',options.prompt,timeout?'inProgress':failed?'failed':'completed',[{type:'assistant',text,completed:true}]));
      if(concurrent)turns.push(turn('independent','new user message'));
      if(!timeout)await listener({conversationId:id,turnId:'undo'});
    },
    sendRequest:async(method,args)=>{
      assert.equal(method,'thread/revert');assert.equal(args.beforeTurnId,'b');
      calls.push('revert');if(revertFails)throw Error('server refused');
      return {thread:{id:'chat',sessionId:'chat'},turnsBackwardsCursor:null,itemsBackwardsCursor:null};
    },
    applyRevertResponseToConversation:options=>{
      if(syncFails)throw Error('renderer sync error');
      assert.deepEqual(Array.from(options.revertedTurns,t=>t.turnId),['b','c','undo']);
      calls.push('apply'); turns=turns.slice(0,1);
    },
    interruptConversation:async(id,mode,target)=>{assert.equal(target,'undo');calls.push('interrupt');}
  };
  const record=await api.run('chat','b',{manager,token:'test',timeoutMs:100,
    saveRun:async x=>{if(failBackup)throw Error('storage full');if((disabledBeforeRevert && x.status==='reverting') || (disabledBeforePrompt && x.status==='running'))api.setEnabledCheck(()=>false);saved.push(JSON.parse(JSON.stringify(x)));},
    panel:{update:()=>{},truncationStarted:()=>{}}});
  return {record,calls,turns,saved};
}
(async()=>{
  let s=await scenario();assert.equal(s.record.status,'complete');assert.deepEqual(s.calls,['prompt','revert','apply']);assert.deepEqual(s.turns.map(t=>t.turnId),['a']);assert.equal(s.saved[0].historyBefore.length,3);
  for(const options of [{partial:true},{malformed:true},{concurrent:true},{failed:true},{readIncomplete:true},{failBackup:true},{legacy:true},{disabled:true},{follower:true},{disabledBeforeRevert:true},{disabledBeforePrompt:true},{busy:true}]) {
    s=await scenario(options);assert.equal(s.record.status,'incomplete',JSON.stringify(options));assert.ok(!s.calls.includes('revert'),JSON.stringify(options));
  }
  s=await scenario({revertFails:true});assert.equal(s.record.status,'incomplete');assert.ok(!s.calls.includes('apply'));assert.equal(s.turns.length,4);
  s=await scenario({syncFails:true});assert.equal(s.record.status,'ui-refresh-required');assert.equal(s.record.historyTruncated,true);
  s=await scenario({timeout:true});assert.equal(s.record.status,'incomplete');assert.ok(s.calls.includes('interrupt'));assert.ok(!s.calls.includes('revert'));
  const api=makeApi();assert.throws(()=>api.parseResult('CODEX_REWIND_RESULT_x={"status":"complete"}','x'));
  assert.throws(()=>api.parseResult('CODEX_REWIND_RESULT_x={}\nCODEX_REWIND_RESULT_x={}','x'));
  {
    const nodes=[];
    const root={setTimeout,clearTimeout,document:{createElement:()=>{const node={style:{},disabled:false,setAttribute(){},append(){}};nodes.push(node);return node;},body:{appendChild(){}}}};
    const api=vm.runInNewContext(`${source}\ncreateCodexPlusTurnRewindController(root)`,{root});
    api.setEnabledCheck(()=>true);
    let turns=[turn('b')],listener;
    const manager={
      getHostId:()=> 'local',getConversation:()=>({historyMode:'paginated',resumeState:'resumed',threadRuntimeStatus:{type:'idle'}}),
      getCompleteConversationTurns:async()=>turns,addTurnCompletedListener:fn=>{listener=fn;return()=>{};},
      addConversationStateCallback:()=>()=>{},
      sendFollowUpMessage:async(id,options)=>{
        const stop=nodes.find(node=>node.textContent==='停止回退');
        assert.ok(stop,'AI 执行期间应显示停止按钮');
        assert.equal(stop.disabled,false,'AI 执行回退期间必须保留停止入口');
        assert.equal(stop.hidden,false);
        turns=[...turns,turn('undo',options.prompt,'completed',[{type:'assistant',text:'CODEX_REWIND_RESULT_test={"status":"complete","undone":[],"unresolved":[],"verification":[]}'}])];
        await listener({conversationId:id,turnId:'undo'});
      },
      interruptConversation:async()=>{},
      sendRequest:async()=>{
        const stop=nodes.find(node=>node.textContent==='停止回退');
        assert.equal(stop.disabled,true,'截断请求发出后停止入口必须关闭');
        assert.equal(stop.hidden,true);
        return {};
      },
      applyRevertResponseToConversation:()=>{},
    };
    const record=await api.run('chat','b',{manager,token:'test',saveRun:async()=>{}});
    assert.equal(record.status,'complete',record.error);assert.equal(record.historyTruncated,true);
  }
  {
    const nodes=[];
    const root={setTimeout,clearTimeout,document:{createElement:()=>{const node={style:{},setAttribute(){},append(){}};nodes.push(node);return node;},body:{appendChild(){}}}};
    const api=vm.runInNewContext(`${source}\ncreateCodexPlusTurnRewindController(root)`,{root});
    api.setEnabledCheck(()=>true);
    const turns=[turn('b')];
    const manager={
      getHostId:()=> 'local',getConversation:()=>({historyMode:'paginated',resumeState:'resumed',threadRuntimeStatus:{type:'idle'}}),
      getCompleteConversationTurns:async()=>{
        const stop=nodes.find(node=>node.textContent==='停止回退');
        if(stop)await stop.onclick();
        return turns;
      },
    };
    const record=await api.run('chat','b',{manager,token:'test',saveRun:async()=>{}});
    assert.equal(record.status,'incomplete');assert.match(record.error,/回退已停止，原对话保留/);
    assert.equal(record.historyTruncated,undefined);
  }
  {
    const old={id:'old',historyBefore:[{turnId:'old-turn'}]},sameOld={id:'same',source:'old'},sameNew={id:'same',source:'new'};
    let db=await migrationScenario({legacyRecords:[old,sameOld],currentRecords:[sameNew]});
    assert.deepEqual(db.databases.get('codex-plus-turn-rewind').get('old'),old);
    assert.deepEqual(db.databases.get('codex-plus-turn-rewind').get('same'),sameNew,'旧记录不得覆盖同 ID 的新记录');
    assert.deepEqual(db.deleted,[{name:'codexPlus.turnRewind.v1',closed:true}]);
    db=await migrationScenario({legacyRecords:[]});
    assert.deepEqual(db.deleted,[{name:'codexPlus.turnRewind.v1',closed:true}],'空旧库应在关闭后清除');
    db=await migrationScenario({legacyRecords:[old],readError:true});
    assert.deepEqual(db.deleted,[],'读取失败必须保留旧库');
    assert.equal(db.databases.get('codexPlus.turnRewind.v1').get('old'),old);
    db=await migrationScenario({legacyRecords:[old],writeError:true});
    assert.deepEqual(db.deleted,[],'迁移写入失败必须保留旧库');
    assert.equal(db.databases.get('codexPlus.turnRewind.v1').get('old'),old);
    db=await migrationScenario();
    assert.equal(db.databases.has('codexPlus.turnRewind.v1'),false,'不存在的旧库不能被迁移创建');
  }
  console.log('PASS: successful truncation, full backup, partial rollback, malformed report, concurrent message, failed turn, incomplete history, backup failure, legacy history, server failure, UI synchronization failure, timeout interruption.');
})().catch(error=>{console.error(error);process.exitCode=1;});
