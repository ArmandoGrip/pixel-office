// node --test test/*.mjs
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { createArchive } from "../server/archive.mjs";
import { createUsage } from "../server/usage.mjs";

const S1 = "11111111-1111-4111-8111-111111111111", S2 = "22222222-2222-4222-8222-222222222222";
const TEAM = [{ id: "architect", name: "Максим", role: "Архитектор" }, { id: "secretary", name: "Алина", role: "Секретарь" }];

function fresh(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "usage-test-"));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const projectsDir = path.join(base, "projects"), project = path.join(projectsDir, "p");
  fs.mkdirSync(project, { recursive: true });
  const archive = createArchive(path.join(base, "archive")), members = TEAM.map(m => ({ ...m }));
  const team = { list: () => members, get: id => members.find(m => m.id === id) };
  const add = (name, ...recs) => {
    const file = path.join(project, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, recs.map(r => JSON.stringify(r) + "\n").join(""));
    return file;
  };
  const sub = (session, id, meta, ...recs) => {
    add(`${session}/subagents/agent-${id}.jsonl`, ...recs);
    if (meta) fs.writeFileSync(path.join(project, session, "subagents", `agent-${id}.meta.json`), JSON.stringify(meta));
  };
  return { archive, members, project, add, sub, open: () => createUsage({ archiveRoot: archive.root, projectsDir, team }) };
}
const answer = (id, n, at = Date.now()) => ({ type: "assistant", timestamp: new Date(at).toISOString(),
  message: { id, model: "m", usage: { input_tokens: n, output_tokens: 10 * n, cache_read_input_tokens: 100 * n, cache_creation_input_tokens: 1000 * n } } });
const prompt = (content, at, entrypoint = "sdk-cli") => ({ type: "user", message: { role: "user", content }, timestamp: new Date(at).toISOString(), entrypoint });
/** who -> input tokens, which tell the answers apart */
const spent = usage => usage.report().rows.reduce((o, r) => ({ ...o, [r.name]: (o[r.name] || 0) + r.input }), {});

test("everyone gets the own tokens, one answer counts once", async t => {
  const { add, sub, open } = fresh(t), usage = open();
  usage.begin({ sessionId: S1, task: { n: 1, task: "Проверь" } });
  add(S1 + ".jsonl", answer("a", 1), answer("a", 1), answer("b", 2));
  sub(S1, "a1", { agentType: "general-purpose", description: "Поиск" }, answer("a", 1), answer("c", 4));   // a fork repeats "a"
  sub(S1, "a2", { agentType: "staff-architect", description: "План" }, answer("d", 8));
  sub(S1, "acompact-x", null, answer("e", 16));
  await usage.refresh();
  assert.deepEqual(spent(usage), { "Босс": 19, "Поиск": 4, "Максим": 8 });
  const boss = usage.report().rows.filter(r => r.who === "boss");
  assert.equal(boss.reduce((n, r) => n + r.output + r.cacheRead + r.cacheWrite, 0), 19 * 1110);
  assert.equal(boss.reduce((n, r) => n + r.calls, 0), 3);
});

test("a continued conversation is not added twice and its tasks are told apart", async t => {
  const { add, open } = fresh(t);
  let usage = open();
  usage.begin({ sessionId: S1, task: { n: 1, task: "Первая" }, staff: "secretary" });
  add(S1 + ".jsonl", answer("a", 1));
  await usage.refresh(); await usage.refresh();
  usage = open();                                         // the server starts again
  assert.deepEqual(spent(usage), { "Алина": 1 });
  const later = Date.now() + 5000;
  t.mock.method(Date, "now", () => later);
  usage.begin({ sessionId: S1, task: { n: 1, task: "Вторая" }, staff: "secretary" });
  add(S1 + ".jsonl", answer("b", 2, later + 10));
  await usage.refresh();
  const { tasks, rows } = usage.report();
  assert.deepEqual(rows.map(r => [tasks.find(x => x.id === r.task).title, r.input]), [["Первая", 1], ["Вторая", 2]]);
});

test("sums stay when Claude Code deletes the transcript or the employee leaves", async t => {
  const { add, sub, project, members, open } = fresh(t), usage = open();
  usage.begin({ sessionId: S1, task: { n: 1, task: "Проверь" } });
  const file = add(S1 + ".jsonl", answer("a", 1), answer("b", 2));
  sub(S1, "a2", { agentType: "staff-architect" }, answer("d", 8));
  await usage.refresh();
  members.shift();
  fs.rmSync(path.join(project, S1), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(answer("a", 1)) + "\n");
  await usage.refresh();
  assert.deepEqual(spent(usage), { "Босс": 3, "Максим": 8 });
  fs.rmSync(file);
  assert.deepEqual(spent(open()), { "Босс": 3, "Максим": 8 });
});

test("earlier office tasks are found, other sessions are not", async t => {
  const { add, open } = fresh(t), at = Date.now() - 864e5;
  add(S1 + ".jsonl", prompt("Задача от пользователя:\n\nНайди ошибки", at), answer("a", 1, at));
  add(S2 + ".jsonl", prompt("Составь сводку", at), answer("b", 2, at),
    prompt("Напоминание о твоей роли:\nТы постоянный сотрудник пиксельного офиса. Тебя зовут Алина, твоя роль: Секретарь.\nВедёт дела.\n\nСообщение пользователя:\n\nДополни", at + 1000), answer("c", 4, at + 1001));
  add("33333333-3333-4333-8333-333333333333.jsonl", prompt("Задача от пользователя:\n\nсвоё", at, "cli"), answer("d", 8, at));
  add("44444444-4444-4444-8444-444444444444.jsonl", prompt("чужой скрипт", at), answer("e", 16, at));
  const usage = open();
  await usage.recover();
  assert.deepEqual(spent(usage), { "Босс": 1, "Алина": 6 });
  assert.deepEqual(usage.report().tasks.map(x => x.title).sort(), ["Дополни", "Найди ошибки", "Составь сводку"]);
  await usage.recover();
  assert.deepEqual(spent(open()), { "Босс": 1, "Алина": 6 });
});

test("the archive tools do not see the sums, passwords stay out of the titles", async t => {
  const { archive, add, open } = fresh(t), usage = open();
  usage.begin({ sessionId: S1, task: { n: 1, task: "Подключись, DB_PASSWORD=Zx9kLm2q" } });
  add(S1 + ".jsonl", answer("a", 1));
  await usage.refresh();
  assert.doesNotMatch(fs.readFileSync(path.join(usage.dir, S1 + ".json"), "utf8"), /Zx9k/);
  assert.deepEqual(archive.list(), []);
  assert.deepEqual(archive.search("Подключись"), []);
  assert.throws(() => archive.read(`.usage/${S1}.json`));
  assert.throws(() => archive.write(`.usage/${S1}.json`, "{}"));
});

test("a damaged record is put aside and counted again", async t => {
  const { add, open } = fresh(t), at = Date.now();
  add(S1 + ".jsonl", prompt("Задача от пользователя:\n\nНайди", at), answer("a", 1, at));
  const { dir, recover } = open();
  await recover();
  fs.writeFileSync(path.join(dir, S1 + ".json"), "{");
  t.mock.method(console, "warn", () => {});
  const usage = open();
  await usage.recover();
  assert.deepEqual(spent(usage), { "Босс": 1 });
});

test("only what was added is read, in any pieces", async t => {
  const { add, open } = fresh(t), usage = open();
  usage.begin({ sessionId: S1, task: { n: 1, task: "Проверь" } });
  const file = add(S1 + ".jsonl", answer("a", 1), { type: "user", message: { content: "я".repeat(1_500_000) } }, answer("b", 2));
  await usage.refresh();
  assert.deepEqual(spent(usage), { "Босс": 3 });
  const line = JSON.stringify(answer("c", 4));            // Claude Code is in the middle of a line
  fs.appendFileSync(file, line.slice(0, 50));
  await usage.refresh();
  assert.deepEqual(spent(usage), { "Босс": 3 });
  fs.appendFileSync(file, line.slice(50));                // whole, but without its end
  await usage.refresh();
  assert.deepEqual(spent(usage), { "Босс": 7 });
  fs.appendFileSync(file, "\n" + JSON.stringify(answer("b", 10)) + "\n");   // the last line of an answer counts
  await Promise.all([usage.refresh(), usage.refresh()]);
  assert.deepEqual(spent(usage), { "Босс": 15 });
  // written anew and longer than before: read from the beginning
  fs.writeFileSync(file, ["x", "y", "z"].map(id => JSON.stringify(answer(id, 100)) + "\n").join("") + JSON.stringify({ pad: "p".repeat(4_000_000) }) + "\n");
  await usage.refresh();
  assert.deepEqual(spent(usage), { "Босс": 300 });
  assert.deepEqual(spent(open()), { "Босс": 300 });
});
