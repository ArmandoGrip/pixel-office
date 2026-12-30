import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createJournal,metrics,monthlyUtilization} from "../server/journal.mjs";
const team={list:()=>[{id:"a",name:"Agent A",role:"QA",projectId:"p"},{id:"b",name:"Agent B",role:"Dev",projectId:"p"}],get:id=>team.list().find(m=>m.id===id),project:id=>id==="p"?{name:"Project"}:null};
const fixture=t=>{const archiveRoot=fs.mkdtempSync(path.join(os.tmpdir(),"office-journal-"));t.after(()=>fs.rmSync(archiveRoot,{recursive:true,force:true}));let at=Date.UTC(2026,11,30,12);const now=()=>at;return {archiveRoot,team,now,advance:ms=>at+=ms};};
const task=(n,staff="st-a")=>({n,staff,team:staff?[staff]:[],projectId:"p",task:"Synthetic task "+n,folder:"private folder",text:"private answer",files:["private attachment"],status:"waiting"});
const decide=(j,e,decision="accepted")=>{j.decide({id:e.id,version:e.revision,decision});return j.report({days:0}).entries.find(v=>v.id===e.id);};
const assess=(j,e,person,decision="accepted",other={})=>j.assess({id:e.id,revision:e.revision,person,decision,baselineHours:20,reviewHours:5,hourlyRate:30,aiCost:100,...other});
test("ROI only counts explicit accepted value, rejected costs, and weighted totals",()=>{
  assert.deepEqual(metrics([{decision:"accepted",baselineHours:20,reviewHours:5,hourlyRate:30,aiCost:100}]),{reviewed:1,accepted:1,value:600,cost:250,net:350,hours:15,roi:140});
  const m=metrics([{decision:"accepted",baselineHours:20,reviewHours:5,hourlyRate:30,aiCost:100},{decision:"rejected",baselineHours:20,reviewHours:1,hourlyRate:30,aiCost:20},{decision:"pending",baselineHours:99,reviewHours:0,hourlyRate:999,aiCost:1}]);
  assert.equal(m.roi,100);assert.equal(m.net,300);assert.equal(m.hours,14);assert.equal(m.accepted,1);
  assert.equal(metrics([{decision:"accepted",baselineHours:3,reviewHours:0,hourlyRate:30,aiCost:0}]).roi,null);
});
test("journal preserves legacy duplicate numbers by unique ID and new allocations continue",t=>{
  const f=fixture(t);let j=createJournal(f),a=task(1);
  j.sync(a);assert.throws(()=>assess(j,j.report().entries[0],"st-a"),/дождитесь/);
  a.status="done";a.endedAt=f.now();j.sync(a);
  let e=j.report().entries[0];assert.equal(e.people.length,1);assert.ok(!JSON.stringify(e).includes("private"));
  assert.equal(j.report().ranking.find(p=>p.id==="st-a").roi,null);
  assert.throws(()=>assess(j,e,"st-a"),/Сначала примите/);e=decide(j,e);
  e=assess(j,e,"st-a");assert.equal(j.report().ranking.find(p=>p.id==="st-a").roi,140);
  assert.throws(()=>assess(j,e,"st-b"),/не участвовал/);
  assert.throws(()=>assess(j,e,"st-a","accepted",{aiCost:-1}),/числовых/);
  j=createJournal(f);assert.equal(j.report().entries[0].id,e.id);
  const b=task(1);j.sync(b);assert.notEqual(b.journalId,a.journalId);
  j=createJournal(f);assert.equal(j.report().entries.find(v=>v.id===b.journalId).status,"interrupted");
  assert.equal(j.allocateNumber(),2);
  const ranking=j.report().ranking.find(p=>p.id==="st-a");assert.equal(ranking.roi,140);assert.equal(ranking.pending,1);assert.equal(ranking.rankable,false);
});
test("rework invalidates the previous decision; reviews use the revision; old active work stays visible",t=>{
  const f=fixture(t),j=createJournal(f),a=task(1,null);j.sync(a);
  a.team.push("st-a","st-a");a.status="running";j.sync(a,{active:true,extra:{id:"cc-temp",name:"Temporary"}});
  f.advance(10*86400000);assert.equal(j.report({days:7}).entries.length,1);
  a.status="done";a.endedAt=f.now();j.sync(a);let e=j.report().entries[0];
  assert.deepEqual(e.people.map(p=>p.id),["boss","st-a","cc-temp"]);
  e=decide(j,e);const stale=e;e=assess(j,e,"st-a");assert.throws(()=>assess(j,stale,"boss"),/изменилась/);
  j.sync(a,{active:true,reopen:true});assert.equal(j.report().ranking.find(p=>p.id==="st-a").roi,null);
  assert.throws(()=>assess(j,j.report().entries[0],"st-a"),/дождитесь/);
  a.status="failed";a.endedAt=f.now();j.sync(a);
  e=j.report().entries[0];assert.equal(e.reviews[0].decision,"pending");
  assert.throws(()=>assess(j,e,"st-a"),/не может быть принят/);
  e=decide(j,e,"rejected");assess(j,e,"st-a","rejected");assert.equal(j.report().ranking.find(p=>p.id==="st-a").roi,-100);
  f.advance(8*86400000);assert.equal(j.report().entries.length,0);assert.equal(j.report({days:0}).entries.length,1);
});

test("monthly utilization counts unique observed weekdays, separately counts weekends and ignores unsupported identities",()=>{
  // The local calendar is intentional: Dec 1–30, 2026 has 22 weekdays.
  const at=new Date(2026,11,30,12).getTime(),task="synthetic",entries=new Map([[task,{people:[{id:"st-a"},{id:"st-b"},{id:"cc-temp"}]}]]);
  const row=(day,overrides={})=>({task,who:"st-a",day,input:1,output:1,cacheRead:0,cacheWrite:0,calls:1,...overrides});
  const rows=[
    row("2026-12-01"),row("2026-12-30"),row("2026-12-30",{model:"other","calls":9}),
    row("2026-12-05"),row("2026-12-06"),row("2026-12-06"),
    row("2026-11-30"),row("2026-12-31"),row("2026-12-02",{input:0,output:0}),
    row("2026-12-03",{calls:0}),row("2026-12-04",{task:"old-unlinked"}),
    row("2026-12-07",{who:"st-not-assigned"}),row("2026-12-08",{who:"sub"}),
    row("2026-12-09",{who:"st-b"}),row("2026-12-12",{who:"st-b"}),
  ];
  const m=monthlyUtilization(entries,rows,at);
  assert.deepEqual(m("st-a"),{periodDays:30,workDays:22,activeWorkDays:2,weekendDays:2,percent:9.09});
  assert.deepEqual(m("st-b"),{periodDays:30,workDays:22,activeWorkDays:1,weekendDays:1,percent:4.55});
  assert.equal(m("st-unused").percent,0);assert.equal(m("cc-temp").percent,null);
  assert.equal(monthlyUtilization(entries,[],at)("st-a").percent,null);
  assert.equal(monthlyUtilization(entries,[row("2026-11-30")],at)("st-a").percent,null);
});

test("utilization covers recent work independent of the selected ROI period and excludes idle or queued tasks",t=>{
  const f=fixture(t),day=ms=>{
    const d=new Date(ms),pad=n=>String(n).padStart(2,"0");
    while(d.getDay()===0||d.getDay()===6)d.setDate(d.getDate()-1);
    return d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate());
  };
  let j=createJournal(f),a=task(1),b=task(2,"st-b");
  j.sync(a);a.status="done";a.endedAt=f.now();j.sync(a);
  j.sync(b);
  f.advance(8*86400000);
  const rows=[{task:a.journalId,who:"st-a",day:day(a.endedAt),calls:1,input:1,output:2,cacheRead:0,cacheWrite:0}];
  const seven=j.report({days:7,usage:rows}),all=j.report({days:0,usage:rows});
  assert.ok(!seven.entries.some(e=>e.id===a.journalId));
  assert.equal(seven.ranking.find(p=>p.id==="st-a").utilization.activeWorkDays,1);
  assert.deepEqual(seven.ranking.find(p=>p.id==="st-a").utilization,all.ranking.find(p=>p.id==="st-a").utilization);
  assert.equal(seven.ranking.find(p=>p.id==="st-b").utilization.activeWorkDays,0);
  assert.equal(seven.ranking.find(p=>p.id==="st-b").utilization.percent,0);
  assert.equal(j.report().ranking.find(p=>p.id==="st-a").utilization.percent,null);
  j=createJournal(f);
  assert.deepEqual(j.report({days:0,usage:rows}).ranking.find(p=>p.id==="st-a").utilization,
    all.ranking.find(p=>p.id==="st-a").utilization);
});

test("employee-specific history includes all completed and active entries, never other participants' assessments or tokens",t=>{
 const f=fixture(t),j=createJournal(f),a=task(1);a.team.push("st-b");j.sync(a);
 a.status="done";a.endedAt=f.now();j.sync(a);
 let e=j.report().entries[0];e=decide(j,e);e=assess(j,e,"st-a");assess(j,e,"st-b","accepted",{baselineHours:777777});
 f.advance(10*86400000);
 const b=task(2);j.sync(b);b.status="failed";b.endedAt=f.now();j.sync(b);
 const c=task(3);j.sync(c);const d=task(4,"st-b");j.sync(d);
 const usage=[{task:a.journalId,who:"st-a",input:10,output:12,cacheRead:2,cacheWrite:1},{task:a.journalId,who:"st-b",input:99999,output:1}];
 const stats=j.personReport("st-a",{usage});
 assert.equal(stats.allTime.done,1);assert.equal(stats.allTime.unsuccessful,1);assert.equal(stats.allTime.active,1);
 assert.equal(stats.weekly.done,0);assert.equal(stats.weekly.total,1);assert.equal(stats.allTime.roi,140);assert.equal(stats.allTime.pending,1);
 assert.equal(stats.entries.length,3);assert.ok(stats.entries.every(e=>!("people" in e)&&!("reviews" in e)&&!("revision" in e)));
 const own=stats.entries.find(e=>e.id===a.journalId);
 assert.equal(own.tokens,25);assert.equal(own.review.baselineHours,20);
 assert.ok(!JSON.stringify(stats).includes("777777"));assert.ok(!JSON.stringify(stats).includes("Agent B"));
 assert.equal(j.personReport("st-b",{usage}).entries.find(e=>e.id===a.journalId).tokens,100000);
 assert.throws(()=>j.personReport("unknown"),/не найден/);
});


test("next task number uses all legacy history, stays unique after restart and never reuses a reserved number",t=>{
 const f=fixture(t),j=createJournal(f);
 const a=task(42);a.status="done";a.endedAt=f.now();j.sync(a);
 f.advance(86400000);const b=task(1);b.status="done";b.endedAt=f.now();j.sync(b);
 assert.equal(j.allocateNumber(),43);
 // Reservation exists even when the process stopped before a journal record.
 let reopened=createJournal(f);assert.equal(reopened.allocateNumber(),44);
 // Two journal handles sharing the same archive use the same markers.
 assert.equal(j.allocateNumber(),45);assert.equal(reopened.allocateNumber(),46);
 const c=task(47);c.n=reopened.allocateNumber();assert.equal(c.n,47);reopened.sync(c);
 c.status="done";c.endedAt=f.now();reopened.sync(c);
 const after=createJournal(f);assert.equal(after.allocateNumber(),48);
 assert.equal(after.taskState(a.journalId).no,42);assert.equal(after.taskState(b.journalId).no,1);
 assert.equal(after.taskState(c.journalId).no,47);
});


test("journal exposes only evaluation coverage separately from acceptance, including partial reviews and rework",t=>{
 const f=fixture(t),j=createJournal(f),a=task(j.allocateNumber());
 a.team.push("st-b");j.sync(a);a.status="done";a.endedAt=f.now();j.sync(a);
 let m=j.taskState(a.journalId);assert.equal(m.outcome,"awaiting_review");assert.equal(m.assessmentStatus,"none");
 let e=decide(j,j.report({days:0}).entries[0]);m=j.taskState(a.journalId);
 assert.equal(m.outcome,"accepted");assert.equal(m.assessmentStatus,"none");assert.equal(m.participantCount,2);
 e=j.assess({id:e.id,revision:e.revision,person:"st-a",decision:"pending",baselineHours:10,actualHours:2,reviewHours:null,hourlyRate:null,aiCost:null});
 assert.equal(j.taskState(a.journalId).assessmentStatus,"none","draft hours are not a completed assessment");
 e=assess(j,e,"st-a");
 assert.equal(j.taskState(a.journalId).assessmentStatus,"partial");
 assert.equal(j.taskState(a.journalId).assessedParticipants,1);
 e=assess(j,e,"st-b");
 m=j.taskState(a.journalId);assert.equal(m.assessmentStatus,"complete");assert.equal(m.assessedParticipants,2);
 assert.doesNotMatch(JSON.stringify(m),/baselineHours|hourlyRate|aiCost|reviews|taskROI/);
 j.sync(a,{active:true,reopen:true});
 assert.equal(j.taskState(a.journalId).assessmentStatus,"none");
 a.status="failed";j.sync(a);e=decide(j,j.report({days:0}).entries[0],"rejected");
 e=assess(j,e,"st-a","rejected");assert.equal(j.taskState(a.journalId).outcome,"rejected");assert.equal(j.taskState(a.journalId).assessmentStatus,"partial");
});
