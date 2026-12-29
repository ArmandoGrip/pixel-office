/** Loopback-only access gate. No credential in URLs, startup output or browser storage.
 * Pairing code is per process; the browser receives a separate HttpOnly session cookie.
 * This is not an OS sandbox: another process with the owner's file permissions can read the code.
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";

const LIFE = 12 * 60 * 60 * 1000;
const json = (res, status, value) => {
  res.writeHead(status, {"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store"});
  res.end(JSON.stringify(value));
};
const equal = (a,b) => {
  const x = Buffer.from(String(a || "")), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x,y);
};
export function createOfficeAuth(port, home = os.homedir(), now = Date.now) {
  const code = crypto.randomBytes(24).toString("base64url");
  const sessions = new Map(), name = "pixel_office_" + port;
  const dir = path.join(home, ".pixel-office", "auth"), file = path.join(dir, port + ".key");
  let failures = [], installed = false;
  function install() {
    // Refuse links at the credential directory; atomically replace an old code only
    // after the HTTP socket has bound. Mode 0600 is enforced on POSIX.
    fs.mkdirSync(dir,{recursive:true,mode:0o700});
    if(fs.lstatSync(path.dirname(dir)).isSymbolicLink() || fs.lstatSync(dir).isSymbolicLink() || !fs.lstatSync(dir).isDirectory()) throw Error("Небезопасная папка авторизации");
    if(process.platform !== "win32") fs.chmodSync(dir,0o700);
    const tmp = file + "." + crypto.randomBytes(8).toString("hex");
    try {
      fs.writeFileSync(tmp,code+"\n",{flag:"wx",mode:0o600});
      fs.renameSync(tmp,file);
      installed=true;
    } finally { fs.rmSync(tmp,{force:true}); }
  }
  function cleanup() {
    if (!installed) return;
    try { if(equal(fs.readFileSync(file,"utf8").trim(),code)) fs.unlinkSync(file); } catch {}
  }
  function sessionToken(req){
    const matches=String(req.headers.cookie || "").split(";").map(s=>s.trim()).filter(s=>s.startsWith(name+"="));
    return matches.length===1?matches[0].slice(name.length+1):"";
  }
  function expires(req) {
    const token=sessionToken(req), session=sessions.get(token);
    const stamp=now();
    if(!session || session.until<=stamp || session.host!==String(req.headers.host||"").toLowerCase()){if(session?.until<=stamp)sessions.delete(token);return 0;}
    return session.until;
  }
  function logout(req,res){
    if(req.method!=="POST"){json(res,405,{error:"Метод не поддерживается"});return false;}
    if(req.headers.origin!=="http://"+String(req.headers.host||"").toLowerCase()){json(res,403,{error:"Чужой сайт"});return false;}
    if(expires(req))sessions.delete(sessionToken(req));
    res.setHeader("Set-Cookie",name+"=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0");
    json(res,200,{ok:true});return true;
  }
  async function login(req,res) {
    const host=String(req.headers.host||"").toLowerCase();
    if(req.method!=="POST"){json(res,405,{error:"Метод не поддерживается"});return;}
    if(req.headers.origin!=="http://"+host){json(res,403,{error:"Чужой сайт"});return;}
    if(!String(req.headers["content-type"]||"").startsWith("application/x-www-form-urlencoded")){json(res,415,{error:"Неверный формат"});return;}
    const stamp=now();failures=failures.filter(t=>stamp-t<60000);
    if(failures.length>=10){res.setHeader("Retry-After","60");json(res,429,{error:"Слишком много попыток. Попробуйте через минуту."});return;}
    let body="", size=0;
    try { for await(const chunk of req){ size+=chunk.length;if(size>4096){json(res,413,{error:"Слишком длинный запрос"});return;}body+=chunk.toString("utf8");} }
    catch {json(res,400,{error:"Неверный запрос"});return;}
    const params=new URLSearchParams(body);
    if(!installed || params.getAll("code").length!==1 || !equal(params.get("code")?.trim(),code)){
      failures.push(now());json(res,401,{error:"Неверный код доступа. Проверьте файл текущего запуска."});return;
    }
    failures=[];
    if(expires(req))sessions.delete(sessionToken(req));
    for(const [k,s] of sessions)if(s.until<=now())sessions.delete(k);
    if(sessions.size>=32){json(res,429,{error:"Слишком много сеансов. Перезапустите офис."});return;}
    const token=crypto.randomBytes(32).toString("base64url");
    sessions.set(token,{host,until:now()+LIFE});
    // HTTP is deliberately confined to 127.0.0.1. SameSite+Origin protect
    // browser requests; different ports use distinct cookie names.
    res.setHeader("Set-Cookie",name+"="+token+"; Path=/; HttpOnly; SameSite=Strict; Max-Age="+LIFE/1000);
    json(res,200,{ok:true});
  }
  return {file,install,cleanup,expires,authorized:req=>!!expires(req),login,logout};
}
