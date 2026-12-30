/** The boss's MCP servers are shared with subagents. Allow draft tools only
 * in the actual top-level boss or secretary process. */
import {pathToFileURL} from "node:url";
export function regulationToolAllowed(event){
 return ["mcp__officepolicy__current","mcp__officepolicy__draft_append"].includes(event?.tool_name)&&!event.agent_id&&!event.agent_type;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 let input="";
 try{for await(const chunk of process.stdin)input+=chunk;if(regulationToolAllowed(JSON.parse(input)))process.exit(0);}catch{}
 console.error("Дополнения к регламенту может предложить только босс или секретарь.");
 process.exit(2);
}
