#!/usr/bin/env node
/**
 * Stands in for Claude Code in files.test.mjs: writes down what it was given, and when the
 * message says "сохрани", puts every attached file into the archive with the real tools,
 * the way an agent would. A task for the boss brings one temporary subagent.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {windowsCommandLength} from "../../server/launch-args.mjs";

const args = process.argv.slice(2), after = name => args[args.indexOf(name) + 1];
const readConfig=flag=>{const value=after(flag);return JSON.parse(value.trimStart().startsWith("{")?value:fs.readFileSync(value,"utf8"));};
const input = fs.readFileSync(0, "utf8"), servers = readConfig("--mcp-config").mcpServers;
const systemPrompt=args.includes("--append-system-prompt-file")?fs.readFileSync(after("--append-system-prompt-file"),"utf8"):args.includes("--append-system-prompt")?after("--append-system-prompt"):"";
const subPolicy=args.includes("--append-subagent-system-prompt-file")?fs.readFileSync(after("--append-subagent-system-prompt-file"),"utf8"):"";

const files = input.split("\n").filter(l => path.isAbsolute(l) && fs.existsSync(l));
const message = input.split("Сообщение пользователя:").at(-1);

/** calls the tool on this server, gives back the text */
function add(name, source, target) {
  const { command, args: a, env } = servers[name];
  const { stdout } = spawnSync(command, a, { env: { ...process.env, ...env }, encoding: "utf8",
    input: JSON.stringify({ id: 1, method: "tools/call", params: { name: "archive_add_file", arguments: { source, path: target } } }) + "\n" });
  return JSON.parse(stdout).result.content[0].text;
}

const answers = [];
if (/сохрани/i.test(message)) {
  const [name, folder] = Object.entries({ accounting: "Бухгалтерия", marketing: "Маркетинг", archive: "Core" }).find(([n]) => servers[n]);
  for (const f of files) answers.push(add(name, f, `${folder}/${path.basename(f)}`));
  // somebody else's department must stay closed
  if (/чуж/.test(message)) answers.push(add(name, files[0], `Маркетинг/${path.basename(files[0])}`));
}

const line = r => process.stdout.write(JSON.stringify(r) + "\n");
const FAKE_LOG=path.join(os.homedir(),"log"),FAKE_PROJECTS=path.join(os.homedir(),"projects");
if (args.includes("--agents") && !systemPrompt.startsWith("Ты постоянный сотрудник")) {
  const id = args.includes("--session-id") ? after("--session-id") : after("--resume"), dir = path.join(FAKE_PROJECTS, "p", id, "subagents");
  fs.mkdirSync(dir, { recursive: true });
  const say = (type, content, extra) => JSON.stringify({ type, cwd: process.cwd(), timestamp: new Date().toISOString(), message: { role: type, content, ...extra } }) + "\n";
  if (args.includes("--session-id")) {
    fs.writeFileSync(path.join(FAKE_PROJECTS, "p", id + ".jsonl"), say("user", input));
    fs.writeFileSync(path.join(dir, "agent-abc123.meta.json"), JSON.stringify({ description: "Проверка лимитов" }));
    fs.writeFileSync(path.join(dir, "agent-abc123.jsonl"), say("user", "проверь"));
  } else line({ type: "assistant", message: { content: [{ type: "tool_use", name: "SendMessage", input: { to: "abc123", message } }] } });
  fs.appendFileSync(path.join(dir, "agent-abc123.jsonl"), say("assistant", [{ type: "text", text: "Проверил" }], { stop_reason: "end_turn" }));
}
if (input.includes("COLLABORATION DEMO") && args.includes("--agents")) {
  const session=after("--session-id"),dir=path.join(FAKE_PROJECTS,"p",session,"subagents");
  const peers=readConfig("--agents"),guard=readConfig("--settings").hooks.PreToolUse.find(h=>h.matcher==="Agent"&&h.hooks[0].args[0].endsWith("colleague-guard.mjs")).hooks[0];
  fs.mkdirSync(dir,{recursive:true});
  if(input.includes("COLLABORATION DEMO DELAY")){
    fs.writeFileSync(path.join(os.homedir(),"delegation-ready"),"ready");
    await new Promise(r=>setTimeout(r,600));
  }
  const say=(type,content,extra={})=>JSON.stringify({type,cwd:process.cwd(),timestamp:new Date().toISOString(),message:{role:type,content,...extra}})+"\n";
  fs.writeFileSync(path.join(FAKE_PROJECTS,"p",session+".jsonl"),say("user",input));
  for (const [index,type,part] of [[1,"staff-qa","Test acceptance criteria"],[2,"staff-security","Review access checks"]]) {
    if(!peers[type])throw Error("Expected eligible specialist");
    const result=spawnSync(guard.command,guard.args,{input:JSON.stringify({tool_name:"Agent",tool_input:{subagent_type:type,prompt:part,description:part}}),encoding:"utf8"});
    if(result.status!==0)throw Error("Guard refused approved synthetic colleague: "+result.stderr);
    const id="aabb"+index;
    fs.writeFileSync(path.join(dir,"agent-"+id+".meta.json"),JSON.stringify({agentType:type,description:part}));
    fs.writeFileSync(path.join(dir,"agent-"+id+".jsonl"),say("user",part)+say("assistant",[{type:"text",text:"Synthetic review in English"}],{stop_reason:"end_turn",usage:{input_tokens:2,output_tokens:3}}));
  }
}
if (input.includes("REGULATION SECRETARY DEMO")) {
  const p=servers.officepolicy;
  if(!p)throw Error("No secretary draft tools");
  const call=(name,arguments_)=>{
    const {stdout}=spawnSync(p.command,p.args,{env:{...process.env,...p.env},input:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:arguments_}})+"\n",encoding:"utf8"});
    return JSON.parse(stdout).result;
  };
  const cur=JSON.parse(call("current",{}).content[0].text);
  const draft=call("draft_append",{version:cur.version,text:"2. Verify evidence before approval."});
  if(draft.isError)throw Error(draft.content[0].text);
  if(!call("approve",{}).isError)throw Error("Invalid approval tool");
  answers.push("Черновик подготовлен.");
}
let codeProbe=null;
if(input.includes("CROSS REPO DEMO")){
  const params=JSON.parse(servers.code.env.PIXEL_CODE_POLICY),settings=readConfig("--settings");
  const guard=settings.hooks.PreToolUse.find(h=>h.matcher.includes("Grep")).hooks[0];
  const call=(name,arguments_)=>{
    const {stdout,status}=spawnSync(servers.code.command,servers.code.args,{env:{...process.env,...servers.code.env},input:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:arguments_}})+"\n",encoding:"utf8"});
    if(status!==0)throw Error("Code MCP failed");
    const result=JSON.parse(stdout).result;if(result.isError)throw Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const check=(tool,file_path)=>spawnSync(guard.command,guard.args,{input:JSON.stringify({tool_name:tool,tool_input:{file_path,content:"Synthetic code change"}})}).status;
  const root=params.read.find(p=>fs.existsSync(path.join(p,"nested","Front","src.ts")));
  const sibling=path.join(root,"nested","Front","src.ts");
  const runtime=params.read.find(p=>fs.existsSync(path.join(p,"server","boss.mjs")));
  codeProbe={roots:call("roots",{}).roots,search:call("search",{path:root,query:"CROSS_REPO_MARKER"}),readSibling:check("Read",sibling),writeSibling:check("Write",sibling),writeSelected:check("Write",path.join(params.read[0],"new.cs")),readRuntime:check("Read",path.join(runtime,"server","boss.mjs")),writeRuntime:check("Write",path.join(runtime,"server","boss.mjs")),readSecret:check("Read",path.join(root,".env"))};
}
fs.appendFileSync(FAKE_LOG, JSON.stringify({ codeProbe, commandLength:windowsCommandLength(process.argv[1],args), packedFiles:["--settings","--mcp-config","--agents"].filter(f=>args.includes(f)&&!after(f).trimStart().startsWith("{")).map(f=>after(f)), settings:readConfig("--settings"), input, agents:args.includes("--agents")?readConfig("--agents"):null, system:systemPrompt,subPolicy,serverNames:Object.keys(servers), dir: after("--add-dir"), seen: files.map(f => [path.basename(f), fs.readFileSync(f, "utf8")]) }) + "\n");
const text = answers.join("\n") || "Готово";
line({ type: "assistant", message: { content: [{ type: "text", text }] } });
line({ type: "result", is_error: false, result: text });
