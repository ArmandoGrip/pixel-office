/** A local project archive cabinet is independent of the shared knowledge archive.
 * Names are display metadata. Only immutable UUIDs and explicit project links are
 * used for routing, and hidden cabinet directories are never walked by common tools. */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { ArchiveError, cleanPath, createArchive, hasSecret, MAX_FILE } from "./archive.mjs";
import { secretName, sensitivePath } from "./secret-policy.mjs";
import { sectionByFolder } from "./sections.mjs";

const CABINET=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PROJECT=/^[a-z0-9]{1,24}$/;
const MAX_CABINETS=100, MAX_TREE=25000;
const fail=(text,status=400)=>{throw new ArchiveError(text,status);};
const exists=f=>{try{return fs.lstatSync(f);}catch(e){if(e.code==="ENOENT")return null;throw e;}};
function directory(f,create=false){
  if(create&&!exists(f))fs.mkdirSync(f,{mode:0o700});
  const st=exists(f);
  if(!st?.isDirectory()||st.isSymbolicLink())fail("Папка архива недоступна или содержит ссылку",403);
  return f;
}
const fileSafe=st=>st?.isFile()&&!st.isSymbolicLink()&&st.nlink===1;
function cabinetName(raw){
  if(typeof raw!=="string"||!raw.trim()||raw.length>60||hasSecret(raw))fail("Укажите безопасное название шкафа, до 60 символов");
  const name=raw.trim().normalize("NFC");
  if(name.includes("/")||name.includes("\\")||cleanPath(name).length!==1||sectionByFolder(name))fail("Недопустимое или зарезервированное название шкафа");
  return name;
}
const key=s=>s.normalize("NFC").toLocaleLowerCase("ru");
function store(root,create=false){
  const archiveRoot=path.resolve(root);
  directory(archiveRoot);
  const base=directory(path.join(archiveRoot,".project-cabinets"),create),file=path.join(base,"index.json");
  function read(){
    const st=exists(file);
    if(!st){if(create)return [];fail("Реестр шкафов не найден",404);}
    if(!fileSafe(st)||st.size>256*1024)fail("Реестр шкафов повреждён или небезопасен",403);
    let list;try{list=JSON.parse(fs.readFileSync(file,"utf8"));}catch{fail("Реестр шкафов повреждён",403);}
    if(!Array.isArray(list)||list.length>MAX_CABINETS)fail("Реестр шкафов повреждён",403);
    const ids=new Set(),names=new Set(),projects=new Set();
    for(const c of list){
      if(!c||!CABINET.test(c.id)||typeof c.name!=="string"||cabinetName(c.name)!==c.name||
        ids.has(c.id)||names.has(key(c.name))||!Number.isFinite(c.createdAt)||
        !(c.projectId===null||typeof c.projectId==="string"&&PROJECT.test(c.projectId))||
        (c.projectId&&(projects.has(c.projectId)||typeof c.projectName!=="string"||!c.projectName||c.projectName.length>60)))
        fail("Реестр шкафов повреждён",403);
      ids.add(c.id);names.add(key(c.name));if(c.projectId)projects.add(c.projectId);
    }
    return list;
  }
  function save(list){
    // The local authenticated API is the only writer of this registry; the
    // separate MCP process only reads it, never links or deletes cabinets.
    const tmp=path.join(base,"index-"+crypto.randomUUID()+".tmp");
    try{fs.writeFileSync(tmp,JSON.stringify(list),{mode:0o600,flag:"wx"});fs.renameSync(tmp,file);}
    finally{fs.rmSync(tmp,{force:true});}
  }
  function cabinet(id){
    if(typeof id!=="string"||!CABINET.test(id))fail("Неизвестный шкаф",404);
    const c=read().find(c=>c.id===id);if(!c)fail("Шкаф не найден",404);
    const dir=directory(path.join(base,c.id)),files=directory(path.join(dir,"files"));
    return {c,files};
  }
  return {base,read,save,cabinet};
}
function cabinetPath(value){
  if(typeof value!=="string"||/^[\\/]|^[A-Za-z]:|\\\\/.test(value))fail("Укажите относительный путь внутри шкафа");
  const parts=cleanPath(value);
  if(parts.some(v=>secretName(v)||sensitivePath(v)||hasSecret(v))||sectionByFolder(parts[0]))
    fail("Файлы с ключами, закрытые разделы и настройки доступа запрещены",403);
  return parts.join("/");
}
function safeData(data){
  if(data.length>MAX_FILE)fail("Файл больше 25 МБ",413);
  const text=data.toString(data.includes(0)?"latin1":"utf8");
  if(hasSecret(text)||/"type"\s*:\s*"service_account"/.test(text)&&/"private_key"\s*:/.test(text)||
    /"client_secret"\s*:/.test(text)&&/"(?:refresh_token|client_id)"\s*:/.test(text))
    fail("Похоже, в файле есть пароль, ключ или токен",403);
  return data;
}
/** Refuse links, hard links and special files throughout the cabinet, including
 * version directories. The OS user remains trusted (this is not an OS sandbox). */
function checkTree(root){
  directory(root);
  const todo=[root];let n=0;
  while(todo.length){
    const p=todo.pop(),st=exists(p);
    if(++n>MAX_TREE||!st||st.isSymbolicLink())fail("Небезопасный или слишком большой архив",403);
    if(st.isDirectory())for(const item of fs.readdirSync(p))todo.push(path.join(p,item));
    else if(!fileSafe(st))fail("Небезопасный файл в архиве",403);
  }
}
function cabinetArchive(root){
  checkTree(root);const a=createArchive(root,{scope:null});
  const before=()=>checkTree(root),p=cabinetPath;
  const read=value=>{before();const doc=a.read(p(value));safeData(doc.data);return doc;};
  const visible=d=>{try{p(d.path);return true;}catch{return false;}};
  return {
    root,
    check:value=>cleanPath(p(value)),
    list:()=>{before();return a.list().filter(visible);},
    search:q=>{before();return a.search(q).filter(d=>{try{read(d.path);return true;}catch{return false;}});},
    deleted:()=>{before();return a.deleted().filter(visible);},
    read,
    versions:value=>{before();return a.versions(p(value));},
    write:(value,data,options)=>{before();return a.write(p(value),safeData(Buffer.isBuffer(data)?data:Buffer.from(String(data),"utf8")),options);},
    remove:(value,options)=>{before();return a.remove(p(value),options);},
    restore:(value,id,options)=>{
      before();const checked=p(value),old=a.versions(checked).find(v=>v.id===id);
      if(!old)fail("Такой версии нет",404);
      // Old versions may have been placed by the local OS user. Validate
      // before restoring, not after writing it back to the active archive.
      const version=path.join(root,".history","files",...cleanPath(checked),old.id);
      if(!fileSafe(exists(version))||exists(version).size>MAX_FILE)fail("Небезопасная версия",403);
      safeData(fs.readFileSync(version));
      return a.restore(checked,id,options);
    },
  };
}

export function createProjectCabinets({archiveRoot,team}){
  const s=store(archiveRoot,true);
  function list(){
    return s.read().map(c=>({...c,project: c.projectId?team.project(c.projectId)?.name||c.projectName:null,
      linked:!!(c.projectId&&team.project(c.projectId)),retired:!!(c.projectId&&!team.project(c.projectId))}));
  }
  function create(raw){
    const name=cabinetName(raw),all=s.read();
    if(all.length>=MAX_CABINETS)fail("Достигнут предел числа шкафов");
    if(all.some(c=>key(c.name)===key(name)))fail("Шкаф с таким названием уже есть",409);
    const c={id:crypto.randomUUID(),name,createdAt:Date.now(),projectId:null,projectName:null},dir=path.join(s.base,c.id);
    directory(dir,true);directory(path.join(dir,"files"),true);
    try{s.save([...all,c]);}catch(e){fs.rmdirSync(path.join(dir,"files"));fs.rmdirSync(dir);throw e;}
    return c;
  }
  function link({id,projectId,confirmed,confirmedName}={}){
    const all=s.read(),c=all.find(c=>c.id===id),project=team.project(projectId);
    if(!c||!project)fail("Шкаф или проект не найден",404);
    if(confirmed!==true||confirmedName!==project.name)fail("Подтвердите выбранный проект",409);
    if(c.projectId)fail("Шкаф уже привязан, перенос доступа к другому проекту запрещён",409);
    if(all.some(c=>c.projectId===project.id))fail("У проекта уже есть шкаф",409);
    const next={...c,projectId:project.id,projectName:project.name};
    s.save(all.map(x=>x.id===id?next:x));return next;
  }
  return {list,create,link,
    forProject:projectId=>projectId&&team.project(projectId)?list().find(c=>c.projectId===projectId&&c.linked)||null:null,
    open:id=>cabinetArchive(s.cabinet(id).files),
  };
}

/** The project-scoped MCP only receives the server-selected IDs. No call may
 * pick a cabinet by name or substitute another project. */
export function openLinkedProjectArchive({archiveRoot,cabinetId,projectId}){
  const s=store(archiveRoot),{c,files}=s.cabinet(cabinetId);
  if(typeof projectId!=="string"||!PROJECT.test(projectId)||c.projectId!==projectId)fail("Шкаф не принадлежит этому проекту",403);
  return cabinetArchive(files);
}
