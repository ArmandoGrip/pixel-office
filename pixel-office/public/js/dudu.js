(() => {
  const panel = document.getElementById('dudu-panel');
  if (!panel) return;
  const toggle = document.getElementById('dudu-toggle'), count = document.getElementById('dudu-count');
  const dialog = document.getElementById('dudu-dialog'), list = document.getElementById('dudu-list');
  const health = document.getElementById('dudu-health'), bubble = document.getElementById('dudu-bubble');
  const readAll = document.getElementById('dudu-read');
  const off = document.getElementById('dudu-off'), foot = document.getElementById('dudu-foot');
  let current = null, read = new Set();
  try { read = new Set(JSON.parse(localStorage.getItem('pixel-office-dudu-read-v1') || '[]')); } catch {}
  const labels = { ok:'Подключено', waiting:'Подключение…', not_configured:'Не настроено', error:'Ошибка чтения', demo:'Демо' };
  const names = { clickup:'ClickUp', mentions:'Упоминания ClickUp', calendar:'Google Calendar' };
  const time = t => new Date(t).toLocaleString('ru-RU', {day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
  // Without the flag nothing is read, but Dudu stays in sight and says how to wake him up.
  function setOff(isOff) {
    panel.classList.toggle('dudu-asleep', isOff);
    count.hidden = health.hidden = list.hidden = foot.hidden = isOff;
    off.hidden = !isOff;
  }
  function render() {
    if (!current) return;
    setOff(!current.enabled);
    if (!current.enabled) {
      panel.classList.remove('dudu-unread');
      bubble.textContent = 'Выключен. Как включить?';
      return;
    }
    const unread = current.notices.filter(n=>!read.has(n.id));
    count.textContent = unread.length ? String(unread.length) : '0';
    panel.classList.toggle('dudu-unread',unread.length > 0);
    bubble.textContent = unread.length ? (unread[0].type === 'calendar' ? '⌚ ' : '🔔 ') + unread[0].title + ' · ' + unread[0].detail :
      Object.values(current.sources).some(s=>s.state === 'ok' || s.state === 'demo') ? 'Нет новых уведомлений' : 'Настройте источники';
    health.textContent = Object.entries(current.sources).map(([k,s])=>names[k]+': '+(labels[s.state] || 'Нет данных')+(s.checkedAt ? ' · '+time(s.checkedAt) : '')).join(' | ') +
      (current.configError ? ' | Ошибка файла настроек' : '')+(current.storageError ? ' | Ошибка сохранения' : '');
    list.replaceChildren();
    for (const n of current.notices) {
      const row=document.createElement('article');
      row.className='dudu-item'+(!read.has(n.id)?' dudu-new':'');
      const header=document.createElement('strong'); header.textContent=(n.type==='calendar'?'⌚ ':n.type==='task_new'?'＋ ':n.type==='task_mention'?'@ ':'↻ ')+n.title;
      const body=document.createElement('div'); body.textContent=n.detail+(n.start ? ' · '+time(n.start):'');
      const footer=document.createElement('small'); footer.textContent=time(n.at); row.append(header,body,footer);
      if (n.taskId && /^[a-zA-Z0-9_-]{1,80}$/.test(n.taskId)) {
        const a=document.createElement('a'); a.href='https://app.clickup.com/t/'+encodeURIComponent(n.taskId);
        if(n.commentId && /^[a-zA-Z0-9_-]{1,80}$/.test(n.commentId)){a.href+='?comment='+encodeURIComponent(n.commentId);a.textContent='Открыть комментарий';}else a.textContent='Открыть задачу';a.target='_blank';a.rel='noopener noreferrer';row.append(a);
      }
      list.append(row);
    }
    if (!current.notices.length) { const empty=document.createElement('p');empty.textContent='Уведомлений пока нет.';list.append(empty); }
  }
  async function poll() {
    try {
      const r=await fetch('/api/dudu/state',{cache:'no-store'});
      // 404: the page is already new, but the server was started before the update
      if (r.status === 401) { location.reload(); return; }
      if (!r.ok && r.status !== 404) throw new Error();
      current=r.ok ? await r.json() : { enabled:false };render();
    } catch { bubble.textContent='Нет связи с сервером'; }
    panel.hidden=false;
  }
  toggle.addEventListener('click',()=>{ render(); if(!dialog.open) dialog.showModal(); });
  document.getElementById('dudu-close').addEventListener('click',()=>dialog.close());
  readAll.addEventListener('click',()=>{ if (!current) return;
    for(const n of current.notices)read.add(n.id);
    try { localStorage.setItem('pixel-office-dudu-read-v1',JSON.stringify([...read].slice(-300))); } catch {}
    render();
  });
  void poll();setInterval(poll,5000);
})();
