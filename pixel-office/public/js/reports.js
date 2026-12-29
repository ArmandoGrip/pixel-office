/* the folder on the secretary's desk: how many tokens were spent, by whom and on
   what. The server counts them from Claude Code's transcripts, see usage.mjs. */
"use strict";

const ReportsWindow = (() => {
  const $ = id => document.getElementById(id);
  const dialog = $("reports-dialog");
  let data = null, days = 0, limit = 20, asked = 0, timer = 0;
  const opened = new Set();                   // tasks shown with their details
  setupDialog(dialog, $("reports-close"));

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }
  const exact = n => n.toLocaleString("ru");
  function short(n) {
    const [div, unit] = n >= 999.5e6 ? [1e9, " млрд"] : n >= 999500 ? [1e6, " млн"] : n >= 1000 ? [1e3, " тыс."] : [1, ""];
    const v = n / div;
    return v.toLocaleString("ru", { maximumFractionDigits: div === 1 || v >= 100 ? 0 : v >= 10 ? 1 : 2 }) + unit;
  }
  const when = ms => new Date(ms).toLocaleString("ru", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const pad = n => String(n).padStart(2, "0");
  /** the first day of the chosen period, in the form the server uses */
  function since() {
    if (!days) return "";
    const d = new Date();
    d.setDate(d.getDate() - days + 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  const KEYS = ["input", "output", "cacheRead", "cacheWrite", "calls"];
  /** rows with the same key added up, the biggest first */
  function group(rows, keyOf) {
    const out = new Map();
    for (const r of rows) {
      const key = keyOf(r);
      if (!out.has(key)) out.set(key, { ...r, rows: [], ...Object.fromEntries(KEYS.map(k => [k, 0])) });
      const g = out.get(key);
      g.rows.push(r);
      for (const k of KEYS) g[k] += r[k];
    }
    for (const g of out.values()) { g.fresh = g.input + g.cacheWrite; g.spent = g.fresh + g.output; }
    return [...out.values()].sort((a, b) => b.spent - a.spent);
  }

  const COLUMNS = [["Прочитано", "fresh"], ["Написано", "output"], ["Повторно из кэша", "cacheRead"], ["Запросов", "calls"]];
  function table(groups, first) {
    const box = el("div", "usage-scroll"), t = el("table", "usage-table"), head = el("tr"), body = el("tbody"), top = el("thead");
    head.append(...[first, "Потрачено", ...COLUMNS.map(c => c[0])].map(text => { const h = el("th", "", text); h.scope = "col"; return h; }));
    const max = Math.max(1, ...groups.map(g => g.spent)), all = groups.reduce((n, g) => n + g.spent, 0) || 1;
    for (const g of groups) {
      const row = el("tr"), name = el("th", "usage-who"), spent = el("td", "usage-spent"), track = el("span", "usage-track"), bar = el("span", "usage-bar");
      name.scope = "row";
      name.append(el("span", "usage-name", g.name), ...(g.role ? [el("span", "win-note", g.role)] : []));
      bar.style.width = `${Math.max(0.5, g.spent / max * 100)}%`;
      track.append(bar);
      spent.append(el("span", "usage-value", `${short(g.spent)} · ${Math.round(g.spent / all * 100)}%`), track);
      spent.title = `${exact(g.spent)} токенов`;
      row.append(name, spent, ...COLUMNS.map(([, key]) => { const c = el("td", "usage-number", short(g[key])); c.title = exact(g[key]); return c; }));
      body.append(row);
    }
    top.append(head); t.append(top, body); box.append(t);
    return box;
  }

  /** "claude-sonnet-5-6" and "claude-haiku-4-5-20251001" as people call them */
  function modelName(id) {
    const m = /(haiku|sonnet|opus|fable)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/.exec(id);
    return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? "." + m[3] : ""}` : id || "Модель не записана";
  }
  const models = rows => group(rows, r => modelName(r.model)).map(g => ({ ...g, name: modelName(g.model), role: "" }));
  /** the role together with the models that were used */
  const withModels = g => ({ ...g, role: [g.role, models(g.rows).map(m => m.name).join(", ")].filter(Boolean).join(" · ") });

  const temporary = g => ({ ...g, name: "Временные субагенты", role: "Зал разработки" });
  const people = rows => group(rows, r => r.who).map(g => withModels(g.who === "sub" ? temporary(g) : g));

  function taskNode(g, task) {
    const node = el("details", "usage-task"), head = el("summary"), title = el("span", "usage-title", task.title);
    head.append(title, el("span", "usage-sum", short(g.spent)), el("span", "win-note", when(task.at)));
    node.append(head);
    const fill = () => {
      if (!node.open || node.children.length > 1) return;
      // here every temporary subagent is shown by its own name
      node.append(table(group(g.rows, r => (r.who === "sub" ? "sub " + r.name : r.who)).map(x => (x.who === "sub" ? { ...x, role: "Временный субагент" } : x)).map(withModels), "Кто"));
    };
    node.addEventListener("toggle", () => { if (node.open) opened.add(task.id); else if (node.isConnected) opened.delete(task.id); fill(); });
    node.open = opened.has(task.id);
    fill();
    return node;
  }

  function render() {
    for (const b of $("reports-period").children) b.setAttribute("aria-pressed", String(Number(b.dataset.days) === days));
    if (!data) return;
    const from = since(), rows = data.rows.filter(r => r.day >= from), [all] = group(rows, () => "all");
    const body = $("reports-body");
    if (!all) {
      body.replaceChildren(el("p", "win-note", data.rows.length ? "За этот период никто не тратил токены." : "Пока пусто. Дайте задачу боссу или сотруднику, и здесь появится расход."));
      return;
    }
    const names = new Map(data.tasks.map(t => [t.id, t])), tasks = group(rows, r => r.task);
    const total = el("div", "usage-total");
    total.append(el("strong", "", short(all.spent)), el("span", "", "токенов потрачено"));
    total.title = `${exact(all.spent)} токенов`;
    const list = el("div");
    list.append(...tasks.slice(0, limit).map(g => taskNode(g, names.get(g.task))));
    if (tasks.length > limit) {
      const more = el("button", "win-close usage-more", `Показать ещё (${tasks.length - limit})`);
      more.type = "button"; more.onclick = () => { limit += 50; render(); };
      list.append(more);
    }
    const first = data.rows.reduce((d, r) => (r.day < d ? r.day : d), "9999");
    body.replaceChildren(total,
      el("p", "win-note", `Из них прочитано: ${short(all.fresh)}, написано: ${short(all.output)}, без учёта кэша. Повторно прочитано из кэша: ${short(all.cacheRead)}`),
      el("h3", "", "Кто потратил"), table(people(rows), "Кто"),
      el("h3", "", "На каких моделях"), table(models(rows), "Модель"),
      el("p", "win-note", "Токены старших моделей расходуют лимит быстрее: Opus быстрее Sonnet, а Sonnet быстрее Haiku."),
      el("h3", "", "На какие задачи"), list,
      el("p", "win-note usage-since", `Самая ранняя запись: ${first.split("-").reverse().join(".")}. Считаются только задачи, которые вы дали в офисе.`));
  }

  async function load() {
    const n = ++asked;
    try {
      const res = await BossPanel.api("/usage", {});
      if (n !== asked) return;
      const same = data && JSON.stringify(res) === JSON.stringify(data);
      data = res;
      $("reports-error").classList.add("hidden");
      if (!same) { const y = $("reports-scroll").scrollTop; render(); $("reports-scroll").scrollTop = y; }
    } catch (e) {
      if (n !== asked) return;
      $("reports-error").textContent = errorText(e);
      $("reports-error").classList.remove("hidden");
    }
  }

  for (const b of $("reports-period").children) b.onclick = () => { days = Number(b.dataset.days); limit = 20; render(); };
  function open() {
    data = null; limit = 20; opened.clear();
    $("reports-body").replaceChildren(el("p", "win-note", "Считаю…"));
    render();
    if (!dialog.open) dialog.showModal();
    load();
    clearInterval(timer);
    timer = setInterval(load, 10000);         // those who work go on spending
  }
  dialog.addEventListener("close", () => clearInterval(timer));
  $("reports-open").onclick = open;
  return { open };
})();
