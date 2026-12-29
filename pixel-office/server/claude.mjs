/**
 * Claude Code transcripts (local sessions only), read-only.
 *
 *   <projects>/<project>/<sessionId>.jsonl                      root session
 *   <projects>/<project>/<sessionId>/subagents/agent-<id>.jsonl  one per subagent
 *   <projects>/<project>/<sessionId>/subagents/agent-<id>.meta.json
 *
 * This module only finds files and turns records into plain events; the
 * office state lives in server.mjs.
 */
import fs from "node:fs";
import path from "node:path";

const DAY_MS = 864e5;

function entries(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
}
function mtime(file) {
  try { return fs.statSync(file).mtimeMs; } catch { return 0; }
}

/* The office looks at its subagents more than once a second, and opening a file is
   slow when an antivirus checks it (Windows). These notes are written once, so they
   are read again only after a while. */
const META_MS = 30e3;
const metas = new Map();                      // file -> {at, meta}

function metaOf(file) {
  const known = metas.get(file);
  if (known && Date.now() - known.at < META_MS) return known.meta;
  let meta = null;
  try { meta = JSON.parse(fs.readFileSync(file, "utf8")); } catch { metas.delete(file); return null; }   // older versions have no meta file
  if (metas.size > 5000) metas.clear();
  metas.set(file, { at: Date.now(), meta });
  return meta;
}

/** every other transcript of a root session, internal helpers too (meta: null): [{id, file, meta}] */
export function listTranscripts(rootFile) {
  const out = [];
  const walk = (dir, depth) => {
    for (const e of entries(dir)) {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 2) walk(file, depth + 1); continue; }
      const m = /^agent-(.+)\.jsonl$/.exec(e.name);
      if (!m) continue;
      const meta = metaOf(file.replace(/\.jsonl$/, ".meta.json"));
      // Internal helpers (compaction etc.) have a non-hex id and no meta file.
      out.push({ id: m[1], file, meta: meta || (/^[0-9a-f]+$/.test(m[1]) ? {} : null) });
    }
  };
  walk(path.join(rootFile.replace(/\.jsonl$/, ""), "subagents"), 0);
  return out;
}

/** every subagent transcript of a root session: [{id, file, meta, mtime}] */
export function listSubagents(rootFile) {
  return listTranscripts(rootFile).filter(t => t.meta).map(t => ({ ...t, mtime: mtime(t.file) }));
}

/** most recently active root session, or null: {id, file, mtime} */
export function newestSession(projectsDir) {
  let best = null;
  for (const p of entries(projectsDir)) {
    if (!p.isDirectory()) continue;
    const dir = path.join(projectsDir, p.name);
    for (const e of entries(dir)) {
      const m = /^([0-9a-f-]{36})\.jsonl$/.exec(e.name);
      if (!m) continue;
      const file = path.join(dir, e.name);
      let t = mtime(file);
      if (Date.now() - t > 4 * DAY_MS) continue;
      // the root file is quiet while background subagents work
      for (const a of entries(path.join(dir, m[1], "subagents"))) {
        if (a.name.endsWith(".jsonl")) t = Math.max(t, mtime(path.join(dir, m[1], "subagents", a.name)));
      }
      if (!best || t > best.mtime) best = { id: m[1], file, mtime: t };
    }
  }
  return best;
}

/** root transcript of a known session id, or null */
export function sessionFile(projectsDir, id) {
  for (const p of entries(projectsDir)) {
    const file = path.join(projectsDir, p.name, id + ".jsonl");
    if (p.isDirectory() && fs.existsSync(file)) return file;
  }
  return null;
}

function contentText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.filter(c => c && c.type === "text").map(c => c.text || "").join("\n");
}

/** short label for a tool call; never includes commands or file contents */
function toolLabel(c) {
  const i = c.input || {};
  const file = i.file_path || i.notebook_path;
  const detail = i.description || (typeof file === "string" && file.split(/[\\/]/).pop())
    || i.pattern || i.query || "";
  return detail ? `${c.name}: ${String(detail).slice(0, 160)}` : String(c.name);
}

/** events of one record of a subagent transcript */
export function agentEvents(rec) {
  const out = [];
  const msg = rec.message;
  if (!msg || (rec.type !== "user" && rec.type !== "assistant")) return out;
  if (rec.type === "user") {
    // a follow-up from the main agent puts a finished subagent back to work
    if (rec.isMeta) return rec.origin && rec.origin.kind === "coordinator" ? [{ kind: "active" }] : out;
    const text = contentText(msg.content).trim();
    if (text.startsWith("[Request interrupted by user")) out.push({ kind: "failed", reason: "остановлен пользователем" });
    else if (text && !text.startsWith("<")) out.push({ kind: "prompt", text });
    else out.push({ kind: "active" });
    return out;
  }
  const blocks = Array.isArray(msg.content) ? msg.content : [];
  const text = contentText(msg.content).trim();
  if (rec.isApiErrorMessage) return [{ kind: "failed", reason: text || "API" }];
  const tools = blocks.filter(c => c && c.type === "tool_use");
  const done = msg.stop_reason === "end_turn" && !!text;
  if (!done) out.push({ kind: "active" });
  if (text) out.push({ kind: "text", text });
  for (const c of tools) out.push({ kind: "text", text: toolLabel(c), tool: true });
  if (done) out.push({ kind: "completed" });
  return out;
}

/** outcome of a subagent reported in its parent's transcript, or null */
export function parentOutcome(rec) {
  const r = rec.toolUseResult;
  if (rec.type === "user" && r && typeof r === "object" && r.agentId && r.status === "completed") {
    return { id: String(r.agentId), ok: true };
  }
  if (rec.type !== "user" || rec.isMeta) return null;
  const text = contentText(rec.message && rec.message.content).trim();
  if (!text.startsWith("<task-notification>")) return null;
  const tag = name => (new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text) || [])[1] || "";
  const id = tag("task-id").trim(), status = tag("status").trim();
  if (!id || !status) return null;
  if (status === "completed") return { id, ok: true };
  if (/^(failed|killed|stopped|cancell?ed)$/.test(status)) return { id, ok: false, reason: tag("summary").trim() || status };
  return null;
}
