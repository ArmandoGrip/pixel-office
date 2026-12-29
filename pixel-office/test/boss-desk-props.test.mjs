import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
test("interactive desk props rest on the real table edge, away from boss plaque and each other",()=>{
 const source=fs.readFileSync(new URL("../public/js/floor.js",import.meta.url),"utf8");
 const layout=vm.runInNewContext(source+"\nLAYOUT"),p=layout.bossDeskProps,b=layout.boss;
 // Original 600x256 SVG rendered at width 340. Top lip begins at source y=50.
 const scale=340/600,top=b.deskBottom-Math.round(256*scale),edge=top+50*scale;
 assert.ok(Math.abs(edge-p.surfaceY)<=1);
 for(const item of [p.notes,p.journal]){
   assert.equal(item.y+item.h,p.surfaceY);
   assert.ok(item.x>=b.x-170&&item.x+item.w<=b.x+170);
   assert.ok(item.y>top-5);
 }
 assert.ok(p.notes.x+p.notes.w<=p.delivered.x);
 assert.ok(p.notes.x-(b.x-170)<=30);assert.ok(b.x+170-(p.journal.x+p.journal.w)<=30);
 const asset=fs.readFileSync(new URL("../public/assets/boss_desk.svg",import.meta.url),"utf8");assert.doesNotMatch(asset,/M90 30v20|M494 22V2|translate\(214 42\)/);
 assert.ok(p.delivered.x+p.delivered.w<p.journal.x);
 assert.ok(p.journal.x+p.journal.w<=b.x+170);
 // The old front-wall positions must not overlap new click regions.
 assert.ok(p.surfaceY<b.deskBottom-80);
});
