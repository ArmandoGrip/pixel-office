/* Local, owner-only management of project cabinets. Agents do not call these
   endpoints; project access is granted separately by the runner. */
"use strict";
const ProjectArchiveWindow=(()=>{
  const $=id=>document.getElementById(id),dialog=$("project-archive-dialog");
  let active=false,records=[],projects=[],seq=0,rev=0;
  setupDialog(dialog,$("project-archive-close"));
  const el=(tag,cls="",text="")=>{const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;};
  const err=text=>{$("project-archive-error").textContent=text||"";$("project-archive-error").classList.toggle("hidden",!text);};
  const api=(action,body={})=>BossPanel.api("/project-archive/"+action,body);
  const button=(text,work,cls="win-close")=>{
    const b=el("button",cls,text);b.type="button";
    b.onclick=async()=>{b.disabled=true;err("");try{await work();}catch(e){err(errorText(e));}finally{b.disabled=false;}};return b;
  };
  function files(c){if(dialog.open)dialog.close();ArchiveWindow.openCabinet(c);}
  const unavailable=()=>projects.filter(p=>!records.some(c=>c.projectId===p.id));
  function render(){
    const list=$("project-archive-cabinets"),nodes=[];
    for(const c of records){
      const card=el("section","cabinet-card"),title=el("h3","",c.name);
      const status=c.linked?"Привязан: "+c.project:c.retired?"Проект удалён: "+c.project+". Файлы сохранены, доступ команды закрыт.":"Не привязан · только владелец офиса";
      card.append(title,el("p","win-note",status),button("Открыть шкаф",()=>files(c)));
      if(!c.projectId){
        const projects=unavailable(),select=el("select");
        select.setAttribute("aria-label","Проект для шкафа "+c.name);
        select.append(new Option("Выберите проект",""),...projects.map(p=>new Option(p.name,p.id)));
        const exact=projects.find(p=>p.name===c.name);if(exact)select.value=exact.id;
        const btn=button("Привязать проект",async()=>{
          const p=unavailable().find(p=>p.id===select.value);
          if(!p)throw Error("Выберите доступный проект.");
          if(!confirm(`Открыть шкаф «${c.name}» только команде проекта «${p.name}»? Привязка постоянная. Новый проект с таким же названием не получит документы.`))return;
          await api("link",{id:c.id,projectId:p.id,confirmed:true,confirmedName:p.name});await load();
        });
        btn.disabled=!projects.length;
        const row=el("div","cabinet-link");row.append(select,btn);card.append(row);
      }
      nodes.push(card);
    }
    if(!records.length)nodes.push(el("p","win-note","Шкафов пока нет. Создайте первый, затем добавьте файлы."));
    list.replaceChildren(...nodes);
  }
  async function load(){
    const n=++seq;try{
      const data=await api("list");if(n!==seq||!active)return;
      if(JSON.stringify(data.cabinets)!==JSON.stringify(records))rev++;
      records=data.cabinets;projects=data.projects;err("");if(dialog.open)render();
    }catch(e){if(n===seq&&dialog.open)err(errorText(e));}
  }
  function enable(on){if(active===on)return;active=on;if(on)load();else{seq++;records=[];projects=[];rev++;if(dialog.open)dialog.close();}}
  function open(){if(!active&&!BossPanel.isEnabled())return;active=true;err("");if(!dialog.open)dialog.showModal();render();load();}
  $("project-archive-create").onsubmit=async ev=>{
    ev.preventDefault();const btn=$("project-archive-create-button");if(btn.disabled)return;
    btn.disabled=true;err("");try{await api("create",{name:$("project-archive-name").value});$("project-archive-name").value="";await load();}
    catch(e){err(errorText(e));}finally{btn.disabled=false;}
  };
  $("project-archive-common").onclick=()=>{dialog.close();ArchiveWindow.open();};
  $("project-archive-employee").onclick=()=>{
    const member=[...People.all.values()].find(p=>p.staff&&!p.projectId&&/^архивариус$|архивист|делопроизвод|records manager|archivist/i.test(p.role||""));
    if(!member){err("В команде нет архивариуса.");return;}
    dialog.close();WorkerWindow.open(member);
  };
  const slots=()=>LAYOUT.cabinetSlots||[];
  function hit(x,y){
    if(!active)return null;
    const i=slots().findIndex(s=>Math.abs(x-s.x)<=s.w/2+3&&y>=s.bottom-s.h-8&&y<=s.bottom+8);
    return i<0?null:i;
  }
  function select(index){
    const c=records[index];
    if(!c||index===slots().length-1&&records.length>slots().length){open();return;}
    files(c);
  }
  function draw(ctx,hover=null){
    if(!active)return;
    for(const [i,s] of slots().entries()){
      const c=records[i],overflow=i===slots().length-1&&records.length>slots().length;
      if(c){
        SPRITES.draw(ctx,"bookshelf",s.x,s.bottom);
        if(hover===i){ctx.strokeStyle="#f0bd4a";ctx.lineWidth=3;ctx.strokeRect(s.x-s.w/2-3,s.bottom-s.h-3,s.w+6,s.h+6);}
        Scene.sign(ctx,s.x,s.bottom-s.h+2,overflow?"Ещё "+(records.length-i):c.name,110);
      }else{
        ctx.save();ctx.strokeStyle=hover===i?"#f0bd4a":"#9d8760";ctx.lineWidth=2;ctx.setLineDash([6,5]);
        ctx.strokeRect(s.x-s.w/2,s.bottom-s.h,s.w,s.h);ctx.setLineDash([]);ctx.fillStyle="#7e6a46";ctx.font="bold 34px sans-serif";ctx.textAlign="center";ctx.fillText("+",s.x,s.bottom-s.h/2+10);ctx.restore();
        Scene.sign(ctx,s.x,s.bottom-s.h+2,"Добавить",110);
      }
    }
  }
  return {enable,open,hit,select,draw,refresh:load,revision:()=>rev};
})();
