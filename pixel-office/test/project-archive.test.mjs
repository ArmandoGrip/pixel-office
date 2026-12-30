import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import net from "node:net";
import {spawn,spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {setTimeout as sleep} from "node:timers/promises";
import {createTeam} from "../server/team.mjs";
import {createArchive} from "../server/archive.mjs";
import {createProjectCabinets,openLinkedProjectArchive} from "../server/project-archive.mjs";
import {fileCallAllowed} from "../server/secret-policy.mjs";
import {projectAgentAllowed} from "../server/project-agent-guard.mjs";
import {allowed} from "../server/section-guard.mjs";

const server=fileURLToPath(new URL("../server/server.mjs",import.meta.url));
const mcp=fileURLToPath(new URL("../server/archive-mcp.mjs",import.meta.url));
const fixture=t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"pixel-cabinets-"));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const archive=createArchive(path.join(home,"archive")),team=createTeam(path.join(home,"team.json")),cabinets=createProjectCabinets({archiveRoot:archive.root,team});
  const project=name=>team.createProject({name,leadName:"Lead",count:1,color:"#123456"});
  return {home,archive,team,cabinets,project};
};
const attach=(cabinets,c,p)=>cabinets.link({id:c.id,projectId:p.id,confirmed:true,confirmedName:p.name});

test("cabinet names are metadata; explicit ID link survives rename, deletion and name reuse; common and closed archives stay isolated",t=>{
  const {home,archive,team,cabinets,project}=fixture(t),c=cabinets.create("Synthetic Alpha");
  const a=cabinets.open(c.id);a.write("spec.md","synthetic private data alpha");
  assert.deepEqual(archive.list(),[]);assert.throws(()=>archive.read(".project-cabinets/"+c.id+"/files/spec.md"));
  assert.throws(()=>cabinets.create("synthetic alpha"));assert.throws(()=>cabinets.create("../other"));assert.throws(()=>cabinets.create("Бухгалтерия"));
  const p=project("Synthetic Alpha"),q=project("Synthetic Beta"),other=cabinets.create("Synthetic Beta");
  assert.equal(cabinets.forProject(p.id),null,"same name is not consent");
  assert.throws(()=>cabinets.link({id:c.id,projectId:p.id,confirmed:true,confirmedName:"Wrong"}));
  assert.throws(()=>openLinkedProjectArchive({archiveRoot:archive.root,cabinetId:c.id,projectId:p.id}));
  attach(cabinets,c,p);attach(cabinets,other,q);
  assert.throws(()=>attach(cabinets,c,q));assert.throws(()=>attach(cabinets,cabinets.create("Third"),p));
  const open=id=>openLinkedProjectArchive({archiveRoot:archive.root,cabinetId:c.id,projectId:id});
  assert.equal(open(p.id).read("spec.md").data.toString(),"synthetic private data alpha");
  assert.throws(()=>open(q.id));assert.throws(()=>open(p.id).read("../"+other.id+"/files/spec.md"));
  assert.equal(cabinets.forProject(p.id).id,c.id);
  const members=team.members(p.id).map(m=>({id:m.id,name:m.name,role:m.role,shirtColor:m.shirtColor}));
  team.editProject(p.id,{name:"Renamed Project",leadName:"Lead",color:"#123456",members});
  assert.equal(cabinets.forProject(p.id).project,"Renamed Project");
  assert.equal(cabinets.forProject(p.id).id,c.id);
  team.removeProject(p.id,"Renamed Project");
  const same=project("Synthetic Alpha");
  assert.notEqual(same.id,p.id);assert.equal(cabinets.forProject(same.id),null);
  const after=createProjectCabinets({archiveRoot:archive.root,team:createTeam(path.join(home,"team.json"))});
  assert.ok(after.list().find(x=>x.id===c.id).retired);
  assert.equal(after.open(c.id).read("spec.md").data.toString(),"synthetic private data alpha");
  assert.throws(()=>attach(after,c,same));
});

test("cabinet file path, secrets, arbitrary links and raw file access are refused; versions remain available",t=>{
  const {home,archive,cabinets}=fixture(t),c=cabinets.create("Synthetic"),a=cabinets.open(c.id);
  const first=a.write("doc.md","v1");a.write("doc.md","v2",{version:first.version});
  assert.equal(a.read("doc.md").data.toString(),"v2");a.restore("doc.md",a.versions("doc.md")[0].id);
  assert.equal(a.read("doc.md").data.toString(),"v1");
  for(const name of ["../secret.md","/absolute.md","C:\\outside.md",".env","service-account.json","id_rsa","folder/.ssh/keys.txt","Бухгалтерия/closed.md"])
    assert.throws(()=>a.write(name,"synthetic"),name);
  assert.throws(()=>a.write("random.json",JSON.stringify({type:"service_account",private_key:"synthetic"})));
  assert.throws(()=>a.write("plain.txt","DB_PASSWORD=Abc12xyz"));
  const raw=path.join(a.root,"doc.md");assert.equal(fileCallAllowed({read:[home],write:[home]},{tool_name:"Read",tool_input:{file_path:raw}}),false);
  assert.throws(()=>archive.read(".project-cabinets/"+c.id+"/files/doc.md"));
  if(process.platform!=="win32"){
    const outside=path.join(home,"outside.md");fs.writeFileSync(outside,"private outside");
    fs.symlinkSync(outside,path.join(a.root,"alias.md"));assert.throws(()=>a.read("alias.md"));fs.unlinkSync(path.join(a.root,"alias.md"));
    fs.linkSync(outside,path.join(a.root,"link.md"));assert.throws(()=>a.list());fs.unlinkSync(path.join(a.root,"link.md"));
  }
});

test("actual MCPs cannot copy private cabinet or closed-section files through raw source, nor change link or select another cabinet",t=>{
  const {home,archive,cabinets,project}=fixture(t),p=project("Alpha"),q=project("Beta"),a=cabinets.create("Alpha"),b=cabinets.create("Beta");
  attach(cabinets,a,p);attach(cabinets,b,q);const aa=cabinets.open(a.id),bb=cabinets.open(b.id);
  aa.write("a.md","alpha-only");bb.write("b.md","beta-only");archive.write("Бухгалтерия/closed.md","department-only");
  const inbox=path.join(home,"inbox");fs.mkdirSync(inbox);
  const env={...process.env,HOME:home,USERPROFILE:home,PIXEL_ARCHIVE:archive.root,PIXEL_ARCHIVE_INBOX:inbox,PIXEL_ARCHIVE_SOURCES:JSON.stringify([home])};
  const run=(extra,calls)=>{
    const input=[{method:"tools/list"},...calls.map(([name,args])=>({method:"tools/call",params:{name,arguments:args}}))].map((r,id)=>JSON.stringify({id,...r})).join("\n")+"\n";
    const r=spawnSync(process.execPath,[mcp],{env:{...env,...extra},encoding:"utf8",input});
    return {status:r.status,answers:r.stdout.trim()?r.stdout.trim().split("\n").map(x=>JSON.parse(x).result):[]};
  };
  const bot=run({PIXEL_ARCHIVE_CABINET_ID:a.id,PIXEL_ARCHIVE_PROJECT_ID:p.id},[
    ["archive_list",{}],["archive_read",{path:"a.md"}],["archive_read",{path:"b.md"}],
    ["archive_add_file",{source:path.join(bb.root,"b.md"),path:"stolen.md"}],
    ["archive_add_file",{source:path.join(archive.root,"Бухгалтерия","closed.md"),path:"stolen.md"}],
    ["archive_save",{path:"team.md",content:"synthetic result"}],["link",{id:b.id}]
  ]);
  assert.equal(bot.status,0);assert.equal(bot.answers[0].tools.length,5);
  assert.match(bot.answers[1].content[0].text,/a\.md/);assert.match(bot.answers[2].content[0].text,/alpha-only/);
  for(const i of [3,4,5,7])assert.equal(bot.answers[i].isError,true);
  assert.match(aa.read("team.md").data.toString(),/synthetic result/);
  assert.notEqual(run({PIXEL_ARCHIVE_CABINET_ID:b.id,PIXEL_ARCHIVE_PROJECT_ID:p.id},[]).status,0);
  const common=run({},[["archive_list",{}],["archive_add_file",{source:path.join(aa.root,"a.md"),path:"leak.md"}]]);
  assert.doesNotMatch(common.answers[1].content[0].text,/a\.md|alpha-only/);assert.equal(common.answers[2].isError,true);
  const types=["staff-lead","staff-dev"];
  const event=(type,id)=>({tool_name:"mcp__projectarchive__archive_read",agent_type:type,agent_id:id});
  const rules={projectarchive:{types,asked:false}};
  assert.ok(allowed(rules,event("staff-dev","1")));assert.ok(!allowed(rules,event("staff-other","2")));
  assert.ok(!allowed(rules,event("general-purpose","3")));assert.ok(!allowed(rules,event(undefined,"4")));
  assert.equal(projectAgentAllowed(types,{tool_name:"Agent",tool_input:{subagent_type:"staff-lead"}}),true);
  assert.equal(projectAgentAllowed(types,{tool_name:"Agent",tool_input:{subagent_type:"general-purpose"}}),false);
});

test("authenticated cabinet UI routes and actual runner give the linked project only its cabinet; common archivist cannot obtain it",{timeout:20000},async t=>{
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"pixel-cabinet-server-")),work=path.join(home,"work"),archive=path.join(home,"archive"),logs=path.join(home,"fake-args.jsonl"),cli=path.join(home,"fake-claude");
  fs.mkdirSync(work);
  const fake=process.platform!=="win32";
  if(fake)fs.writeFileSync(cli,`#!/usr/bin/env node
const fs=require('node:fs');fs.appendFileSync(${JSON.stringify(logs)},JSON.stringify(process.argv.slice(2).map((value,i,argv)=>["--settings","--mcp-config","--agents"].includes(argv[i-1])&&!value.trimStart().startsWith("{")?fs.readFileSync(value,"utf8"):value))+'\\n');
process.stdin.resume();process.stdin.on('end',()=>{console.log(JSON.stringify({type:"assistant",message:{content:[{type:"text",text:"Synthetic approved test"}]}}));console.log(JSON.stringify({type:"result",result:"Synthetic approved test",is_error:false}));});
`,{mode:0o700});
  let child;
  t.after(async()=>{if(child&&child.exitCode===null){const exited=new Promise(r=>child.once("exit",r));child.kill();await exited;}fs.rmSync(home,{recursive:true,force:true});});
  const listener=net.createServer();await new Promise(r=>listener.listen(0,"127.0.0.1",r));const port=listener.address().port;await new Promise(r=>listener.close(r));
  child=spawn(process.execPath,[server,"--tasks",work,"--port",String(port),"--archive",archive,"--claude-bin",cli,
    "--team-file",path.join(home,"team.json"),"--claude-dir",path.join(home,"claude-logs"),"--sessions-dir",path.join(home,"codex-logs"),"--copies-dir",path.join(home,"copies"),"--walk-every","0"],
    {env:{...process.env,HOME:home,USERPROFILE:home},stdio:["ignore","pipe","pipe"]});
  let code="";for(let i=0;i<80;i++){try{code=fs.readFileSync(path.join(home,".pixel-office","auth",port+".key"),"utf8").trim();if(code)break;}catch{}await sleep(50);}
  assert.ok(code);
  const base="http://127.0.0.1:"+port,login=await fetch(base+"/api/auth/login",{method:"POST",
    headers:{Origin:base,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code})});
  assert.equal(login.status,200);const cookie=login.headers.get("set-cookie").split(";")[0];
  const api=(endpoint,body,headers={})=>fetch(base+"/api/boss"+endpoint,{method:"POST",headers:{Origin:base,Cookie:cookie,"Content-Type":"application/json",...headers},body:JSON.stringify(body)});
  const get=async(endpoint,body)=>{const r=await api(endpoint,body);assert.equal(r.status,200,endpoint);return r.json();};
  const ca="/project-archive/";
  assert.equal((await api(ca+"list",{},{Cookie:""})).status,401);
  assert.equal((await api(ca+"create",{name:"no"},{Origin:"https://foreign.example"})).status,403);
  const c=(await get(ca+"create",{name:"Alpha"})).cabinet;
  await get(ca+"files/save",{cabinetId:c.id,path:"spec.md",data:Buffer.from("synthetic specification").toString("base64")});
  assert.deepEqual((await get("/archive/list",{})).items,[]);
  const project=async name=>(await get("/project",{name,leadName:name+" Lead",count:1,color:"#123456"})).project;
  const a=await project("Alpha"),b=await project("Beta");
  assert.equal((await get(ca+"list",{})).cabinets[0].projectId,null);
  assert.equal((await api(ca+"link",{id:c.id,projectId:a.id,confirmed:true,confirmedName:"wrong"})).status,409);
  await get(ca+"link",{id:c.id,projectId:a.id,confirmed:true,confirmedName:a.name});
  const state=async()=>await (await fetch(base+"/api/state",{headers:{Cookie:cookie}})).json();
  const picture=await state();
  const leadA=picture.agents.find(p=>p.projectId===a.id&&p.projectLead),leadB=picture.agents.find(p=>p.projectId===b.id&&p.projectLead);
  assert.ok(picture.agents.some(p=>p.id==="st-archivist"));
  async function task(endpoint,body){
    const {n}=await get(endpoint,body);
    for(let i=0;i<80;i++){const value=(await state()).taskList.find(t=>t.n===n);if(value&&["done","failed","stopped"].includes(value.status)){assert.equal(value.status,"done");return;}await sleep(50);}
    assert.fail("synthetic task did not finish");
  }
  if(fake){
    await task("/staff",{agent:leadA.id,message:"Read own archive",folder:work,mode:"read"});
    await task("/staff",{agent:leadB.id,message:"Read archive",folder:work,mode:"read"});
    await task("/staff",{agent:"st-archivist",message:"Read archive",folder:work,mode:"read"});
    await task("/task",{projectId:a.id,prompt:"Synthetic project task",folder:work,mode:"read"});
    const calls=fs.readFileSync(logs,"utf8").trim().split("\n").map(JSON.parse);
    const servers=args=>JSON.parse(args[args.indexOf("--mcp-config")+1]).mcpServers;
    const tools=args=>args[args.indexOf("--allowedTools")+1];
    const direct=servers(calls[0]);assert.deepEqual(Object.keys(direct),["archive","code","projectarchive"]);
    assert.equal(direct.archive.env.PIXEL_ARCHIVE_READONLY,"1");
    assert.equal(direct.projectarchive.env.PIXEL_ARCHIVE_CABINET_ID,c.id);assert.equal(direct.projectarchive.env.PIXEL_ARCHIVE_PROJECT_ID,a.id);
    assert.ok(!tools(calls[0]).includes("mcp__archive__archive_save"));assert.ok(tools(calls[0]).includes("mcp__projectarchive__archive_read"));
    assert.ok(tools(calls[0]).includes("mcp__code__search"));
    assert.equal(servers(calls[1]).projectarchive,undefined);assert.equal(servers(calls[2]).projectarchive,undefined);
    assert.deepEqual(Object.keys(servers(calls[3])),["archive","code","projectarchive"]);
    const agents=JSON.parse(calls[3][calls[3].indexOf("--agents")+1]),types=Object.keys(agents);
    assert.equal(types.length,2);assert.ok(types.every(t=>picture.agents.some(p=>p.projectId===a.id&&p.id==="st-"+t.slice(6))));
    assert.ok(Object.values(agents).every(x=>x.tools.includes("mcp__projectarchive__archive_read")&&!x.tools.includes("mcp__archive__archive_save")));
    const hooks=JSON.parse(calls[3][calls[3].indexOf("--settings")+1]).hooks.PreToolUse;
    assert.ok(hooks.some(h=>h.matcher==="mcp__projectarchive__.*"));
    assert.ok(hooks.some(h=>h.matcher==="Agent"&&h.hooks[0].args[0].endsWith("project-agent-guard.mjs")));
    assert.doesNotMatch(JSON.stringify(calls),/synthetic specification/,"documents must not be added to model prompts at launch");
  }
  await get("/project/remove",{id:a.id,confirmed:true,confirmedName:a.name});
  const recreated=await project("Alpha");assert.notEqual(recreated.id,a.id);
  const after=(await get(ca+"list",{})).cabinets[0];assert.equal(after.retired,true);assert.equal(after.projectId,a.id);
  assert.equal((await get(ca+"files/read",{cabinetId:c.id,path:"spec.md"})).text,"synthetic specification");
  assert.equal((await api(ca+"link",{id:c.id,projectId:recreated.id,confirmed:true,confirmedName:recreated.name})).status,409);
  if(fake){
    const lead=(await state()).agents.find(p=>p.projectId===recreated.id&&p.projectLead);
    await task("/staff",{agent:lead.id,message:"Synthetic recreated project",folder:work,mode:"read"});
    const args=JSON.parse(fs.readFileSync(logs,"utf8").trim().split("\n").at(-1));
    assert.equal(JSON.parse(args[args.indexOf("--mcp-config")+1]).mcpServers.projectarchive,undefined);
  }
});
