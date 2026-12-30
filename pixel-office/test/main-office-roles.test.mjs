import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import vm from "node:vm";
import {createTeam} from "../server/team.mjs";
import {GENERAL_SEATS,MAX_TEAM,SECTIONS} from "../server/sections.mjs";
const script=fs.readFileSync(new URL("../public/js/floor.js",import.meta.url),"utf8");
const {layout,seat,routeTo}=vm.runInNewContext(script+"\n({layout:LAYOUT,seat:staffSeatIndex,routeTo:route})");
test("all permanent staff have distinct seats; the secretary retains reception and new roles have their designated shared rooms",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"common-office-roles-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const team=createTeam(path.join(dir,"team.json")),people=team.list().map(m=>({...m,id:"st-"+m.id,staff:true}));
 assert.equal(people.length,MAX_TEAM);assert.equal(layout.staffDesks.length,MAX_TEAM);
 const indices=people.map(p=>seat(p,people));assert.equal(new Set(indices).size,MAX_TEAM);
 assert.equal(seat(people.find(p=>p.id==="st-secretary"),people),layout.secretary);
 assert.equal(indices.filter(i=>!layout.staffDesks[i].section).length,GENERAL_SEATS);
 for(const {id,seats} of SECTIONS)assert.equal(indices.filter(i=>layout.staffDesks[i].section===id).length,seats);
 for(const role of ["st-qa","st-designer","st-support","st-aml"]){
   const person=people.find(p=>p.id===role),d=layout.staffDesks[seat(person,people)];
   const expected=role==="st-qa"||role==="st-designer"?"Разработка":"Support / AML";
   const room=layout.rooms.find(r=>r.name===expected);
   assert.equal(d.roleSlot,role.slice(3));
   assert.ok(d.y>room.y&&d.y<room.y+room.h&&d.x>room.x&&d.x<room.x+room.w);
   assert.equal(seat(person,[...people].reverse()),seat(person,people),"role seat is independent of roster order");
   const start={x:d.x-12,y:d.y+4},goal={x:layout.boss.x,y:396};
   const points=routeTo(start,goal);assert.ok(points.length>1,role+" can reach the boss through real corridors");
   assert.deepEqual({...points.at(-1)},goal);
   assert.ok(routeTo(goal,start).length>1);
 }
 const noSecretary=people.filter(p=>p.id!=="st-secretary");
 const withoutIndices=noSecretary.map(p=>seat(p,noSecretary));assert.equal(new Set(withoutIndices).size,MAX_TEAM-1);
 assert.equal(layout.H,1220);
 const secretary=layout.staffDesks[layout.secretary];
 assert.ok(secretary.y<730 && Math.abs(secretary.x-layout.boss.x)<200);
 assert.equal(layout.reports.x-secretary.x,57);
 assert.equal(layout.reports.bottom-secretary.y,-43);
 assert.ok(routeTo({x:secretary.x-12,y:secretary.y+4},{x:layout.boss.x,y:396}).length>1);
 assert.ok(layout.rooms.find(r=>r.name==="Кухня").w<880);
 assert.ok(layout.rooms.find(r=>r.name==="Зона отдыха").w<880);
 assert.equal(layout.W,2760);
 assert.equal(layout.desks.length,6);
 assert.equal(new Set(layout.desks.map(d=>d.y)).size,2);
 const arch=people.find(p=>p.id==="st-archivist"),desk=layout.staffDesks[seat(arch,people)];
 const archiveRoom=layout.rooms.find(r=>r.name==="Архив проектов");
 assert.ok(arch&&archiveRoom);assert.equal(desk.roleSlot,"archivist");
 assert.ok(desk.x>archiveRoom.x&&desk.x<archiveRoom.x+archiveRoom.w&&desk.y<archiveRoom.y+archiveRoom.h);
 assert.equal(layout.cabinetSlots.length,2);
 assert.ok(layout.cabinetSlots.every(c=>c.x>archiveRoom.x&&c.x<archiveRoom.x+archiveRoom.w));
 const qa=layout.staffDesks.find(d=>d.roleSlot==="qa");
 assert.ok(layout.desks.every(d=>d.y<qa.y));
});

test("the compact plan connects every desk, rest spot and queue point to the entrance and boss",()=>{
 const goals=[...layout.staffDesks,...layout.desks].map(d=>({x:d.x-12,y:d.y+4}));
 goals.push(...layout.restSpots,...layout.queueSlots);
 for(const goal of goals){
   assert.ok(routeTo(layout.door,goal).length>1,"entrance to "+goal.x+","+goal.y);
   assert.ok(routeTo(goal,{x:layout.boss.x,y:396}).length>1 || (goal.x===layout.boss.x&&goal.y===396),"boss from "+goal.x+","+goal.y);
 }
});


test("technical roles sit together on the right, accountant and analyst on the left with private file shelf",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"office-technical-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const people=createTeam(path.join(dir,"team.json")).list().map(m=>({...m,id:"st-"+m.id,staff:true}));
 const desk=id=>layout.staffDesks[seat(people.find(p=>p.id==="st-"+id),people)];
 const sys=desk("sysadmin"),arch=desk("architect"),dev=desk("devops"),security=desk("security"),accountant=desk("accountant"),analyst=desk("analyst");
 assert.ok([sys,arch,dev,security].every(d=>d.x>1300&&d.x<2300));
 assert.ok(accountant.x<270&&analyst.x>270&&analyst.x<540);
 assert.equal(accountant.section,"accounting");assert.equal(analyst.section,undefined);
 const tech=layout.offices.find(o=>o.x===1305);assert.equal(tech.w,990);
 assert.ok(!layout.walls.some(w=>w.x>1300&&w.x<2300&&w.y0===190));
 const files=layout.archives.find(a=>a.section==="accounting");
 assert.ok(files.x+files.w/2<270);assert.ok(layout.furniture.some(f=>f[0]==="bookshelf"&&f[1]===files.x));
 assert.ok(layout.walls.some(w=>w.x===270&&w.y0===190&&w.y1===500));
 for(const d of [sys,arch,dev,security,accountant,analyst])assert.ok(routeTo(layout.door,{x:d.x-12,y:d.y+4}).length>1);
 assert.ok(routeTo({x:sys.x-12,y:sys.y+4},{x:arch.x-12,y:arch.y+4}).every(p=>p.x>1300&&p.x<2300&&p.y<500));
});
