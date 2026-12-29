import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {spawn} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createWorkspace,createGoogleClient,readWorkspaceConfig,workspaceReady,workspaceTools,isWorkspacePrivate} from "../server/google-workspace.mjs";

const {privateKey,publicKey}=crypto.generateKeyPairSync("rsa",{modulusLength:2048});
const email="test@example-test.iam.gserviceaccount.com";
const credentials={type:"service_account",client_email:email,private_key:privateKey.export({format:"pem",type:"pkcs8"}),token_uri:"https://oauth2.googleapis.com/token"};
const files=[
  {alias:"Report",id:"doc_123",kind:"document",access:"edit"},
  {alias:"Ledger",id:"sheet_123",kind:"spreadsheet",access:"edit"},
  {alias:"Read only",id:"sheet_read",kind:"spreadsheet",access:"read"},
];
function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"google-office-test-")),dir=path.join(home,".pixel-office","google-workspace");
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,"config.json"),JSON.stringify({files}));
  fs.writeFileSync(path.join(dir,"service-account.json"),JSON.stringify(credentials),{mode:0o600});
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));return {home,dir};
}
const document={title:"Synthetic report",revisionId:"rev-1",tabs:[{tabProperties:{tabId:"t1",title:"Tab one"},documentTab:{body:{content:[{paragraph:{elements:[{textRun:{content:"Original\n"}}]}}]}},childTabs:[{tabProperties:{tabId:"t2",title:"Nested"},documentTab:{body:{content:[{table:{tableRows:[{tableCells:[{content:[{paragraph:{elements:[{textRun:{content:"Cell\n"}}]}}]}]}]}}]}}}]}]};
function mock(t,{old=[[10,"x"]],docs=document,readOnly=false}={}){
  const {dir}=fixture(t),calls=[];
  const client=async(kind,suffix,options)=>{
    calls.push({kind,suffix,options});
    if(kind==="document")return options.method==="POST"?{replies:[{}]}:docs;
    if(options.method==="PUT")return {updatedRange:"'Ledger'!A1:B1",updatedCells:2};
    if(options.method==="POST")return {updates:{updatedRange:"'Ledger'!A5:B5",updatedCells:2}};
    if(suffix.includes("/values/"))return {values:old};
    return {properties:{title:"Synthetic"},sheets:[{properties:{title:"Ledger",sheetId:1}}]};
  };
  return {api:createWorkspace({dir,readOnly,client}),calls,dir};
}
test("allowlist, private directory and credentials validate without network",t=>{
  const {dir}=fixture(t);assert.ok(workspaceReady(dir));assert.equal(readWorkspaceConfig(dir).files.length,3);
  assert.ok(isWorkspacePrivate(path.join(dir,"service-account.json"),dir));assert.ok(!isWorkspacePrivate(path.join(dir,"..","public.json"),dir));
  fs.writeFileSync(path.join(dir,"config.json"),JSON.stringify({files:[{...files[0],id:"https://evil.invalid"}]}));assert.equal(workspaceReady(dir),false);
});
test("service account JWT uses fixed Google endpoints and exact read/write scopes",async t=>{
  const requests=[];
  const fetcher=async(url,options)=>{
    requests.push({url,options});
    assert.equal(options.redirect,"error");
    if(url.endsWith("/token")){
      const jwt=new URLSearchParams(options.body).get("assertion"),[head,payload,sig]=jwt.split(".");
      assert.ok(crypto.verify("RSA-SHA256",Buffer.from(head+"."+payload),publicKey,Buffer.from(sig,"base64url")));
      const claims=JSON.parse(Buffer.from(payload,"base64url"));
      assert.equal(claims.iss,email);assert.equal(claims.aud,"https://oauth2.googleapis.com/token");
      assert.equal(claims.exp-claims.iat,3600);assert.ok(!claims.sub);
      return new Response(JSON.stringify({access_token:"synthetic",expires_in:3600}));
    }
    assert.equal(options.headers.authorization,"Bearer synthetic");return new Response("{}");
  };
  const call=createGoogleClient({email,privateKey},fetcher,()=>1700000000000);
  await call("spreadsheet","sheet_123");await call("spreadsheet","sheet_123");await call("spreadsheet","sheet_123/values/A1",{method:"PUT",body:{}});
  assert.equal(requests.filter(r=>r.url.endsWith("/token")).length,2);
  assert.equal(requests[1].url,"https://sheets.googleapis.com/v4/spreadsheets/sheet_123");
  const claims=r=>JSON.parse(Buffer.from(new URLSearchParams(r.options.body).get("assertion").split(".")[1],"base64url"));
  assert.equal(claims(requests[0]).scope,"https://www.googleapis.com/auth/spreadsheets.readonly");
  assert.equal(claims(requests[3]).scope,"https://www.googleapis.com/auth/spreadsheets");
});
test("Docs read nested tabs and append only to recorded revision, no secrets in output",async t=>{
  const {api,calls,dir}=mock(t);
  const read=await api.docsRead({alias:"Report",tab_id:"t2"});
  assert.equal(read.text,"Cell\n");assert.equal(read.revision,"rev-1");assert.deepEqual(read.tabs.map(t=>t.id),["t1","t2"]);
  assert.ok(!JSON.stringify(api.list()).includes("doc_123"));
  await assert.rejects(api.docsAppend({alias:"Report",tab_id:"t2",revision:"stale",text:"test"}),/изменился/);
  const result=await api.docsAppend({alias:"Report",tab_id:"t2",revision:"rev-1",text:"Synthetic addition"});
  assert.equal(result.ok,true);
  const request=calls.at(-1);assert.equal(request.suffix,"doc_123:batchUpdate");
  assert.deepEqual(request.options.body,{writeControl:{requiredRevisionId:"rev-1"},requests:[{insertText:{endOfSegmentLocation:{tabId:"t2"},text:"\nSynthetic addition"}}]});
  const journal=fs.readFileSync(path.join(dir,"audit.jsonl"),"utf8");assert.match(journal,/"state":"confirmed"/);assert.ok(!journal.includes("Synthetic addition"));
});
test("Sheets read, update matching range with RAW, append new rows and block unauthorized changes",async t=>{
  const {api,calls}=mock(t);
  assert.equal((await api.sheetsInfo({alias:"Ledger"})).sheets[0].title,"Ledger");
  const read=await api.sheetsRead({alias:"Ledger",sheet:"O'Brien",range:"A1:B1",render:"formula"});
  assert.deepEqual(read.values,[[10,"x"]]);assert.match(decodeURIComponent(calls.at(-1).suffix),/'O''Brien'!A1:B1/);
  await assert.rejects(api.sheetsRead({alias:"Unknown",sheet:"Ledger",range:"A1"}),/не разрешён/);
  await assert.rejects(api.sheetsRead({alias:"Ledger",sheet:"Ledger",range:"A1:ZZ10000"}),/не более/);
  await assert.rejects(api.sheetsUpdate({alias:"Ledger",sheet:"Ledger",range:"A1:B1",expected:[[99,"x"]],values:[[11,"y"]]}),/изменились/);
  await assert.rejects(api.sheetsUpdate({alias:"Ledger",sheet:"Ledger",range:"A1:B1",expected:[[10,"x"]],values:[[11,"=IMPORTXML()"]]}),/Формулы/);
  await assert.rejects(api.sheetsUpdate({alias:"Read only",sheet:"Ledger",range:"A1",expected:[[10]],values:[[11]]}),/только для чтения/);
  const update=await api.sheetsUpdate({alias:"Ledger",sheet:"Ledger",range:"A1:B1",expected:[[10,"x"]],values:[[11,"y"]]});
  assert.equal(update.updatedCells,2);assert.equal(calls.at(-1).options.query.valueInputOption,"RAW");
  const append=await api.sheetsAppend({alias:"Ledger",sheet:"Ledger",columns:"A:B",values:[[13,""]]});
  assert.equal(append.ok,true);assert.equal(calls.at(-1).options.query.insertDataOption,"INSERT_ROWS");
});
test("formula preservation, read-only task and no blind retry",async t=>{
  const {api,calls}=mock(t,{old:[["=SUM(A1:A5)",10]]});
  await assert.rejects(api.sheetsUpdate({alias:"Ledger",sheet:"Ledger",range:"A1:B1",expected:[["=SUM(A1:A5)",10]],values:[[11,12]]}),/содержит формулы/);
  assert.equal(calls.filter(c=>c.options.method==="PUT").length,0);
  const readonly=mock(t,{readOnly:true});
  await assert.rejects(readonly.api.sheetsAppend({alias:"Ledger",sheet:"Ledger",columns:"A:A",values:[[1]]}),/только для чтения/);
  assert.equal(readonly.calls.length,0);
  assert.ok(!workspaceTools(true).some(s=>s.endsWith("_append")));assert.ok(workspaceTools(false).some(s=>s.endsWith("_append")));
  const {dir}=fixture(t);let tries=0;
  const uncertain=createWorkspace({dir,readOnly:false,client:async()=>{tries++;throw Error("synthetic transport loss");}});
  await assert.rejects(uncertain.sheetsAppend({alias:"Ledger",sheet:"Ledger",columns:"A:A",values:[[7]]}));
  assert.equal(tries,1);assert.match(fs.readFileSync(path.join(dir,"audit.jsonl"),"utf8"),/"state":"not_confirmed"/);
});
test("real stdio MCP lists only allowed tools and no secrets",async t=>{
  const {home}=fixture(t);
  const script=fileURLToPath(new URL("../server/google-workspace-mcp.mjs",import.meta.url));
  const result=await new Promise((resolve,reject)=>{
    const p=spawn(process.execPath,[script],{env:{...process.env,HOME:home,USERPROFILE:home,PIXEL_GOOGLE_READONLY:"1"}});
    let out="";p.stdout.on("data",d=>out+=d);p.on("error",reject);p.on("close",()=>resolve(out));
    p.stdin.end([{id:1,method:"tools/list"},{id:2,method:"tools/call",params:{name:"workspace_list"}},{id:3,method:"tools/call",params:{name:"sheets_append"}}].map(x=>JSON.stringify(x)).join("\n")+"\n");
  });
  const [list,allowed,denied]=result.trim().split("\n").map(x=>JSON.parse(x).result);
  assert.equal(list.tools.length,4);assert.match(allowed.content[0].text,/Ledger/);assert.ok(denied.isError);
  assert.ok(!result.includes("PRIVATE KEY")&&!result.includes("sheet_123"));
});

test("archive MCP cannot copy service account credentials even if the task folder is home",async t=>{
  const {home,dir}=fixture(t),archive=path.join(home,"archive");fs.mkdirSync(archive);
  const script=fileURLToPath(new URL("../server/archive-mcp.mjs",import.meta.url));
  const result=await new Promise((resolve,reject)=>{
    const p=spawn(process.execPath,[script],{env:{...process.env,HOME:home,USERPROFILE:home,PIXEL_ARCHIVE:archive,PIXEL_ARCHIVE_INBOX:home,PIXEL_ARCHIVE_SOURCES:JSON.stringify([home]),PIXEL_ARCHIVE_SECTION:""}});
    let out="";p.stdout.on("data",d=>out+=d);p.on("error",reject);p.on("close",()=>resolve(out));
    p.stdin.end(JSON.stringify({id:1,method:"tools/call",params:{name:"archive_add_file",arguments:{source:path.join(dir,"service-account.json"),path:"Core/credentials.json"}}})+"\n");
  });
  const denied=JSON.parse(result).result;assert.ok(denied.isError);assert.match(denied.content[0].text,/закрыта/);
  assert.ok(!fs.existsSync(path.join(archive,"Core","credentials.json")));
});
