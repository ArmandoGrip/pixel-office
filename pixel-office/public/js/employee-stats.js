/* Own journal history in each employee's card; no global-ranking navigation. */
"use strict";
const EmployeeStats=(()=>{
  let seq=0,person="",panel=null,host=null,currentData=null,limit=20,filter="all",lastLoad=0;
  const number=n=>new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2}).format(n);
  const amount=n=>n==null?"—":number(n);
  const pct=n=>n==null?"—":number(n)+"%";
  const date=n=>n?new Date(n).toLocaleString("ru-RU"):"—";
  const status={done:"Результат готов",failed:"Ошибка",stopped:"Остановлена",interrupted:"Прервана",running:"В работе",waiting:"В очереди"};
  const decision={accepted:"Принято",rejected:"Не принято",pending:"Ожидает оценки"};
  const outcomes={accepted:"Задача принята",rejected:"Задача отклонена",awaiting_review:"Ожидает решения шефа",in_progress:"В работе"};
  const elapsed=(start,end)=>{
    if(!Number.isFinite(start)||!Number.isFinite(end))return "—";
    const m=Math.floor(Math.max(0,end-start)/60000),day=Math.floor(m/1440),h=Math.floor(m%1440/60);
    return (day?day+" д. ":"")+(day||h?h+" ч ":"")+(m%60)+" мин.";
  };
  const final=new Set(["done","failed","stopped","interrupted"]);
  const el=(tag,cls="",text="")=>{const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;};
  const button=(text,action)=>{const b=el("button","win-close",text);b.type="button";b.onclick=action;return b;};
  function render(){
    if(!panel||!currentData)return;
    const d=currentData,w=d.weekly,a=d.allTime,u=d.utilization;
    const title=el("div","employee-stats-title");title.append(el("h3","","Статистика сотрудника"),button("Обновить",()=>load(true)));
    const grid=el("div","employee-stats-grid");
    function tile(label,value,detail){
      const card=el("div","employee-stats-tile");card.append(el("span","",label),el("strong","",value),el("small","",detail));grid.append(card);
    }
    tile("ROI · 7 дней",pct(w.roi)+(w.roi!=null&&w.pending?"*":""),w.reviewed?"Оценено "+w.reviewed+" / "+w.total:"Нет оценок");
    tile("КИ · 30 дней",pct(u.percent),u.percent==null?"Нет наблюдаемой истории":u.activeWorkDays+" / "+u.workDays+" раб. дней"+(u.weekendDays?" · +"+u.weekendDays+" вых.":""));
    tile("Готово · всё время",String(a.done),a.unsuccessful+" не завершены успешно · "+a.active+" активны");
    if(a.taskAccepted!=null)tile("Решения задач · всё время",String(a.taskAccepted)+" / "+a.taskRejected,a.awaitingDecision+" ожидают решения · приняты / отклонены");
    tile("Качество · всё время",a.reviewed?pct(a.accepted/a.reviewed*100):"—",a.accepted+" принято / "+a.reviewed+" оценено");
    const summary=el("p","employee-stats-note", "За всё время: ROI "+pct(a.roi)+(a.roi!=null&&a.pending?"*":"")+" · экономия "+(a.reviewed&&a.hours!=null?number(a.hours)+" ч":"—")+" · чистая ценность "+(a.reviewed?"$"+number(a.net):"—")+" · без оценки "+a.pending+".");
    const explanation=el("p","employee-stats-note","* ROI неполный, если есть неоценённые результаты. КИ — доля будних дней с зафиксированной работой ИИ за последние 30 календарных дней; выходные отдельно. История только из локального журнала.");
    const selector=el("select");selector.setAttribute("aria-label","Фильтр истории");
    for(const [value,name] of [["all","Все задачи"],["done","Готовые"],["accepted","Принятые"],["rejected","Отклонённые"],["awaiting_review","Ожидают решения"],["other","Ошибки и остановленные"],["active","В работе и очереди"]])selector.append(new Option(name,value));
    selector.value=filter;selector.onchange=()=>{filter=selector.value;limit=20;render();};
    const rows=d.entries.filter(e=>filter==="all"||filter==="done"&&e.status==="done"||["accepted","rejected","awaiting_review"].includes(filter)&&e.outcome===filter||filter==="other"&&final.has(e.status)&&e.status!=="done"||filter==="active"&&!final.has(e.status));
    const head=el("div","employee-stats-title");head.append(el("h4","","История задач · "+rows.length),selector);
    const history=el("div","employee-stats-history");
    for(const e of rows.slice(0,limit)){
      const row=el("details","employee-stats-task"),review=e.review;
      row.append(el("summary","", "№"+e.no+" · "+e.title));
      row.append(el("p","employee-stats-task-meta",[status[e.status]||e.status,e.project,date(e.endedAt||e.createdAt),review?decision[review.decision]:final.has(e.status)?"Ожидает оценки":"Ещё не закончена"].filter(Boolean).join(" · ")));
      if(e.outcome)row.append(el("p","employee-stats-note",(outcomes[e.outcome]||e.outcome)+" · создана: "+date(e.createdAt)+(e.startedAt?" · начата: "+date(e.startedAt):"")+(e.decisionAt?" · решение: "+date(e.decisionAt):"")+" · с создания: "+elapsed(e.createdAt,e.decisionAt??Date.now())));
      if(e.regulationVersion)row.append(el("p","employee-stats-note","Регламент: v"+e.regulationVersion));
      if(e.primary||e.parts?.length)row.append(el("p","employee-stats-note",(e.primary?"Основной исполнитель": "Участник")+(e.parts?.length?" · "+e.parts.join("; "):"")+(e.reportTo?.name?" → "+e.reportTo.name:"")));
      if(e.tokens!=null)row.append(el("p","employee-stats-note","Токены сотрудника: "+number(e.tokens)));
      if(e.work?.workStartedAt!=null)row.append(el("p","employee-stats-note","Работа: "+date(e.work.workStartedAt)+" → "+date(e.work.workEndedAt)+" · выполнение: "+amount(e.work.actualHours)+" ч · доработка: "+amount(e.work.reviewHours)+" ч"+(e.work.timeIncomplete?" · время неполное":"")));
      if(review){
        row.append(el("p","employee-stats-note","Ручной эквивалент: "+amount(review.baselineHours)+" ч · выполнение: "+amount(review.actualHours)+" ч · проверка: "+amount(review.reviewHours)+" ч · стоимость часа: "+amount(review.hourlyRate)+" $ · AI"+(review.automatic?" (доля месячных затрат)":"")+": "+amount(review.aiCost)+" $ · оценено: "+date(review.at)));
        if(review.previousDecision)row.append(el("p","employee-stats-note","Повторная работа: необходимо оценить заново."));
      }
      history.append(row);
    }
    if(!rows.length)history.append(el("p","employee-stats-note","В локальном журнале пока нет таких задач."));
    if(rows.length>limit)history.append(button("Показать ещё",()=>{const scroll=history.scrollTop;limit+=20;render();panel.querySelector(".employee-stats-history").scrollTop=scroll;}));
    panel.replaceChildren(title,grid,summary,explanation,head,history);
  }
  async function load(force=false){
    if(!person||!panel||!host||!BossPanel.isEnabled())return;
    if(!force&&Date.now()-lastLoad<15000)return;
    lastLoad=Date.now();const request=++seq,id=person,target=panel;
    if(!currentData)target.replaceChildren(el("p","employee-stats-note","Загрузка статистики…"));
    try{
      const data=await BossPanel.api("/journal/person",{person:id});
      if(request!==seq||person!==id||target!==panel||!BossPanel.isEnabled())return;
      currentData=data;render();
    }catch(e){if(request===seq&&target===panel){target.replaceChildren(el("p","employee-stats-note",errorText(e)),button("Повторить",()=>load(true)));}}
  }
  function clear(target=null){
    if(target&&host!==target)return;
    seq++;panel?.remove();person="";panel=host=currentData=null;lastLoad=0;limit=20;filter="all";
  }
  /** Call on each worker dialog open, and optionally from specialised employee
   * dialogs with an explicit host. No request on anonymous views. */
  function show(p,target=document.getElementById("worker-dialog")?.querySelector(".win-body")){
    if(!BossPanel.isEnabled()||!p?.id||!target){clear();return;}
    if(person===p.id&&host===target){load();return;}
    clear();person=p.id;host=target;
    panel=el("section","employee-stats");panel.setAttribute("aria-label","Статистика сотрудника");
    host.prepend(panel);load(true);
  }
  function focus(){panel?.scrollIntoView({block:"start"});}
  const label=id=>JournalWindow.metricsLabel(id);
  return {show,open:show,clear,focus,label,refresh:()=>load(true)};
})();
