/* Owner-approved common office regulation. Secretary drafts never apply themselves. */
"use strict";
const RegulationWindow=(()=>{
 const $=id=>document.getElementById(id),dialog=$("regulation-dialog");
 const el=(tag,cls="",text="")=>{const n=document.createElement(tag);n.className=cls;n.textContent=text;return n;};
 let state=null,loading=false,sequence=0;
 setupDialog(dialog,$("regulation-close"));
 function error(text=""){$("regulation-error").textContent=text;$("regulation-error").classList.toggle("hidden",!text);}
 function render(s){
  state=s;$("regulation-state").textContent=s.current.version?"Действует версия v"+s.current.version+" · "+new Date(s.current.at).toLocaleString("ru-RU"):"Регламент ещё не утверждён.";
  if(s.mirror==="mismatch")$("regulation-state").textContent+=" · Файл архива отличается от утверждённой версии. Только повторное утверждение обновит зеркало.";
  if(s.mirror==="unapproved")$("regulation-state").textContent+=" · Одноимённый документ в архиве не является утверждённым регламентом.";
  $("regulation-text").value=s.current.text;
  const versions=$("regulation-versions");versions.replaceChildren(...s.versions.map(v=>new Option("v"+v.version+" · "+new Date(v.at).toLocaleString("ru-RU")+" · "+v.by,String(v.version))));
  $("regulation-load-version").disabled=!s.versions.length;
  const drafts=$("regulation-drafts"),rows=[];
  for(const d of s.drafts){
   const row=el("article","regulation-draft"),stale=d.base!==s.current.version;
   row.append(el("strong","",d.by+" · дополнение к v"+d.base),el("pre","",d.text));
   if(stale)row.append(el("p","win-note","Устаревший черновик. Подготовьте новое дополнение к текущей версии."));
   const actions=el("div","win-row"),yes=el("button","win-primary","Утвердить дополнение"),no=el("button","win-close","Отклонить");
   yes.type=no.type="button";yes.disabled=stale;
   const act=async decision=>{
    if(loading||decision==="approved"&&stale)return;
    if($("regulation-text").value!==s.current.text){error("Сначала сохраните или отмените несохранённый текст.");return;}
    if(!confirm(decision==="approved"?"Добавить это дополнение к регламенту и утвердить новую версию?":"Отклонить дополнение?"))return;
    loading=true;yes.disabled=no.disabled=true;error("");
    try{await BossPanel.api("/regulation/decide",{id:d.id,decision,version:s.current.version,confirmed:true});await fetchState();}
    catch(e){error(errorText(e));}finally{loading=false;yes.disabled=stale;no.disabled=false;}
   };
   yes.onclick=()=>act("approved");no.onclick=()=>act("rejected");actions.append(yes,no);row.append(actions);rows.push(row);
  }
  drafts.replaceChildren(...(rows.length?rows:[el("p","win-note","Нет ожидающих дополнений.")]));
 }
 async function fetchState(){
  const n=++sequence,s=await BossPanel.api("/regulation",{});
  if(n!==sequence||!dialog.open)return;
  render(s);if(typeof ArchiveWindow!=="undefined")ArchiveWindow.refresh();
 }
 async function open(){
  if(!BossPanel.isEnabled())return;
  state=null;error("");$("regulation-text").value="";$("regulation-save").disabled=true;
  $("regulation-state").textContent="Загружаю регламент…";$("regulation-drafts").replaceChildren();
  if(!dialog.open)dialog.showModal();
  try{await fetchState();}catch(e){error(errorText(e));}finally{$("regulation-save").disabled=!state;}
 }
 $("team-regulation-open").onclick=open;
 $("archive-regulation-open").onclick=open;
 $("regulation-refresh").onclick=async()=>{if(loading)return;if(state&&$("regulation-text").value!==state.current.text&&!confirm("Обновить редактор и сбросить несохранённый текст?"))return;await open();};
 $("regulation-load-version").onclick=async()=>{
  if(loading||!state)return;const n=Number($("regulation-versions").value);if(!n)return;
  if($("regulation-text").value!==state.current.text&&!confirm("Заменить несохранённый текст выбранной версией?"))return;
  try{const v=await BossPanel.api("/regulation/version",{version:n});if(dialog.open)$("regulation-text").value=v.text;}catch(e){error(errorText(e));}
 };
 $("regulation-import").onchange=async ev=>{
  const file=ev.target.files?.[0];ev.target.value="";if(!file||!state)return;
  if($("regulation-text").value!==state.current.text&&!confirm("Заменить несохранённый текст содержимым файла?"))return;
  try{
   if(file.size>48000)throw Error("Файл слишком большой: до 12000 символов.");
   const text=await file.text();if(text.length>12000||!text.trim()||text.includes("\0"))throw Error("Нужен непустой текст до 12000 символов.");
   if(dialog.open)$("regulation-text").value=text;
  }catch(e){error(errorText(e));}
 };
 $("regulation-form").onsubmit=async ev=>{
  ev.preventDefault();if(loading||!state)return;
  const text=$("regulation-text").value.trim();
  if(!text)return;
  if(!confirm("Утвердить этот текст для всех новых задач? Старая версия сохранится."))return;
  loading=true;$("regulation-save").disabled=true;error("");
  try{await BossPanel.api("/regulation/save",{version:state.current.version,text,confirmed:true});await fetchState();}
  catch(e){error(errorText(e));}finally{loading=false;$("regulation-save").disabled=false;}
 };
 dialog.addEventListener("close",()=>{sequence++;state=null;});
 return {open};
})();
