import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import {deliveryRecipient} from "../server/delivery-routing.mjs";

test("only the original direct employee delivers to the owner; internal routing stays with issuer or room leader",()=>{
 const pm={id:"st-pm",name:"PM",staff:true},qa={id:"st-qa",name:"QA",staff:true};
 const lead={id:"st-lead",name:"Lead",projectId:"p",projectLead:true,staff:true},helper={id:"st-helper",name:"Helper",projectId:"p",staff:true};
 assert.deepEqual(deliveryRecipient({staff:pm.id},pm,[pm,qa]),{kind:"owner",id:"boss",name:"Шеф"});
 assert.deepEqual(deliveryRecipient({staff:pm.id},qa,[pm,qa]),{kind:"colleague",id:pm.id,name:"PM"});
 assert.deepEqual(deliveryRecipient({projectId:"p"},helper,[lead,helper]),{kind:"lead",id:lead.id,name:"Lead"});
 assert.deepEqual(deliveryRecipient({projectId:"p"},lead,[lead,helper]),{kind:"coordinator",id:"boss",name:"Босс (координатор)"});
 assert.equal(deliveryRecipient({projectId:"other"},helper,[lead,helper]).kind,"coordinator");
 assert.equal(deliveryRecipient(null,qa),null);
});
test("main office colleague goes to issuer desk, automatically returns and never queues at boss",()=>{
 const src=fs.readFileSync(new URL("../public/js/actors.js",import.meta.url),"utf8");
 const layout={door:{x:10,y:15},staffDesks:[{x:100,y:100},{x:400,y:400}],desks:[{x:600,y:600}],queueSlots:[{x:900,y:900}],restSpots:[{x:800,y:800,kind:"coffee"}]};
 const ctx=vm.createContext({LAYOUT:layout,CloudBubble:class{setText(){}update(){}},BossBubble:class{},route:(_a,b)=>[b],console});
 const {Worker,queue,pile}=vm.runInContext(src+"\n({Worker,queue:deliveryQueue,pile:()=>deliveredPile})",ctx);
 const issuer=new Worker("st-pm","PM",0,25,true),reviewer=new Worker("st-qa","QA",1,25,true);
 issuer.state=reviewer.state="working";
 let nods=0;ctx.nod=()=>nods++;vm.runInContext("Boss.nod=nod",ctx);
 const workers=new Map([[issuer.id,issuer],[reviewer.id,reviewer]]);
 reviewer.onCompleted({kind:"colleague",id:issuer.id,name:"PM"},workers);
 assert.equal(reviewer.state,"colleague_delivery");
 assert.equal(reviewer.waypoints[0].x,issuer.desk.x-72);
 assert.equal(queue.length,0);
 reviewer.onRead(0);assert.equal(reviewer.state,"colleague_delivery");
 reviewer.update(1000,10000,workers);
 reviewer.update(1900,1000,workers);
 assert.equal(reviewer.state,"returning");assert.equal(pile(),0);assert.equal(nods,0);
 issuer.onCompleted({kind:"owner",id:"boss",name:"Шеф"},workers);
 assert.equal(issuer.state,"delivering");assert.equal(queue.length,1);assert.equal(queue[0],issuer.id);
 issuer.onRead(2000);assert.equal(queue.length,0);assert.equal(pile(),1);assert.equal(nods,1);
});
