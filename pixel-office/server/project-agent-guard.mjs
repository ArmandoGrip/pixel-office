/** On a linked-project run, only a named employee of that project's roster
 * may receive the private project documents via the common task inbox. */
export function projectAgentAllowed(types,event){
  return Array.isArray(types)&&event?.tool_name==="Agent"&&types.includes(event?.tool_input?.subagent_type);
}
if(process.argv[2]){
  let input="";
  try{
    for await(const chunk of process.stdin)input+=chunk;
    if(projectAgentAllowed(JSON.parse(process.argv[2]),JSON.parse(input)))process.exit(0);
  }catch{}
  console.error("В задаче с закрытым шкафом выбирайте только сотрудника текущего проекта.");
  process.exit(2);
}
