/* Boss task ledger, review form, and weekly labels on the map. All data local. */
"use strict";
const JournalWindow=(()=>{
  const $=id=>document.getElementById(id);
  const dialog=$("journal-dialog"),roiDialog=$("roi-dialog"),effortDialog=$("effort-dialog");
  let effortSeq=0,pendingDecision=null;
  const confirmPanel=$("journal-confirm");
  const states={waiting:"В очереди",running:"В работе",done:"Результат готов",failed:"Ошибка",stopped:"Остановлена",interrupted:"Прервана перезапуском"};
  const final=new Set(["done","failed","stopped","interrupted"]);
  const outcomes={in_progress:"В работе",awaiting_review:"Ожидает решения",accepted:"Принята",rejected:"Отклонена"};
  const evaluationLabels={none:"Не оценена",partial:"Частично оценена",complete:"Оценена"};
  const evaluation=e=>Object.hasOwn(evaluationLabels,e.assessmentStatus)?e.assessmentStatus:"none";
  const duration=(from,to)=>{
    if(!Number.isFinite(from)||!Number.isFinite(to))return "—";
    const minutes=Math.floor(Math.max(0,to-from)/60000),days=Math.floor(minutes/1440),hours=Math.floor(minutes%1440/60);
    return (days?days+" д. ":"")+(days||hours?hours+" ч ":"")+(minutes%60)+" мин.";
  };
  const num=n=>new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2}).format(n);
  const el=(tag,cls="",value="")=>{const e=document.createElement(tag);e.className=cls;e.textContent=value;return e;};
  let active=false,weekly=new Map(),data=null,taskData=null,rev=0,timer=null,seq=0,taskSeq=0,saving=false,limit=40,taskLimit=40,tab="ranking";
  function label(id){
    const r=weekly.get(id);
    return "ROI "+(r?.roi==null?"—":num(r.roi)+"%"+(r.pending?"*":""));
  }
  function metricsLabel(id){const u=weekly.get(id)?.utilization;return label(id)+" · КИ "+(u?.percent==null?"—":num(u.percent)+"%");}
  function utilizationLabel(r){
    const u=r?.utilization;
    if(u?.percent==null)return "—";
    return num(u.percent)+"% · "+u.activeWorkDays+"/"+u.workDays+" раб. дн."+ (u.weekendDays?" · +"+u.weekendDays+" вых.":"");
  }
  const workerLabel=id=>label(id)+" · КИ 30 дн.: "+utilizationLabel(weekly.get(id));
  const tone=id=>weekly.get(id)?.roi>0?"#3c9766":weekly.get(id)?.roi<0?"#c34b4b":"#8c8b9b";
  function showError(text,scope="roi"){const e=$(scope+"-error");e.textContent=text||"";e.classList.toggle("hidden",!text);}
  function weeklyUpdate(rows){
    const next=new Map(rows.map(r=>[r.id,r]));
    if(JSON.stringify([...next])!==JSON.stringify([...weekly])){weekly=next;rev++;}
    const current=$("worker-roi").dataset.person;
    if(current)$("worker-roi").textContent=workerLabel(current);
  }
  async function refreshLabels(){
    if(!active)return;
    try{const res=await BossPanel.api("/journal",{summary:true});if(active)weeklyUpdate(res.ranking);}
    catch{if(active&&weekly.size){weekly.clear();rev++;}}
  }
  function enable(on){
    if(active===on)return;
    active=on;clearInterval(timer);
    if(on){refreshLabels();timer=setInterval(refreshLabels,15000);}
    else{closeDecision();weekly.clear();rev++;if(typeof EmployeeStats!=="undefined")EmployeeStats.clear();if(typeof PayrollWindow!=="undefined")PayrollWindow.clear();if(dialog.open)dialog.close();if(roiDialog.open)roiDialog.close();if(effortDialog.open)effortDialog.close();}
  }
  function showWorker(p){
    const b=$("worker-roi");b.classList.toggle("hidden",!active);
    b.dataset.person=p.id;b.textContent=workerLabel(p.id);
  }
  function options(select,items,all){
    const old=select.value;
    select.replaceChildren(new Option(all,""),...items.map(([id,name])=>new Option(name,id)));
    if([...select.options].some(o=>o.value===old))select.value=old;
  }
  function ranking(rows){
    const wrap=el("div","journal-ranking-scroll"),table=el("table","journal-table"),head=el("thead"),tr=el("tr");
    for(const text of ["Место","Сотрудник","ROI","Загрузка (30 дней)","Чистая ценность, $","Экономия, ч","Принято / оценено","Качество","Ожидают оценки"])tr.append(el("th","",text));
    head.append(tr);table.append(head);
    const body=el("tbody");
    for(const r of rows){
      const tr=el("tr"),v=r.roi==null?"—":num(r.roi)+"%"+(r.pending?"*":"");
      [r.place?String(r.place):"—",r.name+(r.role?" · "+r.role:""),v,utilizationLabel(r),r.reviewed?num(r.net):"—",r.reviewed?num(r.hours):"—",r.accepted+" / "+r.reviewed,r.reviewed?num(r.accepted/r.reviewed*100)+"%":"—",String(r.pending)]
        .forEach((value,i)=>tr.append(el("td",i===2?(r.roi>0?"journal-positive":r.roi<0?"journal-negative":""):"",value)));
      body.append(tr);
    }
    table.append(body);wrap.append(table);
    return wrap;
  }
  function taskRoiText(r){return "ROI задачи: "+(r.roi==null?"—":num(r.roi)+"%"+(r.reviewed<r.participants?"*":""))+" · оценено "+r.reviewed+" / "+r.participants+(r.reviewed?" · ценность $"+num(r.value)+" · затраты $"+num(r.cost):" · нет подтверждённых финансовых данных");}
  function assessment(entry,p,scope="roi"){
    const old=entry.reviews.find(r=>r.person===p.id)||{},rate=entry.rates?.[p.id];
    const effectiveDecision=entry.outcome==="rejected"&&old.decision==="accepted"?"rejected":old.decision;
    const form=el("form","journal-assessment"),title=el("div","journal-assessment-title",p.name+(p.role?" · "+p.role:""));
    form.append(title);
    const select=el("select");select.name="decision";
    select.append(new Option("Не оценено","pending"),new Option("Принято","accepted"),new Option("Не принято","rejected"));
    select.options[1].disabled=entry.status!=="done"||entry.outcome==="rejected";select.value=effectiveDecision||(entry.outcome==="rejected"?"rejected":entry.outcome==="accepted"?"accepted":"pending");
    const dec=el("label","","Результат");dec.append(select);form.append(dec);
    for(const [key,name] of [["baselineHours","Ручной эквивалент, ч"],["actualHours","Фактическое выполнение, ч (если известно)"],["reviewHours","Проверка/доработка, ч"],["hourlyRate","Стоимость часа, $"],["aiCost","AI: затраты, $"]]){
      const input=el("input");input.name=key;input.type="number";input.min="0";input.max="1000000";input.step="0.01";input.value=key==="hourlyRate"&&rate?rate.hourlyRate:old[key]??"";
      if(key==="hourlyRate"&&rate){input.readOnly=true;input.title=rate.rateSource==="salary"?"Ставка из зарплаты / 176 ч, зафиксируется в оценке":"Сохранённая ставка этой оценки";}
      const field=el("label","",name+(key==="hourlyRate"&&rate?.rateSource==="salary"?" · из зарплаты":""));field.append(input);form.append(field);
    }
    const preview=el("p","win-note","");
    function calculate(){
      const n=k=>form.elements[k].value===""?null:Number(form.elements[k].value);
      const baseline=n("baselineHours"),review=n("reviewHours"),hourly=n("hourlyRate"),ai=n("aiCost");
      if(select.value==="pending"||[baseline,review,hourly,ai].some(v=>v==null||!Number.isFinite(v)||v<0)){preview.textContent="ROI: — · укажите ручные часы, проверку и фактические расходы AI; ноль можно указать явно.";return;}
      const value=select.value==="accepted"?baseline*hourly:0,cost=review*hourly+ai;
      preview.textContent="Расчёт: ценность $"+num(value)+" · затраты $"+num(cost)+" · ROI "+(cost>0?num((value-cost)/cost*100)+"%":"—");
    }
    form.append(preview);
    // The form is not attached yet, but .elements is populated by the browser.
    form.addEventListener("input",calculate);form.addEventListener("change",calculate);calculate();
    const save=el("button","win-primary","Сохранить оценку");save.type="submit";form.append(save);
    const saveHours=el("button","win-close","Сохранить только часы");saveHours.type="button";if(scope==="effort"&&(!old.decision||old.decision==="pending"))form.append(saveHours);
    if(old.previousDecision)title.append(el("small",""," · повторная работа, оцените заново"));
    async function submit(onlyHours=false){
      if(saving)return;
      const decision=onlyHours?"pending":select.value,payload={id:entry.id,revision:entry.revision,person:p.id,decision};
      for(const field of ["baselineHours","reviewHours","hourlyRate","aiCost"]){
        const raw=form.elements[field].value;
        if(raw===""&&decision!=="pending"){showError("Заполните все четыре поля; ноль допустим.",scope);return;}
        payload[field]=raw===""?null:Number(raw);
      }
      const actual=form.elements.actualHours.value;payload.actualHours=actual===""?null:Number(actual);
      if(onlyHours&&payload.baselineHours===null&&payload.actualHours===null&&payload.reviewHours===null){showError("Укажите хотя бы один показатель времени.",scope);return;}
      saving=true;save.disabled=saveHours.disabled=true;showError("",scope);
      try {
        const updated=await BossPanel.api("/journal/assess",payload);
        // Keep all other unsaved forms intact; the updated revision applies to each form for this task.
        entry.revision=updated.revision;entry.reviews=updated.reviews;
        const saved=updated.reviews.find(r=>r.person===p.id);
        if(saved?.hourlyRate!=null){
          form.elements.hourlyRate.value=saved.hourlyRate;form.elements.hourlyRate.readOnly=true;calculate();
        }
        if(data&&scope==="roi"){
          const res=await BossPanel.api("/journal",{days:Number($("roi-days").value)});
          data.ranking=res.ranking;
          const fresh=res.entries?.find(e=>e.id===entry.id);
          if(fresh?.taskROI){entry.taskROI=fresh.taskROI;const summary=form.closest?.(".journal-card")?.querySelector(".task-roi");if(summary)summary.textContent=taskRoiText(fresh.taskROI);}
          renderRanking();await refreshLabels();
        }
        if(onlyHours){select.value="pending";calculate();}
        title.textContent=p.name+(onlyHours?" · часы сохранены, ROI ждёт остальных данных":" · оценка сохранена");
        if(scope==="effort"){if(!onlyHours)saveHours.remove();await refreshLabels();}
      }catch(e){showError(errorText(e),scope);}
      finally{saving=false;save.disabled=saveHours.disabled=false;}
    }
    form.onsubmit=ev=>{ev.preventDefault();return submit(false);};
    saveHours.onclick=()=>submit(true);
    return form;
  }
  async function openEffort(id){
    if(!active)return;
    const seq=++effortSeq;showError("","effort");
    $("effort-body").replaceChildren(el("p","win-note","Загрузка…"));
    if(dialog.open)dialog.close();
    if(roiDialog.open)roiDialog.close();
    if(!effortDialog.open)effortDialog.showModal();
    try{
      const entry=await BossPanel.api("/journal/assessment-task",{id});
      if(seq!==effortSeq||!effortDialog.open)return;
      $("effort-title").textContent="Трудозатраты · №"+entry.no;
      const body=$("effort-body");
      body.replaceChildren(el("h3","",entry.title),el("p","win-note","От создания до решения: "+duration(entry.createdAt,entry.decisionAt)),...entry.people.map(p=>assessment(entry,p,"effort")));
    }catch(e){if(seq===effortSeq)showError(errorText(e),"effort");}
  }
  function closeDecision(){
    pendingDecision=null;
    if(typeof confirmPanel.hidePopover==="function")try{confirmPanel.hidePopover();}catch{}
    confirmPanel.classList.toggle("hidden",true);
  }
  function askDecision(entry,choice){
    if(saving||!dialog.open||choice==="accepted"&&entry.status!=="done")return;
    // Freeze the exact task and version even if the owner scrolls, filters,
    // refreshes, or opens another task while this panel is visible.
    pendingDecision={id:entry.id,no:entry.no,title:entry.title,version:entry.decisionVersion,decision:choice};
    $("journal-confirm-title").textContent=choice==="accepted"?"Принять задачу?":"Отклонить задачу?";
    $("journal-confirm-task").textContent="№"+entry.no+" · "+entry.title;
    $("journal-confirm-detail").textContent="Решение будет сохранено в журнале с текущим временем.";
    const submit=$("journal-confirm-submit");submit.textContent=choice==="accepted"?"Принять":"Отклонить";submit.classList.toggle("rejected",choice==="rejected");
    confirmPanel.classList.toggle("hidden",false);
    if(typeof confirmPanel.showPopover==="function")try{if(!confirmPanel.matches(":popover-open"))confirmPanel.showPopover();}catch{}
    $("journal-confirm-cancel").focus?.();
  }
  async function submitDecision(){
    if(!pendingDecision||saving||!dialog.open)return;
    const {id,version,decision}=pendingDecision;closeDecision();
    saving=true;showError("","journal");renderTasks();
    try{
      await BossPanel.api("/journal/decide",{id,version,decision});
      if(dialog.open){await loadTasks();if(decision==="accepted"&&dialog.open)await openEffort(id);}
      await refreshLabels();
    }catch(e){if(dialog.open){await loadTasks();showError(errorText(e),"journal");}}
    finally{saving=false;if(dialog.open)renderTasks();}
  }
  function taskCard(entry,allowDecision=false){
    const details=el("details","journal-card"),created=new Date(entry.createdAt).toLocaleString("ru-RU");
    const decision=outcomes[entry.outcome]||states[entry.status]||entry.status;
    const summary=el("summary","",created+" · №"+entry.no+" · "+(allowDecision?entry.title:decision+" · "+entry.title));
    if(allowDecision){
      const assessment=evaluation(entry),label=evaluationLabels[assessment]+(assessment==="partial"?" "+entry.assessedParticipants+"/"+entry.participantCount:"");
      const badges=el("span","journal-badges");
      badges.append(el("span","journal-badge "+(entry.outcome||""),decision),el("span","journal-badge "+assessment,label));
      summary.append(badges);
    }
    details.append(summary);
    const meta=el("div","journal-task-meta");
    meta.append(el("span","","Проект: "+entry.project),el("span","","Исполнители: "+entry.people.map(p=>p.name).join(", ")));
    if(entry.endedAt)meta.append(el("span","","Окончание: "+new Date(entry.endedAt).toLocaleString("ru-RU")));
    if(entry.outcome){
      const status=el("span","task-outcome "+entry.outcome,outcomes[entry.outcome]+" · "+(states[entry.status]||entry.status));meta.append(status);
      if(entry.startedAt)meta.append(el("span","","Начало: "+new Date(entry.startedAt).toLocaleString("ru-RU")));
      if(entry.decisionAt)meta.append(el("span","","Решение: "+new Date(entry.decisionAt).toLocaleString("ru-RU")));
      const end=entry.decisionAt??Date.now();
      meta.append(el("span","","С создания"+(entry.decisionAt?" до решения":" по текущему времени")+": "+duration(entry.createdAt,end)));
      if(entry.effortHours!=null)meta.append(el("span","","Фактические трудозатраты: "+num(entry.effortHours)+" ч · указано для "+entry.effortRecorded+" / "+entry.people.length+" участников"));
      if(entry.endedAt)meta.append(el("span","","До окончания: "+duration(entry.createdAt,entry.endedAt)),el("span","","После окончания работы: "+duration(entry.endedAt,end)));
    }
    if(entry.regulationVersion)meta.append(el("span","","Регламент: v"+entry.regulationVersion));
    details.append(meta);
    const contributors=el("div","journal-task-meta");
    for(const p of entry.people){contributors.append(el("span","",p.name+(p.role?" · "+p.role:"")+(p.primary?" · Основной исполнитель":"")+(p.parts?.length?" · "+p.parts.join("; "):"")+(p.reportTo?.name?" → "+p.reportTo.name:"")));}
    details.append(contributors);

    if(allowDecision&&entry.outcome==="awaiting_review"){
      const row=el("div","task-decision-row"),info=el("p","win-note","Решение фиксирует шеф. Готовый ответ агента сам по себе не считается принятым.");
      const accept=el("button","win-primary","Принять задачу"),reject=el("button","win-close","Отклонить задачу");
      accept.type=reject.type="button";accept.disabled=saving||entry.status!=="done";reject.disabled=saving;
      accept.onclick=()=>askDecision(entry,"accepted");reject.onclick=()=>askDecision(entry,"rejected");row.append(accept,reject);details.append(info,row);
    }
    if(allowDecision&&entry.outcome==="accepted"){const effort=el("button","win-close","Указать трудозатраты");effort.type="button";effort.onclick=()=>openEffort(entry.id);details.append(effort);}
    return details;
  }
  function reviewCard(entry,person){
    const details=taskCard(entry);
    if(entry.tokens!=null)details.append(el("p","win-note",num(entry.tokens)+" токенов по задаче"));
    if(entry.taskROI)details.append(el("p","win-note task-roi",taskRoiText(entry.taskROI)));
    if(entry.outcome==="rejected")details.append(el("p","win-note","Задача отклонена: принятой ценности нет. Ранее записанные расходы сохраняются."));
    details.append(el("p","win-note","Оценивайте вклад каждого участника отдельно. Не дублируйте ручные часы и расходы между участниками."));
    if(entry.decisionRequired&&entry.outcome==="awaiting_review")details.append(el("p","win-note","Сначала примите или отклоните задачу в журнале на столе шефа; затем внесите финансовую оценку."));
    else for(const p of entry.people.filter(p=>!person||p.id===person))details.append(assessment(entry,p));
    return details;
  }
  function filtered(entries,scope){
    const project=$(scope+"-project").value,person=$(scope+"-person").value;
    return entries.filter(e=>(!project||e.projectId===project||project==="common"&&!e.projectId)&&(!person||e.people.some(p=>p.id===person)));
  }
  function filters(scope,entries,extra=[]){
    const projects=new Map([["common","Общий офис"]]),people=new Map();
    for(const e of entries){if(e.projectId)projects.set(e.projectId,e.project);for(const p of e.people)people.set(p.id,p.name);}
    for(const p of extra){if(p.projectId&&!projects.has(p.projectId))projects.set(p.projectId,p.projectId);people.set(p.id,p.name);}
    options($(scope+"-project"),[...projects],"Все проекты");
    options($(scope+"-person"),[...people],"Все");
  }
  function renderTasks(){
    if(!taskData)return;
    const decisionFilter=$("journal-outcome-filter").value,assessmentFilter=$("journal-assessment-filter").value;
    const rows=filtered(taskData.entries,"journal").filter(e=>(!decisionFilter||e.outcome===decisionFilter)&&(!assessmentFilter||evaluation(e)===assessmentFilter)),body=$("journal-entries");
    body.replaceChildren(...rows.slice(0,taskLimit).map(e=>taskCard(e,true)));
    if(!rows.length)body.append(el("p","win-note","Задач за этот период пока нет. Новые задачи записываются автоматически."));
    if(rows.length>taskLimit){const more=el("button","win-close","Показать ещё");more.type="button";more.onclick=()=>{taskLimit+=40;renderTasks();};body.append(more);}
  }
  async function loadTasks(){
    const n=++taskSeq;showError("","journal");
    try{
      const res=await BossPanel.api("/journal/tasks",{days:Number($("journal-days").value)});
      if(n!==taskSeq||!dialog.open)return;
      taskData=res;taskLimit=40;filters("journal",res.entries);renderTasks();
    }catch(e){if(n===taskSeq)showError(errorText(e),"journal");}
  }
  function renderRanking(){
    if(!data)return;
    const project=$("roi-project").value,person=$("roi-person").value;let place=0;
    const rows=data.ranking.map(r=>({...r,place:r.rankable?++place:null})).filter(r=>(!project||r.projectId===project||project==="common"&&!r.projectId)&&(!person||r.id===person));
    $("journal-ranking").replaceChildren(ranking(rows));
    const total=rows.reduce((t,r)=>({value:t.value+r.value,cost:t.cost+r.cost,reviewed:t.reviewed+r.reviewed,pending:t.pending+r.pending}),{value:0,cost:0,reviewed:0,pending:0});
    $("journal-total").textContent=total.reviewed?("Общий ROI: "+(total.cost>0?num((total.value-total.cost)/total.cost*100)+"%":"—")+" · Чистая ценность: $"+num(total.value-total.cost)+" · Оценено "+total.reviewed+" из "+(total.reviewed+total.pending)):"Общий ROI: — · Пока нет оценок";
  }
  function renderReviews(){
    if(!data)return;const person=$("roi-person").value,rows=filtered(data.entries,"roi").filter(e=>final.has(e.status)),body=$("roi-assessments");
    body.replaceChildren(...rows.slice(0,limit).map(e=>reviewCard(e,person)));
    if(!rows.length)body.append(el("p","win-note","Завершённых задач за период пока нет."));
    if(rows.length>limit){const more=el("button","win-close","Показать ещё");more.type="button";more.onclick=()=>{limit+=40;renderReviews();};body.append(more);}
  }
  function render(){renderRanking();if(tab==="assessments")renderReviews();}
  async function load(person=""){
    const id=++seq;showError("");
    try{
      const res=await BossPanel.api("/journal",{days:Number($("roi-days").value)});
      if(id!==seq||!roiDialog.open)return;
      data=res;limit=40;filters("roi",res.entries,res.ranking);
      if(person&&res.ranking.some(p=>p.id===person)){$("roi-person").value=person;$("roi-project").value="";}
      render();if(res.days===7)weeklyUpdate(res.ranking);
    }catch(e){if(id===seq)showError(errorText(e));}
  }
  function selectTab(value){
    tab=value;
    for(const name of ["ranking","assessments"]){
      $("roi-"+name+"-pane").classList.toggle("hidden",name!==value);
      $("roi-tab-"+name).setAttribute("aria-pressed",String(name===value));
    }
    if(value==="assessments")renderReviews();
  }
  function openJournal(){
    if(!active)return;
    closeDecision();if(roiDialog.open)roiDialog.close();
    $("journal-entries").replaceChildren(el("p","win-note","Загружаю журнал…"));
    if(!dialog.open)dialog.showModal();loadTasks();
  }
  function openRanking(person=""){
    if(!active)return;
    closeDecision();if(dialog.open)dialog.close();
    $("roi-days").value="7";$("roi-project").value="";$("roi-person").value="";
    selectTab("ranking");$("journal-ranking").replaceChildren();$("journal-total").textContent="Загружаю рейтинг…";$("roi-assessments").replaceChildren();
    if(!roiDialog.open)roiDialog.showModal();load(typeof person==="string"?person:"");
  }
  setupDialog(dialog,$("journal-close"));setupDialog(roiDialog,$("roi-close"));setupDialog(effortDialog,$("effort-close"));
  $("journal-confirm-submit").onclick=submitDecision;
  $("journal-confirm-close").onclick=$("journal-confirm-cancel").onclick=closeDecision;
  dialog.addEventListener("close",closeDecision);
  dialog.addEventListener("cancel",ev=>{if(pendingDecision){ev.preventDefault();closeDecision();}});

  $("effort-back").onclick=()=>{effortDialog.close();openJournal();};
  $("roi-tab-assessments").onclick=()=>selectTab("assessments");$("roi-tab-ranking").onclick=()=>selectTab("ranking");
  $("journal-days").onchange=loadTasks;$("journal-refresh").onclick=loadTasks;
  $("roi-days").onchange=()=>load();$("roi-refresh").onclick=()=>load();
  for(const name of ["journal-project","journal-person","journal-outcome-filter","journal-assessment-filter"])$(name).onchange=()=>{if(taskData){taskLimit=40;renderTasks();}};
  for(const name of ["roi-project","roi-person"])$(name).onchange=()=>{if(data){limit=40;render();}};
  function desk(){return LAYOUT.bossDeskProps.journal;}
  function hit(x,y){const r=desk();return active&&x>=r.x&&x<=r.x+r.w&&y>=r.y&&y<=r.y+r.h;}
  function draw(ctx,hover){
    if(!active)return;
    const r=desk();ctx.save();ctx.translate(r.x,r.y);ctx.scale(r.w/83,r.h/42);
    // Three manila/document folders on the desk, each with a tab, paper edges and depth.
    ctx.fillStyle="rgba(48,31,35,.18)";ctx.beginPath();ctx.roundRect(1,12,81,29,5);ctx.fill();
    function folder(x,y,w,colour,edge,tab){
      ctx.fillStyle=edge;ctx.strokeStyle=edge;ctx.lineWidth=1.5;
      ctx.beginPath();ctx.moveTo(x,y+5);ctx.lineTo(x+tab,y+5);ctx.lineTo(x+tab+4,y);ctx.lineTo(x+tab+23,y);ctx.lineTo(x+tab+27,y+5);ctx.lineTo(x+w,y+5);ctx.lineTo(x+w-4,y+29);ctx.lineTo(x+4,y+29);ctx.closePath();ctx.fill();ctx.stroke();
      ctx.fillStyle="#fff6e3";ctx.beginPath();ctx.roundRect(x+5,y+7,w-12,17,2);ctx.fill();
      ctx.strokeStyle="#d3c4ad";ctx.lineWidth=1;for(let i=0;i<2;i++){ctx.beginPath();ctx.moveTo(x+9,y+10+i*3);ctx.lineTo(x+w-10,y+10+i*3);ctx.stroke();}
      ctx.fillStyle=colour;ctx.beginPath();ctx.moveTo(x+2,y+14);ctx.lineTo(x+w-2,y+14);ctx.lineTo(x+w-4,y+29);ctx.lineTo(x+4,y+29);ctx.closePath();ctx.fill();ctx.strokeStyle=edge;ctx.stroke();
    }
    folder(4,0,74,"#849fae","#5c798a",8);folder(0,5,75,"#8cb8a9","#678e82",28);folder(6,10,75,hover?"#ecc579":"#d6b17c","#a78153",13);
    ctx.fillStyle="#f8e6c6";ctx.beginPath();ctx.roundRect(29,28,30,9,1.5);ctx.fill();ctx.fillStyle="#6a5541";ctx.font="bold 7px 'Segoe UI',sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText("ЗАДАЧИ",44,32.7);
    if(hover){ctx.strokeStyle="#f0bd4a";ctx.lineWidth=2;ctx.beginPath();ctx.roundRect(-2,-2,87,45,4);ctx.stroke();}
    ctx.restore();
  }
  return {enable,open:openJournal,openJournal,openRanking,label,metricsLabel,tone,showWorker,hit,draw,enabled:()=>active,revision:()=>rev};

})();
