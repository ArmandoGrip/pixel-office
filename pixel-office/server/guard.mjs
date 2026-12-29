/**
 * PreToolUse hook for replies to a subagent (see boss.mjs).
 *
 * SendMessage can also reach other Claude Code sessions on this computer, and
 * permission rules do not limit that. Only the subagent the user wrote to is
 * allowed; anything else, including unreadable input, is refused (exit code 2).
 */
let input = "";
try {
  for await (const chunk of process.stdin) input += chunk;
  const { to } = JSON.parse(input).tool_input;
  if (process.argv[2] && to === process.argv[2]) process.exit(0);
} catch { /* refuse */ }
console.error("Сообщение можно передать только сотруднику, которому написал пользователь.");
process.exit(2);
