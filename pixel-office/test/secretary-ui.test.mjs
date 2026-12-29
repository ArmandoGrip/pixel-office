import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const source=fs.readFileSync(new URL("../public/js/secretary.js",import.meta.url),"utf8");
test("secretary carries a note only while idle; completed delivery dedupes; boss desk hit",async()=>{
  const elements=new Map(),storage=new Map(),people=new Map(),paths=[];
  const doc={getElementById(id){if(!elements.has(id))elements.set(id,{classList:{toggle(){}},setAttribute(){},addEventListener(){},open:false,close(){this.open=false;}});return elements.get(id);}};
  const summary={configured:true,health:"ok",noteIds:["note1"],unread:1,config:{boardIds:["123"],ownerFieldIds:[],morning:"09:00",evening:"18:00"}};
  const context=vm.createContext({document:doc,console,setupDialog(){},BossPanel:{api:async()=>summary},People:{all:people},
    localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},setInterval:()=>1,clearInterval(){},LAYOUT:{boss:{x:1200,deskBottom:352},bossDeskProps:{notes:{x:1055,y:207,w:60,h:29}}},Boss:{nod(){paths.push("nod");}}});
  const ui=vm.runInContext(source+"\nSecretaryWindow",context);
  const w={id:"st-secretary",state:"working",seated:()=>true,pathTo:(x,y)=>{paths.push([x,y]);return [{x,y}];},goHome(){this.state="idle";}};
  people.set(w.id,{id:w.id,staff:true,state:"working",role:"Секретарь"});
  const office={workers:new Map([[w.id,w]]),get:id=>office.workers.get(id)};
  assert.equal(ui.hit(1085,220),false);ui.enable(true);await new Promise(r=>setImmediate(r));
  assert.equal(ui.hit(1085,220),true);assert.equal(ui.hit(1085,260),false);ui.tick(office);assert.equal(w.state,"working");
  w.state="idle";people.get(w.id).state="idle";ui.tick(office);assert.equal(w.state,"note_delivery");assert.equal(paths.length,1);
  // A real assignment interrupts the visual delivery. The pending paper can be retried.
  w.state="working";people.get(w.id).state="working";ui.tick(office);assert.equal(paths.length,1);
  w.state="idle";people.get(w.id).state="idle";ui.tick(office);assert.equal(w.state,"note_delivery");assert.equal(paths.length,2);
  ui.arrived(w,100);assert.equal(w.state,"idle");assert.equal(paths.at(-1),"nod");ui.tick(office);
  assert.equal(paths.length,3);assert.ok(storage.get("pixel-office-secretary-delivered").includes("note1"));
});

test("the paper pile displays the exact unread count, and hides the badge at zero",async()=>{
 const nodes=new Map(),storage=new Map();let count=1,callback;
 const doc={getElementById(id){if(!nodes.has(id))nodes.set(id,{classList:{toggle(){}},setAttribute(k,v){this[k]=v;},addEventListener(){},open:false,close(){this.open=false;}});return nodes.get(id);}};
 const context=vm.createContext({document:doc,console,setupDialog(){},BossPanel:{api:async()=>({configured:true,health:"ok",noteIds:[],unread:count})},People:{all:new Map()},
   localStorage:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)},setInterval:fn=>{callback=fn;return 1;},clearInterval(){},
   LAYOUT:{bossDeskProps:{notes:{x:1055,y:207,w:60,h:29}}}});
 const ui=vm.runInContext(source+"\nSecretaryWindow",context);
 const render=()=>{
   const words=[],arcs=[];
   const ctx=new Proxy({}, {get(obj,k){if(k==="fillText")return t=>words.push(t);if(k==="measureText")return t=>({width:t.length*6});if(k==="arc")return (...args)=>arcs.push(args);return ()=>{};}});
   ui.drawDesk(ctx,false);assert.equal(arcs.length,0);return words;
 };
 ui.enable(true);await new Promise(r=>setImmediate(r));
 assert.deepEqual(render(),["ЗАПИСКИ","ШЕФУ","1"]);
 count=127;await callback();assert.deepEqual(render(),["ЗАПИСКИ","ШЕФУ","127"]);
 assert.match(nodes.get("secretary-open")["aria-label"],/127/);
 assert.equal(ui.hit(1100,206),true);
 count=0;await callback();assert.deepEqual(render(),["ЗАПИСКИ","ШЕФУ"]);assert.equal(ui.hit(1100,206),false);
});
