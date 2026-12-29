import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const source=fs.readFileSync(new URL("../public/js/projects.js",import.meta.url),"utf8");
test("room removal is explicit, typed confirmation, cancel and successful map update",async()=>{
  const elements=new Map(),apiCalls=[],syncs=[],people=new Map(),listeners=new Map();
  function element(id){
    const cls=new Set(id==="project-view"?["hidden"]:[]),events=new Map();
    return {id,value:"",disabled:false,open:false,children:[],dataset:{},classList:{contains:x=>cls.has(x),add:x=>cls.add(x),remove:x=>cls.delete(x),toggle(x,b){if(b??!cls.has(x))cls.add(x);else cls.delete(x);}},
      replaceChildren(...v){this.children=v;},append(...v){this.children.push(...v);},addEventListener:(k,fn)=>events.set(k,fn),
      emit(k,ev={preventDefault(){}}){return events.get(k)?.(ev);},querySelectorAll:()=>[],reset(){if(id==="project-remove-form")elements.get("project-remove-name").value="";},showModal(){this.open=true;},close(){this.open=false;}};
  }
  const doc={getElementById(id){if(!elements.has(id))elements.set(id,element(id));return elements.get(id);},createElement:tag=>element(tag)};
  const context=vm.createContext({document:doc,window:{addEventListener:(k,f)=>listeners.set(k,f)},People:{all:people,status:()=>["Свободен",""],isSeen:()=>true},
    BossPanel:{api:async(path,body)=>{apiCalls.push({path,body});return {ok:true};}},TaskBoard:{latest:()=>1},ProjectMap:{sync:p=>syncs.push(p)},setupDialog:()=>{},
    Option:class{constructor(text,value){this.text=text;this.value=value;}},WorkerWindow:{open(){}},errorText:e=>e.message,
    fetch:()=>new Promise(()=>{}),requestAnimationFrame:()=>{},console});
  vm.runInContext(fs.readFileSync(new URL("../public/js/workstations.js",import.meta.url),"utf8"),context);
  const ui=vm.runInContext(source+"\nProjectRooms",context);
  ui.snapshot({tasks:true,projects:[{id:"alpha",name:"Alpha",color:"#123456"},{id:"beta",name:"Beta",color:"#234567"}]});
  ui.show("alpha");
  people.set("st-old",{staff:true,projectId:"alpha",id:"st-old",name:"Old"});
  elements.get("project-remove").onclick();
  const confirm=elements.get("project-remove-confirm"),name=elements.get("project-remove-name"),form=elements.get("project-remove-form"),dialog=elements.get("project-remove-dialog");
  assert.equal(dialog.open,true);assert.equal(confirm.disabled,true);
  name.value="wrong";name.emit("input");assert.equal(confirm.disabled,true);
  await form.emit("submit");assert.equal(apiCalls.length,0);
  elements.get("project-remove-cancel").onclick();assert.equal(dialog.open,false);assert.equal(apiCalls.length,0);
  elements.get("project-remove").onclick();name.value="Alpha";name.emit("input");assert.equal(confirm.disabled,false);
  await form.emit("submit");assert.equal(apiCalls.length,1);assert.equal(apiCalls[0].path,"/project/remove");assert.equal(apiCalls[0].body.confirmedName,"Alpha");
  assert.equal(dialog.open,false);assert.ok(!people.has("st-old"));assert.equal(syncs.at(-1).length,1);assert.equal(syncs.at(-1)[0].id,"beta");
  assert.equal(elements.get("stage").classList.contains("hidden"),false);
});
