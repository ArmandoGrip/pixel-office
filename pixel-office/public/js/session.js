"use strict";
document.getElementById("office-logout")?.addEventListener("click",async e=>{
  const button=e.currentTarget;button.disabled=true;
  try{
    const reply=await fetch("/api/auth/logout",{method:"POST"});
    if(!reply.ok)throw Error();
    location.replace("/");
  }catch{button.disabled=false;button.textContent="Повторить выход";}
});
