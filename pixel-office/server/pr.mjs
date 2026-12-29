/**
 * Pull requests from tasks of the boss (see boss.mjs).
 *
 * The agents get neither git nor the network. A task in the "pr" mode works in its
 * own copy of the project: a detached `git worktree` of the default branch on
 * GitHub, outside the user's folder. The user looks at the changes on the page and
 * presses a button; only then this module commits, pushes a new branch and opens
 * a draft pull request through the `gh` command.
 *
 * The files in a copy were written by an agent, so they are not trusted:
 *  - git gets the repository through GIT_DIR, never from the `.git` file in the copy;
 *  - hooks are off (a project may keep them among its files), and a commit is made
 *    from exactly the tree of files the user has seen;
 *  - git and gh are started by their full path, without a shell.
 */
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { secretName, sensitivePath } from "./secret-policy.mjs";
import { hasSecret } from "./archive.mjs";

const WIN = process.platform === "win32";
const MAX_OUTPUT = 64 * 1024 * 1024;
const MAX_FILE_PATCH = 100e3, MAX_PATCH = 1.5e6;
const SHA = /^[0-9a-f]{40,64}$/;

/** an error with a text for the user */
export class PrError extends Error {}

const isFile = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };

/** full path of a command; the current folder is never searched */
function findCommand(name) {
  const dirs = (process.env.PATH || process.env.Path || "").split(path.delimiter).filter(path.isAbsolute);
  if (WIN) for (const root of [process.env.ProgramFiles, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "Programs")]) {
    if (root) dirs.push(path.join(root, "Git", "cmd"), path.join(root, "GitHub CLI"));
  }
  return dirs.map(d => path.join(d, WIN ? name + ".exe" : name)).find(isFile) || null;
}

function run(file, args, { cwd, env, input, timeout = 120e3 }) {
  return new Promise((resolve, fail) => {
    const child = execFile(file, args, { cwd, env, timeout, maxBuffer: MAX_OUTPUT, windowsHide: true, encoding: "utf8" }, (e, stdout, stderr) => {
      if (!e) { resolve(stdout); return; }
      const why = e.killed ? "команда не ответила вовремя" : (stderr || "").trim().slice(-1500) || e.message.slice(0, 500);
      fail(Object.assign(new Error(why), { stdout, code: e.code }));
    });
    child.stdin.on("error", () => {});        // reported through the exit code
    child.stdin.end(input || "");
  });
}

/** {owner, name} of a github.com address, or null */
export function githubRepo(url) {
  const m = /^(?:https:\/\/(?:[^@/\s]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(url).trim());
  return m && { owner: m[1], name: m[2] };
}

const MAX_SCAN_FILE = 25 * 1024 * 1024;
export const secretContent = text => typeof text === "string" && hasSecret(text);

/** Mandatory refusal for keys and detected secrets; review flags remain
 * separately confirmable for changes such as workflows. */
export function publicationBlock(file,blob) {
  if(file.status==="D")return "";
  if(secretName(file.path.split("/").pop())||sensitivePath(file.path))return "Файл похож на секрет или настройки доступа";
  if(typeof blob!=="string")return "Не удалось полностью проверить файл";
  if(secretContent(blob))return "В файле обнаружен возможный пароль или токен";
  return "";
}

export function risk({ path: file, status }, patch) {
  if (status === "D") return "";
  if (/^\.github\/(workflows|actions)\//i.test(file)) return "GitHub может запустить это сразу после отправки";
  return "";
}

/** dir: where the copies live */
export function createCopies(dir) {
  const copies = new Map();                   // task number -> copy
  const queue = new Map();                    // task number -> the last operation on its copy
  let noHooks = null;

  function git(where, args, opts = {}) {
    const bin = findCommand("git");
    if (!bin) throw new PrError("Не найдена команда git. Установите Git и перезапустите сервер офиса.");
    if (!noHooks) {
      noHooks = path.join(dir, "no-hooks");
      fs.mkdirSync(noHooks, { recursive: true });
    }
    const env = { ...process.env };
    for (const k of Object.keys(env)) if (/^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|PREFIX|OBJECT_DIRECTORY|NAMESPACE|EXTERNAL_DIFF)$/i.test(k)) delete env[k];
    Object.assign(env, { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", LC_ALL: "C" });
    if (where.gitDir) Object.assign(env, { GIT_DIR: where.gitDir, GIT_WORK_TREE: where.dir });
    return run(bin, ["-c", "core.hooksPath=" + noHooks, "-c", "core.fsmonitor=false", "-c", "core.quotePath=false", "-c", "core.longpaths=true", ...args],
      { ...opts, cwd: where.dir, env });
  }
  const line = async (where, args) => (await git(where, args)).trim();

  function gh(args, opts = {}) {
    const bin = findCommand("gh");
    if (!bin) throw new PrError("Не найдена команда gh (GitHub CLI). Установите её: winget install GitHub.cli, затем выполните gh auth login и перезапустите сервер офиса.");
    return run(bin, args, { ...opts, cwd: os.homedir(), env: { ...process.env, GH_PROMPT_DISABLED: "1", NO_COLOR: "1" } });
  }
  const api = async (args, body) => JSON.parse(await gh(["api", "--hostname", "github.com", ...args, ...(body ? ["--input", "-"] : [])],
    { input: body ? JSON.stringify(body) : "" }));

  /** operations on one copy never overlap */
  function once(n, fn) {
    const next = (queue.get(n) || Promise.resolve()).then(fn);
    queue.set(n, next.catch(() => {}));
    return next;
  }

  const metaFile = c => c.dir + ".json";
  function save(c) {
    fs.writeFileSync(metaFile(c), JSON.stringify({ gitDir: c.gitDir, common: c.common, dir: c.dir, sent: c.sent, base: c.base, pid: process.pid }));
  }

  /** makes the copy for a task: a fresh default branch of the project's GitHub repository */
  async function create(n, folder) {
    const at = { dir: folder };
    let top, prefix, common;
    try {
      top = await line(at, ["rev-parse", "--show-toplevel"]);
      prefix = await line(at, ["rev-parse", "--show-prefix"]);
      common = path.resolve(folder, await line(at, ["rev-parse", "--git-common-dir"]));
    } catch (e) {
      if (e instanceof PrError) throw e;
      throw new PrError("Это не папка git-проекта, PR отсюда не создать.\n\n" + e.message);
    }
    const url = await line(at, ["remote", "get-url", "origin"]).catch(() => "");
    const pushUrl = await line(at, ["remote", "get-url", "--push", "origin"]).catch(() => "");
    const repo = githubRepo(url), pushRepo = githubRepo(pushUrl);
    if (!repo) throw new PrError("У проекта нет репозитория origin на github.com.");
    if (!pushRepo || (pushRepo.owner + "/" + pushRepo.name).toLowerCase() !== (repo.owner + "/" + repo.name).toLowerCase()) {
      throw new PrError("У origin разные адреса для загрузки и отправки. Такой проект пока не поддерживается.");
    }
    // a filter is a command that git runs on the files; it may well be one of the files
    const filters = await line(at, ["config", "--local", "--get-regexp", "^filter\\..*\\.(clean|smudge|process)$"]).catch(() => "");
    if (filters.split("\n").some(l => l && !/^\S+ git-lfs /.test(l))) throw new PrError("В настройках git этого проекта есть свои фильтры файлов. Такой проект пока не поддерживается.");
    // better now than after the agents have done their work
    await line(at, ["var", "GIT_AUTHOR_IDENT"]).catch(e => {
      if (e instanceof PrError) throw e;
      throw new PrError("Git не знает вашего имени. Выполните git config --global user.name и user.email.");
    });
    await gh(["auth", "status", "--hostname", "github.com"]).catch(e => {
      if (e instanceof PrError) throw e;
      throw new PrError("GitHub CLI не вошёл в аккаунт. Выполните в терминале: gh auth login\n\n" + e.message);
    });

    let branch, base;
    try {
      const head = await git(at, ["ls-remote", "--symref", "origin", "HEAD"]);
      branch = (/^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(head) || [])[1];
      if (!branch) throw new PrError("В репозитории на GitHub ещё нет основной ветки.");
      await git(at, ["fetch", "--no-tags", "origin", `+refs/heads/${branch}:refs/remotes/origin/${branch}`], { timeout: 600e3 });
      base = await line(at, ["rev-parse", "--verify", `refs/remotes/origin/${branch}^{commit}`]);
    } catch (e) {
      if (e instanceof PrError) throw e;
      throw new PrError("Не получилось загрузить проект с GitHub.\n\n" + e.message);
    }

    const id = crypto.randomBytes(4).toString("hex");
    fs.mkdirSync(dir, { recursive: true });
    const copyDir = path.join(fs.realpathSync(dir), `${repo.name.slice(0, 40)}-${id}`);
    const c = {
      dir: copyDir, common, top, repo: `${repo.owner}/${repo.name}`, base, baseBranch: branch,
      branch: `pixel-office/task-${n}-${id}`, sent: null, url: null, number: null, gitDir: null,
    };
    try {
      await git(at, ["worktree", "add", "--detach", copyDir, base], { timeout: 600e3 });
      c.gitDir = await line({ dir: copyDir }, ["rev-parse", "--absolute-git-dir"]);
      save(c);
    } catch (e) {
      await remove(c).catch(() => {});
      throw new PrError("Не получилось сделать копию проекта.\n\n" + e.message);
    }
    // the same subfolder the user chose, when GitHub has it
    const sub = path.join(copyDir, prefix);
    c.cwd = fs.existsSync(sub) ? sub : copyDir;
    copies.set(n, c);
    return c;
  }

  async function remove(c) {
    if (c.gitDir && fs.existsSync(c.dir)) {   // git refuses when this file was changed
      fs.rmSync(path.join(c.dir, ".git"), { recursive: true, force: true });
      fs.writeFileSync(path.join(c.dir, ".git"), `gitdir: ${c.gitDir}\n`);
    }
    await git({ dir: path.dirname(c.common) }, ["--git-dir=" + c.common, "worktree", "remove", "--force", c.dir]);
    fs.rmSync(metaFile(c), { force: true });
  }

  const need = n => {
    const c = copies.get(n);
    if (!c) throw new PrError("Копии проекта для этой задачи уже нет.");
    return c;
  };

  /** stages everything: {tree, from}; `from` is what GitHub has already */
  async function stage(c) {
    await git(c, ["add", "-A", "--", "."]);
    return { tree: await line(c, ["write-tree"]), from: c.url ? c.sent : c.base };
  }

  const count = n => once(n, async () => {
    const c = need(n), { tree, from } = await stage(c);
    return (await git(c, ["diff-tree", "-r", "-z", "--name-only", "--no-renames", from, tree])).split("\0").filter(Boolean).length;
  });

  /** everything that is not in the pull request yet */
  async function read(c) {
    const { tree, from } = await stage(c);
    const args = ["diff-tree", "-r", "--no-renames", "--no-ext-diff", "--no-textconv"];
    const names = (await git(c, [...args, "-z", "--name-status", from, tree])).split("\0");
    const stats = (await git(c, [...args, "-z", "--numstat", from, tree])).split("\0").filter(Boolean).map(l => l.split("\t"));
    const files = [];
    for (let i = 0; i + 1 < names.length; i += 2) files.push({ status: names[i][0], path: names[i + 1] });
    const patch = files.length ? await git(c, [...args, "-p", from, tree]) : "";
    // a type change (file to link) gives two parts; then the parts can't be matched by order
    const parts = patch.split(/^(?=diff --git )/m).filter(Boolean);
    const matched = parts.length === files.length;
    let room = MAX_PATCH;
    for(let i=0;i<files.length;i++){
      const f=files[i], [add,del]=stats[i]||[], text=matched?parts[i]:patch;
      f.binary=add==="-";f.add=Number(add)||0;f.del=Number(del)||0;
      // Inspect the exact staged object, not just the visible/truncated diff.
      // Never send detected secrets back in a preview, including deleted values.
      let blob=null;
      if(f.status!=="D"&&!publicationBlock(f,"")){
        try{
          const object=tree+":"+f.path;
          const size=Number(await line(c,["cat-file","-s",object]));
          if(Number.isSafeInteger(size)&&size>=0&&size<=MAX_SCAN_FILE)
            blob=await git(c,["cat-file","blob",object]);
        }catch{/* fail closed */}
      }
      f.blocked=publicationBlock(f,blob);
      f.risk=f.blocked||risk(f,text);
      const hide=!!f.blocked||secretName(f.path.split("/").pop())||
        text.split("\n").some(l=>/^[+-]/.test(l)&&secretContent(l.slice(1)));
      const lines=hide?"":matched?text.slice(Math.max(0,text.search(/^@@ /m))):text;
      const size=Math.max(0,Math.min(lines.length,MAX_FILE_PATCH,room));room-=size;
      f.patch=lines.slice(0,size);f.cut=!hide&&size<lines.length;f.redacted=hide;
    }
    return { tree, files };
  }

  const info = c => ({ repo: c.repo, branch: c.branch, base: c.baseBranch, url: c.url, number: c.number, dir: c.dir });
  const changes = n => once(n, async () => { const c = need(n); return { ...info(c), ...(await read(c)) }; });

  /** the only way to GitHub: called when the user presses the button */
  const publish = (n, { tree, title, body, confirmed }) => once(n, async () => {
    const c = need(n), now = await read(c);
    if (!SHA.test(String(tree)) || now.tree !== tree) throw new PrError("Правки изменились после просмотра. Откройте их заново.");
    if (!now.files.length) throw new PrError("Новых правок нет.");
    if (now.files.some(f=>f.blocked)) throw new PrError("Публикация заблокирована: в правках есть секреты или непроверяемый файл. Исправьте его и снова просмотрите правки.");
    if (secretContent(title)||secretContent(body)) throw new PrError("В заголовке или описании обнаружен возможный секрет.");
    if (now.files.some(f => f.risk) && !confirmed) throw new PrError("Подтвердите файлы, отмеченные предупреждением.");
    if (c.url) {
      const pr = await api([`repos/${c.repo}/pulls/${c.number}`]).catch(e => { throw new PrError("GitHub не ответил.\n\n" + e.message); });
      if (pr.state !== "open") throw new PrError("Этот PR уже закрыт или принят. Для новых правок дайте новую задачу.");
    }

    // a retry after a failed push or a failed request goes on from where it stopped
    const head = await line(c, ["rev-parse", "HEAD"]);
    let commit = head;
    if (await line(c, ["rev-parse", "HEAD^{tree}"]) !== tree) {
      commit = await line(c, ["commit-tree", tree, "-p", head, "-m", title]);
      await git(c, ["update-ref", "--no-deref", "HEAD", commit, head]);
    }
    if (c.sent !== commit) {
      try {
        // Worktree code and local hooks are untrusted; keep hooks off for this
        // controlled path. Exact-tree and mandatory staged-secret checks above cannot be skipped.
        await git(c, ["push", "--no-verify", "origin", `${commit}:refs/heads/${c.branch}`], { timeout: 600e3 });
      } catch (e) {
        throw new PrError((/\[rejected\]|non-fast-forward/.test(e.message) ? "Ветку на GitHub уже изменил кто-то другой, поэтому правки не отправлены."
          : "Не получилось отправить ветку на GitHub. PR не создан.") + "\n\n" + e.message);
      }
      c.sent = commit;
      save(c);
    }
    let draft = true;
    if (!c.url) {
      const owner = c.repo.split("/")[0], request = { title, body, head: c.branch, base: c.baseBranch, draft: true };
      let pr;
      try {
        // the answer to the previous attempt may have been lost
        [pr] = await api([`repos/${c.repo}/pulls?state=open&head=${encodeURIComponent(owner + ":" + c.branch)}`]);
        if (!pr) {
          pr = await api(["-X", "POST", `repos/${c.repo}/pulls`], request).catch(e => {
            // private repositories on the free plan have no drafts
            if (!/draft pull requests are not supported/i.test(e.message + e.stdout)) throw e;
            return api(["-X", "POST", `repos/${c.repo}/pulls`], { ...request, draft: false });
          });
        }
      } catch (e) {
        throw new PrError("Ветка отправлена, но PR не создан. Нажмите кнопку ещё раз.\n\n" + e.message);
      }
      draft = !!pr.draft;
      c.number = Number(pr.number);
      c.url = `https://github.com/${c.repo}/pull/${c.number}`;
    }
    return { ...info(c), draft };
  });

  const discard = n => once(n, async () => {
    const c = need(n);
    try { await remove(c); } catch (e) { throw new PrError("Не получилось удалить копию проекта. Возможно, её файлы открыты в другой программе.\n\n" + e.message); }
    copies.delete(n);
  });

  /** at start: copies left by a stopped server; those with unsent changes stay */
  async function cleanUp() {
    const left = [];
    let names = [];
    try { names = fs.readdirSync(dir).filter(f => f.endsWith(".json")); } catch { /* no copies yet */ }
    for (const name of names) {
      let c;
      try { c = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")); } catch { continue; }
      if (alive(c.pid)) continue;             // another office is running
      try {
        if (!fs.existsSync(c.dir)) { fs.rmSync(path.join(dir, name), { force: true }); continue; }
        const { tree } = await stage(c);
        const known = await line(c, ["rev-parse", (c.sent || c.base) + "^{tree}"]);
        if (tree === known) await remove(c); else left.push(c.dir);
      } catch { left.push(c.dir); }
    }
    return left;
  }
  function alive(pid) {
    if (!pid || pid === process.pid) return false;
    try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; }
  }

  return { get: n => copies.get(n), create, count, changes, publish, discard, cleanUp };
}
