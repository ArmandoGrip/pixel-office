// Trusted scheduler/transcript work intervals; no queue, idle, or approval wait.
const stamp=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0;
export function createWorkTiming(){
  const states=new WeakMap();
  const state=job=>{let s=states.get(job);if(!s){s={open:new Map(),ended:new Map(),uncertain:new Set()};states.set(job,s);}return s;};
  function begin(job,id,at,{allowResume=true,partial=false}={}){
    const s=state(job);if(!stamp(at)||s.open.has(id))return false;
    if(s.ended.has(id)&&(!allowResume||at<=s.ended.get(id)))return false;
    const rows=job.task.workTiming||=(Object.create(null));
    const old=rows[id];if(old?.incomplete||partial)s.uncertain.add(id);
    const row=rows[id]=old||{actualMs:job.reopen?0:null,reviewMs:0,startedAt:at,endedAt:null,incomplete:true};
    row.startedAt=stamp(row.startedAt)?Math.min(row.startedAt,at):at;
    row.endedAt=null;row.incomplete=true;
    s.open.set(id,{at,review:!!job.reopen||s.ended.has(id)});return true;
  }
  function end(job,id,at){
    const s=state(job),span=s.open.get(id);if(!span)return false;
    if(stamp(at)&&at<span.at)return false;
    s.open.delete(id);s.ended.set(id,stamp(at)?at:span.at);
    const row=job.task.workTiming[id];
    if(stamp(at)){
      const field=span.review?'reviewMs':'actualMs';row[field]=(row[field]??0)+at-span.at;row.endedAt=at;
    }else s.uncertain.add(id);
    row.incomplete=s.uncertain.has(id);return true;
  }
  function abandon(job){let changed=false;for(const id of [...state(job).open.keys()])changed=end(job,id,null)||changed;return changed;}
  return {begin,end,abandon};
}
