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
const MARKETING = ["marketer", "content", "ads"];
const ids = team => team.list().map(m => m.id);

test("a new office starts with the sample employees", () => {
  assert.deepEqual(ids(createTeam(fileWith())), ["secretary", "sysadmin", "pm", "architect", "devops", "security", "analyst", "accountant", ...MARKETING]);
});

test("an old saved team keeps its edits and conversations and gets the new ones", () => {
  const sessionId = "11111111-2222-3333-4444-555555555555";
  const team = createTeam(fileWith([{ ...person("secretary", "Ольга", "Помощник"), sessionId, folder: "/x" }, person("abc", "Пётр", "Юрист")]));
  assert.deepEqual(ids(team), ["secretary", "abc", "devops", "security", "analyst", "accountant", ...MARKETING]);
  assert.equal(team.get("secretary").name, "Ольга");
  assert.equal(team.get("secretary").sessionId, sessionId);
});

test("a team saved with six gets the new ones, edits stay", () => {
  const known = ["secretary", "sysadmin", "pm", "architect", "devops", "security"];
  const saved = known.map(id => ({ ...person(id, "Имя " + id, "Роль " + id), about: "моё описание", model: "opus" }));
  const file = fileWith({ known, team: saved }), team = createTeam(file);
  assert.deepEqual(team.list().slice(0, 6), saved);
  assert.deepEqual(ids(team), [...known, "analyst", "accountant", ...MARKETING]);
  assert.equal(team.list().length, MAX_TEAM);
  assert.ok(team.replace(team.list().slice(0, 6)));
  assert.deepEqual(ids(createTeam(file)), known);      // removed on the page: stays removed
});

test("a removed employee does not come back", () => {
  const file = fileWith([person("pm", "Дарья", "PM")]);
  const team = createTeam(file);
  assert.ok(team.replace(team.list().filter(m => m.id !== "devops")));
  assert.deepEqual(ids(createTeam(file)), ["pm", "security", "analyst", "accountant", ...MARKETING]);
});

test("someone with the same role is enough", () => {
  assert.deepEqual(ids(createTeam(fileWith([person("a", "Иван", "DevOps-инженер"), person("b", "Анна", "Кибербезопасность"), person("c", "Олег", "Бизнес-аналитик"), person("d", "Вера", "Главный бухгалтер"), person("e", "Яна", "Директор по маркетингу"), person("f", "Лев", "SMM-менеджер"), person("g", "Ира", "Таргетолог")]))), ["a", "b", "c", "d", "e", "f", "g"]);
});

test("a full team loses nobody", () => {
  const full = Array.from({ length: 7 }, (_, i) => person("p" + i, "Имя", "Роль"));
  const file = fileWith(full), team = createTeam(file);
  assert.deepEqual(ids(team), [...full.map(m => m.id), "accountant", ...MARKETING]);      // they have rooms of their own
  assert.ok(team.replace(team.list().slice(1)));
  assert.deepEqual(ids(createTeam(file)).slice(-1), ["devops"]);           // a place became free
});

test("everybody has a model; a saved team gets one without losing its edits", () => {
  const model = team => Object.fromEntries(team.list().map(m => [m.name, m.model]));
  assert.deepEqual(model(createTeam(fileWith())), { "Алина": "haiku", "Игорь": "sonnet", "Дарья": "sonnet", "Максим": "opus", "Тимур": "sonnet", "Елена": "opus", "Роман": "sonnet", "Ольга": "sonnet", "Виктория": "sonnet", "Артём": "sonnet", "Полина": "sonnet" });
  const file = fileWith({ known: ["secretary", "sysadmin", "pm", "architect", "devops", "security", "analyst", "accountant", ...MARKETING], team: [person("secretary", "Ольга", "Старший секретарь"), person("x1", "Пётр", "Юрист")] });
  const team = createTeam(file);
  assert.deepEqual(model(team), { "Ольга": "haiku", "Пётр": "sonnet" });
  assert.ok(team.replace([{ ...person("secretary", "Ольга", "Старший секретарь"), model: "opus" }, { ...person("x1", "Пётр", "Юрист"), model: "gpt" }]));
  assert.ok(team.replace([person("secretary", "Ольга", "Старший секретарь"), person("x1", "Пётр", "Юрист")]));   // a page opened before the update
  assert.deepEqual(model(createTeam(file)), { "Ольга": "opus", "Пётр": "sonnet" });
});

test("an accountant saved before the sections gets the room, only one does", () => {
  const { section, ...old } = person("x", "Вера", "Бухгалтер"), { section: _, ...second } = person("y", "Инна", "Бухгалтер по зарплате");
  const team = createTeam(fileWith({ known: ["secretary", "sysadmin", "pm", "architect", "devops", "security", "analyst", "accountant", ...MARKETING], team: [old, second] }));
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

test("marketing has three places; a team saved with the accountant gets it once", () => {
  const before = createTeam(fileWith()).list().filter(m => !MARKETING.includes(m.id));
  const file = fileWith({ known: before.map(m => m.id), team: before }), team = createTeam(file);
  assert.deepEqual(team.list().filter(m => m.section === "marketing").map(m => m.id), MARKETING);
  assert.equal(team.list().length, MAX_TEAM);
  assert.equal(team.crowded([...team.list(), { ...person(undefined, "Новый", "Маркетолог"), section: "marketing" }]), "marketing");
  assert.ok(team.replace(before));
  assert.deepEqual(ids(createTeam(file)), before.map(m => m.id));
});

test("projects create a lead and real employees without consuming ordinary seats", () => {
  const file = fileWith(), team = createTeam(file);
  const a = team.createProject({name:"Core", leadName:"Роман", count:4, color:"#18A0AA"});
  const b = team.createProject({name:"Nexus", leadName:"Анна", count:2, color:"#ff6633"});
  assert.equal(team.members("").length, MAX_TEAM);
  assert.equal(team.members(a.id).length, 5);
  assert.equal(team.members(b.id).length, 3);
  assert.equal(team.members(a.id).filter(m => m.projectLead).length, 1);
  assert.equal(team.members(a.id).find(m => m.projectLead).name, "Роман");
  assert.ok(team.members(a.id).every(m => m.section === "" && m.shirtColor === "#18a0aa"));
  assert.equal(new Set(ids(team)).size, MAX_TEAM + 8);
  assert.ok(team.replace(team.members("").slice(0, -1)));
  const reopened = createTeam(file);
  assert.deepEqual(reopened.projects(), [a, b]);
  assert.deepEqual(reopened.members(a.id), team.members(a.id));
  assert.equal(reopened.members("").length, MAX_TEAM - 1);
});

test("project input is bounded and duplicate names are rejected", () => {
  const team = createTeam(fileWith());
  const input = {name:"Test",leadName:"Lead",count:2,color:"#aabbcc"};
  for (const bad of [{ count:0 },{ count:13 },{ count:2.5 },{ count:"2" },{ name:" " },{leadName:""},{color:"red"},{color:"#aabbcc\";alert(1)"}])
    assert.throws(() => team.createProject({...input,...bad}));
  team.createProject(input);
  assert.throws(() => team.createProject({...input,name:" test "}));
  for (let i=1;i<8;i++) team.createProject({...input,name:"Test "+i});
  assert.throws(() => team.createProject({...input,name:"Ninth"}));
  assert.equal(team.projects().length,8);
});

test("project edits keep agent IDs, session, roles and individual shirt colours", () => {
  const file = fileWith(), team = createTeam(file);
  const p = team.createProject({name:"Core",leadName:"Роман",count:2,color:"#abcdef"});
  const members = team.members(p.id);
  const sessionId = "11111111-2222-3333-4444-555555555555";
  team.remember(members[1].id,sessionId,"/project");
  const input = {name:"Core V2",leadName:"Майя",color:"#123456",members:members.map((m,i)=>({id:m.id,name:i===1?"Пётр":m.name,role:i===1?"QA":m.role,shirtColor:i===1?"#ff00ab":"#123456"}))};
  assert.throws(() => team.editProject(p.id,{...input,members:input.members.slice(1)}));
  assert.throws(() => team.editProject(p.id,{...input,members:input.members.map(m=>({...m,shirtColor:"bad"}))}));
  team.editProject(p.id,input);
  const reopened = createTeam(file);
  assert.equal(reopened.project(p.id).name, "Core V2");
  assert.deepEqual(reopened.members(p.id).map(m => m.id), members.map(m=>m.id));
  assert.equal(reopened.members(p.id)[0].name,"Майя");
  assert.equal(reopened.members(p.id)[1].name,"Пётр");
  assert.equal(reopened.members(p.id)[1].role,"QA");
  assert.equal(reopened.members(p.id)[1].shirtColor,"#ff00ab");
  assert.equal(reopened.members(p.id)[1].sessionId,sessionId);
  assert.equal(reopened.members(p.id)[1].folder,"/project");
});

test("remove a room atomically with its employees; other projects and persisted team survive",()=>{
  const file=fileWith(),team=createTeam(file),a=team.createProject({name:"Alpha",leadName:"Lead A",count:3,color:"#123456"}),
    b=team.createProject({name:"Beta",leadName:"Lead B",count:1,color:"#234567"});
  const former=team.members(a.id).map(m=>m.id),other=team.members(b.id).map(m=>m.id),common=team.members("").map(m=>m.id);
  assert.throws(()=>team.removeProject(a.id,"wrong"));
  assert.equal(team.projects().length,2);
  assert.equal(team.removeProject(a.id,"Alpha").removed,4);
  const reopened=createTeam(file);
  assert.deepEqual(reopened.projects().map(p=>p.id),[b.id]);
  assert.ok(former.every(id=>!reopened.get(id)));
  assert.deepEqual(reopened.members(b.id).map(m=>m.id),other);
  assert.deepEqual(reopened.members("").map(m=>m.id),common);
  assert.throws(()=>reopened.removeProject(a.id,"Alpha"));
  const newRoom=reopened.createProject({name:"Alpha",leadName:"New lead",count:1,color:"#123456"});
  assert.notEqual(newRoom.id,a.id);assert.ok(reopened.members(newRoom.id).every(m=>!former.includes(m.id)));
});
