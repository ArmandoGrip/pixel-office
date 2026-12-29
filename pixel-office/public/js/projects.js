/* Project rooms reuse the actual permanent employees and the existing task API.
   There are no extra Claude processes until a task is assigned. */
"use strict";
const ProjectRooms = (() => {
  const $ = id => document.getElementById(id);
  const view = $("project-view"), room = $("project-room"), select = $("project-select");
  const dialog = $("project-dialog"), form = $("project-form");
  let projects = [], current = "", editing = "", deleting = null, removing = false, enabled = false, shape = "", saving = false, previousZoomHidden = true, mapFocus = () => {};
  const members = id => [...People.all.values()].filter(p => p.staff && p.projectId === id);
  const cleanColor = c => /^#[0-9a-f]{6}$/i.test(c) ? c : "#407bc0";
  const html = (tag, cls, text) => { const el = document.createElement(tag); if (cls) el.className = cls; if (text) el.textContent = text; return el; };
  const previews = new Map(), templates = new Map();
  function shaded(hex, amount) {
    const nums = [1,3,5].map(i => parseInt(hex.slice(i,i+2),16));
    return "#" + nums.map(n => Math.round(amount < 0 ? n * (1 + amount) : n + (255 - n) * amount).toString(16).padStart(2,"0")).join("");
  }
  function spriteUrl(p, pose = "stand_front") {
    const look = p.look === "woman" ? "woman" : "worker", c = cleanColor(p.shirtColor);
    const key = look + c + pose;
    let pending = previews.get(key);
    if (!pending) {
      const template = look + "_" + pose;
      if (!templates.has(template)) templates.set(template, fetch("/assets/" + template + ".svg").then(r => { if (!r.ok) throw new Error("sprite"); return r.text(); }));
      pending = templates.get(template).then(svg => {
        // Only the known shirt gradient; hair, skin, trousers and accessories remain intact.
        const recolored = svg.replace(/(<linearGradient id="gf6f3fa"[^>]*>)(.*?)(<\/linearGradient>)/s,
          (_, start, stops, end) => { let i = 0; const colors = [shaded(c,.22), c, shaded(c,-.24)]; return start + stops.replace(/stop-color="#[\da-f]{6}"/ig, () => 'stop-color="' + colors[i++] + '"') + end; });
        return URL.createObjectURL(new Blob([recolored], { type: "image/svg+xml" }));
      }).catch(() => "/assets/" + template + ".svg");
      previews.set(key, pending);
    }
    return pending;
  }
  async function avatar(img, p) { img.src = await spriteUrl(p); }
  // Release recoloured sprite URLs on navigation.
  window.addEventListener("pagehide", () => { for (const promise of previews.values()) promise.then(url => { if (url.startsWith("blob:")) URL.revokeObjectURL(url); }); previews.clear(); });
  function card(p) {
    const button = html("button", "project-agent" + (p.projectLead ? " project-manager" : ""));
    button.type = "button";
    const [status, cls] = People.status(p);
    const portrait = html("span", "project-portrait");
    const sprite = html("img", "project-sprite"); sprite.alt = ""; avatar(sprite, p);
    const desk = html("img", "project-desk"); desk.alt = ""; desk.src = Workstations.asset(p); desk.title = Workstations.label(p);
    portrait.append(sprite, desk);
    const badge = html("span", "pill " + cls, status);
    button.append(portrait, html("strong", "project-agent-name", p.name), html("span", "project-role", p.role || "Временный субагент"), badge);
    button.onclick = () => WorkerWindow.open(People.all.get(p.id) || p);
    return button;
  }
  function refresh() {
    if (view.classList.contains("hidden")) return;
    const project = projects.find(p => p.id === current);
    const people = project ? members(current) : [];
    const temporary = project ? [...People.all.values()].filter(p => !p.staff && p.projectId === current && (p.state === "working" || !People.isSeen(p) || p.no === TaskBoard.latest())) : [];
    const key = JSON.stringify([project, [...people, ...temporary].map(p => [p.id, p.name, p.role, p.look, p.shirtColor, p.projectLead, ...People.status(p)])]);
    if (key === shape) return;
    shape = key;
    $("project-edit").classList.toggle("hidden", !project);
    $("project-task").classList.toggle("hidden", !project);
    $("project-remove").classList.toggle("hidden", !project);
    if (!project) {
      room.replaceChildren(html("h2", "project-room-name", "Проекты"), html("p", "project-empty", "Создайте отдельную комнату, выберите руководителя, количество сотрудников и цвет их футболок."));
      return;
    }
    const header = html("header", "project-room-header");
    header.append(html("h2", "project-room-name", project.name), html("p", "project-subtitle", people.filter(p => !p.projectLead).length + " агентов · руководитель · " + people.filter(p => p.state === "working" || p.waiting).length + " в работе"));
    const manager = html("div", "project-lead-zone");
    for (const p of people.filter(p => p.projectLead)) manager.append(card(p));
    const grid = html("div", "project-desks");
    for (const p of people.filter(p => !p.projectLead)) grid.append(card(p));
    room.replaceChildren(header, manager, grid);
    if (temporary.length) {
      room.append(html("h3", "project-extra-title", "Временные субагенты"));
      const extra = html("div", "project-desks");
      for (const p of temporary) extra.append(card(p));
      room.append(extra);
    }
  }
  function menu() {
    select.replaceChildren(new Option("Выбрать проект", ""), ...projects.map(p => new Option(p.name, p.id)));
    select.value = current;
    select.disabled = !projects.length;
  }
  function show(id = "") {
    if (!enabled) return;
    current = projects.some(p => p.id === id) ? id : projects.some(p => p.id === current) ? current : projects[0]?.id || "";
    if (view.classList.contains("hidden")) previousZoomHidden = $("zoom-reset").classList.contains("hidden");
    $("stage").classList.add("hidden"); $("zoom-reset").classList.add("hidden"); view.classList.remove("hidden");
    menu(); shape = ""; refresh();
  }
  function home() { if (!view.classList.contains("hidden")) $("zoom-reset").classList.toggle("hidden", previousZoomHidden); view.classList.add("hidden"); $("stage").classList.remove("hidden"); }
  function error(message = "") { $("project-error").textContent = message; $("project-error").classList.toggle("hidden", !message); }
  function openEditor(id = "") {
    editing = id;
    const project = projects.find(p => p.id === id), people = project ? members(id) : [];
    form.reset(); error(); $("project-members").replaceChildren();
    $("project-title").textContent = project ? "Настроить проект" : "Новый проект";
    $("project-save").textContent = project ? "Сохранить" : "Создать комнату";
    $("project-count-label").classList.toggle("hidden", !!project);
    $("project-count").disabled = !!project;
    $("project-lead").value = people.find(p => p.projectLead)?.name || "";
    $("project-name").value = project?.name || "";
    $("project-color").value = project?.color || "#407bc0";
    if (project) {
      $("project-members").append(html("h3", "", "Сотрудники и цвета футболок"));
      for (const p of people) {
        const row = html("div", "project-member-edit"); row.dataset.id = p.id.replace(/^st-/, "");
        const input = (label, field, value, type, max) => {
          const l = html("label", "", label), i = html("input"); i.type = type; i.name = field; i.value = value;
          i.required = true; if (max) i.maxLength = max; l.append(i); return l;
        };
        row.append(input(p.projectLead ? "Руководитель (имя выше)" : "Имя", "name", p.name, "text", 40), input("Роль", "role", p.role, "text", 60), input("Футболка", "shirtColor", cleanColor(p.shirtColor), "color"));
        if (p.projectLead) for (const i of row.querySelectorAll('input[type="text"]')) i.readOnly = true;
        $("project-members").append(row);
      }
    }
    dialog.showModal();
  }
  $("project-color").addEventListener("input", () => {
    for (const i of $("project-members").querySelectorAll('[name="shirtColor"]')) i.value = $("project-color").value;
  });
  form.addEventListener("submit", async e => {
    e.preventDefault(); if (saving) return;
    saving = true; $("project-save").disabled = true; error();
    const body = { name: $("project-name").value, leadName: $("project-lead").value, color: $("project-color").value, count: Number($("project-count").value) };
    if (editing) {
      body.id = editing;
      body.members = [...$("project-members").querySelectorAll("[data-id]")].map(row => ({
        id: row.dataset.id, name: row.querySelector('[name="name"]').value, role: row.querySelector('[name="role"]').value, shirtColor: row.querySelector('[name="shirtColor"]').value,
      }));
    }
    try {
      const result = await BossPanel.api("/project", body);
      // The authorized mutation sends a snapshot, but HTTP can arrive first.
      const state = await fetch("/api/state", { cache: "no-store" }).then(r => r.json());
      for (const p of state.agents || []) if (p.projectId) People.all.set(p.id, p);
      snapshot(state);
      current = result.project.id; menu(); dialog.close();
      home(); // the new room appears immediately in the common office
      const created = !editing, id = current;
      requestAnimationFrame(() => { if (created) mapFocus(id); });
      shape = "";
    } catch (e) { error(errorText(e)); }
    finally { saving = false; $("project-save").disabled = false; }
  });
  const removeDialog=$("project-remove-dialog"),removeForm=$("project-remove-form"),removeName=$("project-remove-name"),removeConfirm=$("project-remove-confirm");
  function removeError(text=""){
    $("project-remove-error").textContent=text;
    $("project-remove-error").classList.toggle("hidden",!text);
  }
  function validateRemoval(){
    removeConfirm.disabled=removing||!deleting||removeName.value!==deleting.name;
  }
  function openRemoval(){
    const p=projects.find(p=>p.id===current);
    if(!p||removing)return;
    deleting={id:p.id,name:p.name};
    removeForm.reset();removeError();
    $("project-remove-summary").textContent="Проект «"+p.name+"» · "+members(p.id).length+" сотрудников (включая руководителя).";
    validateRemoval();removeDialog.showModal();
  }
  setupDialog(removeDialog,$("project-remove-close"));
  $("project-remove-cancel").onclick=()=>removeDialog.close();
  removeDialog.addEventListener("cancel",e=>{if(removing)e.preventDefault();});
  removeName.addEventListener("input",validateRemoval);
  removeForm.addEventListener("submit",async e=>{
    e.preventDefault();if(removing||!deleting||removeName.value!==deleting.name)return;
    const target={...deleting};removing=true;validateRemoval();removeError();
    $("project-remove-close").disabled=$("project-remove-cancel").disabled=true;
    try{
      await BossPanel.api("/project/remove",{id:target.id,confirmed:true,confirmedName:target.name});
      // SSE normally refreshes the map first. Also update on the confirmed HTTP response.
      projects=projects.filter(p=>p.id!==target.id);
      for(const [id,p] of People.all)if(p.projectId===target.id)People.all.delete(id);
      ProjectMap.sync(projects);current=projects[0]?.id||"";menu();shape="";
      removeDialog.close();home();refresh();
    }catch(e){removeError(errorText(e));}
    finally{removing=false;$("project-remove-close").disabled=$("project-remove-cancel").disabled=false;validateRemoval();}
  });
  function snapshot(s) {
    projects = s.projects || []; enabled = !!s.tasks;
    ProjectMap.sync(projects);
    $("projects-open").classList.toggle("hidden", !enabled);
    if (!enabled) { home(); return; }
    if (!projects.some(p => p.id === current)) current = projects[0]?.id || "";
    menu();
    refresh();
  }
  setupDialog(dialog, $("project-close"));
  $("projects-open").onclick = () => show();
  $("project-home").onclick = home;
  select.onchange = () => { current = select.value; shape = ""; refresh(); };
  $("project-create").onclick = () => openEditor();
  $("project-edit").onclick = () => openEditor(current);
  $("project-task").onclick = () => BossPanel.open(current);
  $("project-remove").onclick = openRemoval;
  return { snapshot, refresh, show, spriteUrl, create(){if(enabled&&projects.length<8)openEditor();}, onMapFocus(fn) { mapFocus = fn; } };
})();
