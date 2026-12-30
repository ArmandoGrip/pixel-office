/** Restrict named delegation to server-selected, reserved colleagues.
 * Direct staff may ask at most three distinct in-scope colleagues in a run,
 * synchronously, with a short task-specific brief. No recursive delegation.
 */
import fs from "node:fs";
import path from "node:path";
import {pathToFileURL} from "node:url";
import { hasSecret } from "./archive.mjs";

export function eligibleColleagues(roster, member, asked = []) {
  if (!member || member.id === "secretary" || asked.some(s => s.id !== member.section)) return [];
  return roster.filter(m => m.id !== member.id && m.id !== "secretary" &&
    (m.projectId || "") === (member.projectId || "") &&
    (m.section || "") === (member.section || ""));
}

export function checkDelegation({types, direct, dir}, event) {
  const input = event?.tool_input, type=input?.subagent_type;
  if (event?.tool_name !== "Agent" || !input) return false;
  if (typeof type !== "string" || !type.startsWith("staff-")) return !direct;
  if (!/^staff-[a-z0-9]{1,24}$/.test(type) || !types.includes(type) || event.agent_id || event.agent_type) return false;
  if (direct && (input.resume || input.run_in_background || input.fork_context || input.isolation)) return false;
  if (typeof input.prompt !== "string" || !input.prompt.trim() || input.prompt.length > 50000 ||
      hasSecret(input.prompt) || hasSecret(String(input.description || ""))) return false;
  // Atomic lock: refuse an overlapping hook call rather than incorrectly
  // scheduling the same employee twice. The caller can choose another colleague.
  const lock=path.join(dir,"lock");
  let fd;
  try {
    fd=fs.openSync(lock,"wx",0o600);
    const used=fs.readdirSync(dir).filter(n=>n.startsWith("staff-"));
    if (used.includes(type) || direct && used.length>=3) return false;
    fs.writeFileSync(path.join(dir,type),"",{flag:"wx",mode:0o600});
    return true;
  } catch { return false; }
  finally { if(fd!==undefined){fs.closeSync(fd);fs.rmSync(lock,{force:true});} }
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href && process.argv[2]){
  let body="";
  try{
    for await(const chunk of process.stdin)body+=chunk;
    if(checkDelegation(JSON.parse(process.argv[2]),JSON.parse(body)))process.exit(0);
  }catch{}
  console.error("Этот сотрудник недоступен для делегирования или уже подключён. Не передавай секреты, закрытые данные и исходную переписку. Продолжи свою часть или сообщи о необходимом специалисте шефу.");
  process.exit(2);
}
