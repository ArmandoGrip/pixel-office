import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

test("archivist window creates a private cabinet, requires explicit confirmation, and opens the correct file cabinet",async()=>{
  const elements=new Map(),calls=[],opened=[],drawn=[],projects=[{id:"p1",name:"Alpha"}],records=[];
  const node=(tag)=>({tag,children:[],textContent:"",value:"",disabled:false,open:false,classList:{toggle(){}},
    append(...children){this.children.push(...children);},replaceChildren(...children){this.children=children;},setAttribute(){},
    showModal(){this.open=true;},close(){this.open=false;}});
  const $=id=>{if(!elements.has(id))elements.set(id,node(id));return elements.get(id);};
  let approved=false,auth=true;
  const context=vm.createContext({
    document:{getElementById:$,createElement:node},setupDialog(){},Option:class{constructor(text,value){this.textContent=text;this.value=value;}},
    BossPanel:{isEnabled:()=>auth,api:async(endpoint,body)=>{
      calls.push({endpoint,body:structuredClone(body)});
      if(endpoint.endsWith("/create"))records.push({id:"cab"+(records.length+1),name:body.name,projectId:null});
      if(endpoint.endsWith("/link")){const c=records.find(c=>c.id===body.id);Object.assign(c,{projectId:body.projectId,project:body.confirmedName,linked:true});}
      return {cabinets:structuredClone(records),projects};
    }},
    confirm(){return approved;},errorText:e=>e.message,
    ArchiveWindow:{openCabinet:c=>opened.push(c.id),open(){}},
    LAYOUT:{cabinetSlots:[{x:100,bottom:250,w:100,h:200},{x:240,bottom:250,w:100,h:200}]},
    Scene:{sign(ctx,x,y,title){drawn.push(title);}},SPRITES:{draw(){}},
    People:{all:new Map()},WorkerWindow:{open(){}}
  });
  vm.runInContext(fs.readFileSync(new URL("../public/js/project-archive.js",import.meta.url),"utf8"),context);
  const win=vm.runInContext("ProjectArchiveWindow",context);
  win.enable(true);await win.refresh();win.open();await win.refresh();
  $("project-archive-name").value="Alpha";
  await $("project-archive-create").onsubmit({preventDefault(){}});
  assert.equal(records[0].projectId,null);assert.equal(calls.filter(c=>c.endpoint.endsWith("/link")).length,0);
  const link=()=>$("project-archive-cabinets").children[0].children.at(-1),pick=link().children[0];
  assert.equal(pick.value,"p1","exact name is just a suggested selection");
  await link().children[1].onclick();
  assert.equal(records[0].projectId,null);assert.equal(calls.filter(c=>c.endpoint.endsWith("/link")).length,0);
  approved=true;await link().children[1].onclick();
  assert.deepEqual(calls.find(c=>c.endpoint.endsWith("/link")).body,{id:"cab1",projectId:"p1",confirmed:true,confirmedName:"Alpha"});
  const ctx=new Proxy({},{get:()=>()=>{}});win.draw(ctx);assert.deepEqual(drawn,["Alpha","Добавить"]);
  assert.equal(win.hit(100,140),0);win.select(0);assert.deepEqual(opened,["cab1"]);
  assert.equal($("project-archive-dialog").open,false);
  // A full row still preserves each named physical cabinet and the shelf's
  // separate management plaque; third cabinet never requires a top button.
  win.open();await win.refresh();$("project-archive-name").value="Beta";
  await $("project-archive-create").onsubmit({preventDefault(){}});
  drawn.length=0;win.draw(ctx);assert.deepEqual(drawn,["Alpha","Beta","Шкафы +"]);
  assert.equal(win.hit(240,140),1);win.select(1);assert.deepEqual(opened,["cab1","cab2"]);
  assert.equal(win.hit(240,245),-1);win.select(-1);assert.equal($("project-archive-dialog").open,true);
  auth=false;win.enable(false);win.open();assert.equal($("project-archive-dialog").open,false);assert.equal(win.hit(100,140),null);
});
