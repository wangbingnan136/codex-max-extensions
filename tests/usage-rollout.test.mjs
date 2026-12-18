import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import createBackend from "../extensions/usage-statusline/backend/main.mjs";

const id = "12700000-0000-4000-9000-000000000001";
function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "usage-statusline-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.mkdirSync(path.join(home, "sessions"));
  const file = path.join(home, "sessions", `rollout-example-${id}_more.jsonl`);
  const backend = createBackend({ codexHome: home });
  const add = (s, type, payload) => fs.appendFileSync(file, JSON.stringify({
    type, timestamp: new Date(1700000000000 + s * 1000).toISOString(), payload,
  }) + "\n");
  const event = (s, type, extra = {}) => add(s, "event_msg", { type, ...extra });
  const start = (s, turn_id = "a") => event(s, "task_started", { turn_id });
  const receipt = (s, response_id, usage, extra = {}) => add(s, "token_usage_record", {
    thread_id: id, turn_id: "a", response_id, usage, ...extra,
  });
  const read = (extra = {}) => backend.summary({ threadId: id, rolloutPath: file, ...extra });
  add(0, "session_meta", {id});
  return {home, file, add, event, start, receipt, read};
}
function usage(input, cached, output) {
  return { input_tokens: input, cached_input_tokens: cached, output_tokens: output, total_tokens: input + output };
}
test("整轮统计不受 24 条限制，重复回执、重复快照和其他会话不能改变分母", (t) => {
  const f = fixture(t);
  f.start(0);
  for(let i = 1; i <= 78; i++) {
    const u = usage(100, i === 1 ? 0 : 90, 10);
    f.receipt(i, "r" + i, u);
    f.event(i, "token_count", {info: {last_token_usage:u, total_token_usage:usage(i*100, 90*(i-1), 10*i)}});
  }
  f.receipt(79,"r1",usage(100,0,10));
  f.receipt(80,"bad",usage(999,0,10), {thread_id:"other"});
  const a = f.read();
  assert.deepEqual([a.input, a.cached, a.output], [7800, 6930, 780]);
  assert.equal(a.lastRequestAt, new Date(1700000078000).toISOString());
  assert.deepEqual(f.read(), a);
  f.event(81, "task_complete", {turn_id:"a", time_to_first_token_ms:9380, duration_ms:81000});
  assert.equal(f.read().firstTokenMs,9380);
  f.start(82,"b");
  f.receipt(84, "r100", usage(30,10,3), {turn_id:"b",turn_token_usage:usage(80,40,7)});
  assert.deepEqual([f.read().input, f.read().cached, f.read().firstTokenMs], [80,40,null]);
});
test("压缩结算保留请求用量和实际吞吐，零输入的上下文快照不充当一次请求", (t) => {
  const f = fixture(t);
  f.start(0);
  f.receipt(53.62,"compact",usage(352636,352397,2101));
  f.add(53.623, "compacted", {});
  f.event(53.624,"token_count",{info:{last_token_usage:{...usage(0,0,0),total_tokens:30421}}});
  f.event(53.625,"task_complete",{turn_id:"a",duration_ms:53624});
  const a=f.read();
  assert.equal(a.compacted,true);
  assert.equal(a.firstTokenMs,null);
  assert.deepEqual([a.input,a.cached,a.output,a.elapsedMs],[352636,352397,2101,53624]);
  assert.equal(a.textRate,null);
});
test("旧记录按累计用量去重，真实零命中与未知分别保留，文本速度剔除工具耗时", (t)=>{
  const f=fixture(t);
  f.start(0);
  const count=(s,u,total)=>f.event(s,"token_count",{info:{last_token_usage:u,total_token_usage:total}});
  count(1,usage(100,0,5),usage(100,0,5));
  count(2,usage(100,0,5),usage(100,0,5));
  assert.equal(f.read().cached,0);
  count(3,usage(100,50,5),usage(200,50,10));
  f.event(4,"item_completed",{turn_id:"a",item:{type:"AgentMessage",id:"x"},content_token_count:80,started_at_ms:1000,completed_at_ms:3000});
  f.event(8,"item_completed",{turn_id:"a",item:{type:"CommandExecution"},content_token_count:100,started_at_ms:4000,completed_at_ms:7000});
  const a=f.read();
  assert.deepEqual([a.input,a.cached,a.textRate],[200,50,40]);
  f.start(9,"b");
  count(10,usage(100,50,5),usage(200,50,10));
  count(11,{input_tokens:100,output_tokens:5},usage(300,50,15));
  assert.equal(f.read().cached,null);
  assert.equal(f.read().input,100);
  assert.equal(f.read().textRate,null);
});
test("拒绝跨会话、目录外和符号链接文件，处理半行、截断及文件替换", (t)=>{
  const f=fixture(t);
  f.start(0);
  const outside=path.join(f.home,"rollout-"+id+".jsonl");
  fs.copyFileSync(f.file,outside);
  const link=path.join(f.home,"sessions","rollout-link-"+id+".jsonl");
  fs.symlinkSync(outside,link);
  for (const rolloutPath of [outside,link]) assert.equal(f.read({rolloutPath}),null);
  assert.equal(f.read({threadId:id.replace("127","128")}),null);
  const str=JSON.stringify({type:"token_usage_record",payload:{thread_id:id,turn_id:"a",usage:usage(300,20,1),response_id:"a"}});
  fs.appendFileSync(f.file,str.slice(0,-3));
  assert.equal(f.read().input,0);
  fs.appendFileSync(f.file,str.slice(-3)+"\n");
  assert.equal(f.read().input,300);
  fs.copyFileSync(outside,f.file);
  assert.equal(f.read().input,0);
  fs.renameSync(outside,f.file);
  f.receipt(8,"x",usage(700,123,0));
  assert.equal(f.read().input,700);
  fs.writeFileSync(f.file,JSON.stringify({type:"session_meta",payload:{id:"other"}})+"\n");
  assert.equal(f.read(),null);
});

test("旧轮的迟到回执和超大工具输出不打断当前轮，计时过滤异常片段", (t) => {
  const f = fixture(t);
  f.start(0);
  f.receipt(1, "old", usage(500, 400, 20));
  f.start(2, "b");
  f.add(3, "response_item", {output: "x".repeat(5 * 1024 * 1024)});
  f.receipt(4, "new", usage(600, 300, 60), {turn_id: "b"});
  f.receipt(5, "old", usage(500, 400, 20));
  f.event(6, "item_completed", {turn_id:"b", item:{type:"AgentMessage",id:"bad"}, content_token_count:100, started_at_ms:10, completed_at_ms:11});
  const a = f.read();
  assert.deepEqual([a.turnId, a.input, a.cached, a.textRate], ["b", 600, 300, null]);
});
