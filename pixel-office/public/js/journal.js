/* Boss task ledger, review form, and weekly labels on the map. All data local. */
"use strict";
const JournalWindow=(()=>{
  const $=id=>document.getElementById(id);
  const dialog=$("journal-dialog");
  const states={waiting:"В очереди",running:"В работе",done:"Результат готов",failed:"Ошибка",stopped:"Остановлена",interrupted:"Прервана перезапуском"};
  const final=new Set(["done","failed","stopped","interrupted"]);
  const num=n=>new Intl.NumberFormat("ru-RU",{maximumFractionDigits:2}).format(n);
  const el=(tag,cls="",value="")=>{const e=document.createElement(tag);e.className=cls;e.textContent=value;return e;};
  let active=false,weekly=new Map(),data=null,rev=0,timer=null,seq=0,saving=false,limit=40,tab="entries";
  function label(id){
    const r=weekly.get(id);
    return "ROI "+(r?.roi==null?"—":num(r.roi)+"%"+(r.pending?"*":""));
  }
  const tone=id=>weekly.get(id)?.roi>0?"#3c9766":weekly.get(id)?.roi<0?"#c34b4b":"#8c8b9b";
  function showError(text){$("journal-error").textContent=text||"";$("journal-error").classList.toggle("hidden",!text);}
  function weeklyUpdate(rows){
    const next=new Map(rows.map(r=>[r.id,r]));
    if(JSON.stringify([...next])!==JSON.stringify([...weekly])){weekly=next;rev++;}
    const current=$("worker-roi").dataset.person;
    if(current)$("worker-roi").textContent=label(current);
  }
  async function refreshLabels(){
    if(!active)return;
    try{const res=await BossPanel.api("/journal",{summary:true});if(active)weeklyUpdate(res.ranking);}
    catch{if(active&&weekly.size){weekly.clear();rev++;}}
  }
  function enable(on){
    $("journal-open").classList.toggle("hidden",!on);
    if(active===on)return;
    active=on;clearInterval(timer);
    if(on){refreshLabels();timer=setInterval(refreshLabels,15000);}
    else{weekly.clear();rev++;if(dialog.open)dialog.close();}
  }
  function showWorker(p){
    const b=$("worker-roi");b.classList.toggle("hidden",!active);
    b.dataset.person=p.id;b.textContent=label(p.id);
    b.onclick=()=>{ // close the worker modal before opening another
      $("worker-dialog").close();open(p.id,"entries");
    };
  }
  function options(select,items,all){
    const old=select.value;
    select.replaceChildren(new Option(all,""),...items.map(([id,name])=>new Option(name,id)));
    if([...select.options].some(o=>o.value===old))select.value=old;
  }
  function ranking(rows){
    const wrap=el("div","journal-ranking-scroll"),table=el("table","journal-table"),head=el("thead"),tr=el("tr");
    for(const text of ["Место","Сотрудник","ROI","Чистая ценность, $","Экономия, ч","Принято / оценено","Качество","Ожидают оценки"])tr.append(el("th","",text));
    head.append(tr);table.append(head);
    let place=0;const body=el("tbody");
    for(const r of rows){
      const tr=el("tr"),v=r.roi==null?"—":num(r.roi)+"%"+(r.pending?"*":"");
      [r.rankable?String(++place):"—",r.name+(r.role?" · "+r.role:""),v,r.reviewed?num(r.net):"—",r.reviewed?num(r.hours):"—",r.accepted+" / "+r.reviewed,r.reviewed?num(r.accepted/r.reviewed*100)+"%":"—",String(r.pending)]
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
          const res=await BossPanel.api("/journal",{days:Number($("journal-days").value)});
          data.ranking=res.ranking;renderRanking();await refreshLabels();
        }
        title.textContent=p.name+" · оценка сохранена";
      }catch(e){showError(errorText(e));}
      finally{saving=false;save.disabled=false;}
    };
    return form;
  }
  function card(entry){
    const details=el("details","journal-card"),date=new Date(entry.createdAt).toLocaleString("ru-RU");
    details.append(el("summary","",date+" · №"+entry.no+" · "+states[entry.status]+" · "+entry.title));
    details.append(el("p","win-note",entry.project+" · "+entry.people.map(p=>p.name).join(", ")+(entry.tokens==null?"":" · "+num(entry.tokens)+" токенов")));
    if(entry.endedAt)details.append(el("p","win-note","Окончание: "+new Date(entry.endedAt).toLocaleString("ru-RU")));
    if(final.has(entry.status)){
      details.append(el("p","win-note","Оценивайте вклад каждого участника отдельно. Не дублируйте ручные часы и расходы между участниками."));
      for(const p of entry.people)details.append(assessment(entry,p));
    }else details.append(el("p","win-note","Оценка доступна после окончания работы."));
    return details;
  }
  function filtered(){
    const project=$("journal-project").value,person=$("journal-person").value;
    return data.entries.filter(e=>(!project||e.projectId===project||project==="common"&&!e.projectId)&&(!person||e.people.some(p=>p.id===person)));
  }
  function renderRanking(){
    const project=$("journal-project").value;
    // The ranking is across all work for employees of the selected project.
    const rows=data.ranking.filter(r=>!project||r.projectId===project||project==="common"&&!r.projectId);
    $("journal-ranking").replaceChildren(ranking(rows));
    const total=rows.reduce((t,r)=>({value:t.value+r.value,cost:t.cost+r.cost,reviewed:t.reviewed+r.reviewed,pending:t.pending+r.pending}),{value:0,cost:0,reviewed:0,pending:0});
    $("journal-total").textContent=total.reviewed?("Общий ROI: "+(total.cost>0?num((total.value-total.cost)/total.cost*100)+"%":"—")+" · Чистая ценность: $"+num(total.value-total.cost)+" · Оценено "+total.reviewed+" из "+(total.reviewed+total.pending)):"Общий ROI: — · Пока нет оценок";
  }
  function render(){
    renderRanking();const rows=filtered(),body=$("journal-entries");
    body.replaceChildren(...rows.slice(0,limit).map(card));
    if(!rows.length)body.append(el("p","win-note","Задач за этот период пока нет. Новые задачи записываются автоматически."));
    if(rows.length>limit){const more=el("button","win-close","Показать ещё");more.type="button";more.onclick=()=>{limit+=40;render();};body.append(more);}
  }
  async function load(person=""){
    const id=++seq;showError("");
    try{
      const res=await BossPanel.api("/journal",{days:Number($("journal-days").value)});
      if(id!==seq||!dialog.open)return;
      data=res;limit=40;
      const projects=new Map([["common","Общий офис"]]);
      for(const e of res.entries)if(e.projectId)projects.set(e.projectId,e.project);
      for(const p of res.ranking)if(p.projectId&&!projects.has(p.projectId))projects.set(p.projectId,p.projectId);
      options($("journal-project"),[...projects],"Все проекты");
      options($("journal-person"),res.ranking.map(p=>[p.id,p.name]),"Все");
      if(person&&res.ranking.some(p=>p.id===person)){$("journal-person").value=person;$("journal-project").value="";}
      render();if(res.days===7)weeklyUpdate(res.ranking);
    }catch(e){if(id===seq)showError(errorText(e));}
  }
  function selectTab(value){
    tab=value;
    for(const name of ["entries","ranking"]){
      $("journal-"+name+"-pane").classList.toggle("hidden",name!==value);
      $("journal-tab-"+name).setAttribute("aria-pressed",String(name===value));
    }
    $("journal-title").textContent=value==="ranking"?"Рейтинг эффективности · ROI":"Журнал задач босса";
  }
  function open(person="",view="entries"){
    if(!active)return;
    selectTab(view);
    $("journal-entries").replaceChildren(el("p","win-note","Загружаю журнал…"));
    $("journal-ranking").replaceChildren();
    if(!dialog.open)dialog.showModal();
    load(typeof person==="string"?person:"");
  }
  setupDialog(dialog,$("journal-close"));
  $("journal-tab-entries").onclick=()=>selectTab("entries");$("journal-tab-ranking").onclick=()=>selectTab("ranking");
  $("journal-open").onclick=()=>open();$("journal-days").onchange=()=>load();
  $("journal-refresh").onclick=()=>load();
  for(const name of ["journal-project","journal-person"])$(name).onchange=()=>{if(data){limit=40;render();}};
  function desk(){return {x:LAYOUT.boss.x+49,y:LAYOUT.boss.deskBottom-114,w:106,h:43};}
  function hit(x,y){const r=desk();return active&&x>=r.x&&x<=r.x+r.w&&y>=r.y&&y<=r.y+r.h;}
  function draw(ctx,hover){
    if(!active)return;
    const r=desk();ctx.save();
    ctx.fillStyle=hover?"#e9c558":"#465b83";ctx.strokeStyle="#fff0ca";ctx.lineWidth=2;
    ctx.beginPath();ctx.roundRect(r.x,r.y,r.w,r.h,4);ctx.fill();ctx.stroke();
    ctx.fillStyle=hover?"#473a30":"#fff7dd";ctx.font="bold 14px 'Segoe UI',sans-serif";ctx.textAlign="center";ctx.textBaseline="middle";
    ctx.fillText("ЖУРНАЛ",r.x+r.w/2,r.y+13);ctx.font="12px 'Segoe UI',sans-serif";ctx.fillText("ЗАДАЧ · ROI",r.x+r.w/2,r.y+29);ctx.restore();
  }
  return {enable,open,openJournal:()=>open(),openRanking:()=>{$("journal-days").value="7";$("journal-project").value="";$("journal-person").value="";open("","ranking");},label,tone,showWorker,hit,draw,enabled:()=>active,revision:()=>rev};
})();
