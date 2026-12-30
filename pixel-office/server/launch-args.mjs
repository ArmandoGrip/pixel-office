/** Windows CreateProcessW accepts at most 32,767 UTF-16 code units.
 * Keep a conservative margin and use Claude Code's documented file forms
 * instead of removing staff definitions, prompts, MCP or security settings.
 */
import fs from "node:fs";
import path from "node:path";

export const WINDOWS_SAFE_COMMAND_LENGTH=28000;
// Estimate the quoted command including the executable and terminating NUL.
function quotedLength(arg){
 arg=String(arg);
 if(arg&&!/[\s"]/.test(arg))return arg.length;
 let n=2,slashes=0;
 for(let i=0;i<arg.length;i++){
  const c=arg[i];
  if(c==="\\"){slashes++;continue;}
  n+=c==='"'?slashes*2+2:slashes+1;slashes=0;
 }
 return n+slashes*2;
}
export function windowsCommandLength(exe,args){
 return [exe,...args].reduce((n,a)=>n+quotedLength(a),0)+args.length+1;
}

export function packClaudeArguments(exe,argv,dir,limit=WINDOWS_SAFE_COMMAND_LENGTH){
 const originalLength=windowsCommandLength(exe,argv),args=[...argv],packed=[];
 function move(flag,filename,convertedFlag=flag){
  const i=args.indexOf(flag);if(i<0)return;
  const content=args[i+1];if(typeof content!=="string")throw new Error("Неверные параметры запуска Claude Code.");
  // Already-file form can remain untouched; only inline JSON is converted.
  if(flag!=="--append-system-prompt"&&!content.trimStart().startsWith("{"))return;
  const file=path.join(dir,filename);
  fs.writeFileSync(file,content,{flag:"wx",mode:0o600});
  args.splice(i,2,convertedFlag,file);packed.push(flag);
 }
 if(originalLength>limit){
  move("--settings","settings.json");
  move("--mcp-config","mcp.json");
  move("--append-system-prompt","system.txt","--append-system-prompt-file");
  // The --agents file form requires Claude Code 2.1.281+. Keep short inline
  // definitions on compatible older installations; large rosters use the file.
  if(windowsCommandLength(exe,args)>limit)move("--agents","agents.json");
 }
 const length=windowsCommandLength(exe,args);
 if(length>limit)throw new Error("Слишком длинные параметры запуска даже после переноса настроек в файлы. Проверьте длину путей проекта и установки Claude Code.");
 return {args,originalLength,length,packed};
}
