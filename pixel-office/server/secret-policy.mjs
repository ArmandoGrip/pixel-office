/** Shared defensive file, process environment and publication policy.
 * These are application controls, not isolation from other software running as the same OS user.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { hasSecret } from "./archive.mjs";

const SECRET_NAME = /(?:^|\.)env(?:\.|$)|^(?:id_(?:rsa|dsa|ecdsa|ed25519)(?:\.pub)?|\.?(?:npmrc|pypirc|netrc|pgpass)|credentials(?:\.json)?|service[-_]?account.*\.json|dudu-(?:config|google|state)\.json|secretary-(?:config|state)\.json|google-workspace-config\.json|secrets?\.(?:json|ya?ml|toml|ini)|\.credentials\.json)$|\.(?:pem|key|pfx|p12|p8|jks|keystore|kdbx?|ppk|ovpn)$/i;
const SECRET_DIR = /^(?:\.git|\.ssh|\.aws|\.azure|\.kube|\.gnupg|\.claude|\.codex|\.docker|\.password-store|\.journal|\.project-cabinets)$/i;
const EXAMPLE = /\.(?:example|sample|template|dist)$/i;
// Permit obvious environment templates, not files that only look like key templates.
export const secretName = name => { const clean=String(name).replace(/^\d+-/,""); return SECRET_NAME.test(clean) && !(/(?:^|\.)env(?:\.|$)/i.test(clean) && EXAMPLE.test(clean)); };
const parts = p => String(p).replace(/\\/g,"/").split("/").filter(Boolean);
const norm = p => process.platform==="win32"?path.resolve(p).toLowerCase():path.resolve(p);
export function within(root,p) {
  const relative=path.relative(norm(root),norm(p));
  return relative==="" || (!path.isAbsolute(relative) && relative.split(path.sep)[0]!=="..");
}
export function sensitivePath(p,extra=[]) {
  const names=parts(p);
  if(names.some(k=>secretName(k)||SECRET_DIR.test(k)))return true;
  const lo=names.map(n=>n.toLowerCase());
  if(lo.some((n,i)=>n===".pixel-office" && ["auth","google-workspace","secretary-writes"].includes(lo[i+1])))return true;
  if(lo.some((n,i)=>n===".config" && ["gh","gcloud"].includes(lo[i+1])))return true;
  return extra.some(root=>within(root,p));
}

// Check every path component for symlinks/junctions; for new files inspect the
// existing ancestors. Do not follow links or open hard-linked files.
export function safePhysical(p) {
  let cur=p;
  for(;;){
    try{
      const st=fs.lstatSync(cur);
      if(st.isSymbolicLink() || (cur===p && st.isFile() && st.nlink>1))return false;
    }catch(e){if(e.code!=="ENOENT")return false;}
    const parent=path.dirname(cur);if(parent===cur)break;cur=parent;
  }
  return true;
}
// Detect credential-shaped JSON / PEM even when a downloaded key has an
// arbitrary filename. Inspect only a bounded prefix, never return contents.
function credentialFile(p,st){
  if(!st?.isFile())return false;
  const fd=fs.openSync(p,"r");try{
    const b=Buffer.alloc(Math.min(st.size,131072));const len=fs.readSync(fd,b,0,b.length,0);
    const text=b.toString("utf8",0,len);
    if(/-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/.test(text))return true;
    if(/"type"\s*:\s*"service_account"/.test(text)&&/"private_key"\s*:/.test(text))return true;
    if(/"client_secret"\s*:/.test(text)&&/"(?:refresh_token|client_id)"\s*:/.test(text))return true;
    return false;
  }finally{fs.closeSync(fd);}
}
function stat(p){try{return fs.lstatSync(p);}catch(e){if(e.code==="ENOENT")return null;throw e;}}
const READS=new Set(["Read","Grep","Glob"]);
const WRITES=new Set(["Edit","Write","NotebookEdit"]);

/** Deny broad recursive searches if they could touch protected entries.
 * Native Read deny rules also filter Grep/Glob best-effort; do not rely on that
 * alone. Ask for a narrower folder instead of scanning secrets or links.
 */
function safeTree(p,extra) {
  const stack=[p];let count=0;
  while(stack.length){
    const cur=stack.pop();
    if(++count>25000 || sensitivePath(cur,extra))return false;
    const st=stat(cur);if(!st || st.isSymbolicLink() || (st.isFile()&&st.nlink>1))return false;
    if(st.isDirectory())for(const entry of fs.readdirSync(cur))stack.push(path.join(cur,entry));
    else if(!st.isFile()||credentialFile(cur,st))return false;
  }
  return true;
}
export function fileCallAllowed(policy,event) {
  try {
    const {tool_name:tool,tool_input:input,cwd}=event||{};
    if(!READS.has(tool)&&!WRITES.has(tool))return false;
    if(!input || typeof input!=="object")return false;
    const search=tool==="Grep"||tool==="Glob", write=WRITES.has(tool);
    const roots=write?policy.write:policy.read;
    if(!Array.isArray(roots)||!roots.length)return false;
    // Resolve omitted search path from the known task root, never from a
    // path supplied by an outside instruction.
    const raw=search?(input.path??cwd??policy.read[0]):tool==="NotebookEdit"?input.notebook_path:input.file_path;
    if(typeof raw!=="string"||!raw||raw.includes("\0")||/^(?:\\\\|\/\/|\\\\\?)/.test(raw))return false;
    const p=path.resolve(policy.read[0],raw), extra=policy.private||[];
    if(!roots.some(root=>within(root,p))||sensitivePath(p,extra)||!safePhysical(p))return false;
    if(write && (policy.protectedWrites||[]).some(root=>within(root,p)))return false;
    if(write && [input.content,input.new_string,input.new_source].some(v=>typeof v==="string"&&hasSecret(v)))return false;
    const st=stat(p);
    if(search)return !!st && safeTree(p,extra);
    if(st && (!st.isFile()||credentialFile(p,st)))return false;
    return write || !!st;
  }catch{return false;}
}

// Claude matches Read deny rules against file mentions and attempts to filter
// built-in searches. Hooks check concrete paths and tree boundaries as well.
export function secretDenyRules(extra=[]) {
  const patterns=["**/.env","**/.env.*","**/*.env","**/*.env.*","**/*.pem","**/*.key","**/*.p12","**/*.pfx","**/*.p8","**/*.ppk","**/*.ovpn","**/*.jks","**/*.keystore","**/*.kdbx","**/id_rsa*","**/id_ed25519*","**/id_ecdsa*","**/id_dsa*","**/credentials.json","**/service-account*.json","**/service_account*.json","**/dudu-config.json","**/dudu-google.json","**/dudu-state.json","**/.npmrc","**/.netrc","**/.pypirc","**/.pgpass","**/.git/**","**/.ssh/**","**/.aws/**","**/.azure/**","**/.kube/**","**/.gnupg/**","**/.claude/**","**/.codex/**","**/.docker/**","**/.config/gh/**","**/.config/gcloud/**","**/.journal/**","**/.project-cabinets/**"];
  for(const p of extra){
    const root=p.replace(/^([A-Za-z]):/,(_,d)=>"/"+d.toLowerCase()).replace(/\\/g,"/");
    patterns.push(root,root+"/**");
  }
  return ["Read","Grep","Glob","Edit","Write","NotebookEdit"].flatMap(tool=>patterns.map(p=>tool+"("+ (p.startsWith("/")?"/"+p:p)+")"));
}
export function privateRoots(home=os.homedir(),extra=[]) {
  const root=path.join(home,".pixel-office");
  const list=[path.join(root,"auth"),path.join(root,"google-workspace"),path.join(root,"secretary-writes"),path.join(root,"dudu-config.json"),path.join(root,"dudu-google.json"),path.join(root,"dudu-state.json"),path.join(root,"secretary-config.json"),path.join(root,"secretary-state.json"),process.env.DUDU_CONFIG,process.env.DUDU_STATE,...extra];
  return [...new Set(list.filter(Boolean).flatMap(p=>{try{return [path.resolve(p),fs.realpathSync(p)];}catch{return[path.resolve(p)];}}))];
}
// Explicit environment allowlist. Provider credential variables are the only
// deliberate exception when the installed Claude CLI needs its own API login.
const ENV = new Set("PATH HOME USERPROFILE HOMEDRIVE HOMEPATH SYSTEMROOT WINDIR SYSTEMDRIVE COMSPEC PATHEXT TEMP TMP TMPDIR APPDATA LOCALAPPDATA PROGRAMFILES PROGRAMFILES(X86) PROGRAMW6432 PROGRAMDATA ALLUSERSPROFILE USER USERNAME LOGNAME SHELL LANG LC_ALL LC_CTYPE TERM COLORTERM NUMBER_OF_PROCESSORS PROCESSOR_ARCHITECTURE OS TZ CLAUDE_CONFIG_DIR ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN ANTHROPIC_BASE_URL".split(" "));
export function agentEnv(source=process.env) {
  return {...Object.fromEntries(Object.entries(source).filter(([k,v])=>ENV.has(k.toUpperCase())&&typeof v==="string")),
    CLAUDE_CODE_DISABLE_FILE_MENTIONS:"1",CLAUDE_CODE_DISABLE_AUTO_MEMORY:"1",DISABLE_AUTOUPDATER:"1"};
}
