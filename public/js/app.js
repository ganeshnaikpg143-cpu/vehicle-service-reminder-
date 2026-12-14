'use strict';
const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const state = { vehicles: [], reminders: [], filter: 'all', loaded: false, online: false };
const storage = { get(key, fallback = null) { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } }, set(key, value) { try { localStorage.setItem(key, value); } catch {} } };
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number = value => Number(value).toLocaleString('en-IN');
const fmtDate = value => new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const getVehicle = id => state.vehicles.find(vehicle => vehicle.id === Number(id));
const due = r => r.status === 'active' && ((r.due_at && new Date(r.due_at).getTime() <= Date.now()) || (r.due_km !== null && (getVehicle(r.vehicle_id)?.odometer ?? -1) >= r.due_km));
const category = r => r.status !== 'active' ? r.status : due(r) ? 'due' : 'upcoming';
const statusName = { due: 'Due now', upcoming: 'Upcoming', paused: 'Paused', completed: 'Completed' };
let toastTimer, pendingRefresh, audio, installPrompt, registration, pushEnabled = false;
let alarmEnabled = storage.get('servicetrack-alarm') === 'true';
let alarmed = new Set();
function toast(message) { const el = $('#toast'); el.textContent = message; el.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => el.hidden = true, 3500); }
async function api(path, method = 'GET', body) {
  const res = await fetch('/api' + path, { method, ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  if (!res.ok) { const data = await res.json().catch(() => ({})); throw new Error(data.error || `Request failed (${res.status})`); }
  return res.status === 204 ? null : res.json();
}
function connection(message) { const el = $('#connection'); el.hidden = !message; el.textContent = message || ''; }
async function refresh(force = false) {
  if (pendingRefresh) { await pendingRefresh; if (force !== true) return; }
  pendingRefresh = (async () => {
    try { const data = await api('/dashboard'); Object.assign(state, data, { loaded: true, online: true }); connection(''); render(); checkAlarm(); }
    catch (err) { state.online = false; connection('Server unavailable. ' + (state.loaded ? 'Showing the last loaded data. ' : '') + 'Reconnect to manage vehicles.'); }
  })();
  try { await pendingRefresh; } finally { pendingRefresh = null; }
}
function showView(view) {
  if (!['today','vehicles','history','settings'].includes(view)) return;
  $$('.view').forEach(el => el.hidden = el.id !== `view-${view}`);
  $$('.nav-btn').forEach(btn => { const active = btn.dataset.view === view; btn.classList.toggle('active', active); if (active) btn.setAttribute('aria-current','page'); else btn.removeAttribute('aria-current'); });
  window.scrollTo(0, 0);
}
function empty(title, description, action, label) { return `<div class="empty"><h3>${escape(title)}</h3><p class="muted">${escape(description)}</p>${action ? `<button class="primary" data-action="${action}">${escape(label)}</button>` : ''}</div>`; }
function reminderCard(r) {
  const v = getVehicle(r.vehicle_id), cat = category(r);
  const details = r.status === 'completed' ? [`Completed ${fmtDate(r.completed_at)}`, `${number(r.completed_km)} km`] : [r.due_at ? fmtDate(r.due_at) : '', r.due_km !== null ? `${number(r.due_km)} km target` : '', r.repeat_days ? `Every ${r.repeat_days} days` : '', r.repeat_km ? `Every ${number(r.repeat_km)} km` : ''].filter(Boolean);
  const remaining = r.due_km !== null && v && r.status !== 'completed' ? `<span>${v.odometer >= r.due_km ? 'Mileage reached' : `${number(r.due_km - v.odometer)} km remaining`}</span>` : '';
  const actions = r.status === 'completed' ? '' : `<div class="card-actions"><button class="primary" data-action="complete" data-id="${r.id}">Mark serviced</button><button class="secondary" data-action="edit-reminder" data-id="${r.id}">Edit</button><button class="secondary" data-action="status" data-id="${r.id}">${r.status === 'paused' ? 'Resume' : 'Pause'}</button><button class="danger-btn" data-action="delete-reminder" data-id="${r.id}">Delete</button></div>`;
  return `<article class="reminder-card"><div class="card-head"><div class="card-title"><span class="service-icon" aria-hidden="true">${cat === 'completed' ? '✓' : '↻'}</span><div><h3>${escape(r.title)}</h3><p class="muted">${escape(v?.name || 'Vehicle')} · ${escape(v?.registration || '')}</p></div></div><span class="chip ${cat}">${statusName[cat]}</span></div><div class="details">${details.map(item => `<span>${escape(item)}</span>`).join('')}${remaining}</div>${r.notes ? `<p class="notes">${escape(r.notes)}</p>` : ''}${actions}</article>`;
}
function vehicleCard(v) {
  const count = state.reminders.filter(r => r.vehicle_id === v.id && due(r)).length;
  return `<article class="vehicle-card"><div class="card-head"><div class="card-title"><span class="service-icon" aria-hidden="true">▣</span><div><h3>${escape(v.name)}</h3><p class="muted">${escape(v.registration)} · ${escape(v.type)}</p></div></div><span class="chip ${count ? 'due' : ''}">${count ? `${count} due` : 'Tracked'}</span></div><div class="odometer">${number(v.odometer)} <small>km driven</small></div><div class="card-actions"><button class="primary" data-action="edit-vehicle" data-id="${v.id}">Update odometer / edit</button><button class="secondary" data-action="add-reminder" data-id="${v.id}">Add service</button><button class="danger-btn" data-action="delete-vehicle" data-id="${v.id}">Delete</button></div></article>`;
}
function render() {
  const all = state.reminders, active = all.filter(r => r.status !== 'completed'), completed = all.filter(r => r.status === 'completed').sort((a,b) => b.completed_at.localeCompare(a.completed_at));
  const dueCount = active.filter(due).length, upcoming = active.filter(r => category(r) === 'upcoming').length;
  const progress = all.length ? Math.round(completed.length / all.length * 100) : 0;
  $('#today-date').textContent = new Date().toLocaleDateString('en-IN', { weekday:'long',day:'numeric',month:'long' }).toUpperCase();
  $('#due-count').textContent = dueCount; $('#upcoming-count').textContent = upcoming;
  $('#progress-percent').textContent = `${progress}%`; $('#progress-ring').style.setProperty('--progress', `${progress}%`); $('#progress-ring').setAttribute('aria-label', `${progress}% of all logged reminders completed`);
  $('#hero-title').textContent = !state.vehicles.length ? 'Your garage at a glance' : dueCount ? `${dueCount} service${dueCount === 1 ? '' : 's'} due` : 'You’re road ready';
  $('#hero-subtitle').textContent = !state.vehicles.length ? 'Add a vehicle to start tracking its service needs.' : `${state.vehicles.length} vehicle${state.vehicles.length === 1 ? '' : 's'} tracked · ${completed.length} completed services`;
  const order = { due: 0, upcoming: 1, paused: 2 };
  const filtered = active.filter(r => state.filter === 'all' || category(r) === state.filter).sort((a,b) => order[category(a)] - order[category(b)] || (a.due_at || '9999').localeCompare(b.due_at || '9999'));
  $('#reminder-list').innerHTML = filtered.length ? filtered.map(reminderCard).join('') : !state.vehicles.length ? empty('Your first vehicle awaits','Add your car or bike before scheduling a service.','add-vehicle','Add vehicle') : empty('No reminders here','Schedule a service or choose a different filter.','add-reminder','Add service');
  $('#vehicle-list').innerHTML = state.vehicles.length ? state.vehicles.map(vehicleCard).join('') : empty('Your garage is empty','Add a vehicle to begin.','add-vehicle','Add vehicle');
  $('#history-total').textContent = completed.length;
  const now = new Date(); const monthKey = d => `${d.getFullYear()}-${d.getMonth()}`;
  $('#history-month').textContent = completed.filter(r => monthKey(new Date(r.completed_at)) === monthKey(now)).length;
  $('#history-vehicles').textContent = new Set(completed.map(r => r.vehicle_id)).size;
  const months = Array.from({ length: 6 }, (_, i) => { const d = new Date(now.getFullYear(),now.getMonth()-5+i,1); return { label: d.toLocaleDateString('en-IN',{month:'short'}), count: completed.filter(r => monthKey(new Date(r.completed_at)) === monthKey(d)).length }; });
  const max = Math.max(1, ...months.map(m => m.count));
  $('#history-chart').innerHTML = months.map(m => `<div class="bar-group"><span class="bar-value">${m.count}</span><div class="bar" style="height:${m.count / max * 75}%"></div><span class="bar-label">${escape(m.label)}</span></div>`).join('');
  $('#history-chart').setAttribute('aria-label', months.map(m => `${m.label}: ${m.count}`).join(', '));
  $('#history-list').innerHTML = completed.length ? completed.map(reminderCard).join('') : empty('No completed services','Mark a service as completed to start your history.');
}
function openVehicle(id) {
  const form = $('#vehicle-form'), v = getVehicle(id); form.reset(); form.querySelector('.form-error').textContent = '';
  $('#vehicle-dialog-title').textContent = v ? 'Edit vehicle' : 'Add vehicle';
  if (v) for (const key of ['id','name','registration','type','odometer']) form.elements[key].value = v[key];
  $('#vehicle-dialog').showModal();
}
function localDate(value) { if (!value) return ''; const d = new Date(value); return new Date(d.getTime() - d.getTimezoneOffset()*60000).toISOString().slice(0,16); }
function openReminder(id, vehicleId) {
  if (!state.vehicles.length) { toast('Add a vehicle first.'); openVehicle(); return; }
  const r = state.reminders.find(item => item.id === Number(id)), form = $('#reminder-form');
  form.reset(); form.querySelector('.form-error').textContent = ''; $('#reminder-dialog-title').textContent = r ? 'Edit service' : 'Add service';
  form.elements.vehicle_id.innerHTML = state.vehicles.map(v => `<option value="${v.id}">${escape(v.name)} · ${escape(v.registration)}</option>`).join('');
  if (r) { for (const key of ['id','vehicle_id','title','due_km','repeat_days','repeat_km','notes']) form.elements[key].value = r[key] ?? ''; form.elements.due_at.value = localDate(r.due_at); }
  else if (vehicleId) form.elements.vehicle_id.value = vehicleId;
  $('#reminder-dialog').showModal();
}
async function submit(event, kind) {
  event.preventDefault(); const form = event.currentTarget, data = Object.fromEntries(new FormData(form)), id = data.id; delete data.id;
  const button = form.querySelector('[type=submit]'), error = form.querySelector('.form-error'); button.disabled = true; error.textContent = '';
  try {
    if (kind === 'reminders' && data.due_at) data.due_at = new Date(data.due_at).toISOString();
    await api(`/${kind}${id ? '/'+id : ''}`, id ? 'PUT' : 'POST', data);
    form.closest('dialog').close(); toast('Saved successfully.'); await refresh(true);
  } catch (err) { error.textContent = err.message; } finally { button.disabled = false; }
}
$('#vehicle-form').addEventListener('submit', e => submit(e,'vehicles'));
$('#reminder-form').addEventListener('submit', e => submit(e,'reminders'));
async function action(name, id) {
  if (name === 'add-vehicle' || name === 'edit-vehicle') return openVehicle(id);
  if (name === 'add-reminder') return openReminder(null,id);
  if (name === 'edit-reminder') return openReminder(id);
  if (name === 'delete-vehicle') { if (!confirm('Delete this vehicle and all its service reminders and history?')) return; await api(`/vehicles/${id}`,'DELETE'); }
  else if (name === 'delete-reminder') { if (!confirm('Delete this service reminder?')) return; await api(`/reminders/${id}`,'DELETE'); }
  else if (name === 'complete') { const result = await api(`/reminders/${id}/complete`,'POST'); toast(result.next ? 'Service completed. Next reminder scheduled.' : 'Service completed.'); await refresh(true); return; }
  else if (name === 'status') { const r = state.reminders.find(r => r.id === Number(id)); if (!r) return; await api(`/reminders/${id}/status`,'PATCH',{status:r.status === 'paused' ? 'active' : 'paused'}); }
  else return;
  toast('Updated successfully.'); await refresh(true);
}
document.addEventListener('click', async event => {
  const btn = event.target.closest('button'); if (!btn) return;
  if (btn.dataset.view) showView(btn.dataset.view);
  if (btn.dataset.close) document.getElementById(btn.dataset.close).close();
  if (btn.dataset.filter) { state.filter = btn.dataset.filter; $$('.filter').forEach(b => { b.classList.toggle('active', b === btn); b.setAttribute('aria-pressed', String(b === btn)); }); render(); }
  if (btn.dataset.action) { btn.disabled = true; try { await action(btn.dataset.action, btn.dataset.id); } catch (err) { toast(err.message); } finally { btn.disabled = false; } }
});
function setTheme(theme) { document.documentElement.dataset.theme = theme; storage.set('servicetrack-theme',theme); $('meta[name=theme-color]').content = theme === 'dark' ? '#111722' : '#f4f6fa'; }
function toggleTheme() { setTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark'); }
setTheme(storage.get('servicetrack-theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
$('#theme-toggle').onclick = toggleTheme; $('#settings-theme').onclick = toggleTheme;
function updatePushUI() { $('#settings-push').textContent = pushEnabled ? 'Disable' : 'Enable'; $('#push-toggle').textContent = pushEnabled ? '●' : '♧'; $('#push-toggle').setAttribute('aria-label', pushEnabled ? 'Disable notifications' : 'Enable notifications'); $('#push-status').textContent = pushEnabled ? 'Notifications are enabled on this device.' : 'Enable on a supported browser. HTTPS or localhost is required.'; }
function decodeKey(key) { const s = atob(key.replace(/-/g,'+').replace(/_/g,'/') + '='.repeat((4-key.length%4)%4)); return Uint8Array.from(s,c=>c.charCodeAt(0)); }
async function togglePush() {
  try {
    if (!registration || !('PushManager' in window) || !('Notification' in window)) throw new Error('Push is unavailable in this browser or connection.');
    let sub = await registration.pushManager.getSubscription();
    if (pushEnabled && sub) { await api('/push/subscribe','DELETE',{endpoint:sub.endpoint}); await sub.unsubscribe(); pushEnabled = false; }
    else { if (await Notification.requestPermission() !== 'granted') throw new Error('Notification permission was not granted.'); const { publicKey } = await api('/push/key'); sub = sub || await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decodeKey(publicKey)}); await api('/push/subscribe','POST',sub.toJSON()); pushEnabled = true; }
    updatePushUI(); toast(pushEnabled ? 'Notifications enabled.' : 'Notifications disabled.');
  } catch (err) { toast(err.message); }
}
$('#push-toggle').onclick = togglePush; $('#settings-push').onclick = togglePush;
async function setupPWA() {
  if (!('serviceWorker' in navigator)) return;
  try { await navigator.serviceWorker.register('/sw.js'); registration = await navigator.serviceWorker.ready; const sub = await registration.pushManager?.getSubscription(); if (sub && 'Notification' in window && Notification.permission === 'granted') { await api('/push/subscribe','POST',sub.toJSON()); pushEnabled = true; } updatePushUI(); } catch (err) { console.warn('PWA setup:',err.message); }
}
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installPrompt = e; });
$('#install-button').onclick = async () => { if (installPrompt) { await installPrompt.prompt(); installPrompt = null; } else toast('Use your browser menu → Install app / Add to Home Screen.'); };
function beep() { if (!audio || audio.state !== 'running') return; const osc = audio.createOscillator(), gain = audio.createGain(); osc.type = 'sine'; osc.frequency.value = 740; gain.gain.setValueAtTime(.12,audio.currentTime); gain.gain.exponentialRampToValueAtTime(.001,audio.currentTime+.8); osc.connect(gain); gain.connect(audio.destination); osc.start(); osc.stop(audio.currentTime+.8); }
function checkAlarm() {
  const ids = new Set(state.reminders.filter(due).map(r=>r.id));
  alarmed = new Set([...alarmed].filter(id=>ids.has(id)));
  if (!alarmEnabled || !audio || audio.state !== 'running') return;
  if ([...ids].some(id=>!alarmed.has(id))) { beep(); toast('A vehicle service is due.'); for (const id of ids) alarmed.add(id); }
}
async function enableAudio() { const Audio = window.AudioContext || window.webkitAudioContext; if (!Audio) throw new Error('Audio is unavailable.'); audio ||= new Audio(); await audio.resume(); }
function updateAlarm() { $('#alarm-toggle').textContent = alarmEnabled ? 'Disable' : 'Enable'; }
$('#alarm-toggle').onclick = async () => { try { if (!alarmEnabled) await enableAudio(); alarmEnabled = !alarmEnabled; storage.set('servicetrack-alarm',String(alarmEnabled)); updateAlarm(); if (alarmEnabled) checkAlarm(); } catch(err) { toast(err.message); } };
document.addEventListener('click', () => { if (alarmEnabled && (!audio || audio.state !== 'running')) enableAudio().then(checkAlarm).catch(()=>{}); });
updateAlarm(); updatePushUI(); render(); void refresh(); void setupPWA(); setInterval(refresh, 15000); window.addEventListener('online',refresh); document.addEventListener('visibilitychange',()=>{if (!document.hidden) void refresh();});
