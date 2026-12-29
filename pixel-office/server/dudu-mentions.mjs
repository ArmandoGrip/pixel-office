import { createHash } from 'node:crypto';

const WEEK = 7 * 86400000;
const id = value => value != null && /^[a-zA-Z0-9_-]{1,80}$/.test(String(value)) ? String(value) : null;
const date = value => value != null && value !== '' && Number.isFinite(Number(value)) ? Number(value) : null;
const clean = value => String(value ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 180);
const hash = value => createHash('sha256').update(value).digest('hex').slice(0,32);

export function newMentionTracker(scope, since) {
  return { scope, since, next: 0, tasks: {}, seen: {} };
}
// Only structured user tags qualify: matching display names or plain text is unsafe.
export function isMention(comment,user) {
  return Array.isArray(comment.comment) && comment.comment.some(part =>
    part?.type === 'tag' && part.user?.id != null && String(part.user.id) === String(user));
}
function compactMention(comment,task,user,tracking,scan) {
  const commentId = id(comment.id), at = date(comment.date);
  if (!commentId || at == null || at < scan.since || at > scan.through || !isMention(comment,user)) return null;
  const key = hash('mention:' + task.id + ':' + commentId);
  if (Object.hasOwn(tracking.seen,key)) return null;
  tracking.seen[key] = at;
  const author = clean(comment.user?.username || comment.user?.name) || 'Участник ClickUp';
  return { id:key, type:'task_mention', title:clean(task.title)||'Задача',
    detail:'Вас упомянул(а): '+author, at, taskId:task.id, commentId, start:null };
}
function rows(response) {
  if (!Array.isArray(response.comments)) throw new Error('invalid comments response');
  return response.comments;
}
function hasReplies(comment) {
  return Number(comment.reply_count ?? comment.threaded_comments_count ?? 0) > 0;
}
function makeScan(since,until) {
  return { since, through:until, cursor:null, threadIds:[], phase:'comments' };
}

// The public API returns task comments newest first, 25 per page. Retain cursor
// and pending thread IDs so heavily active tasks can resume over several polls.
// Reply checks cover threads encountered in the recent/paginated comment window;
// the public API has no global mention inbox or changed-thread feed.
async function scanTask({task, entry, tracking, user, now, request, maxCalls, out}) {
  const scan = entry.scan || (entry.scan=makeScan(Math.max(entry.checked ?? tracking.since, now-WEEK), now));
  let calls=0;
  while (calls<maxCalls && scan.phase==='comments') {
    const params=new URLSearchParams();
    if(scan.cursor){ params.set('start_id',scan.cursor.id); params.set('start',String(scan.cursor.date)); }
    const url='/task/'+encodeURIComponent(task.id)+'/comment'+(params.size?'?'+params:'');
    const page=rows(await request(url)); calls++;
    for(const c of page) {
      const n=compactMention(c,task,user,tracking,scan);if(n)out.push(n);
      const parent=id(c.id);
      if(parent&&hasReplies(c)&&!scan.threadIds.includes(parent))scan.threadIds.push(parent);
    }
    const oldest=page.at(-1), oldestDate=date(oldest?.date), oldestId=id(oldest?.id);
    if(page.length<25||oldestDate==null||oldestDate<scan.since)scan.phase='replies';
    else {
      if(!oldestId||scan.cursor?.id===oldestId)throw new Error('comment pagination incomplete');
      scan.cursor={id:oldestId,date:oldestDate};
    }
  }
  while(calls<maxCalls&&scan.phase==='replies'&&scan.threadIds.length) {
    const parent=scan.threadIds[0];
    const replies=rows(await request('/comment/'+encodeURIComponent(parent)+'/reply'));calls++;
    for(const c of replies){const n=compactMention(c,task,user,tracking,scan);if(n)out.push(n);}
    scan.threadIds.shift();
  }
  if(scan.phase==='replies'&&!scan.threadIds.length){entry.checked=scan.through;delete entry.scan;}
  return calls;
}

// A bounded round-robin avoids a request per task every 30 seconds. No comment
// bodies, mention text or other user fields are persisted, only ids and notices.
export async function scanMentions({tracking,tasks,user,now,request,maxCalls=20,perTask=4}) {
  const assigned=Object.values(tasks||{}).filter(t=>id(t.id)===t.id).sort((a,b)=>a.id.localeCompare(b.id));
  const allowed=new Set(assigned.map(t=>t.id));
  for(const key of Object.keys(tracking.tasks))if(!allowed.has(key))delete tracking.tasks[key];
  for(const [key,at] of Object.entries(tracking.seen))if(at<now-WEEK)delete tracking.seen[key];
  const out=[];
  let calls=0, visited=0, errors=0, limited=false;
  if(!assigned.length){tracking.next=0;return {notices:out,calls,errors,limited};}
  while(visited<assigned.length&&calls<maxCalls){
    const t=assigned[tracking.next%assigned.length];tracking.next=(tracking.next+1)%assigned.length;visited++;
    if(!Object.hasOwn(tracking.tasks,t.id))Object.defineProperty(tracking.tasks,t.id,{value:{},writable:true,enumerable:true,configurable:true});
    const entry=tracking.tasks[t.id];
    let used=0;
    try{
      await scanTask({task:t,entry,tracking,user,now,maxCalls:Math.min(perTask,maxCalls-calls),out,
        request:async url=>{used++;return await request(url);}});
    } catch(e){errors++; if(e?.status===429){limited=true;}}
    calls+=used;
    if(limited)break;
  }
  return {notices:out,calls,errors,limited};
}
