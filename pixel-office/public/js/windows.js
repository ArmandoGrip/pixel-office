/* data about workers, the window with a worker's result and the task board.
   A worker stays known here even after leaving the office. */
"use strict";

/** id -> {id, name, no, task, state, waiting, history, turns} as sent by the server */
const People = {
  all: new Map(),
  persist: true,
  seen: new Map(),                            // id -> number of turns already read
  KEY: "pixel-office-seen",

  load() {
    try { this.seen = new Map(JSON.parse(localStorage.getItem(this.KEY)) || []); } catch { /* first visit */ }
  },
  /** turns up to the last answer; the user's own message is not news to them */
  answered(p) { return p.turns.findLastIndex(t => t.who !== "user") + 1; },
  isSeen(p) { return (this.seen.get(p.id) || 0) >= this.answered(p); },
  markSeen(p) {
    if (this.isSeen(p)) return;
    this.seen.delete(p.id);
    this.seen.set(p.id, this.answered(p));
    if (!this.persist) return;
    try { localStorage.setItem(this.KEY, JSON.stringify([...this.seen].slice(-300))); } catch { /* full or off */ }
  },
  forget() { for (const id of this.all.keys()) this.seen.delete(id); this.all.clear(); },
  unread() { return [...this.all.values()].filter(p => p.state !== "working" && !this.isSeen(p)).length; },
  /** [text, pill class] */
  status(p) {
    if (p.waiting) return ["Ждёт, когда босс освободится", "st-delivering"];
    if (p.state === "working") return ["Работает", "st-working"];
    if (p.state === "failed" || p.state === "failed_idle") return ["Ошибка", "st-failed"];
    return this.isSeen(p) ? ["Результат прочитан", "st-resting"] : ["Ждёт вас с результатом", "st-delivering"];
  },
};
People.load();

/** plain dialogs: close button and a click outside */
function setupDialog(dialog, closeButton) {
  closeButton.onclick = () => dialog.close();
  let outside = false;                        // selecting text may end outside
  dialog.addEventListener("pointerdown", ev => { outside = ev.target === dialog; });
  dialog.addEventListener("click", ev => { if (outside && ev.target === dialog) dialog.close(); });
}

const WorkerWindow = (() => {
  const $ = id => document.getElementById(id);
  const dialog = $("worker-dialog"), form = $("worker-form"), input = $("worker-message");
  let person = null, shownTurns = -1, sending = false, onRead = () => {};
  setupDialog(dialog, $("worker-close"));

  function showError(text) {
    $("worker-error").textContent = text || "";
    $("worker-error").classList.toggle("hidden", !text);
  }

  function renderState() {
    const [text, cls] = People.status(person), pill = $("worker-state");
    pill.textContent = text;
    pill.className = "pill " + cls;
    const can = BossPanel.isEnabled() && !!person.no;
    form.classList.toggle("hidden", !can);
    $("worker-noreply").classList.toggle("hidden", can);
    const occupied = person.state === "working" || person.waiting;
    $("worker-send").disabled = occupied || sending;
    $("worker-send").textContent = person.waiting ? "Ждёт босса" : occupied ? "Сотрудник работает" : "Отправить";
  }

  function renderTurns() {
    if (shownTurns === person.turns.length && shownTurns > 0) return;
    const grew = shownTurns >= 0 && person.turns.length > shownTurns;
    shownTurns = person.turns.length;
    const box = $("worker-turns");
    box.replaceChildren(...person.turns.map(turn => {
      const item = document.createElement("article"), text = document.createElement("div");
      item.className = "turn turn-" + (turn.who === "user" ? "user" : turn.who === "error" ? "error" : "agent");
      if (turn.who !== "agent") {
        const who = document.createElement("h3");
        who.textContent = turn.who === "user" ? "Вы" : "Ошибка";
        item.append(who);
      }
      if (turn.who === "agent") renderMarkdown(text, turn.text || "Работа закончена, но текста в ответе нет.");
      else { text.className = "turn-plain"; text.textContent = turn.text; }
      item.append(text);
      return item;
    }));
    if (!person.turns.length) {
      const p = document.createElement("p");
      p.className = "win-note";
      p.textContent = "Результата пока нет. Что сотрудник делает сейчас, видно в разделе «Ход работы».";
      box.append(p);
    }
    if (grew && box.lastElementChild) box.lastElementChild.scrollIntoView({ block: "start" });
  }

  function renderProgress() {
    $("worker-progress-title").textContent = `Ход работы (${person.history.length})`;
    if (!$("worker-progress").open) return;
    const list = $("worker-history");
    // append only: the list grows all the time
    while (list.children.length > person.history.length) list.lastChild.remove();
    for (let i = list.children.length; i < person.history.length; i++) {
      const li = document.createElement("li");
      li.textContent = person.history[i];
      list.append(li);
    }
  }

  function render() {
    if (!person) return;
    $("worker-title").textContent = (person.no ? `№${person.no} · ` : "") + person.name;
    $("worker-task").textContent = person.task || "Описание задачи не указано";
    renderTurns();
    renderProgress();
    renderState();
  }

  function read() {
    if (person.state === "working" || People.isSeen(person)) return;
    People.markSeen(person);
    onRead(person);
  }

  function open(p) {
    if (person !== p) {
      if (!person || person.id !== p.id) { input.value = ""; showError(""); }
      person = p; shownTurns = -1;
      $("worker-history").replaceChildren();
      $("worker-progress").open = p.state === "working" && !p.turns.length;
    }
    const wasOpen = dialog.open;
    if (!wasOpen) dialog.showModal();
    render();
    read();
    renderState();
    if (!wasOpen) dialog.querySelector(".win-body").scrollTop = 0;
  }

  $("worker-progress").addEventListener("toggle", () => { if (person) renderProgress(); });
  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    if (sending || !person || !input.value.trim()) return;
    const id = person.id;
    sending = true; showError(""); renderState();
    try {
      await BossPanel.api("/reply", { agent: id, message: input.value });
      if (person.id === id) input.value = "";
    } catch (e) {
      showError(e.status === 401 ? "Нужен ключ: откройте ссылку с #key=, которую сервер напечатал при запуске." : e.message);
    }
    sending = false; renderState();
  });
  input.addEventListener("keydown", ev => {
    if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); form.requestSubmit(); }
  });

  return {
    open,
    close() { if (dialog.open) dialog.close(); },
    /** new data for a worker; an open window counts as read */
    update(p) {
      if (!person || person.id !== p.id) return;
      if (person !== p) { person = p; shownTurns = -1; }
      if (!dialog.open) return;
      render();
      read();
      renderState();
    },
    onRead(fn) { onRead = fn; },
  };
})();

const TaskBoard = (() => {
  const $ = id => document.getElementById(id);
  const dialog = $("tasks-dialog"), listNode = $("tasks-list");
  const tasks = new Map();                    // number -> task
  const opened = new Set();                   // tasks with the answer unfolded
  let label = "";
  setupDialog(dialog, $("tasks-close"));

  const STATUS = {
    running: ["Работает", "st-working"], done: ["Готово", "st-resting"],
    failed: ["Ошибка", "st-failed"], stopped: ["Остановлено", "st-failed"],
  };
  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }
  function time(ms) { return new Date(ms).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" }); }

  function card(task, workers) {
    const node = el("article", "task-card"), head = el("div", "task-head");
    head.append(el("span", "task-no", task.n ? "№" + task.n : "•"));
    const known = STATUS[task.status];
    if (known) head.append(el("span", "pill " + known[1], known[0]));
    if (task.startedAt) head.append(el("span", "win-note", time(task.startedAt) + (task.endedAt ? "–" + time(task.endedAt) : "")));
    node.append(head, el("p", "task-text", task.task));
    const place = [task.folder, task.branch, task.mode === "edit" ? "можно менять файлы" : task.mode ? "только чтение" : ""];
    if (task.folder) node.append(el("p", "win-note", place.filter(Boolean).join(" · ")));
    const people = el("div", "task-people");
    for (const p of workers) {
      const b = el("button", "person"), [text, cls] = People.status(p);
      b.type = "button";
      b.append(el("span", "person-name", p.name), el("span", "pill " + cls, text));
      b.onclick = () => WorkerWindow.open(p);
      people.append(b);
    }
    if (!workers.length) people.append(el("p", "win-note", task.status === "running" ? "Босс ещё не раздал задачу" : "Сотрудников не было"));
    node.append(people);
    if (task.text && task.status !== "running") {
      const more = el("details"), body = el("div");
      more.append(el("summary", "", task.status === "failed" ? "Что случилось" : "Итог босса"), body);
      more.open = opened.has(task.n);
      const fill = () => { if (more.open && !body.firstChild) renderMarkdown(body, task.text); };
      more.addEventListener("toggle", () => { opened[more.open ? "add" : "delete"](task.n); fill(); });
      fill();
      node.append(more);
    }
    return node;
  }

  function render() {
    if (!dialog.open) return;
    const people = [...People.all.values()];
    const cards = [...tasks.values()].sort((a, b) => b.n - a.n)
      .map(t => card(t, people.filter(p => p.no === t.n)));
    const rest = people.filter(p => !tasks.has(p.no));
    if (rest.length) cards.push(card({ task: label || "Текущая сессия" }, rest));
    const active = people.filter(p => p.state === "working").length;
    $("tasks-summary").textContent = cards.length
      ? `Задач: ${tasks.size || 1}. Работают: ${active}. Ждут вас: ${People.unread()}.`
      : "Задач пока нет. Нажмите на босса, чтобы дать первую.";
    const focus = dialog.contains(document.activeElement) && [...listNode.querySelectorAll("button, summary")].indexOf(document.activeElement);
    listNode.replaceChildren(...cards);
    if (typeof focus === "number" && focus >= 0) listNode.querySelectorAll("button, summary")[focus]?.focus();
  }

  return {
    open() { if (!dialog.open) dialog.showModal(); render(); },
    render,
    snapshot(s) { tasks.clear(); for (const t of s.taskList || []) tasks.set(t.n, t); render(); },
    update(task) { tasks.set(task.n, task); render(); },
    setLabel(text) { label = text; },
    latest: () => Math.max(0, ...tasks.keys()),
    get: n => tasks.get(n),
  };
})();
