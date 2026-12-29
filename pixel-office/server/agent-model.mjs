/**
 * PreToolUse hook for the boss: the model of a permanent employee is the one set in
 * the team, and that of a temporary subagent the one the user chose, if any. What
 * the boss itself wrote counts only when the user left the choice to it.
 */
const forced = process.argv[2] || "";
let body = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", d => { body += d; });
process.stdin.on("end", () => {
  let input;
  try { input = JSON.parse(body).tool_input; } catch { return; }
  if (!input || typeof input !== "object") return;
  const updatedInput = { ...input };
  if (/^staff-/.test(input.subagent_type || "")) delete updatedInput.model;
  else if (forced) updatedInput.model = forced;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", updatedInput } }));
});
