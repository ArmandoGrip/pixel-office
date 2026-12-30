/** Local, boss-only task journal. No answers, attachments, paths, or credentials.
 * The owner supplies the human-equivalent hours; tracked execution and the
 * allocation of a configured monthly AI budget are derived locally. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { hasSecret } from "./archive.mjs";
import { createPayroll } from "./payroll.mjs";
import { monthlyAiCosts } from "./ai-budget.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FINAL=new Set(["done","failed","stopped","interrupted"]);
const clean=(s,n=240)=>hasSecret(String(s||""))?"[скрыто]":String(s||"").replace(/\s+/g," ").trim().slice(0,n);
const currencyRound=n=>Math.round(n*100)/100;
const NUMBERS=["baselineHours","reviewHours","hourlyRate","aiCost"];
const numeric=v=>typeof v==="number"&&Number.isFinite(v)&&v>=0;
const completeReview=a=>a&&["accepted","rejected"].includes(a.decision)&&(a.automatic?["baselineHours","hourlyRate","aiCost"]:NUMBERS).every(k=>numeric(a[k]));
const msHours=ms=>numeric(ms)?Math.round(ms/3600000*10000)/10000:null;
const outcome=e=>FINAL.has(e.status)?e.taskDecision?.decision||"awaiting_review":"in_progress";
const lifecycle=e=>({outcome:outcome(e),startedAt:e.startedAt??null,decisionAt:FINAL.has(e.status)?e.taskDecision?.at??null:null});
const effectiveReview=(e,r)=>r&&e.taskDecision?.decision==="rejected"&&r.decision==="accepted"?{...r,decision:"rejected"}:r;
const reviewOf=(e,id)=>effectiveReview(e,e.reviews.find(r=>r.person===id)||null);
export class JournalError extends Error { constructor(status,message){super(message);this.status=status;} }

export function metrics(items) {
  let reviewed=0,accepted=0,value=0,cost=0,hours=0,unknownHours=false;
  for(const a of items){
    if(!completeReview(a))continue;
    reviewed++;
    const ok=a.decision==="accepted";
    if(ok){accepted++;value+=a.baselineHours*a.hourlyRate;}
    // Historical explicit human review costs retain their original semantics.
    // Automatically tracked rework is AI operation, already covered by its
    // subscription allocation; charging the hypothetical human rate again
    // would double-count the cost.
    cost+=a.aiCost+(a.automatic?0:a.reviewHours*a.hourlyRate);
    if(a.automatic){
      if(numeric(a.actualHours)&&numeric(a.reviewHours))hours+=(ok?a.baselineHours:0)-a.actualHours-a.reviewHours;
      else unknownHours=true;
    }else hours+=(ok?a.baselineHours:0)-a.reviewHours;
  }
  return {reviewed,accepted,value:currencyRound(value),cost:currencyRound(cost),net:currencyRound(value-cost),
    hours:unknownHours?null:currencyRound(hours),roi:currencyRound(cost)>0?currencyRound((value-cost)/cost*100):null};
}

/** Rolling 30-day usage based on observed assistant calls, not assignment or
 * acceptance. Use local calendar days (including today), safely across DST.
 * Only real per-person usage linked to an existing journal entry counts. */
export function monthlyUtilization(entries,usage,at){
  const window=new Map(),d=new Date(at);d.setHours(12,0,0,0);d.setDate(d.getDate()-29);
  const pad=n=>String(n).padStart(2,"0");
  for(let i=0;i<30;i++,d.setDate(d.getDate()+1)){
    window.set(d.getFullYear()+"-"+pad(d.getMonth()+1)+"-"+pad(d.getDate()),d.getDay()!==0&&d.getDay()!==6);
  }
  const workDays=[...window.values()].filter(Boolean).length,active=new Map();
  for(const row of usage){
    // Historical .usage records with no matching journal UUID, an ambiguous
    // temporary-agent identity, or no positive token usage are not evidence.
    const e=entries.get(row?.task),who=row?.who;
    if(!e||!who||!e.people.some(p=>p.id===who)||!window.has(row.day)||!(row.calls>0)||
      ![row.input,row.output,row.cacheRead,row.cacheWrite].some(n=>typeof n==="number"&&Number.isFinite(n)&&n>0))continue;
    if(!active.has(who))active.set(who,new Set());
    active.get(who).add(row.day);
  }
  return id=>{
    const days=[...(active.get(id)||[])],activeWorkDays=days.filter(day=>window.get(day)).length;
    // The legacy usage report labels all temporary subagents "sub"; never
    // guess their identity. A missing entire history is also not a 0% result.
    const known=(id==="boss"||id.startsWith("st-"))&&active.size>0;
    return {periodDays:30,workDays,activeWorkDays,weekendDays:days.length-activeWorkDays,
      percent:known?currencyRound(activeWorkDays/workDays*100):null};
  };
}

export function createJournal({archiveRoot,team,now=Date.now}){
  const dir=path.join(archiveRoot,".journal");
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  if(fs.lstatSync(dir).isSymbolicLink()||!fs.statSync(dir).isDirectory())throw new Error("Invalid journal directory");
  const entries=new Map();
  const payroll=createPayroll({dir,team,now});
  function save(e){
    const file=path.join(dir,e.id+".json"),tmp=file+"."+crypto.randomUUID()+".tmp";
    try {fs.writeFileSync(tmp,JSON.stringify(e),{mode:0o600,flag:"wx"});fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}
    entries.set(e.id,e);
  }
  for(const name of fs.readdirSync(dir)){
    const id=name.slice(0,-5);
    if(!name.endsWith(".json")||!UUID.test(id))continue;
    const file=path.join(dir,name),stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.nlink!==1)throw new Error("Invalid journal record");
    const e=JSON.parse(fs.readFileSync(file,"utf8"));
    if(e.id!==id||!Array.isArray(e.people)||!Array.isArray(e.reviews))throw new Error("Invalid journal record");
    if(!FINAL.has(e.status)){e.status="interrupted";e.endedAt=now();save(e);}
    else entries.set(id,e);
  }

  // Reserve task numbers on disk before creating a task. The journal's
  // historical high-water mark initializes upgrades; exclusive marker files
  // prevent reuse even across restart, simultaneous allocation or a crash
  // between reserving a number and saving its journal entry. Old UUIDs and
  // their previously displayed (possibly duplicated) numbers are untouched.
  const numbersDir=path.join(dir,"task-numbers");
  fs.mkdirSync(numbersDir,{recursive:true,mode:0o700});
  const numbersStat=fs.lstatSync(numbersDir);
  if(numbersStat.isSymbolicLink()||!numbersStat.isDirectory())throw new Error("Invalid task number directory");
  const validNumber=n=>Number.isSafeInteger(n)&&n>0;
  let highWater=0;
  function allocateNumber(){
    for(const entry of entries.values())if(validNumber(entry.no))highWater=Math.max(highWater,entry.no);
    for(const name of fs.readdirSync(numbersDir)){
      if(!/^n-[1-9]\d*$/.test(name))continue;
      const n=Number(name.slice(2));if(validNumber(n))highWater=Math.max(highWater,n);
    }
    while(highWater<Number.MAX_SAFE_INTEGER){
      const n=++highWater,file=path.join(numbersDir,"n-"+n);
      let fd;
      try{fd=fs.openSync(file,"wx",0o600);}
      catch(e){if(e.code==="EEXIST")continue;throw e;}
      try{fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
      return n;
    }
    throw new JournalError(409,"Номера задач исчерпаны.");
  }

  const person=id=>{
    if(id==="boss")return {id,name:"Босс",role:"Координация",projectId:""};
    const m=id.startsWith("st-")&&team.get(id.slice(3));
    return {id,name:clean(m?.name||"Бывший сотрудник",80),role:clean(m?.role,100),projectId:m?.projectId||""};
  };
  function addPeople(e,ids,extra){
    for(const id of ids)if(!e.people.some(p=>p.id===id))e.people.push(person(id));
    if(extra){
      if(!e.people.some(p=>p.id===extra.id))e.people.push(extra.id.startsWith("st-")?person(extra.id):{id:extra.id,name:clean(extra.name,80),role:"Временный субагент",projectId:e.projectId});
      const p=e.people.find(p=>p.id===extra.id),part=clean(extra.part,160);
      if(part && !p.parts?.includes(part))p.parts=[...(p.parts||[]),part].slice(0,20);
      if(extra.reportTo?.name)p.reportTo={kind:clean(extra.reportTo.kind,40),name:clean(extra.reportTo.name,80)};
    }
  }
  function sync(task,{active=false,extra=null,reopen=false}={}){
    if(!task.journalId)task.journalId=crypto.randomUUID();
    const old=entries.get(task.journalId);
    const e=old?structuredClone(old):{id:task.journalId,no:task.n,title:clean(task.task)||"Задача",createdAt:now(),projectId:task.projectId||"",
      project:clean(team.project(task.projectId)?.name||"Общий офис",100),people:[],reviews:[],revision:0,decisionRequired:true,endedAt:null,status:"waiting"};
    addPeople(e,[...(task.staff?[task.staff]:["boss"]),...(task.team||[])],extra);
    if(Number.isSafeInteger(task.regulationVersion)&&task.regulationVersion>=0)e.regulationVersion=task.regulationVersion;
    const lead=e.people.find(p=>p.id===(task.staff||"boss"));
    if(lead&&!lead.primary){lead.primary=true;}

    if(reopen){
      e.revision++;e.reviews=e.reviews.map(r=>({...r,decision:"pending",previousDecision:r.decision}));
      if(e.taskDecision)e.previousTaskDecision=e.taskDecision;
      e.taskDecision=null;
    }
    e.status=active?(task.status==="waiting"?"waiting":"running"):task.status;
    if(e.status==="running"&&e.startedAt==null)e.startedAt=now();
    if(task.workTiming&&typeof task.workTiming==="object")e.workTiming=structuredClone(task.workTiming);
    e.endedAt=FINAL.has(e.status)?task.endedAt||now():null;
    if(!old||JSON.stringify(e)!==JSON.stringify(old))save(e);
    return e.id;
  }
  function assessmentRate(e,id){
    const old=e.reviews.find(r=>r.person===id);
    // Keep an existing hourly-rate snapshot when editing the same review.
    // Rework creates a fresh assessment: it may use the current payroll rate.
    if(old&&old.decision!=="pending"&&old.previousDecision==null&&numeric(old.hourlyRate))return {hourlyRate:old.hourlyRate,rateSource:old.rateSource||"manual",salaryAt:old.salaryAt??null};
    return payroll.rate(id);
  }
  function workOf(e,id){
    const t=e.workTiming?.[id];
    if(!t)return {actualHours:null,reviewHours:null,timeIncomplete:false,workStartedAt:null,workEndedAt:null};
    return {actualHours:t.incomplete?null:msHours(t.actualMs),
      reviewHours:t.incomplete?null:msHours(t.reviewMs),
      timeIncomplete:!!t.incomplete,workStartedAt:numeric(t.startedAt)?t.startedAt:null,
      workEndedAt:numeric(t.endedAt)?t.endedAt:null};
  }
  function autoInputs(e,id,costOf){
    return {...workOf(e,id),hourlyRate:assessmentRate(e,id)?.hourlyRate??null,
      aiCost:costOf(e.id,id),costSource:"monthly_ai_allocation"};
  }
  function resolvedReview(e,id,costOf){
    const r=reviewOf(e,id);
    if(r&&!r.automatic)return r;
    if(!r&&!(e.workTiming&&outcome(e)==="rejected"))return null;
    return {...(r||{person:id,automatic:true,decision:"rejected",baselineHours:0,at:e.taskDecision?.at}),
      ...(outcome(e)==="rejected"?{decision:"rejected",baselineHours:r?.baselineHours??0}:{}),
      ...autoInputs(e,id,costOf)};
  }
  function projectedReviews(e,costOf){return e.people.map(p=>resolvedReview(e,p.id,costOf)).filter(Boolean);}
  function projectedEntry(e,costOf){
    return {...e,...lifecycle(e),reviews:projectedReviews(e,costOf),
      automaticInputs:Object.fromEntries(e.people.map(p=>[p.id,autoInputs(e,p.id,costOf)])),
      rates:Object.fromEntries(e.people.map(p=>[p.id,assessmentRate(e,p.id)])),
      taskROI:{...metrics(projectedReviews(e,costOf)),participants:e.people.length}};
  }
  function assess(body,{usage=[]}={}){
    const e=entries.get(body?.id);
    if(!e)throw new JournalError(404,"Задача не найдена в журнале");
    if(!FINAL.has(e.status))throw new JournalError(409,"Сначала дождитесь окончания работы");
    if(body.revision!==e.revision)throw new JournalError(409,"Задача изменилась, обновите журнал");
    if(!e.people.some(p=>p.id===body.person))throw new JournalError(400,"Сотрудник не участвовал в задаче");
    // New assessments accept only the boss's human-equivalent hours; never
    // trust an amount, wall time or monetary cost supplied by the UI.
    if(body.automatic===true||e.workTiming!==undefined||(!Object.hasOwn(body,"decision")&&Object.hasOwn(body,"baselineHours"))){
      if(e.decisionRequired&&!e.taskDecision)throw new JournalError(409,"Сначала примите или отклоните задачу в журнале");
      const decision=outcome(e);
      if(!["accepted","rejected"].includes(decision))throw new JournalError(409,"Сначала примите или отклоните задачу");
      const baseline=body.baselineHours;
      if(!numeric(baseline)||baseline>1e6)throw new JournalError(400,"Укажите корректный ручной эквивалент в часах");
      const rate=assessmentRate(e,body.person),next=structuredClone(e);
      next.reviews=next.reviews.filter(r=>r.person!==body.person);
      next.reviews.push({person:body.person,automatic:true,decision,baselineHours:currencyRound(baseline),
        hourlyRate:rate?.hourlyRate??null,rateSource:rate?.rateSource||"salary",salaryAt:rate?.salaryAt??null,at:now()});
      next.revision++;save(next);return projectedEntry(next,monthlyAiCosts(usage,payroll));
    }
    // Preserve legacy import/client behavior only for historical records that
    // were not yet tracked. The current UI always uses the automatic path.
    if(!["accepted","rejected","pending"].includes(body.decision)||body.decision==="accepted"&&e.status!=="done")throw new JournalError(400,"Результат не может быть принят");
    if(e.decisionRequired&&!e.taskDecision&&body.decision!=="pending")throw new JournalError(409,"Сначала примите или отклоните задачу в журнале");
    if(outcome(e)==="rejected"&&body.decision==="accepted")throw new JournalError(400,"Отклонённая задача не создаёт принятую ценность");
    const rate=assessmentRate(e,body.person);
    const nums={};
    for(const key of NUMBERS){
      const v=key==="hourlyRate"&&rate?rate.hourlyRate:body[key];
      if(body.decision==="pending"&&(v===null||v===undefined)){nums[key]=null;continue;}
      if(typeof v!=="number"||!Number.isFinite(v)||v<0||v>1e6)throw new JournalError(400,"Заполните все четыре числовых поля (неотрицательные значения)");
      nums[key]=currencyRound(v);
    }
    const actual=body.actualHours===undefined?e.reviews.find(r=>r.person===body.person)?.actualHours??null:body.actualHours;
    if(actual!==null&&(!numeric(actual)||actual>1e6))throw new JournalError(400,"Укажите корректные часы выполнения");
    const next=structuredClone(e);
    next.reviews=next.reviews.filter(r=>r.person!==body.person);
    next.reviews.push({person:body.person,decision:body.decision,...nums,actualHours:actual===null?null:currencyRound(actual),rateSource:rate?.rateSource||"manual",salaryAt:rate?.salaryAt??null,at:now()});
    // Optimistic version covers simultaneous reviewers as well as a re-open.
    next.revision++;
    save(next);
    return next;
  }
  function decide(body){
    const e=entries.get(body?.id);
    if(!e)throw new JournalError(404,"Задача не найдена в журнале");
    if(body.version!==e.revision)throw new JournalError(409,"Задача изменилась, обновите журнал");
    if(!FINAL.has(e.status))throw new JournalError(409,"Сначала дождитесь окончания работы");
    if(!["accepted","rejected"].includes(body.decision)||body.decision==="accepted"&&e.status!=="done")throw new JournalError(400,"Результат не может быть принят");
    if(e.taskDecision)throw new JournalError(409,"Решение уже зафиксировано. Для повторной оценки сначала отправьте задачу на доработку.");
    const next=structuredClone(e);next.taskDecision={decision:body.decision,at:now()};next.revision++;save(next);return taskMeta(next);
  }
  function taskMeta(e,costOf=()=>null){
    const recorded=e.people.map(p=>{
      if(e.workTiming!==undefined)return workOf(e,p.id);
      return reviewOf(e,p.id)||{};
    }).filter(r=>numeric(r.actualHours));
    // Evaluation is separate from task acceptance and from calculated ROI.
    // Count only completed per-person reviews, never partial draft hours.
    const assessedParticipants=FINAL.has(e.status)&&(!e.decisionRequired||e.taskDecision)?e.people.filter(p=>{
      return completeReview(resolvedReview(e,p.id,costOf));
    }).length:0;
    const assessmentStatus=assessedParticipants===0?"none":assessedParticipants===e.people.length?"complete":"partial";

    return {id:e.id,no:e.no,title:e.title,projectId:e.projectId,project:e.project,people:e.people,createdAt:e.createdAt,endedAt:e.endedAt,status:e.status,...lifecycle(e),decisionVersion:e.revision,
      regulationVersion:e.regulationVersion??null,assessmentStatus,assessedParticipants,participantCount:e.people.length,effortHours:recorded.length?currencyRound(recorded.reduce((n,r)=>n+r.actualHours,0)):null,effortRecorded:recorded.length,reviewEffortHours:recorded.length&&recorded.every(r=>numeric(r.reviewHours))?currencyRound(recorded.reduce((n,r)=>n+r.reviewHours,0)):null};
  }
  function taskReport({days=0,usage=[]}={}){
    const costOf=monthlyAiCosts(usage,payroll);
    if(![0,7,30].includes(days))throw new JournalError(400,"Неизвестный период");
    const from=new Date(now());from.setHours(0,0,0,0);if(days)from.setDate(from.getDate()-(days-1));
    // Keep even overdue unreviewed results visible until the owner decides.
    const rows=[...entries.values()].filter(e=>!days||["in_progress","awaiting_review"].includes(outcome(e))||(e.taskDecision?.at||e.endedAt||e.createdAt)>=+from);
    const order={awaiting_review:0,in_progress:1,accepted:2,rejected:2};
    return {days,entries:rows.sort((a,b)=>order[outcome(a)]-order[outcome(b)]||b.createdAt-a.createdAt).map(e=>taskMeta(e,costOf))};
  }
  function assessmentTask(id,{usage=[]}={}){
    const e=entries.get(id);
    if(!e)throw new JournalError(404,"Задача не найдена в журнале");
    if(!FINAL.has(e.status)||e.decisionRequired&&!e.taskDecision)throw new JournalError(409,"Сначала примите или отклоните задачу");
    return projectedEntry(e,monthlyAiCosts(usage,payroll));
  }
  function report({days=7,usage=[]}={}){
    const costOf=monthlyAiCosts(usage,payroll);
    if(![0,7,30].includes(days))throw new JournalError(400,"Неизвестный период");
    const from=new Date(now());from.setHours(0,0,0,0);if(days)from.setDate(from.getDate()-(days-1));
    const selected=[...entries.values()].filter(e=>!days||!FINAL.has(e.status)||(e.taskDecision?.at||e.endedAt||e.createdAt)>=+from).sort((a,b)=>b.createdAt-a.createdAt);
    const all=new Map(team.list().map(m=>["st-"+m.id,person("st-"+m.id)]));all.set("boss",person("boss"));
    const groups=new Map();
    for(const e of selected)for(const p of e.people){
      if(!all.has(p.id))all.set(p.id,p);
      if(!groups.has(p.id))groups.set(p.id,[]);
      if(FINAL.has(e.status))groups.get(p.id).push(resolvedReview(e,p.id,costOf));
    }
    const utilization=monthlyUtilization(entries,usage,now());
    const ranking=[...all.values()].map(p=>{
      const assessments=groups.get(p.id)||[],m=metrics(assessments),total=assessments.length;
      return {...p,...m,total,pending:total-m.reviewed,rankable:total>0&&total===m.reviewed&&m.roi!==null,utilization:utilization(p.id)};
    }).sort((a,b)=>Number(b.rankable)-Number(a.rankable)||(b.roi??-Infinity)-(a.roi??-Infinity)||b.net-a.net||a.name.localeCompare(b.name));
    const tokens=new Map();
    for(const r of usage){const t=tokens.get(r.task)||0;tokens.set(r.task,t+r.input+r.output+r.cacheRead+r.cacheWrite);}
    return {days,ranking,entries:selected.map(e=>({...projectedEntry(e,costOf),tokens:tokens.get(e.id)??null}))};
  }
  /** A dedicated owner-only projection for one employee. Never return other
   * participants, reviews, transcripts, or aggregate tokens from shared tasks. */
  function personReport(id,{usage=[]}={}){
    const costOf=monthlyAiCosts(usage,payroll);
    if(typeof id!=="string"||!id||id.length>120)throw new JournalError(400,"Укажите сотрудника");
    const own=[...entries.values()].filter(e=>e.people.some(p=>p.id===id)).sort((a,b)=>(b.endedAt||b.createdAt)-(a.endedAt||a.createdAt));
    const known=id==="boss"||id.startsWith("st-")&&team.get(id.slice(3));
    if(!known&&!own.length)throw new JournalError(404,"Сотрудник не найден");
    const identity=known?person(id):own[0].people.find(p=>p.id===id);
    const from=new Date(now());from.setHours(0,0,0,0);from.setDate(from.getDate()-6);
    function summary(items){
      const ended=items.filter(e=>FINAL.has(e.status)),m=metrics(ended.map(e=>resolvedReview(e,id,costOf)));
      return {...m,total:ended.length,pending:ended.length-m.reviewed,done:ended.filter(e=>e.status==="done").length,
        taskAccepted:items.filter(e=>outcome(e)==="accepted").length,taskRejected:items.filter(e=>outcome(e)==="rejected").length,awaitingDecision:items.filter(e=>outcome(e)==="awaiting_review").length,
        unsuccessful:ended.filter(e=>e.status!=="done").length,active:items.length-ended.length};
    }
    const tokens=new Map(),ownIds=new Set(own.map(e=>e.id));
    for(const row of usage){
      if(row.who!==id||!ownIds.has(row.task))continue;
      const n=[row.input,row.output,row.cacheRead,row.cacheWrite].reduce((sum,v)=>sum+(typeof v==="number"&&Number.isFinite(v)&&v>0?v:0),0);
      if(n>0)tokens.set(row.task,(tokens.get(row.task)||0)+n);
    }
    return {person:identity,weekly:summary(own.filter(e=>!FINAL.has(e.status)||(e.taskDecision?.at||e.endedAt||e.createdAt)>=+from)),allTime:summary(own),
      utilization:monthlyUtilization(entries,usage,now())(id),entries:own.map(e=>{
        const assessment=resolvedReview(e,id,costOf),review=assessment?
          Object.fromEntries(["decision","baselineHours","reviewHours","hourlyRate","aiCost","actualHours","at","previousDecision","rateSource","automatic","costSource","timeIncomplete","workStartedAt","workEndedAt"].map(key=>[key,assessment[key]??null])):null;
        return {id:e.id,no:e.no,title:clean(e.title)||"Задача",project:clean(e.project,100),status:e.status,createdAt:e.createdAt,endedAt:e.endedAt,...lifecycle(e),
          regulationVersion:e.regulationVersion??null,tokens:tokens.get(e.id)??null,work:workOf(e,id),review,primary:e.people.find(p=>p.id===id)?.primary===true,reportTo:e.people.find(p=>p.id===id)?.reportTo||null,parts:e.people.find(p=>p.id===id)?.parts||[]};
      })};
  }
  return {sync,allocateNumber,assess,report,personReport,decide,taskReport,assessmentTask,payroll,taskState:id=>{const e=entries.get(id);return e?taskMeta(e):null;}};
}
