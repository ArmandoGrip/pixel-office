import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { newMentionTracker, scanMentions } from './dudu-mentions.mjs';

const home = path.join(os.homedir(), '.pixel-office');
const minute = 60_000;
const day = 24 * 60 * minute;
const clean = (v, max = 180) => String(v ?? '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, max);
const hash = (v) => createHash('sha256').update(String(v)).digest('hex').slice(0, 32);
const date = v => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
const safeId = v => v != null && /^[a-zA-Z0-9_-]{1,80}$/.test(String(v)) ? String(v) : null;
const stamp = (v) => v == null ? '—' : new Date(v).toLocaleString('ru-RU', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });
const initial = () => ({ version: 1, scope: null, baseline: null, notices: [], sent: {} });
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return fallback; throw e; }
}
function atomicWrite(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
async function requestJson(url, init = {}, fetcher = fetch) {
  const res = await fetcher(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) });
  if (!res.ok) { const e=new Error('HTTP ' + res.status); e.status=res.status; throw e; }
  return await res.json();
}
export function normalizeTask(task) {
  const id = safeId(task.id);
  if (!id) return null;
  return { id, title: clean(task.name) || 'Без названия', status: clean(task.status?.status),
    due: date(task.due_date), priority: clean(task.priority?.priority),
    created: date(task.date_created) };
}
function notice(type, id, title, detail, now, taskId = null, start = null) {
  return { id: hash(id), type, title: clean(title), detail: clean(detail, 280), at: now,
    taskId: safeId(taskId), start };
}
// Initial successful scan establishes a baseline without flooding existing tasks.
export function diffTasks(before, current, now, checkedAt) {
  if (before == null) return [];
  const out = [];
  for (const t of Object.values(current)) {
    const old = Object.hasOwn(before, t.id) ? before[t.id] : null;
    if (!old) {
      const isNew = t.created != null && t.created > checkedAt;
      out.push(notice('task_new', 'new:' + t.id + ':' + now, t.title,
        (isNew ? 'Новая задача на вас' : 'Задача назначена вам') + (t.status ? ' · ' + t.status : ''), now, t.id));
      continue;
    }
    const parts = [];
    if (t.status !== old.status) parts.push((old.status || '—') + ' → ' + (t.status || '—'));
    if (t.title !== old.title) parts.push('Название изменено');
    if (t.due !== old.due) parts.push('Срок: ' + stamp(old.due) + ' → ' + stamp(t.due));
    if (t.priority !== old.priority) parts.push('Приоритет: ' + (old.priority || '—') + ' → ' + (t.priority || '—'));
    if (parts.length) out.push(notice('task_change', 'change:' + t.id + ':' + now,
      t.title, parts.join(' · '), now, t.id));
  }
  return out;
}
export function dueReminders(events, sent, now) {
  const result = [];
  for (const e of events) {
    if (e.status === 'cancelled' || !e.start?.dateTime || ['outOfOffice','workingLocation','focusTime','birthday'].includes(e.eventType)) continue;
    if (e.attendees?.some(a => a.self && a.responseStatus === 'declined')) continue;
    const start = Date.parse(e.start.dateTime), remaining = start - now;
    if (!Number.isFinite(start) || remaining < 0 || remaining > 15 * minute || !e.id) continue;
    const window = remaining <= 5 * minute ? 5 : 15;
    const key = hash('calendar:' + e.id + ':' + start + ':' + window);
    if (sent[key]) continue;
    // On reconnect within five minutes, don't also send the obsolete 15-minute alert.
    sent[key] = start;
    if (window === 5) sent[hash('calendar:' + e.id + ':' + start + ':15')] = start;
    const title = e.visibility === 'private' ? 'Личное событие' : clean(e.summary) || 'Встреча';
    const mins = Math.ceil(remaining / minute);
    result.push({ ...notice('calendar', key, title, mins === 0 ? 'Начинается сейчас' : 'Начало через ' + mins + ' мин.', now, null, start), id: key });
  }
  return result;
}
export async function fetchTasks(c, fetcher = fetch) {
  const headers = { Authorization: c.token };
  const host = 'https://api.clickup.com/api/v2';
  let user = safeId(c.userId);
  if (!user) user = safeId((await requestJson(host + '/user', { headers }, fetcher)).user?.id);
  if (!user || !safeId(c.teamId)) throw new Error('invalid task scope');
  const current = Object.create(null);
  for (let page = 0; page < 200; page++) {
    const params = new URLSearchParams({ page: String(page), include_closed: 'true', subtasks: 'true' });
    params.append('assignees[]', user);
    const data = await requestJson(host + '/team/' + c.teamId + '/task?' + params, { headers }, fetcher);
    if (!Array.isArray(data.tasks)) throw new Error('invalid tasks response');
    for (const task of data.tasks) {
      if (!task.assignees?.some(a => String(a.id) === user)) continue;
      const t = normalizeTask(task); if (t) current[t.id] = t;
    }
    if (data.last_page === true || data.tasks.length === 0 || (data.last_page == null && data.tasks.length < 100)) return { user, current };
  }
  throw new Error('task pagination incomplete');
}
export function createGoogleReader(cfg, fetcher = fetch) {
  let access, expires = 0;
  let refresh = cfg.refreshToken;
  return async (now) => {
    if (!access || Date.now() >= expires - minute) {
      const body = new URLSearchParams({ client_id: cfg.clientId, client_secret: cfg.clientSecret,
        refresh_token: refresh, grant_type: 'refresh_token' });
      const data = await requestJson('https://oauth2.googleapis.com/token', { method: 'POST', body }, fetcher);
      if (typeof data.access_token !== 'string') throw new Error('no access token');
      access = data.access_token; expires = Date.now() + Number(data.expires_in || 3600) * 1000;
      if (data.refresh_token) refresh = data.refresh_token;
    }
    const events = [];
    let pageToken;
    const calendar = encodeURIComponent(cfg.calendarId || 'primary');
    for (let i = 0; i < 50; i++) {
      const q = new URLSearchParams({ timeMin: new Date(now - 5 * minute).toISOString(),
        timeMax: new Date(now + day).toISOString(), singleEvents: 'true', showDeleted: 'false',
        maxResults: '250', fields: 'nextPageToken,items(id,summary,start,status,visibility,eventType,attendees(self,responseStatus))' });
      if (pageToken) q.set('pageToken', pageToken);
      const data = await requestJson('https://www.googleapis.com/calendar/v3/calendars/' + calendar + '/events?' + q,
        { headers: { Authorization: 'Bearer ' + access } }, fetcher);
      if (!Array.isArray(data.items)) throw new Error('invalid calendar response');
      events.push(...data.items); pageToken = data.nextPageToken;
      if (!pageToken) return events;
    }
    throw new Error('calendar pagination incomplete');
  };
}

export function createDudu({ enabled = false, demo = false, configFile = process.env.DUDU_CONFIG || path.join(home, 'dudu-config.json'),
  stateFile = process.env.DUDU_STATE || path.join(home, 'dudu-state.json'), clock = Date.now, fetcher = fetch } = {}) {
  const active = enabled || demo;
  let cfg = {}, state = initial(), configError = false, storageError = false;
  const health = { clickup: { state: 'not_configured' }, mentions: { state:'not_configured' }, calendar: { state: 'not_configured' } };
  let clickBusy = false, mentionBusy = false, googleBusy = false, timer;
  const activation=clock();
  if (enabled && !demo) {
    try {
      cfg = readJson(configFile, {}) || {};
      state = readJson(stateFile, initial());
      if (state.version !== 1 || !Array.isArray(state.notices) || !state.sent) throw new Error('invalid state');
    } catch { state = initial(); configError = true; }
  }
  const clickup = { ...cfg.clickup };
  let google = cfg.google;
  try {
    if (google?.credentialsFile) google = { ...google, ...readJson(path.resolve(path.dirname(configFile), google.credentialsFile), {}) };
  } catch { health.calendar = { state: 'error' }; google = undefined; }
  const hasClick = Boolean(enabled && clickup.teamId && clickup.token);
  const hasGoogle = Boolean(enabled && google?.clientId && google.clientSecret && google.refreshToken);
  if (hasClick) { health.clickup.state = 'waiting'; health.mentions.state='waiting'; }
  if (hasGoogle) health.calendar.state = 'waiting';
  const googleReader = hasGoogle ? createGoogleReader(google, fetcher) : null;
  if (demo) {
    const now = clock();
    health.clickup = { state: 'demo' }; health.mentions = { state:'demo' }; health.calendar = { state: 'demo' };
    state.notices = [
      notice('calendar', 'demo1', 'Демонстрационная встреча', 'Начало через 15 мин.', now, null, now + 15 * minute),
      notice('task_change', 'demo2', 'Демонстрационная задача', 'Working On → Testing', now),
      notice('task_new', 'demo3', 'Новая демонстрационная задача', 'Назначено вам', now),
      notice('task_mention','demo4','Упоминание в демо-задаче','Вас упомянул(а): Коллега',now),
    ];
  }
  function add(items) {
    state.notices = [...items, ...state.notices].filter(n => n.at > clock() - 7 * day).sort((a,b)=>b.at-a.at).slice(0,100);
  }
  function save() {
    try { atomicWrite(stateFile, state); storageError = false; }
    catch { storageError = true; }
  }
  let lastTasks = 0, lastMentions = 0, retryMentions = 0;
  async function scanAssignedMentions() {
    const now=clock();
    if (!hasClick || health.clickup.state!=='ok' || !state.baseline || mentionBusy ||
        (lastMentions && now-lastMentions<30_000) || now<retryMentions) return;
    mentionBusy=true;lastMentions=now;
    try {
      if (!state.mentions || state.mentions.scope!==state.scope)
        state.mentions=newMentionTracker(state.scope,activation);
      const user=state.scope.split(':')[1];
      const result=await scanMentions({tracking:state.mentions,tasks:state.baseline,user,now,
        request:tail=>requestJson('https://api.clickup.com/api/v2'+tail,{headers:{Authorization:clickup.token}},fetcher)});
      add(result.notices);
      if(result.limited) retryMentions=clock()+60_000;
      health.mentions={state:result.errors?'error':'ok',checkedAt:clock()};
      save();
    } catch {health.mentions={...health.mentions,state:'error'};}
    finally {mentionBusy=false;}
  }
  async function poll() {
    if (!enabled || demo || configError) return;
    const now = clock();
    // Independent workers: a slow ClickUp scan must not delay a calendar reminder.
    const work = [];
    if (hasClick && !clickBusy && (!lastTasks || now - lastTasks >= 60_000)) {
      lastTasks = now; clickBusy = true;
      work.push((async () => {
        try {
          const { user, current } = await fetchTasks(clickup, fetcher);
          const scope = String(clickup.teamId) + ':' + user;
          const previous = state.scope === scope ? state.baseline : null;
          if (state.scope !== scope) state.notices = state.notices.filter(n => n.type === 'calendar');
          add(diffTasks(previous, current, now, state.checkedAt ?? now));
          state.scope = scope; state.baseline = current; state.checkedAt = now;
          health.clickup = { state: 'ok', checkedAt: clock() };
          save();
        } catch { health.clickup = { ...health.clickup, state: 'error' }; }
        finally { clickBusy = false; }
        await scanAssignedMentions();
      })());
    }
    else if (hasClick) work.push(scanAssignedMentions());
    if (hasGoogle && !googleBusy) {
      googleBusy = true;
      work.push((async () => {
        try {
          const events = await googleReader(now);
          const checked = clock();
          for (const [k,v] of Object.entries(state.sent)) if (v < checked - 7 * day) delete state.sent[k];
          add(dueReminders(events, state.sent, checked));
          health.calendar = { state: 'ok', checkedAt: checked };
          save();
        } catch { health.calendar = { ...health.calendar, state: 'error' }; }
        finally { googleBusy = false; }
      })());
    }
    await Promise.all(work);
  }
  return {
    active,
    start() { if (enabled && !demo) { void poll(); timer = setInterval(poll, 30_000); timer.unref(); } },
    stop() { clearInterval(timer); },
    poll,
    snapshot() { return { enabled: active, demo, configError, storageError, sources: health, notices: active ? state.notices : [] }; },
    handle(req,res) {
      if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify(this.snapshot()));
    }
  };
}
