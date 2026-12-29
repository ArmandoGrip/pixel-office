/* task window: give the boss a task with files, watch it, stop it.
   The key comes from the link printed in the server's terminal. */
"use strict";

/** the models an agent can work on, see server/models.mjs */
const Models = {
  names: { haiku: "Haiku", sonnet: "Sonnet", opus: "Opus" },
  about: { haiku: "простое", sonnet: "основная работа", opus: "сложное" },
  options() { return Object.keys(this.names).map(m => new Option(`${this.names[m]}: ${this.about[m]}`, m)); },
  /** which models a task was given to, for the task board */
  ofTask(t) {
    if (!t.model) return "";
    const name = this.names[t.model];
    return t.staff ? "модель " + name : `босс на ${name}, субагенты ${t.subModel ? "на " + this.names[t.subModel] : "по сложности"}`;
  },
};

function toBase64(file) {
  return new Promise((resolve, fail) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",")[1] || "");
    r.onerror = () => fail(new Error("Не удалось прочитать " + file.name));
    r.readAsDataURL(file);
  });
}

/** files chosen for a message: a file input with a list under it, dropping and pasting */
function filePicker({ input, list, dialog, text, onError, active = () => true }) {
  const MAX_FILES = 10, MAX_BYTES = 25 * 1024 * 1024;
  let files = [];

  function render() {
    list.replaceChildren(...files.map((f, i) => {
      const li = document.createElement("li"), del = document.createElement("button");
      li.textContent = `${f.name} (${Math.max(1, Math.round(f.size / 1024))} КБ) `;
      del.type = "button"; del.textContent = "×"; del.setAttribute("aria-label", "Убрать " + f.name);
      del.onclick = () => { files.splice(i, 1); render(); };
      li.append(del);
      return li;
    }));
  }

  function add(more) {
    onError("");
    for (const f of more) {
      if (files.length >= MAX_FILES) { onError(`Не больше ${MAX_FILES} файлов`); break; }
      if (files.reduce((n, x) => n + x.size, f.size) > MAX_BYTES) { onError("Файлы вместе больше 25 МБ"); break; }
      files.push(f);
    }
    render();
  }

  input.onchange = ev => { add(ev.target.files); ev.target.value = ""; };
  dialog.addEventListener("dragover", ev => ev.preventDefault());
  dialog.addEventListener("drop", ev => { ev.preventDefault(); if (active()) add(ev.dataTransfer.files); });
  text.addEventListener("paste", ev => {
    if (ev.clipboardData.files.length) { ev.preventDefault(); add(ev.clipboardData.files); }
  });
  return {
    clear() { files = []; render(); },
    /** as the server takes them */
    async data() {
      const out = [];
      for (const f of files) out.push({ name: f.name, data: await toBase64(f) });
      return out;
    },
  };
}

const BossPanel = (() => {
  const $ = id => document.getElementById(id);
  const dialog = $("boss-dialog"), form = $("boss-form");
  const KEY = "pixel-office-key";
  const STATUS = {
    done: ["Готово", "st-resting"],
    failed: ["Ошибка", "st-failed"], stopped: ["Остановлено", "st-failed"],
  };
  let enabled = false, busy = [], sections = [], seats = 7, jobsShape = "", answer = null, folders = [], sending = false;

  function takeKey() {
    const m = /^#key=([\w-]+)$/.exec(location.hash);
    if (!m) return false;
    localStorage.setItem(KEY, m[1]);
    history.replaceState(null, "", location.pathname);   // keep it off the screen
    return true;
  }

  async function api(path, body) {
    const res = await fetch("/api/boss" + path, {
      method: body ? "POST" : "GET",
      headers: { "X-Office-Key": localStorage.getItem(KEY) || "", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || "Сервер не ответил"), { status: res.status });
    return data;
  }

  function show(id, on) { $(id).classList.toggle("hidden", !on); }
  function showNote(text) { $("boss-note").textContent = text || ""; show("boss-note", !!text); }
  function showError(text) { $("boss-error").textContent = text || ""; show("boss-error", !!text); }

  function renderFolder() {
    const f = folders.find(x => x.path === $("boss-folder").value);
    const pr = [...form.elements.mode].find(r => r.value === "pr");
    pr.disabled = !f || !f.branch;            // a pull request needs a git project
    if (pr.disabled && pr.checked) form.elements.mode.value = "read";
    const mode = form.elements.mode.value, edit = mode === "edit";
    $("boss-branch").textContent = !f ? "" : (f.branch ? "Ветка git: " + f.branch + ". " : "")
      + (edit ? "Агенты изменят файлы прямо в этой папке."
        : mode === "pr" ? "Копия делается от основной ветки на GitHub. Ваша папка не изменится, а незакоммиченные правки агенты не увидят."
        : "Файлы не изменятся.") + (pr.disabled && f ? " Для PR выберите папку git-проекта." : "");
    $("boss-branch").classList.toggle("warn", edit);
  }

  const tasks = new Map();                    // number -> task
  const isActive = t => t.status === "running" || t.status === "waiting" || busy.some(j => j.no === t.n);
  const oneLine = text => String(text || "").replace(/\s+/g, " ").slice(0, 200);

  /** stops the task or takes it out of the queue */
  function stopButton(task, onError) {
    const b = document.createElement("button"), queued = !busy.some(j => j.no === task.n && !j.waiting);
    b.type = "button"; b.className = "stop-btn";
    b.textContent = queued ? "Убрать" : "Остановить";
    b.setAttribute("aria-label", `${b.textContent} задачу №${task.n}`);
    b.onclick = () => { b.disabled = true; api("/stop", { n: task.n }).catch(e => { b.disabled = false; onError(errorText(e)); }); };
    return b;
  }

  function renderJobs() {
    const active = [...tasks.values()].filter(isActive);
    show("boss-jobs", enabled && active.length > 0);
    const says = t => (t.status === "waiting" ? "В очереди. " + (t.queue || "")
      : t.status === "running" ? oneLine(t.text) || (t.staff ? "Сотрудник работает" : "Босс читает задачу…") : "Сотрудник отвечает на ваше сообщение");
    // the same rows: change only the text, so that a click on a button is never lost
    const shape = JSON.stringify([active.map(t => [t.n, t.status]), busy]);
    if (shape === jobsShape) { active.forEach((t, i) => { $("boss-jobs").children[i].querySelector("span").textContent = says(t); }); return; }
    jobsShape = shape;
    $("boss-jobs").replaceChildren(...active.map(t => {
      const row = document.createElement("div"), text = document.createElement("div");
      const title = document.createElement("strong"), state = document.createElement("span");
      row.className = "boss-job";
      title.textContent = `№${t.n} ${oneLine(t.task)}`;
      state.className = "boss-note";
      state.textContent = says(t);
      text.append(title, state);
      row.append(text, stopButton(t, showError));
      return row;
    }));
  }

  function renderTask() {
    renderJobs();
    $("boss-send").disabled = sending;
    $("boss-send").textContent = sending ? "Отправляю…" : "Отдать боссу";
    // below the running ones: the result that came last
    const boss = [...tasks.values()].filter(t => !isActive(t)).sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0))[0];
    const known = boss && STATUS[boss.status];
    show("boss-task", enabled && !!known);
    if (!known) return;
    $("boss-status").textContent = `№${boss.n} · ${known[0]}`;
    $("boss-status").className = "pill " + known[1];
    $("boss-task-text").textContent = boss.task || "";
    $("boss-task-folder").textContent = [boss.folder, boss.branch, Models.ofTask(boss)].filter(Boolean).join(" · ");
    $("boss-model-note").textContent = boss.modelNote || "";
    show("boss-model-note", !!boss.modelNote);
    const text = boss.text || "";
    if (text !== answer) { answer = text; renderMarkdown($("boss-answer"), text); }
    $("boss-pr").replaceChildren(...[ChangesWindow.row(boss)].filter(Boolean));
  }

  async function load() {
    show("boss-off", !enabled); show("boss-key", false); show("boss-noclaude", false);
    form.classList.add("hidden");
    renderTask();
    if (!enabled) return;
    try {
      const info = await api("");
      const old = $("boss-folder").value;
      folders = info.folders;
      $("boss-folder").replaceChildren(...folders.map(f => new Option(f.path, f.path)));
      if (folders.some(f => f.path === old)) $("boss-folder").value = old;
      show("boss-noclaude", !info.claude);
      show("boss-nofolder", !folders.length);
      form.classList.toggle("hidden", !info.claude || !folders.length);
      renderFolder();
    } catch (e) {
      if (e.status === 401) show("boss-key", true); else showError(e.message);
    }
  }

  function open(projectId = "") {
    $("boss-project").value = typeof projectId === "string" ? projectId : "";
    showError(""); showNote("");
    if (!dialog.open) dialog.showModal();
    load();
  }

  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    if (sending) return;
    sending = true; showError(""); showNote(""); renderTask();
    try {
      const res = await api("/task", {
        projectId: $("boss-project").value, prompt: $("boss-prompt").value, folder: $("boss-folder").value,
        mode: form.elements.mode.value, files: await files.data(), model: $("boss-model").value, subModel: $("boss-submodel").value,
      });
      const folder = $("boss-folder").value, project = $("boss-project").value;
      form.reset(); $("boss-project").value = project; $("boss-model").value = "sonnet"; files.clear(); $("boss-folder").value = folder; renderFolder();
      showNote(res.note || (res.waiting ? `Задача №${res.n} встала в очередь. Можно дать следующую.` : `Босс взял задачу №${res.n}. Можно дать следующую.`));
    } catch (e) { showError(e.message); }
    sending = false; renderTask();
  });
  $("boss-model").append(...Models.options());
  $("boss-model").value = "sonnet";
  $("boss-submodel").append(new Option("Босс выбирает по сложности", ""), ...Models.options());
  $("boss-close").onclick = () => dialog.close();
  $("boss-open").onclick = open;
  $("boss-folder").onchange = renderFolder;
  form.addEventListener("change", renderFolder);
  const files = filePicker({ input: $("boss-file"), list: $("boss-files"), dialog, text: $("boss-prompt"), onError: showError });
  window.addEventListener("hashchange", () => { if (takeKey()) open(); });

  takeKey();
  return {
    open, api, toBase64, stopButton, isActive,
    snapshot(s) {
      sections = s.sections || []; seats = s.seats || 7;
      const projectSelect = $("boss-project"), oldProject = projectSelect.value;
      projectSelect.replaceChildren(new Option("Общий офис", ""), ...(s.projects || []).map(p => new Option(p.name, p.id)));
      if ([...projectSelect.options].some(o => o.value === oldProject)) projectSelect.value = oldProject;
      enabled = !!s.tasks; show("team-open", enabled); show("archive-open", enabled); show("reports-open", enabled); busy = s.busy || [];
      tasks.clear(); for (const t of s.taskList || []) tasks.set(t.n, t);
      renderTask(); if (dialog.open) load();
    },
    update(task) { tasks.set(task.n, task); renderTask(); },
    setBusy(value) { busy = value || []; renderTask(); },
    jobsOf: task => busy.filter(j => j.no === task.n),
    isEnabled: () => enabled,
    /** rooms for permanent employees: the common office and the departments with a closed section of the archive */
    rooms: () => [{ id: "", title: "Общий офис", seats }, ...sections],
    isRunning: () => busy.some(j => !j.waiting),
  };
})();
