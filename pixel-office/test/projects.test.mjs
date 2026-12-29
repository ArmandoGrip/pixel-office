import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import net from "node:net";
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
  // No Claude process contacts a provider: the substitute prints a synthetic completion.
  // On Windows, skip execution of the POSIX executable; the management API is still tested.
  const fake = process.platform !== "win32";
  if (fake) await fs.writeFile(cli, `#!/usr/bin/env node
const fs=require('node:fs');
fs.appendFileSync(process.env.TEST_PROJECT_LOG,JSON.stringify(process.argv.slice(2))+'\\n');
process.stdin.resume(); process.stdin.on('end',()=>{
 console.log(JSON.stringify({type:"assistant",message:{content:[{type:"text",text:"Synthetic QA response"}]}}));
 console.log(JSON.stringify({type:"result",result:"Synthetic QA response",is_error:false}));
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
  let key = "", output = "";
  async function start() {
    output = ""; key = "";
    child = spawn(process.execPath,[serverFile,"--tasks",work,"--port",String(port),"--claude-bin",cli,
      "--team-file",path.join(home,"team.json"),"--claude-dir",path.join(home,"claude-logs"),
      "--sessions-dir",path.join(home,"codex-logs"),"--archive",path.join(home,"archive"),
      "--copies-dir",path.join(home,"copies"),"--walk-every","0"],
    {env:{...process.env,HOME:home,USERPROFILE:home,TEST_PROJECT_LOG:logs},stdio:["ignore","pipe","pipe"]});
    child.stdout.on("data",d=>{ output+=d; key=output.match(/#key=([\w-]+)/)?.[1]||""; });
    for (let i=0;i<60&&!key;i++) await sleep(100);
    assert.ok(key,"server started and issued a local key");
  }
  async function api(endpoint,body,headers={}) {
    return fetch(base+"/api/boss"+endpoint,{ method:"POST", headers:{"Content-Type":"application/json","X-Office-Key":key,Origin:base,...headers},body:JSON.stringify(body)});
  }
  const state = async () => (await fetch(base+"/api/state")).json();
  const waitTask = async n => {
    for(let i=0;i<75;i++){
      const task=(await state()).taskList.find(t=>t.n===n);
      if(task && ["done","failed","stopped"].includes(task.status))return task;
      await sleep(50);
    }
    assert.fail("synthetic task did not finish");
  };
  await start();
  assert.equal((await state()).agents.length,11);
  const input={name:"Project Alpha",leadName:"Lead Alpha",count:5,color:"#26a269"};
  assert.equal((await api("/project",input,{"X-Office-Key":""})).status,401);
  assert.equal((await api("/project",input,{Origin:"https://example.com"})).status,403);
  assert.equal((await api("/project",{...input,count:99})).status,400);
  const r=await api("/project",input);assert.equal(r.status,200);
  const alpha=(await r.json()).project;
  const beta=(await (await api("/project",{name:"Project Beta",leadName:"Lead Beta",count:2,color:"#3445ff"})).json()).project;
  let picture=await state();
  assert.equal(picture.agents.length,20);
  assert.equal(picture.projects.length,2);
  assert.equal(picture.agents.filter(a=>a.projectId===alpha.id && a.projectLead).length,1);
  const employees=picture.agents.filter(a=>a.projectId===alpha.id);
  const edited=await api("/project",{id:alpha.id,name:"Alpha 2",leadName:"Renamed lead",color:"#123456",
    members:employees.map(a=>({id:a.id.replace(/^st-/,""),name:a.name,role:a.role,shirtColor:a.projectLead?"#123456":"#ff6633"}))});
  assert.equal(edited.status,200);
  const common=picture.agents.filter(a=>a.staff&&!a.projectId).map(a=>({...a,id:a.id.replace(/^st-/,"")}));
  assert.equal((await api("/team",{team:common})).status,200);
  picture=await state();
  assert.equal(picture.agents.length,20);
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
    assert.equal(all.length,2);assert.ok(!all[1].includes("--agents"));
    assert.equal((await api("/task",{projectId:"unknown",prompt:"Synthetic task",folder:work,mode:"read"})).status,400);
  }
  await stop();await start();
  picture=await state();
  assert.equal(picture.projects.length,2);
  assert.equal(picture.agents.filter(a=>a.projectId===alpha.id).length,6);
  assert.equal(picture.agents.filter(a=>a.projectId===beta.id).length,3);
  assert.equal(picture.agents.filter(a=>!a.projectId).length,11);
});
