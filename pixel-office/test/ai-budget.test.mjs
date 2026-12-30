import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import {createPayroll} from "../server/payroll.mjs";
import {monthlyAiCosts} from "../server/ai-budget.mjs";

const team={list:()=>[{id:"a",name:"A",role:"QA"}]};
function fixture(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"office-budget-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  let at=+new Date(2026,11,30,12);return {dir,team,now:()=>at,toMonth:(year,month)=>at=+new Date(year,month-1,15,12)};
}
const row=(task,who,day,input,more={})=>({task,who,day,input,output:0,cacheRead:0,cacheWrite:0,calls:1,...more});
test("monthly office budget migrates old payroll, defaults to $100, persists zero and historical month boundaries",t=>{
  const f=fixture(t),file=path.join(f.dir,"payroll.json");
  fs.writeFileSync(file,JSON.stringify({version:4,salaries:{"st-a":{monthly:1760,at:1}}}));
  let p=createPayroll(f);assert.equal(p.report().aiMonthlyBudget,100);assert.equal(p.report().budgetMonth,"2026-12");assert.equal(p.rate("st-a").hourlyRate,10);
  assert.throws(()=>p.update({version:4,salaries:[],aiMonthlyBudget:null}),/расходы AI/);
  assert.throws(()=>p.update({version:4,salaries:[],aiMonthlyBudget:"50"}),/расходы AI/);
  let next=p.update({version:4,salaries:[],aiMonthlyBudget:50});assert.equal(next.aiMonthlyBudget,50);
  assert.equal(p.aiBudget("2026-11"),100);assert.equal(p.aiBudget("2026-12"),50);assert.equal(p.aiBudget("2027-01"),50);
  f.toMonth(2027,1);p=createPayroll(f);assert.equal(p.aiBudget(),50);
  next=p.update({version:next.version,salaries:[],aiMonthlyBudget:0});assert.equal(next.aiMonthlyBudget,0);
  next=p.update({version:next.version,salaries:[{id:"st-a",monthly:3520}]});assert.equal(next.aiMonthlyBudget,0);
  p=createPayroll(f);assert.equal(p.aiBudget("2027-01"),0);assert.equal(p.aiBudget("2026-12"),50);assert.equal(p.rate("st-a").hourlyRate,20);
});
test("monthly allocation includes all token categories and unmatched or unknown usage; across months and repeats",t=>{
  const f=fixture(t),p=createPayroll(f);p.update({version:0,salaries:[],aiMonthlyBudget:120});
  f.toMonth(2027,1);p.update({version:1,salaries:[],aiMonthlyBudget:60});
  const costs=monthlyAiCosts([
    row("one","st-a","2026-12-01",2,{output:3,cacheRead:4,cacheWrite:1}),
    row("one","st-a","2026-12-03",10),
    row("one","boss","2026-12-03",10),
    row("legacy-unlinked","st-b","2026-12-03",20),
    row("one","sub","2026-12-03",10),
    row("one","st-a","2027-01-03",5),row("two","st-b","2027-01-03",5),
    row("one","st-a","invalid",1000)
  ],p);
  assert.equal(costs("one","st-a"),70);assert.equal(costs("one","boss"),20);assert.equal(costs("two","st-b"),30);
  assert.equal(costs("one","st-b"),null);assert.equal(costs("one","sub"),null);assert.equal(costs("missing","boss"),null);
  assert.equal(costs("legacy-unlinked","st-b"),40,"unlinked rows have their own share, not charged to known tasks");
  assert.equal(monthlyAiCosts([],p)("one","st-a"),null);
  p.update({version:2,salaries:[],aiMonthlyBudget:0});assert.equal(monthlyAiCosts([row("one","st-a","2027-01-03",1)],p)("one","st-a"),0);
});
test("integer-cent allocation never exceeds total budget even with many contributors",t=>{
  const f=fixture(t),p=createPayroll(f);p.update({version:0,salaries:[],aiMonthlyBudget:.03});
  const rows=Array.from({length:10},(_,i)=>row("task"+i,"boss","2026-12-20",1));
  const cost=monthlyAiCosts(rows,p);assert.equal(rows.reduce((n,r)=>n+Math.round(cost(r.task,r.who)*100),0),3);
});
test("accountant card renders and saves the real monthly budget, including zero, through payroll API",async t=>{
  const f=fixture(t),p=createPayroll(f),calls=[];
  const node=tag=>({tag,children:[],textContent:"",value:"",open:false,
    append(...children){this.children.push(...children);},prepend(child){this.children.unshift(child);},replaceChildren(...children){this.children=children;},
    addEventListener(name,fn){this[name]=fn;},setAttribute(){},remove(){}});
  const flatten=n=>[n,...n.children.flatMap(flatten)],host=node("host"),document={createElement:node};
  const source=fs.readFileSync(new URL("../public/js/payroll.js",import.meta.url),"utf8");
  const ui=vm.runInNewContext(source+"\nPayrollWindow",{document,BossPanel:{isEnabled:()=>true,api:async(route,body)=>{calls.push([route,body]);return route.endsWith("/save")?p.update(JSON.parse(JSON.stringify(body))):p.report();}},errorText:e=>e.message});
  ui.showFor({staff:true,id:"st-accountant",section:"accounting",role:"Бухгалтер"},host);
  const panel=host.children[0];panel.open=true;panel.toggle();await new Promise(r=>setImmediate(r));
  const input=flatten(panel).find(n=>n.name==="aiMonthlyBudget");assert.equal(input.value,100);
  input.value="0";await flatten(panel).find(n=>n.tag==="form").onsubmit({preventDefault(){}});
  assert.equal(calls[1][1].aiMonthlyBudget,0);assert.equal(p.report().aiMonthlyBudget,0);
  assert.match(flatten(panel).map(n=>n.textContent).join(" "),/Это оценка, не фактический счёт/);
});
