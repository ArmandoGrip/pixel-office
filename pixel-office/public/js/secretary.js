/* Deterministic local secretary. A real office employee carries a batch of
 * notices when idle, without changing her server task or consuming AI tokens. */
"use strict";
const SecretaryWindow=(()=>{
  const $=id=>document.getElementById(id);
  const dialog=$("secretary-dialog"), tabs=["notes","today","register","drafts","settings"];
  const el=(tag,cls="",value="")=>{const e=document.createElement(tag);e.className=cls;e.textContent=value;return e;};
  const date=v=>v?new Date(v).toLocaleString("ru-RU",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}):"—";
  const due=v=>v?new Date(v).toLocaleDateString("ru-RU"):"без срока";
  const healthLabels={ok:"ClickUp подключён",waiting:"Синхронизация…",missing_clickup:"Настройте ClickUp в dudu-config.json",not_configured:"Укажите доску и Owner в настройках",config_error:"Ошибка локальных настроек",rate_limited:"Лимит ClickUp: повторим позже",owner_filter_error:"Не подтверждён фильтр Owner: проверьте ID поля. Реестр не обновлён.",error:"Ошибка чтения ClickUp или фильтра Owner"};
  let selectedPerson=null,notesOnly=false;
  let active=false,summary=null,data=null,tab="notes",limit=100,rev=0,timer=null,inFlight=null,loading=false,delivered=new Set();
  try{delivered=new Set(JSON.parse(localStorage.getItem("pixel-office-secretary-delivered")||"[]"));}catch{}
  const isSecretary=p=>p&&p.staff&&!p.projectId&&(p.id==="st-secretary"||/^секретар/i.test(p.role||""));
  const countUnread=()=>Math.max(0,Math.trunc(Number(summary?.unread)||0));
  function updateSummary(s){
    const was=JSON.stringify([summary?.unread,summary?.noteIds]);summary=s;
    if(was!==JSON.stringify([s.unread,s.noteIds]))rev++;
    $("secretary-tab-notes").setAttribute("aria-label",countUnread()?"Секретарь, непрочитанных записок: "+countUnread():"Секретарь, нет непрочитанных записок");
    $("secretary-health").textContent=(healthLabels[s.health]||"Нет данных")+(s.busy?" · проверка…":"")+(s.checkedAt?" · последняя полная проверка "+date(s.checkedAt):"")+(s.sourceError&&s.checkedAt?" · предыдущий снимок, не актуализирован":"");
  }
  async function poll(){
    if(!active||loading)return;
    loading=true;
    try{
      const full=dialog.open&&tab!=="settings";
      const r=await BossPanel.api("/secretary/state",{summary:!full});
      if(!active)return;
      updateSummary(r);
      if(dialog.open&&tab==="drafts")void loadWrites();
      if(full){const changed=!data||data.checkedAt!==r.checkedAt||data.today!==r.today||JSON.stringify(data.notes)!==JSON.stringify(r.notes);data=r;if(changed)render();}
    }catch(e){if(dialog.open)showError(errorText(e));}
    finally{loading=false;}
  }
  function enable(on){
    if(active===on)return;
    active=on;clearInterval(timer);rev++;
    if(on){void poll();timer=setInterval(poll,5000);}
    else if(dialog.open)dialog.close();
  }
  function showError(v){$("secretary-error").textContent=v||"";$("secretary-error").classList.toggle("hidden",!v);}
  let writeState=null,writeLoading=false,writeAction=false;
  async function loadWrites(fill=false){
    if(writeLoading||writeAction)return;writeLoading=true;
    try{
      const latest=await BossPanel.api("/secretary/writes",{});
      const changed=JSON.stringify(latest)!==JSON.stringify(writeState);writeState=latest;
      if(fill&&tab==="settings")$("secretary-write-boards").value=latest.config.boardIds.join(", ");
      if(tab==="drafts"&&(changed||fill))renderDrafts();
      const n=latest.drafts.filter(d=>d.state==="pending").length;$("secretary-tab-drafts").textContent="Черновики"+(n?" ("+n+")":"");
    }catch(e){if(dialog.open)showError(errorText(e));}finally{writeLoading=false;}
  }
  function renderDrafts(){
    const body=$("secretary-drafts");body.replaceChildren();
    if(!writeState?.drafts.length){body.append(el("p","win-note","Черновиков пока нет."));return;}
    const names=a=>(a||[]).map(m=>m.name+" ("+m.id+")").join(", ")||"Без исполнителя";
    for(const d of writeState.drafts){
      const row=el("article","secretary-card");row.append(el("strong","",(d.action==="assign"?"Передача: ":"Создание: ")+d.name),
        el("small","","Доска: "+d.board.name+" ("+d.board.id+")"),el("small","","Дата черновика: "+date(d.created)));
      if(d.action==="assign")row.append(link({id:d.taskId,title:"Открыть текущую задачу"}),el("p","","Было: "+names(d.before)),el("p","","Станет: "+names(d.assignees)),el("small","","Статус: "+d.status));
      else {row.append(el("p","secretary-draft-description",d.description||"Без описания"),el("p","","Исполнители: "+names(d.assignees)),el("small","","Статус: "+(d.status||"по умолчанию")+" · Приоритет: "+(d.priority||"по умолчанию")+" · Срок: "+(d.due||"не указан")+" · Теги: "+(d.tags?.join(", ")||"нет")));}
      const state={pending:"Ожидает подтверждения",done:"Выполнено",rejected:"Отклонено",submitting:"Отправка началась; не повторять",unknown:"Результат не подтверждён. Проверьте ClickUp вручную, не отправляйте повторно."};
      row.append(el("small","","Состояние: "+(state[d.state]||d.state)));
      if(d.resultId)row.append(link({id:d.resultId,title:"Открыть в ClickUp"}));
      if(d.state==="pending"){
        const controls=el("div","secretary-controls"),approve=el("button","win-primary","Подтвердить"),reject=el("button","win-close","Отклонить");
        approve.type=reject.type="button";approve.disabled=!writeState.config.boardIds.includes(d.board.id);if(approve.disabled)row.append(el("small","","Доступ к доске отозван."));
        const act=async yes=>{
          if(writeAction||yes&&!window.confirm("Подтвердить изменение в ClickUp?\n"+d.board.name+" — "+d.name))return;
          writeAction=true;showError("");approve.disabled=reject.disabled=true;
          try{await BossPanel.api("/secretary/writes/"+(yes?"approve":"reject"),{id:d.id,...(yes?{confirmed:true}:{})});}
          catch(e){showError(errorText(e));}finally{writeAction=false;await loadWrites(true);}
        };
        approve.onclick=()=>act(true);reject.onclick=()=>act(false);controls.append(approve,reject);row.append(controls);
      }
      body.append(row);
    }
  }
  function selectTab(value){
    if(notesOnly&&value!=="notes")return;
    tab=value;limit=100;$("secretary-person-stats").classList.toggle("hidden",notesOnly||value!=="today");for(const name of tabs){
      $("secretary-"+name+"-pane").classList.toggle("hidden",name!==value);
      $("secretary-tab-"+name).setAttribute("aria-pressed",String(name===value));
    }
    $("secretary-title").textContent=value==="notes"?"Записки шефу · Секретарь":"Секретарь · ClickUp";
    if(value==="settings"&&summary)fillConfig(summary.config);
    if(value==="settings"||value==="drafts")void loadWrites(true);
    if(data&&value!=="settings")render();
    void poll();
  }
  function show(value){
    if(!active)return;
    $("secretary-tabs").classList.toggle("hidden",notesOnly);
    $("secretary-chat").classList.toggle("hidden",notesOnly||!selectedPerson);
    if(!dialog.open)dialog.showModal();
    showError("");selectTab(summary&&!summary.configured&&value!=="notes"?"settings":value);
  }
  function open(value="notes"){notesOnly=false;show(value);}
  function openNotes(){notesOnly=true;selectedPerson=null;if(typeof EmployeeStats!=="undefined")EmployeeStats.clear();show("notes");}
  dialog.addEventListener("close",()=>{if(typeof EmployeeStats!=="undefined")EmployeeStats.clear($("secretary-person-stats"));});
  function openFor(p){if(!isSecretary(p)||!active)return false;selectedPerson=p.id;notesOnly=false;show("today");if(typeof EmployeeStats!=="undefined")EmployeeStats.show(p,$("secretary-person-stats"));return true;}
  $("secretary-chat").onclick=()=>{const p=People.all.get(selectedPerson);if(p){dialog.close();WorkerWindow.open(p);}};
  function worker(p){
    const b=$("worker-clickup");b.classList.toggle("hidden",!active||!isSecretary(p));
    b.onclick=()=>{$("worker-dialog").close();openFor(p);};
  }
  function fillConfig(c){
    $("secretary-boards").value=c.boardIds.join(", ");$("secretary-owners").value=c.ownerFieldIds.join(", ");
    $("secretary-morning").value=c.morning;$("secretary-evening").value=c.evening;
  }
  function link(t,commentId=null){
    if(!/^[a-zA-Z0-9_-]{1,80}$/.test(t.id||""))return el("strong","",t.title);
    const a=el("a","",t.title);a.href="https://app.clickup.com/t/"+encodeURIComponent(t.id);
    if(commentId&&/^[a-zA-Z0-9_-]{1,80}$/.test(commentId))a.href+="?comment="+encodeURIComponent(commentId);
    a.target="_blank";a.rel="noopener noreferrer";return a;
  }
  function task(t){
    const row=el("div","secretary-card");row.append(link(t));
    const roles=[t.owner?"Owner":null,t.assignee?"Исполнитель":null,t.boards.length?"Доска":null].filter(Boolean).join(" · ");
    row.append(el("small","",t.status+" · "+due(t.due)+" · "+roles+(t.priority?" · "+t.priority:"")),
      el("small","",(t.assignees.map(p=>p.name||"Без имени").join(", ")||"Без исполнителя")+(t.list?" · "+t.list:"")));
    if(t.kind==="done")row.append(el("small","",t.dateDone||t.dateClosed?"Завершено: "+date(t.dateDone||t.dateClosed):t.completedObserved?"Завершение замечено: "+date(t.completedObserved):"Дата завершения не указана"));
    return row;
  }
  function cards(rows,empty="Нет задач"){
    const box=el("div","secretary-list");box.append(...rows.slice(0,limit).map(task));
    if(!rows.length)box.append(el("p","win-note",empty));
    if(rows.length>limit){const more=el("button","win-close","Показать ещё ("+(rows.length-limit)+")");more.type="button";more.onclick=()=>{limit+=100;render();};box.append(more);}
    return box;
  }
  function stats(a){
    const row=el("div","secretary-counts");
    for(const [k,v,warn] of [["Открыто",a.open,false],["Сегодня",a.dueToday?.length??a.remaining,false],["Просрочено",a.overdue?.length??a.overdue,true],["Выполнено сегодня",a.completed?.length??a.completed,false],["Без срока",a.undated?.length??a.undated,false]])row.append(el("span","secretary-stat"+(warn&&v?" warn":""),k+": "+v));
    return row;
  }
  function renderNotes(){
    const body=$("secretary-notes");body.replaceChildren();
    for(const n of data.notes){
      const row=el("article","secretary-card"+(!n.read?" secretary-unread":""));
      row.append(n.taskId?link({id:n.taskId,title:n.title},n.commentId):el("strong","",n.title),el("p","",n.detail),el("small","",date(n.at)));
      body.append(row);
    }
    if(!data.notes.length)body.append(el("p","win-note","Записок пока нет."));
    $("secretary-read").disabled=!data.unread;
  }
  function renderToday(){
    const briefs=$("secretary-briefs"),body=$("secretary-agenda");briefs.replaceChildren();body.replaceChildren();
    if(!data.checkedAt){body.append(el("p","win-note","Пока нет полной синхронизации, план дня не рассчитан."));return;}
    for(const b of data.briefs){const card=el("article","secretary-card");card.append(el("strong","",b.type==="morning"?"Утренний план · "+date(b.at):"Вечерние итоги · "+date(b.at)),
      el("small","","Личные"),stats(b.personal),el("small","","Команда"),stats(b.board));briefs.append(card);}
    for(const [title,a] of [["Мои задачи (Owner / исполнитель)",data.personal],["Доска команды",data.board]]){
      body.append(el("h3","secretary-divider",title),stats(a));
      for(const [name,rows] of [["Осталось сегодня",a.dueToday],["Просрочено",a.overdue],["Выполнено сегодня",a.completed],["Без назначенного срока",a.undated]]){
        const details=el("details","secretary-card");details.open=name==="Осталось сегодня"||name==="Просрочено";
        details.append(el("summary","",name+" ("+rows.length+")"),cards(rows));body.append(details);
      }
    }
    body.append(el("p","win-note","Личные и командные выборки могут пересекаться. Выполнено по статусу ClickUp, не подтверждение production-приёмки."));
  }
  function renderRegister(){
    const body=$("secretary-register");if(!data.checkedAt){body.replaceChildren(el("p","win-note","Нет полной синхронизации."));return;}
    const scope=$("secretary-scope").value,filter=$("secretary-filter").value,q=$("secretary-search").value.toLowerCase();
    const rows=data.tasks.filter(t=>(scope==="all"||scope==="personal"&&(t.owner||t.assignee)||scope==="board"&&t.boards.length)&&(filter==="all"||t.kind===filter)&&(!q||[t.title,t.status,t.list,...t.assignees.map(p=>p.name)].join(" ").toLowerCase().includes(q)))
      .sort((a,b)=>(a.due??Infinity)-(b.due??Infinity)||a.title.localeCompare(b.title));
    body.replaceChildren(el("p","win-note","Найдено: "+rows.length+" / "+data.tasks.length+" уникальных задач."),cards(rows));
  }
  function render(){
    if(!data)return;
    if(tab==="notes")renderNotes();else if(tab==="today")renderToday();else if(tab==="register")renderRegister();
  }
  setupDialog(dialog,$("secretary-close"));
  for(const name of tabs)$("secretary-tab-"+name).onclick=()=>selectTab(name);
  for(const name of ["secretary-scope","secretary-filter","secretary-search"])$(name).oninput=()=>{limit=100;if(data)renderRegister();};
  $("secretary-refresh").onclick=async()=>{showError("");try{updateSummary(await BossPanel.api("/secretary/refresh",{}));}catch(e){showError(errorText(e));}};
  $("secretary-read").onclick=async()=>{if(!data)return;try{updateSummary(await BossPanel.api("/secretary/read",{ids:data.notes.filter(n=>!n.read).map(n=>n.id)}));await poll();}catch(e){showError(errorText(e));}};
  $("secretary-drafts-refresh").onclick=()=>loadWrites(true);
  $("secretary-writes-config").onsubmit=async ev=>{
    ev.preventDefault();showError("");
    try{const boardIds=$("secretary-write-boards").value.split(/[\s,;]+/).filter(Boolean);if(!window.confirm("Сохранить разрешённые доски для изменения ClickUp?"))return;
      await BossPanel.api("/secretary/writes/config",{boardIds});await loadWrites(true);showError("");}
    catch(e){showError(errorText(e));}
  };
  $("secretary-config").onsubmit=async ev=>{
    ev.preventDefault();showError("");
    const split=v=>v.split(/[\s,;]+/).filter(Boolean);
    try{const r=await BossPanel.api("/secretary/config",{boardIds:split($("secretary-boards").value),ownerFieldIds:split($("secretary-owners").value),morning:$("secretary-morning").value,evening:$("secretary-evening").value});
      updateSummary(r);data=null;selectTab("today");
    }catch(e){showError(errorText(e));}
  };
  function rect(){return LAYOUT.bossDeskProps.notes;}
  function hit(x,y){const r=rect();return active&&x>=r.x&&x<=r.x+r.w&&y>=r.y-(countUnread()?2:0)&&y<=r.y+r.h;}
  function drawDesk(ctx,hover){
    if(!active)return;const r=rect(),unread=countUnread();
    ctx.save();ctx.translate(r.x,r.y);
    // Flat paper stack standing on the desktop, not a sign on its front panel.
    ctx.fillStyle="rgba(48,31,35,.18)";ctx.beginPath();ctx.roundRect(2,7,r.w-2,r.h-5,3);ctx.fill();
    for(let i=0;i<3;i++){
      const x=2+i*2,y=i*3;
      ctx.fillStyle=i===2?(unread?"#ffedb9":"#fff7e2"):"#efdebe";
      ctx.strokeStyle="#b7a58d";ctx.lineWidth=1;
      ctx.beginPath();ctx.roundRect(x,y+3,r.w-8,r.h-8,2);ctx.fill();ctx.stroke();
    }
    ctx.fillStyle="#735d47";ctx.font="bold 9px 'Segoe UI',sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
    ctx.fillText("ЗАПИСКИ",r.w/2,15);ctx.font="8px 'Segoe UI',sans-serif";ctx.fillText("ШЕФУ",r.w/2,23);
    if(unread){
      const label=String(unread);ctx.font="bold 10px 'Segoe UI',sans-serif";
      const w=Math.max(15,Math.ceil(ctx.measureText(label).width)+8),x=r.w-w;
      ctx.fillStyle="#b14337";ctx.strokeStyle="#fff6e3";ctx.lineWidth=1;
      ctx.beginPath();ctx.roundRect(x,-1,w,12,5);ctx.fill();ctx.stroke();
      ctx.fillStyle="#fffdf7";ctx.textAlign="center";ctx.textBaseline="middle";
      ctx.fillText(label,x+w/2,5.5);
    }
    if(hover){ctx.strokeStyle="#d39b37";ctx.lineWidth=2;ctx.beginPath();ctx.roundRect(-1,-1,r.w+2,r.h+2,3);ctx.stroke();}
    ctx.restore();
  }
  function tick(office){
    if(!active)return;
    if(inFlight&&(office.get(inFlight.worker.id)!==inFlight.worker||inFlight.worker.state!=="note_delivery"))inFlight=null;
    if(inFlight)return;
    const pending=(summary?.noteIds||[]).filter(n=>!delivered.has(n));
    if(!pending.length)return;
    const w=[...office.workers.values()].find(w=>isSecretary(People.all.get(w.id))&&w.state==="idle"&&w.seated()&&People.all.get(w.id)?.state==="idle"&&!People.all.get(w.id)?.waiting);
    if(!w)return;inFlight={worker:w,ids:pending};
    w.state="note_delivery";w.waypoints=w.pathTo(LAYOUT.boss.x+46,LAYOUT.boss.deskBottom+52);
  }
  function arrived(w,now){
    if(inFlight?.worker===w){for(const id of inFlight.ids)delivered.add(id);try{localStorage.setItem("pixel-office-secretary-delivered",JSON.stringify([...delivered].slice(-1500)));}catch{}inFlight=null;rev++;Boss.nod(now);}
    w.goHome();
  }
  return {enable,open,openNotes,openFor,worker,hit,drawDesk,tick,arrived,revision:()=>rev};
})();
