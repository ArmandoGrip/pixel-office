/** Local boss-only salary schedule. Not an accounting/payments integration.
 * Only trusted UI may set salaries. Existing journal reviews retain snapshots. */
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const MONTHLY_HOURS=22*8;
export const cents=n=>Math.round(n*100)/100;
export class PayrollError extends Error{constructor(status,message){super(message);this.status=status;}}
const validId=id=>typeof id==="string"&&/^st-[a-zA-Z0-9_-]{1,100}$/.test(id);
const validSalary=n=>typeof n==="number"&&Number.isFinite(n)&&n>=0&&n<=1e6;
const invalid=()=>new PayrollError(400,"Укажите корректные месячные зарплаты в долларах (до 1 000 000) или оставьте поле пустым.");
export function createPayroll({dir,team,now=Date.now}){
  const file=path.join(dir,"payroll.json");
  let store={version:0,salaries:{}};
  function read(){
    try{
      const st=fs.lstatSync(file);
      if(!st.isFile()||st.nlink!==1)throw Error("Invalid payroll file");
      const data=JSON.parse(fs.readFileSync(file,"utf8"));
      if(!Number.isSafeInteger(data.version)||data.version<0||!data.salaries||Object.getPrototypeOf(data.salaries)!==Object.prototype||Object.entries(data.salaries).some(([id,item])=>!validId(id)||!item||!validSalary(item.monthly)||!Number.isFinite(item.at)))throw Error("Invalid payroll record");
      return data;
    }catch(e){if(e.code==="ENOENT")return {version:0,salaries:{}};throw e;}
  }
  store=read();
  function rate(id){
    const value=store.salaries[id];
    return value?{hourlyRate:cents(value.monthly/MONTHLY_HOURS),rateSource:"salary",salaryAt:value.at}:null;
  }
  function report(){
    store=read();return {version:store.version,daysPerMonth:22,hoursPerDay:8,hoursPerMonth:MONTHLY_HOURS,currency:"USD",people:team.list().map(m=>{
      const id="st-"+m.id,s=store.salaries[id];
      return {id,name:m.name,role:m.role,monthly:s?s.monthly:null,hourlyRate:rate(id)?.hourlyRate??null};
    })};
  }
  function update(body){
    store=read();if(body?.version!==store.version)throw new PayrollError(409,"Зарплаты изменились. Обновите список.");
    if(!Array.isArray(body?.salaries)||body.salaries.length>team.list().length)throw invalid();
    const seen=new Set(),people=new Set(team.list().map(m=>"st-"+m.id)),salaries=Object.assign({},store.salaries);
    for(const item of body.salaries){
      const id=item?.id,monthly=item?.monthly;
      if(!validId(id)||!people.has(id)||seen.has(id)||monthly!==null&&!validSalary(monthly))throw invalid();
      seen.add(id);
      if(monthly===null)delete salaries[id];
      else if(salaries[id]?.monthly!==cents(monthly))salaries[id]={monthly:cents(monthly),at:now()};
    }
    const next={version:store.version+1,salaries},tmp=file+"."+crypto.randomUUID()+".tmp";
    try{
      // The hidden journal directory is already outside the project tools.
      // Refuse replacing any foreign physical path.
      read();
      fs.writeFileSync(tmp,JSON.stringify(next),{mode:0o600,flag:"wx"});
      fs.renameSync(tmp,file);
    }finally{fs.rmSync(tmp,{force:true});}
    store=next;return report();
  }
  return {report,update,rate};
}
