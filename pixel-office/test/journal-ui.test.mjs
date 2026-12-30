import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const script=fs.readFileSync(new URL("../public/js/journal.js",import.meta.url),"utf8");
test("task journal and award open distinct dialogs and data projections; folders show no ROI",async()=>{
 const nodes=new Map(),api=[],notes=[],text=[];
 function node(id){
  const flags=new Set(),a={id,children:[],options:[],value:id?.endsWith("-days")?"7":"",dataset:{},open:false,disabled:false,
    classList:{toggle(k,b){if(b??!flags.has(k))flags.add(k);else flags.delete(k);},contains:k=>flags.has(k)},
    append(...x){this.children.push(...x);},replaceChildren(...x){this.children=x;this.options=x;},setAttribute(){},addEventListener(){},
    close(){this.open=false;},showModal(){this.open=true;},textContent:""};
  return a;
 }
 const document={getElementById(id){if(!nodes.has(id))nodes.set(id,node(id));return nodes.get(id);},createElement:tag=>node(tag)};
 const entry={id:"synthetic",no:1,title:"Synthetic task",project:"Office",projectId:"",createdAt:Date.now(),endedAt:Date.now(),status:"done",people:[{id:"st-a",name:"A"}]};
 const row={id:"st-a",name:"A",role:"QA",projectId:"",roi:140,rankable:true,reviewed:1,accepted:1,value:600,cost:250,net:350,hours:15,pending:0,utilization:{periodDays:30,workDays:20,activeWorkDays:12,weekendDays:2,percent:60}};
 const context=vm.createContext({document,setupDialog(){},BossPanel:{api:async(path,body)=>{api.push([path,body]);return path==="/journal/tasks"?{days:7,entries:[entry]}:body.summary?{ranking:[row]}:{days:7,ranking:[row],entries:[{...entry,reviews:[],revision:0,tokens:10}]};}},Option:class{constructor(text,value){this.text=text;this.value=value;}},
 errorText:e=>e.message,LAYOUT:{boss:{x:1200,deskBottom:352},bossDeskProps:{journal:{x:1287,y:204,w:63,h:32}}},setInterval:()=>1,clearInterval(){},console});
 const ui=vm.runInContext(script+"\nJournalWindow",context);ui.enable(true);await new Promise(r=>setImmediate(r));
 ui.openJournal();await new Promise(r=>setImmediate(r));assert.equal(nodes.get("journal-dialog").open,true);assert.equal(nodes.get("roi-dialog").open,false);
 assert.equal(api.at(-1)[0],"/journal/tasks");
 const visible=n=>[n.textContent,...n.children.flatMap(visible)].join(" ");
 assert.match(visible(nodes.get("journal-entries")),/Synthetic task/);assert.match(visible(nodes.get("journal-entries")),/Не оценена/);assert.doesNotMatch(visible(nodes.get("journal-entries")),/ROI|токен|загрузка/i);
 ui.openRanking();await new Promise(r=>setImmediate(r));assert.equal(nodes.get("journal-dialog").open,false);assert.equal(nodes.get("roi-dialog").open,true);assert.equal(api.at(-1)[0],"/journal");
 assert.match(visible(nodes.get("journal-ranking")),/140%/);
 assert.match(visible(nodes.get("journal-ranking")),/Загрузка \(30 дней\)/);
 assert.match(visible(nodes.get("journal-ranking")),/60% · 12\/20 раб\. дн\. · \+2 вых\./);
 ui.showWorker({id:"st-a"});assert.match(nodes.get("worker-roi").textContent,/ROI 140% · КИ 30 дн\.: 60% · 12\/20/);
 ui.showWorker({id:"missing"});assert.match(nodes.get("worker-roi").textContent,/КИ 30 дн\.: —/);
 assert.equal(ui.label("st-a"),"ROI 140%");assert.equal(nodes.get("roi-assessments-pane").classList.contains("hidden"),true);
 const canvas=new Proxy({}, {get(o,k){if(k==="fillText")return s=>text.push(s);if(k==="moveTo")return (...args)=>notes.push(args);return ()=>{};}});
 ui.draw(canvas,true);assert.equal(ui.hit(1317,220),true);assert.equal(ui.hit(1300,260),false);assert.ok(notes.length>=6);assert.deepEqual(text,["ЗАДАЧИ"]);
});
