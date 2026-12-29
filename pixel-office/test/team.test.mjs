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
const person = (id, name, role) => ({ id, name, role, about: "", look: "man", section: "" });
const ids = team => team.list().map(m => m.id);

test("a new office starts with the sample employees", () => {
  assert.deepEqual(ids(createTeam(fileWith())), ["secretary", "sysadmin", "pm", "architect", "devops", "security", "analyst", "accountant"]);
});

test("an old saved team keeps its edits and conversations and gets the new ones", () => {
  const sessionId = "11111111-2222-3333-4444-555555555555";
  const team = createTeam(fileWith([{ ...person("secretary", "Ольга", "Помощник"), sessionId, folder: "/x" }, person("abc", "Пётр", "Юрист")]));
  assert.deepEqual(ids(team), ["secretary", "abc", "devops", "security", "analyst", "accountant"]);
  assert.equal(team.get("secretary").name, "Ольга");
  assert.equal(team.get("secretary").sessionId, sessionId);
});

test("a team saved with six gets the new ones, edits stay", () => {
  const known = ["secretary", "sysadmin", "pm", "architect", "devops", "security"];
  const saved = known.map(id => ({ ...person(id, "Имя " + id, "Роль " + id), about: "моё описание", model: "opus" }));
  const file = fileWith({ known, team: saved }), team = createTeam(file);
  assert.deepEqual(team.list().slice(0, 6), saved);
  assert.deepEqual(ids(team), [...known, "analyst", "accountant"]);
  assert.equal(team.list().length, MAX_TEAM);
  assert.ok(team.replace(team.list().slice(0, 6)));
  assert.deepEqual(ids(createTeam(file)), known);      // removed on the page: stays removed
});

test("a removed employee does not come back", () => {
  const file = fileWith([person("pm", "Дарья", "PM")]);
  const team = createTeam(file);
  assert.ok(team.replace(team.list().filter(m => m.id !== "devops")));
  assert.deepEqual(ids(createTeam(file)), ["pm", "security", "analyst", "accountant"]);
});

test("someone with the same role is enough", () => {
  assert.deepEqual(ids(createTeam(fileWith([person("a", "Иван", "DevOps-инженер"), person("b", "Анна", "Кибербезопасность"), person("c", "Олег", "Бизнес-аналитик"), person("d", "Вера", "Главный бухгалтер")]))), ["a", "b", "c", "d"]);
});

test("a full team loses nobody", () => {
  const full = Array.from({ length: 7 }, (_, i) => person("p" + i, "Имя", "Роль"));
  const file = fileWith(full), team = createTeam(file);
  assert.deepEqual(ids(team), [...full.map(m => m.id), "accountant"]);      // has a room of her own
  assert.ok(team.replace(team.list().slice(1)));
  assert.deepEqual(ids(createTeam(file)).slice(-1), ["devops"]);           // a place became free
});

test("everybody has a model; a saved team gets one without losing its edits", () => {
  const model = team => Object.fromEntries(team.list().map(m => [m.name, m.model]));
  assert.deepEqual(model(createTeam(fileWith())), { "Алина": "haiku", "Игорь": "sonnet", "Дарья": "sonnet", "Максим": "opus", "Тимур": "sonnet", "Елена": "opus", "Роман": "sonnet", "Ольга": "sonnet" });
  const file = fileWith({ known: ["secretary", "sysadmin", "pm", "architect", "devops", "security", "analyst", "accountant"], team: [person("secretary", "Ольга", "Старший секретарь"), person("x1", "Пётр", "Юрист")] });
  const team = createTeam(file);
  assert.deepEqual(model(team), { "Ольга": "haiku", "Пётр": "sonnet" });
  assert.ok(team.replace([{ ...person("secretary", "Ольга", "Старший секретарь"), model: "opus" }, { ...person("x1", "Пётр", "Юрист"), model: "gpt" }]));
  assert.ok(team.replace([person("secretary", "Ольга", "Старший секретарь"), person("x1", "Пётр", "Юрист")]));   // a page opened before the update
  assert.deepEqual(model(createTeam(file)), { "Ольга": "opus", "Пётр": "sonnet" });
});

test("an accountant saved before the sections gets the room, only one does", () => {
  const { section, ...old } = person("x", "Вера", "Бухгалтер"), { section: _, ...second } = person("y", "Инна", "Бухгалтер по зарплате");
  const team = createTeam(fileWith({ known: ["secretary", "sysadmin", "pm", "architect", "devops", "security", "analyst", "accountant"], team: [old, second] }));
  assert.deepEqual(team.list().map(m => [m.id, m.section]), [["x", "accounting"], ["y", ""]]);
});

test("the rooms of a department are counted apart", () => {
  const team = createTeam(fileWith());
  const list = team.list();
  assert.equal(team.crowded(list), null);
  assert.equal(team.crowded([...list, person(undefined, "Новый", "Юрист")]), "");
  assert.equal(team.crowded(list.map(m => (m.id === "pm" ? { ...m, section: "accounting" } : m))), "accounting");
  // a page opened before the update sends no section: everybody stays in place
  assert.ok(team.replace(list.map(({ section, ...m }) => m)));
  assert.equal(team.get("accountant").section, "accounting");
});
