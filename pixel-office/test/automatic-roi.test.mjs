import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {createJournal} from "../server/journal.mjs";
const team={list:()=>[{id:"a",name:"A",role:"Dev",projectId:""},{id:"b",name:"B",role:"QA",projectId:""}],get:id=>team.list().find(m=>m.id===id),project:()=>null};
test("manual equivalent is the only input; real timing, budget share, salary, approval, rework and restart are independent",t=>{
 const archiveRoot=fs.mkdtempSync(path.join(os.tmpdir(),"roi-auto-"));t.after(()=>fs.rmSync(archiveRoot,{recursive:true,force:true}));
 let at=new Date(2026,11,30,12).getTime(),now=()=>at;
 let j=createJournal({archiveRoot,team,now});
 j.payroll.update({version:0,salaries:[{id:"st-a",monthly:5280},{id:"st-b",monthly:1760}],aiMonthlyBudget:100});
 const task={n:j.allocateNumber(),staff:"st-a",team:["st-a","st-b"],task:"Synthetic review",status:"waiting",workTiming:{}};
 j.sync(task);at+=3600000;task.status="running";j.sync(task);
 at+=7200000;task.status="done";task.endedAt=at;
 task.workTiming={"st-a":{actualMs:3600000,reviewMs:1800000,startedAt:at-7200000,endedAt:at,incomplete:false},"st-b":{actualMs:1800000,reviewMs:0,startedAt:at-1800000,endedAt:at,incomplete:false}};
 j.sync(task);
 const id=task.journalId;
 let usage=[{task:id,who:"st-a",day:"2026-12-30",input:25},{task:id,who:"st-b",day:"2026-12-30",input:50},{task:"unlinked",who:"sub",day:"2026-12-30",input:25}];
 let e=j.taskReport({usage}).entries[0];assert.equal(e.outcome,"awaiting_review");assert.equal(e.effortHours,1.5);
 at+=8*3600000;j.decide({id,version:e.decisionVersion,decision:"accepted"});
 e=j.assessmentTask(id,{usage});assert.equal(e.decisionAt,at);assert.equal(e.automaticInputs["st-a"].actualHours,1);assert.equal(e.automaticInputs["st-a"].reviewHours,.5);
 e=j.assess({id,revision:e.revision,person:"st-a",automatic:true,baselineHours:20,aiCost:9000,actualHours:9000,reviewHours:9000,hourlyRate:9000,decision:"rejected"},{usage});
 const a=e.reviews.find(r=>r.person==="st-a");assert.equal(a.decision,"accepted");assert.equal(a.hourlyRate,30);assert.equal(a.aiCost,25);assert.equal(a.actualHours,1);assert.equal(a.reviewHours,.5);
 assert.equal(e.taskROI.cost,25);assert.equal(e.taskROI.roi,2300);assert.equal(e.taskROI.hours,18.5);
 assert.equal(j.taskReport({usage}).entries[0].assessmentStatus,"partial");
 e=j.assess({id,revision:e.revision,person:"st-b",automatic:true,baselineHours:4},{usage});
 assert.equal(e.taskROI.cost,75);assert.equal(e.taskROI.value,640);assert.equal(e.taskROI.hours,22);
 assert.equal(j.taskReport({usage}).entries[0].assessmentStatus,"complete");
 assert.doesNotMatch(JSON.stringify(j.taskReport({usage})),/hourlyRate|aiCost|reviews|taskROI/);
 assert.equal(j.personReport("st-a",{usage}).entries[0].review.aiCost,25);
 // Same month: more observed usage reduces allocated share without modifying history.
 usage=[...usage,{task:"new",who:"st-a",day:"2026-12-30",input:100}];
 assert.equal(j.assessmentTask(id,{usage}).reviews[0].aiCost,12.5);
 j=createJournal({archiveRoot,team,now});
 assert.equal(j.assessmentTask(id,{usage}).reviews[0].baselineHours,20);
 const before=j.assessmentTask(id,{usage}).revision;
 j.sync(task,{active:true,reopen:true});assert.equal(j.taskReport({usage}).entries[0].outcome,"in_progress");
 assert.throws(()=>j.assess({id,revision:before,person:"st-a",automatic:true,baselineHours:20},{usage}),/дождитесь|изменилась/);
 task.status="done";at+=3600000;task.endedAt=at;task.workTiming["st-a"].reviewMs+=3600000;j.sync(task);
 const current=j.taskReport({usage}).entries[0];j.decide({id,version:current.decisionVersion,decision:"accepted"});
 e=j.assessmentTask(id,{usage});assert.equal(e.automaticInputs["st-a"].reviewHours,1.5);assert.equal(e.reviews[0].decision,"pending");
});
test("no salary or observed usage does not prevent saving the manual equivalent; missing history stays unknown",t=>{
 const archiveRoot=fs.mkdtempSync(path.join(os.tmpdir(),"roi-auto-unknown-"));t.after(()=>fs.rmSync(archiveRoot,{recursive:true,force:true}));
 const j=createJournal({archiveRoot,team});const task={n:1,staff:"st-a",team:["st-a"],task:"No telemetry",status:"done",workTiming:{}};
 j.sync(task);const id=task.journalId;j.decide({id,version:j.taskState(id).decisionVersion,decision:"accepted"});
 let e=j.assess({id,revision:j.taskState(id).decisionVersion,person:"st-a",automatic:true,baselineHours:3,aiCost:0,actualHours:0});
 assert.equal(e.reviews[0].baselineHours,3);assert.equal(e.reviews[0].hourlyRate,null);assert.equal(e.reviews[0].actualHours,null);assert.equal(e.reviews[0].aiCost,null);assert.equal(e.taskROI.roi,null);
 assert.equal(j.taskReport().entries[0].assessmentStatus,"none");
});

test("the virtual coordinator has an optional human-equivalent salary in accountant settings",t=>{
 const archiveRoot=fs.mkdtempSync(path.join(os.tmpdir(),"roi-boss-rate-"));t.after(()=>fs.rmSync(archiveRoot,{recursive:true,force:true}));
 const j=createJournal({archiveRoot,team});
 assert.equal(j.payroll.report().people.find(p=>p.id==="boss").monthly,null);
 j.payroll.update({version:0,salaries:[{id:"boss",monthly:3520}]});
 assert.equal(j.payroll.rate("boss").hourlyRate,20);
});
