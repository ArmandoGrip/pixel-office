/**
 * The knowledge archive: a plain folder (~/.pixel-office/archive) with notes,
 * documents and diagrams about the projects, shared by all employees.
 *
 * The files themselves are the truth: whatever a person puts into the folder is in
 * the archive. Used by the page (through boss.mjs) and by archive-mcp.mjs, which
 * runs as a separate process for every Claude Code run, hence the lock.
 *
 *  - nothing outside the folder can be named: see cleanPath, links are not followed;
 *  - every replaced or deleted file is kept in .history, together with a journal;
 *  - an existing document is replaced only by someone who has seen its last version;
 *  - files with keys and texts that contain passwords or tokens are refused;
 *  - the closed sections (sections.mjs) are seen only through an archive opened for them.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { sectionByFolder, sectionById } from "./sections.mjs";

export const REGULATION_PATH = "Регламент работы офиса.md";
const regulationPath = parts => parts.length===1 && parts[0].toLowerCase()===REGULATION_PATH.toLowerCase();
export const MAX_FILE = 25 * 1024 * 1024;
export const MAX_TEXT = 1024 * 1024;
const MAX_DEPTH = 6, MAX_PATH = 160, KEEP_VERSIONS = 50, MAX_LISTED = 5000;
const MAX_KEPT = 20e6;                        // characters kept in memory for the search
const HISTORY = ".history";

const TEXT = new Set(("md txt csv tsv json yaml yml xml html svg mmd puml drawio excalidraw sql log ini conf toml "
  + "js mjs cjs ts tsx jsx py cs java go rs rb php sh ps1 bat css").split(" "));
const MIME = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml", pdf: "application/pdf" };
const FORBIDDEN = /(^|\.)env(\.|$)|\.(pem|key|pfx|p12|p8|jks|keystore|kdbx?|ppk|ovpn|exe|dll|msi|scr|lnk|com)$|^(id_(rsa|dsa|ecdsa|ed25519)|credentials(\.json)?|\.?netrc|\.?npmrc|\.?pgpass)$/i;

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY/,
  /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|glpat-[\w-]{20,}|sk-[\w-]{24,}|AKIA[A-Z0-9]{16}|xox[abprs]-[\w-]{20,}|AIza[\w-]{35})/,
  /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/,                                   // Telegram bot
  /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,}/,                        // JWT
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@<>{}$*]*:(?![*<{$%.x])[^\s/@]{4,}@/i,  // login:password in an address
];
/* "password = value"; placeholders, references and descriptions are fine */
const ASSIGNED = /(?:\b[\w-]{0,80}(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key)|парол[ья]|токен|секретный ключ)["'`*]*\s*[:=]\s*["'`*]*([^\s"'`,;]{8,})/giu;
const PLACEHOLDER = /^[<{$%*.([]|\*{3}|\.{3}|…|^(x+|your|change|example|placeholder|process\.|os\.|env|settings|config|null|none|undefined|string|required|optional)/i;

export class ArchiveError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

export function hasSecret(text) {
  if (SECRETS.some(re => re.test(text))) return true;
  for (const m of text.matchAll(ASSIGNED)) {
    // an ordinary word is a description, a password has something else in it
    if (!PLACEHOLDER.test(m[1]) && /\d|[!@#$%^&+]/.test(m[1])) return true;
  }
  return false;
}

/** "Core/Схема базы.md" -> its parts, or an error */
export function cleanPath(value) {
  const parts = String(value ?? "").normalize("NFC").replace(/\\/g, "/").split("/").map(s => s.trim()).filter(Boolean);
  const all = parts.join("/");
  if (!parts.length) throw new ArchiveError("Укажите название документа");
  if (parts.length > MAX_DEPTH || all.length > MAX_PATH) throw new ArchiveError("Слишком длинный путь");
  for (const s of parts) {
    if (/^\.|\.$|[\u0000-\u001f\u007f<>:"|?*]/.test(s) || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)) {
      throw new ArchiveError(`Недопустимое имя: ${s.slice(0, 60)}`);
    }
  }
  if (FORBIDDEN.test(parts.at(-1))) throw new ArchiveError("Файлы с ключами, настройками доступа и программы в архиве не хранятся");
  return parts;
}

const extension = name => path.extname(name).slice(1).toLowerCase();
const hash = data => crypto.createHash("sha256").update(data).digest("hex").slice(0, 12);
const lstat = f => { try { return fs.lstatSync(f); } catch { return null; } };

/**
 * scope: null for everything (the page), "" for all but the closed sections, or the id
 * of the one closed section that can be seen
 */
export function createArchive(root, { scope = null, regulationWriter = false } = {}) {
  root = path.resolve(root);
  const history = path.join(root, HISTORY), journal = path.join(history, "journal.jsonl");
  fs.mkdirSync(history, { recursive: true, mode: 0o700 });
  root = fs.realpathSync(root);

  /** the full name; no part of it may be a link leading somewhere else */
  function locate(parts) {
    let file = root;
    for (const [i, part] of parts.entries()) {
      file = path.join(file, part);
      const st = lstat(file);
      if (!st) continue;
      if (st.isSymbolicLink()) throw new ArchiveError("Ссылки в архиве не поддерживаются");
      if (i < parts.length - 1 && !st.isDirectory()) throw new ArchiveError(`${part} — это документ, а не раздел`);
      if (i === parts.length - 1 && !st.isFile()) throw new ArchiveError(`${part} — это раздел, а не документ`);
    }
    return file;
  }

  /** the closed section these parts lead to; the disk may know the folder by another name */
  function sectionOf([first]) {
    try {
      const real = fs.realpathSync.native(path.join(root, first));
      if (path.dirname(real) === fs.realpathSync.native(root)) first = path.basename(real);
    } catch { /* not there yet */ }
    return sectionByFolder(first);
  }
  const visible = parts => scope === null || (sectionOf(parts)?.id || "") === scope;

  /** cleanPath, and the document must be in sight */
  function check(value) {
    const parts = cleanPath(value);
    if (visible(parts)) return parts;
    if (scope) throw new ArchiveError(`Здесь доступен только раздел «${sectionById(scope).folder}», путь начинается с ${sectionById(scope).folder}/`, 403);
    const s = sectionOf(parts);
    throw new ArchiveError(`Раздел «${s.title}» закрыт: его видят сотрудники этого отдела и босс. Остальным он открывается, когда пользователь прямо просит в задаче, например: «${s.example}»`, 403);
  }

  function protectRegulation(parts) {
    let reserved=regulationPath(parts);
    if(!reserved&&parts.length===1){try{reserved=regulationPath([path.basename(fs.realpathSync.native(path.join(root,parts[0])))]);}catch{}}
    if (reserved && !regulationWriter) throw new ArchiveError("Регламент изменяется только через утверждение шефа в редакторе регламента.",403);
  }

  function locked(work) {
    const lock = path.join(history, "lock"), until = Date.now() + 5000;
    for (;;) {
      try { fs.mkdirSync(lock); break; } catch (e) {
        if (!["EEXIST", "EPERM", "EACCES"].includes(e.code)) throw e;
        const st = lstat(lock);
        if (st && Date.now() - st.mtimeMs > 15000) { try { fs.rmdirSync(lock); } catch { /* somebody else did */ } continue; }
        if (Date.now() > until) throw new ArchiveError("Архив сейчас занят, повторите ещё раз", 409);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
      }
    }
    try { return work(); } finally { try { fs.rmdirSync(lock); } catch { /* gone */ } }
  }

  function note(entry) { fs.appendFileSync(journal, JSON.stringify({ t: Date.now(), ...entry }) + "\n", { mode: 0o600 }); }

  function readJournal() {
    let text = "";
    try { text = fs.readFileSync(journal, "utf8"); } catch { /* nothing written yet */ }
    const out = [];
    for (const line of text.split("\n")) { try { if (line) out.push(JSON.parse(line)); } catch { /* cut line */ } }
    return out;
  }

  const versionsDir = parts => path.join(history, "files", ...parts);
  function versions(parts) {
    let names = [];
    try { names = fs.readdirSync(versionsDir(parts)); } catch { /* never replaced */ }
    return names.map(name => ({ name, m: /^(\d{13})-([0-9a-f]{12})$/.exec(name) })).filter(v => v.m)
      .map(({ name, m }) => ({ id: name, t: Number(m[1]), version: m[2] })).sort((a, b) => b.t - a.t);
  }

  /** puts the present file aside; it is copied, so that it never disappears halfway */
  function keep(parts, file) {
    const dir = versionsDir(parts), old = versions(parts);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const data = fs.readFileSync(file);
    fs.writeFileSync(path.join(dir, `${Math.max(Date.now(), (old[0]?.t || 0) + 1)}-${hash(data)}`), data, { mode: 0o600 });
    for (const v of old.slice(KEEP_VERSIONS - 1)) fs.rmSync(path.join(dir, v.id), { force: true });
  }

  function walk(visit) {
    let left = MAX_LISTED;
    const go = (dir, parts) => {
      let items = [];
      try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const item of items) {
        const next = [...parts, item.name];
        if (!parts.length && !visible(next)) continue;
        if (item.isDirectory()) { if (!item.name.startsWith(".") && next.length < MAX_DEPTH) go(path.join(dir, item.name), next); continue; }
        if (!item.isFile()) continue;         // links included
        try { cleanPath(next.join("/")); } catch { continue; }
        if (left-- <= 0) return;
        visit(next, path.join(dir, item.name));
      }
    };
    go(root, []);
  }

  function list() {
    const by = new Map();
    for (const e of readJournal()) by.set(e.path, e);
    const out = [];
    walk((parts, file) => {
      const st = lstat(file), p = parts.join("/");
      if (st) out.push({ path: p, size: st.size, changed: Math.round(st.mtimeMs), by: by.get(p)?.by || "" });
    });
    return out.sort((a, b) => a.path.localeCompare(b.path, "ru"));
  }

  function read(value) {
    const parts = check(value), file = locate(parts), st = lstat(file);
    if (!st) throw new ArchiveError("Такого документа нет", 404);
    if (st.size > MAX_FILE) throw new ArchiveError("Файл больше 25 МБ", 413);
    const data = fs.readFileSync(file), ext = extension(file);
    // a file of an unknown kind is text if it looks like text
    const isText = data.length <= MAX_TEXT && !data.includes(0) && (TEXT.has(ext) || (!MIME[ext] && !data.toString("utf8").includes("\ufffd")));
    return { path: parts.join("/"), data, isText, mime: MIME[ext] || (isText ? "text/plain" : "application/octet-stream"), version: hash(data), changed: Math.round(st.mtimeMs) };
  }

  /** version: the version the writer has seen, required to replace a document */
  function write(value, data, { by = "", version = null, action = "save" } = {}) {
    const parts = check(value); protectRegulation(parts);
    data = Buffer.isBuffer(data) ? data : Buffer.from(String(data), "utf8");
    if (data.length > MAX_FILE) throw new ArchiveError("Файл больше 25 МБ", 413);
    if (hasSecret(data.toString(data.includes(0) ? "latin1" : "utf8"))) {
      throw new ArchiveError("Похоже, внутри есть пароль, ключ или токен. Замените его на описание, где он хранится, и сохраните снова");
    }
    return locked(() => {
      const file = locate(parts), p = parts.join("/");
      const now = lstat(file) ? hash(fs.readFileSync(file)) : null;
      if (now && now !== version) {
        throw new ArchiveError(version ? "Документ уже изменил кто-то другой. Прочитайте его заново и внесите свои правки"
          : "Такой документ уже есть. Прочитайте его и дополните, указав version", 409);
      }
      if (now === hash(data)) return { path: p, version: now, created: false };
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
      if (now) keep(parts, file);
      const tmp = path.join(history, `tmp-${process.pid}-${crypto.randomBytes(4).toString("hex")}`);
      try {
        fs.writeFileSync(tmp, data, { mode: 0o600 });
        fs.renameSync(tmp, file);
      } finally { fs.rmSync(tmp, { force: true }); }
      note({ path: p, action, by, version: hash(data) });
      return { path: p, version: hash(data), created: !now };
    });
  }

  function remove(value, { by = "" } = {}) {
    const parts = check(value); protectRegulation(parts);
    return locked(() => {
      const file = locate(parts);
      if (!lstat(file)) throw new ArchiveError("Такого документа нет", 404);
      keep(parts, file);
      fs.rmSync(file);
      note({ path: parts.join("/"), action: "delete", by });
      // an empty section is of no use
      for (let dir = path.dirname(file); dir !== root; dir = path.dirname(dir)) { try { fs.rmdirSync(dir); } catch { break; } }
    });
  }

  /** older versions of a document, also of a deleted one, the newest first */
  function versionList(value) {
    const parts = check(value), by = new Map();
    for (const e of readJournal()) if (e.path === parts.join("/") && e.version) by.set(e.version, e);
    return versions(parts).map(v => ({ id: v.id, replaced: v.t, by: by.get(v.version)?.by || "", saved: by.get(v.version)?.t || null }));
  }

  function restore(value, id, { by = "" } = {}) {
    const parts = check(value); protectRegulation(parts);
    if (!versions(parts).some(v => v.id === id)) throw new ArchiveError("Такой версии нет", 404);
    const data = fs.readFileSync(path.join(versionsDir(parts), id)), file = locate(parts);
    return write(value, data, { by, action: "restore", version: lstat(file) ? hash(fs.readFileSync(file)) : null });
  }

  function deleted() {
    const last = new Map();
    for (const e of readJournal()) last.set(e.path, e);
    return [...last.values()].filter(e => e.action === "delete").sort((a, b) => b.t - a.t).slice(0, 100)
      .filter(e => { try { return visible(cleanPath(e.path)) && !lstat(locate(cleanPath(e.path))) && versions(cleanPath(e.path)).length; } catch { return false; } })
      .map(e => ({ path: e.path, t: e.t, by: e.by }));
  }

  const plain = s => s.toLowerCase().replace(/ё/g, "е");
  const texts = new Map();                    // file -> {mark, text, low}: read again only when it changes
  let kept = 0;

  function textFor(file) {
    const none = { text: "", low: "" };
    try {
      if (!TEXT.has(extension(file))) return none;
      const st = lstat(file), mark = `${st.size} ${st.mtimeMs} ${st.ctimeMs}`, old = texts.get(file);
      if (old && old.mark === mark) return old;
      if (old) { texts.delete(file); kept -= old.text.length; }
      if (st.size > MAX_TEXT) return none;
      const text = fs.readFileSync(file, "utf8"), now = { mark, text, low: plain(text) };
      if (kept + text.length <= MAX_KEPT) { texts.set(file, now); kept += text.length; }
      return now;
    } catch { return none; }                  // gone
  }

  /** documents with all the words in the name or in the text */
  function search(query, limit = 30) {
    // endings differ in Russian, so long words are compared without them
    const words = (plain(String(query)).match(/[\p{L}\p{N}_-]+/gu) || []).slice(0, 12).map(w => (w.length > 5 ? w.slice(0, -2) : w));
    if (!words.length) throw new ArchiveError("Напишите, что искать");
    const found = [], present = new Set();
    walk((parts, file) => {
      present.add(file);
      const name = plain(parts.join("/"));
      const { text, low } = textFor(file);
      if (!words.every(w => name.includes(w) || low.includes(w))) return;
      const original = text.split("\n");
      const lines = low.split("\n").map((line, i) => ({ n: i + 1, hits: words.filter(w => line.includes(w)).length }))
        .filter(l => l.hits).sort((a, b) => b.hits - a.hits || a.n - b.n).slice(0, 3).sort((a, b) => a.n - b.n);
      found.push({ path: parts.join("/"), score: words.filter(w => name.includes(w)).length * 3 + (lines[0]?.hits || 0), lines: lines.map(l => ({ n: l.n, text: original[l.n - 1].trim().slice(0, 240) })) });
    });
    for (const [file, { text }] of texts) if (!present.has(file)) { texts.delete(file); kept -= text.length; }
    return found.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path, "ru")).slice(0, limit).map(({ score, ...f }) => f);
  }

  return { root, check, list, read, write, remove, versions: versionList, restore, deleted, search };
}
