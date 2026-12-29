/* task window: give the boss a task with files, watch it, stop it.
   The key comes from the link printed in the server's terminal. */
"use strict";

const BossPanel = (() => {
  const $ = id => document.getElementById(id);
  const dialog = $("boss-dialog"), form = $("boss-form");
  const KEY = "pixel-office-key";
  const MAX_FILES = 10, MAX_BYTES = 25 * 1024 * 1024;
  const STATUS = {
    running: ["Работает", "st-working"], done: ["Готово", "st-resting"],
    failed: ["Ошибка", "st-failed"], stopped: ["Остановлено", "st-failed"],
  };
  let enabled = false, boss = null, busy = null, answer = null, files = [], folders = [], sending = false;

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
  function showError(text) { $("boss-error").textContent = text || ""; show("boss-error", !!text); }

  function renderFolder() {
    const f = folders.find(x => x.path === $("boss-folder").value);
    const edit = form.elements.mode.value === "edit";
    $("boss-branch").textContent = !f ? "" : (f.branch ? "Ветка git: " + f.branch + ". " : "")
      + (edit ? "Агенты изменят файлы прямо в этой папке." : "Файлы не изменятся.");
    $("boss-branch").classList.toggle("warn", edit);
  }

  function renderFiles() {
    $("boss-files").replaceChildren(...files.map((f, i) => {
      const li = document.createElement("li"), del = document.createElement("button");
      li.textContent = `${f.name} (${Math.max(1, Math.round(f.size / 1024))} КБ) `;
      del.type = "button"; del.textContent = "×"; del.setAttribute("aria-label", "Убрать " + f.name);
      del.onclick = () => { files.splice(i, 1); renderFiles(); };
      li.append(del);
      return li;
    }));
  }

  function addFiles(list) {
    showError("");
    for (const f of list) {
      if (files.length >= MAX_FILES) { showError(`Не больше ${MAX_FILES} файлов`); break; }
      if (files.reduce((n, x) => n + x.size, f.size) > MAX_BYTES) { showError("Файлы вместе больше 25 МБ"); break; }
      files.push(f);
    }
    renderFiles();
  }

  function renderTask() {
    const running = !!busy;
    const known = boss && STATUS[boss.status];
    show("boss-task", enabled && !!known);
    $("boss-send").disabled = running || sending;
    $("boss-send").textContent = running ? "Босс занят" : sending ? "Отправляю…" : "Отдать боссу";
    if (!known) return;
    $("boss-status").textContent = known[0];
    $("boss-status").className = "pill " + known[1];
    $("boss-task-text").textContent = boss.task || "";
    $("boss-task-folder").textContent = [boss.folder, boss.branch].filter(Boolean).join(" · ");
    const text = boss.staff ? boss.text : boss.text || (boss.status === "running" ? "Босс читает задачу…" : "");
    if (text !== answer) { answer = text; renderMarkdown($("boss-answer"), text); }
    show("boss-stop", running);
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

  function open() {
    showError("");
    if (!dialog.open) dialog.showModal();
    load();
  }

  function toBase64(file) {
    return new Promise((resolve, fail) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(",")[1] || "");
      r.onerror = () => fail(new Error("Не удалось прочитать " + file.name));
      r.readAsDataURL(file);
    });
  }

  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    if (sending) return;
    sending = true; showError(""); renderTask();
    try {
      const data = [];
      for (const f of files) data.push({ name: f.name, data: await toBase64(f) });
      await api("/task", {
        prompt: $("boss-prompt").value, folder: $("boss-folder").value,
        mode: form.elements.mode.value, files: data,
      });
      form.reset(); files = []; renderFiles(); renderFolder();
    } catch (e) { showError(e.message); }
    sending = false; renderTask();
  });
  $("boss-stop").onclick = () => api("/stop", {}).catch(e => showError(e.message));
  $("boss-close").onclick = () => dialog.close();
  $("boss-open").onclick = open;
  $("boss-folder").onchange = renderFolder;
  form.addEventListener("change", renderFolder);
  $("boss-file").onchange = ev => { addFiles(ev.target.files); ev.target.value = ""; };
  dialog.addEventListener("dragover", ev => ev.preventDefault());
  dialog.addEventListener("drop", ev => { ev.preventDefault(); addFiles(ev.dataTransfer.files); });
  $("boss-prompt").addEventListener("paste", ev => {
    if (ev.clipboardData.files.length) { ev.preventDefault(); addFiles(ev.clipboardData.files); }
  });
  window.addEventListener("hashchange", () => { if (takeKey()) open(); });

  takeKey();
  return {
    open, api,
    snapshot(s) {
      enabled = !!s.tasks; show("team-open", enabled); busy = s.busy; boss = (s.taskList || []).at(-1) || null;
      renderTask(); if (dialog.open) load();
    },
    update(task) { if (!boss || task.n >= boss.n) boss = task; renderTask(); },
    setBusy(value) { busy = value; renderTask(); },
    isEnabled: () => enabled,
    isRunning: () => !!busy,
  };
})();
