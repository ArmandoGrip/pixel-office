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
 assert.match(nodes.get("secretary-tab-notes")["aria-label"],/127/);
 assert.equal(ui.hit(1100,206),true);
 count=0;await callback();assert.deepEqual(render(),["ЗАПИСКИ","ШЕФУ"]);assert.equal(ui.hit(1100,206),false);
});

test("the actual draft panel shows full preview, requires confirmation, and disables a revoked board",async()=>{
 const nodes=new Map(),calls=[];let confirmed=false,allow=true,stage="pending";
 const node=()=>({children:[],textContent:"",className:"",classList:{toggle(){}},setAttribute(){},addEventListener(){},open:false,close(){this.open=false;},showModal(){this.open=true;},append(...a){this.children.push(...a);},replaceChildren(...a){this.children=a;}});
 const doc={getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);},createElement:()=>node()};
 const data=()=>({config:{boardIds:allow?["100"]:[]},drafts:[{id:"draft1",action:"create",state:stage,board:{id:"100",name:"Team"},name:"Sample",description:"Full description",assignees:[{id:"2",name:"One"}],status:"backlog",priority:"high",due:"2026-12-30",tags:["sprint#1"],created:1}]});
 const api=async(route,body)=>{calls.push([route,body]);if(route==="/secretary/writes")return data();if(route.endsWith("/approve")){stage="done";return {state:stage};}return {configured:true,health:"ok",noteIds:[],unread:0,notes:[],config:{boardIds:[],ownerFieldIds:[]}};};
 const ui=vm.runInContext(source+"\nSecretaryWindow",vm.createContext({document:doc,window:{confirm:()=>confirmed},console,setupDialog(){},BossPanel:{api},People:{all:new Map()},localStorage:{getItem:()=>null,setItem(){}},setInterval:()=>1,clearInterval(){}}));
 ui.enable(true);await new Promise(r=>setImmediate(r));nodes.get("secretary-dialog").open=true;nodes.get("secretary-tab-drafts").onclick();await new Promise(r=>setImmediate(r));
 const flatten=n=>[n,...n.children.flatMap(flatten)];const buttons=()=>flatten(nodes.get("secretary-drafts"));
 assert.ok(buttons().some(n=>n.textContent==="Full description"));assert.ok(buttons().some(n=>n.textContent.includes("One (2)")));
 await buttons().find(n=>n.textContent==="Подтвердить").onclick();assert.equal(calls.filter(x=>x[0].endsWith("/approve")).length,0);
 allow=false;await nodes.get("secretary-drafts-refresh").onclick();assert.equal(buttons().find(n=>n.textContent==="Подтвердить").disabled,true);
 allow=true;await nodes.get("secretary-drafts-refresh").onclick();confirmed=true;await buttons().find(n=>n.textContent==="Подтвердить").onclick();
 assert.equal(calls.filter(x=>x[0].endsWith("/approve")).length,1);assert.equal(calls.find(x=>x[0].endsWith("/approve"))[1].confirmed,true);
 assert.ok(buttons().some(n=>n.textContent==="Состояние: Выполнено"));
});

test("the secretary character opens the workspace, boss notes expose only notes, and chat remains reachable",async()=>{
 const nodes=new Map(),people=new Map(),opened=[];
 const node=()=>{const classes=new Set();return {classList:{toggle(k,v){if(v)classes.add(k);else classes.delete(k);},contains:k=>classes.has(k)},setAttribute(){},addEventListener(){},open:false,close(){this.open=false;},showModal(){this.open=true;},textContent:"",replaceChildren(){}};};
 const doc={getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);}};
 const data={configured:true,health:"ok",noteIds:[],unread:0,config:{boardIds:["100"],ownerFieldIds:[],morning:"09:00",evening:"18:00"}};
 const ui=vm.runInContext(source+"\nSecretaryWindow",vm.createContext({document:doc,console,setupDialog(){},BossPanel:{api:async()=>data},People:{all:people},WorkerWindow:{open:p=>opened.push(p.id)},localStorage:{getItem:()=>null,setItem(){}},setInterval:()=>1,clearInterval(){}}));
 const p={id:"st-secretary",staff:true,role:"Секретарь"};people.set(p.id,p);
 ui.enable(true);await new Promise(r=>setImmediate(r));ui.openNotes();
 assert.equal(nodes.get("secretary-tabs").classList.contains("hidden"),true);
 nodes.get("secretary-tab-settings").onclick();
 assert.equal(nodes.get("secretary-settings-pane").classList.contains("hidden"),true);
 assert.equal(ui.openFor(p),true);
 assert.equal(nodes.get("secretary-tabs").classList.contains("hidden"),false);
 assert.equal(nodes.get("secretary-chat").classList.contains("hidden"),false);
 nodes.get("secretary-chat").onclick();assert.deepEqual(opened,["st-secretary"]);
});

test("the mark-read button precedes the notes list and marks only unread notes",async()=>{
 const html=fs.readFileSync(new URL("../public/index.html",import.meta.url),"utf8");
 const pane=html.match(/<section id="secretary-notes-pane">([\s\S]*?)<\/section>/)?.[1];
 assert.ok(pane);
 assert.match(pane,/^\s*<button id="secretary-read"[^>]*type="button" disabled>/);
 assert.ok(pane.indexOf('id="secretary-read"')<pane.indexOf('id="secretary-notes"'));
 const nodes=new Map(),calls=[];
 const node=()=>({children:[],classList:{toggle(){}},setAttribute(){},addEventListener(){},showModal(){this.open=true;},replaceChildren(...a){this.children=a;},append(...a){this.children.push(...a);}});
 const doc={getElementById(id){if(!nodes.has(id))nodes.set(id,node());return nodes.get(id);},createElement:node};
 let notes=Array.from({length:40},(_,i)=>({id:"note"+i,title:"Example "+i,detail:"",at:1,read:i%2===0}));
 const state=()=>({configured:true,health:"ok",notes:notes.map(n=>({...n})),unread:notes.filter(n=>!n.read).length,noteIds:notes.filter(n=>!n.read).map(n=>n.id)});
 const api=async(route,body)=>{if(route==="/secretary/read"){calls.push([...body.ids]);notes=notes.map(n=>({...n,read:n.read||body.ids.includes(n.id)}));}return state();};
 const ui=vm.runInContext(source+"\nSecretaryWindow",vm.createContext({document:doc,console,setupDialog(){},BossPanel:{api},People:{all:new Map()},localStorage:{getItem:()=>null,setItem(){}},setInterval:()=>1,clearInterval(){}}));
 ui.enable(true);await new Promise(r=>setImmediate(r));ui.openNotes();await new Promise(r=>setImmediate(r));
 assert.equal(nodes.get("secretary-notes").children.length,40);
 assert.equal(nodes.get("secretary-read").disabled,false);
 await nodes.get("secretary-read").onclick();
 assert.deepEqual(calls, [Array.from({length:20},(_,i)=>"note"+(i*2+1))]);
 assert.equal(nodes.get("secretary-notes").children.length,40);
 assert.equal(nodes.get("secretary-read").disabled,true);
});
