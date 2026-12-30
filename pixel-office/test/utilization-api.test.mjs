import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";

test("the authenticated live journal routes expose cached actual utilization without writing to ClickUp or invoking a model",{timeout:15000},async t=>{
  const home=await fs.mkdtemp(path.join(os.tmpdir(),"office-utilization-api-")),archive=path.join(home,"archive");
  let child;
  t.after(async()=>{
    if(child&&child.exitCode===null){const exited=new Promise(r=>child.once("exit",r));child.kill();await exited;}
    await fs.rm(home,{recursive:true,force:true});
  });
  const task=crypto.randomUUID(),session=crypto.randomUUID(),when=new Date();when.setHours(12,0,0,0);
  while(when.getDay()===0||when.getDay()===6)when.setDate(when.getDate()-1);
  const pad=n=>String(n).padStart(2,"0"),day=when.getFullYear()+"-"+pad(when.getMonth()+1)+"-"+pad(when.getDate());
  const qa={id:"st-qa",name:"QA",role:"QA",projectId:""};
  await fs.mkdir(path.join(archive,".journal"),{recursive:true});await fs.mkdir(path.join(archive,".usage"),{recursive:true});
  await fs.writeFile(path.join(archive,".journal",task+".json"),JSON.stringify({
    id:task,no:1,title:"Synthetic finished task",createdAt:+when-60000,endedAt:+when,projectId:"",
    project:"Common",people:[qa],reviews:[],revision:0,decisionRequired:true,status:"done",workTiming:{"st-qa":{actualMs:3600000,reviewMs:1800000,startedAt:+when-5400000,endedAt:+when,incomplete:false}}
  }));
  // This is the persisted synthetic usage format existing installations already use.
  await fs.writeFile(path.join(archive,".usage",session+".json"),JSON.stringify({
    v:1,owner:{who:"st-qa",name:"QA",role:"QA"},runs:[{id:task,title:"Synthetic",at:+when}],
    files:{main:{who:"st-qa",name:"QA",role:"QA",rows:[{run:0,day,model:"synthetic",input:5,output:10,cacheRead:0,cacheWrite:0,calls:1}]}}
  }));
  const listener=net.createServer();await new Promise(r=>listener.listen(0,"127.0.0.1",r));
  const port=listener.address().port;await new Promise(r=>listener.close(r));
  const server=fileURLToPath(new URL("../server/server.mjs",import.meta.url));
  child=spawn(process.execPath,[server,"--tasks",home,"--port",String(port),"--archive",archive,
    "--team-file",path.join(home,"team.json"),"--claude-dir",path.join(home,"claude-logs"),
    "--sessions-dir",path.join(home,"codex-logs"),"--copies-dir",path.join(home,"copies"),"--walk-every","0"],
    {env:{...process.env,HOME:home,USERPROFILE:home},stdio:["ignore","pipe","pipe"]});
  let code="";const codeFile=path.join(home,".pixel-office","auth",port+".key");
  for(let i=0;i<80;i++){try{code=(await fs.readFile(codeFile,"utf8")).trim();if(code)break;}catch{}await sleep(50);}
  assert.ok(code);
  const base="http://127.0.0.1:"+port,login=await fetch(base+"/api/auth/login",{method:"POST",
    headers:{Origin:base,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code})});
  assert.equal(login.status,200);const cookie=login.headers.get("set-cookie").split(";")[0];
  const request=(endpoint,body,headers={})=>fetch(base+"/api/boss"+endpoint,{method:"POST",
    headers:{Origin:base,Cookie:cookie,"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
  assert.equal((await request("/journal",{summary:true},{Cookie:""})).status,401);
  assert.equal((await request("/journal",{summary:true},{Origin:"https://foreign.example"})).status,403);
  const summary=await(await request("/journal",{summary:true})).json();
  const full=await(await request("/journal",{days:30})).json();
  const m=summary.ranking.find(r=>r.id==="st-qa").utilization;
  assert.equal(m.activeWorkDays,1);assert.equal(m.weekendDays,0);
  assert.equal(m.percent,Math.round(10000/m.workDays)/100);
  assert.deepEqual(m,full.ranking.find(r=>r.id==="st-qa").utilization);
  assert.equal(summary.entries,undefined);
  assert.equal(summary.ranking.find(r=>r.id==="st-designer").utilization.percent,0);
  assert.equal((await request("/journal/person",{person:"st-qa"},{Cookie:""})).status,401);
  assert.equal((await request("/journal/person",{person:"st-qa"},{Origin:"https://foreign.example"})).status,403);
  const own=await(await request("/journal/person",{person:"st-qa"})).json();
  assert.equal(own.person.id,"st-qa");assert.deepEqual(own.utilization,m);
  assert.equal(own.entries.length,1);assert.equal(own.entries[0].tokens,15);assert.equal(own.entries[0].review,null);
  assert.equal(own.entries[0].people,undefined);assert.equal(own.ranking,undefined);
  assert.equal((await request("/journal/person",{person:"nonexistent"})).status,404);
  const ledger=await(await request("/journal/tasks",{days:0})).json();
  assert.equal(ledger.ranking,undefined);assert.equal(ledger.entries[0].utilization,undefined);
  assert.equal(ledger.entries[0].outcome,"awaiting_review");
  assert.equal((await request("/payroll",{},{Cookie:""})).status,401);
  assert.equal((await request("/payroll/save",{},{Origin:"https://foreign.example"})).status,403);
  const payroll=await(await request("/payroll",{})).json();assert.equal(payroll.hoursPerMonth,176);assert.equal(payroll.aiMonthlyBudget,100);
  const salary={version:payroll.version,salaries:[{id:"st-qa",monthly:5280}],aiMonthlyBudget:100};
  const saved=await(await request("/payroll/save",salary)).json();assert.equal(saved.people.find(p=>p.id==="st-qa").hourlyRate,30);
  assert.equal((await request("/payroll/save",salary)).status,409);
  const decision={id:task,version:ledger.entries[0].decisionVersion,decision:"accepted"};
  const accepted=await(await request("/journal/decide",decision)).json();assert.equal(accepted.outcome,"accepted");
  assert.ok(accepted.decisionAt>0);assert.equal((await request("/journal/decide",decision)).status,409);
  const assessed=await request("/journal/assess",{id:task,revision:accepted.decisionVersion,person:"st-qa",automatic:true,baselineHours:20});
  assert.equal(assessed.status,200);assert.equal((await assessed.json()).reviews[0].hourlyRate,30);
  const rated=await(await request("/journal/person",{person:"st-qa"})).json();assert.equal(rated.allTime.roi,500);assert.equal(rated.allTime.hours,18.5);assert.equal(rated.entries[0].review.aiCost,100);assert.equal(rated.entries[0].review.actualHours,1);assert.equal(rated.entries[0].review.reviewHours,0.5);assert.equal(rated.entries[0].outcome,"accepted");
  assert.doesNotMatch(JSON.stringify(rated),/5280/);
  const tasksOnly=await(await request("/journal/tasks",{days:0})).json();assert.equal(tasksOnly.entries[0].decisionAt,accepted.decisionAt);assert.equal(tasksOnly.entries[0].assessmentStatus,"complete");assert.doesNotMatch(JSON.stringify(tasksOnly),/hourlyRate|aiCost|5280|reviews/);
  const archiveList=await(await request("/archive/list",{})).json();assert.doesNotMatch(JSON.stringify(archiveList),/payroll.json/);
});
