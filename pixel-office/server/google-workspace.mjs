/** Restricted Google Docs/Sheets access for the local accounting employee.
 * No external URL, file ID, credential, or OAuth token is supplied by the model.
 * All files are individually allowlisted by the office owner outside the repo.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";

export const workspaceDir = () => path.join(os.homedir(), ".pixel-office", "google-workspace");
const TOKEN = "https://oauth2.googleapis.com/token";
const DOCS = "https://docs.googleapis.com/v1/documents";
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
const LIMIT = 2000, TEXT_LIMIT = 40000, MAX_RESPONSE = 8 * 1024 * 1024;
const ID = /^[A-Za-z0-9_-]{1,200}$/;
const scopes = {
  document: "https://www.googleapis.com/auth/documents",
  spreadsheet: "https://www.googleapis.com/auth/spreadsheets",
};
const fail = message => { throw new WorkspaceError(message); };
export class WorkspaceError extends Error {}
const inside = (root, file) => {
  const relative = path.relative(root, file);
  return relative === "" || (!path.isAbsolute(relative) && relative.split(path.sep)[0] !== "..");
};
export function privateWorkspacePaths(dir = workspaceDir()) {
  const paths = [path.resolve(dir)];
  try { const real = fs.realpathSync(dir); if (!paths.includes(real)) paths.push(real); } catch {}
  return paths;
}
export function isWorkspacePrivate(file, dir = workspaceDir()) {
  return privateWorkspacePaths(dir).some(root => inside(root, file));
}

function localJson(dir, name, maximum = 128000) {
  try {
    const file = fs.realpathSync(path.join(dir, name));
    if (!inside(fs.realpathSync(dir), file) || !fs.statSync(file).isFile() || fs.statSync(file).size > maximum) fail("Некорректный локальный конфиг Google Workspace");
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch { fail("Настройте локальные config.json и service-account.json по инструкции GOOGLE_WORKSPACE.md."); }
}
export function readWorkspaceConfig(dir = workspaceDir()) {
  const raw = localJson(dir, "config.json");
  if (!raw || !Array.isArray(raw.files) || raw.files.length > 100) fail("config.json: требуется массив files (до 100 файлов).");
  const names = new Set(), ids = new Set();
  const files = raw.files.map(f => {
    if (!f || !Object.hasOwn(scopes, f.kind) || typeof f.alias !== "string" || !f.alias.trim() || f.alias.length > 100 ||
        typeof f.id !== "string" || !ID.test(f.id) || !["read", "edit"].includes(f.access) ||
        names.has(f.alias) || ids.has(f.id)) fail("config.json: неверный или повторяющийся alias/id, kind или access.");
    names.add(f.alias); ids.add(f.id);
    return { alias:f.alias, id:f.id, kind:f.kind, access:f.access };
  });
  const credentials = localJson(dir, "service-account.json");
  if (credentials?.type !== "service_account" || typeof credentials.client_email !== "string" ||
      !/^[^\s@]+@[^\s@]+\.gserviceaccount\.com$/i.test(credentials.client_email) ||
      typeof credentials.private_key !== "string" ||
      (credentials.token_uri && credentials.token_uri !== TOKEN)) fail("Требуется JSON-ключ сервисного аккаунта Google.");
  let privateKey;
  try { privateKey = crypto.createPrivateKey(credentials.private_key); }
  catch { fail("Не удалось прочитать приватный ключ сервисного аккаунта."); }
  if (privateKey.asymmetricKeyType !== "rsa") fail("Требуется RSA-ключ сервисного аккаунта.");
  return { files, email: credentials.client_email, privateKey };
}
export function workspaceReady(dir = workspaceDir()) {
  try { return readWorkspaceConfig(dir).files.length > 0; } catch { return false; }
}

/** Fixed endpoint, restricted scopes, one-hour signed assertion (no domain impersonation). */
export function createGoogleClient(config, fetcher = globalThis.fetch, now = () => Date.now()) {
  const tokens = new Map();
  async function response(url, options) {
    let r;
    try { r = await fetcher(url, { ...options, redirect:"error", signal:AbortSignal.timeout(20000) }); }
    catch { fail("Не удалось связаться с Google. При записи сначала проверь файл; не повторяй изменение вслепую."); }
    if (!r.ok) fail("Google отклонил запрос (HTTP " + r.status + "). Проверь доступ сервисного аккаунта, API и конфигурацию.");
    // Do not leak raw Google error bodies or tokens to the agent.
    try {
      if (Number(r.headers?.get?.("content-length")) > MAX_RESPONSE) fail("Ответ Google слишком большой. Используй меньший диапазон.");
      let text;
      if(r.body?.getReader){
        const reader=r.body.getReader(), chunks=[];let bytes=0;
        try{for(;;){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_RESPONSE){await reader.cancel();fail("Ответ Google слишком большой. Используй меньший диапазон.");}chunks.push(Buffer.from(value));}}
        finally{reader.releaseLock();}
        text=Buffer.concat(chunks).toString("utf8");
      }else{text=await r.text();if(Buffer.byteLength(text)>MAX_RESPONSE)fail("Ответ Google слишком большой. Используй меньший диапазон.");}
      return JSON.parse(text);
    } catch (e) { if (e instanceof WorkspaceError) throw e; fail("Google вернул некорректный ответ."); }
  }
  async function token(scope) {
    const cached = tokens.get(scope), stamp = now();
    if (cached && cached.expires > stamp + 60000) return cached.value;
    const iat = Math.floor(stamp / 1000), encode = obj => Buffer.from(JSON.stringify(obj)).toString("base64url");
    const unsigned = encode({ alg:"RS256", typ:"JWT" }) + "." + encode({ iss:config.email, scope, aud:TOKEN, iat, exp:iat+3600 });
    const assertion = unsigned + "." + crypto.sign("RSA-SHA256", Buffer.from(unsigned), config.privateKey).toString("base64url");
    const data = await response(TOKEN, { method:"POST", headers:{"content-type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({grant_type:"urn:ietf:params:oauth:grant-type:jwt-bearer", assertion}).toString() });
    if (typeof data.access_token !== "string" || !data.access_token || !Number.isFinite(data.expires_in) || data.expires_in <= 0) fail("Google не выдал токен доступа.");
    tokens.set(scope,{value:data.access_token,expires:stamp+Math.min(data.expires_in,3600)*1000});
    return data.access_token;
  }
  return async (kind, suffix, {method="GET", body, query, writeScope=false} = {}) => {
    const base=kind==="document"?DOCS:SHEETS;
    const scope=scopes[kind]+(method==="GET"&&!writeScope?".readonly":"");
    const url=base+"/"+suffix+(query?"?"+new URLSearchParams(query):"");
    const headers={authorization:"Bearer "+await token(scope),...(body?{"content-type":"application/json"}:{})};
    return response(url,{method,headers,...(body?{body:JSON.stringify(body)}:{})});
  };
}
const enc = encodeURIComponent;
const columns = name => [...name].reduce((n,c)=>n*26+c.charCodeAt(0)-64,0);
function cellRange(value) {
  const m = typeof value==="string" && /^([A-Z]{1,3})([1-9]\d{0,6})(?::([A-Z]{1,3})([1-9]\d{0,6}))?$/.exec(value);
  if (!m) fail("Укажи конечный A1-диапазон без названия листа, например A1:D20.");
  const w=columns(m[3]||m[1])-columns(m[1])+1,h=Number(m[4]||m[2])-Number(m[2])+1;
  if (w<1||h<1||w*h>LIMIT) fail("Диапазон должен содержать не более "+LIMIT+" ячеек.");
  return {w,h};
}
function appendWidth(value) {
  const m = typeof value==="string" && /^([A-Z]{1,3}):([A-Z]{1,3})$/.exec(value);
  if (!m) fail("Для добавления строк укажи колонки таблицы, например A:D.");
  const w=columns(m[2])-columns(m[1])+1;
  if (w<1||w>100) fail("Укажи от 1 до 100 колонок.");
  return w;
}
function sheetRange(tab, range) {
  if(typeof tab!=="string"||!tab||tab.length>100||/[\u0000-\u001f]/.test(tab))fail("Укажи название листа.");
  return "'"+tab.replace(/'/g,"''")+"'!"+range;
}
function matrix(value,w,h,{expected=false,allowBlanks=false}={}) {
  if (!Array.isArray(value)||!value.length||value.length*w>LIMIT||(h!=null&&value.length!==h)) fail("Размер массива не соответствует диапазону.");
  if (!value.every(row=>Array.isArray(row)&&row.length===w&&row.every(v=>(typeof v==="string"&&v.length<=10000)||typeof v==="boolean"||Number.isFinite(v)))) fail("Ячейки должны содержать строки, числа или true/false.");
  if (JSON.stringify(value).length>60000) fail("Слишком большой объём записи.");
  if (!expected && value.some(row=>row.some(v=>typeof v==="string"&&v.startsWith("=")))) fail("Формулы не записываются: значения передаются в RAW.");
  if (!expected && !allowBlanks && value.some(row=>row.some(v=>v===""))) fail("Очистка ячеек через этот инструмент не разрешена.");
  return value;
}
function normalized(values,w,h) {
  return Array.from({length:h},(_,i)=>Array.from({length:w},(_,j)=>values?.[i]?.[j]??""));
}
function tabs(doc) {
  const out=[];
  function walk(items) { for(const tab of items||[]){if(tab.tabProperties?.tabId)out.push({id:tab.tabProperties.tabId,title:tab.tabProperties.title,body:tab.documentTab?.body});walk(tab.childTabs);} }
  walk(doc.tabs); return out.length?out:[{id:"",title:"Документ",body:doc.body}];
}
function extractText(elements) {
  return (elements||[]).map(el=>{
    if(el.paragraph)return (el.paragraph.elements||[]).map(e=>e.textRun?.content||"").join("");
    if(el.table)return (el.table.tableRows||[]).map(r=>(r.tableCells||[]).map(c=>extractText(c.content)).join("\t")).join("\n");
    if(el.tableOfContents)return extractText(el.tableOfContents.content);
    return "";
  }).join("");
}
function selectTab(doc,id) {
  const all=tabs(doc);
  if(id==null)return all[0];
  const found=all.find(t=>t.id===id);
  if(!found)fail("Вкладка не найдена. Сначала прочитай список вкладок.");
  return found;
}

export function createWorkspace({dir=workspaceDir(),readOnly=true,actor="accounting",client,config,now=()=>Date.now()}={}) {
  const settings=config||readWorkspaceConfig(dir),call=client||createGoogleClient(settings);
  const lookup=(alias,kind,edit=false)=>{
    const f=settings.files.find(f=>f.alias===alias&&f.kind===kind);
    if(!f)fail("Файл не разрешён. Используй workspace_list.");
    if(edit&&(readOnly||f.access!=="edit"))fail("Этот файл или режим задачи открыт только для чтения.");
    return f;
  };
  const docRead=f=>call("document",enc(f.id),{query:{includeTabsContent:"true"},writeScope:!readOnly&&f.access==="edit"});
  const sheetMeta=f=>call("spreadsheet",enc(f.id),{query:{fields:"properties(title),sheets(properties(title,sheetId,gridProperties(rowCount,columnCount)))"}});
  const values=(f,tab,range,render)=>call("spreadsheet",enc(f.id)+"/values/"+enc(sheetRange(tab,range)),{query:{valueRenderOption:render,majorDimension:"ROWS"}});
  function journal(operation,alias,detail,state) {
    const file=path.join(dir,"audit.jsonl");
    // Disallow a symlink / redirected journal outside the private folder.
    if(fs.existsSync(file)&&!inside(fs.realpathSync(dir),fs.realpathSync(file)))fail("Журнал Google Workspace вне локальной папки.");
    fs.appendFileSync(file,JSON.stringify({time:new Date(now()).toISOString(),actor,operation,alias,detail,state})+"\n",{mode:0o600});
  }
  async function write(operation,alias,detail,fn) {
    try { journal(operation,alias,detail,"started"); } catch { fail("Не удалось создать журнал. Запись отменена."); }
    let result;
    try { result=await fn(); } catch(e) {
      try { journal(operation,alias,detail,"not_confirmed"); } catch {}
      throw e;
    }
    try { journal(operation,alias,detail,"confirmed"); } catch { fail("Google подтвердил запись, но не удалось обновить журнал. Не повторяй операцию."); }
    return result;
  }
  const api={
    list(){ return settings.files.map(({alias,kind,access})=>({alias,kind,access:readOnly?"read":access})); },
    async docsRead({alias,tab_id,offset=0}){
      if(!Number.isSafeInteger(offset)||offset<0)fail("Некорректное смещение.");
      const doc=await docRead(lookup(alias,"document")),tab=selectTab(doc,tab_id),text=extractText(tab.body?.content);
      return {title:doc.title,revision:doc.revisionId,tabs:tabs(doc).map(({id,title})=>({id,title})),tab_id:tab.id,offset,text:text.slice(offset,offset+TEXT_LIMIT),next_offset:offset+TEXT_LIMIT<text.length?offset+TEXT_LIMIT:null};
    },
    async docsAppend({alias,tab_id,revision,text}){
      const f=lookup(alias,"document",true);
      if(typeof text!=="string"||!text.trim()||text.length>TEXT_LIMIT||typeof revision!=="string"||!revision||typeof tab_id!=="string")fail("Для дополнения укажи вкладку и revision из docs_read, а также непустой текст.");
      const doc=await docRead(f),tab=selectTab(doc,tab_id);
      if(doc.revisionId!==revision)fail("Документ изменился. Прочитай его заново.");
      return write("docs_append",alias,{tab:tab.id,characters:text.length},async()=>{
        const response=await call("document",enc(f.id)+":batchUpdate",{method:"POST",body:{
          writeControl:{requiredRevisionId:revision},requests:[{insertText:{endOfSegmentLocation:tab.id?{tabId:tab.id}:{},text:"\n"+text}}]
        }});
        if(!Array.isArray(response.replies)||response.replies.length!==1)fail("Google не подтвердил операцию. Проверь документ перед повтором.");
        return {ok:true,tab_id:tab.id,characters:text.length};
      });
    },
    async sheetsInfo({alias}){
      const data=await sheetMeta(lookup(alias,"spreadsheet"));
      return {title:data.properties?.title,sheets:(data.sheets||[]).map(s=>s.properties)};
    },
    async sheetsRead({alias,sheet,range,render="value"}){
      const f=lookup(alias,"spreadsheet"),{w,h}=cellRange(range);
      if(!["value","formula"].includes(render))fail("render: value или formula.");
      const data=await values(f,sheet,range,render==="formula"?"FORMULA":"UNFORMATTED_VALUE");
      const result=normalized(data.values,w,h);
      if(JSON.stringify(result).length>60000)fail("Слишком много данных, укажи меньший диапазон.");
      return {sheet,range,render,values:result};
    },
    async sheetsUpdate({alias,sheet,range,expected,values:rows}){
      const f=lookup(alias,"spreadsheet",true),{w,h}=cellRange(range),target=sheetRange(sheet,range);
      matrix(expected,w,h,{expected:true});matrix(rows,w,h);
      const old=normalized((await values(f,sheet,range,"FORMULA")).values,w,h);
      if(JSON.stringify(old)!==JSON.stringify(expected))fail("Ячейки изменились. Прочитай диапазон заново с render=formula.");
      if(old.some(row=>row.some(v=>typeof v==="string"&&v.startsWith("="))))fail("Диапазон содержит формулы. Выбери только ячейки с данными.");
      return write("sheets_update",alias,{sheet,range,cells:w*h},async()=>{
        const result=await call("spreadsheet",enc(f.id)+"/values/"+enc(target),{method:"PUT",query:{valueInputOption:"RAW"},body:{majorDimension:"ROWS",values:rows}});
        if(typeof result.updatedRange!=="string"||!Number.isFinite(result.updatedCells))fail("Google не подтвердил диапазон записи. Проверь таблицу перед повтором.");
        return {ok:true,updatedRange:result.updatedRange,updatedCells:result.updatedCells};
      });
    },
    async sheetsAppend({alias,sheet,columns:cols,values:rows}){
      const f=lookup(alias,"spreadsheet",true),w=appendWidth(cols),target=sheetRange(sheet,cols);matrix(rows,w,null,{allowBlanks:true});
      return write("sheets_append",alias,{sheet,columns:cols,rows:rows.length},async()=>{
        const result=await call("spreadsheet",enc(f.id)+"/values/"+enc(target)+":append",{method:"POST",query:{valueInputOption:"RAW",insertDataOption:"INSERT_ROWS"},body:{majorDimension:"ROWS",values:rows}});
        if(typeof result.updates?.updatedRange!=="string"||!Number.isFinite(result.updates?.updatedCells))fail("Google не подтвердил добавление строк. Проверь таблицу перед повтором.");
        return {ok:true,updatedRange:result.updates.updatedRange,updatedCells:result.updates.updatedCells};
      });
    },
    /** Read-only connection check, no actual file contents returned or printed. */
    async check(){
      const result=[];
      for(const f of settings.files){
        try {
          if(f.kind==="document")await call("document",enc(f.id),{query:{fields:"title"}});
          else await sheetMeta(f);
          result.push({alias:f.alias,kind:f.kind,readable:true});
        } catch(e){result.push({alias:f.alias,kind:f.kind,readable:false,error:e instanceof WorkspaceError?e.message:"Не удалось проверить доступ"});}
      }
      return result;
    }
  };
  return api;
}

export const WORKSPACE_READ_TOOLS=["workspace_list","docs_read","sheets_info","sheets_read"];
export const WORKSPACE_EDIT_TOOLS=["docs_append","sheets_update","sheets_append"];
export const workspaceTools=readOnly=>[...WORKSPACE_READ_TOOLS,...(readOnly?[]:WORKSPACE_EDIT_TOOLS)].map(n=>"mcp__googleworkspace__"+n);
