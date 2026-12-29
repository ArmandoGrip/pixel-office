/**
 * How many tokens the office has spent, and who spent them.
 *
 * The numbers come from the transcripts Claude Code writes itself (claude.mjs), so
 * counting starts no process and costs nothing. Claude Code deletes transcripts
 * after a while (30 days by default), therefore the sums are kept in the archive:
 *
 *   <archive>/.usage/<sessionId>.json   one file per Claude Code conversation
 *
 * The folder begins with a dot: the archive tools neither list, search nor open it,
 * so the employees cannot change it and never spend tokens on reading it.
 *
 *  - A conversation is always counted as a whole and replaces its earlier sums, so
 *    a continued one is never added twice. One answer takes several lines in a
 *    transcript, all with the same message id; it counts once.
 *  - Transcripts are read in small pieces, and only what was added since the last
 *    time, so that the page never waits for a long one.
 *  - Sums never go down: a transcript that is gone or cut keeps what was counted.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { hasSecret } from "./archive.mjs";
import { listTranscripts } from "./claude.mjs";

const SESSION = /^[0-9a-f-]{36}$/;
const HEAD = 512 * 1024;
const BOSS_TASK = "Задача от пользователя:\n\n";
const REMINDER = /^Напоминание о твоей роли:\nТы постоянный сотрудник пиксельного офиса\. Тебя зовут (.+?), твоя роль: (.+?)\.\n/;
const BOSS = { who: "boss", name: "Босс", role: "" };

const number = v => (Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
const total = rows => rows.reduce((n, r) => n + r.input + r.output + r.cacheRead + r.cacheWrite, 0);
const pad = n => String(n).padStart(2, "0");
/** the day on this computer's calendar */
const dayOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

function titleOf(text) {
  const s = String(text).split(/Приложенные файлы \(прочитай|Что просит сделать пользователь:\n\n/);
  const t = (/^Тебе передали работу/.test(text) ? s.at(-1) : s[0]).replace(/\s+/g, " ").trim().slice(0, 200);
  return hasSecret(text) ? "Задача (текст скрыт: похоже, в нём есть пароль или ключ)" : t || "Задача";
}

function textOf(rec) {
  const c = rec.message && rec.message.content;
  return typeof c === "string" ? c : Array.isArray(c) ? c.filter(x => x && x.type === "text").map(x => x.text || "").join("\n") : "";
}

const CHUNK = 1024 * 1024, TAIL = 64;
const NOTHING = Buffer.alloc(0);

/** the records of a transcript from the byte `from` on; between the pieces others may work.
    Returns the byte after the last whole line and the bytes before it, by which a file that was written anew is noticed */
async function read(file, wanted, visit, { offset: from = 0, tail = NOTHING } = {}, restart = () => {}) {
  const fh = await fs.promises.open(file, "r");
  try {
    if (tail.length) {
      const was = Buffer.alloc(tail.length), { bytesRead } = await fh.read(was, 0, was.length, from - was.length);
      if (bytesRead < was.length || !was.equals(tail)) { restart(); from = 0; tail = NOTHING; }
    }
    const take = buf => {
      for (const line of buf.toString("utf8").split("\n")) {
        if (!wanted.test(line)) continue;
        let rec;
        try { rec = JSON.parse(line); } catch { continue; }
        if (rec && typeof rec === "object") visit(rec);
      }
    };
    let parts = [], pos = from;                           // the line begun in the earlier pieces
    for (;;) {
      const buf = Buffer.allocUnsafe(CHUNK), { bytesRead } = await fh.read(buf, 0, CHUNK, pos);
      if (!bytesRead) break;
      pos += bytesRead;
      const piece = buf.subarray(0, bytesRead), end = piece.lastIndexOf(10) + 1;
      if (!end) { parts.push(piece); continue; }
      const whole = Buffer.concat([...parts, piece.subarray(0, end)]);
      take(whole);
      from += whole.length;
      tail = Buffer.from(whole.subarray(-TAIL));
      parts = [piece.subarray(end)];
    }
    return { offset: from, tail, rest: Buffer.concat(parts) };
  } finally { await fh.close(); }
}

/** team: see team.mjs */
export function createUsage({ archiveRoot, projectsDir, team }) {
  const dir = path.join(archiveRoot, ".usage");
  const office = crypto.randomUUID().slice(0, 8);         // task numbers start again with every server
  const book = new Map();                                 // session id -> its record
  const files = new Map();                                // transcript -> {offset, tail, messages}, what was read already
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of fs.readdirSync(dir)) {
    const id = name.replace(/\.json$/, "");
    if (!SESSION.test(id) || id === name) continue;
    try {
      const rec = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8"));
      if (!Array.isArray(rec.runs) || !rec.runs.length || !rec.owner || !rec.files
        || !Object.values(rec.files).every(f => Array.isArray(f.rows))) throw new Error("неверный формат");
      book.set(id, rec);
    } catch (e) {
      console.warn(`[pixel-office] Не удалось прочитать расход ${name}: ${e.message}`);
      // kept for a look; the sums are taken from the transcript again if it still exists
      try { fs.renameSync(path.join(dir, name), path.join(dir, `${name}.broken-${Date.now()}`)); } catch { /* in use */ }
    }
  }

  function save(id) {
    const file = path.join(dir, id + ".json"), tmp = `${file}.${process.pid}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(book.get(id)), { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch (e) { fs.rmSync(tmp, { force: true }); console.warn("[pixel-office] usage:", e.message); }
  }

  /** root transcripts of all projects: session id -> file */
  function transcripts() {
    const found = new Map();
    let projects = [];
    try { projects = fs.readdirSync(projectsDir); } catch { /* no sessions yet */ }
    for (const p of projects) {
      let names = [];
      try { names = fs.readdirSync(path.join(projectsDir, p)); } catch { continue; }
      for (const n of names) if (n.endsWith(".jsonl") && SESSION.test(n.slice(0, -6))) found.set(n.slice(0, -6), path.join(projectsDir, p, n));
    }
    return found;
  }

  const member = id => { const m = team.get(id); return { who: "st-" + id, name: m ? m.name : "Бывший сотрудник", role: m ? m.role : "" }; };

  /** old: who it was the last time; someone who left the team keeps the name */
  function ownerOf(meta, owner, old) {
    if (!meta) return owner;                              // internal helpers, e.g. compaction
    const staff = /^staff-(.+)$/.exec(meta.agentType || "");
    if (old && (staff ? !team.get(staff[1]) : !meta.agentType)) return { who: old.who, name: old.name, role: old.role };
    return staff ? member(staff[1]) : { who: "sub", name: String(meta.description || meta.agentType || "Субагент").slice(0, 120), role: "" };
  }

  /** message id -> {u, model, at} of a transcript, null if it cannot be read */
  async function messagesOf(file) {
    const old = files.get(file) || { messages: new Map() };
    const add = to => r => {
      const m = r.message, u = m && m.usage;
      if (r.type === "assistant" && u && m.id) to.set(m.id, { u, model: String(m.model || ""), at: to.get(m.id)?.at || Date.parse(r.timestamp) || 0 });
    };
    try {
      const { offset, tail, rest } = await read(file, /"usage"/, add(old.messages), old, () => old.messages.clear());
      files.set(file, { offset, tail, messages: old.messages });
      if (!rest.length) return old.messages;
      // the last line may be whole already, only without its end; it is read again the next time
      const messages = new Map(old.messages);
      try { add(messages)(JSON.parse(rest.toString("utf8"))); } catch { /* still being written */ }
      return messages;
    } catch { files.delete(file); return null; }
  }

  /** counts one conversation from its transcripts; true if something is new */
  async function count(id, file) {
    const rec = book.get(id), parts = [{ id: "main", file, meta: null }, ...listTranscripts(file)];
    const seen = parts.map(p => { try { return `${p.id}:${fs.statSync(p.file).size}`; } catch { return p.id; } }).join(" ");
    const mark = crypto.createHash("sha256").update(seen).digest("hex").slice(0, 16);
    if (rec.mark === mark) return false;
    for (const part of parts) part.messages = await messagesOf(part.file) || new Map();
    const taken = new Set();                              // a fork begins with a copy of its parent's messages
    for (const part of parts) {
      const sums = new Map();
      for (const [mid, { u, model, at: written }] of part.messages) {
        if (taken.has(mid)) continue;
        taken.add(mid);
        const at = written || rec.runs[0].at;
        const row = { input: number(u.input_tokens), output: number(u.output_tokens), cacheRead: number(u.cache_read_input_tokens), cacheWrite: number(u.cache_creation_input_tokens) };
        if (!total([row])) continue;
        let run = 0;
        while (run + 1 < rec.runs.length && rec.runs[run + 1].at <= at) run++;
        const day = dayOf(at), key = [run, day, model].join(" "), sum = sums.get(key);
        if (sum) { for (const k of Object.keys(row)) sum[k] += row[k]; sum.calls++; } else sums.set(key, { run, day, model, ...row, calls: 1 });
      }
      const rows = [...sums.values()], old = rec.files[part.id];
      if (rows.length && !(old && total(old.rows) > total(rows))) rec.files[part.id] = { ...ownerOf(part.meta, rec.owner, old), rows };
    }
    rec.mark = mark;
    save(id);
    return true;
  }

  /** office conversations from before the counting, or whose record is lost */
  async function recover(id, file) {
    let head = "";
    try {
      const fh = await fs.promises.open(file, "r");
      try {
        const buf = Buffer.alloc(HEAD), { bytesRead } = await fh.read(buf, 0, HEAD, 0);
        head = buf.toString("utf8", 0, bytesRead);
      } finally { await fh.close(); }
    } catch { return; }
    if (!/"entrypoint":"sdk-/.test(head)) return;         // started by hand, not by the office
    const known = team.list().find(m => m.sessionId === id);
    if (!known && !head.includes('"content":' + JSON.stringify(BOSS_TASK).slice(0, -1)) && !head.includes("Напоминание о твоей роли:") && !head.includes("mcp__archive__archive_")) return;
    let owner = known ? member(known.id) : null;
    const runs = [];
    await read(file, /"type":"user"/, r => {
      const text = textOf(r), at = Date.parse(r.timestamp);
      if (r.type !== "user" || r.isMeta || !text || /^\s*<|^\[Request interrupted/.test(text) || !at) return;
      if (!runs.length && text.startsWith(BOSS_TASK)) {
        owner = BOSS;
        runs.push({ id: "old-" + id, title: titleOf(text.slice(BOSS_TASK.length)), at });
      } else if (owner !== BOSS) {
        const said = REMINDER.exec(text), m = said && team.list().find(x => x.name === said[1] && x.role === said[2]);
        if (said && !known) owner = m ? member(m.id) : { who: "gone-" + said[1], name: said[1], role: said[2] };
        runs.push({ id: `old-${id}-${runs.length}`, title: titleOf(said ? text.split("\n\nСообщение пользователя:\n\n").slice(1).join(" ") : text), at });
      }
    });
    if (!runs.length || book.has(id)) return;             // or it was continued in the meantime
    book.set(id, { v: 1, owner: owner || { who: "gone", name: "Сотрудник, имя не сохранилось", role: "" }, runs, files: {} });
    await count(id, file);
  }

  /** everything Claude Code has written since the last time */
  async function readNew() {
    for (const [id, file] of transcripts()) {
      try { if (book.has(id)) await count(id, file); } catch (e) { console.warn("[pixel-office] usage:", e.message); }
    }
  }

  // one after another; those who ask while others wait share the next turn
  let turn = Promise.resolve(), next = null;
  const queued = work => (turn = turn.then(work));
  const refresh = () => (next ||= queued(() => { next = null; return readNew(); }));

  return {
    dir,
    /** before Claude Code starts, so that even a crash leaves a trace; staff: whose own conversation it is */
    begin({ sessionId, task, staff }) {
      const id = task.journalId || `${office}-${task.n}`, rec = book.get(sessionId);
      const run = { id, title: titleOf(task.task), at: Date.now() };
      if (!rec) book.set(sessionId, { v: 1, owner: staff ? member(staff) : BOSS, runs: [run], files: {} });
      else if (rec.runs.at(-1).id === id) return;
      else rec.runs.push(run);
      save(sessionId);
    },
    refresh,
    /** once, when the server starts */
    recover: () => queued(async () => {
      for (const [id, file] of transcripts()) {
        try { if (!book.has(id)) await recover(id, file); } catch (e) { console.warn("[pixel-office] usage:", e.message); }
      }
      await readNew();
    }),
    /** {tasks: [{id, title, at}], rows: [{task, who, name, role, day, model, input, output, cacheRead, cacheWrite, calls}]} */
    report() {
      const tasks = new Map(), rows = [];
      for (const rec of book.values()) {
        for (const r of rec.runs) if (!tasks.has(r.id) || tasks.get(r.id).at > r.at) tasks.set(r.id, { id: r.id, title: r.title, at: r.at });
        for (const f of Object.values(rec.files)) {
          const now = f.who.startsWith("st-") && team.get(f.who.slice(3));
          for (const { run, ...row } of f.rows) rows.push({ task: rec.runs[run].id, who: f.who, name: now ? now.name : f.name, role: now ? now.role : f.role, ...row });
        }
      }
      const used = new Set(rows.map(r => r.task));
      return { tasks: [...tasks.values()].filter(t => used.has(t.id)), rows };
    },
  };
}
