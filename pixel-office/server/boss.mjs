/**
 * Tasks given to the boss: starts a local Claude Code process for them.
 *
 * Only active with `--tasks`. Safety model:
 *  - every request needs the key printed in the server's terminal;
 *  - only folders Claude Code already worked in (or given to --tasks);
 *  - `--restricted`: no shell, no web fetch, no project hooks, plugins or MCP
 *    servers, file tools confined to the folder. There is no way to ask for more
 *    from the page.
 */
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const WIN = process.platform === "win32";
const MAX_FILES = 10;
const MAX_FILES_BYTES = 25 * 1024 * 1024;
const MAX_BODY = 36 * 1024 * 1024;          // base64 of the above plus the text
const MAX_PROMPT = 50000;

const READ_TOOLS = "Agent,Read,Grep,Glob";
const MODES = {
  read: ["--permission-mode", "dontAsk", "--tools", READ_TOOLS],
  edit: ["--permission-mode", "acceptEdits", "--tools", READ_TOOLS + ",Edit,Write,NotebookEdit"],
};

const INSTRUCTIONS = `Ты босс пиксельного офиса: пользователь даёт тебе задачу, а ты раздаёшь её субагентам.
Раздели задачу на самостоятельные части и запусти под каждую подходящего субагента через Agent (обычно от двух до пяти, для мелкой задачи хватит одного).
Поле description пиши коротко, на языке пользователя: это имя сотрудника в офисе.
Не давай двум субагентам менять одни и те же файлы. Дождись всех, проверь результат и дай пользователю короткий итог на его языке.
Команды запускать нельзя. Если без них или без права менять файлы задачу не закончить, скажи, что осталось сделать. Уточняющих вопросов не задавай: ответить на них здесь нельзя, поэтому назови сделанные допущения.`;

function isFile(f) { try { return fs.statSync(f).isFile(); } catch { return false; } }
function isDir(f) { try { return fs.statSync(f).isDirectory(); } catch { return false; } }

/** [command, ...first args] of the Claude Code CLI, or null */
export function findClaude(custom) {
  if (custom) return isFile(custom) ? [custom] : null;
  const dirs = (process.env.PATH || process.env.Path || "").split(path.delimiter).filter(path.isAbsolute);
  dirs.push(path.join(os.homedir(), ".local", "bin"));
  for (const dir of dirs) {
    const exe = path.join(dir, WIN ? "claude.exe" : "claude");
    if (isFile(exe)) return [exe];
    // npm on Windows installs claude.cmd, which needs a shell; run its target.
    if (WIN && isFile(path.join(dir, "claude.cmd"))) {
      const pkg = path.join(dir, "node_modules", "@anthropic-ai", "claude-code");
      if (isFile(path.join(pkg, "bin", "claude.exe"))) return [path.join(pkg, "bin", "claude.exe")];
      if (isFile(path.join(pkg, "cli.js"))) return [process.execPath, path.join(pkg, "cli.js")];
    }
  }
  return null;
}

function gitBranch(folder) {
  for (let dir = folder; ; dir = path.dirname(dir)) {
    let git = path.join(dir, ".git");
    try {
      if (isFile(git)) git = path.resolve(dir, fs.readFileSync(git, "utf8").replace(/^gitdir:\s*/, "").trim());
      if (isDir(git)) {
        const head = fs.readFileSync(path.join(git, "HEAD"), "utf8").trim();
        return head.replace(/^ref: refs\/heads\//, "").slice(0, 200);
      }
    } catch { return ""; }
    if (path.dirname(dir) === dir) return "";
  }
}

/** folders of local Claude Code sessions, most recent first */
function sessionFolders(projectsDir) {
  const found = [];
  let dirs = [];
  try { dirs = fs.readdirSync(projectsDir); } catch { /* no sessions yet */ }
  for (const d of dirs) {
    let best = null;
    try {
      for (const f of fs.readdirSync(path.join(projectsDir, d))) {
        if (!f.endsWith(".jsonl")) continue;
        const file = path.join(projectsDir, d, f), t = fs.statSync(file).mtimeMs;
        if (!best || t > best.t) best = { file, t };
      }
      if (!best) continue;
      const fd = fs.openSync(best.file, "r"), buf = Buffer.alloc(262144);
      const n = fs.readSync(fd, buf, 0, buf.length, 0);
      fs.closeSync(fd);
      const m = /"cwd":("(?:[^"\\]|\\.)*")/.exec(buf.toString("utf8", 0, n));
      if (m) found.push({ path: JSON.parse(m[1]), t: best.t });
    } catch { /* unreadable */ }
  }
  return found.sort((a, b) => b.t - a.t).map(f => f.path);
}

function safeName(name, used) {
  let s = String(name || "").split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "_").replace(/^\.+|[. ]+$/g, "").slice(-120) || "file";
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(s)) s = "_" + s;
  let out = s;
  for (let i = 2; used.has(out.toLowerCase()); i++) out = `${i}-${s}`;
  used.add(out.toLowerCase());
  return out;
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function readJson(req) {
  return new Promise((resolve, rejectBody) => {
    if (!/^application\/json\b/i.test(req.headers["content-type"] || "")) {
      rejectBody(new HttpError(415, "Нужен JSON")); return;
    }
    const chunks = [];
    let size = 0;
    req.on("data", c => {
      size += c.length;
      if (size > MAX_BODY) { chunks.length = 0; rejectBody(new HttpError(413, "Файлы больше 25 МБ")); return; }
      chunks.push(c);
    });
    req.on("error", rejectBody);
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { rejectBody(new HttpError(400, "Неверный запрос")); }
    });
  });
}

export function createBoss({ folder, claudeBin, projectsDir, origins, onChange }) {
  const key = crypto.randomBytes(24).toString("base64url");
  const firstFolder = folder ? path.resolve(folder) : null;
  let child = null, stopping = false;
  let state = { status: "idle" };

  const update = patch => { state = { ...state, ...patch }; onChange(state); };

  function folders() {
    const seen = new Set();
    return [firstFolder, ...sessionFolders(projectsDir)]
      .filter(f => f && path.isAbsolute(f) && isDir(f) && !seen.has(f) && seen.add(f))
      .slice(0, 30).map(f => ({ path: f, branch: gitBranch(f) }));
  }

  function keyOk(req) {
    const given = Buffer.from(String(req.headers["x-office-key"] || ""));
    const want = Buffer.from(key);
    return given.length === want.length && crypto.timingSafeEqual(given, want);
  }

  function killChild() {
    if (!child) return;
    if (WIN) execFile(path.join(process.env.SystemRoot || "C:\\Windows", "System32", "taskkill.exe"), ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {});
    else child.kill("SIGTERM");
  }

  function saveFiles(files) {
    if (!files.length) return { dir: null, names: [] };
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "pixel-office-")));
    const used = new Set(), names = [];
    for (const f of files) {
      const name = safeName(f.name, used);
      fs.writeFileSync(path.join(dir, name), f.data, { flag: "wx", mode: 0o600 });
      names.push(path.join(dir, name));
    }
    return { dir, names };
  }

  function start(body) {
    if (child) throw new HttpError(409, "Босс ещё занят прошлой задачей");
    if (!body || typeof body !== "object") throw new HttpError(400, "Неверный запрос");
    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
    if (!prompt) throw new HttpError(400, "Напишите задачу");
    if (prompt.length > MAX_PROMPT) throw new HttpError(400, "Задача слишком длинная");
    const mode = Object.hasOwn(MODES, body.mode) ? body.mode : null;
    if (!mode) throw new HttpError(400, "Неизвестный режим");
    const place = folders().find(f => f.path === body.folder);
    if (!place) throw new HttpError(400, "Эта папка недоступна");
    const raw = Array.isArray(body.files) ? body.files : [];
    if (raw.length > MAX_FILES) throw new HttpError(400, `Не больше ${MAX_FILES} файлов`);
    const files = raw.map(f => ({ name: f && f.name, data: Buffer.from(String((f && f.data) || ""), "base64") }));
    if (files.reduce((n, f) => n + f.data.length, 0) > MAX_FILES_BYTES) throw new HttpError(413, "Файлы больше 25 МБ");
    const cli = findClaude(claudeBin);
    if (!cli) throw new HttpError(503, "Команда claude не найдена");

    const { dir, names } = saveFiles(files);
    const sessionId = crypto.randomUUID();
    const argv = [...cli.slice(1), "-p", "--output-format", "stream-json", "--verbose",
      "--session-id", sessionId, "--restricted", "--strict-mcp-config",
      ...MODES[mode], "--allowedTools", READ_TOOLS,
      "--append-system-prompt", INSTRUCTIONS, ...(dir ? ["--add-dir", dir] : [])];
    const env = { ...process.env };
    delete env.CLAUDECODE;                    // the server may run inside a session
    const proc = spawn(cli[0], argv, { cwd: place.path, env, windowsHide: true, stdio: "pipe" });
    child = proc;
    stopping = false;
    state = {};
    update({
      status: "running", sessionId, task: prompt, folder: place.path, branch: place.branch,
      mode, files: names.map(n => path.basename(n)), text: "", startedAt: Date.now(),
    });

    let out = "", err = "", failed = false, finished = false;
    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", d => {
      out += d;
      const lines = out.split("\n");
      out = lines.pop();
      for (const line of lines) {
        let r;
        try { r = JSON.parse(line); } catch { continue; }
        if (r.type === "assistant" && !r.parent_tool_use_id && r.message && Array.isArray(r.message.content)) {
          const t = r.message.content.filter(c => c.type === "text").map(c => c.text).join("\n").trim();
          if (t) update({ text: t });
        } else if (r.type === "result") {
          // comes again after each background subagent; the last one counts
          finished = true;
          failed = !!r.is_error;
          const t = typeof r.result === "string" ? r.result.trim() : "";
          if (t) update({ text: t });
        }
      }
    });
    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", d => { err = (err + d).slice(-4000); });
    proc.stdin.on("error", () => {});         // reported through close
    proc.stdin.end("Задача от пользователя:\n\n" + prompt
      + (names.length ? "\n\nПриложенные файлы (прочитай их через Read, передай пути субагентам):\n" + names.join("\n") : ""));

    const end = (code, spawnError) => {
      if (child !== proc) return;
      child = null;
      if (dir) fs.rm(dir, { recursive: true, force: true }, () => {});
      if (stopping) { update({ status: "stopped" }); return; }
      if (!spawnError && code === 0 && finished && !failed) { update({ status: "done" }); return; }
      const why = spawnError ? spawnError.message : (failed && state.text) || err.trim() || state.text || `код ${code}`;
      const command = WIN ? `& "${cli[0]}"` : "claude";
      let hint = "";
      if (/unknown option/i.test(why)) hint = `Claude Code устарел. Выполните в терминале: ${command} update`;
      else if (/log ?in|authenticat|api key/i.test(why)) hint = `Нужно войти в аккаунт. Выполните в терминале: ${command}, затем /login`;
      update({ status: "failed", text: hint ? `${hint}\n\n${why}` : why });
    };
    proc.on("error", e => end(null, e));
    proc.on("close", code => end(code));
    return { ok: true };
  }

  /** handles /api/boss*, after the Host check */
  async function handle(req, res, pathname) {
    const send = (status, obj) => {
      res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      res.end(JSON.stringify(obj));
    };
    try {
      if (!keyOk(req)) throw new HttpError(401, "Нужен ключ");
      if (req.method === "GET" && pathname === "/api/boss") {
        send(200, { claude: !!findClaude(claudeBin), folders: folders() });
        return;
      }
      if (req.method !== "POST") throw new HttpError(405, "Метод не поддерживается");
      if (!origins.has(String(req.headers.origin || "").toLowerCase())) throw new HttpError(403, "Чужой сайт");
      if (pathname === "/api/boss/task") send(200, start(await readJson(req)));
      else if (pathname === "/api/boss/stop") { stopping = !!child; killChild(); send(200, { ok: true }); }
      else throw new HttpError(404, "Не найдено");
    } catch (e) {
      if (!(e instanceof HttpError)) console.warn("[pixel-office] boss:", e.message);
      if (!req.complete) { res.setHeader("Connection", "close"); req.resume(); }
      send(e.status || 500, { error: e instanceof HttpError ? e.message : "Не получилось запустить задачу" });
    }
  }

  return {
    key, handle, kill: () => { if (child) child.kill(); },
    getState: () => state,
    /** transcript of the running task, so the office can follow it */
    sessionId: () => (child ? state.sessionId : null),
  };
}
