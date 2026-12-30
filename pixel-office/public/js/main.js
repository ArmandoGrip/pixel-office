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
      JournalWindow.enable(!!snapshot.tasks);
      ProjectArchiveWindow.enable(!!snapshot.tasks);
      SecretaryWindow.enable(!!snapshot.tasks);
      ProjectRooms.snapshot(snapshot);
    }
    // The local office hint stays under the canvas
    const idle = gotSnapshot && [...People.all.values()].every(p => p.staff && p.state === "idle" && !p.waiting);
    hint.classList.toggle("idle", idle);
    hint.textContent = !idle ? HINT
      : BossPanel.isRunning() ? "Босс разбирает задачу, сотрудники скоро придут"
      : BossPanel.isEnabled() ? "Шеф — поручение · сотрудники — чат · планшеты PM и архивариуса — проекты и команда · шкафы — документы"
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
      const index=staffSeatIndex(p,[...People.all.values()]);
      if(!Number.isInteger(index)){console.warn("Нет свободного рабочего места");return;}
      const w=office.seat(p,index);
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
    if (!w || w.state==="colleague_delivery" || p.state === "working" || (p.walk.auto && unread) || (p.walk.host && !(host && host.state === "idle"))) {
      p.walk = null;
      return false;
    }
    w.goRest(p.walk.kind, host);
    return true;
  }

  function applySnapshot(s) {
    office.reset();ProjectMap.resetDeliveries();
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
      const worker=office.get(p.id),task=TaskBoard.get(p.no);
      if (p.no !== no && p.state !== "working" && !p.waiting && People.isSeen(p) && worker?.state!=="colleague_delivery" && !["running","waiting"].includes(task?.status)) worker?.onLeave();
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
            state: "working", waiting: false, history: [], turns: [], text: "", projectId: msg.projectId || "", shirtColor: msg.shirtColor || "", reportTo:msg.reportTo||null };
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
            person.state = "working"; person.waiting = false;ProjectMap.cancelDelivery(person.id);
            if (w && w.state === "leaving") { office.remove(w.id); w = null; }
            if (w) w.onRecalled();
            else if (!person.projectId) office.spawn(person.id, person.name, person.no);
          } else if (msg.state === "completed") {
            const freshCompletion=person.state!=="completed";
            person.state = "completed";person.reportTo=msg.reportTo||person.reportTo||null;
            if (w && msg.summary) w.setText(msg.summary);
            if(freshCompletion){if(person.projectId)ProjectMap.startDelivery(person,now);else w?.onCompleted(person.reportTo,office.workers);}
          } else if (msg.state === "failed") {
            person.state = "failed";ProjectMap.cancelDelivery(person.id);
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
          office.reset();ProjectMap.resetDeliveries();
          People.forget();
          WorkerWindow.close();
          TaskBoard.render();
          refreshChrome();
          break;
      }
    };
  }

  document.getElementById("reload-btn").onclick = () => { location.reload(); };

  WorkerWindow.onRead(p => {
    office.get(p.id)?.onRead(performance.now());
    TaskBoard.render();
    ProjectRooms.refresh();
  });

  /* Full-viewport strategy-game camera: wheel at cursor, screen-edge scroll,
     keyboard and drag all use the same CSS-pixel transform. */
  const view = new OfficeCamera(LAYOUT);
  const minimap=document.getElementById("minimap"), miniCtx=minimap.getContext("2d");
  let drag=null,dragged=false,mouse=null,edgeEnabled=true,miniSignature="";
  const mapControls=document.getElementById("map-controls"),mapToggle=document.getElementById("map-toggle");
  const mapVisibilityKey="pixel-office:minimap-visible";
  let mapVisible=true;
  try{mapVisible=localStorage.getItem(mapVisibilityKey)!=="false";}catch{}
  function setMapVisible(visible,remember=true){
    mapVisible=visible;
    mapControls.classList.toggle("hidden",!visible);
    mapToggle.setAttribute("aria-pressed",String(visible));
    mapToggle.title=visible?"Скрыть мини-карту":"Показать мини-карту";
    // Repaint when shown again. Camera zoom/drag/keyboard/edge settings stay independent.
    if(visible)miniSignature="";
    if(remember)try{localStorage.setItem(mapVisibilityKey,String(visible));}catch{}
  }
  setMapVisible(mapVisible,false);
  mapToggle.onclick=()=>setMapVisible(!mapVisible);
  document.getElementById("map-hide").onclick=()=>setMapVisible(false);

  const keys=new Set();
  const blocked=()=>canvas.classList.contains("hidden")||!!document.querySelector("dialog[open]");
  function resizeView(world=ProjectMap.world()){
    const r=canvas.getBoundingClientRect();
    if(r.width<=0||r.height<=0)return false;
    view.resize(r.width,r.height,world);return true;
  }
  function screenPoint(ev){
    const r=canvas.getBoundingClientRect();
    return {sx:ev.clientX-r.left,sy:ev.clientY-r.top};
  }
  function canvasPoint(ev){
    if(!view.w||blocked())return null;
    const {sx,sy}=screenPoint(ev);
    if(sx<0||sy<0||sx>view.w||sy>view.h)return null;
    const p=view.point(sx,sy);
    return p.x>=0&&p.x<=view.world.W&&p.y>=0&&p.y<=view.world.H?p:null;
  }
  canvas.addEventListener("wheel",ev=>{
    if(blocked()||!resizeView())return;
    ev.preventDefault();const p=screenPoint(ev);
    const delta=ev.deltaY*(ev.deltaMode===1?16:ev.deltaMode===2?view.h:1);
    view.zoom(p.sx,p.sy,Math.exp(-Math.max(-180,Math.min(180,delta))*.0027));updateHover();
  },{passive:false});
  canvas.addEventListener("pointerdown",ev=>{
    if(blocked()||![0,1].includes(ev.button)||!resizeView())return;
    dragged=false;
    const p=screenPoint(ev);
    drag={id:ev.pointerId,sx:p.sx,sy:p.sy,x:view.x,y:view.y};
    canvas.setPointerCapture(ev.pointerId);
    if(ev.button===1)ev.preventDefault();
  });
  canvas.addEventListener("pointermove",ev=>{
    const p=screenPoint(ev);
    mouse=ev.pointerType==="mouse"?p:null;
    if(drag&&drag.id===ev.pointerId){
      const dx=p.sx-drag.sx,dy=p.sy-drag.sy;
      if(!dragged&&Math.hypot(dx,dy)<6)return;
      dragged=true;view.x=drag.x-dx/view.scale;view.y=drag.y-dy/view.scale;view.clamp();
      canvas.style.cursor="grabbing";clearHover();return;
    }
    updateHover();
  });
  function stopDrag(ev){
    if(drag&&(!ev||ev.pointerId===drag.id)){
      const id=drag.id;drag=null;
      if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
    }
    if(ev?.type==="pointercancel"){dragged=true;mouse=null;}
    updateHover();
  }
  canvas.addEventListener("pointerup",stopDrag);
  canvas.addEventListener("pointercancel",stopDrag);
  canvas.addEventListener("lostpointercapture",stopDrag);
  canvas.addEventListener("auxclick",ev=>{if(ev.button===1)ev.preventDefault();});
  const direction={ArrowLeft:[-1,0],KeyA:[-1,0],ArrowRight:[1,0],KeyD:[1,0],ArrowUp:[0,-1],KeyW:[0,-1],ArrowDown:[0,1],KeyS:[0,1]};
  window.addEventListener("keydown",ev=>{
    if(!direction[ev.code]||blocked()||ev.altKey||ev.ctrlKey||ev.metaKey||
       ev.target?.closest?.("input,textarea,select,[contenteditable=true]"))return;
    ev.preventDefault();keys.add(ev.code);
  });
  window.addEventListener("keyup",ev=>keys.delete(ev.code));
  function resetInput(){keys.clear();mouse=null;stopDrag();clearHover();}
  window.addEventListener("blur",resetInput);
  document.addEventListener("visibilitychange",()=>{if(document.hidden)resetInput();});
  document.getElementById("map-edge").onclick=e=>{
    edgeEnabled=!edgeEnabled;e.currentTarget.setAttribute("aria-pressed",String(edgeEnabled));
    e.currentTarget.textContent=edgeEnabled?"Край ✓":"Край ✕";mouse=null;
  };
  document.getElementById("map-minus").onclick=()=>{if(resizeView())view.zoom(view.w/2,view.h/2,.8);};
  document.getElementById("map-plus").onclick=()=>{if(resizeView())view.zoom(view.w/2,view.h/2,1.25);};
  document.getElementById("zoom-reset").onclick=()=>{if(resizeView())view.fitAll();};
  const fullscreen=document.getElementById("fullscreen-toggle");
  fullscreen.onclick=async()=>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();
    }catch{fullscreen.title="Используйте F11 для полноэкранного режима";}
  };
  document.addEventListener("fullscreenchange",()=>{
    fullscreen.title=document.fullscreenElement?"Выйти из полноэкранного режима":"На весь экран";
    fullscreen.setAttribute("aria-label",fullscreen.title);
  });
  if(!document.fullscreenEnabled)fullscreen.classList.add("hidden");
  ProjectRooms.onMapFocus(id=>{
    const room=ProjectMap.focus(id);
    if(room&&resizeView()){view.focus(room);mouse=null;clearHover();}
  });
  function miniTransform(world){
    const k=Math.min((minimap.width-8)/world.W,(minimap.height-8)/world.H);
    return {k,x:(minimap.width-world.W*k)/2,y:(minimap.height-world.H*k)/2};
  }
  function drawMini(world){
    if(!mapVisible)return;
    const sig=[world.W,world.H,ProjectMap.revision(),view.x,view.y,view.scale,view.w,view.h].join(":");
    if(sig===miniSignature)return;miniSignature=sig;
    const {k,x,y}=miniTransform(world),c=miniCtx;
    c.setTransform(1,0,0,1,0,0);c.clearRect(0,0,minimap.width,minimap.height);
    c.setTransform(k,0,0,k,x,y);
    c.fillStyle="#c6a083";c.fillRect(0,0,world.W,world.H);
    c.fillStyle="#9383b8";c.fillRect(0,0,LAYOUT.W,500);
    for(const r of LAYOUT.rooms){c.fillStyle=r.from;c.fillRect(r.x,r.y,r.w,r.h);}
    for(const r of world.slots){c.fillStyle=r.empty?"#d8cfc0":r.project.color||"#9383b8";c.fillRect(r.x+5,r.y+5,r.w-10,r.h-10);}
    const v=view.visible;
    c.strokeStyle="#fff";c.lineWidth=2/k;c.strokeRect(v.x,v.y,v.w,v.h);
  }
  function miniGo(ev){
    if(!mapVisible||blocked()||!view.w)return;
    const r=minimap.getBoundingClientRect(),t=miniTransform(view.world);
    view.center(((ev.clientX-r.left)*minimap.width/r.width-t.x)/t.k,
      ((ev.clientY-r.top)*minimap.height/r.height-t.y)/t.k);
  }
  minimap.addEventListener("pointerdown",ev=>{minimap.setPointerCapture(ev.pointerId);miniGo(ev);});
  minimap.addEventListener("pointermove",ev=>{if(minimap.hasPointerCapture(ev.pointerId))miniGo(ev);});
  function moveCamera(dt){
    if(blocked()){keys.clear();mouse=null;clearHover();return;}
    if(drag)return;
    const edge=edgeEnabled&&mouse?view.edge(mouse.sx,mouse.sy):{x:0,y:0};
    let dx=edge.x,dy=edge.y;
    for(const key of keys){const d=direction[key];dx+=d[0];dy+=d[1];}
    const m=Math.max(1,Math.hypot(dx,dy));
    if(dx||dy){view.pan(dx/m*dt*.65,dy/m*dt*.65);updateHover();}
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
    if (SecretaryWindow.hit(point.x,point.y)) { SecretaryWindow.openNotes(); return; }
    if (JournalWindow.hit(point.x,point.y)) { JournalWindow.openJournal(); return; }
    if (JournalWindow.enabled() && scene.hitAward(point.x,point.y)) { JournalWindow.openRanking(); return; }
    if (overReports(point)) { ReportsWindow.open(); return; }
    const cabinet=ProjectArchiveWindow.hit(point.x,point.y);
    if(cabinet!==null){ProjectArchiveWindow.select(cabinet);return;}
    const management=BossPanel.isEnabled()&&Workstations.managementHit(workers,point.x,point.y);
    if(management){
      if(management.id==="projects")ProjectRooms.create();
      else if(management.id==="team")TeamWindow.open();
      return;
    }
    for (const w of workers) {
      if (w.hitTest(point.x, point.y)) {
        const p=People.all.get(w.id);
        if(!SecretaryWindow.openFor(p))WorkerWindow.open(p);
        return;
      }
    }
    if (scene.hitBoard(point.x, point.y)) TaskBoard.open();
    else if (BossPanel.isEnabled() && scene.hitArchive(point.x, point.y)) ArchiveWindow.open(scene.hitArchive(point.x, point.y).section);
    else if (Boss.hitTest(point.x, point.y)) BossPanel.open();
  });
  // small, so it goes before the secretary sitting next to it
  function overReports(point) { return !!point && BossPanel.isEnabled() && scene.hitReports(point.x, point.y); }
  let overBoard = false, overArchive = null, overFolder = false, overProject = null, overJournal = false, overAward = false, overSecretary = false, overCabinet=null, overManagement=null;
  function clearHover(){overBoard=false;overArchive=null;overFolder=false;overProject=null;overJournal=false;overAward=false;overSecretary=false;overCabinet=null;overManagement=null;canvas.title="";}
  function updateHover(){
    if(!mouse||drag||blocked()){clearHover();return;}
    const p=view.point(mouse.sx,mouse.sy);
    const point=p.x>=0&&p.x<=view.world.W&&p.y>=0&&p.y<=view.world.H?p:null;
    overProject=point?ProjectMap.find(point.x,point.y):null;
    overBoard=!!point&&scene.hitBoard(point.x,point.y);
    overArchive=(point&&BossPanel.isEnabled()&&scene.hitArchive(point.x,point.y))||null;
    overFolder=overReports(point);
    overJournal=!!point&&JournalWindow.hit(point.x,point.y);
    overSecretary=!!point&&SecretaryWindow.hit(point.x,point.y);
    overAward=!!point&&JournalWindow.enabled()&&scene.hitAward(point.x,point.y);
    overCabinet=point?ProjectArchiveWindow.hit(point.x,point.y):null;
    overManagement=point&&BossPanel.isEnabled()?Workstations.managementHit(office.workers.values(),point.x,point.y):null;
    canvas.title=overManagement?.title||"";
    canvas.style.cursor=point&&(overProject||overBoard||overFolder||overJournal||overSecretary||overAward||overArchive||overCabinet!==null||Boss.hitTest(point.x,point.y)||
      overManagement||[...office.workers.values()].some(w=>w.hitTest(point.x,point.y)))?"pointer":"grab";
  }
  canvas.addEventListener("pointerleave",()=>{mouse=null;clearHover();});

  /* ------------------------------------------------------------ loop */
  let last = performance.now();
  let scale = 0, wanted = 0, wantedAt = 0;
  /** Backing buffer is always viewport-sized, not proportional to the whole map. */
  let pixelRatio=1;
  function fit(world) {
    if(!resizeView(world))return false;
    pixelRatio=Math.min(2,window.devicePixelRatio||1);
    const width=Math.max(1,Math.round(view.w*pixelRatio)),height=Math.max(1,Math.round(view.h*pixelRatio));
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;}
    const want=Math.max(.2,Math.min(2,view.scale*pixelRatio)),now=performance.now();
    if(want!==wanted){wanted=want;wantedAt=now;}
    if(Math.abs(want-scale)>=.005&&(!scale||now-wantedAt>=160)){
      scale=want;SPRITES.setScale(scale);scene.setScale(scale);
    }
    return true;
  }

  /* The picture is drawn again only when it has changed. Swaying at a desk needs no
     more than 30 pictures a second, and so does everything behind an open window. */
  let stale = true, drawnAt = 0, drawnAs = "", moved = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    ProjectMap.updateDeliveries(now);
    const world = ProjectMap.world();
    const visible=fit(world);
    const dt = Math.min(100, now - last);
    last = now;
    office.update(now, dt);
    if(!visible){resetInput();return;}
    moveCamera(dt);
    drawMini(world);
    const movingProjects = world.rooms.some(r=>[...r.seats,...r.lobby].some(s=>s.person.state==="working"&&!s.person.waiting));
    const motion = Math.max(office.motion(now), movingProjects ? 1 : 0, ProjectMap.deliveryMotion()), unread = People.unread(), reports = BossPanel.isEnabled();
    const as = [canvas.width, canvas.height, scale, view.scale, view.x, view.y, overBoard, overArchive ? overArchive.section : null, overFolder, overJournal, overAward, overSecretary, SecretaryWindow.revision(), JournalWindow.revision(), ProjectArchiveWindow.revision(),overCabinet,overManagement?.id, unread, reports, world.W, world.H, ProjectMap.revision(), overProject?.project || (overProject?.empty?"empty"+overProject.slot:"")].join(" ");
    if (motion < moved || as !== drawnAs) stale = true;        // what has just stopped is drawn at rest
    moved = motion;
    const wait = !motion ? 1000 : motion === 1 || document.querySelector("dialog[open]") ? 31 : 12;
    if (!stale && now - drawnAt < wait) return;
    stale = false; drawnAt = now; drawnAs = as;
    const k=view.scale*pixelRatio,v=view.visible;
    ctx.setTransform(1,0,0,1,0,0);ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.setTransform(k,0,0,k,-view.x*k,-view.y*k);
    if(v.y<LAYOUT.H&&v.y+v.h>0&&v.x<LAYOUT.W&&v.x+v.w>0){
      scene.draw(ctx,{hover:overBoard,unread,extended:world.slots.length>0,roi:JournalWindow.enabled(),overAward});
      office.draw(ctx,now,{overArchive,reports,overReports:overFolder,overJournal,overSecretary,overManagement:overManagement?.id});
      ProjectArchiveWindow.draw(ctx,overCabinet);
    }
    ProjectMap.draw(ctx,now,world,overProject,v);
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
