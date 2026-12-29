import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {collect,agenda,reconcile,makeBrief,createSecretary,normalizeConfig,taskKind,dayOf} from "../server/secretary.mjs";
const OWNER="11111111-2222-3333-4444-555555555555",cfg=normalizeConfig({boardIds:["123"],ownerFieldIds:[OWNER],morning:"09:00",evening:"18:00"}),c={teamId:"456",userId:"789",token:"fixture-only"};
const now=new Date(2026,11,30,10).getTime(),yesterday=now-86400000,tomorrow=now+86400000;
function raw(id,props={}){
  return {id,name:"Synthetic "+id,status:{status:"working on",type:"custom"},assignees:[],custom_fields:[],date_created:String(yesterday),date_updated:String(now),description:"private explanation",list:{name:"Sample list"},...props};
}
const owner={id:OWNER,type:"users",value:[{id:789}]},assigned={id:789,username:"Synthetic user"};
function source({second=false,fail=false,ignored=false}={}){
  const calls=[];
  const data={
    assigned:[raw("a",{assignees:[assigned],due_date:String(now),custom_fields:[owner]}),raw("b",{assignees:[assigned],due_date:String(yesterday),status:second?{status:"production",type:"done"}:{status:"working on",type:"custom"},date_done:second?String(now):null})],
    owned:[raw("a",{assignees:[assigned],due_date:String(now),custom_fields:[owner]}),raw("c",{custom_fields:[owner],due_date:String(tomorrow)})],
    board:[raw("a",{assignees:[assigned],custom_fields:[owner],due_date:String(now)}),raw("d",{status:{status:"not doing",type:"done"},date_closed:String(now)}),raw("e",{status:{status:"done",type:"done"},date_done:String(now)}),...(second?[raw("new",{date_created:String(now+1),due_date:String(now)})]:[])]
  };
  return {calls,fetcher:async(url,init)=>{
    const u=new URL(url);assert.equal(u.origin,"https://api.clickup.com");assert.equal(init.method,undefined);assert.equal(init.headers.Authorization,c.token);assert.equal(init.redirect,"error");
    const q=u.searchParams;assert.equal(q.get("subtasks"),"true");assert.equal(q.get("include_closed"),"true");
    let source=u.pathname.includes("/list/")?"board":q.has("assignees[]")?"assigned":"owned";
    if(source==="board")assert.equal(q.get("include_timl"),"true");
    if(source==="owned")assert.deepEqual(JSON.parse(q.get("custom_fields")),[{field_id:OWNER,operator:"ANY",value:[789]}]);
    calls.push(source+":"+q.get("page"));
    if(fail&&source==="board")return {ok:false,status:403};
    const list=source==="owned"&&ignored?[raw("unrelated")]:data[source];
    const page=Number(q.get("page"));return {ok:true,json:async()=>({tasks:page===0?list.slice(0,1):list.slice(1),last_page:page===1})};
  }};
}
test("owner OR assignee and selected board include subtasks/closed/multi-list; no duplicates or raw descriptions",async()=>{
  const mock=source(),scan=await collect(c,cfg,mock.fetcher);
  assert.equal(scan.tasks.length,5);const a=scan.tasks.find(t=>t.id==="a");
  assert.ok(a.owner&&a.assignee);assert.deepEqual(a.boards,["123"]);assert.equal(scan.tasks.find(t=>t.id==="c").owner,true);
  assert.deepEqual(mock.calls,["assigned:0","assigned:1","owned:0","owned:1","board:0","board:1"]);
  assert.ok(!JSON.stringify(scan).includes("private explanation"));assert.ok(!JSON.stringify(scan).includes(c.token));
  const personal=agenda(scan.tasks,now,"personal"),board=agenda(scan.tasks,now,"board");
  assert.equal(personal.total,3);assert.equal(personal.dueToday.length,1);assert.equal(personal.overdue.length,1);assert.equal(personal.future.length,1);
  assert.equal(board.total,3);assert.deepEqual(board.completed.map(t=>t.id),["e"]);assert.deepEqual(board.cancelled.map(t=>t.id),["d"]);
  assert.equal(taskKind("failed","unstarted"),"open");
});
test("change notes, completion and newly scoped tasks, daily brief once, no initial flood",async()=>{
  const a=await collect(c,cfg,source().fetcher);
  let state=reconcile({scope:null},a,now);assert.equal(state.notes.length,0);
  makeBrief(state,cfg,now);makeBrief(state,cfg,now+60000);assert.equal(state.briefs.length,1);
  const b=await collect(c,cfg,source({second:true}).fetcher);
  state=reconcile(state,b,now+120000);assert.equal(state.notes.filter(n=>n.type==="change").length,1);assert.equal(state.notes.filter(n=>n.type==="new").length,1);
  assert.ok(state.notes.some(n=>n.detail.includes("production")));assert.ok(state.notes.some(n=>n.taskId==="new"));
  assert.deepEqual(agenda(state.tasks,now+120000,"personal").completed.map(t=>t.id),["b"]);
  makeBrief(state,cfg,new Date(2026,11,30,19).getTime());assert.equal(state.briefs.length,2);
  assert.equal(state.briefs[1].type,"evening");
  const next=reconcile(state,b,now+180000);assert.equal(next.notes.length,state.notes.length);
});
test("partial scans and ignored Owner filters are never accepted as complete",async()=>{
  await assert.rejects(collect(c,cfg,source({fail:true}).fetcher),/ClickUp API/);
  await assert.rejects(collect(c,cfg,source({ignored:true}).fetcher),/owner filter/);
});
test("last good register, notes, read state and daily schedule persist; credentials stay private",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"secretary-fixture-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const configFile=path.join(dir,"secretary-config.json"),stateFile=path.join(dir,"secretary-state.json"),clickupFile=path.join(dir,"dudu-config.json");
  fs.writeFileSync(configFile,JSON.stringify(cfg));fs.writeFileSync(clickupFile,JSON.stringify({clickup:c}));
  let time=now,mock=source(),notifications=[];
  const args={enabled:true,configFile,stateFile,clickupFile,clock:()=>time,fetcher:(...a)=>mock.fetcher(...a),notifications:()=>notifications};
  let secretary=createSecretary(args);await secretary.poll(true);
  let data=secretary.snapshot();assert.equal(data.health,"ok");assert.equal(data.tasks.length,5);assert.equal(data.notes.length,1);
  secretary.readBriefs([data.notes[0].id]);assert.equal(secretary.snapshot(true).unread,0);
  time+=360001;mock=source({second:true});notifications=[{id:"synthetic-mention",type:"task_mention",title:"Mention",detail:"A colleague",at:time,taskId:"a"},{id:"synthetic-duplicate",type:"task_change",title:"Duplicate",detail:"Do not duplicate",at:time,taskId:"b"}];
  await secretary.poll(true);data=secretary.snapshot();assert.equal(data.notes.filter(n=>n.type==="task_mention").length,1);assert.equal(data.notes.filter(n=>n.id==="synthetic-duplicate").length,0);
  const goodAt=data.checkedAt,goodTasks=data.tasks.length;time+=360001;mock=source({fail:true});await secretary.poll(true);
  assert.equal(secretary.snapshot().health,"error");assert.equal(secretary.snapshot().checkedAt,goodAt);assert.equal(secretary.snapshot().tasks.length,goodTasks);
  assert.ok(!JSON.stringify(secretary.snapshot()).includes(c.token));
  secretary=createSecretary(args);assert.equal(secretary.snapshot().tasks.length,goodTasks);assert.equal(secretary.snapshot().notes.filter(n=>n.type==="task_mention").length,1);
  assert.equal(secretary.snapshot().briefs.length,1);assert.equal(secretary.snapshot().notes.find(n=>n.type==="brief").read,true);
  assert.ok(!JSON.stringify(secretary.snapshot(true)).includes("Synthetic a"));
});
test("configuration is bounded and ignores arbitrary URLs or token injection",()=>{
  assert.throws(()=>normalizeConfig({...cfg,boardIds:["https://example.com"]}),/ID/);
  assert.throws(()=>normalizeConfig({...cfg,morning:"18:00",evening:"09:00"}),/время/);
  assert.deepEqual(normalizeConfig({...cfg,token:"never stored",url:"https://example.com"}),cfg);
});
