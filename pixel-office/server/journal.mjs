/** Local, boss-only task journal. No answers, attachments, paths, or credentials.
 * Monetary inputs are explicit boss assessments, never inferred from token counts. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { hasSecret } from "./archive.mjs";

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FINAL=new Set(["done","failed","stopped","interrupted"]);
const clean=(s,n=240)=>hasSecret(String(s||""))?"[скрыто]":String(s||"").replace(/\s+/g," ").trim().slice(0,n);
const currencyRound=n=>Math.round(n*100)/100;
export class JournalError extends Error { constructor(status,message){super(message);this.status=status;} }

export function metrics(items) {
  let reviewed=0,accepted=0,value=0,cost=0,hours=0;
  for(const a of items){
    if(!a || !["accepted","rejected"].includes(a.decision))continue;
    reviewed++;
    const ok=a.decision==="accepted";
    if(ok){accepted++;value+=a.baselineHours*a.hourlyRate;}
    cost+=a.aiCost+a.reviewHours*a.hourlyRate;
    hours+=(ok?a.baselineHours:0)-a.reviewHours;
  }
  return {reviewed,accepted,value:currencyRound(value),cost:currencyRound(cost),net:currencyRound(value-cost),
    hours:currencyRound(hours),roi:currencyRound(cost)>0?currencyRound((value-cost)/cost*100):null};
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

  const person=id=>{
    if(id==="boss")return {id,name:"Босс",role:"Координация",projectId:""};
    const m=id.startsWith("st-")&&team.get(id.slice(3));
    return {id,name:clean(m?.name||"Бывший сотрудник",80),role:clean(m?.role,100),projectId:m?.projectId||""};
  };
  function addPeople(e,ids,extra){
    for(const id of ids)if(!e.people.some(p=>p.id===id))e.people.push(person(id));
    if(extra&&!e.people.some(p=>p.id===extra.id))e.people.push({id:extra.id,name:clean(extra.name,80),role:"Временный субагент",projectId:e.projectId});
  }
  function sync(task,{active=false,extra=null,reopen=false}={}){
    if(!task.journalId)task.journalId=crypto.randomUUID();
    const old=entries.get(task.journalId);
    const e=old?structuredClone(old):{id:task.journalId,no:task.n,title:clean(task.task)||"Задача",createdAt:now(),projectId:task.projectId||"",
      project:clean(team.project(task.projectId)?.name||"Общий офис",100),people:[],reviews:[],revision:0,endedAt:null,status:"waiting"};
    addPeople(e,[...(task.staff?[task.staff]:["boss"]),...(task.team||[])],extra);
    if(reopen){e.revision++;e.reviews=e.reviews.map(r=>({...r,decision:"pending",previousDecision:r.decision}));}
    e.status=active?(task.status==="waiting"?"waiting":"running"):task.status;
    e.endedAt=FINAL.has(e.status)?task.endedAt||now():null;
    if(!old||JSON.stringify(e)!==JSON.stringify(old))save(e);
    return e.id;
  }
  function assess(body){
    const e=entries.get(body?.id);
    if(!e)throw new JournalError(404,"Задача не найдена в журнале");
    if(!FINAL.has(e.status))throw new JournalError(409,"Сначала дождитесь окончания работы");
    if(body.revision!==e.revision)throw new JournalError(409,"Задача изменилась, обновите журнал");
    if(!e.people.some(p=>p.id===body.person))throw new JournalError(400,"Сотрудник не участвовал в задаче");
    if(!["accepted","rejected","pending"].includes(body.decision)||body.decision==="accepted"&&e.status!=="done")throw new JournalError(400,"Результат не может быть принят");
    const nums={};
    for(const key of ["baselineHours","reviewHours","hourlyRate","aiCost"]){
      const v=body[key];
      if(body.decision==="pending"&&(v===null||v===undefined)){nums[key]=null;continue;}
      if(typeof v!=="number"||!Number.isFinite(v)||v<0||v>1e6)throw new JournalError(400,"Заполните все четыре числовых поля (неотрицательные значения)");
      nums[key]=currencyRound(v);
    }
    const next=structuredClone(e);
    next.reviews=next.reviews.filter(r=>r.person!==body.person);
    next.reviews.push({person:body.person,decision:body.decision,...nums,at:now()});
    // Optimistic version covers simultaneous reviewers as well as a re-open.
    next.revision++;
    save(next);
    return next;
  }
  function report({days=7,usage=[]}={}){
    if(![0,7,30].includes(days))throw new JournalError(400,"Неизвестный период");
    const from=new Date(now());from.setHours(0,0,0,0);if(days)from.setDate(from.getDate()-(days-1));
    const selected=[...entries.values()].filter(e=>!days||!FINAL.has(e.status)||(e.endedAt||e.createdAt)>=+from).sort((a,b)=>b.createdAt-a.createdAt);
    const all=new Map(team.list().map(m=>["st-"+m.id,person("st-"+m.id)]));all.set("boss",person("boss"));
    const groups=new Map();
    for(const e of selected)for(const p of e.people){
      if(!all.has(p.id))all.set(p.id,p);
      if(!groups.has(p.id))groups.set(p.id,[]);
      if(FINAL.has(e.status))groups.get(p.id).push(e.reviews.find(r=>r.person===p.id)||null);
    }
    const utilization=monthlyUtilization(entries,usage,now());
    const ranking=[...all.values()].map(p=>{
      const assessments=groups.get(p.id)||[],m=metrics(assessments),total=assessments.length;
      return {...p,...m,total,pending:total-m.reviewed,rankable:total>0&&total===m.reviewed&&m.roi!==null,utilization:utilization(p.id)};
    }).sort((a,b)=>Number(b.rankable)-Number(a.rankable)||(b.roi??-Infinity)-(a.roi??-Infinity)||b.net-a.net||a.name.localeCompare(b.name));
    const tokens=new Map();
    for(const r of usage){const t=tokens.get(r.task)||0;tokens.set(r.task,t+r.input+r.output+r.cacheRead+r.cacheWrite);}
    return {days,ranking,entries:selected.map(e=>({...e,tokens:tokens.get(e.id)??null}))};
  }
  return {sync,assess,report};
}
