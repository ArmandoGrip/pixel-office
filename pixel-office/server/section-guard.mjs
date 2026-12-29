/**
 * PreToolUse hook for the closed sections of the archive in the runs of the boss.
 *
 * All his subagents share his MCP servers, so Claude Code alone would let any of them
 * read a closed section. Claude Code names the subagent in agent_type; the boss
 * himself has no agent_id. Anything unclear is refused (exit code 2).
 *
 * The argument: {"accounting": {"types": ["staff-..."], "asked": false}}
 */
import { toolsOf } from "./sections.mjs";

/** may this call go on? */
export function allowed(rules, { tool_name: tool, agent_id: id, agent_type: type }) {
  const rule = rules[/^mcp__([a-z]+)__/.exec(tool)?.[1]];
  if (!rule) return false;
  if (!id && !type) return true;
  return rule.types.includes(type) || (rule.asked && toolsOf(/^mcp__([a-z]+)__/.exec(tool)[1], true).includes(tool));
}

if (process.argv[2]) {
  let input = "";
  try {
    for await (const chunk of process.stdin) input += chunk;
    if (allowed(JSON.parse(process.argv[2]), JSON.parse(input))) process.exit(0);
  } catch { /* refuse */ }
  console.error("Этот раздел архива закрыт для тебя. Обойдись без него и напиши об этом в ответе.");
  process.exit(2);
}
