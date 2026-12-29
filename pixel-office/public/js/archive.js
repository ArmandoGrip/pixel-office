/* the knowledge archive: look through it, search, add files, take back what was
   replaced or deleted. Every request needs the key, like giving tasks. */
"use strict";

const ArchiveWindow = (() => {
  const $ = id => document.getElementById(id);
  const dialog = $("archive-dialog"), list = $("archive-list"), view = $("archive-view");
  let section = null;                         // the closed one that is open, null: the whole archive
  let items = [], deleted = [], shown = null, urls = [], asked = 0;
  setupDialog(dialog, $("archive-close"));

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }
  function button(text, onClick, className = "win-close") {
    const b = el("button", className, text);
    b.type = "button";
    b.onclick = async () => { b.disabled = true; try { await onClick(); } catch (e) { showError(errorText(e)); } b.disabled = false; };
    return b;
  }
  function showError(text) { $("archive-error").textContent = text || ""; $("archive-error").classList.toggle("hidden", !text); }
  function showNote(text) { $("archive-note").textContent = text || ""; $("archive-note").classList.toggle("hidden", !text); }
  const api = (action, body = {}) => BossPanel.api("/archive/" + action, body);
  const when = ms => new Date(ms).toLocaleString("ru", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const size = n => (n < 1048576 ? Math.max(1, Math.round(n / 1024)) + " КБ" : (n / 1048576).toFixed(1).replace(".", ",") + " МБ");
  const split = path => { const i = path.lastIndexOf("/"); return i < 0 ? ["", path] : [path.slice(0, i), path.slice(i + 1)]; };

  /** in the window of a closed section only its own documents */
  const inside = d => !section || d.path.toLowerCase().startsWith(section.folder.toLowerCase() + "/");

  function entry(path, notes, onClick) {
    const b = el("button", "doc" + (shown === path ? " doc-open" : ""));
    b.type = "button";
    b.append(el("span", "doc-name", split(path)[1]), ...notes.map(t => el("span", "win-note", t)));
    b.onclick = onClick;
    return b;
  }

  function renderList() {
    const sections = new Map();
    for (const d of items) { const s = split(d.path)[0]; if (!sections.has(s)) sections.set(s, []); sections.get(s).push(d); }
    const nodes = [...sections].flatMap(([name, docs]) => [el("h3", "", name || "Без раздела"),
      ...docs.map(d => entry(d.path, d.lines ? d.lines.map(l => l.text) : [[when(d.changed), d.by].filter(Boolean).join(" · ")], () => open(d.path)))]);
    const searching = !!$("archive-query").value.trim();
    if (!items.length) nodes.push(el("p", "win-note", searching ? "Ничего не найдено." : "Архив пока пуст. Добавьте файлы или дайте сотруднику задачу: полезное он запишет сам."));
    if (deleted.length && !searching) {
      const box = el("details");
      box.append(el("summary", "", `Удалённые (${deleted.length})`), ...deleted.map(d => {
        const row = el("div", "doc-deleted");
        row.append(el("span", "", d.path), button("Вернуть", async () => { await api("restore", { path: d.path }); await load(); await open(d.path); }));
        return row;
      }));
      nodes.push(box);
    }
    list.replaceChildren(...nodes);
    $("archive-sections").replaceChildren(...[...new Set(items.map(d => split(d.path)[0]).filter(Boolean))].map(s => new Option(s, s)));
  }

  async function load() {
    const query = $("archive-query").value.trim(), n = ++asked;
    try {
      const res = await api(query ? "search" : "list", { query });
      if (n !== asked) return;                // an older answer came later
      items = res.items.filter(inside);
      if (!query) { deleted = res.deleted.filter(inside); $("archive-root").textContent = res.root; }
      showError("");
      renderList();
    } catch (e) { if (n === asked) { items = []; deleted = []; list.replaceChildren(); showError(errorText(e)); } }
  }

  function bytes(base64) { return Uint8Array.from(atob(base64), c => c.charCodeAt(0)); }
  function url(data, type) { const u = URL.createObjectURL(new Blob([data], { type })); urls.push(u); return u; }
  function clear() { for (const u of urls) URL.revokeObjectURL(u); urls = []; shown = null; view.replaceChildren(el("p", "win-note", "Выберите документ слева.")); }

  async function open(path) {
    showError("");
    let doc;
    try { doc = await api("read", { path }); } catch (e) { showError(errorText(e)); return; }
    clear();
    shown = path;
    const data = bytes(doc.data), head = el("div", "doc-head"), save = el("a", "win-close", "Скачать");
    // never a type the browser would open as a page of this site
    save.href = url(data, "application/octet-stream"); save.download = split(path)[1];
    head.append(el("h3", "", split(path)[1]), save, button("Удалить", async () => {
      if (!confirm(`Удалить «${path}» из архива? Его можно будет вернуть.`)) return;
      await api("delete", { path }); clear(); await load();
    }));
    const body = el("div");
    if (/^image\//.test(doc.mime)) {          // inside <img> an SVG cannot run scripts
      const img = el("img");
      img.alt = split(path)[1]; img.src = url(data, doc.mime);
      body.append(img);
    } else if (doc.text != null && /\.(md|txt)$/i.test(path)) renderMarkdown(body, doc.text);
    else if (doc.text != null) { body.className = "md"; const pre = el("pre"); pre.append(el("code", "", doc.text)); body.append(pre); }
    else body.append(el("p", "win-note", "Этот файл нельзя показать здесь. Скачайте его, чтобы открыть."));
    view.replaceChildren(head, el("p", "win-note", `${path} · ${size(data.length)} · ${when(doc.changed)}`), body);
    if (doc.versions.length) {
      const old = el("details");
      old.append(el("summary", "", `Прежние версии (${doc.versions.length})`), ...doc.versions.map(v => {
        const row = el("div", "doc-deleted");
        row.append(el("span", "", `До ${when(v.replaced)}${v.by ? " · " + v.by : ""}`),
          button("Вернуть", async () => { await api("restore", { path, version: v.id }); await load(); await open(path); }));
        return row;
      }));
      view.append(old);
    }
    view.scrollTop = 0;
    renderList();
  }

  async function add(files) {
    showError(""); showNote("");
    let folder = $("archive-section").value.trim().replace(/^[\\/]+/, "");
    const done = [], failed = [];
    if (section && !inside({ path: folder + "/" })) folder = section.folder + (folder ? "/" + folder : "");
    for (const f of files) {
      const path = (folder ? folder + "/" : "") + f.name;
      try {
        if (f.size > 25 * 1024 * 1024) throw new Error("файл больше 25 МБ");
        const data = await BossPanel.toBase64(f);
        try { await api("save", { path, data }); } catch (e) {
          if (e.status !== 409) throw e;
          if (!confirm(`«${path}» уже есть в архиве. Заменить? Прежняя версия сохранится.`)) continue;
          await api("save", { path, data, version: (await api("read", { path })).version });
        }
        done.push(path);
      } catch (e) { failed.push(`${f.name}: ${errorText(e)}`); }
    }
    $("archive-query").value = "";
    await load();
    if (done.length === 1) await open(done[0]);
    if (done.length) showNote(`Добавлено: ${done.join(", ")}`);
    if (failed.length) showError(failed.join("\n"));
  }

  $("archive-file").onchange = async ev => { const files = [...ev.target.files]; ev.target.value = ""; await add(files); };
  $("archive-add").onclick = () => $("archive-file").click();
  let timer = 0;
  $("archive-query").addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(load, 250); });
  dialog.addEventListener("dragover", ev => ev.preventDefault());
  dialog.addEventListener("drop", ev => { ev.preventDefault(); if (ev.dataTransfer.files.length) add([...ev.dataTransfer.files]); });
  dialog.addEventListener("close", clear);

  function show(id = "") {
    section = BossPanel.rooms().find(r => r.id && r.id === id) || null;
    $("archive-title").textContent = section ? `Архив: ${section.title}` : "Архив знаний";
    $("archive-section").value = section ? section.folder : "";
    $("archive-who").textContent = section
      ? "Этот раздел видят только вы, босс и сотрудники отдела. Остальные читают его, когда вы прямо просите об этом в задаче."
      : "Архив читают и пополняют все сотрудники, в любом режиме." + BossPanel.rooms().filter(r => r.id).map(r => ` Раздел «${r.folder}» закрыт для остальных отделов.`).join("");
    $("archive-query").value = "";
    showError(""); showNote(""); clear();
    if (!dialog.open) dialog.showModal();
    load();
  }
  $("archive-open").onclick = () => show();
  return { open: show, /** somebody finished: there may be new documents */ refresh() { if (dialog.open) load(); } };
})();
