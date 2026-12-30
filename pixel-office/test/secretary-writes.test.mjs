import {test} from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createSecretaryWrites} from "../server/secretary-writes.mjs";
import {fileCallAllowed,privateRoots} from "../server/secret-policy.mjs";
function fixture(t){
 const home=fs.mkdtempSync(path.join(os.tmpdir(),"secretary-writes-")),dir=path.join(home,".pixel-office","secretary-writes"),clickupFile=path.join(home,"dudu-config.json");
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));fs.writeFileSync(clickupFile,JSON.stringify({clickup:{teamId:"1",token:"fixture-only-token"}}));
 const calls=[],writes=[];let current={id:"task123",name:"Existing",list:{id:"100"},status:{status:"backlog"},assignees:[{id:2,username:"One"}]},failWrite=false,waitWrite=null;
 const fetcher=async(url,opt)=>{
   assert.ok(url.startsWith("https://api.clickup.com/api/v2/"));assert.equal(opt.headers.Authorization,"fixture-only-token");
   assert.equal(opt.redirect,"error");calls.push([url,opt.method]);
   if(opt.method!=="GET"){writes.push({url,method:opt.method,body:JSON.parse(opt.body)});if(waitWrite)await waitWrite;return failWrite?{ok:false,status:500}:{ok:true,json:async()=>({id:opt.method==="PUT"?"task123":"new123",list:{id:"100"},assignees:(opt.method==="PUT"?JSON.parse(opt.body).assignees.add:JSON.parse(opt.body).assignees).map(id=>({id,username:"Synthetic"})),token:"not-returned"})};}
   let value;
   if(url.endsWith("/list/100"))value={id:"100",name:"Allowed board",space:{id:"10"},statuses:[{status:"backlog"},{status:"working on"}]};
   else if(url.endsWith("/list/100/member"))value={members:[{id:2,username:"One",email:"hidden@example.invalid"},{id:3,username:"Two"}]};
   else if(url.endsWith("/space/10/tag"))value={tags:[{name:"sprint#1"}]};
   else if(url.includes("/list/100/task?"))value={tasks:[current,{id:"other111",name:"Other board",list:{id:"999"},assignees:[{id:9,username:"Hidden"}]}],last_page:true};
   else if(url.endsWith("/task/task123"))value=current;
   else return {ok:false,status:404};
   return {ok:true,json:async()=>value};
 };
 const args={dir,clickupFile,fetcher,now:()=>12345},api=createSecretaryWrites(args);
 return {home,dir,clickupFile,args,api,calls,writes,setCurrent:v=>{current=v;},fail:()=>failWrite=true,hold:p=>waitWrite=p};
}
test("no write by default, explicit allowlist, immutable approved create, no credential output",async t=>{
 const f=fixture(t),a=f.api;
 await assert.rejects(a.draftCreate({boardId:"100",name:"A"}),/не входит/);assert.equal(f.calls.length,0);
 assert.deepEqual(a.configure({boardIds:["100"]}),{boardIds:["100"]});
 await assert.rejects(a.draftCreate({boardId:"999",name:"A"}),/не входит/);
 assert.equal(f.calls.length,0);
 await assert.rejects(a.draftCreate({boardId:"100",name:"X",assigneeIds:["9"]}),/Исполнитель/);
 await assert.rejects(a.draftCreate({boardId:"100",name:"X",tags:["new tag"]}),/Неверный список/);
 await assert.rejects(a.draftCreate({boardId:"100",name:"DB_PASSWORD=Abc12xyz"}),/секрет/);
 await assert.rejects(a.draftCreate({boardId:"100",name:"X",due:"2026-02-31"}),/Дата|дата/);
 const meta=await a.boardInfo("100");assert.deepEqual(meta.members,[{id:"2",name:"One"},{id:"3",name:"Two"}]);assert.ok(!JSON.stringify(meta).includes("hidden@example"));
 const d=await a.draftCreate({boardId:"100",name:"Sample",description:"Description",assigneeIds:["2"],tags:["sprint#1"],status:"backlog",priority:"high",due:"2026-12-30"});
 assert.equal(f.writes.length,0);assert.equal(d.state,"pending");
 assert.equal(a.snapshot().drafts[0].description,"Description");assert.ok(!JSON.stringify(a.snapshot()).includes("fixture-only-token"));
 const results=await Promise.allSettled([a.approve(d.id),a.approve(d.id)]);
 assert.equal(results.filter(x=>x.status==="fulfilled").length,1);assert.equal(f.writes.length,1);
 assert.deepEqual(f.writes[0].body,{name:"Sample",description:"Description",assignees:[2],tags:["sprint#1"],status:"backlog",priority:2,due_date:new Date(2026,11,30,12).getTime(),due_date_time:false});
 assert.equal(a.snapshot().drafts[0].resultId,"new123");await assert.rejects(a.approve(d.id),/обработан/);
 assert.equal(createSecretaryWrites(f.args).snapshot().drafts[0].state,"done");
});
test("revoked board, stale existing assignees and failed write require new manual review",async t=>{
 const f=fixture(t),a=f.api;a.configure({boardIds:["100"]});
 const tasks=await a.tasks({boardId:"100"});assert.deepEqual(tasks.tasks.map(t=>t.id),["task123"]);
 const d=await a.draftCreate({boardId:"100",name:"Draft"});
 a.configure({boardIds:[]});await assert.rejects(a.approve(d.id),/не входит/);assert.equal(f.writes.length,0);
 a.configure({boardIds:["100"]});a.reject(d.id);await assert.rejects(a.approve(d.id),/обработан/);
 const move=await a.draftAssign({boardId:"100",taskId:"task123",assigneeIds:["3"]});
 f.setCurrent({id:"task123",name:"Existing",list:{id:"100"},status:{status:"working on"},assignees:[{id:2,username:"One"}]});
 await assert.rejects(a.approve(move.id),/изменилась/);
 f.setCurrent({id:"task123",name:"Existing",list:{id:"999"},status:{status:"backlog"},assignees:[{id:2,username:"One"}]});
 await assert.rejects(a.approve(move.id),/основной доске/);
 f.setCurrent({id:"task123",name:"Existing",list:{id:"100"},status:{status:"backlog"},assignees:[{id:2,username:"One"}]});
 assert.equal((await a.approve(move.id)).state,"done");assert.deepEqual(f.writes[0].body,{assignees:{add:[3],rem:[2]}});
 const uncertain=await a.draftCreate({boardId:"100",name:"No repeat"});f.fail();assert.equal((await a.approve(uncertain.id)).state,"unknown");
 await assert.rejects(createSecretaryWrites(f.args).approve(uncertain.id),/обработан/);assert.equal(f.writes.length,2);
});
test("MCP advertises only metadata and draft tools; local write config isolated",async t=>{
 const f=fixture(t);f.api.configure({boardIds:["100"]});
 const mcp=fileURLToPath(new URL("../server/secretary-writes-mcp.mjs",import.meta.url));
 const result=spawnSync(process.execPath,[mcp],{env:{...process.env,HOME:f.home,USERPROFILE:f.home,PIXEL_CLICKUP_FILE:f.clickupFile},encoding:"utf8",input:[
 {id:1,method:"tools/list"},{id:2,method:"tools/call",params:{name:"approve",arguments:{id:"test"}}}
 ].map(x=>JSON.stringify(x)).join("\n")+"\n"});
 assert.equal(result.status,0);const [l,r]=result.stdout.trim().split("\n").map(JSON.parse);
 assert.deepEqual(l.result.tools.map(x=>x.name),["boards","board_info","tasks","draft_create","draft_assign"]);assert.equal(r.result.isError,true);
 const config=path.join(f.dir,"config.json"),policy={read:[f.home],write:[f.home],private:privateRoots(f.home)};
 assert.equal(fileCallAllowed(policy,{tool_name:"Read",tool_input:{file_path:config}}),false);assert.equal(fileCallAllowed(policy,{tool_name:"Write",tool_input:{file_path:config,content:"{}"}}),false);
});
