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

const args = process.argv.slice(2), after = name => args[args.indexOf(name) + 1];
const input = fs.readFileSync(0, "utf8"), servers = JSON.parse(after("--mcp-config")).mcpServers;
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
if (args.includes("--agents")) {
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
fs.appendFileSync(FAKE_LOG, JSON.stringify({ input, dir: after("--add-dir"), seen: files.map(f => [path.basename(f), fs.readFileSync(f, "utf8")]) }) + "\n");
const text = answers.join("\n") || "Готово";
line({ type: "assistant", message: { content: [{ type: "text", text }] } });
line({ type: "result", is_error: false, result: text });
