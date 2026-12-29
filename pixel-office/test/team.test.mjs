import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createTeam, MAX_TEAM } from "../server/team.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "team-test-"));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
let n = 0;
const fileWith = data => {
  const file = path.join(dir, `${++n}.json`);
  if (data) fs.writeFileSync(file, JSON.stringify(data));
  return file;
};
const person = (id, name, role) => ({ id, name, role, about: "", look: "man" });
const ids = team => team.list().map(m => m.id);

test("a new office starts with six sample employees", () => {
  assert.deepEqual(ids(createTeam(fileWith())), ["secretary", "sysadmin", "pm", "architect", "devops", "security"]);
});

test("an old saved team keeps its edits and conversations and gets the new ones", () => {
  const sessionId = "11111111-2222-3333-4444-555555555555";
  const team = createTeam(fileWith([{ ...person("secretary", "Ольга", "Помощник"), sessionId, folder: "/x" }, person("abc", "Пётр", "Юрист")]));
  assert.deepEqual(ids(team), ["secretary", "abc", "devops", "security"]);
  assert.equal(team.get("secretary").name, "Ольга");
  assert.equal(team.get("secretary").sessionId, sessionId);
});

test("a removed employee does not come back", () => {
  const file = fileWith([person("pm", "Дарья", "PM")]);
  const team = createTeam(file);
  assert.ok(team.replace(team.list().filter(m => m.id !== "devops")));
  assert.deepEqual(ids(createTeam(file)), ["pm", "security"]);
});

test("someone with the same role is enough", () => {
  assert.deepEqual(ids(createTeam(fileWith([person("a", "Иван", "DevOps-инженер"), person("b", "Анна", "Кибербезопасность")]))), ["a", "b"]);
});

test("a full team loses nobody", () => {
  const full = Array.from({ length: MAX_TEAM }, (_, i) => person("p" + i, "Имя", "Роль"));
  const file = fileWith(full), team = createTeam(file);
  assert.equal(team.list().length, MAX_TEAM);
  assert.ok(team.replace(team.list().slice(1)));
  assert.deepEqual(ids(createTeam(file)).slice(-1), ["devops"]);      // a place became free
});

test("everybody has a model; a saved team gets one without losing its edits", () => {
  const model = team => Object.fromEntries(team.list().map(m => [m.name, m.model]));
  assert.deepEqual(model(createTeam(fileWith())), { "Алина": "haiku", "Игорь": "sonnet", "Дарья": "sonnet", "Максим": "opus", "Тимур": "sonnet", "Елена": "opus" });
  const file = fileWith({ known: ["secretary", "sysadmin", "pm", "architect", "devops", "security"], team: [person("secretary", "Ольга", "Старший секретарь"), person("x1", "Пётр", "Юрист")] });
  const team = createTeam(file);
  assert.deepEqual(model(team), { "Ольга": "haiku", "Пётр": "sonnet" });
  assert.ok(team.replace([{ ...person("secretary", "Ольга", "Старший секретарь"), model: "opus" }, { ...person("x1", "Пётр", "Юрист"), model: "gpt" }]));
  assert.ok(team.replace([person("secretary", "Ольга", "Старший секретарь"), person("x1", "Пётр", "Юрист")]));   // a page opened before the update
  assert.deepEqual(model(createTeam(file)), { "Ольга": "opus", "Пётр": "sonnet" });
});
