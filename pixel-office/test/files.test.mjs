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
