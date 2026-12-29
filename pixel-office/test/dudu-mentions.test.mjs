import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { newMentionTracker, isMention, scanMentions } from '../server/dudu-mentions.mjs';
import { createDudu } from '../server/dudu.mjs';
const now=1_800_000_000_000, user='7';
const task={id:'a',title:'Synthetic task'}, tasks={a:task};
const comment=(id,date,parts=[{type:'tag',user:{id:7}}], extra={})=>({id,date:String(date),comment:parts,user:{username:'Example user'},comment_text:'SECRET BODY',...extra});
const make=()=>newMentionTracker('5:7',now-10000);
test('only structured mention of exact ID qualifies; no comment content is retained',async()=>{
  const tr=make();
  const recent=[comment('1',now-100),comment('2',now-200,[{text:'@7'}]),comment('3',now-300,[{type:'tag',user:{id:8}}]),comment('4',now-20000)];
  assert.equal(isMention(recent[0],user),true);
  assert.equal(isMention(recent[1],user),false);
  let result=await scanMentions({tracking:tr,tasks,user,now,request:async()=>({comments:recent})});
  assert.equal(result.notices.length,1);const n=result.notices[0];
  assert.equal(n.commentId,'1');assert.equal(n.type,'task_mention');assert.match(n.detail,/Example user/);
  assert.doesNotMatch(JSON.stringify({n,tr}),/SECRET BODY/);
  result=await scanMentions({tracking:tr,tasks,user,now:now+30000,request:async()=>({comments:recent})});
  assert.equal(result.notices.length,0);
});
test('recent threaded reply is detected even if parent is older',async()=>{
  const tr=make(), parent=comment('parent',now-50000,[],{reply_count:1});
  const result=await scanMentions({tracking:tr,tasks,user,now,request:async url=>({comments:url.includes('/reply')?[comment('reply',now-100)]:[parent]})});
  assert.equal(result.notices.length,1);assert.equal(result.notices[0].commentId,'reply');assert.equal(result.calls,2);
});
test('pagination resumes across budget and does not miss mention on next page',async()=>{
  const tr=make();
  const first=Array.from({length:25},(_,i)=>comment('p'+i,now-i,[]));
  const history=[comment('target',now-100)];
  const calls=[];
  const request=async url=>{calls.push(url);return {comments:url.includes('start_id=')?history:first};};
  const r1=await scanMentions({tracking:tr,tasks,user,now,maxCalls:1,request});
  assert.equal(r1.notices.length,0);assert.equal(r1.calls,1);
  assert.equal(tr.tasks.a.scan.cursor.id,'p24');assert.equal(tr.tasks.a.checked,undefined);
  const resumed=JSON.parse(JSON.stringify(tr));
  const r2=await scanMentions({tracking:resumed,tasks,user,now:now+30000,maxCalls:1,request});
  assert.match(calls[1],/start_id=p24/);
  assert.match(calls[1],/start=/);
  assert.equal(r2.notices.length,1);assert.equal(r2.notices[0].commentId,'target');
  assert.equal(resumed.tasks.a.checked,now);
});
test('round robin limits requests and visits other assignments; rate limit leaves checkpoint intact',async()=>{
  const tr=make(), many=Object.fromEntries(['a','b','c'].map(k=>[k,{id:k,title:k}]));
  const calls=[];
  for(let i=0;i<3;i++)await scanMentions({tracking:tr,tasks:many,user,now:now+i*30000,maxCalls:1,request:async url=>{calls.push(url);return {comments:[]};}});
  assert.deepEqual(calls,['/task/a/comment','/task/b/comment','/task/c/comment']);
  const before=tr.tasks.a.checked;
  const r=await scanMentions({tracking:tr,tasks:many,user,now:now+90000,request:async()=>{const e=new Error('rate');e.status=429;throw e;}});
  assert.equal(r.calls,1);assert.equal(r.limited,true);assert.equal(tr.tasks.a.checked,before);
});
test('local integration preserves quiet baseline and detects new mention after restart without storing body',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'mentions-test-')),configFile=path.join(dir,'cfg.json'),stateFile=path.join(dir,'state.json');
  fs.writeFileSync(configFile,JSON.stringify({clickup:{teamId:'5',userId:'7',token:'fake'}}));
  let clock=now,comments=[comment('old',now-1000)];
  const fetcher=async url=>url.includes('/comment')?Response.json({comments}):Response.json({tasks:[{id:'a',name:task.title,status:{status:'Testing'},assignees:[{id:7}]}],last_page:true});
  try {
    let a=createDudu({enabled:true,configFile,stateFile,clock:()=>clock,fetcher});await a.poll();
    assert.equal(a.snapshot().notices.length,0);assert.equal(a.snapshot().sources.mentions.state,'ok');
    clock+=30000;comments=[comment('fresh',clock-100),...comments];
    a=createDudu({enabled:true,configFile,stateFile,clock:()=>clock,fetcher});await a.poll();
    assert.equal(a.snapshot().notices.length,1);assert.equal(a.snapshot().notices[0].commentId,'fresh');
    clock+=30000;await a.poll();assert.equal(a.snapshot().notices.length,1);
    assert.doesNotMatch(fs.readFileSync(stateFile,'utf8'),/SECRET BODY|fake/);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
