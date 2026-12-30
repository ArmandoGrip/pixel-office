import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {packClaudeArguments,windowsCommandLength} from "../server/launch-args.mjs";
test("Windows length counts quoting, escaped quotes, spaces and UTF-16 units",()=>{
 assert.equal(windowsCommandLength("C:\\Program Files\\Claude.exe",["a b","x"]),'"C:\\Program Files\\Claude.exe" "a b" x\0'.length);
 assert.equal(windowsCommandLength("claude",['a"b']), 'claude "a\\"b"\0'.length);
 assert.equal(windowsCommandLength("claude",[""]), 'claude ""\0'.length);
 assert.equal(windowsCommandLength("claude",["😀"]),9+1); // executable, space, surrogate pair, NUL
});
test("large roster and security policy are moved byte-for-byte, and short invocations remain backwards compatible",t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),"pixel-pack-test-"));t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const exe="C:\\Program Files\\claude.exe";
 const agents=JSON.stringify(Object.fromEntries(Array.from({length:16},(_,i)=>["staff-"+i,{description:"role",prompt:'rules "quoted" '.repeat(350),tools:["Read"]}])));
 const settings=JSON.stringify({permissions:{deny:Array.from({length:200},(_,i)=>"Read(C:/protected/"+i+"/**)")},hooks:{PreToolUse:[{matcher:"Read",hooks:[{type:"command",command:"node",args:["guard"]}]}]}});
 const mcp=JSON.stringify({mcpServers:{archive:{command:"node",args:["archive"]}}}),prompt="SECURITY policy — original exact text.";
 const argv=["-p","--restricted","--strict-mcp-config","--agents",agents,"--settings",settings,"--mcp-config",mcp,"--append-system-prompt",prompt,"--append-subagent-system-prompt-file","C:\\protected\\policy.txt"];
 assert.ok(windowsCommandLength(exe,argv)>32767);
 const packed=packClaudeArguments(exe,argv,dir);
 assert.ok(packed.length<28000);assert.deepEqual(new Set(packed.packed),new Set(["--settings","--mcp-config","--agents","--append-system-prompt"]));
 for(const [flag,content] of [["--agents",agents],["--settings",settings],["--mcp-config",mcp],["--append-system-prompt-file",prompt]])
   assert.equal(fs.readFileSync(packed.args[packed.args.indexOf(flag)+1],"utf8"),content);
 assert.ok(packed.args.includes("--restricted"));assert.ok(packed.args.includes("--strict-mcp-config"));
 assert.equal(packed.args[packed.args.indexOf("--append-subagent-system-prompt-file")+1],"C:\\protected\\policy.txt");
 assert.deepEqual(packClaudeArguments(exe,["-p","--agents","{}"],dir).args,["-p","--agents","{}"]);
 assert.throws(()=>packClaudeArguments(exe,["--add-dir","x".repeat(30000)],dir),/Слишком длинные/);
});
