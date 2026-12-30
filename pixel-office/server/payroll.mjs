/** Local boss-only salary schedule. Not an accounting/payments integration.
 * Only trusted UI may set salaries. Existing journal reviews retain snapshots. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const MONTHLY_HOURS=22*8;
export const DEFAULT_AI_MONTHLY_BUDGET=100;
const validMonth=month=>typeof month==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(month);
const monthOf=ms=>{const d=new Date(ms);return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;};
export const cents=n=>Math.round(n*100)/100;
export class PayrollError extends Error{constructor(status,message){super(message);this.status=status;}}
const validId=id=>typeof id==="string"&&(id==="boss"||/^st-[a-zA-Z0-9_-]{1,100}$/.test(id));
const validSalary=n=>typeof n==="number"&&Number.isFinite(n)&&n>=0&&n<=1e6;
const invalid=()=>new PayrollError(400,"Укажите корректные месячные зарплаты в долларах (до 1 000 000) или оставьте поле пустым.");
export function createPayroll({dir,team,now=Date.now}){
  const file=path.join(dir,"payroll.json");
  const empty=()=>({version:0,salaries:{},aiBudgets:{}});
  const people=()=>[...team.list().map(m=>({id:"st-"+m.id,name:m.name,role:m.role})),{id:"boss",name:"Босс (ИИ-координатор)",role:"Координация"}];
  let store=empty();
  function read(){
    try{
      const st=fs.lstatSync(file);
      if(!st.isFile()||st.nlink!==1)throw Error("Invalid payroll file");
      const data=JSON.parse(fs.readFileSync(file,"utf8"));
      if(!Number.isSafeInteger(data.version)||data.version<0||!data.salaries||Object.getPrototypeOf(data.salaries)!==Object.prototype||Object.entries(data.salaries).some(([id,item])=>!validId(id)||!item||!validSalary(item.monthly)||!Number.isFinite(item.at)))throw Error("Invalid payroll record");
      // The older payroll format has no AI expense schedule. Treat it as
      // the default, without changing stored salary assessments.
      if(!Object.hasOwn(data,"aiBudgets"))data.aiBudgets={};
      if(!data.aiBudgets||Object.getPrototypeOf(data.aiBudgets)!==Object.prototype||Object.entries(data.aiBudgets).some(([month,budget])=>!validMonth(month)||!validSalary(budget)))throw Error("Invalid AI budget record");
      return data;
    }catch(e){if(e.code==="ENOENT")return empty();throw e;}
  }
  store=read();
  function rate(id){
    const value=store.salaries[id];
    return value?{hourlyRate:cents(value.monthly/MONTHLY_HOURS),rateSource:"salary",salaryAt:value.at}:null;
  }
  // Budget changes are effective for the local calendar month in which the
  // owner saves them, and carry forward until changed. Earlier months keep
  // their former budget; a month with no explicit history uses $100.
  function budgetFor(month=monthOf(now())){
    if(!validMonth(month))throw new PayrollError(400,"Некорректный месяц расходов AI.");
    const effective=Object.keys(store.aiBudgets).filter(m=>m<=month).sort().at(-1);
    return effective ? store.aiBudgets[effective] : DEFAULT_AI_MONTHLY_BUDGET;
  }
  function report(){
    store=read();const budgetMonth=monthOf(now());return {version:store.version,aiMonthlyBudget:budgetFor(budgetMonth),budgetMonth,daysPerMonth:22,hoursPerDay:8,hoursPerMonth:MONTHLY_HOURS,currency:"USD",people:people().map(m=>{
      const id=m.id,s=store.salaries[id];
      return {id,name:m.name,role:m.role,monthly:s?s.monthly:null,hourlyRate:rate(id)?.hourlyRate??null};
    })};
  }
  function update(body){
    store=read();if(body?.version!==store.version)throw new PayrollError(409,"Зарплаты изменились. Обновите список.");
    if(!Array.isArray(body?.salaries)||body.salaries.length>people().length)throw invalid();
    const seen=new Set(),allowed=new Set(people().map(m=>m.id)),salaries=Object.assign({},store.salaries);
    for(const item of body.salaries){
      const id=item?.id,monthly=item?.monthly;
      if(!validId(id)||!allowed.has(id)||seen.has(id)||monthly!==null&&!validSalary(monthly))throw invalid();
      seen.add(id);
      if(monthly===null)delete salaries[id];
      else if(salaries[id]?.monthly!==cents(monthly))salaries[id]={monthly:cents(monthly),at:now()};
    }
    const aiBudgets={...store.aiBudgets};
    if(Object.hasOwn(body,"aiMonthlyBudget")){
      if(!validSalary(body.aiMonthlyBudget))throw new PayrollError(400,"Укажите корректные месячные расходы AI в долларах (от 0 до 1 000 000).");
      if(cents(body.aiMonthlyBudget)!==budgetFor())aiBudgets[monthOf(now())]=cents(body.aiMonthlyBudget);
    }
    const next={version:store.version+1,salaries,aiBudgets},tmp=file+"."+crypto.randomUUID()+".tmp";
    try{
      // The hidden journal directory is already outside the project tools.
      // Refuse replacing any foreign physical path.
      read();
      fs.writeFileSync(tmp,JSON.stringify(next),{mode:0o600,flag:"wx"});
      fs.renameSync(tmp,file);
    }finally{fs.rmSync(tmp,{force:true});}
    store=next;return report();
  }
  return {report,update,rate,aiBudget:budgetFor};
}
