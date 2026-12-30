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
  answered(p) { return p.turns.findLastIndex(t => t.who === "agent" || t.who === "error") + 1; },
  /** a permanent employee keeps the id, but starts from no turns with every server start */
  key(p) { return p.since ? p.id + "@" + p.since : p.id; },
  isSeen(p) { return p.state==="completed"&&p.reportTo&&p.reportTo.kind!=="owner" || (this.seen.get(this.key(p)) || 0) >= this.answered(p); },
  markSeen(p) {
    if (this.isSeen(p)) return;
    this.seen.delete(this.key(p));
    this.seen.set(this.key(p), this.answered(p));
    if (!this.persist) return;
    try { localStorage.setItem(this.KEY, JSON.stringify([...this.seen].slice(-300))); } catch { /* full or off */ }
  },
  forget() { for (const p of this.all.values()) this.seen.delete(this.key(p)); this.all.clear(); },
  unread() { return [...this.all.values()].filter(p => p.state !== "working" && p.state !== "idle" && !p.waiting && !this.isSeen(p)).length; },
  /** [text, pill class] */
  status(p) {
    if (p.waiting) return ["Ждёт своей очереди", "st-delivering"];
    if (p.state === "working") return ["Работает", "st-working"];
    if (p.walk) return [p.walk.kind === "visit" ? "В гостях у коллеги" : "Отдыхает", "st-resting"];
    if (p.state === "idle") return ["Свободен", "st-resting"];
    if (p.state === "failed" || p.state === "failed_idle") return ["Ошибка", "st-failed"];
    if(p.state==="completed"&&p.reportTo&&p.reportTo.kind!=="owner")return ["Результат для: "+p.reportTo.name,"st-resting"];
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

function errorText(e) {
  return e.status === 401 ? "Сеанс завершён: обновите страницу и войдите по коду из файла текущего запуска." : e.message;
}

ChangesWindow.setup();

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
    const can = BossPanel.isEnabled() && (person.staff || !!person.no);
    // a permanent employee takes new tasks too; those need a folder and rights
    const both = person.staff && !!person.no;
    const colleagues = [...People.all.values()].filter(p => p.staff && p.id !== person.id);
    const canPass = !!person.no && colleagues.length > 0 && person.turns.some(t => t.who === "agent" && t.text);
    const kind = form.elements.kind;
    if (!person.no) kind.value = "new";
    else if ((!person.staff && kind.value === "new") || (!canPass && kind.value === "pass")) kind.value = "reply";
    $("worker-kind").classList.toggle("hidden", !both && !canPass);
    $("worker-kind-new").classList.toggle("hidden", !person.staff);
    $("worker-kind-pass").classList.toggle("hidden", !canPass);
    const pass = kind.value === "pass", to = $("worker-to"), old = to.value;
    $("worker-pass").classList.toggle("hidden", !pass);
    if (JSON.stringify([...to.options].map(o => o.value)) !== JSON.stringify(colleagues.map(p => p.id))) {
      to.replaceChildren(...colleagues.map(p => new Option(`${p.name}, ${p.role.toLowerCase()}`, p.id)));
      const first = colleagues.find(p => p.id === old) || colleagues.find(p => /архитект/i.test(p.role)) || colleagues[0];
      if (first) to.value = first.id;
    }
    ownModel($("worker-pass-model"), People.all.get(to.value));
    ownModel($("worker-model"), person);
    $("worker-kind-reply").textContent = `Ответить по задаче №${person.no}`;
    const fresh = form.elements.kind.value === "new";
    $("worker-place").classList.toggle("hidden", !fresh);
    const section = person.staff && BossPanel.rooms().find(r => r.id && r.id === person.section);
    $("worker-files-note").textContent = section ? `Если файл ещё понадобится отделу, напишите «сохрани в архив»: сотрудник положит его в закрытый раздел «${section.title}».` : "";
    $("worker-files-note").classList.toggle("hidden", !section);
    $("worker-message-label").textContent = fresh ? "Новая задача" : pass ? "Что сделать с результатом" : "Написать этому сотруднику";
    input.placeholder = fresh ? "Что сделать" : pass ? "Например: сверь с проектом и сохрани в архив" : "Спросите о результате или дайте доработку";
    form.classList.toggle("hidden", !can);
    $("worker-noreply").classList.toggle("hidden", can);
    const occupied = person.state === "working" || person.waiting;
    // a permanent employee can get the next task while working on this one
    const queue = person.staff && fresh;
    $("worker-send").disabled = (occupied && !queue) || sending;
    $("worker-send").textContent = occupied && queue ? "Поставить в очередь" : person.waiting ? "Ждёт очереди" : occupied ? "Сотрудник работает" : "Отправить";
    $("worker-walk").classList.toggle("hidden", !person.staff || occupied);
    $("worker-walk").textContent = person.walk ? "Вернуть на место" : "Отправить отдохнуть";
  }
  /** the first choice is the employee's own model */
  function ownModel(select, p) {
    if (!select.options.length) select.append(new Option("", ""), ...Models.options());
    const text = "Как у сотрудника" + (p && p.model ? ` (${Models.names[p.model]})` : "");
    if (select.options[0].text !== text) select.options[0].text = text;
  }
  function showNote(text) {
    $("worker-note").textContent = text || "";
    $("worker-note").classList.toggle("hidden", !text);
  }
  const files = filePicker({ input: $("worker-file"), list: $("worker-files"), dialog, text: input, onError: showError,
    active: () => !!person && !form.classList.contains("hidden") });
  $("worker-walk").onclick = async () => {
    showError(""); showNote("");
    try { showNote((await BossPanel.api("/walk", { agent: person.id, back: !!person.walk })).note); } catch (e) { showError(errorText(e)); }
  };

  function renderTurns() {
    if (shownTurns === person.turns.length && shownTurns > 0) return;
    const grew = shownTurns >= 0 && person.turns.length > shownTurns;
    shownTurns = person.turns.length;
    const box = $("worker-turns");
    box.replaceChildren(...person.turns.map(turn => {
      const item = document.createElement("article"), text = document.createElement("div");
      item.className = "turn turn-" + (turn.who === "user" || turn.who === "boss" ? "user" : turn.who === "error" ? "error" : "agent");
      if (turn.who !== "agent") {
        const who = document.createElement("h3");
        who.textContent = { user: "Вы", boss: "Босс" }[turn.who] || "Ошибка";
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
      p.textContent = person.staff && !person.no ? person.about : "Результата пока нет. Что сотрудник делает сейчас, видно в разделе «Ход работы».";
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
    $("worker-title").textContent = (person.no && person.state !== "idle" ? `№${person.no} · ` : "") + person.name
      + (person.role ? ", " + person.role.toLowerCase() : "");
    JournalWindow.showWorker(person);
    SecretaryWindow.worker(person);
    $("worker-task-box").classList.toggle("hidden", person.staff && !person.no);
    $("worker-progress").classList.toggle("hidden", person.staff && !person.no);
    $("worker-task").textContent = (person.task || "Описание задачи не указано")+(person.reportTo&&person.reportTo.kind!=="owner"?"\nВнутренняя сдача: "+person.reportTo.name:"");
    renderTurns();
    renderProgress();
    renderState();
    const task = person.staff && person.no && TaskBoard.get(person.no);
    // in a boss's task the note may be about somebody else; the board shows it
    const note = task && task.staff === person.id && task.modelNote;
    $("worker-model-note").textContent = note || "";
    $("worker-model-note").classList.toggle("hidden", !note);
    $("worker-pr").replaceChildren(...[task && ChangesWindow.row(task)].filter(Boolean));
  }

  function read() {
    if (person.state === "working" || People.isSeen(person)) return;
    People.markSeen(person);
    onRead(person);
  }

  function open(p) {
    if (person !== p) {
      if (!person || person.id !== p.id) { input.value = ""; files.clear(); showError(""); showNote(""); $("worker-model").value = $("worker-pass-model").value = ""; }
      person = p; shownTurns = -1;
      $("worker-history").replaceChildren();
      $("worker-progress").open = p.state === "working" && !p.turns.length;
    }
    if (p.staff && BossPanel.isEnabled()) loadFolders();
    const wasOpen = dialog.open;
    if (!wasOpen) dialog.showModal();
    render();
    if(typeof EmployeeStats!=="undefined")EmployeeStats.show(p);
    if(typeof PayrollWindow!=="undefined")PayrollWindow.showFor(p);
    read();
    renderState();
    if (!wasOpen) dialog.querySelector(".win-body").scrollTop = 0;
  }

  dialog.addEventListener("close",()=>{if(dialog.open)return;if(typeof EmployeeStats!=="undefined")EmployeeStats.clear(dialog.querySelector(".win-body"));if(typeof PayrollWindow!=="undefined")PayrollWindow.clear();});

  let workFolders=[];
  function updateWorkMode(){
    const f=workFolders.find(item=>item.path===$("worker-folder").value),mode=$("worker-mode");
    for(const option of mode.options||[]){
      option.disabled=option.value==="edit"?!!f?.runtime:option.value==="pr"?!f?.branch:false;
      if(option.disabled&&mode.value===option.value)mode.value="read";
    }
  }
  async function loadFolders() {
    const select = $("worker-folder"), old = select.value;
    try {
      const { folders } = await BossPanel.api("");
      workFolders=folders;
      select.replaceChildren(...folders.map(f => new Option((f.runtime?"Код Pixel Office · ":"")+f.path + (f.branch ? ` (${f.branch})` : ""), f.path)));
      if (folders.some(f => f.path === old)) select.value = old;
      updateWorkMode();
    } catch (e) { showError(errorText(e)); }
  }
  $("worker-folder").addEventListener("change",updateWorkMode);
  form.addEventListener("change", ev => {
    if (ev.target.value === "pass" && !input.value.trim()) input.value = "Сверь с проектом и сохрани в архив"; if (person) renderState(); });
  $("worker-progress").addEventListener("toggle", () => { if (person) renderProgress(); });
  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    if (sending || !person || !input.value.trim()) return;
    const id = person.id, message = input.value, kind = form.elements.kind.value;
    const place = { folder: $("worker-folder").value, mode: $("worker-mode").value, model: $("worker-model").value };
    const pass = { to: $("worker-to").value, model: $("worker-pass-model").value };
    sending = true; showError(""); showNote(""); renderState();
    let res;
    try {
      const body = { agent: id, message, files: await files.data() };
      if (kind === "new") {
        res = await BossPanel.api("/staff", { ...body, ...place });
        form.elements.kind.value = "reply";
        $("worker-mode").value = "read";      // editing is allowed for one task at a time
        $("worker-model").value = "";
      } else if (kind === "pass") {
        res = await BossPanel.api("/handoff", { ...body, ...pass });
        $("worker-pass-model").value = "";
        form.elements.kind.value = "reply";
      } else res = await BossPanel.api("/reply", body);
      if (person.id === id) {
        input.value = ""; files.clear();
        showNote(res.note || (res.waiting && res.n ? `Задача №${res.n} встала в очередь.` : ""));
      }
    } catch (e) {
      showError(errorText(e));
    }
    sending = false; renderState();
  });
  input.addEventListener("keydown", ev => {
    if (ev.key === "Enter" && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); form.requestSubmit(); }
  });

  return {
    open,
    close() { if (dialog.open) dialog.close(); },
    refresh() { if (dialog.open) render(); },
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
  const cards = new Map();                    // task number -> {key, node}: long answers are slow to lay out again
  let label = "";
  setupDialog(dialog, $("tasks-close"));

  const STATUS = {
    waiting: ["В очереди", "st-delivering"], running: ["Работает", "st-working"], done: ["Готово", "st-resting"],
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
    const decisions={awaiting_review:["Ожидает решения","st-delivering"],accepted:["Принята","st-resting"],rejected:["Отклонена","st-failed"]};
    const known = decisions[task.journalOutcome] || STATUS[task.status];
    if (known) head.append(el("span", "pill " + known[1], known[0]));
    if (task.journalDecisionAt)head.append(el("span","win-note","Решение: "+new Date(task.journalDecisionAt).toLocaleString("ru-RU")));
    if (task.startedAt) head.append(el("span", "win-note", time(task.startedAt) + (task.endedAt ? "–" + time(task.endedAt) : "")));
    if (BossPanel.isEnabled() && BossPanel.isActive(task)) head.append(BossPanel.stopButton(task, text => { $("tasks-summary").textContent = text; }));
    node.append(head, el("p", "task-text", task.task));
    if(task.regulationVersion)node.append(el("p","win-note","Регламент: v"+task.regulationVersion));
    if(task.projectRemoved)node.append(el("p","win-note","Комната проекта «"+task.projectName+"» удалена. История сохранена."));
    if (task.status === "waiting" && task.queue) node.append(el("p", "win-note", task.queue));
    const place = [task.folder, task.branch, task.mode === "edit" ? "можно менять файлы" : task.mode === "pr" ? "отдельная копия для PR" : task.mode ? "только чтение" : "", Models.ofTask(task)];
    if (task.folder) node.append(el("p", "win-note", place.filter(Boolean).join(" · ")));
    if (task.modelNote) node.append(el("p", "model-note", task.modelNote));
    const people = el("div", "task-people");
    for (const p of workers) {
      const b = el("button", "person"), [text, cls] = People.status(p);
      b.type = "button";
      b.append(el("span", "person-name", p.name));
      // a permanent employee may be busy with a later task already
      if (!p.staff || p.no === task.n) b.append(el("span", "pill " + cls, text));
      b.onclick = () => WorkerWindow.open(People.all.get(p.id) || p);
      people.append(b);
    }
    if (!workers.length) people.append(el("p", "win-note", task.projectRemoved ? "Сотрудники проекта удалены из офиса" : task.status === "running" ? "Босс ещё не раздал задачу" : task.status === "waiting" ? "Сотрудники придут, когда подойдёт очередь" : "Сотрудников не было"));
    node.append(people);
    if(task.participants?.length){
      const teamLine=task.participants.map(p=>p.name+(p.role?" ("+p.role+")":"")+(p.primary?" — основной исполнитель":"")+(p.parts?.length?" — "+p.parts.join("; "):"")+(p.reportTo?.name?" → "+p.reportTo.name:""));
      node.append(el("p","win-note","Участники: "+teamLine.join(" · ")));
    }

    if (task.text && task.status !== "running" && task.status !== "waiting") {
      const more = el("details"), body = el("div");
      more.append(el("summary", "", task.status === "failed" ? "Что случилось" : task.staff ? "Ответ сотрудника" : "Итог босса"), body);
      more.open = opened.has(task.n);
      const fill = () => { if (more.open && !body.firstChild) renderMarkdown(body, task.text); };
      more.addEventListener("toggle", () => { opened[more.open ? "add" : "delete"](task.n); fill(); });
      fill();
      node.append(more);
    }
    const pr = ChangesWindow.row(task);
    if (pr) node.append(pr);
    return node;
  }

  /** the same card as the last time when nothing in it has changed */
  function cardFor(task, workers) {
    const key = JSON.stringify([task, workers.map(p => [p.id, p.name, p.staff, p.no, ...People.status(p)]), BossPanel.isEnabled(), BossPanel.jobsOf(task)]);
    const old = cards.get(task.n);
    if (old && old.key === key) return old.node;
    const node = card(task, workers);
    cards.set(task.n, { key, node });
    return node;
  }

  // a card replaced in the middle of a click would lose that click
  let pressed = false;
  listNode.addEventListener("pointerdown", () => { pressed = true; });
  window.addEventListener("pointerup", () => { if (pressed) setTimeout(() => { pressed = false; render(); }); });

  function render() {
    if (!dialog.open || pressed) return;
    const people = [...People.all.values()];
    const pending=t=>t.journalOutcome==="awaiting_review";
    const shown = [...tasks.values()].sort((a, b) => Number(pending(b))-Number(pending(a))||b.n-a.n)
      .map(t => cardFor(t, people.filter(p => (p.staff ? (t.team || []).includes(p.id) : p.no === t.n))));
    const rest = people.filter(p => !p.staff && !tasks.has(p.no));
    if (rest.length) shown.push(cardFor({ task: label || "Текущая сессия" }, rest));
    const active = people.filter(p => p.state === "working").length;
    const queued = [...tasks.values()].filter(t => t.status === "waiting").length;
    const decisions=[...tasks.values()].filter(pending).length;
    $("tasks-summary").textContent = shown.length
      ? `Задач: ${tasks.size || 1}. Сотрудников за работой: ${active}. ${queued ? `В очереди: ${queued}. ` : ""}Ждут вас: ${People.unread()}. ${decisions?`Ожидают решения: ${decisions}.`:""}`
      : "Задач пока нет. Нажмите на босса, чтобы дать первую.";
    const focus = dialog.contains(document.activeElement) && [...listNode.querySelectorAll("button, summary")].indexOf(document.activeElement);
    // cards that stay are not touched: taking one out and back means a new layout
    const stay = new Set(shown);
    for (const n of [...listNode.children]) if (!stay.has(n)) n.remove();
    shown.forEach((n, i) => { if (listNode.children[i] !== n) listNode.insertBefore(n, listNode.children[i] || null); });
    if (typeof focus === "number" && focus >= 0) listNode.querySelectorAll("button, summary")[focus]?.focus();
  }

  return {
    open() { if (!dialog.open) dialog.showModal(); render(); },
    render,
    snapshot(s) { tasks.clear(); cards.clear(); for (const t of s.taskList || []) tasks.set(t.n, t); render(); },
    update(task) { tasks.set(task.n, task); render(); },
    setLabel(text) { label = text; },
    latest: () => Math.max(0, ...tasks.keys()),
    get: n => tasks.get(n),
  };
})();

/** editor of the permanent employees */
const TeamWindow = (() => {
  const $ = id => document.getElementById(id);
  const dialog = $("team-dialog"), list = $("team-list");
  let sending = false;
  setupDialog(dialog, $("team-close"));

  function field(label, name, value, max, tag = "input") {
    const box = document.createElement("label"), input = document.createElement(tag);
    input.name = name; input.value = value; input.maxLength = max;
    if (tag === "textarea") input.rows = 2;
    else input.required = true;
    box.append(label, input);
    return box;
  }
  function row(p) {
    const node = document.createElement("article"), del = document.createElement("button");
    node.className = "team-row";
    node.dataset.id = p.id || "";
    del.type = "button"; del.className = "win-close"; del.textContent = "Убрать";
    del.onclick = () => { node.remove(); refresh(); };
    const look = document.createElement("label"), select = document.createElement("select");
    select.name = "look";
    select.append(new Option("Мужчина", "man"), new Option("Женщина", "woman"));
    select.value = p.look === "woman" ? "woman" : "man";
    look.append("Персонаж", select);
    const model = document.createElement("label"), models = document.createElement("select");
    models.name = "model";
    models.append(...Models.options());
    models.value = p.model || "sonnet";
    model.append("Модель", models);
    const room = document.createElement("label"), rooms = document.createElement("select");
    rooms.name = "section";
    rooms.append(...BossPanel.rooms().map(r => new Option(r.title, r.id)));
    rooms.value = p.section || "";
    room.append("Отдел", rooms);
    node.append(field("Имя", "name", p.name || "", 40), field("Роль", "role", p.role || "", 60), look, model, room, del,
      field("Что делает и как работает", "about", p.about || "", 1500, "textarea"));
    return node;
  }
  /** the first room with a free place, or undefined */
  const free = () => BossPanel.rooms().find(r => [...list.querySelectorAll("[name=section]")].filter(s => s.value === r.id).length < r.seats);
  function refresh() {
    $("team-add").disabled = !free();
    $("team-places").textContent = "Места: " + BossPanel.rooms().map(r => `${r.title.toLowerCase()} ${r.seats}`).join(", ");
  }
  list.addEventListener("change", refresh);
  function showError(text) { $("team-error").textContent = text; $("team-error").classList.toggle("hidden", !text); }

  $("team-add").onclick = () => { const node = row({ section: free()?.id }); list.append(node); refresh(); node.querySelector("input").focus(); };
  $("team-form").addEventListener("submit", async ev => {
    ev.preventDefault();
    if (sending) return;
    sending = true; showError("");
    const value = (node, name) => node.querySelector(`[name=${name}]`).value;
    try {
      await BossPanel.api("/team", { team: [...list.children].map(node => ({
        id: node.dataset.id, name: value(node, "name"), role: value(node, "role"), look: value(node, "look"), model: value(node, "model"), section: value(node, "section"), about: value(node, "about"),
      })) });
      dialog.close();
    } catch (e) { showError(errorText(e)); }
    sending = false;
  });
  function open() {
    list.replaceChildren(...[...People.all.values()].filter(p => p.staff && !p.projectId)
      .map(p => row({ ...p, id: p.id.replace(/^st-/, "") })));
    refresh(); showError("");
    dialog.showModal();
  }
  return { open };
})();
