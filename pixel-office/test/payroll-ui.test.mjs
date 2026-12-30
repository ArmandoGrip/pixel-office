import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const script=name=>fs.readFileSync(new URL("../public/js/"+name+".js",import.meta.url),"utf8");
const flush=()=>new Promise(r=>setImmediate(r));
function harness(){
 const nodes=new Map();
 function node(tag,id){
  const flags=new Set(),a={tag,id,children:[],textContent:"",value:id?.endsWith("-days")?"7":"",className:"",dataset:{},open:false,disabled:false,
    listeners:{},classList:{toggle(k,b){if(b??!flags.has(k))flags.add(k);else flags.delete(k);},contains:k=>flags.has(k)},
    append(...x){for(const c of x){c.parent=this;this.children.push(c);}},prepend(x){x.parent=this;this.children.unshift(x);},
    replaceChildren(...x){this.children=[];this.append(...x);},remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);},
    setAttribute(){},addEventListener(k,f){this.listeners[k]=f;},
    close(){this.open=false;},showModal(){this.open=true;},querySelector(){return null;},
    get options(){return this.children;},get elements(){return Object.fromEntries(all(this).filter(n=>n.name).map(n=>[n.name,n]));}
  };return a;
 }
 const all=n=>[n,...n.children.flatMap(all)],visible=n=>all(n).map(v=>v.textContent).join(" ");
 const document={getElementById(id){if(!nodes.has(id))nodes.set(id,node("element",id));return nodes.get(id);},createElement:tag=>node(tag)};
 const calls=[];return {nodes,node,document,all,visible,calls,Option:class{constructor(text,value){this.textContent=text;this.value=value;this.children=[];}}};
}
test("accountant salary panel only mounts for accounting role, computes rates, saves explicit null and version",async()=>{
 const h=harness(),host=h.node("host"),people=[{id:"st-a",name:"A",role:"QA",monthly:1760,hourlyRate:10},{id:"st-b",name:"B",role:"Dev",monthly:null,hourlyRate:null}];
 let version=0;
 const report=()=>({version,hoursPerMonth:176,people:people.map(p=>({...p}))});
 const context=vm.createContext({document:h.document,BossPanel:{isEnabled:()=>true,api:async(route,body)=>{h.calls.push([route,body]);if(route==="/payroll/save"){version++;for(const b of body.salaries){const p=people.find(p=>p.id===b.id);p.monthly=b.monthly;p.hourlyRate=p.monthly===null?null:p.monthly/176;}}return report();}},errorText:e=>e.message});
 const ui=vm.runInContext(script("payroll")+"\nPayrollWindow",context);
 ui.showFor({id:"st-a",staff:true,role:"QA",section:""},host);assert.equal(host.children.length,0);
 ui.showFor({id:"st-accountant",staff:true,role:"Бухгалтер",section:"accounting"},host);
 assert.equal(host.children.length,1);assert.equal(h.calls.length,0,"does not read until owner opens payroll");
 const panel=host.children[0];panel.open=true;panel.listeners.toggle();await flush();
 assert.match(h.visible(panel),/176 рабочих часов/);
 const [first,second]=h.all(panel).filter(n=>n.tag==="input"),[rate]=h.all(panel).filter(n=>n.tag==="output");
 assert.equal(first.value,1760);assert.equal(second.value,"");
 first.value="3520";first.oninput();assert.match(rate.textContent,/20/);
 await h.all(panel).find(n=>n.tag==="form").onsubmit({preventDefault(){}});
 assert.equal(h.calls[1][0],"/payroll/save");assert.deepEqual(JSON.parse(JSON.stringify(h.calls[1][1])),{version:0,salaries:[{id:"st-a",monthly:3520},{id:"st-b",monthly:null}]});
 assert.match(h.visible(panel),/Сохранено/);
 ui.showFor({id:"st-b",staff:true,role:"Dev",section:""},host);assert.equal(host.children.length,0);
});
test("journal requires explicit confirm and versioned task decision, keeps task-only data and financial calculation in separate award",async()=>{
 const h=harness();
 const task={id:"synthetic",no:1,title:"Trial",project:"Office",projectId:"",createdAt:Date.now()-3*3600000,startedAt:Date.now()-2*3600000,endedAt:Date.now()-3600000,status:"done",outcome:"awaiting_review",decisionRequired:true,decisionVersion:0,people:[{id:"st-a",name:"A"}]};
 const row={id:"st-a",name:"A",role:"QA",utilization:{percent:0,activeWorkDays:0,workDays:22},pending:1,value:0,cost:0,net:0,reviewed:0,total:1,roi:null};
 const automaticInputs={"st-a":{actualHours:2.5,reviewHours:0.25,hourlyRate:30,aiCost:100,workStartedAt:task.startedAt,workEndedAt:task.endedAt}};
 const api=async(route,body)=>{h.calls.push([route,body]);if(route==="/journal/decide"){task.outcome=body.decision;task.decisionAt=Date.now();task.decisionVersion++;return task;}if(route==="/journal/assess")return {...task,revision:2,automaticInputs,reviews:[{person:"st-a",automatic:true,baselineHours:body.baselineHours,decision:"accepted"}]};
  if(route==="/journal/assessment-task")return {...task,reviews:[],revision:task.decisionVersion,automaticInputs};
  if(route==="/journal/tasks")return {days:0,entries:[task]};return {days:7,ranking:[row],entries:[{...task,reviews:[],revision:task.decisionVersion,automaticInputs,taskROI:{reviewed:0,participants:1,roi:null}}]};};
 const context=vm.createContext({document:h.document,setupDialog(){},BossPanel:{api},Option:h.Option,errorText:e=>e.message,confirm:()=>{throw new Error("native confirmation is forbidden");},setInterval:()=>1,clearInterval(){}});
 const ui=vm.runInContext(script("journal")+"\nJournalWindow",context);ui.enable(true);await flush();
 ui.openJournal();await flush();const journal=h.nodes.get("journal-entries");
 assert.match(h.visible(journal),/Ожидает решения/);assert.match(h.visible(journal),/С создания/);assert.doesNotMatch(h.visible(journal),/ROI|зарплаты|токен/);
 let accept=h.all(journal).find(n=>n.textContent==="Принять задачу");
 await accept.onclick();assert.equal(h.calls.filter(c=>c[0]==="/journal/decide").length,0);
 assert.equal(h.nodes.get("journal-confirm").classList.contains("hidden"),false);
 assert.equal(h.nodes.get("journal-confirm-task").textContent,"№1 · Trial");
 h.nodes.get("journal-confirm-cancel").onclick();assert.equal(h.calls.filter(c=>c[0]==="/journal/decide").length,0);
 assert.equal(h.nodes.get("journal-confirm").classList.contains("hidden"),true);
 await accept.onclick();await h.nodes.get("journal-confirm-submit").onclick();assert.deepEqual(JSON.parse(JSON.stringify(h.calls.find(c=>c[0]==="/journal/decide")[1])),{id:"synthetic",version:0,decision:"accepted"});
 assert.match(h.visible(journal),/Принята/);assert.match(h.visible(journal),/Решение:/);
 assert.equal(h.nodes.get("effort-dialog").open,true);assert.equal(h.nodes.get("journal-dialog").open,false);
 const effort=h.nodes.get("effort-body"),timeForm=h.all(effort).find(n=>n.tag==="form");
 assert.equal(timeForm.elements.hourlyRate.value,"30");
 assert.equal(timeForm.elements.actualHours.value,"2.5");
 assert.equal(timeForm.elements.reviewHours.value,"0.25");
 assert.equal(timeForm.elements.aiCost.value,"100");
 for(const k of ["hourlyRate","actualHours","reviewHours","aiCost"])assert.equal(timeForm.elements[k].readOnly,true);
 assert.equal(timeForm.elements.baselineHours.readOnly,undefined);
 timeForm.elements.baselineHours.value="20";
 await timeForm.onsubmit({preventDefault(){}});
 const hoursCall=h.calls.find(c=>c[0]==="/journal/assess")[1];
 assert.deepEqual(JSON.parse(JSON.stringify(hoursCall)),{id:"synthetic",revision:1,person:"st-a",automatic:true,baselineHours:20});
 assert.match(h.visible(effort),/ручное время сохранено/);
 h.nodes.get("effort-back").onclick();await flush();
 ui.openRanking();await flush();h.nodes.get("roi-tab-assessments").onclick();
 const review=h.nodes.get("roi-assessments"),form=h.all(review).find(n=>n.tag==="form");
 assert.ok(form);assert.equal(form.elements.hourlyRate.value,"30");assert.equal(form.elements.hourlyRate.readOnly,true);
 assert.match(h.visible(review),/ROI задачи: —/);form.elements.baselineHours.value="20";form.listeners.input();
 assert.match(h.visible(review),/ROI 500%/);
});

test("modeless decision panel retains the exact task across filter changes; independent evaluation and decision filters",async()=>{
 const h=harness();const base={project:"Office",projectId:"",createdAt:Date.now(),endedAt:Date.now(),status:"done",people:[{id:"st-a",name:"A"}],participantCount:1};
 const entries=[
  {...base,id:"first",no:21,title:"First",outcome:"awaiting_review",decisionVersion:3,assessmentStatus:"none",assessedParticipants:0},
  {...base,id:"second",no:22,title:"Second",outcome:"awaiting_review",decisionVersion:7,assessmentStatus:"none",assessedParticipants:0},
  {...base,id:"rated",no:20,title:"Rated",outcome:"accepted",decisionVersion:2,assessmentStatus:"complete",assessedParticipants:1},
  {...base,id:"partial",no:19,title:"Partial",outcome:"rejected",assessmentStatus:"partial",assessedParticipants:1,participantCount:2}
 ];
 const api=async(route,body)=>{h.calls.push([route,body]);if(route==="/journal/tasks")return {entries,days:0};if(route==="/journal/decide"){const e=entries.find(x=>x.id===body.id);e.outcome=body.decision;return e;}return {ranking:[]};};
 const context=vm.createContext({document:h.document,setupDialog(){},BossPanel:{api},Option:h.Option,errorText:e=>e.message,confirm:()=>{throw new Error("native confirmation is forbidden");},setInterval:()=>1,clearInterval(){}});
 const ui=vm.runInContext(script("journal")+"\nJournalWindow",context);ui.enable(true);await flush();ui.openJournal();await flush();
 const journal=h.nodes.get("journal-entries");
 assert.match(h.visible(journal),/Оценена/);assert.match(h.visible(journal),/Частично оценена 1\/2/);assert.match(h.visible(journal),/Не оценена/);
 const first=journal.children[0];await h.all(first).find(n=>n.textContent==="Отклонить задачу").onclick();
 assert.equal(h.nodes.get("journal-confirm-task").textContent,"№21 · First");
 // The journal remains fully usable while the confirmation remains open.
 h.nodes.get("journal-assessment-filter").value="complete";h.nodes.get("journal-assessment-filter").onchange();
 assert.match(h.visible(journal),/Rated/);assert.doesNotMatch(h.visible(journal),/First|Partial/);
 assert.equal(h.nodes.get("journal-confirm").classList.contains("hidden"),false);
 assert.equal(h.calls.filter(c=>c[0]==="/journal/decide").length,0);
 await h.nodes.get("journal-confirm-submit").onclick();
 assert.deepEqual(JSON.parse(JSON.stringify(h.calls.find(c=>c[0]==="/journal/decide")[1])),{id:"first",version:3,decision:"rejected"});
 h.nodes.get("journal-assessment-filter").value="";h.nodes.get("journal-assessment-filter").onchange();
 h.nodes.get("journal-outcome-filter").value="rejected";h.nodes.get("journal-outcome-filter").onchange();
 assert.match(h.visible(journal),/First/);assert.match(h.visible(journal),/Partial/);assert.doesNotMatch(h.visible(journal),/Second|Rated/);
 const html=fs.readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
 assert.match(html,/id="journal-confirm"[^>]*popover="manual"[^>]*aria-modal="false"/);
 const css=fs.readFileSync(new URL("../public/css/journal.css",import.meta.url),"utf8");
 assert.match(css,/\.journal-confirm\{position:fixed;inset:auto;top:50%;left:50%/);
 assert.match(css,/journal-confirm::backdrop\{background:transparent;pointer-events:none/);
});

test("accountant exposes editable whole-office AI monthly budget and sends explicit zero",async()=>{
 const h=harness(),host=h.node("host");let budget=100,version=0;
 const api=async(route,body)=>{h.calls.push([route,body]);if(route==="/payroll/save"){budget=body.aiMonthlyBudget;version++;}
  return {version,hoursPerMonth:176,people:[],aiMonthlyBudget:budget,budgetMonth:"2026-12"};};
 const ui=vm.runInContext(script("payroll")+"\nPayrollWindow",vm.createContext({document:h.document,BossPanel:{isEnabled:()=>true,api},errorText:e=>e.message}));
 ui.showFor({id:"st-accountant",staff:true,role:"Бухгалтер",section:"accounting"},host);
 const panel=host.children[0];panel.open=true;panel.listeners.toggle();await flush();
 const field=h.all(panel).find(n=>n.name==="aiMonthlyBudget");assert.equal(field.value,100);
 field.value="0";await h.all(panel).find(n=>n.tag==="form").onsubmit({preventDefault(){}});
 assert.deepEqual(JSON.parse(JSON.stringify(h.calls.at(-1)[1])),{version:0,salaries:[],aiMonthlyBudget:0});
 assert.equal(h.all(panel).find(n=>n.name==="aiMonthlyBudget").value,0);
});
