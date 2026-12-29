import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {spawn,spawnSync} from "node:child_process";
import net from "node:net";
import {Readable} from "node:stream";
import {fileURLToPath} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
import {agentEnv,fileCallAllowed,privateRoots,secretDenyRules,secretName} from "../server/secret-policy.mjs";
import {publicationBlock,secretContent,risk} from "../server/pr.mjs";
import {createOfficeAuth} from "../server/office-auth.mjs";
const server=fileURLToPath(new URL("../server/server.mjs",import.meta.url));
const hook=fileURLToPath(new URL("../server/file-guard.mjs",import.meta.url));
function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"security-office-"));t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  return home;
}
test("file policy prevents direct secret access, links, broad search and writes in read-only tasks",t=>{
  const home=fixture(t),work=path.join(home,"work"),other=path.join(home,"other"),docs=path.join(work,"docs");
  fs.mkdirSync(docs,{recursive:true});fs.mkdirSync(other);fs.writeFileSync(path.join(docs,"ok.md"),"safe marker");fs.writeFileSync(path.join(work,".env"),"synthetic");
  fs.writeFileSync(path.join(work,"service-account.json"),"synthetic");
  fs.writeFileSync(path.join(work,"2-id_rsa"),"synthetic");
  fs.writeFileSync(path.join(work,"random-download.json"),JSON.stringify({type:"service_account",private_key:"synthetic"}));
  fs.writeFileSync(path.join(other,"private.txt"),"synthetic");
  const policy={read:[work],write:[work],private:privateRoots(home)};
  const call=(tool,input,p=policy)=>fileCallAllowed(p,{tool_name:tool,tool_input:input,cwd:work});
  assert.equal(call("Read",{file_path:"docs/ok.md"}),true);
  assert.equal(call("Read",{file_path:".env"}),false);
  assert.equal(call("Read",{file_path:"service-account.json"}),false);
  assert.equal(call("Read",{file_path:"2-id_rsa"}),false);
  assert.equal(call("Read",{file_path:"random-download.json"}),false);
  assert.equal(call("Write",{file_path:"docs/new.md",content:"DB_PASSWORD=Abc12xyz"}),false);
  assert.equal(call("Write",{file_path:"docs/new.md"},{...policy,protectedWrites:[docs]}),false);
  assert.equal(call("Read",{file_path:"../other/private.txt"}),false);
  assert.equal(call("Write",{file_path:"docs/new.md"}),true);
  assert.equal(call("Write",{file_path:"docs/work.key"}),false);
  assert.equal(call("Write",{file_path:"docs/new.md"},{...policy,write:[]}),false);
  assert.equal(call("Grep",{path:docs,pattern:"safe"}),true);
  assert.equal(call("Grep",{path:work,pattern:"x"}),false);
  assert.equal(call("Glob",{pattern:"**/*"}),false);
  if(process.platform!=="win32"){
    fs.symlinkSync(path.join(other,"private.txt"),path.join(docs,"alias.md"));
    assert.equal(call("Read",{file_path:"docs/alias.md"}),false);
    assert.equal(call("Grep",{path:docs,pattern:"x"}),false);
    fs.linkSync(path.join(other,"private.txt"),path.join(docs,"hard.md"));
    assert.equal(call("Read",{file_path:"docs/hard.md"}),false);
  }
  for(const name of ["dudu-config.json","dudu-google.json","dudu-state.json","secretary-config.json","secretary-state.json",".npmrc","2-id_rsa","prod.env","server.pem"]) assert.equal(secretName(name),true);
  assert.ok(secretDenyRules(privateRoots(home)).some(rule=>rule.includes("google-workspace/**")));
  const ok=spawnSync(process.execPath,[hook,JSON.stringify(policy)],{input:JSON.stringify({tool_name:"Read",tool_input:{file_path:"docs/ok.md"}})});
  const bad=spawnSync(process.execPath,[hook,JSON.stringify(policy)],{input:JSON.stringify({tool_name:"Read",tool_input:{file_path:".env"}})});
  assert.equal(ok.status,0);assert.equal(bad.status,2);assert.equal(spawnSync(process.execPath,[hook,"{}"],{input:"invalid"}).status,2);
});
test("minimal environment retains CLI login variables but never integration or arbitrary secrets",()=>{
  const e=agentEnv({PATH:"x",HOME:"home",ANTHROPIC_API_KEY:"synthetic-cli-auth",CLICKUP_TOKEN:"synthetic",AWS_SECRET_ACCESS_KEY:"synthetic",GITHUB_TOKEN:"synthetic",DATABASE_URL:"synthetic",NODE_OPTIONS:"--require bad.js",CLAUDE_CODE_DISABLE_FILE_MENTIONS:"0"});
  assert.equal(e.PATH,"x");assert.equal(e.ANTHROPIC_API_KEY,"synthetic-cli-auth");assert.equal(e.CLAUDE_CODE_DISABLE_FILE_MENTIONS,"1");
  for(const k of ["CLICKUP_TOKEN","AWS_SECRET_ACCESS_KEY","GITHUB_TOKEN","DATABASE_URL","NODE_OPTIONS"])assert.equal(e[k],undefined);
});
test("PR blocks detected secrets and unscanned blobs even when ordinary risks remain reviewable",()=>{
  assert.equal(publicationBlock({path:"src/normal.txt",status:"A"},"safe data"),"");
  assert.notEqual(publicationBlock({path:"src/.env",status:"A"},""),"");
  assert.notEqual(publicationBlock({path:"dudu-config.json",status:"M"},"{}"),"");
  assert.notEqual(publicationBlock({path:"src/normal.txt",status:"M"},"DB_PASSWORD=Abc12xyz"),"");
  assert.notEqual(publicationBlock({path:"binary.dat",status:"A"},null),"");
  assert.equal(publicationBlock({path:"src/.env",status:"D"},null),"");
  assert.equal(secretContent("token: ${TOKEN}"),false);
  assert.ok(risk({path:".github/workflows/test.yml",status:"M"},""));
});
test("local code is not browser session credential; sessions expire",async t=>{
  const home=fixture(t);let now=1000;
  const auth=createOfficeAuth(12345,home,()=>now);auth.install();t.after(auth.cleanup);
  const code=fs.readFileSync(auth.file,"utf8").trim();
  assert.ok(code.length>=32);
  if(process.platform!=="win32")assert.equal(fs.statSync(auth.file).mode&0o777,0o600);
  assert.equal(auth.authorized({headers:{host:"localhost:12345",cookie:"pixel_office_12345="+code}}),false);
  assert.equal(auth.authorized({headers:{host:"localhost:12345","x-office-key":code}}),false);
  const req=Readable.from([Buffer.from(new URLSearchParams({code}).toString())]);req.method="POST";req.headers={host:"localhost:12345",origin:"http://localhost:12345","content-type":"application/x-www-form-urlencoded"};
  let h={};const res={setHeader(k,v){h[k]=v;},writeHead(s){assert.equal(s,200);},end(){}};
  await auth.login(req,res);
  const session={headers:{host:"localhost:12345",cookie:h["Set-Cookie"].split(";")[0]}};
  assert.equal(auth.authorized(session),true);
  now+=12*60*60*1000;assert.equal(auth.authorized(session),false);
});
test("real loopback demo denies state and events without cookie, rejects foreign origin, authenticates one session", {timeout:15000},async t=>{
  const home=fixture(t), listener=net.createServer();
  await new Promise(r=>listener.listen(0,"127.0.0.1",r));const port=listener.address().port;await new Promise(r=>listener.close(r));
  const child=spawn(process.execPath,[server,"--demo","--dudu-demo","--port",String(port)],{env:{...process.env,HOME:home,USERPROFILE:home},stdio:["ignore","pipe","pipe"]});
  let output="";child.stdout.on("data",d=>output+=d);
  t.after(async()=>{if(child.exitCode===null){const done=new Promise(r=>child.once("exit",r));child.kill();await done;}});
  const base="http://127.0.0.1:"+port,codeFile=path.join(home,".pixel-office","auth",port+".key");
  let code="";for(let i=0;i<80;i++){try{code=fs.readFileSync(codeFile,"utf8").trim();break;}catch{await sleep(50);}}
  assert.ok(code);assert.ok(!output.includes(code));assert.ok(!output.includes("#key="));
  for(const route of ["/api/state","/events","/api/dudu/state"]) {
    assert.equal((await fetch(base+route)).status,401);
    assert.equal((await fetch(base+route,{headers:{"X-Office-Key":code}})).status,401);
  }
  const health=await (await fetch(base+"/api/health")).json();assert.deepEqual(health,{running:true});
  assert.match(await (await fetch(base+"/index.html")).text(),/Вход в локальный офис/);
  const login=(value,origin=base)=>fetch(base+"/api/auth/login",{method:"POST",headers:{Origin:origin,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code:value})});
  assert.equal((await login(code,"https://not-office.invalid")).status,403);
  assert.equal((await login("incorrect")).status,401);
  const r=await login(code);assert.equal(r.status,200);
  const header=r.headers.get("set-cookie");assert.match(header,/HttpOnly/);assert.match(header,/SameSite=Strict/);assert.ok(!header.includes(code));
  const cookie=header.split(";")[0],headers={Cookie:cookie};
  assert.equal((await fetch(base+"/api/state",{headers})).status,200);
  assert.equal((await fetch(base+"/api/dudu/state",{headers})).status,200);
  const signal=new AbortController();const events=await fetch(base+"/events",{headers,signal:signal.signal});
  assert.equal(events.status,200);const reader=events.body.getReader(),first=await reader.read();
  assert.match(new TextDecoder().decode(first.value),/"type":"snapshot"/);signal.abort();await reader.cancel().catch(()=>{});
  assert.equal((await fetch(base+"/api/state",{headers:{...headers,"Sec-Fetch-Site":"cross-site"}})).status,403);
  assert.match(await (await fetch(base+"/",{headers})).text(),/id="stage"/);
  assert.equal((await fetch(base+"/api/auth/logout",{method:"POST",headers:{...headers,Origin:"https://not-office.invalid"}})).status,403);
  const logout=await fetch(base+"/api/auth/logout",{method:"POST",headers:{...headers,Origin:base}});
  assert.equal(logout.status,200);assert.match(logout.headers.get("set-cookie"),/Max-Age=0/);
  assert.equal((await fetch(base+"/api/state",{headers})).status,401);
});
