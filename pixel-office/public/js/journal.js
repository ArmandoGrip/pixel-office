/* Boss task ledger, review form, and weekly labels on the map. All data local. */
"use strict";
const JournalWindow=(()=>{
  const $=id=>document.getElementById(id);
  const dialog=$("journal-dialog"),roiDialog=$("roi-dialog");
  const states={waiting:"В очереди",running:"В работе",done:"Результат готов",failed:"Ошибка",stopped:"Остановлена",interrupted:"Прервана перезапуском"};
  const final=new Set(["done","failed","stopped","interrupted"]);
  const num=n=>new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2}).format(n);
  const el=(tag,cls="",value="")=>{const e=document.createElement(tag);e.className=cls;e.textContent=value;return e;};
  let active=false,weekly=new Map(),data=null,taskData=null,rev=0,timer=null,seq=0,taskSeq=0,saving=false,limit=40,taskLimit=40,tab="ranking";
  function label(id){
    const r=weekly.get(id);
    return "ROI "+(r?.roi==null?"—":num(r.roi)+"%"+(r.pending?"*":""));
  }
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
    $("journal-open").classList.toggle("hidden",!on);$("roi-open").classList.toggle("hidden",!on);
    if(active===on)return;
    active=on;clearInterval(timer);
    if(on){refreshLabels();timer=setInterval(refreshLabels,15000);}
    else{weekly.clear();rev++;if(dialog.open)dialog.close();if(roiDialog.open)roiDialog.close();}
  }
  function showWorker(p){
    const b=$("worker-roi");b.classList.toggle("hidden",!active);
    b.dataset.person=p.id;b.textContent=workerLabel(p.id);
    b.onclick=()=>{ // close the worker modal before opening another
      $("worker-dialog").close();openRanking(p.id);
    };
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
  function assessment(entry,p){
    const old=entry.reviews.find(r=>r.person===p.id)||{};
    const form=el("form","journal-assessment"),title=el("div","journal-assessment-title",p.name+(p.role?" · "+p.role:""));
    form.append(title);
    const select=el("select");select.name="decision";
    select.append(new Option("Не оценено","pending"),new Option("Принято","accepted"),new Option("Не принято","rejected"));
    select.options[1].disabled=entry.status!=="done";select.value=old.decision||"pending";
    const dec=el("label","","Результат");dec.append(select);form.append(dec);
    for(const [key,name] of [["baselineHours","Ручная работа, ч"],["reviewHours","Проверка/доработка, ч"],["hourlyRate","Стоимость часа, $"],["aiCost","AI: затраты, $"]]){
      const input=el("input");input.name=key;input.type="number";input.min="0";input.max="1000000";input.step="0.01";input.value=old[key]??"";
      const field=el("label","",name);field.append(input);form.append(field);
    }
    const save=el("button","win-primary","Сохранить оценку");save.type="submit";form.append(save);
    if(old.previousDecision)title.append(el("small",""," · повторная работа, оцените заново"));
    form.onsubmit=async ev=>{
      ev.preventDefault();if(saving)return;
      const decision=select.value,payload={id:entry.id,revision:entry.revision,person:p.id,decision};
      for(const field of ["baselineHours","reviewHours","hourlyRate","aiCost"]){
        const raw=form.elements[field].value;
        if(!raw&&decision!=="pending"){showError("Заполните все четыре поля; ноль допустим.");return;}
        payload[field]=raw===""?null:Number(raw);
      }
      saving=true;save.disabled=true;showError("");
      try {
        const updated=await BossPanel.api("/journal/assess",payload);
        // Keep all other unsaved forms intact; the updated revision applies to each form for this task.
        entry.revision=updated.revision;entry.reviews=updated.reviews;
        if(data){
          const res=await BossPanel.api("/journal",{days:Number($("roi-days").value)});
          data.ranking=res.ranking;renderRanking();await refreshLabels();
        }
        title.textContent=p.name+" · оценка сохранена";
      }catch(e){showError(errorText(e));}
      finally{saving=false;save.disabled=false;}
    };
    return form;
  }
  function taskCard(entry){
    const details=el("details","journal-card"),created=new Date(entry.createdAt).toLocaleString("ru-RU");
    details.append(el("summary","",created+" · №"+entry.no+" · "+(states[entry.status]||entry.status)+" · "+entry.title));
    const meta=el("div","journal-task-meta");
    meta.append(el("span","","Проект: "+entry.project),el("span","","Исполнители: "+entry.people.map(p=>p.name).join(", ")));
    if(entry.endedAt)meta.append(el("span","","Окончание: "+new Date(entry.endedAt).toLocaleString("ru-RU")));
    details.append(meta);return details;
  }
  function reviewCard(entry,person){
    const details=taskCard(entry);
    if(entry.tokens!=null)details.append(el("p","win-note",num(entry.tokens)+" токенов по задаче"));
    details.append(el("p","win-note","Оценивайте вклад каждого участника отдельно. Не дублируйте ручные часы и расходы между участниками."));
    for(const p of entry.people.filter(p=>!person||p.id===person))details.append(assessment(entry,p));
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
    if(!taskData)return;const rows=filtered(taskData.entries,"journal"),body=$("journal-entries");
    body.replaceChildren(...rows.slice(0,taskLimit).map(taskCard));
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
    if(roiDialog.open)roiDialog.close();
    $("journal-entries").replaceChildren(el("p","win-note","Загружаю журнал…"));
    if(!dialog.open)dialog.showModal();loadTasks();
  }
  function openRanking(person=""){
    if(!active)return;
    if(dialog.open)dialog.close();
    $("roi-days").value="7";$("roi-project").value="";$("roi-person").value="";
    selectTab("ranking");$("journal-ranking").replaceChildren();$("journal-total").textContent="Загружаю рейтинг…";$("roi-assessments").replaceChildren();
    if(!roiDialog.open)roiDialog.showModal();load(typeof person==="string"?person:"");
  }
  setupDialog(dialog,$("journal-close"));setupDialog(roiDialog,$("roi-close"));
  $("roi-tab-assessments").onclick=()=>selectTab("assessments");$("roi-tab-ranking").onclick=()=>selectTab("ranking");
  $("journal-open").onclick=openJournal;$("journal-days").onchange=loadTasks;$("journal-refresh").onclick=loadTasks;
  $("roi-open").onclick=()=>openRanking();$("roi-days").onchange=()=>load();$("roi-refresh").onclick=()=>load();
  for(const name of ["journal-project","journal-person"])$(name).onchange=()=>{if(taskData){taskLimit=40;renderTasks();}};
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
  return {enable,open:openJournal,openJournal,openRanking,label,tone,showWorker,hit,draw,enabled:()=>active,revision:()=>rev};

})();
