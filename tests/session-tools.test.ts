import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

function mount(id:string, extras:Record<string,any>={}) {
  const raw = (name:string)=>readFileSync(new URL(`../extensions/${id}/${name}`, import.meta.url),"utf8");
  const manifest = JSON.parse(raw("codexpp.json"));
  const registered = new Set<any>(), changes = new Map(), releases:Function[]=[];
  const register = (def:any) => {
    registered.add(def);
    const undo = () => registered.delete(def);
    releases.push(undo);
    return undo;
  };
  const notices:string[]=[];
  const ctx:any = { registerSlot:register, registerRowAction:register, enhancementsEnabled:true, disposed:false,
    effect(fn:Function) { releases.push(fn()); },
    on(event:string,fn:Function){ changes.set(event,fn); },
    toast(text:string){notices.push(text);},
    call(route:string,payload:any){assert.ok(manifest.permissions.routes.includes(route)); return extras.call(route,payload);},
  };
  const context=vm.createContext({codexPlus:{extension:(apply:Function)=>apply(ctx)}, ...extras});
  for(const file of manifest.renderer) vm.runInContext(raw(file),context);
  return {
    registered, notices, get action(){return [...registered][0];},
    enable(next:boolean){ctx.enhancementsEnabled=next; changes.get("settings/loaded")();},
    dispose(){ctx.disposed=true; releases.splice(0).reverse().forEach(fn=>fn());}
  };
}

test("侧栏及归档走同一行身份解析，写出内容并在停用时撤回", async()=>{
  const calls:any[]=[], saved:string[]=[];
  const h=mount("markdown-export",{
    call(route:string,ref:any){calls.push([route,ref]);return {status:"exported",filename:"a.md",markdown:"# test"};},
    window:{async showSaveFilePicker({suggestedName}:any){
      assert.equal(suggestedName,"a.md");
      return {async createWritable(){return {write:(text:string)=>saved.push(text),close(){saved.push("closed");}}}};
    }}
  });
  assert.deepEqual(Array.from(h.action.surfaces),["sidebar","archived"]);
  for(const archived of [true,false]){
    const ref={session_id:archived?"archive":"live",host_id:"work"};
    await h.action.onActivate({archived,resolve:async()=>ref});
    assert.deepEqual(calls.at(-1),["/export-markdown",ref]);
  }
  assert.deepEqual(saved,["# test","closed","# test","closed"]);
  h.enable(false);assert.equal(h.registered.size,0);
  h.enable(true);h.enable(true);assert.equal(h.registered.size,1);
  h.dispose();assert.equal(h.registered.size,0);
});

test("找不到会话、取消导出、卸载后请求迟到都不落盘",async()=>{
  let count=0;
  const h=mount("markdown-export",{
    call(){return {status:"exported",filename:"a.md",markdown:"hello"};},
    window:{showSaveFilePicker(){count++;throw {name:"AbortError"};}}
  });
  await h.action.onActivate({resolve:async()=>null});
  assert.equal(count,0);
  await h.action.onActivate({resolve:async()=>({session_id:"x"})});
  assert.equal(h.notices.at(-1),"导出已取消");
  const late=h.action.onActivate({resolve:async()=>({session_id:"x"})});
  h.dispose();await late;assert.equal(count,1);
});

test("下载回退路径在卸载时清除 URL 和定时器",async()=>{
  let removed=false, revoked=false, cancelled=false;
  const h=mount("markdown-export",{
    call(){return {status:"exported",filename:"d.md",markdown:"abc"};}, window:{}, Blob,
    document:{body:{appendChild(){}},createElement(){return {click(){}, remove(){removed=true;}};}},
    URL:{createObjectURL(){return "blob:test"},revokeObjectURL(url:string){assert.equal(url,"blob:test");revoked=true;}},
    setTimeout:()=>123,clearTimeout:(n:number)=>{assert.equal(n,123);cancelled=true;}
  });
  await h.action.onActivate({resolve:async()=>({session_id:"x"})});
  h.dispose();assert.ok(removed && revoked && cancelled);
});

test("会话角标通过前缀插槽显示可用字段，切换与卸载不重复",()=>{
  const nodes:any[]=[];
  const h=mount("thread-id-badge",{document:{createElement(){return {style:{},setAttribute(){},remove(){nodes.pop();}};}}});
  assert.equal(h.action.slot,"sessionRow.prefix");
  const container={appendChild(v:any){nodes.push(v);}};
  const unmount=h.action.render({container,createdAtMs:Date.UTC(2025,2,9,12,3),projectLabel:"project"});
  assert.match(nodes[0].textContent,/\d\d-\d\d \d\d:\d\d\nproject/);
  unmount();assert.equal(nodes.length,0);
  h.action.render({container});assert.equal(nodes.length,0);
  const release=h.action.render({container,projectLabel:"only"});
  assert.equal(nodes[0].textContent,"only");release();
  h.enable(false);assert.equal(h.registered.size,0);
  h.enable(true);h.enable(true);assert.equal(h.registered.size,1);
  h.dispose();assert.equal(h.registered.size,0);
});

test("选路径、打开文件或写入途中停用导出，旧操作不能在重启后提交文件", async()=>{
  for (const stage of ["request","picker","open","write"]) {
    const calls:string[]=[];
    let h: ReturnType<typeof mount>;
    const step = (name:string) => {
      calls.push(name);
      if(name === stage) { h.enable(false); h.enable(true); }
    };
    h=mount("markdown-export",{
      call(){step("request"); return {status:"exported",filename:"a.md",markdown:"test"};},
      window:{async showSaveFilePicker(){
        step("picker");
        return {async createWritable(){
          step("open");
          return { async write(){step("write");},async close(){step("close");},async abort(){step("abort");} };
        }};
      }}
    });
    await h.action.onActivate({resolve:async()=>({session_id:"abc"})});
    const steps = ["request","picker","open","write"];
    const expected = steps.slice(0, steps.indexOf(stage)+1);
    if (expected.includes("open")) expected.push("abort");
    assert.deepEqual(calls,expected,stage);
    assert.deepEqual(h.notices,[]);
    h.dispose();
  }
});

test("Markdown 写入失败会释放写入流，并保留原错误提示", async()=>{
  let aborted = 0;
  const h=mount("markdown-export",{
    call(){return {status:"exported",filename:"a.md",markdown:"hello"};},
    window:{async showSaveFilePicker(){return {async createWritable(){return {
      async write(){throw Error("写入失败");},async abort(){aborted++;throw Error("流已关闭");}
    };}};}}
  });
  await h.action.onActivate({resolve:async()=>({session_id:"abc"})});
  assert.equal(aborted,1);
  assert.deepEqual(h.notices,["写入失败"]);
});
