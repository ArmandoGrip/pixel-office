/* boot, SSE wiring, game loop, UI interactions */
"use strict";

(function main() {
  const canvas = document.getElementById("stage");
  const ctx = canvas.getContext("2d");

  const office = new Office();
  const scene = new Scene();
  // debug hook (harmless in production)
  window.__officeDebug = () => [...office.workers.values()].map(w => ({
    name: w.name, state: w.state, x: Math.round(w.x), y: Math.round(w.y),
    wp: w.waypoints.length, queue: [...deliveryQueue],
    zzz: w.zzz.map(z => ({ x: Math.round(z.x), y: Math.round(z.y), t: Math.round(z.t) })),
    visible: w.bubble.visible, head: w.headPos(), hitBounds: w.hitBounds(),
    no: w.no, id: w.id,
  }));

  const connPill = document.getElementById("conn-pill");
  const sessionLabel = document.getElementById("session-label");
  const agentCount = document.getElementById("agent-count");
  const hint = document.getElementById("hint");
  const HINT = hint.textContent;
  const offlineHint = document.getElementById("offline-hint");
  function setConn(cls, text) {
    connPill.className = "pill " + cls;
    connPill.textContent = text;
  }

  function refreshChrome(snapshot) {
    const projectPeople = [...People.all.values()].filter(p => p.projectId && (p.staff || p.state === "working" || !People.isSeen(p) || p.no === TaskBoard.latest())).length;
    const n = office.workers.size + projectPeople;
    agentCount.textContent = `Сотрудников: ${n}`;
    if (snapshot) {
      sessionLabel.textContent = snapshot.sessionLabel || "";
      if (snapshot.demo) setConn("pill-ok", "Демо");
      else setConn("pill-ok", "Прямой эфир");
      BossPanel.snapshot(snapshot);
      ProjectRooms.snapshot(snapshot);
    }
    // below the canvas, so it can never cover the boss
    const idle = gotSnapshot && [...People.all.values()].every(p => p.staff && p.state === "idle" && !p.waiting);
    hint.classList.toggle("idle", idle);
    hint.textContent = !idle ? HINT
      : BossPanel.isRunning() ? "Босс разбирает задачу, сотрудники скоро придут"
      : BossPanel.isEnabled() ? "Нажмите на босса или на постоянного сотрудника, чтобы дать задачу. Колесо мыши приближает офис"
      : "Сейчас никто не работает. Сотрудники придут, когда Codex или Claude Code запустит субагентов";
    Boss.invite(idle && BossPanel.isEnabled() && !BossPanel.isRunning());
    ProjectRooms.refresh();
  }

  /* ------------------------------------------------------------ SSE */
  let es = null, retries = 0, gotSnapshot = false;

  /** make the picture in the office match what is known about a worker */
  function place(p) {
    if (p.projectId) return; // project members have their own room, not a seat in the common office
    const seen = People.isSeen(p), latest = TaskBoard.latest();
    if (p.staff) {
      // the secretary sits at the entrance, the others have offices
      const staff = [...People.all.values()].filter(x => x.staff && !x.projectId);
      const front = staff.find(x => x.id === "st-secretary" && !x.section) || staff.find(x => !x.section && /^секретар/i.test(x.role));
      // a department has rooms of its own
      const rest = staff.filter(x => x !== front && (x.section || "") === (p.section || ""));
      const rooms = LAYOUT.staffDesks.map((d, i) => i).filter(i => (LAYOUT.staffDesks[i].section || "") === (p.section || ""));
      const w = office.seat(p, p === front ? LAYOUT.secretary : rooms[rest.indexOf(p)]);
      w.setText(p.text || "");
      if (p.state === "working") w.state = "working";
      else if (p.state === "failed" && !seen) { w.state = "failed_idle"; w.bubble.mood = "error"; }
      else if (p.state === "completed" && !seen) {
        w.onCompleted();
        const slot = w.queueSlot();
        w.x = slot.x; w.y = slot.y; w.waypoints = [];
      }
      return;
    }
    if (p.state !== "working" && seen && latest && p.no !== latest) return;   // went home
    const w = office.spawn(p.id, p.name, p.no);
    w.setText(p.text || "");
    if (p.state === "working") w.state = "working";
    else if (p.state === "failed" || p.state === "failed_idle") { w.state = "failed_idle"; w.bubble.mood = "error"; }
    else if (!seen) {                         // still in the queue at the boss
      w.onCompleted();
      const slot = w.queueSlot();
      w.x = slot.x; w.y = slot.y;
    } else {
      w.state = "resting";
      const s = w.restSpot = claimRestSpot(w.id);
      w.x = s.x;
      w.y = s.y;
      w.bubble.mood = "dim";
    }
    w.waypoints = [];
    if (w.desk && w.state === "working") { w.x = w.desk.x - 12; w.y = w.desk.y + 4; }
  }

  /** a walk nobody asked for never takes away someone who brings a result */
  function startWalk(p) {
    if (p.projectId) return false;
    const w = office.get(p.id), host = p.walk.host && office.get(p.walk.host);
    const unread = p.state !== "idle" && !People.isSeen(p);
    if (!w || p.state === "working" || (p.walk.auto && unread) || (p.walk.host && !(host && host.state === "idle"))) {
      p.walk = null;
      return false;
    }
    w.goRest(p.walk.kind, host);
    return true;
  }

  function applySnapshot(s) {
    office.reset();
    People.persist = !s.demo;                 // demo workers come back with the same ids
    People.all.clear();
    for (const a of s.agents || []) People.all.set(a.id, a);
    TaskBoard.setLabel(s.sessionLabel);
    TaskBoard.snapshot(s);
    refreshChrome(s);
    for (const p of People.all.values()) place(p);
    for (const p of People.all.values()) {
      if (p.walk && startWalk(p)) { const w = office.get(p.id); w.x = w.restSpot.x; w.y = w.restSpot.y; w.waypoints = []; }
      WorkerWindow.update(p);
    }
    refreshChrome();
  }

  /** a new task: those whose results were read make room for the new workers */
  function sendHome(no) {
    for (const p of People.all.values()) {
      if (p.no !== no && p.state !== "working" && !p.waiting && People.isSeen(p)) office.get(p.id)?.onLeave();
    }
  }

  function changed(p) {
    WorkerWindow.update(p);
    TaskBoard.render();
    refreshChrome();
  }

  function connect() {
    if (es) es.close();
    es = new EventSource("/events");
    es.onopen = () => { retries = 0; offlineHint.classList.add("hidden"); };
    es.onerror = () => {
      setConn("pill-err", "Нет связи");
      if (++retries >= 4) {
        offlineHint.classList.remove("hidden");
        es.close();
      }
    };
    es.onmessage = (e) => {
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      const now = performance.now();
      stale = true;
      const person = msg.id != null ? People.all.get(msg.id) : null;
      switch (msg.type) {
        case "snapshot":
          gotSnapshot = true;
          applySnapshot(msg);
          break;
        case "spawn": {
          const p = { id: msg.id, name: msg.name, no: msg.no || null, task: msg.task || msg.name,
            state: "working", waiting: false, history: [], turns: [], text: "", projectId: msg.projectId || "", shirtColor: msg.shirtColor || "" };
          People.all.set(p.id, p);
          if (!p.projectId) office.spawn(p.id, p.name, p.no).setText("Приступаю к работе…");
          changed(p);
          break;
        }
        case "person": {                      // new work for a permanent employee
          const p = msg.person, w = office.get(p.id);
          People.all.set(p.id, p);
          if (w) { w.no = p.no; w.setText("Приступаю к работе…"); }
          changed(p);
          break;
        }
        case "task":
          if (person) { person.task = msg.task; changed(person); }
          break;
        case "progress":
          if (person) { person.history.push(msg.text); WorkerWindow.update(person); }
          break;
        case "output":
          if (person) { person.text = msg.text; office.get(msg.id)?.setText(msg.text); }
          break;
        case "turns":
          if (person) { person.turns = msg.turns; person.waiting = msg.waiting; changed(person); }
          break;
        case "state": {
          if (!person) break;
          let w = office.get(msg.id);
          if (msg.state === "recalled" || msg.state === "working") {
            person.state = "working"; person.waiting = false;
            if (w && w.state === "leaving") { office.remove(w.id); w = null; }
            if (w) w.onRecalled();
            else if (!person.projectId) office.spawn(person.id, person.name, person.no);
          } else if (msg.state === "completed") {
            person.state = "completed";
            if (w && msg.summary) w.setText(msg.summary);
            w?.onCompleted();
          } else if (msg.state === "failed") {
            person.state = "failed";
            w?.onFailed(now);
          }
          changed(person);                    // an open window marks it as read
          if (msg.state !== "recalled" && People.isSeen(person)) w?.onRead(now);
          break;
        }
        case "task-update": {
          const fresh = !TaskBoard.get(msg.item.n);
          TaskBoard.update(msg.item);
          BossPanel.update(msg.item);
          WorkerWindow.refresh();
          if (fresh) sendHome(msg.item.n);
          refreshChrome();
          break;
        }
        case "walk": {                        // a break, or the end of it
          if (!person) break;
          const w = office.get(msg.id);
          person.walk = msg.walk;
          if (!w || person.state === "working") { changed(person); break; }
          if (msg.walk) startWalk(person);
          else if (["resting", "rest_walk"].includes(w.state)) {
            w.goHome();
            if (person.state === "completed" && !People.isSeen(person)) w.onCompleted();
          }
          changed(person);
          break;
        }
        case "busy":
          BossPanel.setBusy(msg.busy);
          WorkerWindow.refresh();
          TaskBoard.render();
          ArchiveWindow.refresh();
          refreshChrome();
          break;
        case "session":
          if (msg.label) { sessionLabel.textContent = msg.label; TaskBoard.setLabel(msg.label); }
          refreshChrome();
          break;
        case "reset":
          office.reset();
          People.forget();
          WorkerWindow.close();
          TaskBoard.render();
          refreshChrome();
          break;
      }
    };
  }

  document.getElementById("reload-btn").onclick = () => { retries = 0; connect(); };

  document.getElementById("tasks-open").onclick = () => TaskBoard.open();
  WorkerWindow.onRead(p => {
    office.get(p.id)?.onRead(performance.now());
    TaskBoard.render();
    ProjectRooms.refresh();
  });

  /* zoom with the wheel, move by dragging; x, y is the top left corner shown */
  const view = { z: 1, x: 0, y: 0 };
  function clampView(world = ProjectMap.world()) {
    view.x = Math.max(0, Math.min(world.W * (1 - 1 / view.z), view.x));
    view.y = Math.max(0, Math.min(world.H * (1 - 1 / view.z), view.y));
    document.getElementById("zoom-reset").classList.toggle("hidden", view.z === 1);
  }
  function zoomAt(point, z) {
    const world = ProjectMap.world();
    view.z = Math.max(1, Math.min(Math.max(3, 3 * Math.max(world.W / LAYOUT.W, world.H / LAYOUT.H)), z));
    if (view.z < 1.02) view.z = 1;
    view.x = point.x - point.sx / view.z;
    view.y = point.y - point.sy / view.z;
    clampView();
  }
  canvas.addEventListener("wheel", ev => {
    const point = canvasPoint(ev);
    if (!point) return;
    ev.preventDefault();
    zoomAt(point, view.z * Math.exp(-Math.max(-100, Math.min(100, ev.deltaY)) * 0.002));
  }, { passive: false });
  let drag = null, dragged = false;
  canvas.addEventListener("pointerdown", ev => {
    dragged = false;
    const point = canvasPoint(ev);
    drag = point && ev.button === 0 ? { sx: point.sx, sy: point.sy, x: view.x, y: view.y } : null;
  });
  window.addEventListener("pointerup", () => { drag = null; });
  window.addEventListener("pointermove", ev => {
    const point = drag && canvasPoint(ev);
    if (!point) return;
    const dx = point.sx - drag.sx, dy = point.sy - drag.sy;
    if (!dragged && Math.hypot(dx, dy) < 8) return;
    dragged = view.z > 1;
    view.x = drag.x - dx / view.z;
    view.y = drag.y - dy / view.z;
    clampView();
  });
  document.getElementById("zoom-reset").onclick = () => { view.z = 1; clampView(); };
  ProjectRooms.onMapFocus(id => {
    const world = ProjectMap.world(), room = ProjectMap.focus(id);
    // Keep the full building visible initially; in larger buildings focus the new room.
    view.z = world.rooms.length <= 2 || !room ? 1 : Math.max(1, world.H / (LAYOUT.H + 1080));
    if (room && view.z > 1) {
      view.x = room.x + room.w / 2 - world.W / (2 * view.z);
      view.y = room.y + room.h / 2 - world.H / (2 * view.z);
    } else { view.x=0; view.y=0; }
    clampView(world);
    stale = true;
  });

  function canvasPoint(ev) {
    const r = canvas.getBoundingClientRect(), world = ProjectMap.world();
    if (!r.width || !r.height) return null;
    const scale = Math.min(r.width / world.W, r.height / world.H);
    const left = r.left + (r.width - world.W * scale) / 2;
    const top = r.top + (r.height - world.H * scale) / 2;
    const x = (ev.clientX - left) / scale;
    const y = (ev.clientY - top) / scale;
    if (x < 0 || x > world.W || y < 0 || y > world.H) return null;
    return { x: view.x + x / view.z, y: view.y + y / view.z, sx: x, sy: y };
  }

  canvas.addEventListener("click", (ev) => {
    const point = canvasPoint(ev);
    if (!point || dragged) return;
    const projectHit = ProjectMap.find(point.x,point.y);
    if (projectHit) {
      if (projectHit.person) { const p = People.all.get(projectHit.person); if (p) WorkerWindow.open(p); }
      else ProjectRooms.show(projectHit.project);
      return;
    }
    if (point.x > LAYOUT.W || point.y > LAYOUT.H) return;
    // Employees with lower feet are drawn later, so test those first.
    const workers = [...office.workers.values()].sort((a, b) => {
      const ab = a.hitBounds(), bb = b.hitBounds();
      return (bb.y + bb.h) - (ab.y + ab.h);
    });
    if (overReports(point)) { ReportsWindow.open(); return; }
    for (const w of workers) {
      if (w.hitTest(point.x, point.y)) { WorkerWindow.open(People.all.get(w.id)); return; }
    }
    if (scene.hitBoard(point.x, point.y)) TaskBoard.open();
    else if (BossPanel.isEnabled() && scene.hitArchive(point.x, point.y)) ArchiveWindow.open(scene.hitArchive(point.x, point.y).section);
    else if (Boss.hitTest(point.x, point.y)) BossPanel.open();
    else if (BossPanel.isEnabled() && office.freeOffice(point)) TeamWindow.open();
  });
  // small, so it goes before the secretary sitting next to it
  function overReports(point) { return !!point && BossPanel.isEnabled() && scene.hitReports(point.x, point.y); }
  let overBoard = false, overArchive = null, overFolder = false, overProject = null;
  canvas.addEventListener("mousemove", (ev) => {
    const point = canvasPoint(ev);
    overProject = point ? ProjectMap.find(point.x,point.y) : null;
    overBoard = !!point && scene.hitBoard(point.x, point.y);
    overArchive = (point && BossPanel.isEnabled() && scene.hitArchive(point.x, point.y)) || null;
    overFolder = overReports(point);
    canvas.style.cursor = point && (overProject || overBoard || overFolder || overArchive || Boss.hitTest(point.x, point.y) || (BossPanel.isEnabled() && office.freeOffice(point)) || [...office.workers.values()]
      .some(w => w.hitTest(point.x, point.y))) ? "pointer" : "default";
  });

  canvas.addEventListener("mouseleave", () => { overProject = null; });

  /* ------------------------------------------------------------ loop */
  let last = performance.now();
  let scale = 0, wanted = 0, wantedAt = 0;
  /** draw at the real number of screen pixels, so that the picture stays sharp */
  let previousWorld = "";
  function fit(world) {
    const r = canvas.getBoundingClientRect();
    const base = Math.max(0.25, Math.min(3, Math.min(r.width / world.W, r.height / world.H) * (devicePixelRatio || 1)));
    if (!r.width) return;
    const signature = world.W + ":" + world.H;
    if (previousWorld !== signature) { previousWorld = signature; clampView(world); }
    if (canvas.width !== Math.round(world.W * base) || canvas.height !== Math.round(world.H * base)) {
      canvas.width = Math.round(world.W * base);
      canvas.height = Math.round(world.H * base);
    }
    // pictures are redrawn for the new size once zooming stops
    const want = Math.min(3, base * view.z), now = performance.now();
    if (want !== wanted) { wanted = want; wantedAt = now; }
    if (Math.abs(want - scale) < 0.005 || (scale && now - wantedAt < 160)) return;
    scale = want;
    SPRITES.setScale(scale);
    scene.setScale(scale);
  }

  /* The picture is drawn again only when it has changed. Swaying at a desk needs no
     more than 30 pictures a second, and so does everything behind an open window. */
  let stale = true, drawnAt = 0, drawnAs = "", moved = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    const world = ProjectMap.world();
    fit(world);
    const dt = Math.min(100, now - last);
    last = now;
    office.update(now, dt);
    const movingProjects = world.rooms.some(r=>[...r.seats,...r.lobby].some(s=>s.person.state==="working"&&!s.person.waiting));
    const motion = Math.max(office.motion(now), movingProjects ? 1 : 0), unread = People.unread(), reports = BossPanel.isEnabled();
    const as = [canvas.width, canvas.height, scale, view.z, view.x, view.y, overBoard, overArchive ? overArchive.section : null, overFolder, unread, reports, world.W, world.H, ProjectMap.revision(), overProject?.project || ""].join(" ");
    if (motion < moved || as !== drawnAs) stale = true;        // what has just stopped is drawn at rest
    moved = motion;
    const wait = !motion ? 1000 : motion === 1 || document.querySelector("dialog[open]") ? 31 : 12;
    if (!stale && now - drawnAt < wait) return;
    stale = false; drawnAt = now; drawnAs = as;
    const kx = canvas.width / world.W * view.z, ky = canvas.height / world.H * view.z;
    ctx.setTransform(kx, 0, 0, ky, -view.x * kx, -view.y * ky);
    ctx.clearRect(0, 0, world.W, world.H);
    scene.draw(ctx, { hover: overBoard, unread, extended: world.rooms.length>0 });
    office.draw(ctx, now, { overArchive, reports, overReports: overFolder });
    ProjectMap.draw(ctx, now, world, overProject, {x:view.x,y:view.y,w:world.W/view.z,h:world.H/view.z});
  }

  ctx.fillStyle = "#4a3d5c";
  ctx.fillRect(0, 0, LAYOUT.W, LAYOUT.H);
  ctx.fillStyle = "#ffe9c9";
  ctx.font = "16px sans-serif";
  ctx.fillText("Офис открывается…", 40, 60);

  SPRITES.load().then(() => {
    connect();
    requestAnimationFrame(frame);
  });
})();
