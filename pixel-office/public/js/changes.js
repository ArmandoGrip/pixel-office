/* pull requests: what a task changed in its copy of the project, and the button
   that sends it to GitHub. Diffs quote any file, so they are shown as text only. */
"use strict";

const ChangesWindow = (() => {
  const $ = id => document.getElementById(id);
  const dialog = $("changes-dialog"), form = $("changes-form");
  const MARK = { A: "новый", D: "удалён" };
  let no = null, found = null, busy = false, asked = false;

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }
  function link(pr) {
    const a = el("a", "", `PR №${pr.number}`);
    a.href = /^https:\/\/github\.com\//.test(pr.url) ? pr.url : "#";
    a.target = "_blank"; a.rel = "noopener noreferrer";
    return a;
  }

  /** the line about the pull request of a task, or null */
  function row(task) {
    const pr = task && task.pr;
    if (task?.mode !== "pr" || !pr) return null;
    const node = el("div", "pr-row");
    if (pr.url) node.append(link(pr));
    if (BossPanel.isActive(task)) { if (!pr.url) return null; return node; }
    if (pr.state === "removed") node.append(el("span", "win-note", "Копия проекта удалена."));
    else if (pr.error) node.append(el("span", "win-error", "Не получилось прочитать правки: " + pr.error));
    else if (pr.files) {
      const b = el("button", "win-primary", pr.url ? `Новые правки (${pr.files})` : `Посмотреть правки (${pr.files})`);
      b.type = "button";
      b.onclick = () => open(task.n);
      node.append(b);
    } else if (pr.state === "ready") node.append(el("span", "win-note", pr.url ? "Все правки отправлены." : "Файлы не изменились, отправлять нечего."));
    return node.childNodes.length ? node : null;
  }

  function showError(text) { $("changes-error").textContent = text || ""; $("changes-error").classList.toggle("hidden", !text); }
  function buttons() {
    const risky = found && found.files.some(f => f.risk);
    $("changes-send").disabled = busy || !found || !found.files.length || found.files.some(f=>f.blocked) || (risky && !$("changes-confirm").checked);
    $("changes-send").textContent = busy === "send" ? "Отправляю…" : found && found.url ? `Добавить в PR №${found.number}` : "Создать PR";
    $("changes-discard").disabled = !!busy || !found;
    $("changes-discard").textContent = asked ? "Точно удалить копию?" : "Удалить правки";
  }

  function patch(text) {
    const pre = el("pre", "diff");
    for (const l of text.replace(/\n$/, "").split("\n")) {
      pre.append(el("span", l[0] === "+" ? "diff-add" : l[0] === "-" ? "diff-del" : l.startsWith("@@") ? "diff-at" : "", l + "\n"));
    }
    return pre;
  }
  function fileNode(f, few) {
    const node = el("details", "diff-file"), head = el("summary");
    head.append(el("span", "diff-path", f.path));
    if (MARK[f.status]) head.append(el("span", "win-note", MARK[f.status]));
    head.append(f.binary ? el("span", "win-note", "двоичный файл") : el("span", "diff-count", `+${f.add} −${f.del}`));
    if (f.risk) head.append(el("span", "diff-risk", f.risk));
    node.append(head);
    const fill = () => {
      if (!node.open || node.children.length > 1) return;
      node.append(f.patch ? patch(f.patch) : el("p", "win-note", f.redacted ? "Содержимое скрыто политикой безопасности." : "Текста для показа нет."));
      if (f.cut) node.append(el("p", "win-error", "Показано не всё. Целиком файл лежит здесь: " + found.dir));
    };
    node.addEventListener("toggle", fill);
    node.open = few || !!f.risk;
    fill();
    return node;
  }

  function render() {
    $("changes-place").textContent = found ? `${found.repo}: новая ветка ${found.branch}, PR в ${found.base}` : "Читаю правки…";
    $("changes-list").replaceChildren(...(found ? found.files.map(f => fileNode(f, found.files.length <= 5)) : []));
    $("changes-confirm-box").classList.toggle("hidden", !found || !found.files.some(f => f.risk && !f.blocked));
    $("changes-body-box").classList.toggle("hidden", !!(found && found.url));
    $("changes-title-label").textContent = found && found.url ? "Что изменилось (текст коммита)" : "Заголовок PR";
    buttons();
  }

  async function open(n) {
    no = n; found = null; busy = false; asked = false;
    form.reset(); showError(""); $("changes-done").classList.add("hidden");
    form.classList.remove("hidden");
    $("changes-heading").textContent = `Правки по задаче №${n}`;
    render();
    if (!dialog.open) dialog.showModal();
    try {
      const data = await BossPanel.api("/changes", { n });
      if (no !== n) return;
      found = data;
      $("changes-name").value = data.title; $("changes-text").value = data.body;
    } catch (e) { if (no === n) { $("changes-place").textContent = ""; showError(errorText(e)); } return; }
    render();
  }

  form.addEventListener("submit", async ev => {
    ev.preventDefault();
    if (busy || !found) return;
    const n = no, more = !!found.url;
    busy = "send"; showError(""); buttons();
    try {
      const pr = await BossPanel.api("/pr", {
        n, tree: found.tree, title: $("changes-name").value, body: $("changes-text").value, confirmed: $("changes-confirm").checked,
      });
      if (no === n) {
        form.classList.add("hidden");
        $("changes-list").replaceChildren();
        $("changes-done").replaceChildren(more ? "Правки добавлены: " : pr.draft ? "Черновик создан: " : "PR создан (черновики в этом репозитории недоступны): ", link(pr));
        $("changes-done").classList.remove("hidden");
      }
    } catch (e) { if (no === n) showError(errorText(e)); }
    if (no === n) { busy = false; buttons(); }
  });
  $("changes-discard").onclick = async () => {
    if (!asked) { asked = true; buttons(); return; }
    const n = no;
    busy = "discard"; showError(""); buttons();
    try { await BossPanel.api("/discard", { n }); if (no === n) dialog.close(); } catch (e) { if (no === n) showError(errorText(e)); }
    if (no === n) { busy = false; asked = false; buttons(); }
  };
  $("changes-confirm").onchange = buttons;

  return { open, row, setup: () => setupDialog(dialog, $("changes-close")) };
})();
