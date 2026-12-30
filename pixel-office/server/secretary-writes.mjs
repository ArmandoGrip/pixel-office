/** Local ClickUp write proposals. Models can ONLY inspect allowed lists and
 * prepare proposals; only the authenticated office UI can submit a proposal. */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { hasSecret } from "./archive.mjs";

const HOME=path.join(os.homedir(),".pixel-office"), HOST="https://api.clickup.com/api/v2";
export const WRITE_TOOLS=["boards","board_info","tasks","draft_create","draft_assign"].map(x=>"mcp__clickupsecretary__"+x);
export class SecretaryWriteError extends Error{constructor(message){super(message);this.status=400;}}
const fail=m=>{throw new SecretaryWriteError(m);};
const digits=x=>/^\d{1,15}$/.test(String(x??""))?String(x):null;
const taskId=x=>/^[a-zA-Z0-9_-]{1,80}$/.test(String(x??""))?String(x):null;
const uuid=x=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(x??""))?String(x):null;
const validObj=x=>x&&typeof x==="object"&&!Array.isArray(x);
const exact=(x,fields)=>{if(!validObj(x)||Object.keys(x).some(k=>!fields.includes(k)))fail("Неверные поля.");};
const label=(v,max=160)=>{const s=String(v??"").replace(/[\x00-\x1f\x7f]/g," ").trim().slice(0,max);return hasSecret(s)?"[скрыто]":s;};
function clean(v,max,required=false){
  if(v==null&&!required)return "";
  if(typeof v!=="string"||v.length>max||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)||hasSecret(v)||required&&!v.trim())fail("Неверный текст или возможный секрет.");
  return v.trim();
}
function array(v,parse,max=20){if(!Array.isArray(v)||v.length>max||v.some(x=>!parse(x)))fail("Неверный список значений.");return [...new Set(v.map(parse))];}
function safeStat(f,dir=false){
  const s=fs.lstatSync(f);if(s.isSymbolicLink()||(dir?!s.isDirectory():!s.isFile()||s.nlink!==1))fail("Небезопасный локальный файл.");return s;
}
function read(f,fallback){try{safeStat(f);return JSON.parse(fs.readFileSync(f,"utf8").replace(/^\uFEFF/,""));}catch(e){if(e.code==="ENOENT")return fallback;throw e;}}
function safeDir(d){fs.mkdirSync(d,{recursive:true,mode:0o700});for(let p=d;;p=path.dirname(p)){safeStat(p,true);if(p===path.dirname(p))break;}}
function atomic(f,obj){safeDir(path.dirname(f));if(fs.existsSync(f))safeStat(f);const tmp=f+"."+crypto.randomUUID()+".tmp";
  try{fs.writeFileSync(tmp,JSON.stringify(obj),{mode:0o600,flag:"wx"});fs.renameSync(tmp,f);}finally{fs.rmSync(tmp,{force:true});}}
function dueDate(s){if(s==null||s==="")return null;if(!/^\d{4}-\d{2}-\d{2}$/.test(s))fail("Дата в формате YYYY-MM-DD.");
  const [y,m,d]=s.split("-").map(Number),dt=new Date(y,m-1,d,12);if(y<2000||y>2100||dt.getFullYear()!==y||dt.getMonth()!==m-1||dt.getDate()!==d)fail("Неверная дата.");return dt.getTime();}
const P={urgent:1,high:2,normal:3,low:4};
const member=u=>({id:digits(u?.id),name:label(u?.username||u?.name||u?.id,100)});
const uniq=xs=>[...new Map(xs.filter(x=>x.id).map(x=>[x.id,x])).values()];
const equalIds=(a,b)=>JSON.stringify(a.map(x=>x.id).sort())===JSON.stringify(b.map(x=>x.id).sort());
export function createSecretaryWrites({dir=path.join(HOME,"secretary-writes"),clickupFile=process.env.DUDU_CONFIG||path.join(HOME,"dudu-config.json"),fetcher=fetch,now=Date.now}={}){
  const settingsFile=path.join(dir,"config.json");
  const config=()=>{const c=read(settingsFile,{boardIds:[]});return {boardIds:array(c?.boardIds,digits)};};
  const credentials=()=>{const c=read(clickupFile,{}).clickup;if(!digits(c?.teamId)||typeof c.token!=="string"||!c.token)fail("Настройте ClickUp в dudu-config.json.");return c;};
  function allowed(board){const b=digits(board);if(!b||!config().boardIds.includes(b))fail("Доска не входит в список разрешённых.");return b;}
  async function req(tail,method="GET",body,auth=credentials()){
    let r;try{r=await fetcher(HOST+tail,{method,headers:{Authorization:auth.token,"Content-Type":"application/json"},redirect:"error",signal:AbortSignal.timeout(15000),...(body?{body:JSON.stringify(body)}:{})});}catch{fail("ClickUp недоступен. Проверьте подключение.");}
    if(!r.ok)fail(r.status===429?"Лимит ClickUp. Повторите позже.":"ClickUp отклонил запрос ("+r.status+"). Проверьте права.");
    try{return await r.json();}catch{fail("Некорректный ответ ClickUp.");}
  }
  async function boardInfo(board){
    const b=allowed(board),auth=credentials(),l=await req("/list/"+b,"GET",undefined,auth);
    if(digits(l.id)!==b)fail("Не удалось подтвердить доску.");
    const statuses=(l.statuses||[]).map(s=>label(s.status,70)).filter(Boolean);
    const space=digits(l.space?.id);
    const [m,tag,tasks]=await Promise.all([req("/list/"+b+"/member","GET",undefined,auth),space?req("/space/"+space+"/tag","GET",undefined,auth):{tags:[]},req("/list/"+b+"/task?include_closed=false&subtasks=true&page=0","GET",undefined,auth)]);
    if(!Array.isArray(m.members)||!Array.isArray(tag.tags)||!Array.isArray(tasks.tasks))fail("Не удалось подтвердить метаданные доски.");
    // List members excludes inherited access. Also include actual assignees
    // from the board's first active page, without exporting any task bodies.
    const members=uniq([...m.members.map(x=>member(x.user||x)),...tasks.tasks.filter(t=>digits(t.list?.id)===b).flatMap(t=>(t.assignees||[]).map(member))]);
    allowed(b);
    return {id:b,name:label(l.name),statuses,tags:[...new Set(tag.tags.map(t=>label(t.name,100)).filter(Boolean))],members};
  }
  async function boards(){
    const auth=credentials(),out=[];for(const b of config().boardIds){const l=await req("/list/"+allowed(b),"GET",undefined,auth);if(digits(l.id)!==b)fail("Не подтверждена доска.");out.push({id:b,name:label(l.name)});}return out;
  }
  async function tasks({boardId,page=0}){
    const b=allowed(boardId);if(!Number.isInteger(page)||page<0||page>100)fail("Неверная страница.");
    const r=await req("/list/"+b+"/task?include_closed=false&subtasks=true&page="+page);allowed(b);
    if(!Array.isArray(r.tasks))fail("Не удалось получить задачи.");
    return {tasks:r.tasks.filter(t=>digits(t.list?.id)===b&&taskId(t.id)).map(t=>({id:t.id,name:label(t.name),status:label(t.status?.status),assignees:uniq((t.assignees||[]).map(member))})),more:r.last_page===false||r.tasks.length===100};
  }
  async function existing(b,id){
    allowed(b);if(!taskId(id))fail("Неверный ID задачи.");
    // Search only the allowed home List; never fetch an arbitrary task ID.
    for(let page=0;page<=100;page++){
      const data=await tasks({boardId:b,page}),t=data.tasks.find(x=>x.id===id);
      if(t)return t;
      if(!data.more)break;
    }
    fail("Задача не находится в разрешённой основной доске или не найдена среди открытых задач.");
  }
  const people=(ids,meta)=>array(ids??[],digits,10).map(i=>meta.members.find(m=>m.id===i)||fail("Исполнитель не подтверждён для этой доски."));
  function list(){
    try{safeStat(dir,true);return fs.readdirSync(dir).filter(x=>uuid(x.replace(/\.json$/,""))&&x.endsWith(".json")).map(x=>read(path.join(dir,x),null)).filter(Boolean).sort((a,b)=>b.created-a.created);}
    catch(e){if(e.code==="ENOENT")return [];throw e;}
  }
  const file=id=>{if(!uuid(id))fail("Неверный ID черновика.");return path.join(dir,id+".json");};
  function add(record){
    if(list().filter(r=>r.state==="pending").length>=30)fail("Сначала разберите существующие черновики.");
    const d={id:crypto.randomUUID(),created:now(),state:"pending",...record};allowed(d.board.id);atomic(file(d.id),d);
    return {id:d.id,state:"pending",message:"Черновик готов. Босс должен подтвердить его в разделе Секретарь → Черновики."};
  }
  async function draftCreate(a){
    exact(a,["boardId","name","description","assigneeIds","status","tags","priority","due"]);
    const info=await boardInfo(a.boardId),name=clean(a.name,250,true),description=clean(a.description,6000),status=clean(a.status,70),priority=clean(a.priority,10),due=clean(a.due,10);
    if(status&&!info.statuses.includes(status))fail("Выберите точный статус из board_info.");
    if(priority&&!Object.hasOwn(P,priority))fail("Неверный приоритет.");
    dueDate(due);
    const tags=array(a.tags??[],v=>typeof v==="string"&&info.tags.includes(v)?v:null,10),assignees=people(a.assigneeIds,info);
    return add({action:"create",board:{id:info.id,name:info.name},name,description,status,priority,due,tags,assignees});
  }
  async function draftAssign(a){
    exact(a,["boardId","taskId","assigneeIds"]);const info=await boardInfo(a.boardId),t=await existing(info.id,a.taskId),next=people(a.assigneeIds,info);
    if(!next.length||equalIds(t.assignees,next))fail("Назначьте другого исполнителя.");
    return add({action:"assign",board:{id:info.id,name:info.name},taskId:t.id,name:t.name,before:t.assignees,assignees:next,status:t.status});
  }
  const busy=new Set();
  function lock(id){
    if(!uuid(id))fail("Неверный ID черновика.");
    safeDir(dir);const p=path.join(dir,id+".lock");
    try{const fd=fs.openSync(p,"wx",0o600);fs.closeSync(fd);}catch{fail("Черновик уже обрабатывается; проверьте состояние.");}
    return ()=>fs.rmSync(p,{force:true});
  }
  // Only called by authenticated UI. Never included in the stdio MCP tools.
  async function approve(id){
    if(!uuid(id)||busy.has(id))fail("Черновик уже обрабатывается.");
    const release=lock(id);busy.add(id);
    try{
      const f=file(id),d=read(f,null);if(!d||d.state!=="pending")fail("Черновик уже обработан или отсутствует.");
      const b=allowed(d.board.id),info=await boardInfo(b);
      people(d.assignees.map(m=>m.id),info);
      let body,route,method;
      if(d.action==="create"){
        clean(d.name,250,true);clean(d.description,6000);
        if(d.status&&!info.statuses.includes(d.status)||d.tags.some(t=>!info.tags.includes(t)))fail("Статус или тег изменился. Создайте новый черновик.");
        body={name:d.name,description:d.description,assignees:d.assignees.map(m=>Number(m.id)),tags:d.tags,...(d.status?{status:d.status}:{}),...(d.priority?{priority:P[d.priority]}:{}),...(d.due?{due_date:dueDate(d.due),due_date_time:false}:{})};
        route="/list/"+b+"/task";method="POST";
      }else if(d.action==="assign"){
        const current=await existing(b,d.taskId);
        if(current.name!==d.name||!equalIds(current.assignees,d.before)||current.status!==d.status)fail("Задача изменилась. Подготовьте новый черновик.");
        const next=d.assignees.map(m=>m.id),prev=d.before.map(m=>m.id);body={assignees:{add:next.filter(i=>!prev.includes(i)).map(Number),rem:prev.filter(i=>!next.includes(i)).map(Number)}};
        route="/task/"+d.taskId;method="PUT";
      }else fail("Недопустимый черновик.");
      // Re-read allowlist and state immediately before the single write. Never
      // retry a write with an uncertain result, including after process restart.
      const current=read(f,null);if(!current||current.state!=="pending")fail("Черновик отменён.");
      allowed(b);const auth=credentials();
      atomic(f,{...d,state:"submitting",submitted:now()});
      let tid=null;
      try{
        const result=await req(route,method,body,auth);tid=taskId(result.id);
        if(!tid||(d.action==="assign"&&tid!==d.taskId))throw Error("unverified result");
        // Verify the exact assignees and primary board. A successful response
        // missing metadata is not proof of the complete requested operation.
        const returned=Array.isArray(result.assignees)?uniq(result.assignees.map(member)):null;
        if(!returned||digits(result.list?.id)!==b||!equalIds(returned,d.assignees))throw Error("unverified assignment");
        const done={...d,state:"done",finished:now(),resultId:tid};atomic(f,done);return done;
      }catch{const uncertain={...d,state:"unknown",finished:now(),...(tid?{resultId:tid}:{})};atomic(f,uncertain);return uncertain;}
    }finally{busy.delete(id);release();}
  }
  function reject(id){const release=lock(id);try{const f=file(id),d=read(f,null);if(!d||d.state!=="pending"||busy.has(id))fail("Черновик уже обрабатывается.");const next={...d,state:"rejected",finished:now()};atomic(f,next);return next;}finally{release();}}
  function configure(a){exact(a,["boardIds"]);const boardIds=array(a.boardIds,digits);atomic(settingsFile,{boardIds});return {boardIds};}
  function snapshot(){const all=list(),open=all.filter(d=>["pending","submitting","unknown"].includes(d.state));return {config:config(),drafts:[...open,...all.filter(d=>!open.includes(d)).slice(0,100)]};}
  return {config,configure,snapshot,boards,boardInfo,tasks,draftCreate,draftAssign,approve,reject};
}
