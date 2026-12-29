/** Local read-only ClickUp register for the secretary. No Claude calls, tokens
 * never reach the UI or agent. Scope is explicit and successful scans atomic. */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { hasSecret } from "./archive.mjs";

const HOME=path.join(os.homedir(),".pixel-office"),HOST="https://api.clickup.com/api/v2";
const MIN=60_000,DAY=24*60*MIN;
const digits=v=>/^\d{1,24}$/.test(String(v??""))?String(v):null;
const id=v=>/^[a-zA-Z0-9_-]{1,80}$/.test(String(v??""))?String(v):null;
const field=v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v??""))?String(v):null;
const text=(v,max=220)=>{const s=String(v??"");return hasSecret(s)?"[скрыто]":s.replace(/[\x00-\x1f\x7f]/g," ").trim().slice(0,max);};
const date=v=>v!=null&&v!==""&&Number.isFinite(Number(v))&&Number(v)>0?Number(v):null;
const pad=n=>String(n).padStart(2,"0");
export const dayOf=ms=>{const d=new Date(ms);return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;};
const localTime=ms=>{const d=new Date(ms);return pad(d.getHours())+":"+pad(d.getMinutes());};
const validTime=v=>/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(String(v??""));
const defaultConfig={boardIds:[],ownerFieldIds:[],morning:"09:00",evening:"18:00"};
const blank=()=>({version:1,scope:null,checkedAt:null,tasks:[],changes:[],briefs:[],notes:[],seen:[]});
const safeFile=file=>{const s=fs.lstatSync(file);if(!s.isFile()||s.isSymbolicLink()||s.nlink!==1)throw Error("unsafe local file");};
function read(file,fallback){
  try{safeFile(file);return JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""));}
  catch(e){if(e.code==="ENOENT")return fallback;throw e;}
}
function save(file,obj){
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  if(fs.lstatSync(path.dirname(file)).isSymbolicLink())throw Error("unsafe local directory");
  if(fs.existsSync(file))safeFile(file);
  const tmp=file+"."+crypto.randomUUID()+".tmp";
  try{fs.writeFileSync(tmp,JSON.stringify(obj),{mode:0o600,flag:"wx"});fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}
}
export function normalizeConfig(body){
  if(!body||typeof body!=="object")throw Error("Укажите настройки.");
  const arr=(v,parse,max)=>{if(!Array.isArray(v)||v.length>max||v.some(x=>!parse(x)))throw Error("Неверные ID.");return [...new Set(v.map(parse))];};
  const boardIds=arr(body.boardIds,digits,20),ownerFieldIds=arr(body.ownerFieldIds,field,20);
  if(!boardIds.length||!ownerFieldIds.length)throw Error("Укажите ID доски и поля Owner.");
  if(!validTime(body.morning)||!validTime(body.evening)||body.morning>=body.evening)throw Error("Утреннее время должно быть раньше вечернего.");
  return {boardIds,ownerFieldIds,morning:body.morning,evening:body.evening};
}
async function request(tail,token,fetcher){
  const res=await fetcher(HOST+tail,{headers:{Authorization:token,"Content-Type":"application/json"},redirect:"error",signal:AbortSignal.timeout(15000)});
  if(!res.ok){const e=Error("ClickUp API");e.status=res.status;throw e;}
  return res.json();
}
async function pages(tail,params,token,fetcher,visit){
  const seen=new Set();
  for(let page=0;page<200;page++){
    const q=new URLSearchParams(params);q.set("page",String(page));
    const data=await request(tail+"?"+q,token,fetcher);
    if(!Array.isArray(data.tasks))throw Error("invalid tasks");
    const pageIds=data.tasks.map(t=>id(t?.id)).filter(Boolean);
    if(pageIds.length&&pageIds.every(x=>seen.has(x)))throw Error("pagination repeated");
    for(const t of data.tasks){const key=id(t?.id);if(!key)throw Error("invalid task");seen.add(key);visit(t);}
    if(data.last_page===true||data.tasks.length===0||(data.last_page==null&&data.tasks.length<100))return;
  }
  throw Error("pagination incomplete");
}
const people=t=>Array.isArray(t.assignees)?t.assignees:[];
function ownerMatches(t,fields,user){
  return (Array.isArray(t.custom_fields)?t.custom_fields:[]).some(f=>fields.includes(f.id)&&f.type==="users"&&
    Array.isArray(f.value)&&f.value.some(v=>String(v?.id??v)===user));
}
const CANCEL=/^(?:not doing|not done|cancelled|canceled|rejected|won't do|won’t do|отменен[ао]?|отменён[ао]?|отказ|не делаем|не выполнено)$/i;
export function taskKind(status,type){
  if(CANCEL.test(status))return "cancelled";
  if(type==="done"||type==="closed"||/^(done|closed|production|выполнен[ао]?|закрыт[ао]?)$/i.test(status))return "done";
  return "open";
}
function normalize(t,user,fields,boardId=null){
  const status=text(t.status?.status,70),type=text(t.status?.type,30);
  const assignee=people(t).some(p=>String(p.id)===user),owner=ownerMatches(t,fields,user);
  return {id:id(t.id),title:text(t.name)||"Без названия",status,type,kind:taskKind(status,type),
    due:date(t.due_date),dateDone:date(t.date_done),dateClosed:date(t.date_closed),created:date(t.date_created),
    updated:date(t.date_updated),priority:text(t.priority?.priority,30),list:text(t.list?.name,100),
    parent:id(t.parent),assignees:people(t).map(p=>({id:digits(p.id),name:text(p.username||p.name,80)})).filter(p=>p.id),
    assignee,owner,boards:boardId?[boardId]:[],completedObserved:null};
}
export async function collect(c,cfg,fetcher=fetch){
  const team=digits(c?.teamId),token=c?.token;
  if(!team||typeof token!=="string"||!token)throw Error("not configured");
  const user=digits(c.userId)||digits((await request("/user",token,fetcher)).user?.id);
  if(!user)throw Error("invalid user");
  const all=new Map(),add=(raw,boardId=null)=>{
    const t=normalize(raw,user,cfg.ownerFieldIds,boardId);
    if(!t.assignee&&!t.owner&&!boardId)return;
    const old=all.get(t.id);
    if(old){t.assignee||=old.assignee;t.owner||=old.owner;t.boards=[...new Set([...old.boards,...t.boards])];}
    all.set(t.id,t);
  };
  const common={include_closed:"true",subtasks:"true",order_by:"id"};
  // Separate queries implement OR, never combine Owner and Assignee with AND.
  await pages("/team/"+team+"/task",{...common,"assignees[]":user},token,fetcher,t=>{if(people(t).some(p=>String(p.id)===user))add(t);});
  for(const f of cfg.ownerFieldIds){
    let unmatched=0;
    await pages("/team/"+team+"/task",{...common,custom_fields:JSON.stringify([{field_id:f,operator:"ANY",value:[Number(user)]}])},token,fetcher,t=>{
      if(ownerMatches(t,[f],user)){add(t);}else unmatched++;
    });
    // ClickUp can silently ignore an unknown filter. Never report that scan as complete.
    if(unmatched)throw Object.assign(Error("owner filter not verified"),{code:"OWNER_FILTER"});
  }
  for(const board of cfg.boardIds)await pages("/list/"+board+"/task",{...common,include_timl:"true"},token,fetcher,t=>add(t,board));
  return {scope:JSON.stringify([team,user,[...cfg.ownerFieldIds].sort(),[...cfg.boardIds].sort()]),tasks:[...all.values()]};
}
const noteId=value=>crypto.createHash("sha256").update(value).digest("hex").slice(0,32);
function note(type,task,detail,now){
  return {id:noteId(type+":"+task.id+":"+now+":"+detail),type,title:task.title,detail,at:now,taskId:task.id};
}
const formatDue=v=>v?dayOf(v):"без срока";
export function reconcile(old,scan,now){
  const same=old.scope===scan.scope,prev=new Map(same?old.tasks.map(t=>[t.id,t]):[]);
  const changes=same?old.changes.filter(x=>x.day===dayOf(now)):[];
  const notes=same?(old.notes||[]).filter(n=>n.at>now-7*DAY):[];
  const tasks=scan.tasks.map(t=>{
    const before=prev.get(t.id);
    if(t.kind==="done"&&before?.kind!=="done"&&before)t.completedObserved=now;
    else if(t.kind==="done"&&before)t.completedObserved=before.completedObserved||null;
    const diff=[];
    if(same){
      if(!before)diff.push(t.created&&t.created>=(old.checkedAt||now)?"Новая задача":"Добавлена в вашу область");
      else{
        if(before.status!==t.status)diff.push(before.status+" → "+t.status);
        if(before.due!==t.due)diff.push("Срок: "+formatDue(before.due)+" → "+formatDue(t.due));
        if(before.priority!==t.priority)diff.push("Приоритет: "+(before.priority||"—")+" → "+(t.priority||"—"));
        if(before.title!==t.title)diff.push("Название изменено");
        if(before.assignee!==t.assignee||before.owner!==t.owner)diff.push("Изменены ваши роли");
        if(JSON.stringify(before.assignees.map(p=>p.id).sort())!==JSON.stringify(t.assignees.map(p=>p.id).sort()))diff.push("Изменены исполнители");
        if(JSON.stringify([...before.boards].sort())!==JSON.stringify([...t.boards].sort()))diff.push("Изменилась принадлежность к доске");
      }
      if(diff.length){
        changes.push({id:t.id,title:t.title,from:before?.status||"Новая задача",to:t.status,detail:diff.join(" · "),day:dayOf(now),at:now,boards:t.boards,personal:t.owner||t.assignee});
        notes.push(note(before?"change":"new",t,diff.join(" · "),now));
      }
    }
    prev.delete(t.id);
    return t;
  });
  // Missing after a full refresh may mean reassignment, removal, or lost access.
  if(same)for(const t of prev.values())notes.push(note("scope",t,"Больше не входит в контролируемую область",now));
  return {version:1,scope:scan.scope,checkedAt:now,tasks,changes:changes.slice(-500),notes:notes.slice(-1000),
    briefs:same?old.briefs.filter(b=>b.day>=dayOf(now-7*DAY)):[],seen:same?old.seen.slice(-1500):[]};
}
export function agenda(tasks,now,scope="all"){
  const today=dayOf(now),selected=tasks.filter(t=>scope==="personal"?t.owner||t.assignee:scope==="board"?t.boards.length:true);
  const open=selected.filter(t=>t.kind==="open");
  const sort=(a,b)=>(a.due??Infinity)-(b.due??Infinity)||a.title.localeCompare(b.title);
  const completed=selected.filter(t=>t.kind==="done"&&((t.dateDone||t.dateClosed)?dayOf(t.dateDone||t.dateClosed)===today:t.completedObserved&&dayOf(t.completedObserved)===today));
  return {total:selected.length,open:open.length,dueToday:open.filter(t=>t.due&&dayOf(t.due)===today).sort(sort),
    overdue:open.filter(t=>t.due&&dayOf(t.due)<today).sort(sort),undated:open.filter(t=>!t.due).sort(sort),
    future:open.filter(t=>t.due&&dayOf(t.due)>today).sort(sort),completed,
    closed:selected.filter(t=>t.kind==="done"),cancelled:selected.filter(t=>t.kind==="cancelled")};
}
export function makeBrief(state,cfg,now){
  const day=dayOf(now),time=localTime(now);
  // When opened late, create only the relevant latest brief (no catch-up flood).
  const type=time>=cfg.evening?"evening":time>=cfg.morning?"morning":null;
  if(!type||state.briefs.some(b=>b.day===day&&b.type===type))return;
  const digest=scope=>{const a=agenda(state.tasks,now,scope);return {remaining:a.dueToday.length,overdue:a.overdue.length,completed:a.completed.length,undated:a.undated.length,open:a.open};};
  const b={id:day+":"+type,day,type,at:now,personal:digest("personal"),board:digest("board")};
  state.briefs.push(b);
  state.notes.push({id:b.id,type:"brief",title:type==="morning"?"План на сегодня":"Итоги дня",detail:"Личные: "+b.personal.remaining+" сегодня, "+b.personal.overdue+" просрочено, "+b.personal.completed+" выполнено. Доска: "+b.board.remaining+" сегодня, "+b.board.overdue+" просрочено, "+b.board.completed+" выполнено.",at:now,taskId:null});
  state.notes=state.notes.slice(-1000);
}
export function createSecretary({enabled=false,configFile=path.join(HOME,"secretary-config.json"),stateFile=path.join(HOME,"secretary-state.json"),
  clickupFile=process.env.DUDU_CONFIG||path.join(HOME,"dudu-config.json"),clock=Date.now,fetcher=fetch,notifications=()=>[]}={}){
  const activated=clock();
  let cfg=null,state=blank(),health=enabled?"not_configured":"disabled",busy=false,last=0,timer,generation=0,sourceError=false;
  if(enabled){
    try{const c=read(configFile,null);if(c)cfg=normalizeConfig(c);state=read(stateFile,blank());if(state.version!==1||!Array.isArray(state.tasks)||!Array.isArray(state.briefs)||!Array.isArray(state.changes)||!Array.isArray(state.seen))throw Error("invalid state");if(!Array.isArray(state.notes))state.notes=[];
      if(cfg){health="waiting";const c=read(clickupFile,{}).clickup;
        if(state.scope){const [team,user,fields,boards]=JSON.parse(state.scope);
          if(team!==digits(c?.teamId)||(digits(c?.userId)&&user!==digits(c?.userId))||JSON.stringify(fields)!==JSON.stringify([...cfg.ownerFieldIds].sort())||JSON.stringify(boards)!==JSON.stringify([...cfg.boardIds].sort()))state=blank();
        }
      }else state=blank();}
    catch{cfg=null;state=blank();health="config_error";}
  }
  const credentials=()=>read(clickupFile,{}).clickup;
  function ingest(){
    if(!enabled)return;
    const known=new Set((state.notes||[]).map(n=>n.id));
    const extra=[];
    for(const n of notifications()){
      if(!n?.id||!id(n.id)||known.has(n.id)||n.at<activated||n.at<clock()-DAY)continue;
      if(cfg&&["task_new","task_change"].includes(n.type))continue;
      if(!["calendar","task_mention","task_new","task_change"].includes(n.type))continue;
      extra.push({id:n.id,type:n.type,title:text(n.title),detail:text(n.detail,280),at:n.at,taskId:id(n.taskId),commentId:id(n.commentId)});
    }
    if(extra.length){const next={...state,notes:[...(state.notes||[]),...extra].slice(-1000)};try{save(stateFile,next);state=next;}catch{sourceError=true;}}
  }
  async function poll(force=false){
    ingest();
    if(!enabled||!cfg||busy||(!force&&last&&clock()-last<5*MIN))return;
    busy=true;last=clock();const gen=generation,current=cfg;
    try{
      const c=credentials();if(!c?.teamId||!c?.token){health="missing_clickup";return;}
      const scan=await collect(c,current,fetcher);
      if(gen!==generation)return;
      const next=reconcile(state,scan,clock());if(!state.scope)next.notes.push(...state.notes.filter(n=>["calendar","task_mention"].includes(n.type)));makeBrief(next,current,clock());
      save(stateFile,next);state=next;health="ok";sourceError=false;
    }catch(e){if(gen===generation){health=e.status===429?"rate_limited":e.code==="OWNER_FILTER"?"owner_filter_error":"error";sourceError=true;}}
    finally{busy=false;if(gen!==generation)void poll(true);}
  }
  function configure(body){
    if(!enabled)throw Error("Запустите офис с --tasks.");
    const next=normalizeConfig(body);
    const changed=!cfg||JSON.stringify([cfg.boardIds,cfg.ownerFieldIds])!==JSON.stringify([next.boardIds,next.ownerFieldIds]);
    save(configFile,next);cfg=next;generation++;
    if(changed){state=blank();save(stateFile,state);}
    health="waiting";last=0;sourceError=false;void poll(true);
  }
  function readBriefs(ids){
    if(!Array.isArray(ids)||ids.length>1000||ids.some(v=>typeof v!=="string"))throw Error("Некорректный список записок");
    const allowed=new Set(state.notes.map(n=>n.id));
    const next={...state,seen:[...new Set([...state.seen,...ids.filter(v=>allowed.has(v))])].slice(-1500)};save(stateFile,next);state=next;
  }
  function snapshot(summary=false){
    if(!enabled)return {enabled:false};
    const today=dayOf(clock()),briefs=state.briefs.filter(b=>b.day===today);
    const notes=(state.notes||[]).filter(n=>n.at>clock()-7*DAY).sort((a,b)=>b.at-a.at).map(n=>({...n,read:state.seen.includes(n.id)}));
    const base={enabled:true,configured:!!cfg,health,sourceError,busy,checkedAt:state.checkedAt,config:cfg||defaultConfig,briefs,unread:notes.filter(b=>!b.read).length,today};
    if(summary)return {...base,noteIds:notes.filter(n=>!n.read).map(n=>n.id)};
    return {...base,notes,tasks:state.tasks,changes:state.changes.filter(c=>c.day===today),personal:agenda(state.tasks,clock(),"personal"),board:agenda(state.tasks,clock(),"board")};
  }
  return {start(){if(enabled){void poll(true);timer=setInterval(poll,30_000,false);timer.unref();}},stop:()=>clearInterval(timer),poll,configure,snapshot,readBriefs};
}
