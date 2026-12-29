"use strict";
try{localStorage.removeItem("pixel-office-key");}catch{}
if(location.hash || location.search) history.replaceState(null,"",location.pathname);
const form=document.getElementById("office-login");
const error=document.getElementById("login-error"), button=form.querySelector("button");
form.addEventListener("submit",async e=>{
  e.preventDefault();button.disabled=true;error.textContent="";
  const input=document.getElementById("office-code");
  try{
    const code=input.value;input.value="";
    const r=await fetch("/api/auth/login",{method:"POST",headers:{"Content-Type":"application/x-www-form-urlencoded"},body:new URLSearchParams({code})});
    const result=await r.json();
    if(!r.ok)throw Error(result.error||"Не удалось войти");
    location.replace("/");
  }catch(e){error.textContent=e.message;button.disabled=false;input.focus();}
});
