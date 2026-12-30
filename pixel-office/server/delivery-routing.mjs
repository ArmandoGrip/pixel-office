/** Separate an owner's final delivery from a specialist's internal result.
 * Claude's Agent result already returns to its calling process; the recipient
 * below drives the office's visible handoff and identifies the coordinator.
 */
export function deliveryRecipient(task,worker,people=[]){
 if(!task)return null; // external observed session/demo, keep original behavior
 if(task.staff===worker.id)return {kind:"owner",id:"boss",name:"Шеф"};
 if(task.staff){
  const issuer=people.find(p=>p.id===task.staff);
  return {kind:"colleague",id:task.staff,name:issuer?.name||"Основной исполнитель"};
 }
 // Boss-coordinated project tasks visibly return to their room's lead, if
 // there is one. The actual Agent result remains with the invoking boss run.
 const leader=task.projectId&&people.find(p=>p.staff&&p.projectId===task.projectId&&p.projectLead&&p.id!==worker.id);
 if(leader)return {kind:"lead",id:leader.id,name:leader.name};
 return {kind:"coordinator",id:"boss",name:"Босс (координатор)"};
}
