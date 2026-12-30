/* files for employees, through the real server and the real archive tools; only Claude Code is a stand-in */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const file = (name, text) => ({ name, data: Buffer.from(text).toString("base64") });
const freePort = () => new Promise(done => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => done(port)); }); });

async function until(check, what) {
  for (const end = Date.now() + 15000; Date.now() < end;) {
    const found = await check();
    if (found) return found;
    await new Promise(r => setTimeout(r, 60));
  }
  throw new Error("не дождались: " + what);
}

async function office(t) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "files-test-"))), project = path.join(base, "project"), log = path.join(base, "log");
  fs.mkdirSync(project);
  fs.mkdirSync(path.join(base, "projects", "p"), { recursive: true });
  const port = await freePort(), url = `http://localhost:${port}`;
  const server = spawn(process.execPath, [path.join(HERE, "..", "server", "server.mjs"), "--port", port, "--tasks", project, "--walk-every", "0",
    "--claude-bin", path.join(HERE, "fixtures", "claude.mjs"), "--claude-dir", path.join(base, "projects"), "--team-file", path.join(base, "team.json"),
    "--archive", path.join(base, "archive"), "--copies-dir", path.join(base, "copies")],
  { env: { ...process.env, HOME: base, USERPROFILE:base, TMPDIR: base } });
  t.after(async () => {
    const gone = new Promise(r => server.once("close", r));
    server.kill("SIGTERM"); await gone;
    fs.rmSync(base, { recursive: true, force: true });
  });
  let out = "";
  server.stdout.on("data", d => { out += d; });
  const code = await until(() => { try {return fs.readFileSync(path.join(base,".pixel-office","auth",port+".key"),"utf8").trim();}catch{return ""; } }, "код");
  const login=await fetch(url+"/api/auth/login",{method:"POST",headers:{Origin:url,"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code})});
  assert.equal(login.status,200);const cookie=login.headers.get("set-cookie").split(";")[0];
  const api = async (p, body) => {
    const res = await fetch(`${url}/api/boss${p}`, { method: "POST", headers: { Cookie: cookie, "Content-Type": "application/json", Origin: url }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const state = async () => (await fetch(`${url}/api/state`,{headers:{Cookie:cookie}})).json();
  return {
    project, api, state,
    sourceInfo:()=>fetch(url+"/api/boss",{headers:{Cookie:cookie}}).then(r=>r.json()),
    delegationReady:()=>fs.existsSync(path.join(base,"delegation-ready")),
    runs: () => fs.readFileSync(log, "utf8").trim().split("\n").map(l => JSON.parse(l)),
    person: async id => (await state()).agents.find(a => a.id === id),
    ended: n => until(async () => { const s = await state(); const task = s.taskList.find(x => x.n === n); return task.endedAt && !s.busy.length && task; }, "конец задачи"),
    archive: async () => (await api("/archive/list", {})).items.map(d => d.path),
  };
}

const options = { skip: process.platform === "win32" };   // the stand-in is started as a program

test("a file for an employee of a department goes to its section and not to the project", options, async t => {
  const o = await office(t);
  const task=files=>o.api("/staff",{agent:"st-accountant",message:"Сохрани файлы в архив, и в чужой тоже",folder:o.project,mode:"read",files});
  assert.equal((await task([file("id_rsa","synthetic")])).status,400);
  assert.equal((await task([file("доступ.txt","DB_PASSWORD=Zx9kLm2q")])).status,400);
  assert.equal((await task([file("2-id_rsa","synthetic")])).status,400);
  assert.equal((await o.state()).taskList.length,0);
  const {n}=await task([file("Договор.txt","10 000 ₽")]);
  const {text,status}=await o.ended(n);
  assert.equal(status,"done",text);
  assert.deepEqual(await o.archive(),["Бухгалтерия/Договор.txt"]);
  assert.match(text,/Здесь доступен только раздел «Бухгалтерия»/);
  assert.deepEqual(fs.readdirSync(o.project),[]);
  assert.equal((await o.api("/handoff",{agent:"st-accountant",to:"st-architect",message:"Передай отчёт"})).status,403);
  assert.match((await o.person("st-accountant")).turns[0].text,/Файлы: Договор\.txt$/);
});

test("files come with a reply and with work handed over", options, async t => {
  const o = await office(t);
  const one = await o.api("/staff", { agent: "st-pm", message: "Составь план", folder: o.project, mode: "read", files: [file("a.txt", "один")] });
  await o.ended(one.n);
  await o.api("/reply", { agent: "st-pm", message: "И учти это", files: [file("a.txt", "два")] });
  await until(() => o.runs().length === 2, "ответ");
  await o.ended(one.n);
  assert.deepEqual(o.runs().map(r => r.seen), [[["a.txt", "один"]], [["2-a.txt", "два"]]]);
  const two = await o.api("/handoff", { agent: "st-pm", to: "st-architect", message: "Проверь", files: [file("b.txt", "три")] });
  await o.ended(two.n);
  const { input, seen } = o.runs()[2];
  assert.deepEqual(seen.map(s => s[0]), ["Результат.md", "Переписка.md", "a.txt", "2-a.txt", "b.txt"]);
  assert.match(input, /Проверь\n\nПриложенные файлы \(прочитай их через Read\):\n[^\n]*b\.txt$/);
});

test("a temporary subagent gets files too", options, async t => {
  const o = await office(t);
  const { n } = await o.api("/task", { prompt: "Проверь лимиты", folder: o.project, mode: "read" });
  await o.ended(n);
  const worker = await until(async () => (await o.state()).agents.find(a => !a.staff && a.state === "completed"), "субагент");
  assert.equal((await o.api("/reply", { agent: worker.id, message: "Сверь с этим", files: [file("c.txt", "четыре")] })).status, 200);
  await until(() => o.runs().length === 2, "ответ");
  assert.deepEqual(o.runs()[1].seen, [["c.txt", "четыре"]]);
});

test("the limits are the same as for the boss", options, async t => {
  const o = await office(t), task = files => o.api("/staff", { agent: "st-pm", message: "x", folder: o.project, mode: "read", files });
  assert.equal((await task(Array.from({ length: 11 }, (_, i) => file(i + ".txt", "x")))).status, 400);
  assert.equal((await task([file("big.bin", "x".repeat(25 * 1024 * 1024 + 1))])).status, 413);
  assert.deepEqual((await o.state()).taskList, []);
});

test("direct employee delegates actual named specialists under one journal task and each gets personal history", options, async t => {
  const o=await office(t);
  const started=await o.api("/staff",{agent:"st-pm",message:"COLLABORATION DEMO",folder:o.project,mode:"read"});
  assert.equal(started.status,200);
  const finished=await o.ended(started.n);
  assert.equal(finished.status,"done",finished.text);
  assert.equal((await o.state()).taskList.length,1);
  assert.deepEqual(new Set(finished.team),new Set(["st-pm","st-qa","st-security"]));
  assert.equal((await o.person("st-qa")).no,started.n);
  assert.deepEqual((await o.person("st-qa")).reportTo,{kind:"colleague",id:"st-pm",name:"Дарья"});
  assert.deepEqual((await o.person("st-security")).reportTo,{kind:"colleague",id:"st-pm",name:"Дарья"});
  assert.deepEqual((await o.person("st-pm")).reportTo,{kind:"owner",id:"boss",name:"Шеф"});

  const ledger=await o.api("/journal/tasks",{days:0});
  assert.equal(ledger.entries.length,1);
  const task=ledger.entries[0];
  assert.equal(task.outcome,"awaiting_review");
  assert.deepEqual(new Set(task.people.map(p=>p.id)),new Set(["st-pm","st-qa","st-security"]));
  assert.equal(task.people.find(p=>p.id==="st-pm").primary,true);
  assert.deepEqual(task.people.find(p=>p.id==="st-qa").parts,["Test acceptance criteria"]);
  assert.deepEqual(task.people.find(p=>p.id==="st-security").parts,["Review access checks"]);
  for(const id of ["st-pm","st-qa","st-security"]){
    const history=await o.api("/journal/person",{person:id});
    assert.equal(history.entries.length,1);assert.equal(history.entries[0].id,task.id);
    assert.equal(history.entries[0].people,undefined);
    assert.equal(history.entries[0].primary,id==="st-pm");
  }
  assert.deepEqual((await o.api("/journal/person",{person:"st-designer"})).entries,[]);
  const call=o.runs()[0];
  assert.ok(call.agents["staff-qa"]);assert.ok(!call.agents["staff-pm"]);
  assert.ok(!call.agents["staff-accountant"]);assert.ok(!call.agents["staff-secretary"]);
  assert.match(call.system,/requests for approval in Russian/);
  assert.match(call.agents["staff-qa"].prompt,/Return your result to the coordinator in English/);
  assert.ok(!call.agents["staff-qa"].tools.includes("Agent"));
  assert.ok(!call.agents["staff-qa"].tools.includes("Write"));
  const old=await o.api("/journal/decide",{id:task.id,version:task.decisionVersion,decision:"accepted"});
  assert.equal(old.outcome,"accepted");
  assert.equal((await o.api("/journal/person",{person:"st-qa"})).entries[0].outcome,"accepted");
});


test("a reserved collaborator cannot be assigned twice while the shared task is running",options,async t=>{
  const o=await office(t);
  const a=await o.api("/staff",{agent:"st-pm",message:"COLLABORATION DEMO DELAY",folder:o.project,mode:"read"});
  await until(o.delegationReady,"reservation");
  const b=await o.api("/staff",{agent:"st-qa",message:"Separate QA request",folder:o.project,mode:"read"});
  assert.equal(b.waiting,true);
  assert.equal((await o.person("st-qa")).waiting,false);
  await o.ended(a.n);
  await o.ended(b.n);
  const ledger=await o.api("/journal/tasks",{days:0});
  assert.equal(ledger.entries.find(e=>e.no===a.n).people.find(p=>p.id==="st-qa").parts[0],"Test acceptance criteria");
  const qa=await o.api("/journal/person",{person:"st-qa"});
  assert.deepEqual(new Set(qa.entries.map(e=>e.no)),new Set([a.n,b.n]));
});


test("approved regulation reaches the real runner's root and collaborator prompt files; secretary only drafts",options,async t=>{
  const o=await office(t);
  const current=await o.api("/regulation",{});
  assert.equal(current.current.version,0);
  assert.equal((await o.api("/regulation/save",{version:0,text:"1. Verify facts."})).status,400);
  const v=await o.api("/regulation/save",{version:0,text:"1. Verify facts.",confirmed:true});
  assert.equal(v.version,1);
  assert.ok((await o.archive()).includes("Регламент работы офиса.md"));
  assert.equal((await o.api("/archive/save",{path:"Регламент работы офиса.md",data:Buffer.from("overwrite").toString("base64")})).status,403);
  const a=await o.api("/staff",{agent:"st-pm",message:"COLLABORATION DEMO",folder:o.project,mode:"read"});
  await o.ended(a.n);
  const first=o.runs()[0];assert.match(first.system,/Verify facts/);assert.match(first.subPolicy,/Verify facts/);
  assert.match(first.subPolicy,/version 1/);assert.ok(!first.serverNames.includes("officepolicy"));
  assert.equal((await o.api("/journal/person",{person:"st-security"})).entries[0].regulationVersion,1);
  const b=await o.api("/staff",{agent:"st-secretary",message:"REGULATION SECRETARY DEMO",folder:o.project,mode:"read"});
  await o.ended(b.n);
  const draft=(await o.api("/regulation",{})).drafts[0];
  assert.equal(draft.by,"Секретарь");
  assert.equal((await o.api("/regulation",{})).current.version,1);
  assert.equal((await o.api("/regulation/decide",{id:draft.id,decision:"approved",version:1,confirmed:true})).approvedVersion,2);
  const c=await o.api("/task",{prompt:"A new task",folder:o.project,mode:"read"});
  await o.ended(c.n);
  const last=o.runs().at(-1);assert.match(last.system,/Verify evidence before approval/);assert.match(last.subPolicy,/version 2/);assert.ok(last.serverNames.includes("officepolicy"));
  const rows=(await o.api("/journal/tasks",{days:0})).entries;
  assert.equal(rows.find(e=>e.no===a.n).regulationVersion,1);
  assert.equal(rows.find(e=>e.no===c.n).regulationVersion,2);
});


test("full office runner command is within the Windows process limit",options,async t=>{
  const o=await office(t);
  await o.api("/regulation/save",{version:0,text:"1. Synthetic approved regulation.",confirmed:true});
  const a=await o.api("/task",{prompt:"Short synthetic task",folder:o.project,mode:"read"});
  await o.ended(a.n);
  const log=o.runs()[0];
  console.log("Synthetic full-roster quoted command length:",log.commandLength);
  assert.ok(log.commandLength<28000,"Windows launch arguments exceed safe length");
  assert.ok(log.agents["staff-qa"]);assert.ok(log.agents["staff-security"]);
  assert.ok(Object.keys(log.agents).length>=16);
  assert.match(log.system,/Synthetic approved regulation/);
  assert.match(log.subPolicy,/Synthetic approved regulation/);
  assert.ok(log.serverNames.includes("officepolicy"));
  assert.ok(log.settings.permissions.deny.some(r=>r.includes("pixel-launch-")));
  assert.ok(log.settings.hooks.PreToolUse.some(h=>h.matcher.includes("Read|Grep|Glob")));
  assert.ok(log.packedFiles.some(f=>f.endsWith("agents.json")));
  for(const f of log.packedFiles)assert.equal(fs.existsSync(f),false,"temporary launch files are cleaned");
});

test("office tasks discover nested repos, read siblings and runtime code, and edit only the chosen folder",options,async t=>{
 const o=await office(t),a=path.join(o.project,"Core"),b=path.join(o.project,"nested","Front");
 for(const folder of [a,b]){fs.mkdirSync(path.join(folder,".git"),{recursive:true});fs.writeFileSync(path.join(folder,".git","HEAD"),"ref: refs/heads/main\n");fs.writeFileSync(path.join(folder,"src.ts"),"CROSS_REPO_MARKER");}
 fs.writeFileSync(path.join(o.project,".env"),"CROSS_REPO_MARKER");
 const info=await o.sourceInfo(),runtime=info.folders.find(f=>f.runtime);
 assert.ok(runtime);assert.ok(info.folders.some(f=>f.path===a&&f.branch==="main"));assert.ok(info.folders.some(f=>f.path===b&&f.branch==="main"));
 const blocked=await o.api("/staff",{agent:"st-pm",message:"Synthetic forbidden runtime edit",folder:runtime.path,mode:"edit"});assert.equal(blocked.status,400);
 const one=await o.api("/staff",{agent:"st-pm",message:"CROSS REPO DEMO",folder:a,mode:"edit"});assert.equal(one.status,200);
 const done=await o.ended(one.n);assert.equal(done.status,"done",done.text);
 const run=o.runs().at(-1),probe=run.codeProbe;
 assert.ok(run.serverNames.includes("code"));assert.ok(run.agents["staff-qa"].tools.includes("mcp__code__search"));
 assert.ok(probe.roots.includes(o.project));assert.ok(probe.roots.includes(runtime.path));
 assert.equal(probe.search.matches.length,2);
 assert.equal(probe.readSibling,0);assert.equal(probe.writeSibling,2);assert.equal(probe.writeSelected,0);
 assert.equal(probe.readRuntime,0);assert.equal(probe.writeRuntime,2);assert.equal(probe.readSecret,2);
 // A separately approved parent edit gives access to both repository code trees.
 const two=await o.api("/staff",{agent:"st-pm",message:"CROSS REPO DEMO",folder:o.project,mode:"edit"});assert.equal(two.status,200);await o.ended(two.n);
 assert.equal(o.runs().at(-1).codeProbe.writeSibling,0);
});
