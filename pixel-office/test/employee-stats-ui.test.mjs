import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const script=fs.readFileSync(new URL("../public/js/employee-stats.js",import.meta.url),"utf8");
test("employee card auto-loads only selected person, includes all recorded tasks, has a filtered/paginated history and rejects stale responses",async()=>{
 const node=(tag)=>({tag,children:[],textContent:"",value:"",onclick:null,parent:null,
   append(...children){for(const c of children){c.parent=this;this.children.push(c);}},prepend(c){c.parent=this;this.children.unshift(c);},
   replaceChildren(...children){this.children=[];this.append(...children);},
   remove(){if(this.parent)this.parent.children=this.parent.children.filter(c=>c!==this);},setAttribute(){},scrollIntoView(){},
   querySelector(selector){return all(this).find(n=>("." + n.className)===selector);}});
 const all=n=>[n,...n.children.flatMap(all)],visible=n=>all(n).map(x=>x.textContent).join(" ");
 const host=node("worker-body"),second=node("secretary-body"),calls=[],pending=[];
 const stats=id=>({person:{id},weekly:{roi:140,pending:1,reviewed:1,total:2},allTime:{roi:12,pending:1,reviewed:2,total:3,done:23,unsuccessful:1,active:1,accepted:1,hours:15,net:250},utilization:{percent:60,activeWorkDays:12,workDays:20,weekendDays:2},entries:Array.from({length:25},(_,i)=>({id:String(i),no:i+1,title:id+" task "+(i+1),status:i<23?"done":i===23?"failed":"running",project:"Office",createdAt:Date.now(),endedAt:Date.now(),tokens:7,review:{decision:"accepted",baselineHours:7,reviewHours:1,hourlyRate:20,aiCost:2}}))});
 let enabled=true;
 const context=vm.createContext({document:{getElementById:()=>({querySelector:()=>host}),createElement:node},
   Option:class{constructor(t,v){this.textContent=t;this.value=v;this.children=[];}},
   BossPanel:{isEnabled:()=>enabled,api:(route,body)=>{calls.push([route,body.person]);return new Promise(resolve=>pending.push(()=>resolve(stats(body.person))));}},
   JournalWindow:{metricsLabel:()=> "ROI 140% · КИ 60%"},errorText:e=>e.message});
 const ui=vm.runInContext(script+"\nEmployeeStats",context);
 ui.show({id:"st-a"});ui.show({id:"st-b"},second);
 pending[0]();await new Promise(r=>setImmediate(r));assert.equal(host.children.length,0);
 pending[1]();await new Promise(r=>setImmediate(r));
 assert.deepEqual(calls,[["/journal/person","st-a"],["/journal/person","st-b"]]);
 assert.match(visible(second),/ROI · 7 дней 140%\*/);assert.match(visible(second),/КИ · 30 дней 60%/);
 assert.match(visible(second),/st-b task 20/);assert.doesNotMatch(visible(second),/st-a task/);
 all(second).find(n=>n.textContent==="Показать ещё").onclick();assert.match(visible(second),/st-b task 25/);
 const select=all(second).find(n=>n.tag==="select");select.value="done";select.onchange();
 assert.match(visible(second),/История задач · 23/);assert.doesNotMatch(visible(second),/st-b task 25/);
 assert.equal(ui.label("st-b"),"ROI 140% · КИ 60%");
 ui.clear();assert.equal(second.children.length,0);
 enabled=false;ui.show({id:"st-a"});assert.equal(calls.length,2);
});
