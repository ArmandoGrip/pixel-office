import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { eligibleColleagues, checkDelegation } from "../server/colleague-guard.mjs";

test("direct delegation has an exact project/department boundary, excludes self and secretary",()=>{
 const main={id:"dev",projectId:"",section:""}, qa={id:"qa",projectId:"",section:""}, privateMember={id:"accountant",section:"accounting"}, project={id:"peer",projectId:"p",section:""}, sec={id:"secretary",projectId:"",section:""};
 const list=[main,qa,privateMember,project,sec];
 assert.deepEqual(eligibleColleagues(list,main),[qa]);
 assert.deepEqual(eligibleColleagues(list,main,[{id:"accounting"}]),[]);
 assert.deepEqual(eligibleColleagues(list,sec),[]);
 assert.deepEqual(eligibleColleagues(list,privateMember),[]);
 assert.deepEqual(eligibleColleagues([...list,{id:"peer2",projectId:"p",section:""}],project).map(x=>x.id),["peer2"]);
});
test("actual hook refuses unreserved, nested, repeated, background and secret-containing requests, caps named direct delegation",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"colleague-guard-test-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const opts={types:["staff-qa","staff-devops","staff-security","staff-designer"],direct:true,dir};
 const event=(type,other={})=>({tool_name:"Agent",tool_input:{subagent_type:type,prompt:"Review the synthetic plan",description:"Review plan",...other}});
 assert.equal(checkDelegation(opts,event("staff-accountant")),false);
 assert.equal(checkDelegation(opts,event("general-purpose")),false);
 assert.equal(checkDelegation(opts,{...event("staff-qa"),agent_id:"child"}),false);
 assert.equal(checkDelegation(opts,event("staff-qa",{run_in_background:true})),false);
 assert.equal(checkDelegation(opts,event("staff-qa",{fork_context:true})),false);
 assert.equal(checkDelegation(opts,event("staff-qa",{resume:"old"})),false);
 assert.equal(checkDelegation(opts,event("staff-qa",{prompt:"DB_PASSWORD=Zx9kLm2q"})),false);
 assert.equal(checkDelegation(opts,event("staff-qa")),true);
 assert.equal(checkDelegation(opts,event("staff-qa")),false);
 assert.equal(checkDelegation(opts,event("staff-devops")),true);
 assert.equal(checkDelegation(opts,event("staff-security")),true);
 assert.equal(checkDelegation(opts,event("staff-designer")),false);
 assert.equal(checkDelegation({...opts,direct:false},event("general-purpose")),true);
});
