import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeTask,diffTasks,dueReminders,fetchTasks,createGoogleReader,createDudu } from '../server/dudu.mjs';
const m=60000, t=Date.parse('2026-12-29T10:00:00Z');
const task=(id, status, extra={})=>({id,name:'Task '+id,status:{status},date_created:String(t-1000),assignees:[{id:7}],...extra});
const norm=v=>Object.fromEntries(v.map(x=>[x.id,normalizeTask(x)]));
test('initial scan is silent; changes and new assignments are distinct',()=>{
  const before=norm([task('a','Working On')]);
  const current=norm([task('a','Testing',{priority:{priority:'urgent'},description:'DO NOT COPY'}),task('b','Backlog',{date_created:String(t+1)}),task('c','Backlog')]);
  assert.deepEqual(diffTasks(null,current,t+1000,t),[]);
  const result=diffTasks(before,current,t+1000,t);
  assert.equal(result.length,3); assert.match(result[0].detail,/Working On → Testing/);
  assert.match(result[0].detail,/urgent/); assert.match(result[1].detail,/Новая задача/);
  assert.match(result[2].detail,/назначена/);assert.doesNotMatch(JSON.stringify(result),/DO NOT COPY/);
  assert.equal(diffTasks(current,current,t+2000,t).length,0);
});
test('calendar reminders deduplicate 15 and 5, skip cancelled/all-day/declined/private details',()=>{
  const event={id:'a',summary:'Call',start:{dateTime:new Date(t+15*m).toISOString()},description:'PRIVATE'};
  const sent={};
  assert.equal(dueReminders([event],sent,t).length,1);
  assert.equal(dueReminders([event],sent,t+m).length,0);
  assert.equal(dueReminders([event],sent,t+10*m).length,1);
  assert.equal(dueReminders([event],sent,t+11*m).length,0);
  assert.equal(dueReminders([event],sent,t+16*m).length,0);
  assert.equal(dueReminders([{...event,status:'cancelled'},{...event,start:{date:'2026-12-29'}},{...event,attendees:[{self:true,responseStatus:'declined'}]}],{},t).length,0);
  const a=dueReminders([{...event,visibility:'private'}],{},t+12*m);
  assert.equal(a.length,1);assert.equal(a[0].title,'Личное событие');assert.doesNotMatch(JSON.stringify(a),/PRIVATE|Call/);
});
test('ClickUp request filters own assignments and only reads API',async()=>{
  const calls=[];
  const data=await fetchTasks({token:'synthetic',teamId:'5'},async(url,init)=>{
    calls.push({url,init});
    if (url.endsWith('/user'))return Response.json({user:{id:7}});
    return Response.json({tasks:[task('a','Testing'),task('b','Testing',{assignees:[{id:8}]})],last_page:true});
  });
  assert.equal(data.user,'7');assert.deepEqual(Object.keys(data.current),['a']);
  assert.match(calls[1].url,/assignees%5B%5D=7/);
  assert.match(calls[1].url,/include_closed=true/);
  assert.equal(calls.some(c=>c.init.method && c.init.method!=='GET'),false);
});
test('Google read-only refresh and list, minimal fields and recurrence',async()=>{
  const calls=[];
  const read=createGoogleReader({clientId:'demo',clientSecret:'demo',refreshToken:'demo'},async(url,init)=>{
    calls.push({url,init}); if(url.includes('oauth2.googleapis.com'))return Response.json({access_token:'synthetic',expires_in:3600});
    return Response.json({items:[]});
  });
  await read(t);await read(t+m);
  assert.equal(calls.filter(c=>c.url.includes('oauth2.googleapis.com')).length,1);
  assert.match(calls[1].url,/singleEvents=true/);assert.doesNotMatch(calls[1].url,/description/);
  assert.equal(calls[1].init.method,undefined);
});
test('demo and disabled mode never request network',async()=>{
  const fetcher=()=>{throw new Error('unexpected network')};
  const dem=createDudu({demo:true,clock:()=>t,fetcher});await dem.poll(); assert.equal(dem.snapshot().notices.length,4);
  assert.equal(createDudu({fetcher}).snapshot().enabled,false);
});
test('poll baseline persists; after restart status change produces one notification',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dudu-test-'));
  const configFile=path.join(root,'config.json'),stateFile=path.join(root,'state.json');
  fs.writeFileSync(configFile,JSON.stringify({clickup:{teamId:'5',userId:'7',token:'fake'}}));
  let now=t,status='Working On',failure=false;
  const fetcher=async url=> failure?Response.json({}, {status:500}):url.includes('/comment')?Response.json({comments:[]}):Response.json({tasks:[task('a',status)],last_page:true});
  try {
    let a=createDudu({enabled:true,configFile,stateFile,clock:()=>now,fetcher});
    await a.poll();assert.equal(a.snapshot().notices.length,0);
    now+=m; status='Testing'; a=createDudu({enabled:true,configFile,stateFile,clock:()=>now,fetcher});
    await a.poll();assert.equal(a.snapshot().notices.length,1);
    now+=m;failure=true;await a.poll();assert.equal(a.snapshot().sources.clickup.state,'error');
    now+=m;failure=false;await a.poll();assert.equal(a.snapshot().notices.length,1);
    assert.doesNotMatch(fs.readFileSync(stateFile,'utf8'),/fake/);
  } finally { fs.rmSync(root,{recursive:true,force:true}); }
});
test('calendar checks do not wait for long clickup requests', async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'dudu-concurrent-'));
  const configFile=path.join(root,'config.json'),stateFile=path.join(root,'state.json');
  fs.writeFileSync(configFile,JSON.stringify({clickup:{teamId:'5',userId:'7',token:'fake'},google:{clientId:'demo',clientSecret:'demo',refreshToken:'demo'}}));
  let release; const pending=new Promise(r=>release=r);
  const event={id:'a',summary:'Call',start:{dateTime:new Date(t+4*m).toISOString()}};
  const fetcher=async url=>{
    if(url.includes('clickup')) { await pending;return Response.json({tasks:[],last_page:true}); }
    if(url.includes('oauth2.googleapis'))return Response.json({access_token:'synthetic',expires_in:3600});
    return Response.json({items:[event]});
  };
  try {
    const d=createDudu({enabled:true,configFile,stateFile,clock:()=>t,fetcher});
    const p=d.poll();
    for(let i=0;i<30&&!d.snapshot().notices.length;i++)await new Promise(r=>setTimeout(r,5));
    assert.equal(d.snapshot().notices[0].type,'calendar');
    release();await p;
  } finally { release();fs.rmSync(root,{recursive:true,force:true}); }
});
