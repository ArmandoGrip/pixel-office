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
test("all permanent staff have distinct seats; the secretary retains reception and new roles have rooms",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"common-office-roles-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const team=createTeam(path.join(dir,"team.json")),people=team.list().map(m=>({...m,id:"st-"+m.id,staff:true}));
 assert.equal(people.length,MAX_TEAM);assert.equal(layout.staffDesks.length,MAX_TEAM);
 const indices=people.map(p=>seat(p,people));assert.equal(new Set(indices).size,MAX_TEAM);
 assert.equal(seat(people.find(p=>p.id==="st-secretary"),people),layout.secretary);
 assert.equal(indices.filter(i=>!layout.staffDesks[i].section).length,GENERAL_SEATS);
 for(const {id,seats} of SECTIONS)assert.equal(indices.filter(i=>layout.staffDesks[i].section===id).length,seats);
 for(const role of ["st-qa","st-designer","st-support","st-aml"]){
   const person=people.find(p=>p.id===role),d=layout.staffDesks[seat(person,people)];
   assert.ok(d.y>layout.commonWing.officesTop&&d.y<layout.H);
   assert.ok(layout.rooms.some(r=>r.y===layout.commonWing.officesTop&&d.x>r.x&&d.x<r.x+r.w));
   const start={x:d.x-12,y:d.y+4},goal={x:1200,y:396};
   const points=routeTo(start,goal);assert.ok(points.length>1,role+" can reach the boss through real corridors");
   assert.deepEqual({...points.at(-1)},goal);
   assert.ok(routeTo(goal,start).length>1);
 }
 const noSecretary=people.filter(p=>p.id!=="st-secretary");
 const withoutIndices=noSecretary.map(p=>seat(p,noSecretary));assert.equal(new Set(withoutIndices).size,MAX_TEAM-1);
 assert.ok(layout.door.y>layout.commonWing.officesTop);
});
