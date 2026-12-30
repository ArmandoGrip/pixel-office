/** Allocate a configured monthly AI subscription across work observed in the
 * local usage journal. The result is a planning estimate, not provider billing.
 * Every valid usage row contributes to the denominator, even old or anonymous
 * rows that cannot safely be attached to a person/task. Never infer identities.
 */
const monthOf=day=>typeof day==="string"&&/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day)?day.slice(0,7):null;
const tokenCount=row=>[row.input,row.output,row.cacheRead,row.cacheWrite].reduce((n,v)=>
  n+(Number.isSafeInteger(v)&&v>0?BigInt(v):0n),0n);
const pair=(task,who)=>JSON.stringify([task,who]);
// Anonymous temporary/subagent and recovered unknown employee rows remain
// separate from known staff. The caller must additionally confirm membership
// of a person in the task's journal record before exposing a cost.
const known=(task,who)=>typeof task==="string"&&!!task&&typeof who==="string"&&/^(boss|st-[a-zA-Z0-9_-]+)$/.test(who);

export function monthlyAiCosts(rows,payroll){
  const months=new Map(),costs=new Map();
  for(const row of rows||[]){
    if(!row||typeof row!=="object")continue;
    const month=monthOf(row.day),tokens=tokenCount(row);
    if(!month||tokens===0n)continue;
    if(!months.has(month))months.set(month,new Map());
    const group=months.get(month);
    // Keep unlinked/unknown rows in a separate bucket instead of charging
    // their portion to a known staff member.
    const key=known(row.task,row.who)?pair(row.task,row.who):null;
    group.set(key,(group.get(key)||0n)+tokens);
  }
  for(const [month,group] of months){
    const total=[...group.values()].reduce((a,b)=>a+b,0n);
    const budget=payroll.aiBudget(month);
    if(!Number.isFinite(budget)||budget<0)continue;
    const budgetCents=BigInt(Math.round(budget*100));
    // Largest remainder allocation, in integer cents. No rounding drift or
    // overcharging when many small contributors share the same month.
    const items=[...group].map(([key,tokens])=>({key,cents:budgetCents*tokens/total,remainder:budgetCents*tokens%total}));
    let left=budgetCents-items.reduce((n,item)=>n+item.cents,0n);
    items.sort((a,b)=>a.remainder===b.remainder?String(a.key).localeCompare(String(b.key)):a.remainder>b.remainder?-1:1);
    for(const item of items){
      if(left>0n){item.cents++;left--;}
      if(item.key!==null)costs.set(item.key,(costs.get(item.key)||0n)+item.cents);
    }
  }
  return (taskId,personId)=>{
    if(!known(taskId,personId))return null;
    const result=costs.get(pair(taskId,personId));
    return result===undefined?null:Number(result)/100;
  };
}
