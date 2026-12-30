/* Boss-only payroll plan, mounted exclusively in the accountant's card. */
"use strict";
const PayrollWindow=(()=>{
  let panel=null,host=null,seq=0,current=null,busy=false;
  const money=n=>new Intl.NumberFormat("ru-RU",{minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
  const el=(tag,cls="",text="")=>{const e=document.createElement(tag);e.className=cls;e.textContent=text;return e;};
  const isAccountant=p=>p?.staff&&p.section==="accounting"&&(!p.projectId)&&(p.id==="st-accountant"||/бухгалтер|accountant|accounting/i.test(p.role||""));
  function clear(){
    seq++;panel?.remove();panel=host=current=null;busy=false;
  }
  async function load(){
    if(!panel||!BossPanel.isEnabled())return;
    const token=++seq,p=panel;p.replaceChildren(el("summary","","Зарплаты сотрудников · USD"),el("p","win-note","Загрузка…"));
    try{
      const data=await BossPanel.api("/payroll",{});
      if(token!==seq||!panel||!BossPanel.isEnabled())return;
      current=data;render();
    }catch(e){if(token===seq&&panel){p.replaceChildren(el("summary","","Зарплаты сотрудников · USD"),el("p","win-error",errorText(e)));const b=el("button","win-close","Повторить");b.type="button";b.onclick=load;p.append(b);}}
  }
  function render(note=""){
    const details=panel,form=el("form","payroll-form"),table=el("div","payroll-grid");
    const heads=["Сотрудник","Зарплата в месяц, $","Ставка в час, $"];for(const h of heads)table.append(el("strong","payroll-heading",h));
    const fields=[];
    for(const p of current.people){
      const label=el("label","payroll-person",p.name+(p.role?" · "+p.role:"")),input=el("input");input.type="number";input.min="0";input.max="1000000";input.step="0.01";input.value=p.monthly??"";input.setAttribute("aria-label","Месячная зарплата "+p.name+" в USD");
      const rate=el("output","payroll-rate",p.hourlyRate==null?"—":money(p.hourlyRate));input.oninput=()=>{const n=Number(input.value);rate.textContent=input.value!==""&&Number.isFinite(n)&&n>=0?money(Math.round(n/current.hoursPerMonth*100)/100):"—";};
      table.append(label,input,rate);fields.push([p.id,input]);
    }
    const save=el("button","win-primary","Сохранить зарплаты");save.type="submit";
    const feedback=el("p","win-note",note);
    form.append(table,save,feedback);
    form.onsubmit=async ev=>{
      ev.preventDefault();if(busy)return;busy=true;save.disabled=true;
      const token=++seq,old=current;
      try{
        const data=await BossPanel.api("/payroll/save",{version:old.version,salaries:fields.map(([id,input])=>({id,monthly:input.value===""?null:Number(input.value)}))});
        if(token!==seq||panel!==details)return;
        current=data;render("Сохранено. Новые оценки автоматически используют ставку; старые сохранены.");
      }catch(e){if(token===seq){feedback.textContent=errorText(e);feedback.className="win-error";const refresh=el("button","win-close","Обновить список");refresh.type="button";refresh.onclick=load;feedback.append(refresh);}}
      finally{if(token===seq){busy=false;save.disabled=false;}}
    };
    details.replaceChildren(el("summary","","Зарплаты сотрудников · USD"),el("p","win-note","22 дня × 8 ч = 176 рабочих часов в месяц. Ставка округляется до центов; пустое поле означает неизвестную зарплату, а 0 — явно нулевую."),el("p","win-note","Ставка подставляется при оценке задачи. Ценность принятого результата, часы проверки и реальные затраты AI всё равно должны быть подтверждены. Это плановая зарплата; платежи не выполняются."),form);
  }
  function showFor(p,target=document.getElementById("worker-dialog")?.querySelector(".win-body")){
    if(!BossPanel.isEnabled()||!isAccountant(p)||!target){clear();return;}
    if(panel&&target===host)return;
    clear();host=target;
    panel=el("details","payroll-panel");panel.append(el("summary","","Зарплаты сотрудников · USD"));
    panel.addEventListener("toggle",()=>{if(panel?.open&&!current&&!busy)load();});
    host.prepend(panel);
  }
  return {showFor,clear};
})();
