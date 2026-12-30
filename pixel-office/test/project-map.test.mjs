import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const source = fs.readFileSync(new URL("../public/js/project-map.js", import.meta.url), "utf8");
const base = { W: 2760, H: 1350 };
function harness() {
  const people = { all: new Map(), isSeen:p=>p.seen===true, status:p=>[p.state,""] };
  const draws=[];
  // Mock only drawing APIs; the production geometry, hit test and draw code are executed.
  const context = vm.createContext({JournalWindow:{enabled:()=>true,metricsLabel:()=>"ROI — · КИ —",tone:()=>"#8c8b9b"},People:people,TaskBoard:{latest:()=>1},LAYOUT:base,
    Scene:{planks:(ctx,x,y,w,h)=>draws.push({floor:{x,y,w,h}}),wall:(ctx,w)=>draws.push({wall:w}),sign:(ctx,x,y,label)=>draws.push({label,x,y}),entrance:(ctx,x,y)=>draws.push({entrance:{x,y}})},
    SPRITES:{draw:(ctx,sprite,x,y)=>draws.push({sprite,x,y})}, ProjectRooms:{spriteUrl:()=>new Promise(()=>{})} });
  vm.runInContext(fs.readFileSync(new URL("../public/js/workstations.js",import.meta.url),"utf8"),context);
  const map=vm.runInContext(source+"\nProjectMap",context);
  const ctx=new Proxy({}, {get(target,key) {
    if(key==="measureText")return s=>({width:s.length*8});
    if(key==="createLinearGradient")return ()=>({addColorStop(){}});
    if(key==="fillText")return (s,x,y)=>draws.push({label:s,x,y});
    return ()=>{};
  }});
  return {map,people,draws,ctx};
}
const project = n => ({id:"project"+n,name:"Project "+n,color:"#26a269"});
const staff = (p,count)=>Array.from({length:count+1},(_,i)=>({id:p.id+"staff"+i,projectId:p.id,projectLead:i===0,staff:true,name:i?"Agent "+i:"Lead",look:"man",state:"idle",shirtColor:"#26a269"}));
test("empty, one and eight rooms form rows on a continuous central corridor",()=>{
  const {map}=harness();
  const empty=map.geometry([],[],base);
  assert.equal(empty.W,base.W); assert.equal(empty.H,base.H);
  const list=Array.from({length:8},(_,i)=>project(i));
  for (let n=1;n<=8;n++){
    const p=list.slice(0,n), all=p.flatMap(r=>staff(r,12));
    const world=map.geometry(p,all,base);
    const total=Math.min(8,Math.ceil((n+1)/2)*2);
    assert.equal(world.W,base.W);assert.equal(world.H,base.H+total/2*1080);
    assert.equal(world.slots.length,total);assert.equal(world.rooms.length,n);
    assert.equal(world.slots.filter(r=>r.available).length,n<8?1:0);
    for(const slot of world.slots){
      assert.equal(slot.w,slot.h);
      if(slot.empty){
        assert.equal(slot.seats.length,0);
        const hit=map.find(slot.x+slot.w/2,slot.y+slot.h/2,world);
        assert.equal(hit,null);
      }
    }
    for(const [i,room] of world.rooms.entries()){
      assert.equal(room.y,base.H+Math.floor(i/2)*1080);
      assert.equal(room.x,i%2?1680:0);
      assert.equal(room.door.x,i%2?1680:1080);
      assert.ok(room.door.y1-room.door.y0>=160);
      assert.equal(map.find(1200,room.y+900,world),null);
      assert.ok(room.y+room.h<=world.H);
      assert.equal(room.seats.length,13);
      assert.equal(room.seats.filter(s=>s.lead).length,1);
      for(const seat of room.seats){
        assert.ok(seat.box.x>=room.x&&seat.box.x+seat.box.w<=room.x+room.w);
        assert.ok(seat.box.y>=room.y&&seat.box.y+seat.box.h<=room.y+room.h);
      }
    }

  }
  assert.equal(base.W,2760);assert.equal(base.H,1350);
});
test("rooms and desks are independently clickable; project agents are not duplicated",()=>{
  const {map,people}=harness(),p=project(1),q=project(2);
  for(const a of [...staff(p,5),...staff(q,2)])people.all.set(a.id,a);
  map.sync([p,q]);
  const world=map.world();assert.equal(world.rooms[0].seats.length,6);
  assert.equal(world.rooms[1].seats.length,3);
  assert.equal(map.find(140,200,world),null);
  for(const r of world.rooms){
    assert.equal(map.find(r.header.x+5,r.header.y+5,world).project,r.id);
    for(const s of r.seats)assert.equal(map.find(s.x,s.y,world).person,s.person.id);
    assert.equal(map.focus(r.id).x,r.x);
  }
});
test("temporary agents occupy the project's lobby and rendering keeps real room names and status",()=>{
  const {map,people,draws,ctx}=harness(),p=project(1);
  for(const a of staff(p,3))people.all.set(a.id,a);
  for(let i=0;i<10;i++)people.all.set("temp"+i,{id:"temp"+i,projectId:p.id,name:"Temp "+i,staff:false,state:"working",shirtColor:"#26a269"});
  map.sync([p]);
  const world=map.world(),room=world.rooms[0];
  assert.equal(room.temporaryCount,10); assert.equal(room.lobby.length,8);
  for(const s of room.lobby)assert.equal(map.find(s.x,s.y,world).person,s.person.id);
  map.draw(ctx,100,world);
  assert.ok(draws.some(d=>d.label===p.name));
  assert.ok(draws.some(d=>d.label==="ROI — · КИ —"));
  assert.ok(draws.some(d=>d.sprite==="desk_manager"));
  assert.ok(draws.some(d=>d.sprite==="desk_general"));
  assert.ok(draws.some(d=>d.label==="РУКОВОДИТЕЛЬ"));
  assert.ok(draws.some(d=>d.label==="Коридор"));
  assert.ok(draws.some(d=>d.label==="Свободная комната"));
  assert.ok(draws.some(d=>d.label==="Создайте проект у PM в общем офисе"));
  assert.equal(draws.find(d=>d.floor).floor.w,base.W);
  assert.ok(draws.some(d=>d.floor?.y===base.H));
  assert.ok(draws.some(d=>d.entrance?.y===world.H));
  const side=draws.filter(d=>d.wall?.x===room.door.x).map(d=>d.wall);
  assert.equal(side.length,2);
  assert.equal(side[0].y1,room.door.y0);
  assert.equal(side[1].y0,room.door.y1);
  assert.equal(draws.filter(d=>d.sprite?.startsWith("desk_")).length,4);
  assert.ok(draws.some(d=>d.label?.includes("+2")));
});

test("zoomed map draws only visible rows and the single relocated entrance",()=>{
  const {map,draws,ctx}=harness();
  const projects=Array.from({length:5},(_,i)=>project(i));
  const world=map.geometry(projects,projects.flatMap(p=>staff(p,1)),base);
  map.draw(ctx,0,world,null,{y:base.H+1081,h:600});
  assert.deepEqual(draws.filter(d=>d.floor).map(d=>d.floor.y),[base.H+1080]);
  assert.ok(!draws.some(d=>d.entrance));
  assert.ok(!draws.some(d=>d.label===projects[0].name));
  assert.ok(draws.some(d=>d.label===projects[2].name));
});

test("removing rooms compacts the map and never resurrects deleted project workers",()=>{
  const {map,people}=harness(),p=project(1),q=project(2),r=project(3);
  for(const a of [...staff(p,2),...staff(q,2),...staff(r,2)])people.all.set(a.id,a);
  map.sync([p,q,r]);assert.equal(map.world().slots.length,4);assert.equal(map.world().H,3510);
  // Even if a stale browser person record exists, missing projects are never drawn.
  map.sync([q]);const world=map.world();assert.equal(world.rooms.length,1);assert.equal(world.rooms[0].id,q.id);
  assert.equal(world.rooms[0].seats.length,3);assert.equal(world.slots.length,2);assert.equal(world.H,2430);
  assert.equal(map.focus(p.id),null);assert.equal(map.focus(r.id),null);
  map.sync([]);assert.equal(map.world().H,base.H);assert.equal(map.world().slots.length,0);
});

test("project desk equipment follows a live role edit while seat geometry stays unchanged",()=>{
 const {map,people,draws,ctx}=harness(),p=project(1),[lead,member]=staff(p,1);member.role="DevOps";
 people.all.set(lead.id,lead);people.all.set(member.id,member);map.sync([p]);
 let room=map.world().rooms[0],seat=room.seats.find(s=>s.person.id===member.id);const at=[seat.x,seat.y];
 map.draw(ctx,100,map.world());assert.ok(draws.some(d=>d.sprite==="desk_devops"&&d.x===at[0]&&d.y===at[1]));
 member.role="QA";draws.length=0;map.draw(ctx,100,map.world());
 assert.ok(draws.some(d=>d.sprite==="desk_qa"&&d.x===at[0]&&d.y===at[1]));
 assert.ok(!draws.some(d=>d.sprite==="desk_devops"));
});


test("project room depicts an internal specialist handoff to the actual recipient, then returns",()=>{
 const {map,people,draws,ctx}=harness(),p=project(1),[lead,qa]=staff(p,1);
 lead.no=qa.no=25;lead.state="working";qa.state="completed";qa.reportTo={kind:"colleague",id:lead.id,name:lead.name};
 people.all.set(lead.id,lead);people.all.set(qa.id,qa);map.sync([p]);
 assert.equal(map.startDelivery(qa,100),true);
 assert.equal(map.deliveryMotion(),2);
 map.draw(ctx,400,map.world());
 assert.ok(draws.some(d=>d.label==="К Lead"));
 assert.ok(draws.some(d=>d.sprite==="walk_front"));
 map.updateDeliveries(20000);
 assert.equal(map.deliveryMotion(),0);
 draws.length=0;map.draw(ctx,20000,map.world());assert.ok(!draws.some(d=>d.label==="К Lead"));
 assert.equal(map.startDelivery({...qa,reportTo:{kind:"owner",id:"boss",name:"Шеф"}},21000),false);
});
