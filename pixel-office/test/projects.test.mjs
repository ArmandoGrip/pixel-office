import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

const serverFile = fileURLToPath(new URL("../server/server.mjs", import.meta.url));
async function availablePort() {
  const server = net.createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return port;
}

test("project room management via the real server, auth, persistence and scoped task execution", {timeout: 20000}, async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "project-office-test-"));
  const work = path.join(home, "work"), cli = path.join(home, "claude"), logs = path.join(home, "invocations.jsonl");
  await fs.mkdir(work);
  // Local fake Google configuration: inspect routing only, never contact Google.
  const googleDir=path.join(home,".pixel-office","google-workspace");
  await fs.mkdir(googleDir,{recursive:true});
  const {privateKey}=crypto.generateKeyPairSync("rsa",{modulusLength:2048});
  await fs.writeFile(path.join(googleDir,"service-account.json"),JSON.stringify({
    type:"service_account",client_email:"fixture@example-test.iam.gserviceaccount.com",private_key:privateKey.export({format:"pem",type:"pkcs8"})
  }));
  await fs.writeFile(path.join(googleDir,"config.json"),JSON.stringify({files:[{alias:"Synthetic sheet",kind:"spreadsheet",id:"fixture_sheet",access:"edit"}]}));

  // No Claude process contacts a provider: the substitute prints a synthetic completion.
  // On Windows, skip execution of the POSIX executable; the management API is still tested.
  const fake = process.platform !== "win32";
  if (fake) await fs.writeFile(cli, `#!/usr/bin/env node
const fs=require('node:fs');
if(process.env.SYNTHETIC_PROTECTED_TOKEN)process.exit(91);
fs.appendFileSync(${JSON.stringify(logs)},JSON.stringify(process.argv.slice(2).map((value,i,argv)=>["--settings","--mcp-config","--agents"].includes(argv[i-1])&&!value.trimStart().startsWith("{")?fs.readFileSync(value,"utf8"):value))+'\\n');
let input="";process.stdin.on("data",d=>input+=d);process.stdin.on('end',()=>{
 const finish=()=>{console.log(JSON.stringify({type:"assistant",message:{content:[{type:"text",text:"Synthetic QA response"}]}}));console.log(JSON.stringify({type:"result",result:"Synthetic QA response",is_error:false}));};
 if(input.includes("Synthetic deletion hold"))setTimeout(finish,850);else finish();
});
`, {mode:0o700});
  let child;
  async function stop() {
    if (!child || child.exitCode !== null) return;
    const exited = new Promise(resolve => child.once("exit", resolve));
    child.kill(); await exited;
  }
  t.after(async () => { await stop(); await fs.rm(home,{recursive:true,force:true}); });
  const port = await availablePort(), base = "http://127.0.0.1:" + port;
  let cookie = "", output = "";
  async function start() {
    output = ""; cookie = "";
    child = spawn(process.execPath,[serverFile,"--tasks",work,"--port",String(port),"--claude-bin",cli,
      "--team-file",path.join(home,"team.json"),"--claude-dir",path.join(home,"claude-logs"),
      "--sessions-dir",path.join(home,"codex-logs"),"--archive",path.join(home,"archive"),
      "--copies-dir",path.join(home,"copies"),"--walk-every","0"],
    {env:{...process.env,HOME:home,USERPROFILE:home,SYNTHETIC_PROTECTED_TOKEN:"not-a-real-secret"},stdio:["ignore","pipe","pipe"]});
    child.stdout.on("data",d=>{ output+=d; });
    const keyFile=path.join(home,".pixel-office","auth",port+".key");
    let code="";
    for(let i=0;i<60&&!code;i++){try{code=(await fs.readFile(keyFile,"utf8")).trim();}catch{}if(!code)await sleep(100);}
    assert.ok(code,"server started and issued a local code");
    assert.ok(!output.includes(code),"code never appears in server startup output");
    const r=await fetch(base+"/api/auth/login",{method:"POST",headers:{Origin:base,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code})});
    assert.equal(r.status,200);cookie=r.headers.get("set-cookie").split(";")[0];
  }
  async function api(endpoint,body,headers={}) {
    return fetch(base+"/api/boss"+endpoint,{ method:"POST", headers:{"Content-Type":"application/json",Cookie:cookie,Origin:base,...headers},body:JSON.stringify(body)});
  }
  const state = async () => (await fetch(base+"/api/state",{headers:{Cookie:cookie}})).json();
  const waitTask = async n => {
    for(let i=0;i<75;i++){
      const task=(await state()).taskList.find(t=>t.n===n);
      if(task && ["done","failed","stopped"].includes(task.status))return task;
      await sleep(50);
    }
    assert.fail("synthetic task did not finish");
  };
  await start();
  const initial=(await state()).agents;assert.equal(initial.length,16);
  for(const id of ["st-qa","st-designer","st-support","st-aml","st-analyst","st-archivist"])assert.ok(initial.some(a=>a.id===id&&!a.projectId));
  assert.equal((await fetch(base+"/api/state")).status,401);
  assert.equal((await fetch(base+"/events")).status,401);
  assert.equal((await fetch(base+"/api/dudu/state")).status,401);
  assert.equal((await fetch(base+"/api/health")).status,200);
  assert.match(await (await fetch(base+"/")).text(),/Вход в локальный офис/);
  assert.doesNotMatch(await (await fetch(base+"/",{headers:{Cookie:cookie}})).text(),/projects-open/);
  assert.equal((await fetch(base+"/api/state",{headers:{Cookie:cookie,"Sec-Fetch-Site":"cross-site"}})).status,403);
  assert.equal((await api("/secretary/state",{}, {Cookie:""})).status,401);
  assert.equal((await api("/secretary/config",{}, {Origin:"https://example.com"})).status,403);
  const emptySecretary=await (await api("/secretary/state",{summary:true})).json();
  assert.equal(emptySecretary.enabled,true);assert.equal(emptySecretary.configured,false);
  assert.equal((await api("/secretary/config",{boardIds:["not-a-number"],ownerFieldIds:[],morning:"09:00",evening:"18:00"})).status,400);
  const secretaryConfig={boardIds:["123"],ownerFieldIds:["11111111-2222-3333-4444-555555555555"],morning:"09:00",evening:"18:00"};
  const configured=await api("/secretary/config",secretaryConfig);assert.equal(configured.status,200);
  const secretBox=await (await api("/secretary/state",{})).json();assert.equal(secretBox.configured,true);assert.equal(secretBox.health,"missing_clickup");assert.deepEqual(secretBox.tasks,[]);
  assert.equal((await api("/secretary/read",{ids:[]},{Origin:"https://example.com"})).status,403);
  assert.equal((await api("/secretary/writes",{}, {Cookie:""})).status,401);
  assert.equal((await api("/secretary/writes/config",{boardIds:["100"]},{Origin:"https://example.com"})).status,403);
  assert.equal((await api("/secretary/writes/config",{boardIds:["invalid"]})).status,400);
  const writeConfig=await api("/secretary/writes/config",{boardIds:["100"]});assert.equal(writeConfig.status,200);
  assert.deepEqual((await (await api("/secretary/writes",{})).json()).config.boardIds,["100"]);
  assert.equal((await api("/secretary/writes/approve",{id:"none"})).status,400);

  assert.equal((await api("/journal",{}, {Cookie:""})).status,401);
  assert.equal((await api("/journal",{}, {Origin:"https://example.com"})).status,403);
  const oldCookie=cookie;
  const input={name:"Project Alpha",leadName:"Lead Alpha",count:5,color:"#26a269"};
  assert.equal((await api("/project",input,{Cookie:""})).status,401);
  assert.equal((await api("/project",input,{Origin:"https://example.com"})).status,403);
  assert.equal((await api("/project",{...input,count:99})).status,400);
  const r=await api("/project",input);assert.equal(r.status,200);
  const alpha=(await r.json()).project;
  const beta=(await (await api("/project",{name:"Project Beta",leadName:"Lead Beta",count:2,color:"#3445ff"})).json()).project;
  let picture=await state();
  assert.equal(picture.agents.length,25);
  assert.equal(picture.projects.length,2);
  assert.equal(picture.agents.filter(a=>a.projectId===alpha.id && a.projectLead).length,1);
  const employees=picture.agents.filter(a=>a.projectId===alpha.id);
  const edited=await api("/project",{id:alpha.id,name:"Alpha 2",leadName:"Renamed lead",color:"#123456",
    members:employees.map(a=>({id:a.id.replace(/^st-/,""),name:a.name,role:a.role,shirtColor:a.projectLead?"#123456":"#ff6633"}))});
  assert.equal(edited.status,200);
  const common=picture.agents.filter(a=>a.staff&&!a.projectId).map(a=>({...a,id:a.id.replace(/^st-/,"")}));
  assert.equal((await api("/team",{team:common})).status,200);
  picture=await state();
  assert.equal(picture.agents.length,25);
  assert.equal(picture.agents.find(a=>a.projectId===alpha.id&&a.projectLead).name,"Renamed lead");
  assert.ok(picture.agents.filter(a=>a.projectId===alpha.id&&!a.projectLead).every(a=>a.shirtColor==="#ff6633"));
  if(fake){
    const job=await api("/task",{projectId:alpha.id,prompt:"Synthetic project task",folder:work,mode:"read"});
    assert.equal(job.status,200);
    const {n}=await job.json();assert.equal((await waitTask(n)).status,"done");
    const calls=(await fs.readFile(logs,"utf8")).trim().split("\n").map(JSON.parse);
    const argv=calls[0], roster=JSON.parse(argv[argv.indexOf("--agents")+1]);
    assert.equal(Object.keys(roster).length,6);
    assert.ok(Object.values(roster).some(a=>a.description.includes("Renamed lead")));
    assert.ok(Object.values(roster).every(a=>!a.description.includes("Lead Beta")));
    const lead=picture.agents.find(a=>a.projectId===alpha.id&&a.projectLead);
    const direct=await api("/staff",{agent:lead.id,message:"Synthetic direct task",folder:work,mode:"read"});
    assert.equal(direct.status,200);assert.equal((await waitTask((await direct.json()).n)).status,"done");
    const all=(await fs.readFile(logs,"utf8")).trim().split("\n").map(JSON.parse);
    assert.equal(all.length,2);
    const directRoster=JSON.parse(all[1][all[1].indexOf("--agents")+1]);
    assert.deepEqual(new Set(Object.keys(directRoster)),new Set(Object.keys(roster).filter(type=>type!=="staff-"+lead.id.slice(3))));
    assert.ok(Object.values(directRoster).every(a=>a.prompt.includes("Return your result to the coordinator in English")));

    const mcpOf=argv=>JSON.parse(argv[argv.indexOf("--mcp-config")+1]).mcpServers;
    const toolsOf=argv=>argv[argv.indexOf("--allowedTools")+1];
    // Boss/subagents and non-accounting staff never receive this MCP.
    assert.equal(mcpOf(all[0]).googleworkspace,undefined);
    assert.equal(mcpOf(all[1]).googleworkspace,undefined);
    assert.ok(!toolsOf(all[0]).includes("googleworkspace"));
    assert.equal(mcpOf(all[0]).clickupsecretary,undefined);
    assert.equal(mcpOf(all[1]).clickupsecretary,undefined);
    const sec=await api("/staff",{agent:"st-secretary",message:"Synthetic draft",folder:work,mode:"read"});
    assert.equal(sec.status,200);assert.equal((await waitTask((await sec.json()).n)).status,"done");
    const secArgv=(await fs.readFile(logs,"utf8")).trim().split("\n").map(JSON.parse).at(-1);
    assert.ok(mcpOf(secArgv).clickupsecretary);
    assert.ok(toolsOf(secArgv).includes("clickupsecretary__draft_create"));
    assert.ok(!toolsOf(secArgv).includes("clickupsecretary__approve"));
    assert.ok(JSON.parse(secArgv[secArgv.indexOf("--settings")+1]).permissions.deny.some(r=>r.includes("secretary-writes/**")));

    const accountant=picture.agents.find(a=>a.section==="accounting");
    assert.ok(accountant);
    for(const mode of ["read","edit"]){
      const response=await api("/staff",{agent:accountant.id,message:"Synthetic Google task",folder:work,mode});
      assert.equal(response.status,200);assert.equal((await waitTask((await response.json()).n)).status,"done");
      const calls=(await fs.readFile(logs,"utf8")).trim().split("\n").map(JSON.parse),argv=calls.at(-1),g=mcpOf(argv).googleworkspace;
      assert.equal(mcpOf(argv).clickupsecretary,undefined);
      assert.ok(g);assert.equal(g.env.PIXEL_GOOGLE_READONLY,mode==="read"?"1":"0");
      assert.ok(toolsOf(argv).includes("googleworkspace__sheets_read"));
      assert.equal(toolsOf(argv).includes("googleworkspace__sheets_update"),mode==="edit");
      const settings=JSON.parse(argv[argv.indexOf("--settings")+1]);
      const deny=settings.permissions.deny;
      assert.ok(settings.hooks.PreToolUse.some(h=>h.matcher.includes("Grep")&&h.hooks[0].args[0].endsWith("file-guard.mjs")));
      assert.ok(deny.some(rule=>rule.startsWith("Read(")&&rule.includes("google-workspace/**")));
      const raw=JSON.stringify(argv);
      assert.ok(!raw.includes("PRIVATE KEY")&&!raw.includes("fixture_sheet")&&!raw.includes("iam.gserviceaccount.com"));
    }

    assert.equal((await api("/task",{projectId:"unknown",prompt:"Synthetic task",folder:work,mode:"read"})).status,400);
    let journal=await (await api("/journal",{days:7})).json();
    const recorded=journal.entries.find(e=>e.title==="Synthetic direct task");assert.ok(recorded);
    assert.equal(recorded.status,"done");assert.equal(recorded.people[0].id,lead.id);
    assert.ok(!JSON.stringify(recorded).includes(work));
    const decision={id:recorded.id,version:recorded.revision,decision:"accepted"};
    assert.equal((await api("/journal/decide",decision,{Cookie:""})).status,401);
    assert.equal((await api("/journal/decide",decision,{Origin:"https://example.com"})).status,403);
    const accepted=await(await api("/journal/decide",decision)).json();assert.equal(accepted.outcome,"accepted");
    assert.equal((await api("/journal/assessment-task",{id:recorded.id},{Cookie:""})).status,401);
    assert.equal((await api("/journal/assessment-task",{id:recorded.id},{Origin:"https://example.com"})).status,403);
    const effort=await(await api("/journal/assessment-task",{id:recorded.id})).json();assert.equal(effort.id,recorded.id);assert.equal(effort.outcome,"accepted");
    const pay=await(await api("/payroll",{})).json();
    await api("/payroll/save",{version:pay.version,salaries:[{id:lead.id,monthly:5280}],aiMonthlyBudget:100});
    const assessment={id:effort.id,revision:effort.revision,person:lead.id,automatic:true,baselineHours:20,actualHours:999,reviewHours:999,hourlyRate:999,aiCost:999};
    assert.equal((await api("/journal/assess",assessment,{Cookie:""})).status,401);
    assert.equal((await api("/journal/assess",assessment,{Origin:"https://example.com"})).status,403);
    const saved=await api("/journal/assess",assessment);assert.equal(saved.status,200);
    const hours=await saved.json(),review=hours.reviews[0];assert.equal(review.baselineHours,20);
    assert.equal(review.hourlyRate,30);assert.ok(review.actualHours>=0&&review.actualHours<1);assert.equal(review.reviewHours,0);
    assert.equal(review.aiCost,null,"no token transcript: unknown cost, not zero or client amount");
    assert.equal((await api("/journal/assess",assessment)).status,409);
    journal=await (await api("/journal",{summary:true})).json();
    const roi=journal.ranking.find(p=>p.id===lead.id);assert.equal(roi.roi,null);
    assert.equal((await api("/journal/tasks",{days:0},{Cookie:""})).status,401);
    const taskOnly=await (await api("/journal/tasks",{days:0})).json();
    const history=taskOnly.entries.find(e=>e.id===recorded.id);assert.ok(history);
    assert.equal(taskOnly.ranking,undefined);assert.equal(history.reviews,undefined);assert.equal(history.tokens,undefined);
    assert.equal(history.revision,undefined);assert.ok(history.title&&history.people.length);assert.equal(history.effortRecorded,1);
    assert.equal(history.assessmentStatus,"none");
    assert.equal(journal.entries,undefined);
    assert.ok(!JSON.stringify(await (await api("/archive/list",{})).json()).includes(".journal"));
    assert.notEqual((await api("/archive/read",{path:".journal/"+recorded.id+".json"})).status,200);
  }
  const priorMax=fake?Math.max(...(await (await api("/journal/tasks",{days:0})).json()).entries.map(e=>e.no)):0;
  await stop();await start();
  assert.equal((await fetch(base+"/api/state",{headers:{Cookie:oldCookie}})).status,401);
  picture=await state();
  assert.equal(picture.projects.length,2);
  assert.equal(picture.agents.filter(a=>a.projectId===alpha.id).length,6);
  assert.equal(picture.agents.filter(a=>a.projectId===beta.id).length,3);
  assert.equal(picture.agents.filter(a=>!a.projectId).length,16);
  if(fake){
    const j=await (await api("/journal",{days:0})).json();
    assert.equal(j.entries.length,5);assert.equal(j.entries.find(e=>e.title==="Synthetic direct task").reviews[0].decision,"accepted");
    assert.equal(j.ranking.find(p=>p.name==="Renamed lead").roi,null);
    assert.equal(j.entries.find(e=>e.title==="Synthetic direct task").reviews[0].baselineHours,20);
    assert.equal(picture.taskList.length,0); // live task board resets, journal doesn't
  }
  const deletion={id:alpha.id,confirmed:true,confirmedName:"Alpha 2"};
  assert.equal((await api("/project/remove",deletion,{Cookie:""})).status,401);
  assert.equal((await api("/project/remove",deletion,{Origin:"https://example.com"})).status,403);
  assert.equal((await api("/project/remove",{...deletion,confirmed:false})).status,400);
  assert.equal((await api("/project/remove",{...deletion,confirmedName:"Old name"})).status,400);
  assert.equal((await api("/project/remove",{...deletion,id:"unknown"})).status,404);
  const formerLead=picture.agents.find(a=>a.projectId===alpha.id&&a.projectLead);
  const otherLead=picture.agents.find(a=>a.projectId===beta.id&&a.projectLead);
  let holdOther=null;
  if(fake){
    const first=await (await api("/staff",{agent:formerLead.id,message:"Synthetic deletion hold",folder:work,mode:"read"})).json();
    const queued=await (await api("/staff",{agent:formerLead.id,message:"Synthetic queued task",folder:work,mode:"read"})).json();
    assert.equal(first.n,priorMax+1);assert.equal(queued.n,first.n+1);
    assert.equal(queued.waiting,true);
    assert.equal((await api("/project/remove",deletion)).status,409);
    assert.equal((await state()).projects.length,2);
    await waitTask(first.n);await waitTask(queued.n);
    holdOther=await (await api("/staff",{agent:otherLead.id,message:"Synthetic deletion hold other project",folder:work,mode:"read"})).json();
  }
  const removed=await api("/project/remove",deletion);assert.equal(removed.status,200);
  assert.equal((await removed.json()).project.removed,6);
  picture=await state();
  assert.equal(picture.projects.length,1);assert.equal(picture.projects[0].id,beta.id);
  assert.ok(picture.agents.every(a=>a.projectId!==alpha.id));
  assert.equal(picture.agents.filter(a=>a.projectId===beta.id).length,3);assert.equal(picture.agents.filter(a=>!a.projectId).length,16);
  assert.equal((await api("/staff",{agent:formerLead.id,message:"Synthetic removed employee",folder:work,mode:"read"})).status,404);
  assert.equal((await api("/task",{projectId:alpha.id,prompt:"Synthetic removed project",folder:work,mode:"read"})).status,400);
  if(fake){
    assert.ok(picture.taskList.filter(t=>t.projectId===alpha.id).every(t=>t.projectRemoved===true));
    await waitTask(holdOther.n);
    const j=await (await api("/journal",{days:0})).json();
    assert.equal(j.entries.find(e=>e.title==="Synthetic direct task").reviews[0].decision,"accepted");
    assert.equal(j.ranking.find(p=>p.id===formerLead.id).roi,null);
  }
  await stop();await start();picture=await state();
  assert.equal(picture.projects.length,1);assert.ok(picture.agents.every(a=>a.projectId!==alpha.id));
  const created=await api("/project",{name:"Alpha 2",leadName:"New Lead",count:1,color:"#abcdef"});
  assert.equal(created.status,200);assert.notEqual((await created.json()).project.id,alpha.id);

});
