#!/usr/bin/env node
/**
 * pixel-office bridge server (zero-dependency Node).
 *
 * - Serves the office web page from ../public
 * - Tails ~/.codex/sessions rollout JSONL files to track subagents:
 *     root file:  spawn_agent calls, sub_agent_activity events
 *     agent file: assistant messages (streaming output), task_complete
 * - Does the same for local Claude Code sessions (see claude.mjs); the most
 *   recently active session of either tool is shown.
 * - Pushes state to the page over SSE.
 *
 * Usage:
 *   node server.mjs [--port 8791] [--demo] [--replay FILE [--speed N]]
 *                   [--sessions-dir DIR] [--claude-dir DIR]
 *                   [--tasks [FOLDER] [--claude-bin FILE] [--team-file FILE] [--parallel 3]
 *                    [--archive FOLDER]
 *                    [--copies-dir DIR]]
 *                   [--walk-every SECONDS]  (0: free employees stay at their desks)
 *
 * --tasks lets the page give tasks to the boss (see boss.mjs) and shows only the
 * subagents of those tasks; without it the server only reads logs.
 */
"use strict";

import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { deliveryRecipient } from "./delivery-routing.mjs";
import { createBoss, findClaude } from "./boss.mjs";
import { createTeam } from "./team.mjs";
import { createArchive } from "./archive.mjs";
import { GENERAL_SEATS, SECTIONS } from "./sections.mjs";
import { createUsage } from "./usage.mjs";
import { createDudu } from "./dudu.mjs";
import { createSecretary } from "./secretary.mjs";
import { createOfficeAuth } from "./office-auth.mjs";
import { sensitivePath, within } from "./secret-policy.mjs";
import { agentEvents, listSubagents, newestSession, parentOutcome, sessionFile } from "./claude.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------- args
const args = process.argv.slice(2);
function opt(name, dflt) {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : dflt;
}
const PORT = Number(opt("port", 8791));
// Loopback only; all office content additionally requires a local session.
const HOST = "127.0.0.1";
const auth = createOfficeAuth(PORT);
process.on("exit",auth.cleanup);
const DEMO = args.includes("--demo");
const REPLAY = opt("replay", null);
const dudu = createDudu({ enabled: args.includes("--dudu") && !DEMO && !REPLAY, demo: args.includes("--dudu-demo") });
const SPEED = Number(opt("speed", 20));
const SESSIONS_DIR = opt("sessions-dir", path.join(os.homedir(), ".codex", "sessions"));
const CLAUDE_DIR = opt("claude-dir",
  path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), ".claude"), "projects"));

const TASKS = args.includes("--tasks") && !DEMO && !REPLAY;
const secretary=createSecretary({enabled:TASKS,notifications:()=>dudu.snapshot().notices});
const TASKS_FOLDER = /^--/.test(opt("tasks", "") || "--") ? null : opt("tasks", null);

const PUBLIC = path.join(__dirname, "..", "public");
const POLL_MS = 700;
const OUTPUT_THROTTLE_MS = 450;
const MAX_TEXT = 2400;

// ---------------------------------------------------------------- state
/** agents: Map<id, {id, name, threadId, state, text, task, history, spawnedAt}> */
const agents = new Map();
let sessionActive = false;
let sessionLabel = "";
let seq = 0;

const sseClients = new Set();

function broadcast(type, data) {
  const msg = `data: ${JSON.stringify({ type, ...data, seq: ++seq })}\n\n`;
  for (const res of sseClients) {
    try { if(auth.authorized(res.req))res.write(msg);else{res.end();sseClients.delete(res);} } catch { sseClients.delete(res); }
  }
}

const team = TASKS || DEMO
  ? createTeam(DEMO ? path.join(os.tmpdir(), "pixel-office-demo", "none.json")
    : opt("team-file", path.join(os.homedir(), ".pixel-office", "team.json"))) : null;

/** permanent employees are always in the office, busy or not */
function syncTeam() {
  const old = new Map([...agents].filter(([, a]) => a.staff));
  const rest = [...agents].filter(([, a]) => !a.staff && (!a.projectId || team.project(a.projectId)));
  agents.clear();
  for (const m of team.list()) {
    const id = "st-" + m.id;
    const a = old.get(id) || { id, staff: true, threadId: null, direct: false, state: "idle", text: "", task: "", history: [], turns: [], no: null, since: Date.now(), spawnedAt: Date.now() };
    agents.set(id, Object.assign(a, { name: m.name, role: m.role, about: m.about, look: m.look, model: m.model, section: m.section, projectId: m.projectId || "", projectLead: !!m.projectLead, shirtColor: m.shirtColor || "" }));
  }
  for (const [id, a] of rest) agents.set(id, a);
}

/** a permanent employee gets new work */
function assign(a, { no, threadId, direct, task, reportTo=null }) {
  Object.assign(a, { no, threadId, direct, task, reportTo, history: [], hasPrompt: false, bornAt: 0, lastRecordAt: 0, waiting: false });
}

/** a permanent employee takes a break; `walk` is {kind, until} while it lasts */
function setWalk(a, walk) {
  clearTimeout(a.walkTimer);
  if (!a.walk && !walk) return;
  a.walk = walk;
  if (walk) for (const v of agents.values()) if (v.walk && v.walk.host === a.id) setWalk(v, null);   // nobody to visit any more
  if (walk) a.walkTimer = setTimeout(() => setWalk(a, null), walk.until - Date.now());
  broadcast("walk", { id: a.id, walk });
}

/* Free employees get up now and then: a coffee, the lounge, a colleague. Only the
   picture changes: no Claude process is involved, so this costs nothing. */
const WALK_EVERY = Math.max(0, Number(opt("walk-every", 25))) * 1000;
const STROLLS = ["coffee", "coffee", "game", "billiard", "pouf", "chaise", "visit", "visit", "visit"];
const pick = list => list[Math.floor(Math.random() * list.length)];
const isFree = a => a.staff && a.state !== "working" && !a.waiting && !a.walk;

function stroll() {
  const staff = [...agents.values()].filter(a => a.staff && !a.projectId);
  const free = staff.filter(isFree);
  // most of the team stays at work, and nobody walks while no page is open
  if (!sseClients.size || !free.length || staff.length - free.length >= Math.ceil(staff.length / 2)) return;
  const visited = new Set(staff.map(a => a.walk && a.walk.host));
  const able = free.filter(a => !visited.has(a.id));
  if (!able.length) return;
  const a = pick(able), kind = pick(STROLLS);
  const hosts = able.filter(h => h !== a);
  if (kind === "visit" && !hosts.length) return;
  setWalk(a, { kind, auto: true, until: Date.now() + 8000 + (15e3 + Math.random() * 30e3) * Math.min(1, WALK_EVERY / 25e3),
    ...(kind === "visit" ? { host: pick(hosts).id } : {}) });
}
if (WALK_EVERY) {
  const next = () => setTimeout(() => { stroll(); next(); }, WALK_EVERY * (0.6 + Math.random() * 0.8)).unref();
  next();
}

const WALK_TO = { billiard: "к бильярду", game: "к приставке", coffee: "на кухню", chaise: "на шезлонг", pouf: "на пуфики", "": "в зону отдыха" };

function walk({ ids, kind, ms, back }) {
  const notes = [];
  for (const a of ids.map(id => agents.get("st-" + id)).filter(Boolean)) {
    if (a.state === "working" || a.waiting) { notes.push(`${a.name}: сейчас занят работой, перерыв позже.`); continue; }
    if (back) { setWalk(a, null); notes.push(`${a.name}: возвращение на место.`); continue; }
    setWalk(a, { kind, until: Date.now() + ms + 8000 });   // the way there does not count
    notes.push(`${a.name}: ${WALK_TO[kind]}, на ${ms < 60e3 ? Math.round(ms / 1000) + " с" : Math.round(ms / 60e3) + " мин"}.`);
  }
  return notes.join(" ") + " Claude для этого не запускался.";
}

// knowledge shared by all employees; outside of the projects, so git never sees it
const archive = TASKS ? createArchive(opt("archive", path.join(os.homedir(), ".pixel-office", "archive"))) : null;

const usage = TASKS ? createUsage({ archiveRoot: archive.root, projectsDir: CLAUDE_DIR, team }) : null;

const boss = TASKS ? createBoss({
  authorized: auth.authorized,
  archive, usage, secretary,
  team, parallel: Math.max(1, Math.min(6, Number(opt("parallel", 3)) || 3)),
  copiesDir: path.resolve(opt("copies-dir", path.join(os.homedir(), ".pixel-office", "copies"))),
  folder: TASKS_FOLDER, claudeBin: opt("claude-bin", null), projectsDir: CLAUDE_DIR,
  origins: new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`]),
  findAgent: id => {
    const a = agents.get(id);
    return a && { id: a.id, threadId: a.threadId, no: a.no, busy: a.state === "working", staff: !!a.staff, direct: !!a.direct, name: a.name, turns: a.turns || [] };
  },
  hooks: {
    task: task => broadcast("task-update", { item: task }),
    busy: busy => broadcast("busy", { busy }),
    walk,
    runEnd: (task, reason) => {
      poll();
      // its subagents ended with it and will not report that themselves
      for (const a of agents.values()) {
        if (a.no === task.n && a.state === "working") onAgentFailed(a, reason ? "задача остановлена" : "работа прервалась");
      }
    },
    replyQueued: (id, text) => { agents.get(id).waiting = true; addTurn(agents.get(id), "user", text); },
    replyStart: (id, text) => {
      const a = agents.get(id);
      poll();                                 // the previous answer must be read by now
      if (a.waiting) a.waiting = false;
      else addTurn(a, "user", text);
      recall(a);
    },
    staffStart: (id, task, text) => {
      const a = agents.get(id);
      const queued = a.waiting;
      if (a.no !== task.n) assign(a, { no: task.n, threadId: null, direct: true, task: text, reportTo:deliveryRecipient(task,a,[...agents.values()]) });
      a.waiting = false;
      if (!queued) a.turns.push({ who: "user", text });
      broadcast("person", { person: publicAgent(a) });
      recall(a);
    },
    staffRecord: (id, rec) => {
      if (rec.type !== "assistant" || rec.parent_tool_use_id) return;
      for (const ev of agentEvents(rec)) if (ev.kind === "text") onAgentText(agents.get(id), ev.text, { tool: ev.tool });
    },
    teamChanged: () => {
      for (const a of agents.values()) if (a.walk) setWalk(a, null);
      syncTeam(); broadcast("snapshot", snapshot()); },
    replyEnd: (id, reason) => {
      const a = agents.get(id);
      poll();
      if (a.waiting) { a.waiting = false; a.state = "working"; }
      if (a.state !== "working") return;
      if (!reason && a.answer) onAgentComplete(a, "");
      else onAgentFailed(a, reason || "сообщение не дошло до сотрудника");
    },
  },
}) : null;
if (boss) {
  process.on("exit", () => boss.close());
  syncTeam();
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => process.exit(0));
}

function publicAgent(a) {
  return {
    id: a.id, name: a.name, state: a.state, text: a.text,
    task: a.task, history: [...(a.history || [])],
    no: a.no || null, reportTo:a.reportTo||null, turns: a.turns || [], waiting: !!a.waiting, since: a.since || null,
    staff: !!a.staff, role: a.role || "", about: a.about || "", look: a.look || "man", model: a.model || "", section: a.section || "", projectId: a.projectId || "", projectLead: !!a.projectLead, shirtColor: a.shirtColor || "", walk: a.walk || null,
  };
}

function snapshot() {
  return {
    agents: [...agents.values()].map(publicAgent),
    sessionActive, sessionLabel, demo: DEMO || !!REPLAY,
    sections: SECTIONS.map(({ id, title, folder, seats }) => ({ id, title, folder, seats })), seats: GENERAL_SEATS,
    projects: team?.projects() || [],
    tasks: TASKS, taskList: boss ? boss.tasks() : DEMO ? DEMO_TASKS : [], busy: boss ? boss.jobs() : [],
  };
}

function setAgent(id, patch) {
  const a = agents.get(id);
  if (!a) return;
  Object.assign(a, patch);
}

// ------------------------------------------------------- agent lifecycle
let anonCounter = 0;
const FAILURE_AGENT_STATES = new Set(["failed", "failed_idle"]);
const INACTIVE_AGENT_STATES = new Set(["resting", "failed", "failed_idle"]);
const pendingSpawns = new Map(); // spawn call id -> {task}

function readableTask(value) {
  if (typeof value !== "string") return "";
  const text = value.replace(/\r/g, "").trim();
  // Recent Codex builds encrypt the spawn message in rollout logs.
  if (!text || /^gAAAA[A-Za-z0-9_-]{40,}$/.test(text)) return "";
  return text;
}

function onSpawnHint(callId, params) {
  // spawn_agent call is only a hint; the sub_agent_activity "started" event
  // arrives a moment later with thread id + name and creates the actor.
  const taskName = String(params.task_name || "").trim();
  const task = readableTask(params.message) || taskName;
  if (callId) pendingSpawns.set(String(callId), { task });
  console.log("[pixel-office] spawn hint:", taskName);
}

function onActivity(ev) {
  const threadId = ev.agent_thread_id;
  const name = (ev.agent_path || "").split("/").filter(Boolean).pop() || "agent-" + ++anonCounter;
  const kind = String(ev.kind || "").toLowerCase();
  const hint = kind === "started" ? pendingSpawns.get(String(ev.event_id || "")) : null;
  let a = [...agents.values()].find(x => x.threadId === threadId);
  if (!a) {
    a = {
      id: "ag-" + String(threadId || Date.now()).replace(/-/g, "").slice(-8), name, threadId,
      state: "working", text: "Приступаю к работе…", task: hint?.task || name,
      history: [], spawnedAt: Date.now(),
    };
    agents.set(a.id, a);
    broadcast("spawn", { id: a.id, name, state: "working", task: a.task });
  } else if (hint?.task && hint.task !== a.task) {
    setAgent(a.id, { task: hint.task });
    broadcast("task", { id: a.id, task: hint.task });
  }
  if (hint) pendingSpawns.delete(String(ev.event_id || ""));
  if (kind === "started") {
    // A duplicate/late started event must not revive an already failed worker.
    if (!FAILURE_AGENT_STATES.has(a.state)) {
      setAgent(a.id, { state: "working", text: a.text === "Прихожу…" ? "Приступаю к работе…" : a.text });
      broadcast("state", { id: a.id, state: "working" });
    }
  } else if (kind === "interacted") {
    // new work for an existing agent -> recall from the lounge
    recall(a);
  } else if (kind && /complete|finish|done|closed/i.test(kind)) {
    // completion usually arrives via the agent's own file; accept either
    onAgentComplete(a, "");
  } else if (kind && /error|fail|abort|interrupt|pause|cancel|stop|terminat|crash|exception/i.test(kind)) {
    onAgentFailed(a, kind);
  }
}

let lastOutputPush = new Map();
function onAgentText(a, text, meta = {}) {
  if (!a || !text) return;
  text = String(text).replace(/\r/g, "").trim();
  if (!text) return;
  const now = Date.now();
  const recordAt = Number.isFinite(meta.at) ? meta.at : now;
  const source = String(meta.source || "");
  const history = a.history || (a.history = []);
  // The same message is normally written through response_item and
  // agent_message. Suppress only that cross-channel twin (plus the
  // task_complete echo), while preserving a real repeated message later.
  const sameAsLast = history.at(-1) === text;
  const crossChannelTwin = sameAsLast && source && a.lastHistorySource
    && source !== a.lastHistorySource
    && Math.abs(recordAt - (a.lastHistoryAt || 0)) <= 1000;
  if ((source === "task_complete" && sameAsLast) || crossChannelTwin) return;
  history.push(text);
  if (!meta.tool) a.answer = text;
  a.lastHistoryAt = recordAt;
  a.lastHistorySource = source;
  broadcast("progress", { id: a.id, text });

  if (text.length > MAX_TEXT) text = text.slice(-MAX_TEXT);
  const prev = a.text;
  setAgent(a.id, { text });
  const last = lastOutputPush.get(a.id) || 0;
  if (now - last >= OUTPUT_THROTTLE_MS && text !== prev) {
    lastOutputPush.set(a.id, now);
    broadcast("output", { id: a.id, text });
  }
}

/** conversation shown in the worker's window: results and the user's messages */
function addTurn(a, who, text) {
  (a.turns || (a.turns = [])).push({ who, text });
  broadcast("turns", { id: a.id, turns: a.turns, waiting: !!a.waiting });
}

function recall(a) {
  if (a.staff) {
    setWalk(a, null);
    for (const v of agents.values()) if (v.walk && v.walk.host === a.id) setWalk(v, null);   // do not disturb
  }
  a.answer = "";
  setAgent(a.id, { state: "working" });
  broadcast("state", { id: a.id, state: "recalled" });
}

function onAgentComplete(a, summary, at) {
  if (!a) return;
  // A failure/interruption can be followed by a late task_complete line.
  if (a.state === "failed" || a.state === "failed_idle") return;
  if (summary) onAgentText(a, summary, { at, source: "task_complete" });
  const result = a.answer || "";
  const last = (a.turns || []).at(-1);
  if (a.state === "completed" && last && last.who === "agent") {
    if (!result || last.text === result) return;   // reported twice
    a.turns.pop();                                 // the full text came later
  }
  addTurn(a, "agent", result);
  setAgent(a.id, { state: "completed" });
  broadcast("state", { id: a.id, state: "completed", summary: a.text, reportTo:a.reportTo||null });
}

function onAgentFailed(a, reason = "") {
  if (!a || FAILURE_AGENT_STATES.has(a.state)) return;
  reason = String(reason || "").trim();
  if (reason) onAgentText(a, `Ошибка: ${reason}`, { tool: true });
  addTurn(a, "error", reason || "работа прервалась");
  setAgent(a.id, { state: "failed" });
  const event = { id: a.id, state: "failed" };
  if (reason) event.reason = reason;
  broadcast("state", event);
}

function onRootFailed(reason = "") {
  for (const a of agents.values()) {
    if (!INACTIVE_AGENT_STATES.has(a.state)) onAgentFailed(a, reason);
  }
}

function onRootComplete() {
  sessionActive = false;
  broadcast("session", { active: false });
}

// ---------------------------------------------------------------- tailing
const fileOffsets = new Map();      // file -> bytes read
let lastReadAt = 0;
let claudeNewest = null;            // newest Claude Code session, see claude.mjs
let rootSource = "codex";
let rootFile = null;
let rootId = null;
let lastIndexBuild = 0;

/** session index: sessionId -> {file, isSub, parent, agentPath, nick, mtime} */
const sessionIndex = new Map();

function recentDirs() {
  // sessions/YYYY/MM/DD for the last few days
  const out = [];
  const now = new Date();
  for (let back = 0; back < 4; back++) {
    const d = new Date(now.getTime() - back * 864e5);
    const p = path.join(
      SESSIONS_DIR,
      String(d.getFullYear()),
      String(d.getMonth() + 1).padStart(2, "0"),
      String(d.getDate()).padStart(2, "0")
    );
    if (fs.existsSync(p)) out.push(p);
  }
  return out;
}

function listRollouts(dir) {
  try {
    return fs.readdirSync(dir)
      .filter(f => f.startsWith("rollout-") && f.endsWith(".jsonl"))
      .map(f => path.join(dir, f));
  } catch { return []; }
}

/** index every rollout by its session_meta first line (cheap: 1 line each) */
function rebuildIndex() {
  for (const dir of recentDirs()) {
    for (const f of listRollouts(dir)) {
      let m;
      try { m = fs.statSync(f).mtimeMs; } catch { continue; }
      const old = sessionIndex.get(fileIdFromName(f));
      if (old && old.mtime === m) continue;
      let meta = null;
      try {
        const fd = fs.openSync(f, "r");
        const buf = Buffer.alloc(262144);
        const n = fs.readSync(fd, buf, 0, 262144, 0);
        fs.closeSync(fd);
        const firstLine = buf.toString("utf8", 0, n).split("\n")[0];
        const rec = safeParse(firstLine);
        if (rec && rec.payload && rec.type === "session_meta") meta = rec.payload;
      } catch { /* unreadable */ }
      if (!meta) continue;
      const sub = meta.thread_source === "subagent"
        || (meta.source && typeof meta.source === "object" && meta.source.subagent);
      const spawn = meta.source && meta.source.subagent
        ? meta.source.subagent.thread_spawn : null;
      // NB: in a subagent thread file, session_id is the PARENT session and
      // `id` is the thread's own id. Root files have id === session_id.
      const ownId = meta.id || meta.session_id;
      sessionIndex.set(ownId, {
        file: f, isSub: !!sub,
        parent: spawn ? spawn.parent_thread_id : null,
        agentPath: spawn ? spawn.agent_path : null,
        nick: spawn ? spawn.agent_nickname : null,
        bornAt: meta.timestamp ? new Date(meta.timestamp).getTime() : 0,
        mtime: m,
      });
    }
  }
  lastIndexBuild = Date.now();
}

function fileIdFromName(f) {
  const m = /rollout-.*-([0-9a-f-]{36})\.jsonl$/.exec(f);
  return m ? m[1] : f;
}

function readNewLines(file) {
  let stat;
  try { stat = fs.statSync(file); } catch { return []; }
  let off = fileOffsets.get(file);
  if (off == null) off = 0;                    // tail from start (file may predate us)
  if (stat.size < off) off = 0;                // truncated/rotated
  if (stat.size === off) return [];
  const fd = fs.openSync(file, "r");
  const len = stat.size - off;
  const buf = Buffer.alloc(len);
  const got = fs.readSync(fd, buf, 0, len, off);
  fs.closeSync(fd);
  // consume whole lines only: the writer may be in the middle of a record
  const end = buf.subarray(0, got).lastIndexOf(10) + 1;
  if (!end) return [];
  fileOffsets.set(file, off + end);
  lastReadAt = Date.now();
  return buf.subarray(0, end).toString("utf8").split("\n").filter(l => l.trim());
}

function safeParse(line) {
  try { return JSON.parse(line); } catch { return null; }
}

/** Extract display text from a message-ish payload. */
function payloadText(p) {
  if (!p || typeof p !== "object") return "";
  if (typeof p.text === "string") return p.text;
  if (typeof p.message === "string") return p.message;
  if (Array.isArray(p.content)) {
    return p.content
      .map(c => (c && (c.text || c.output_text)) || "")
      .filter(Boolean).join("\n");
  }
  return "";
}

function processRootLine(line) {
  const rec = safeParse(line);
  if (!rec) return;
  const p = rec.payload;
  if (!p) return;

  if (rec.type === "session_meta") {
    sessionLabel = `${p.cwd ? path.basename(p.cwd) : "сессия"} · ${p.cli_version || ""}`.trim();
    sessionActive = true;
    broadcast("session", { active: true, label: sessionLabel });
    return;
  }
  if (rec.type === "response_item" && p.type === "function_call"
      && p.namespace === "collaboration" && p.name === "spawn_agent") {
    try {
      const a = typeof p.arguments === "string"
        ? JSON.parse(p.arguments || "{}") : (p.arguments || {});
      onSpawnHint(p.call_id, a);
    } catch { /* encrypted arg blob: ignore */ }
    return;
  }
  if (p.type === "sub_agent_activity") {
    onActivity(p);
    return;
  }
  if (rec.type === "event_msg" && p.type === "turn_aborted") {
    onRootFailed(p.reason || "interrupted");
    onRootComplete();
    return;
  }
  if (rec.type === "event_msg" && p.type === "error") {
    onRootFailed(p.message || "error");
    onRootComplete();
    return;
  }
  if (p.type === "task_complete" && rec.type === "event_msg") {
    // root session finished a turn (not necessarily the whole session)
    onRootComplete();
    return;
  }
}

function processAgentLine(a, line) {
  const rec = safeParse(line);
  if (!rec || !rec.payload) return;
  const p = rec.payload;
  const recordAt = rec.timestamp ? new Date(rec.timestamp).getTime() : Date.now();
  if (rec.type === "response_item" && p.type === "function_call"
      && p.namespace === "collaboration" && p.name === "spawn_agent") {
    try {
      const params = typeof p.arguments === "string"
        ? JSON.parse(p.arguments || "{}") : (p.arguments || {});
      onSpawnHint(p.call_id, params);
    } catch { /* malformed/encrypted argument envelope: ignore */ }
    return;
  }
  if (p.type === "sub_agent_activity") {
    onActivity(p);
    return;
  }
  if (p.type === "turn_aborted") {
    onAgentFailed(a, p.reason || "interrupted");
    return;
  }
  if (p.type === "error") {
    onAgentFailed(a, p.message || "error");
    return;
  }
  if (p.type === "task_complete") {
    onAgentComplete(a, p.last_agent_message, recordAt);
    return;
  }
  if (rec.type === "response_item" && p.type === "message" && p.role === "assistant") {
    const t = payloadText(p);
    if (t) onAgentText(a, t, { at: recordAt, source: "response_item" });
    return;
  }
  if (p.type === "agent_message") {
    const t = payloadText(p);
    if (t) onAgentText(a, t, { at: recordAt, source: "agent_message" });
  }
}

/** register a newly discovered subagent file belonging to our session tree */
function discoverSubagent(id, info) {
  let a = [...agents.values()].find(x => x.threadId === id);
  if (a) return a;
  const name = (info.agentPath || "").split("/").filter(Boolean).pop()
    || info.nick || "agent-" + ++anonCounter;
  a = {
    id: "ag-" + String(id).replace(/-/g, "").slice(-8), name, threadId: id,
    state: "working", text: "Приступаю к работе…", task: name,
    history: [], spawnedAt: Date.now(),
  };
  agents.set(a.id, a);
  broadcast("spawn", { id: a.id, name, state: "working", task: a.task });
  return a;
}

function belongsToTree(info) {
  // depth-1: parent is the root; deeper: parent is a known subagent
  if (!info.parent) return false;
  if (info.parent === rootId) return true;
  return [...agents.values()].some(x => x.threadId === info.parent);
}

function processAgentLineSince(a, line, sinceMs) {
  // a subagent thread file begins with the forked parent context (old
  // timestamps) — skip anything older than the thread's own birth
  if (sinceMs) {
    const t = lineTs(line);
    if (t && t < sinceMs - 2000) return;
  }
  processAgentLine(a, line);
}

function lineTs(line) {
  const m = /"timestamp":"([^"]+)"/.exec(line);
  return m ? new Date(m[1]).getTime() : 0;
}

// ---------------------------------------------------------------- claude code
const CLAUDE_STALE_MS = 30 * 60e3;      // do not replay long finished subagents
const CLAUDE_ROOT_TAIL = 8 * 1024 * 1024;

const staffThreads = new Map();         // subagent id -> permanent employee who ran it

function claudeAgent(info, bossTask) {
  let a = [...agents.values()].find(x => x.threadId === info.id);
  if (!a && staffThreads.has(info.id)) return null;   // that employee has moved on
  if (a && bossTask && a.no !== bossTask.n) return null;
  if (a || Date.now() - info.mtime > CLAUDE_STALE_MS) return a;
  // A direct employee may resume a conversation. Do not recruit its old helpers
  // into a new task simply because the transcript still exists.
  if (bossTask?.staff && info.mtime < bossTask.startedAt) return null;
  const name = String(info.meta.description || info.meta.agentType || "agent-" + ++anonCounter);
  const employee = boss && agents.get(String(info.meta.agentType || "").replace(/^staff-/, "st-"));
  if (employee && employee.staff && bossTask && (employee.projectId || "") === (bossTask.projectId || "") && employee.state !== "working" && !employee.waiting) {
    const task = bossTask;
    staffThreads.set(info.id, employee.id);
    assign(employee, { no: task.n, threadId: info.id, direct: false, task: name, reportTo:deliveryRecipient(task,employee,[...agents.values()]) });
    if (!task.team.includes(employee.id)) task.team.push(employee.id);
    boss.recordTask(task,{id:employee.id,name:employee.name,part:name,reportTo:employee.reportTo});
    employee.turns.push({ who: "boss", text: name });
    broadcast("task-update", { item: task });
    broadcast("person", { person: publicAgent(employee) });
    recall(employee);
    return employee;
  }
  a = {
    id: "cc-" + info.id, name, threadId: info.id, state: "working",
    text: "Приступаю к работе…", task: name, history: [], spawnedAt: Date.now(),
    no: bossTask ? bossTask.n : null,
    projectId: bossTask?.projectId || "", shirtColor: team?.project(bossTask?.projectId)?.color || "",
  };
  a.reportTo=deliveryRecipient(bossTask,a,[...agents.values()]);
  // A fork starts with a copy of its parent's history: skip that part.
  if (info.meta.agentType === "fork") {
    try { a.bornAt = fs.statSync(info.file).birthtimeMs || 0; } catch { /* gone */ }
  }
  agents.set(a.id, a);
  if(bossTask)boss.recordTask(bossTask,{id:a.id,name,part:name,reportTo:a.reportTo});
  broadcast("spawn", { id: a.id, name, state: "working", task: a.task, no: a.no, projectId: a.projectId, shirtColor: a.shirtColor,reportTo:a.reportTo });
  return a;
}

function claudeResume(a) {
  if (a.state !== "working") recall(a);
}

function processClaudeAgentLine(a, line) {
  const rec = safeParse(line);
  if (!rec) return;
  const at = rec.timestamp ? new Date(rec.timestamp).getTime() : Date.now();
  if (a.bornAt && at < a.bornAt - 2000) return;
  for (const ev of agentEvents(rec)) {
    if(boss&&!a.direct&&a.no!=null&&rec.timestamp&&Number.isFinite(at)){
      if(ev.kind==='completed'||ev.kind==='failed')boss.recordWork(a.no,a.id,at,'end');
      else if(ev.kind==='prompt'||ev.kind==='active')boss.recordWork(a.no,a.id,at,ev.kind==='prompt'||rec.origin?.kind==='coordinator'?'resume':'start');
    }
    a.lastRecordAt = at;
    if (ev.kind === "completed") onAgentComplete(a, "", at);
    else if (ev.kind === "failed") onAgentFailed(a, ev.reason);
    else if (ev.kind === "text") onAgentText(a, ev.text, { at, tool: ev.tool });
    else {
      claudeResume(a);
      if (ev.kind === "prompt" && !a.hasPrompt) {
        a.hasPrompt = true;
        setAgent(a.id, { task: ev.text });
        broadcast("task", { id: a.id, task: ev.text });
      }
    }
  }
}

function processClaudeParentLine(line) {
  const rec = safeParse(line);
  if (!rec) return;
  const out = parentOutcome(rec);
  const a = out && [...agents.values()].find(x => x.threadId === out.id);
  if (!a) return;
  // the subagent may have been given new work after this report
  const at = rec.timestamp ? new Date(rec.timestamp).getTime() : Date.now();
  if ((a.lastRecordAt || 0) > at + 1000) return;
  if(boss&&!a.direct&&a.no!=null&&rec.timestamp&&Number.isFinite(at))boss.recordWork(a.no,a.id,at,'end');
  if (!out.ok) onAgentFailed(a, out.reason);
  else if (a.state === "working") onAgentComplete(a, "", at);
}

function pollClaude(rootFile, bossTask = null) {
  const parentLines = [];
  for (const info of listSubagents(rootFile)) {
    const a = claudeAgent(info, bossTask);
    if (!a) continue;
    for (const line of readNewLines(info.file)) {
      processClaudeAgentLine(a, line);
      parentLines.push(line);           // it can have subagents of its own
    }
  }
  for (const line of readNewLines(rootFile)) {
    parentLines.push(line);
    if (bossTask) continue;             // several folders at once: no common label
    const cwd = (/"cwd":("(?:[^"\\]|\\.)*")/.exec(line) || [])[1];
    const label = cwd && `${path.basename(safeParse(cwd) || "") || "сессия"} · Claude Code`;
    if (label && label !== sessionLabel) {
      sessionLabel = label;
      broadcast("session", { active: true, label });
    }
  }
  for (const line of parentLines) processClaudeParentLine(line);
}

const taskFiles = new Map();            // session ID -> its session file

/** --tasks: the office shows only the work the boss is doing */
function pollTasks() {
  for (const task of boss.active()) {
    if (!task.sessionId) continue;
    if (!taskFiles.has(task.sessionId)) {
      const file = sessionFile(CLAUDE_DIR, task.sessionId);
      if (!file) continue;                    // Claude Code is still starting
      taskFiles.set(task.sessionId, file);
      sessionActive = true;
    }
    pollClaude(taskFiles.get(task.sessionId), task);
  }
}

function poll() {
  if (boss) { pollTasks(); return; }
  if (Date.now() - lastIndexBuild > 5000) {
    rebuildIndex();
    claudeNewest = newestSession(CLAUDE_DIR);
  }

  // the root session = newest non-subagent rollout
  let newest = null, newestM = 0, newestId = null;
  for (const [id, info] of sessionIndex) {
    if (!info.isSub && info.mtime > newestM) { newestM = info.mtime; newest = info.file; newestId = id; }
  }
  let source = "codex";
  if (claudeNewest && claudeNewest.mtime > newestM) {
    source = "claude"; newest = claudeNewest.file; newestId = claudeNewest.id;
  }
  // With Claude Code involved two sessions can easily run side by side: do not
  // flip between them while the current one has busy subagents.
  const busy = (source === "claude" || rootSource === "claude")
    && Date.now() - lastReadAt < 60000
    && [...agents.values()].some(a => a.state === "working");
  if (newest && newest !== rootFile && !(rootFile && busy)) {
    const switching = rootFile !== null;
    rootFile = newest; rootId = newestId; rootSource = source;
    fileOffsets.clear();
    if (source === "claude") {
      let size = 0;
      try { size = fs.statSync(rootFile).size; } catch { /* gone */ }
      fileOffsets.set(rootFile, Math.max(0, size - CLAUDE_ROOT_TAIL));
    }
    if (switching) {
      agents.clear();
      pendingSpawns.clear();
      broadcast("reset", {});
    }
    sessionActive = true;
  }
  if (rootSource === "claude") { pollClaude(rootFile); return; }
  if (rootFile) {
    for (const line of readNewLines(rootFile)) processRootLine(line);
  }
  // subagents: discover via the index (parent chain), then tail their files
  for (const [id, info] of sessionIndex) {
    if (!info.isSub || !belongsToTree(info)) continue;
    const a = discoverSubagent(id, info);
    for (const line of readNewLines(info.file)) processAgentLineSince(a, line, info.bornAt);
  }
}

// ---------------------------------------------------------------- replay
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function replay(file, speed) {
  console.log(`[pixel-office] replaying ${file} at ${speed}x`);
  const rootRec = safeParse(fs.readFileSync(file, "utf8").split("\n")[0]);
  const replayRootId = rootRec && rootRec.payload && rootRec.payload.session_id;

  // find subagent thread files (same period dirs) whose parent is this root
  const subFiles = new Map();   // tid -> {file, bornAt}
  for (const dir of recentDirs()) {
    for (const f of listRollouts(dir)) {
      if (f === file) continue;
      try {
        const fd = fs.openSync(f, "r");
        const buf = Buffer.alloc(262144);
        const n = fs.readSync(fd, buf, 0, 262144, 0);
        fs.closeSync(fd);
        const rec = safeParse(buf.toString("utf8", 0, n).split("\n")[0]);
        const meta = rec && rec.payload;
        if (meta && rec && rec.type === "session_meta") {
          const spawn = meta.source && meta.source.subagent
            ? meta.source.subagent.thread_spawn : null;
          if (spawn && spawn.parent_thread_id === replayRootId) {
            // subagent file: session_id = parent session, id = own thread id
            subFiles.set(meta.id || meta.session_id, {
              file: f,
              bornAt: meta.timestamp ? new Date(meta.timestamp).getTime() : 0,
            });
          }
        }
      } catch { /* skip */ }
    }
  }
  console.log(`[pixel-office] found ${subFiles.size} subagent thread(s)`);

  // merge every line (root + subagent files), sorted by timestamp, one pass.
  // subagent lines older than the thread's birth are the forked parent
  // context — skip them, they are not this agent's own output.
  const tagged = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (line.trim()) tagged.push({ line, tid: null, bornAt: 0 });
  }
  for (const [tid, info] of subFiles) {
    for (const line of fs.readFileSync(info.file, "utf8").split("\n")) {
      if (line.trim()) tagged.push({ line, tid, bornAt: info.bornAt });
    }
  }
  const parsed = tagged
    .map(t => ({ ...t, rec: safeParse(t.line) }))
    .filter(t => t.rec && t.rec.timestamp)
    .filter(t => !t.tid || new Date(t.rec.timestamp).getTime() >= t.bornAt - 2000)
    .sort((a, b) => new Date(a.rec.timestamp) - new Date(b.rec.timestamp));

  sessionActive = true;
  let prevT = null, wall0 = Date.now(), t0 = null;
  let matched = 0, dropped = 0;
  for (const { rec, tid } of parsed) {
    const t = new Date(rec.timestamp).getTime();
    if (t0 === null) { t0 = t; wall0 = Date.now(); prevT = t; }
    let wait = (t - t0) / speed - (Date.now() - wall0);
    if (t - prevT > 120000) wait = Math.min(wait, 1200);   // compress idle gaps
    prevT = t;
    if (wait > 0) await sleep(wait);

    if (tid === null) {
      processRootLine(JSON.stringify(rec));
    } else {
      const a = [...agents.values()].find(x => x.threadId === tid);
      if (a) { matched++; processAgentLine(a, JSON.stringify(rec)); }
      else {
        dropped++;
        if (dropped <= 3) console.log("[replay] no agent for tid", tid, "have:", [...agents.values()].map(x => x.threadId));
      }
    }
  }
  console.log(`[pixel-office] replay finished (agent lines matched: ${matched}, dropped: ${dropped})`);
}

// ---------------------------------------------------------------- demo
const DEMO_AGENTS = [
  {
    name: "Аналитик", no: 1, delay: 1.5, fail: false,
    task: "Разобрать требования, найти граничные случаи и расставить приоритеты",
    lines: [
      "Читаю требования…", "Выделил 3 основные подзадачи", "Нашёл граничный случай: порядок при одновременной сдаче",
      "Подготовил разбор требований, версия 1", "Сверяю результат с целью босса…",
    ],
    final: "Разбор готов: 3 подзадачи с приоритетами P0, P1 и P2. Передал разработчикам.",
  },
  {
    name: "Фронтенд", no: 1, delay: 4, fail: false,
    task: "Сделать сцену офиса, анимацию облачков и показ статусов в реальном времени",
    lines: [
      "Собираю каркас страницы: сцена офиса на canvas", "Делаю облачка с переносом строк",
      "Исправил выход текста за край облачка", "Подключил поток статусов SSE", "Настраиваю анимацию ходьбы…",
    ],
    final: "Фронтенд готов: сцена, облачка и анимация работают, проверил сам.",
  },
  {
    name: "Бэкенд", no: 1, delay: 6.5, fail: false,
    task: "Сделать чтение журналов сессий, разбор событий и передачу статусов через SSE",
    lines: [
      "Проектирую чтение журналов", "Читаю новые строки rollout JSONL", "Разбираю spawn_agent и sub_agent_activity",
      "Связал файлы с субагентами", "Нагрузочный тест: 8 агентов без потерь",
    ],
    final: "Бэкенд готов: задержка меньше секунды, 8 агентов работают стабильно.",
  },
  {
    name: "Тестер", no: 2, delay: 9, fail: true,
    task: "Проверить сдачу работы, отдых, ошибки и возврат, подготовить отчёт",
    lines: [
      "Пишу e2e-тесты: сдача работы", "Нашёл баг: облачко дрожит на двух строках", "Отправляю отчёт о регрессии…",
      "Тест не прошёл: над шезлонгом нет ZZZ",
    ],
    final: "Стоп: частицы ZZZ иногда пропадают, вернул фронтенду.",
  },
  {
    name: "Редактор", no: 2, delay: 11, fail: false,
    task: "Написать реплики босса, фразы для сдачи работы и текст README",
    lines: [
      "Пишу реплики босса", "Подбираю тон: строго, но без перебора",
      "Правлю фразы для сдачи работы", "Пишу весёлый раздел README",
    ],
    final: "Тексты готовы: 4 реплики босса, 6 фраз для сдачи и шутка в README.",
  },
];

const DEMO_TASKS = [
  { n: 1, status: "running", task: "Подготовить пиксельный офис к выпуску", startedAt: Date.now() },
  { n: 2, status: "running", task: "Проверить анимацию и написать README", startedAt: Date.now() },
];

async function runDemo() {
  console.log("[pixel-office] demo mode");
  sessionActive = true;
  sessionLabel = "Демо-сессия";
  syncTeam();
  const loop = async () => {
    for (const spec of DEMO_AGENTS) {
      await sleep(spec.delay * 1000 * (spec.delay === 1.5 ? 1 : 0.3) + 800);
      const id = "demo-" + spec.name;
      agents.set(id, {
        id, name: spec.name, threadId: null, state: "working",
        text: "Приступаю к работе…", task: spec.task, history: [], spawnedAt: Date.now(), no: spec.no,
      });
      broadcast("spawn", { id, name: spec.name, state: "working", task: spec.task, no: spec.no });
      (async () => {
        for (const line of spec.lines) {
          await sleep(2200 + Math.random() * 1800);
          onAgentText(agents.get(id), line);
        }
        await sleep(2000);
        const a = agents.get(id);
        if (!a) return;
        if (spec.fail) {
          onAgentFailed(a, spec.final);
          await sleep(9000);
          // boss sends it back: recall and succeed this time
          recall(a);
          onAgentText(agents.get(id), "Принял, чиню частицы ZZZ…");
          await sleep(6000);
          onAgentComplete(agents.get(id), "Исправил, все тесты проходят.");
        } else {
          onAgentComplete(a, spec.final);
        }
      })();
    }
    await sleep(120000);                      // time to read the results
    if (agents.size) {
      agents.clear();
      syncTeam();
      broadcast("reset", {});
      broadcast("snapshot", snapshot());
      sessionActive = true;
    }
    loop();
  };
  loop();
}

// ---------------------------------------------------------------- http
const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".png": "image/png",
  ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".json": "application/json",
};

// ------------------------------------------------- sidebar self-registration
// The Codex desktop app keeps its browser-sidebar local-server list in
// browser-sidebar-local-servers.json. Register ourselves so the office entry
// shows up in the sidebar without any manual step (best-effort, never fatal).
function registerSidebar() {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="150" viewBox="0 0 240 150"><rect width="240" height="150" rx="10" fill="#7a4e2d"/><rect x="18" y="18" width="204" height="114" rx="8" fill="#c88a4e"/><rect x="30" y="46" width="60" height="40" rx="2" fill="#5b3a20"/><rect x="36" y="30" width="48" height="20" rx="2" fill="#2f6b2f"/><rect x="150" y="40" width="56" height="46" rx="2" fill="#5b3a20"/><rect x="156" y="28" width="44" height="16" rx="2" fill="#4a7fb5"/><text x="30" y="116" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="15" font-weight="600" fill="#fffdf2">Pixel Office</text><text x="30" y="130" font-family="-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif" font-size="10" fill="#ffe9c9">localhost:${PORT}</text></svg>`;
  const entry = {
    hiddenRouteUrls: [],
    lastOpenedAt: null,
    lastRunningAt: Date.now(),
    lastSeenAt: Date.now(),
    previewImageDataUrl: "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64"),
    routes: [],
    title: "Pixel Office · Офис субагентов",
    url: `http://localhost:${PORT}/`,
  };
  const dirs = ["Codex", "Codex (Dev)"];
  for (const d of dirs) {
    const file = path.join(os.homedir(), "Library", "Application Support", d,
      "browser-sidebar-local-servers.json");
    try {
      if (!fs.existsSync(file)) continue;
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      if (!Array.isArray(data.servers)) data.servers = [];
      const i = data.servers.findIndex(s => s && s.url === entry.url);
      if (i >= 0) {
        data.servers[i] = { ...data.servers[i],
          lastRunningAt: entry.lastRunningAt, lastSeenAt: entry.lastSeenAt,
          title: entry.title, previewImageDataUrl: data.servers[i].previewImageDataUrl || entry.previewImageDataUrl };
      } else {
        data.servers.push(entry);
      }
      const tmp = file + ".pixel-office-tmp";
      fs.writeFileSync(tmp, JSON.stringify(data));
      fs.renameSync(tmp, file);
      console.log(`[pixel-office] sidebar registered in ${d}`);
    } catch (e) {
      console.warn(`[pixel-office] sidebar registration skipped (${d}):`, e.message);
    }
  }
}

const ALLOWED_HOSTS = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
const API_PATHS = new Set(["/events", "/api/state", "/api/dudu/state"]);

function reject(res, status) {
  res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
  res.end(http.STATUS_CODES[status]);
}

const server = http.createServer((req, res) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  // A foreign Host on a loopback socket means DNS rebinding.
  if (!ALLOWED_HOSTS.has(String(req.headers.host || "").toLowerCase())) {
    reject(res, 403);
    return;
  }
  res.setHeader("Content-Security-Policy", "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Cache-Control", "no-store");

  let url, pathname;
  try {
    url = new URL(req.url, "http://x");
    pathname = decodeURIComponent(url.pathname);
  } catch { reject(res, 400); return; }
  if (pathname.includes("\0")) { reject(res, 400); return; }

  // Only our own page (same-origin) or non-browser clients may read the data.
  const site = req.headers["sec-fetch-site"];
  const bossPath = /^\/api\/boss(\/|$)/.test(url.pathname);
  if ((url.pathname.startsWith("/api/") || API_PATHS.has(url.pathname)) && site && site !== "same-origin" && site !== "none") {
    reject(res, 403);
    return;
  }
  if (url.pathname === "/api/health" && req.method === "GET") {
    res.writeHead(200,{"Content-Type":"application/json"});res.end('{"running":true}');return;
  }
  if (url.pathname === "/api/auth/login") { void auth.login(req,res); return; }
  if (url.pathname === "/api/auth/logout") {
    if(auth.logout(req,res)) for(const client of sseClients)if(!auth.authorized(client.req)){client.end();sseClients.delete(client);}
    return;
  }
  if ((url.pathname.startsWith("/api/") || API_PATHS.has(url.pathname)) && !auth.authorized(req)) { reject(res,401);return; }
  if (bossPath && boss) { boss.handle(req, res, url.pathname); return; }
  if (url.pathname === "/api/dudu/state") { dudu.handle(req, res); return; }
  if (req.method !== "GET" && req.method !== "HEAD") { reject(res, 405); return; }
  if (url.pathname === "/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    res.write(`data: ${JSON.stringify({ type: "snapshot", ...snapshot() })}\n\n`);
    sseClients.add(res);
    const expiry = setTimeout(()=>res.end(),Math.max(1,auth.expires(req)-Date.now()));
    req.on("close", () => {clearTimeout(expiry);sseClients.delete(res);});
    return;
  }
  if (url.pathname === "/api/state") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(snapshot()));
    return;
  }
  if (url.pathname === "/favicon.ico") { res.writeHead(204); res.end(); return; }
  const entry = pathname === "/" || pathname === "/index.html";
  const loggedIn=auth.authorized(req);
  const p = entry ? (loggedIn ? "/index.html" : "/login.html") : pathname;
  if(!loggedIn && !["/login.html","/js/login.js","/css/login.css"].includes(p)){reject(res,401);return;}
  const file = path.join(PUBLIC, p);
  if (!file.startsWith(PUBLIC + path.sep)) { reject(res, 403); return; }
  // Only serve expected static asset types, never a sensitive path or a link
  // outside public. A local file accidentally placed in public is not an API.
  if (!Object.hasOwn(MIME,path.extname(file)) || sensitivePath(file)) { reject(res,403);return; }
  let real;
  try { real=fs.realpathSync(file); if(!within(fs.realpathSync(PUBLIC),real)||sensitivePath(real)||fs.lstatSync(file).isSymbolicLink()||!fs.statSync(real).isFile()||fs.statSync(real).nlink>1) { reject(res,403);return; } }
  catch {reject(res,404);return;}
  fs.readFile(real, (err, data) => {
    if (err) { res.writeHead(404); res.end("not found"); return; }
    res.writeHead(200, { "Content-Type": MIME[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});

server.listen(PORT, HOST, () => {
  try { auth.install(); } catch { console.error("[pixel-office] Не удалось безопасно сохранить код доступа. Офис остановлен.");server.close();process.exitCode=1;return; }
  console.log(`[pixel-office] Офис открыт: http://localhost:${PORT}`);
  console.log(`[pixel-office] Код доступа находится в файле: ${auth.file}`);
  registerSidebar();
  dudu.start();
  secretary.start();
  if (DEMO) runDemo();
  else if (REPLAY) replay(REPLAY, SPEED);
  else {
    if (!boss) for (const [tool, dir] of [["Codex", SESSIONS_DIR], ["Claude Code", CLAUDE_DIR]]) {
      console.log(`[pixel-office] ${tool}: ${dir}${fs.existsSync(dir) ? "" : " (папки пока нет)"}`);
    }
    if (boss) {
      console.log("[pixel-office] Задачи боссу включены. Войдите в офис с кодом из указанного файла.");
      console.log(`[pixel-office] Архив знаний: ${archive.root}`);
      if (!findClaude(opt("claude-bin", null))) {
        console.log("[pixel-office] Команда claude не найдена. Установка: https://code.claude.com/docs/en/setup");
      }
      if (TASKS_FOLDER && !fs.existsSync(TASKS_FOLDER)) console.log(`[pixel-office] Нет такой папки: ${TASKS_FOLDER}`);
    }
    if (usage) setImmediate(usage.recover);
    setInterval(() => { poll(); if (boss) boss.pump(); }, POLL_MS);
    poll();
  }
});
