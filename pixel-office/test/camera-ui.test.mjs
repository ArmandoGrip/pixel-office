import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

// Run the actual browser entry point, with a viewport, pointer capture, RAF,
// canvas API and non-camera office services mocked. No real API credentials.
function harness(storage=new Map()){
  let now=0,modal=false,created=0,full=0,journal=0,ranking=0,notes=0,cabinets=0,archivist=0;let layout,officeRef;
  const events=new Map(),frames=[],elements=new Map(),transforms=[];
  const noop=()=>{};
  function target(id){
    const listeners=new Map(),classes=new Set(),captured=new Set();
    const ctx=new Proxy({}, {get(o,k){
      if(k==="setTransform")return (...args)=>{if(id==="stage")transforms.push(args);};
      if(k==="createLinearGradient")return ()=>({addColorStop:noop});
      if(k==="measureText")return s=>({width:s.length*8});
      return noop;
    }});
    const attributes=new Map();
    return {id,width:id==="minimap"?184:1920,height:id==="minimap"?114:1080,
      textContent:"",style:{},classList:{contains:c=>classes.has(c),add:c=>classes.add(c),remove:c=>classes.delete(c),toggle(c,b){if(b??!classes.has(c))classes.add(c);else classes.delete(c);}},
      getContext:()=>ctx,getBoundingClientRect:()=>id==="minimap"?{left:600,top:520,width:184,height:114}:{left:0,top:50,width:800,height:600},
      addEventListener:(type,fn)=>listeners.set(type,fn),setPointerCapture:i=>captured.add(i),hasPointerCapture:i=>captured.has(i),releasePointerCapture:i=>captured.delete(i),
      setAttribute:(k,v)=>attributes.set(k,v),getAttribute:k=>attributes.get(k),emit(type,p={}){const ev={type,button:0,pointerId:1,pointerType:"mouse",target:{closest:()=>null},preventDefault(){this.prevented=true;},...p};listeners.get(type)?.(ev);return ev;}
    };
  }
  const doc={getElementById(id){if(!elements.has(id))elements.set(id,target(id));return elements.get(id);},querySelector:()=>modal?{}:null,
    addEventListener:noop,fullscreenEnabled:true,fullscreenElement:null,
    documentElement:{requestFullscreen:async()=>{doc.fullscreenElement={};full++;}},exitFullscreen:async()=>{doc.fullscreenElement=null;}};
  const win={devicePixelRatio:2,addEventListener:(type,fn)=>events.set(type,fn)};
  const stage=doc.getElementById("stage"),mini=doc.getElementById("minimap");
  class Scene{setScale(){}draw(){}hitBoard(){return false;}hitArchive(){return null;}hitReports(){return false;}hitAward(x,y){return Math.abs(x-layout.award.x)<33&&y>=40&&y<=141;}
    static planks(){}static wall(){}static sign(){}static entrance(){}}
  class Office{workers=new Map();constructor(){officeRef=this;}update(){}draw(){}motion(){return 0;}freeOffice(){return false;}}
  const people={all:new Map(),unread:()=>0,isSeen:()=>true,status:p=>[p.state,""]};
  const context=vm.createContext({window:win,document:doc,console,
    performance:{now:()=>now},requestAnimationFrame:fn=>frames.push(fn),
    Office,Scene,People:people,TaskBoard:{latest:()=>1},
    localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},
    ProjectArchiveWindow:{enable:noop,revision:()=>0,draw:noop,hit:(x,y)=>{const i=layout.cabinetSlots.findIndex(c=>Math.abs(x-c.x)<c.w/2&&y>=c.bottom-c.h&&y<=c.bottom);return i<0?null:i;},select:()=>cabinets++,open:()=>archivist++},
    SecretaryWindow:{hit:(x,y)=>x>=layout.bossDeskProps.notes.x&&x<=layout.bossDeskProps.notes.x+60&&y>=207&&y<=236,revision:()=>0,open:()=>notes++},JournalWindow:{enabled:()=>true,hit:(x,y)=>x>=layout.bossDeskProps.journal.x&&x<=layout.bossDeskProps.journal.x+63&&y>=204&&y<=236,revision:()=>0,openJournal:()=>journal++,openRanking:()=>ranking++},Boss:{hitTest:()=>false},BossPanel:{isEnabled:()=>true},
    WorkerWindow:{onRead:noop},ProjectRooms:{onMapFocus:noop,create:()=>created++,spriteUrl:()=>new Promise(()=>{})},
    SPRITES:{load:()=>Promise.resolve(),setScale:noop,draw:noop},EventSource:class{}});
  for(const name of ["floor","workstations","project-map","camera","main"]){
    if(name==="main")vm.runInContext('ProjectMap.sync([{id:"p",name:"Demo",color:"#407bc0"}])',context);
    vm.runInContext(fs.readFileSync(new URL("../public/js/"+name+".js",import.meta.url),"utf8"),context);
    if(name==="floor")layout=vm.runInContext("LAYOUT",context);
  }
  function tick(dt=100){now+=dt;const fn=frames.shift();assert.ok(fn);fn(now);}
  function transform(){return transforms.findLast(t=>t[0]!==1||t[3]!==1);}
  function key(type,code){const ev={code,target:{closest:()=>null},preventDefault(){this.prevented=true;}};events.get(type)?.(ev);return ev;}
  return {stage,mini,doc,tick,transform,key,created:()=>created,fullscreen:()=>full,setModal:m=>modal=m,journal:()=>journal,ranking:()=>ranking,notes:()=>notes,cabinets:()=>cabinets,archivist:()=>archivist,layout,seatArchivist:()=>{const desk=layout.staffDesks.find(d=>d.roleSlot==="archivist");officeRef.workers.set("st-archivist",{id:"st-archivist",desk,hitBounds:()=>({x:desk.x-50,y:desk.y-100,w:100,h:110}),hitTest:(x,y)=>Math.abs(x-desk.x)<=50&&y>desk.y-100&&y<=desk.y+10});},world:()=>vm.runInContext("ProjectMap.world()",context)};
}
test("entry point uses viewport-sized backing buffer and scrolls, zooms and opens an empty room",async()=>{
  const h=harness();await Promise.resolve();await Promise.resolve();h.tick();
  assert.equal(h.stage.width,1600);assert.equal(h.stage.height,1200);
  const a=h.transform();assert.equal(a[0],a[3]);
  assert.equal(h.key("keydown","ArrowDown").prevented,true);h.tick();h.tick();
  h.key("keyup","ArrowDown");const b=h.transform();assert.ok(b[5]<a[5]);
  // Mouse at the bottom of the viewport causes continuous scrolling.
  h.stage.emit("pointermove",{clientX:400,clientY:645});h.tick();assert.ok(h.transform()[5]<b[5]);
  h.stage.emit("pointerleave");
  const z=h.transform()[0];h.stage.emit("wheel",{clientX:400,clientY:350,deltaY:-100,deltaMode:0});
  h.tick();assert.ok(h.transform()[0]>z);
  // Click minimap near the centre of the empty right-hand room.
  const world=h.world(),room=world.slots.find(r=>r.available),cx=room.x+room.w/2,cy=room.y+room.h/2;
  const k=Math.min(176/world.W,106/world.H),mx=(184-world.W*k)/2,my=(114-world.H*k)/2;
  h.mini.emit("pointerdown",{clientX:600+mx+cx*k,clientY:520+my+cy*k});h.tick();
  const t=h.transform(),sx=(cx*t[0]+t[4])/2,sy=(cy*t[3]+t[5])/2+50;
  h.stage.emit("pointerdown",{clientX:sx,clientY:sy});
  h.stage.emit("pointerup",{clientX:sx,clientY:sy});
  h.stage.emit("click",{clientX:sx,clientY:sy});assert.equal(h.created(),1);
  // A drag is not an accidental project creation.
  h.stage.emit("pointerdown",{clientX:sx,clientY:sy});
  h.stage.emit("pointermove",{clientX:sx-20,clientY:sy-20});
  h.stage.emit("pointerup",{clientX:sx-20,clientY:sy-20});
  h.stage.emit("click",{clientX:sx-20,clientY:sy-20});assert.equal(h.created(),1);
  h.setModal(true);assert.equal(h.key("keydown","ArrowDown").prevented,undefined);
  await h.doc.getElementById("fullscreen-toggle").onclick();assert.equal(h.fullscreen(),1);
});

test("minimap panel can be hidden and restored, and its visibility survives reload",async()=>{
  const storage=new Map(),h=harness(storage);
  await Promise.resolve();await Promise.resolve();h.tick();
  const panel=h.doc.getElementById("map-controls"),toggle=h.doc.getElementById("map-toggle");
  assert.equal(panel.classList.contains("hidden"),false);
  assert.equal(toggle.getAttribute("aria-pressed"),"true");
  h.doc.getElementById("map-hide").onclick();
  assert.equal(panel.classList.contains("hidden"),true);
  assert.equal(toggle.getAttribute("aria-pressed"),"false");
  assert.equal(storage.get("pixel-office:minimap-visible"),"false");
  // Camera movement still works when the minimap panel is gone.
  const before=h.transform();h.key("keydown","ArrowDown");h.tick();h.key("keyup","ArrowDown");
  assert.ok(h.transform()[5]<before[5]);
  const reload=harness(storage);
  await Promise.resolve();await Promise.resolve();reload.tick();
  assert.equal(reload.doc.getElementById("map-controls").classList.contains("hidden"),true);
  reload.doc.getElementById("map-toggle").onclick();
  assert.equal(reload.doc.getElementById("map-controls").classList.contains("hidden"),false);
  assert.equal(storage.get("pixel-office:minimap-visible"),"true");
  const restored=harness(storage);
  assert.equal(restored.doc.getElementById("map-controls").classList.contains("hidden"),false);
});

test("clicking the actual boss desk journal or existing award opens the correct window",async()=>{
 const h=harness();await Promise.resolve();await Promise.resolve();h.tick();
 for(const [x,y] of [[h.layout.bossDeskProps.journal.x+30,220],[h.layout.award.x,80],[h.layout.bossDeskProps.notes.x+30,222]]){
   const t=h.transform(),sx=(x*t[0]+t[4])/2,sy=(y*t[3]+t[5])/2+50;
   h.stage.emit("pointerdown",{clientX:sx,clientY:sy});h.stage.emit("pointerup",{clientX:sx,clientY:sy});h.stage.emit("click",{clientX:sx,clientY:sy});
 }
 assert.equal(h.journal(),1);assert.equal(h.ranking(),1);assert.equal(h.notes(),1);
});

test("map clicks the archive cabinet and the archivist opens the owner cabinet manager",async()=>{
 const h=harness();await Promise.resolve();await Promise.resolve();h.tick();h.seatArchivist();
 const world=h.world(),k=Math.min(176/world.W,106/world.H),mx=(184-world.W*k)/2,my=(114-world.H*k)/2;
 const slot=h.layout.cabinetSlots[0],desk=h.layout.staffDesks.find(d=>d.roleSlot==="archivist");
 for(const [x,y] of [[slot.x,slot.bottom-60],[desk.x,desk.y-20]]){
   h.mini.emit("pointerdown",{clientX:600+mx+x*k,clientY:520+my+y*k});h.tick();
   const t=h.transform(),sx=(x*t[0]+t[4])/2,sy=(y*t[3]+t[5])/2+50;
   h.stage.emit("pointerdown",{clientX:sx,clientY:sy});h.stage.emit("pointerup",{clientX:sx,clientY:sy});h.stage.emit("click",{clientX:sx,clientY:sy});
 }
 assert.equal(h.cabinets(),1);assert.equal(h.archivist(),1);
});
