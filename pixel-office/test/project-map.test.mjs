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
  const context = vm.createContext({People:people,TaskBoard:{latest:()=>1},LAYOUT:base,
    SPRITES:{draw:(ctx,sprite,x,y)=>draws.push({sprite,x,y})}, ProjectRooms:{spriteUrl:()=>new Promise(()=>{})} });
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
test("empty, one and eight rooms expand the common canvas without moving the base office",()=>{
  const {map}=harness();
  const empty=map.geometry([],[],base);
  assert.equal(empty.W,base.W); assert.equal(empty.H,base.H);
  const list=Array.from({length:8},(_,i)=>project(i));
  for (let n=1;n<=8;n++){
    const p=list.slice(0,n), all=p.flatMap(r=>staff(r,12));
    const world=map.geometry(p,all,base);
    assert.equal(world.W,base.W+n*1000); assert.equal(world.H,base.H);
    let lastX=base.W;
    for(const room of world.rooms){
      assert.ok(room.x>lastX);lastX=room.x+room.w;
      assert.equal(room.seats.length,13);
      assert.equal(room.seats.filter(s=>s.lead).length,1);
      for(const seat of room.seats){
        assert.ok(seat.box.x>=room.x&&seat.box.x+seat.box.w<=room.x+room.w);
        assert.ok(seat.box.y>=room.y&&seat.box.y+seat.box.h<=room.y+room.h);
      }
    }
    assert.equal(lastX,world.W);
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
  assert.ok(draws.some(d=>d.label==="РУКОВОДИТЕЛЬ"));
  assert.equal(draws.filter(d=>d.sprite==="desk").length,4);
  assert.ok(draws.some(d=>d.label?.includes("+2")));
});
