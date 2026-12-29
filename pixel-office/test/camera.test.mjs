import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
const Camera=vm.runInNewContext(fs.readFileSync(new URL("../public/js/camera.js",import.meta.url),"utf8")+"\nOfficeCamera");
const base={W:2760,H:1350},world={W:2760,H:2430},extended={W:2760,H:3510};
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} != ${b}`);
test("initial view covers the viewport and does not shrink as rooms are added",()=>{
  const c=new Camera(base);c.resize(1920,920,base);
  near(c.scale,1920/2760);near(c.x,0);
  const old=c.point(960,460),z=c.scale;
  c.resize(1920,920,world);near(c.scale,z);near(c.point(960,460).y,old.y);
  c.resize(1920,920,extended);near(c.scale,z);
});
test("world and screen coordinates roundtrip; wheel zoom anchors at cursor",()=>{
  const c=new Camera(base);c.resize(1600,900,world);c.focus({x:0,y:1350,w:1080,h:1080});
  c.center(1400,1300);const sx=870,sy=370,old=c.point(sx,sy);
  c.zoom(sx,sy,1.5);const next=c.point(sx,sy);
  near(old.x,next.x);near(old.y,next.y);
  const screen=c.screen(next.x,next.y);near(sx,screen.x);near(sy,screen.y);
});
test("pan clamps at building boundaries; overview fits and centres both axes",()=>{
  const c=new Camera(base);c.resize(1200,850,extended);c.focus({x:1680,y:2430,w:1080,h:1080});
  c.pan(100000,100000);near(c.x+c.visible.w,extended.W);near(c.y+c.visible.h,extended.H);
  c.pan(-100000,-100000);near(c.x,0);near(c.y,0);
  c.fitAll();assert.ok(c.visible.w>=extended.W-1e-8);assert.ok(c.visible.h>=extended.H-1e-8);
  near(c.point(600,425).x,extended.W/2);near(c.point(600,425).y,extended.H/2);
});
test("resize retains zoom and center when bounds permit; hidden viewport is ignored",()=>{
  const c=new Camera(base);c.resize(1920,900,world);c.zoom(960,450,2);c.center(1200,1700);
  const z=c.scale;c.resize(1200,800,world);
  near(c.scale,z);near(c.point(600,400).x,1200);near(c.point(600,400).y,1700);
  assert.equal(c.resize(0,0,world),false);assert.equal(c.w,1200);
});
test("edge scrolling ramps up and diagonal speed is normalized",()=>{
  const c=new Camera(base);c.resize(1200,800,world);
  assert.equal(c.edge(600,400).x,0);assert.equal(c.edge(600,400).y,0);
  near(c.edge(0,400).x,-1);near(c.edge(1200,400).x,1);
  near(c.edge(18,400).x,-.5);near(c.edge(600,800).y,1);
  near(Math.hypot(c.edge(0,0).x,c.edge(0,0).y),1);
  near(c.edge(-1,30).x,0);
});
