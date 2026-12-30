import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const code=fs.readFileSync(new URL("../public/js/workstations.js",import.meta.url),"utf8");
const ctx=vm.createContext({});const w=vm.runInContext(code+"\nWorkstations",ctx);
test("common and project roles choose appropriate equipment, regardless of person name or shirt",()=>{
 const roles={
   "Секретарь":"secretary","Архивариус":"archivist","Records manager":"archivist","Project Manager":"manager","Руководитель проекта":"manager",
   "Технический архитектор":"architect","Cyber Security":"security","AML":"aml","АМЛ":"aml","KYC":"aml",
   "DevOps":"devops","SRE":"devops","Системный администратор":"sysadmin",
   "QA Engineer":"qa","Тестировщик":"qa","Бухгалтер":"accounting","Finance":"accounting",
   "Аналитик":"analyst","Data Analyst":"analyst","UX дизайнер":"design","Маркетолог":"marketing",
   "Реклама и трафик":"marketing","Контент и SMM":"content","Support":"support","Юрист":"legal",
   "Рекрутер":"hr","Backend Developer":"developer","Разработчик":"developer","Исполнитель проекта":"general"
 };
 for(const [role,k] of Object.entries(roles)){
   const p={staff:true,role,name:"Different person",shirtColor:"#ff0000"};assert.equal(w.kind(p),k,role);
   assert.equal(w.sprite(p),"desk_"+k);assert.equal(w.asset(p),"/assets/desk-"+k+".svg");
 }
 assert.equal(w.kind({staff:true,projectLead:true,role:"Developer"}),"manager");
 assert.equal(w.kind({staff:false,name:"QA tester"}),"qa");
 assert.equal(w.kind({staff:true,role:"New role",name:"Manager"}),"general");
 assert.equal(w.asset(null),"/assets/desk.svg");
});
test("all role assets exist, share exact original desk dimensions, and are distinct",()=>{
 assert.equal(w.kinds.length,19);
 const values=new Set();
 for(const kind of w.kinds){
   const file=fs.readFileSync(new URL("../public/assets/desk-"+kind+".svg",import.meta.url),"utf8");
   assert.match(file,/<svg[^>]*width="448" height="280" viewBox="0 0 448 280"/);
   assert.match(file,/<\/svg>\s*$/);assert.ok(!values.has(file));values.add(file);
 }
 assert.equal(values.size,w.kinds.length);
 const manifest=fs.readFileSync(new URL("../public/js/sprites.js",import.meta.url),"utf8");assert.match(manifest,/Workstations\.kinds/);
});
test("a failed role asset falls back to the original desk",()=>{
 let calls=[];ctx.SPRITES={get:name=>name==="desk"?{}:null,draw:(ctx,name,x,y)=>calls.push([name,x,y])};
 w.draw({}, {role:"Developer",staff:true},30,20);assert.deepEqual(calls,[["desk",30,20]]);
 ctx.SPRITES.get=()=>({});w.draw({}, {role:"Developer",staff:true},40,20);assert.deepEqual(calls.at(-1),["desk_developer",40,20]);
});
