import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkTiming} from '../server/work-timing.mjs';
test('measured execution and subsequent questions accumulate separately, excluding queue and approval wait',()=>{
 const t=createWorkTiming(),task={},job={task};
 assert.equal(t.begin(job,'st-a',100),true);assert.equal(t.begin(job,'st-a',110),false);
 assert.equal(t.end(job,'st-a',90),false);assert.equal(t.end(job,'st-a',160),true);assert.equal(t.end(job,'st-a',170),false);
 assert.deepEqual(task.workTiming['st-a'],{actualMs:60,reviewMs:0,startedAt:100,endedAt:160,incomplete:false});
 const reply={task,reopen:true};assert.equal(t.begin(reply,'st-a',1000),true);assert.equal(t.end(reply,'st-a',1040),true);
 assert.deepEqual(task.workTiming['st-a'],{actualMs:60,reviewMs:40,startedAt:100,endedAt:1040,incomplete:false});
});
test('separate participant and resumed internal helper intervals, deduplicated and never inventing missing terminal times',()=>{
 const t=createWorkTiming(),task={},job={task};
 t.begin(job,'boss',100);t.begin(job,'st-a',130);t.end(job,'st-a',180);
 assert.equal(t.begin(job,'st-a',180),false);assert.equal(t.begin(job,'st-a',190,{allowResume:false}),false);
 t.begin(job,'st-a',300);t.end(job,'st-a',350);t.begin(job,'cc-b',400,{partial:true});t.end(job,'cc-b',430);
 t.end(job,'boss',500);t.begin(job,'cc-c',450);assert.equal(t.abandon(job),true);
 assert.equal(task.workTiming['st-a'].actualMs,50);assert.equal(task.workTiming['st-a'].reviewMs,50);
 assert.equal(task.workTiming.boss.actualMs,400);assert.equal(task.workTiming['cc-b'].incomplete,true);
 assert.equal(task.workTiming['cc-c'].actualMs,null);assert.equal(task.workTiming['cc-c'].incomplete,true);
 assert.equal(t.abandon(job),false);
});
