/* Gym Log v0.4 - offline workout log. All data stays on this device (IndexedDB). */
{
'use strict';
const VERSION = '0.4.0';
const F = 2.205;                       // Atman's kg -> lbs factor
const BOTH_GYMS_FROM = '2024-08-01';
const GYM_COLORS = { MG: 'var(--mg)', Bay: 'var(--bay)' };
const EXTRA_COLORS = ['#a78bfa', '#f472b6', '#facc15', '#60a5fa', '#fb7185'];

const $ = (s, r = document) => r.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const round = (n, dp = 2) => Math.round(n * 10 ** dp) / 10 ** dp;
const pad2 = n => String(n).padStart(2, '0');
const dkey = iso => { const x = new Date(iso); return `${x.getFullYear()}-${pad2(x.getMonth() + 1)}-${pad2(x.getDate())}`; };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = iso => { const x = new Date(iso); return `${x.getDate()} ${MONTHS[x.getMonth()]} ${x.getFullYear()}`; };
const fmtTime = iso => { const x = new Date(iso); return `${pad2(x.getHours())}:${pad2(x.getMinutes())}`; };
const mmss = s => (s == null || s === '') ? '' : `${Math.floor(s / 60)}:${pad2(Math.round(s % 60))}`;

/* ---------------- storage (IndexedDB, falls back to memory) ---------------- */
const store = {
  db: null, mem: {},
  open() {
    return new Promise(res => {
      try {
        const rq = indexedDB.open('gymlog', 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore('kv');
        rq.onsuccess = () => { this.db = rq.result; res(true); };
        rq.onerror = rq.onblocked = () => res(false);
      } catch (e) { res(false); }
    });
  },
  get(k) {
    if (!this.db) return Promise.resolve(this.mem[k]);
    return new Promise(res => {
      try { const rq = this.db.transaction('kv').objectStore('kv').get(k); rq.onsuccess = () => res(rq.result); rq.onerror = () => res(undefined); }
      catch (e) { res(undefined); }
    });
  },
  set(k, v) {
    if (!this.db) { this.mem[k] = v; return Promise.resolve(false); }
    return new Promise(res => {
      try { const tx = this.db.transaction('kv', 'readwrite'); tx.objectStore('kv').put(v, k); tx.oncomplete = () => res(true); tx.onerror = tx.onabort = () => res(false); }
      catch (e) { res(false); }
    });
  }
};

/* ---------------- state ---------------- */
let S = null;          // the whole dataset
let EX = new Map();    // exerciseId -> exercise
let saveTimer = null, saveOk = true;
const ui = { tab: 'today', view: null, month: null, day: null, wid: null, exId: null, hGym: 'all', hTags: [], hNone: false, exQ: '', from: null };

function blankState() {
  return { app: 'gymlog', schema: 1, exportedAt: null, source: 'new',
    settings: {}, gyms: [{ id: 'MG', name: 'MG' }, { id: 'Bay', name: 'Bay' }], exercises: [], workouts: [], routines: [], meta: {} };
}
function normalize(s) {
  s.settings = Object.assign({ unit: 'kg', factor: F, restSeconds: 90, defaultSets: 2, defaultReps: 8, icloudOnFinish: 'off' }, s.settings || {});
  s.gyms = s.gyms && s.gyms.length ? s.gyms : [{ id: 'MG', name: 'MG' }, { id: 'Bay', name: 'Bay' }];
  s.meta = Object.assign({ lastCopyAt: null, lastCopyHow: null }, s.meta || {});
  s.exercises = s.exercises || []; s.workouts = s.workouts || []; s.routines = s.routines || [];
  mergeTagSpellings(s);
  s.workouts.sort((a, b) => a.start < b.start ? -1 : a.start > b.start ? 1 : 0);
  return s;
}
function reindex() { EX = new Map(S.exercises.map(x => [x.id, x])); }
function save(now = false) {
  clearTimeout(saveTimer);
  const go = async () => { saveOk = await store.set('state', S); renderTop(); };
  if (now) return go();
  saveTimer = setTimeout(go, 300);
}
const gymName = id => (S.gyms.find(g => g.id === id) || {}).name || 'Unassigned';
const gymColor = id => {
  if (!id) return 'var(--dim)';
  if (GYM_COLORS[id]) return GYM_COLORS[id];
  const i = S.gyms.findIndex(g => g.id === id);
  return EXTRA_COLORS[Math.max(0, i - 2) % EXTRA_COLORS.length];
};
const gymTag = id => `<span class="gtag" style="color:${gymColor(id)}">${esc(gymName(id))}</span>`;
const needsGymCheck = w => /disagree|tied/.test(w.gymSource || '');

/* ---------------- units ---------------- */
const unit = () => S.settings.unit;
const trim = n => String(round(n, 2));
function weightOut(x, s) {
  if (x.loadType === 'machine') return s.reading == null ? '' : trim(s.reading);
  if (s.kg == null) return '';
  return unit() === 'kg' ? trim(s.kg) : trim(s.kg * F);
}
function fieldLabel(x, f) {
  if (f === 'reps') return 'Reps';
  if (f === 'weight') return x.loadType === 'machine' ? 'Reading' : (x.assisted ? `Assist ${unit()}` : unit());
  if (f === 'time') return 'Time';
  if (f === 'distance') return 'km';
  return f;
}
function fieldOut(x, s, f) {
  if (f === 'reps') return s.reps == null ? '' : String(s.reps);
  if (f === 'weight') return weightOut(x, s);
  if (f === 'time') return mmss(s.timeSec);
  if (f === 'distance') return s.distanceM == null ? '' : trim(s.distanceM / 1000);
  return '';
}
/* raw editable number (time edited in minutes) */
function fieldRaw(x, s, f) {
  if (f === 'time') return s.timeSec == null ? '' : trim(s.timeSec / 60);
  return fieldOut(x, s, f);
}
function fieldSet(x, s, f, v) {           // v: number in display units, or null
  if (f === 'reps') s.reps = v == null ? null : Math.round(v);
  else if (f === 'weight') {
    if (x.loadType === 'machine') s.reading = v;
    else s.kg = v == null ? null : (unit() === 'kg' ? v : v / F);
  } else if (f === 'time') s.timeSec = v == null ? null : Math.round(v * 60);
  else if (f === 'distance') s.distanceM = v == null ? null : v * 1000;
}
/* column order on screen: weight on the left, then reps/time/distance (Atman's preference) */
const cols = x => [...x.fields.filter(f => f === 'weight'), ...x.fields.filter(f => f !== 'weight')];
const STEP = { reps: 1, weight: 2.5, time: 0.5, distance: 0.1 };
function setLine(x, s) {
  const parts = [];
  for (const f of cols(x)) {
    const v = fieldOut(x, s, f);
    if (v === '') continue;
    if (f === 'weight') parts.push(x.loadType === 'machine' ? v : `${v} ${unit()}`);
    else if (f === 'reps') parts.push(parts.length ? `× ${v}` : `${v} reps`);
    else if (f === 'distance') parts.push(`${v} km`);
    else parts.push(v);
  }
  return parts.join(' ');
}

/* ---------------- queries ---------------- */
function workoutsOn(day) { return S.workouts.filter(w => dkey(w.start) === day); }
function activeWorkout() { for (let i = S.workouts.length - 1; i >= 0; i--) { if (!S.workouts[i].end) return S.workouts[i]; } return null; }
function lastUsedMap() {
  const m = new Map();
  for (const w of S.workouts) for (const e of w.entries) m.set(e.exerciseId, w.start);
  return m;
}
function previousEntry(exId, beforeIso, gym) {      // most recent earlier session of an exercise, same gym first
  let any = null;
  for (let i = S.workouts.length - 1; i >= 0; i--) {
    const w = S.workouts[i];
    if (w.start >= beforeIso) continue;
    const e = w.entries.find(e => e.exerciseId === exId && e.sets.length);
    if (!e) continue;
    if (!gym || w.gym === gym) return { w, e, sameGym: !!gym };
    if (!any) any = { w, e, sameGym: false };
  }
  return any;
}
/* Variations are tags. Stored as one string joined by " + " (e.g. "BB + Rest-pause"), the same format the
   FitNotes import already uses, so v0.1 and old backups read it unchanged. */
const VSEP = ' + ';
const tagsOf = s => (s && s.variation ? s.variation.split(VSEP).map(t => t.trim()).filter(Boolean) : []);
const joinTags = tags => [...new Set(tags.map(t => t.trim()).filter(Boolean))].join(VSEP);
const cleanTag = v => String(v || '').replace(/\+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 30);
/* One spelling per technique. Runs every time data is loaded (phone or restored backup) and on every new tag,
   so old spellings are folded in and cannot come back. Only sets carrying an old spelling are touched. */
const TAG_ALIASES = [[/^rep[\s-]*paused?$/i, 'Rep pause']];
const canonTag = t => { const hit = TAG_ALIASES.find(([re]) => re.test(t)); return hit ? hit[1] : t; };
function mergeTagSpellings(s) {
  for (const w of s.workouts) for (const e of w.entries) for (const st of e.sets) {
    const tags = tagsOf(st);
    if (tags.some(t => canonTag(t) !== t)) st.variation = joinTags(tags.map(canonTag));
  }
}
function tagCounts(exId) {          // exId given: this exercise only; null: every exercise
  const c = new Map();
  for (const w of S.workouts) for (const e of w.entries) if (!exId || e.exerciseId === exId) for (const s of e.sets) for (const t of tagsOf(s)) c.set(t, (c.get(t) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([v]) => v);
}

/* ---------------- header + tabs ---------------- */
/* Workout clock: time since the active workout started. Worked out from the start time on every tick,
   so it stays right after the phone was locked or the app was in the background. */
function elapsed(startIso) {
  const t = Math.max(0, Math.floor((Date.now() - new Date(startIso)) / 1000));
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = t % 60;
  return h ? `${h}:${pad2(m)}:${pad2(sec)}` : `${m}:${pad2(sec)}`;
}
function tickClock() { const el = $('#clock'), a = S && activeWorkout(); if (el && a) el.textContent = elapsed(a.start); }
setInterval(tickClock, 1000);
function backupStatus() {
  const t = S.meta.lastCopyAt;
  if (!t) return { cls: 'bad', text: 'No backup saved from this app yet' };
  const days = (Date.now() - new Date(t)) / 864e5;
  const ago = days < 1 ? `${Math.max(1, Math.round(days * 24))} h ago` : `${Math.round(days)} d ago`;
  return { cls: days > 7 ? 'bad' : days > 2 ? 'warn' : 'ok', text: `Backup saved ${ago} (${S.meta.lastCopyHow || 'file'})` };
}
function renderTop() {
  if (!S) return;
  const titles = { today: 'Today', log: 'Log', exercises: 'Exercises', settings: 'Settings' };
  const st = backupStatus(); const a = activeWorkout();
  $('#top').innerHTML = `<div class="toprow"><h1>${esc(ui.view === 'history' ? (EX.get(ui.exId) || {}).name || 'History' : ui.view === 'workout' && a && a.id === ui.wid ? 'Workout' : titles[ui.tab])}</h1>
    ${a ? `<button class="clock num" data-act="openActive" aria-label="Time since workout started"><b></b><span id="clock">${elapsed(a.start)}</span></button>` : ''}
    <div class="unit" role="group" aria-label="Weight unit">
      <button data-act="unit" data-u="kg" class="${unit() === 'kg' ? 'on' : ''}" aria-pressed="${unit() === 'kg'}">kg</button>
      <button data-act="unit" data-u="lbs" class="${unit() === 'lbs' ? 'on' : ''}" aria-pressed="${unit() === 'lbs'}">lbs</button></div></div>
    <div class="status ${st.cls === 'ok' && saveOk && ui.tab !== 'settings' ? 'quiet' : ''}"><span class="dot ${st.cls}"></span>${esc(st.text)}${saveOk ? '' : ' · <b style="color:var(--bad)">Not saving to this device</b>'}</div>`;
}
const svg = (d, s = 20) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = { left: svg('<path d="M15 5l-7 7 7 7"/>'), right: svg('<path d="M9 5l7 7-7 7"/>', 16), dots: svg('<path d="M5 12h.01M12 12h.01M19 12h.01" stroke-width="3"/>'), back: svg('<path d="M9 5h11v14H9l-6-7zM12.5 9.5l5 5M17.5 9.5l-5 5"/>', 24) };
const ICON = {
  today: '<circle cx="12" cy="13" r="7.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 9v4l2.5 2M9.5 2.8h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
  log: '<rect x="3.5" y="5" width="17" height="15" rx="3" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M3.5 10h17M8 3v4M16 3v4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
  exercises: '<path d="M3 12h18M6 8v8M18 8v8M3.5 10v4M20.5 10v4" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  settings: '<circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M5.5 18.5l2.1-2.1M16.4 7.6l2.1-2.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>'
};
function renderTabs() {
  const labels = { today: activeWorkout() ? 'Workout' : 'Today', log: 'Log', exercises: 'Exercises', settings: 'Settings' };
  $('#tabs').innerHTML = Object.keys(labels).map(t => `<button data-act="tab" data-t="${t}" class="${ui.tab === t && ui.view !== 'history' ? 'on' : ''}" aria-label="${labels[t]}">
    <svg viewBox="0 0 24 24" aria-hidden="true">${ICON[t]}</svg>${labels[t]}</button>`).join('');
}
function render() {
  renderTop(); renderTabs();
  const v = $('#view');
  if (ui.view === 'workout') v.innerHTML = viewWorkout(S.workouts.find(w => w.id === ui.wid));
  else if (ui.view === 'history') { v.innerHTML = viewHistory(); drawChart(); }
  else if (ui.tab === 'today') v.innerHTML = viewToday();
  else if (ui.tab === 'log') v.innerHTML = viewLog();
  else if (ui.tab === 'exercises') v.innerHTML = viewExercises();
  else v.innerHTML = viewSettings();
}

/* ---------------- Today ---------------- */
function viewToday() {
  const a = activeWorkout();
  if (a) { ui.view = 'workout'; ui.wid = a.id; return viewWorkout(a); }
  const last = S.workouts[S.workouts.length - 1];
  const defGym = startGym || (last && last.gym) || 'Bay';
  return `<div class="card"><h3>Start a workout</h3><p class="small muted" style="margin:4px 0 12px">Pick the gym first, so "last time" numbers come from the same equipment.</p>
    <div class="chips" style="margin-bottom:12px">${S.gyms.map(g => `<button class="chip ${g.id === defGym ? 'on' : ''}" data-act="pickStartGym" data-g="${esc(g.id)}">${esc(g.name)}</button>`).join('')}</div>
    <button class="btn pri full" data-act="startWorkout">Start workout</button></div>
    ${last ? `<h2>Last workout</h2>${workoutCard(last)}` : '<div class="empty-state">No workouts yet.</div>'}`;
}
let startGym = null;

/* ---------------- Log ---------------- */
function viewLog() {
  const now = new Date();
  if (!ui.month) { const l = S.workouts[S.workouts.length - 1]; const d = l ? new Date(l.start) : now; ui.month = [d.getFullYear(), d.getMonth()]; ui.day = l ? dkey(l.start) : dkey(now.toISOString()); }
  const [y, m] = ui.month;
  const first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7;                // Monday first
  const byDay = new Map();
  for (const w of S.workouts) { const k = dkey(w.start); if (k.startsWith(`${y}-${pad2(m + 1)}`)) (byDay.get(k) || byDay.set(k, []).get(k)).push(w); }
  const todayK = dkey(now.toISOString());
  let cells = ['M', 'T', 'W', 'T', 'F', 'S', 'S'].map(d => `<div class="wd">${d}</div>`).join('') + '<div></div>'.repeat(lead);
  for (let d = 1; d <= days; d++) {
    const k = `${y}-${pad2(m + 1)}-${pad2(d)}`; const ws = byDay.get(k) || [];
    const dots = ws.map(w => `<b style="background:${gymColor(w.gym)}"></b>`).join('');
    cells += `<button data-act="day" data-d="${k}" class="${ws.length ? 'has' : ''} ${k === ui.day ? 'sel' : ''} ${k === todayK ? 'today' : ''}" aria-label="${d} ${MONTHS[m]}${ws.length ? ', workout' : ''}"><span class="num">${d}</span>${dots ? `<i>${dots}</i>` : ''}</button>`;
  }
  const list = ui.day ? workoutsOn(ui.day) : [];
  const nCheck = S.workouts.filter(needsGymCheck).length;
  return `<div class="card"><div class="row" style="margin-bottom:8px">
      <button class="btn ghost" data-act="month" data-d="-1" aria-label="Previous month">${I.left}</button>
      <div class="grow" style="text-align:center;font-weight:700">${MONTHS[m]} ${y}</div>
      <button class="btn ghost" data-act="month" data-d="1" aria-label="Next month">${I.right}</button></div>
    <div class="cal">${cells}</div>
    <div class="row tiny muted" style="margin-top:10px;gap:14px">${S.gyms.map(g => `<span class="row" style="gap:5px"><span class="dot" style="background:${gymColor(g.id)}"></span>${esc(g.name)}</span>`).join('')}<span class="row" style="gap:5px"><span class="dot"></span>Unassigned</span></div></div>
    ${nCheck ? `<button class="btn full" style="margin-bottom:12px" data-act="checkList">Check gym on ${nCheck} workout${nCheck > 1 ? 's' : ''}</button>` : ''}
    ${ui.day ? `<h2>${fmtDate(ui.day + 'T12:00:00')}</h2>` : ''}
    ${list.length ? list.map(workoutCard).join('') : '<p class="muted small">No workout on this day.</p>'}`;
}
function workoutCard(w) {
  const names = w.entries.map(e => (EX.get(e.exerciseId) || {}).name).filter(Boolean);
  const mins = w.end ? Math.round((new Date(w.end) - new Date(w.start)) / 6e4) : null;
  return `<button class="card" style="display:block;width:100%;text-align:left" data-act="openWorkout" data-id="${esc(w.id)}">
    <div class="row"><h3 class="grow">${esc(w.name || 'Workout')}</h3>${gymTag(w.gym)}</div>
    <div class="small muted" style="margin-top:4px">${fmtDate(w.start)} · ${fmtTime(w.start)}${mins == null ? ' · in progress' : mins >= 0 ? ` · ${mins} min` : ''} · ${names.length} exercise${names.length === 1 ? '' : 's'}</div>
    <div class="small" style="margin-top:6px;color:#c8c8ce">${esc(names.join(', '))}</div></button>`;
}

/* ---------------- Workout ---------------- */
function viewWorkout(w) {
  if (!w) { ui.view = null; return viewToday(); }
  const check = needsGymCheck(w) ? `<div class="banner">Gym was guessed from the weights and the first two exercises disagree. Pick the right gym above, or <button style="text-decoration:underline" data-act="confirmGym">keep ${esc(gymName(w.gym))}</button>.</div>` : '';
  return `<div class="row" style="margin-bottom:10px"><button class="btn ghost" data-act="back" aria-label="Back">${I.left}Back</button><span class="grow"></span>
      <button class="btn ghost" data-act="workoutMenu" aria-label="Workout options">${I.dots}</button></div>
    <div class="card"><input aria-label="Workout name" data-act-input="wname" value="${esc(w.name || 'Workout')}" style="font-weight:700;font-size:18px;background:none;border:0;padding:0">
      <div class="small muted" style="margin:4px 0 10px">${fmtDate(w.start)} · ${fmtTime(w.start)}${w.end ? ` – ${fmtTime(w.end)}` : ' · in progress'}${w.bodyweightKg ? ` · Body weight ${unit() === 'kg' ? trim(w.bodyweightKg) : trim(w.bodyweightKg * F)} ${unit()}` : ''}</div>
      <div class="chips">${S.gyms.map(g => `<button class="chip ${w.gym === g.id ? 'on' : ''}" data-act="setGym" data-g="${esc(g.id)}">${esc(g.name)}</button>`).join('')}<button class="chip" data-act="addGym">+ Gym</button></div></div>
    ${check}
    ${w.entries.map((e, ei) => entryCard(w, e, ei)).join('')}
    <button class="btn full" style="margin-bottom:10px" data-act="addExercise">+ Add exercise</button>
    ${w.end ? '' : `<button class="btn pri full" data-act="finish">Finish workout</button>`}`;
}
function entryCard(w, e, ei) {
  const x = EX.get(e.exerciseId) || { name: 'Unknown exercise', fields: ['reps', 'weight'], loadType: 'weight' };
  const prev = previousEntry(e.exerciseId, w.start, w.gym);
  const hint = prev ? `<div>Last ${prev.sameGym ? 'at' : 'time, at'} ${esc(gymName(prev.w.gym))}, ${fmtDate(prev.w.start)}</div><div class="lsets num">${prev.e.sets.filter(s => !s.warmup).map(s => `<span><b>${esc(setLine(x, s).replace(` ${unit()}`, ''))}</b>${s.variation ? ` ${esc(s.variation)}` : ''}</span>`).join('')}</div>` : 'First time logging this exercise';
  const head = cols(x).map(f => `<th class="n">${esc(fieldLabel(x, f))}</th>`).join('');
  const rows = e.sets.map((s, si) => `<tr class="${s.warmup ? 'warm' : ''}"><td>${s.warmup ? 'W' : e.sets.slice(0, si + 1).filter(t => !t.warmup).length}</td>
      ${cols(x).map(f => { const v = fieldOut(x, s, f); return `<td><button class="cell num ${v === '' ? 'empty' : v.length > 5 ? 'xlong' : v.length > 4 ? 'long' : ''}" data-act="edit" data-e="${ei}" data-s="${si}" data-f="${f}" aria-label="${esc(fieldLabel(x, f))}">${v === '' ? '–' : esc(v)}</button></td>`; }).join('')}
      <td><button class="cell var ${s.variation ? '' : 'empty'}" data-act="variation" data-e="${ei}" data-s="${si}" aria-label="Variation"><span>${esc(s.variation || '–')}</span></button></td>
      <td><button class="tick ${s.done ? 'on' : ''}" data-act="tick" data-e="${ei}" data-s="${si}" aria-label="Done" aria-pressed="${!!s.done}"><svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></button></td></tr>`).join('');
  return `<div class="card"><div class="row"><button class="exname grow" data-act="history" data-x="${esc(e.exerciseId)}"><span>${esc(x.name)}</span>${I.right}</button>
      <button class="btn ghost" data-act="entryMenu" data-e="${ei}" aria-label="Exercise options">${I.dots}</button></div>
    <div class="last">${hint}</div>
    ${e.note ? `<div class="small" style="margin-top:4px;color:#c8c8ce">Note: ${esc(e.note)}</div>` : ''}
    <table class="sets"><thead><tr><th></th>${head}<th>Variation</th><th class="t"></th></tr></thead><tbody>${rows}</tbody></table>
    <button class="btn text full" data-act="addSet" data-e="${ei}">+ Add set</button></div>`;
}
function curW() { return S.workouts.find(w => w.id === ui.wid); }
function newSetsFor(exId, w) {
  const prev = previousEntry(exId, w.start, w.gym);
  if (prev && prev.sameGym) return prev.e.sets.filter(s => !s.warmup).map(s => ({ ...s, done: false, warmup: false }));
  const x = EX.get(exId);
  return Array.from({ length: S.settings.defaultSets }, () => blankSet(x));
}
function blankSet(x) {
  const s = { variation: '', done: false, warmup: false };
  if (!x || x.fields.includes('reps')) s.reps = S.settings.defaultReps;
  return s;
}

/* ---------------- Exercises + History ---------------- */
function viewExercises() {
  return `<div class="row" style="margin-bottom:8px"><input type="search" placeholder="Search exercises" aria-label="Search exercises" data-act-input="exq" value="${esc(ui.exQ)}">
      <button class="btn" style="flex:none" data-act="newExercise" aria-label="New exercise">+ New</button></div>
    <div id="exlist">${exerciseListHtml()}</div>`;
}
function exerciseListHtml() {     // list re-renders on typing; the search box itself is never replaced (keeps the iOS keyboard open)
  const lu = lastUsedMap(); const q = ui.exQ.trim().toLowerCase();
  const list = S.exercises.filter(x => !q || x.name.toLowerCase().includes(q))
    .sort(byRecent(lu)).slice(0, 120);
  return `<div class="list">${createRow(ui.exQ)}${list.map(x => `<button class="item" data-act="history" data-x="${esc(x.id)}"><div class="grow"><div style="font-weight:600">${esc(x.name)}</div>
      <div class="tiny muted">${esc((x.categories || []).join(', ') || 'No category')}${x.loadType === 'machine' ? ' · machine reading' : ''}${lu.get(x.id) ? ` · last ${fmtDate(lu.get(x.id))}` : ''}</div></div><span class="muted">${I.right}</span></button>`).join('')}</div>
    ${list.length ? '' : '<div class="empty-state">No exercise matches.</div>'}`;
}
/* Most recently used first; an exercise not used yet sorts by when it was created, so a new one shows at the top. */
const byRecent = lu => (a, b) => (lu.get(b.id) || b.createdAt || '').localeCompare(lu.get(a.id) || a.createdAt || '') || a.name.localeCompare(b.name);
const sameName = n => S.exercises.find(x => x.name.trim().toLowerCase() === n.trim().toLowerCase());
/* "Create" row for a typed name that does not exist yet (Exercises tab and workout picker). */
function createRow(q, toWorkout = false) {
  q = q.trim(); if (!q || sameName(q)) return '';
  return `<button class="item" data-act="newExercise" data-name="${esc(q)}" ${toWorkout ? 'data-w="1"' : ''}><b>+ Create “${esc(q)}”</b></button>`;
}
function historySessions() {
  const out = [];
  for (let i = S.workouts.length - 1; i >= 0; i--) {
    const w = S.workouts[i];
    if (ui.hGym !== 'all' && (w.gym || '__none') !== ui.hGym) continue;
    for (const e of w.entries) {
      if (e.exerciseId !== ui.exId) continue;
      let sets = e.sets.filter(s => !s.warmup);
      if (ui.hNone) sets = sets.filter(s => !tagsOf(s).length);
      else if (ui.hTags.length) sets = sets.filter(s => { const t = tagsOf(s); return ui.hTags.every(h => t.includes(h)); });
      if (sets.length) out.push({ w, e, sets });
    }
  }
  return out;
}
function metricOf(x, s) {
  if (x.fields.includes('weight')) return x.loadType === 'machine' ? s.reading : (s.kg == null ? null : (unit() === 'kg' ? s.kg : s.kg * F));
  if (x.fields.includes('distance')) return s.distanceM == null ? null : s.distanceM / 1000;
  if (x.fields.includes('reps')) return s.reps;
  if (x.fields.includes('time')) return s.timeSec == null ? null : s.timeSec / 60;
  return null;
}
function viewHistory() {
  const x = EX.get(ui.exId); if (!x) { ui.view = null; return viewExercises(); }
  const gyms = new Set(); let untagged = false;
  for (const w of S.workouts) for (const e of w.entries) if (e.exerciseId === x.id) { gyms.add(w.gym || '__none'); if (e.sets.some(s => !tagsOf(s).length)) untagged = true; }
  const gchips = ['all', ...S.gyms.map(g => g.id).filter(id => gyms.has(id)), ...(gyms.has('__none') ? ['__none'] : [])];
  const tags = tagCounts(x.id);
  const vOn = v => v === 'all' ? (!ui.hNone && !ui.hTags.length) : v === '__none' ? ui.hNone : ui.hTags.includes(v);
  const vchips = ['all', ...tags, ...(untagged ? ['__none'] : [])];
  const lbl = v => v === 'all' ? 'All variations' : v === '__none' ? 'No variation' : v;
  const glbl = v => v === 'all' ? 'All gyms' : v === '__none' ? 'Unassigned' : gymName(v);
  const sess = historySessions();
  return `<div class="row" style="margin-bottom:8px"><button class="btn ghost" data-act="back">${I.left}Back</button></div>
    <div class="chips" style="margin-bottom:8px">${gchips.map(g => `<button class="chip ${ui.hGym === g ? 'on' : ''}" data-act="hGym" data-v="${esc(g)}">${esc(glbl(g))}</button>`).join('')}</div>
    <div class="chips" style="margin-bottom:${ui.hTags.length > 1 ? 4 : 10}px">${vchips.map(v => `<button class="chip ${vOn(v) ? 'on' : ''}" data-act="hVar" data-v="${esc(v)}" aria-pressed="${vOn(v)}">${esc(lbl(v))}</button>`).join('')}</div>
    ${ui.hTags.length > 1 ? `<p class="tiny muted" style="margin:0 0 10px">Sets tagged ${esc(ui.hTags.join(' and '))}</p>` : ''}
    <div class="card"><div class="small muted">Best ${x.fields.includes('weight') ? (x.loadType === 'machine' ? 'reading' : unit()) : 'value'} per session · ${sess.length} session${sess.length === 1 ? '' : 's'}</div>
      <div class="fig" id="fig"><svg id="chart" role="img" aria-label="Progress chart"></svg></div></div>
    ${sess.length ? sess.map(({ w, e, sets }) => `<div class="hist"><div class="row small"><span class="grow muted">${fmtDate(w.start)} · ${esc(w.name || 'Workout')}</span>${gymTag(w.gym)}</div>
      ${sets.map(s => `<div class="sl num"><b>${esc(setLine(x, s) || '–')}</b><span>${tagsOf(s).map(v => `<i>${esc(v)}</i>`).join('')}</span></div>`).join('')}
      ${e.note ? `<div class="tiny muted">Note: ${esc(e.note)}</div>` : ''}</div>`).join('') : '<div class="empty-state">No sessions match these filters.</div>'}`;
}
const keepChips = fn => { const x = [...document.querySelectorAll('#view .chips')].map(c => c.scrollLeft); fn(); document.querySelectorAll('#view .chips').forEach((c, i) => c.scrollLeft = x[i] || 0); };
let chartRO = null;
function drawChart() {
  const svg = $('#chart'); if (!svg) return;
  const x = EX.get(ui.exId);
  const pts = historySessions().map(({ w, sets }) => [new Date(w.start).getTime(), Math.max(...sets.map(s => metricOf(x, s) ?? -Infinity))])
    .filter(p => isFinite(p[1])).reverse();
  const draw = () => {
    const W = svg.clientWidth, H = svg.clientHeight;
    if (!W || pts.length < 2) { svg.innerHTML = `<text x="8" y="24" fill="#8d8d96" font-size="13">${pts.length ? 'One session so far' : 'No data'}</text>`; return; }
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const L = 44, R = 14, T = 12, B = 22;
    const sx = t => L + (x1 === x0 ? 0.5 : (t - x0) / (x1 - x0)) * (W - L - R);
    const span = Math.max(y1 - y0, Math.abs(y1) * 0.15) || 1, mid = (y0 + y1) / 2;      // small changes stay small on screen
    const sy = v => T + (0.5 - (v - mid) / span) * (H - T - B);
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p[0]).toFixed(1)},${sy(p[1]).toFixed(1)}`).join('');
    svg.innerHTML = `<line x1="${L}" x2="${W - R}" y1="${sy(y1)}" y2="${sy(y1)}" stroke="#26262d"/><line x1="${L}" x2="${W - R}" y1="${sy(y0)}" y2="${sy(y0)}" stroke="#26262d"/>
      <text x="${L - 6}" y="${sy(y1) + 4}" fill="#8d8d96" font-size="11" text-anchor="end">${trim(y1)}</text>
      ${`<circle cx="${sx(xs.at(-1)).toFixed(1)}" cy="${sy(ys.at(-1)).toFixed(1)}" r="5" fill="#f4f4f5"/>`}
      <text x="${L - 6}" y="${sy(y0) + 4}" fill="#8d8d96" font-size="11" text-anchor="end">${trim(y0)}</text>
      <path d="${d}" fill="none" stroke="#4c8dff" stroke-width="2" stroke-linejoin="round"/>
      ${pts.length <= 80 ? pts.map(p => `<circle cx="${sx(p[0]).toFixed(1)}" cy="${sy(p[1]).toFixed(1)}" r="2.6" fill="#4c8dff"/>`).join('') : ''}
      <text x="${L}" y="${H - 4}" fill="#8d8d96" font-size="11">${fmtDate(new Date(x0).toISOString())}</text>
      <text x="${W - R}" y="${H - 4}" fill="#8d8d96" font-size="11" text-anchor="end">${fmtDate(new Date(x1).toISOString())}</text>`;
  };
  if (chartRO) chartRO.disconnect();
  chartRO = new ResizeObserver(draw); chartRO.observe(svg); draw();
}

/* ---------------- Settings ---------------- */
function viewSettings() {
  const n = S.workouts.length, ns = S.workouts.reduce((a, w) => a + w.entries.reduce((b, e) => b + e.sets.length, 0), 0);
  const nCheck = S.workouts.filter(needsGymCheck).length;
  const opt = (v, t) => `<option value="${v}" ${S.settings.icloudOnFinish === v ? 'selected' : ''}>${t}</option>`;
  return `<h2>Units</h2><div class="card"><div class="row"><span class="grow">Weight</span><div class="unit">
      <button data-act="unit" data-u="kg" class="${unit() === 'kg' ? 'on' : ''}">kg</button><button data-act="unit" data-u="lbs" class="${unit() === 'lbs' ? 'on' : ''}">lbs</button></div></div>
      <p class="tiny muted" style="margin:8px 0 0">1 kg = ${F} lbs. Machine readings (Keiser) are never converted.</p></div>
    <h2>Gyms</h2><div class="card">${S.gyms.map(g => `<div class="row" style="margin-bottom:8px"><span class="dot" style="background:${gymColor(g.id)}"></span>
      <input aria-label="Gym name" data-act-input="gymname" data-g="${esc(g.id)}" value="${esc(g.name)}"></div>`).join('')}
      <button class="btn full" data-act="addGym">+ Add gym</button>
      ${nCheck ? `<button class="btn full" style="margin-top:8px" data-act="checkList">Check gym on ${nCheck} workouts</button>` : ''}</div>
    <h2>Backup</h2><div class="card">
      <p class="small" style="margin:0 0 10px">Your data is saved on this phone as you log. Save a copy off the phone regularly.</p>
      <button class="btn pri full" data-act="saveBackup">Save backup now</button>
      <div class="row" style="margin-top:10px"><label class="grow small" for="icl">Save copy when finishing a workout</label>
        <select id="icl" data-act-input="icloud" style="width:auto">${opt('every', 'Every workout')}${opt('off', 'Off')}</select></div>
      <button class="btn full" style="margin-top:10px" data-act="exportCsv">Export spreadsheet (CSV)</button>
      <label class="btn full" style="margin-top:10px">Restore from backup…<input type="file" accept=".json,application/json" data-act-input="restore" hidden></label>
      <p class="tiny muted" style="margin:10px 0 0">OneDrive automatic upload arrives in v0.2.</p></div>
    <h2>About</h2><div class="card small muted">Gym Log ${VERSION} · ${n} workouts · ${ns} sets · ${S.exercises.length} exercises<br>Data source: ${esc(S.source || 'new')}<br>
      Storage: <span id="persist">checking…</span></div>`;
}

/* ---------------- sheets ---------------- */
function openSheet(html, opt = {}) {
  const sh = $('#sheet'); sh.innerHTML = html; sh.classList.toggle('full', !!opt.full); fitSheet();
  sh.classList.add('on'); $('#scrim').classList.add('on');
}
function closeSheet() {
  const sh = $('#sheet'); sh.classList.remove('on'); $('#scrim').classList.remove('on'); K = null; VS = null; NX = null;
  document.querySelectorAll('.cell.editing').forEach(c => c.classList.remove('editing'));
  if (document.activeElement && sh.contains(document.activeElement)) document.activeElement.blur();
}
/* A full sheet tracks the visible area (iOS shrinks it when the keyboard opens), so its list ends at the keyboard's top edge. */
function fitSheet() {
  const sh = $('#sheet'), vv = window.visualViewport;
  if (!sh.classList.contains('full') || !vv) { sh.style.top = sh.style.height = ''; return; }
  sh.style.top = `${Math.max(0, vv.offsetTop)}px`; sh.style.height = `${vv.height}px`;
}
if (window.visualViewport) { visualViewport.addEventListener('resize', fitSheet); visualViewport.addEventListener('scroll', fitSheet); }
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('on'), 2600); }
function confirmSheet(text, okLabel, act, data = '') {
  openSheet(`<p style="margin:6px 4px 14px">${text}</p><button class="btn pri full" data-act="${act}" ${data}>${esc(okLabel)}</button>
    <button class="btn ghost full" style="margin-top:8px" data-act="close">Cancel</button>`);
}

/* keypad */
let K = null;   // {ei, si, f, buf, fresh}
function openKeypad(ei, si, f) {
  const w = curW(); const e = w.entries[ei]; const x = EX.get(e.exerciseId); const s = e.sets[si];
  K = { ei, si, f, buf: fieldRaw(x, s, f), fresh: true, dirty: false, machine: x.loadType === 'machine' };
  renderKeypad();
  const cell = document.querySelector(`.cell[data-e="${ei}"][data-s="${si}"][data-f="${f}"]`);
  if (cell) { cell.classList.add('editing'); cell.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
}
function renderKeypad() {
  const w = curW(); const e = w.entries[K.ei]; const x = EX.get(e.exerciseId);
  const step = stepOf();
  const unitTxt = K.f === 'weight' ? (x.loadType === 'machine' ? 'reading' : unit()) : K.f === 'time' ? 'minutes' : K.f === 'distance' ? 'km' : 'reps';
  openSheet(`<div class="kp-head"><div><div class="tiny muted">${esc(x.name)} · set ${K.si + 1} · ${esc(unitTxt)}</div><div class="kp-val num">${esc(K.buf || '0')}</div></div>
    <button class="btn ghost small" data-act="delSet">Delete set</button></div>
    <div class="kp">${['1', '2', '3'].map(k => `<button data-act="key" data-k="${k}">${k}</button>`).join('')}<button class="alt" data-act="key" data-k="-">−${step}</button><button class="alt" data-act="key" data-k="+">+${step}</button>
      ${['4', '5', '6'].map(k => `<button data-act="key" data-k="${k}">${k}</button>`).join('')}<button class="alt" data-act="key" data-k="clear">Clear</button><button class="alt" data-act="key" data-k="next">Next</button>
      ${['7', '8', '9'].map(k => `<button data-act="key" data-k="${k}">${k}</button>`).join('')}<button class="alt" data-act="key" data-k="back" aria-label="Delete">${I.back}</button><button class="go" data-act="key" data-k="done" style="grid-row:span 2">Done</button>
      <button data-act="key" data-k=".">.</button><button data-act="key" data-k="0">0</button><button data-act="key" data-k="00">00</button><span></span></div>`);
}
const stepOf = () => (K.f === 'weight' && K.machine) ? 0.5 : STEP[K.f];
function keypadApply() {
  if (!K.dirty) return;   // opening and closing the keypad must never rewrite a stored value (keeps full precision)
  const w = curW(); const e = w.entries[K.ei]; const x = EX.get(e.exerciseId); const s = e.sets[K.si];
  const v = K.buf === '' || K.buf === '.' ? null : parseFloat(K.buf);
  fieldSet(x, s, K.f, v == null || isNaN(v) ? null : v);
  save();
  const cell = document.querySelector(`.cell[data-e="${K.ei}"][data-s="${K.si}"][data-f="${K.f}"]`);
  if (cell) { const o = fieldOut(x, s, K.f); cell.textContent = o === '' ? '–' : o; cell.classList.toggle('empty', o === ''); }
}
function keypadKey(k) {
  const w = curW(); const e = w.entries[K.ei]; const x = EX.get(e.exerciseId);
  if (/^\d+$/.test(k) || k === '.') {
    if (K.fresh) K.buf = '';
    K.fresh = false; K.dirty = true;
    if (k === '.' && K.buf.includes('.')) return;
    if (K.buf.length >= 7) return;
    K.buf = (K.buf === '0' && k !== '.') ? k : K.buf + k;
  } else if (k === 'back') { K.fresh = false; K.dirty = true; K.buf = K.buf.slice(0, -1); }
  else if (k === 'clear') { K.fresh = false; K.dirty = true; K.buf = ''; }
  else if (k === '+' || k === '-') {
    const cur = parseFloat(K.buf) || 0; const n = Math.max(0, round(cur + (k === '+' ? 1 : -1) * stepOf(), 2));
    K.buf = String(n); K.fresh = true; K.dirty = true;
  } else if (k === 'next') {
    keypadApply();
    const c = cols(x), fi = c.indexOf(K.f);
    if (fi < c.length - 1) return openKeypadMove(K.ei, K.si, c[fi + 1]);
    if (K.si < e.sets.length - 1) return openKeypadMove(K.ei, K.si + 1, c[0]);
    return finishKeypad();
  } else if (k === 'done') { keypadApply(); return finishKeypad(); }
  keypadApply(); $('.kp-val').textContent = K.buf || '0';
}
function openKeypadMove(ei, si, f) { document.querySelectorAll('.cell.editing').forEach(c => c.classList.remove('editing')); openKeypad(ei, si, f); }
function finishKeypad() { closeSheet(); render(); }

/* ---------------- backup files ---------------- */
function backupBlob() {
  const data = Object.assign({}, S, { exportedAt: new Date().toISOString() });
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}
const stamp = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}_${pad2(d.getHours())}${pad2(d.getMinutes())}`; };
async function shareOrDownload(blob, name, how) {
  const file = new File([blob], name, { type: blob.type });
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: name });
      markCopied(how); return true;
    }
  } catch (err) { if (err && err.name === 'AbortError') { toast('Not saved: share cancelled'); return false; } }
  try {
    const url = URL.createObjectURL(blob); const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    markCopied(how); toast(`Saved ${name}`); return true;
  } catch (err) { toast('This browser blocked the file save'); return false; }
}
function markCopied(how) { S.meta.lastCopyAt = new Date().toISOString(); S.meta.lastCopyHow = how; save(true); }
function csvBlob() {
  const q = v => {
    let s = String(v ?? '');
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;      // stop Excel treating text as a formula
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [['date', 'time', 'workout', 'gym', 'exercise', 'set', 'warmup', 'reps', 'weight_kg', 'weight_lbs', 'machine_reading', 'time_sec', 'distance_m', 'variation', 'done', 'note']];
  for (const w of S.workouts) for (const e of w.entries) {
    const x = EX.get(e.exerciseId) || { name: e.exerciseId };
    e.sets.forEach((s, i) => rows.push([dkey(w.start), fmtTime(w.start), w.name, gymName(w.gym), x.name, i + 1, s.warmup ? 'Y' : '', s.reps ?? '',
      s.kg == null ? '' : round(s.kg, 2), s.kg == null ? '' : round(s.kg * F, 2), s.reading ?? '', s.timeSec ?? '', s.distanceM ?? '', s.variation || '', s.done ? 'Y' : '', i === 0 ? e.note || '' : '']));
  }
  return new Blob(['﻿' + rows.map(r => r.map(q).join(',')).join('\n')], { type: 'text/csv' });
}
function validBackup(d) {
  return d && d.app === 'gymlog' && d.schema === 1 && Array.isArray(d.workouts) && Array.isArray(d.exercises) && Array.isArray(d.gyms);
}
let pendingRestore = null;

/* ---------------- actions ---------------- */
const act = {
  tab(d) { ui.tab = d.t; ui.view = null; if (d.t === 'today') { const a = activeWorkout(); if (a) { ui.view = 'workout'; ui.wid = a.id; } } render(); scrollTo(0, 0); },
  unit(d) { S.settings.unit = d.u; save(); render(); },
  back() {
    if (ui.view === 'history' && ui.from) { const f = ui.from; ui.from = null; ui.view = f.view; ui.wid = f.wid; }
    else { ui.view = null; if (ui.tab === 'today' && activeWorkout()) ui.tab = 'log'; }
    render();
  },
  month(d) { let [y, m] = ui.month; m += +d.d; if (m < 0) { m = 11; y--; } if (m > 11) { m = 0; y++; } ui.month = [y, m]; render(); },
  day(d) { ui.day = d.d; render(); },
  openWorkout(d) { closeSheet(); ui.view = 'workout'; ui.wid = d.id; render(); scrollTo(0, 0); },
  pickStartGym(d) { startGym = d.g; render(); document.querySelectorAll('[data-act="pickStartGym"]').forEach(b => b.classList.toggle('on', b.dataset.g === d.g)); },
  startWorkout() {
    const last = S.workouts[S.workouts.length - 1];
    const gym = startGym || (last && last.gym) || 'Bay';
    const w = { id: uid(), name: 'Workout', start: new Date().toISOString(), end: null, gym, gymSource: 'manual', note: '', bodyweightKg: null, entries: [] };
    S.workouts.push(w); save(); ui.tab = 'today'; ui.view = 'workout'; ui.wid = w.id; render();
  },
  setGym(d) { const w = curW(); w.gym = d.g; w.gymSource = 'manual'; save(); render(); },
  confirmGym() { const w = curW(); w.gymSource = 'confirmed'; save(); render(); },
  addGym() {
    openSheet(`<h3 style="margin:4px 4px 10px">Add a gym</h3><input id="newgym" placeholder="e.g. Hotel gym, Goa" maxlength="40" aria-label="Gym name">
      <button class="btn pri full" style="margin-top:10px" data-act="saveGym">Add gym</button><button class="btn ghost full" style="margin-top:8px" data-act="close">Cancel</button>`);
    setTimeout(() => $('#newgym') && $('#newgym').focus(), 250);
  },
  saveGym() {
    const name = ($('#newgym').value || '').trim(); if (!name) return;
    if (S.gyms.some(g => g.name.toLowerCase() === name.toLowerCase())) return toast('That gym already exists');
    const g = { id: uid(), name }; S.gyms.push(g);
    const w = ui.view === 'workout' && curW(); if (w) { w.gym = g.id; w.gymSource = 'manual'; }
    save(); closeSheet(); render();
  },
  addExercise() { pickerQ = ''; renderPicker(); },
  newExercise(d) { NX = { name: d.name || '', kind: 'wr', machine: false, cats: [], toWorkout: !!d.w }; renderNewExercise(); },
  nxKind(d) { if (!NX) return; NX.kind = d.v; nxSync(); },
  nxLoad(d) { if (!NX) return; NX.machine = d.v === 'machine'; nxSync(); },
  nxCat(d) { if (!NX) return; NX.cats = NX.cats.includes(d.v) ? NX.cats.filter(c => c !== d.v) : [...NX.cats, d.v]; nxSync(); },
  saveExercise() {
    if (!NX) return;
    const name = $('#nxname').value.replace(/\s+/g, ' ').trim(), err = $('#nxerr');
    const dup = name && sameName(name);
    if (!name || dup) { err.textContent = dup ? `“${dup.name}” is already in your list. Use a different name.` : 'Type a name first.'; $('#nxname').focus(); return; }
    const fields = [...KINDS[NX.kind].fields], id = 'x-' + uid().slice(0, 8), toWorkout = NX.toWorkout;
    S.exercises.push({ id, name, categories: NX.cats, equipment: null, loadType: NX.machine && fields.includes('weight') ? 'machine' : 'weight', fields,
      favorite: false, note: '', legacyNames: [], createdAt: new Date().toISOString() });
    reindex();
    if (toWorkout) return act.pick({ x: id });
    ui.exQ = ''; save(); closeSheet(); render(); scrollTo(0, 0); toast(`Added ${name}`);
  },
  pick(d) {
    const id = d.x;
    const w = curW(); w.entries.push({ exerciseId: id, note: '', sets: newSetsFor(id, w) });
    save(); closeSheet(); render();
    const cards = document.querySelectorAll('#view .card'); cards[cards.length - 1]?.scrollIntoView({ block: 'center' });
  },
  history(d) { if (ui.view === 'workout') ui.from = { view: 'workout', wid: ui.wid }; ui.view = 'history'; ui.exId = d.x; ui.hGym = 'all'; ui.hTags = []; ui.hNone = false; render(); scrollTo(0, 0); },
  hGym(d) { ui.hGym = d.v; keepChips(render); },
  hVar(d) {                       // tags combine (AND): pick BB and Rest-pause to see sets that had both
    if (d.v === 'all') { ui.hTags = []; ui.hNone = false; }
    else if (d.v === '__none') { ui.hNone = !ui.hNone; ui.hTags = []; }
    else { ui.hNone = false; ui.hTags = ui.hTags.includes(d.v) ? ui.hTags.filter(t => t !== d.v) : [...ui.hTags, d.v]; }
    keepChips(render);
  },
  edit(d) { openKeypad(+d.e, +d.s, d.f); },
  key(d) { if (K) keypadKey(d.k); },
  delSet() { const w = curW(); const e = w.entries[K.ei]; e.sets.splice(K.si, 1); save(); closeSheet(); render(); },
  tick(d, b) { const s = curW().entries[+d.e].sets[+d.s]; s.done = !s.done; save(); b.classList.toggle('on', s.done); b.setAttribute('aria-pressed', s.done); },
  addSet(d) {
    const e = curW().entries[+d.e]; const last = e.sets[e.sets.length - 1];
    e.sets.push(last ? { ...last, done: false, warmup: false } : blankSet(EX.get(e.exerciseId)));
    save(); render();
  },
  variation(d) { const e = curW().entries[+d.e]; VS = { ei: +d.e, si: +d.s, sel: tagsOf(e.sets[+d.s]) }; renderVarSheet(); },
  varTag(d) {                     // toggle one tag in place (no re-render, so a half-typed new tag survives)
    if (!VS) return;
    VS.sel = VS.sel.includes(d.v) ? VS.sel.filter(t => t !== d.v) : [...VS.sel, d.v];
    document.querySelectorAll('#sheet [data-act="varTag"]').forEach(b => { const on = VS.sel.includes(b.dataset.v); b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
    $('#varsel').textContent = VS.sel.length ? VS.sel.join(VSEP) : 'None';
  },
  varClear() { if (!VS) return; VS.sel = []; renderVarSheet(); },
  varNew() {
    if (!VS) return;
    const v = canonTag(cleanTag($('#newvar') && $('#newvar').value)); if (!v) return;
    const hit = tagCounts(null).find(t => t.toLowerCase() === v.toLowerCase()) || v;   // reuse existing spelling
    if (!VS.sel.includes(hit)) VS.sel.push(hit);
    renderVarSheet();
  },
  varApply(d) {
    if (!VS) return;
    const e = curW().entries[VS.ei]; const v = joinTags(VS.sel);
    const last = d.only ? VS.si : e.sets.length - 1;
    for (let i = VS.si; i <= last; i++) e.sets[i].variation = v;
    save(); closeSheet(); render();
  },
  entryMenu(d) {
    const ei = +d.e;
    openSheet(`<button class="btn full" data-act="moveEntry" data-e="${ei}" data-dir="-1">Move up</button>
      <button class="btn full" style="margin-top:8px" data-act="moveEntry" data-e="${ei}" data-dir="1">Move down</button>
      <button class="btn full" style="margin-top:8px;color:var(--bad)" data-act="askRemoveEntry" data-e="${ei}">Remove exercise from this workout</button>
      <button class="btn ghost full" style="margin-top:8px" data-act="close">Cancel</button>`);
  },
  moveEntry(d) { const es = curW().entries; const i = +d.e, j = i + +d.dir; if (j < 0 || j >= es.length) return closeSheet(); [es[i], es[j]] = [es[j], es[i]]; save(); closeSheet(); render(); },
  askRemoveEntry(d) { confirmSheet('Remove this exercise and its sets from the workout?', 'Remove', 'removeEntry', `data-e="${+d.e}"`); },
  removeEntry(d) { curW().entries.splice(+d.e, 1); save(); closeSheet(); render(); },
  workoutMenu() {
    const w = curW();
    openSheet(`${w.end ? '<button class="btn full" data-act="reopen">Re-open workout</button>' : ''}
      <button class="btn full" style="margin-top:8px;color:var(--bad)" data-act="askDeleteWorkout">Delete workout</button>
      <button class="btn ghost full" style="margin-top:8px" data-act="close">Cancel</button>`);
  },
  reopen() { curW().end = null; save(); closeSheet(); render(); },
  askDeleteWorkout() { confirmSheet('Delete this whole workout? This cannot be undone (unless you restore a backup).', 'Delete workout', 'deleteWorkout'); },
  deleteWorkout() { S.workouts = S.workouts.filter(w => w.id !== ui.wid); save(); closeSheet(); ui.view = null; render(); },
  finish() {
    const w = curW(); w.end = new Date().toISOString(); save(true);
    if (S.settings.icloudOnFinish === 'every') shareOrDownload(backupBlob(), `gymlog-backup_${stamp()}.json`, 'on finish');   // must run inside the tap
    else toast('Workout saved on this phone');
    ui.view = null; ui.tab = 'log'; ui.day = dkey(w.start); const d = new Date(w.start); ui.month = [d.getFullYear(), d.getMonth()]; render();
  },
  checkList() {
    const ws = S.workouts.filter(needsGymCheck).slice().reverse();
    openSheet(`<h3 style="margin:4px">Workouts to check (${ws.length})</h3><p class="tiny muted" style="margin:0 4px 8px">Gym was guessed from weights; the first two exercises disagree.</p>
      ${ws.map(workoutCard).join('')}<button class="btn ghost full" data-act="close">Close</button>`);
  },
  saveBackup() { shareOrDownload(backupBlob(), `gymlog-backup_${stamp()}.json`, 'manual'); },
  exportCsv() { shareOrDownload(csvBlob(), `gymlog-sets_${stamp()}.csv`, 'spreadsheet'); },
  doRestore() { if (!pendingRestore) return; S = normalize(pendingRestore); pendingRestore = null; reindex(); save(true); closeSheet(); ui.view = null; ui.month = null; render(); toast('Backup restored'); },
  openActive() { const a = activeWorkout(); if (!a) return; closeSheet(); ui.tab = 'today'; ui.view = 'workout'; ui.wid = a.id; render(); scrollTo(0, 0); },
  close() { pendingRestore = null; closeSheet(); }
};
let VS = null;   // variation sheet: {ei, si, sel: [tags]}
function renderVarSheet() {
  const e = curW().entries[VS.ei];
  const mine = tagCounts(e.exerciseId);
  const others = tagCounts(null).filter(t => !mine.includes(t)).slice(0, 24);
  const extra = VS.sel.filter(t => !mine.includes(t) && !others.includes(t));      // newly typed tags
  const chip = t => `<button class="chip ${VS.sel.includes(t) ? 'on' : ''}" data-act="varTag" data-v="${esc(t)}" aria-pressed="${VS.sel.includes(t)}">${esc(t)}</button>`;
  const below = e.sets.length - 1 - VS.si;
  openSheet(`<div class="row" style="margin:4px 4px 2px"><h3 class="grow">Variation · set ${VS.si + 1}</h3><button class="btn ghost small" style="min-height:36px" data-act="varClear">Clear</button></div>
    <p class="small" style="margin:0 4px 10px">Selected: <b id="varsel" style="color:var(--acc)">${esc(VS.sel.length ? VS.sel.join(VSEP) : 'None')}</b></p>
    <p class="tiny muted" style="margin:0 4px 6px">Tap as many as apply.</p>
    <div class="chips" style="flex-wrap:wrap">${[...mine, ...extra].map(chip).join('') || '<span class="small muted">None used on this exercise yet.</span>'}</div>
    ${others.length ? `<p class="tiny muted" style="margin:12px 4px 6px">Used on other exercises</p><div class="chips" style="flex-wrap:wrap">${others.map(chip).join('')}</div>` : ''}
    <div class="row" style="margin-top:12px"><input id="newvar" placeholder="New, e.g. Tempo" maxlength="30" aria-label="New variation" enterkeyhint="done">
    <button class="btn" data-act="varNew">Add</button></div>
    <button class="btn pri full" style="margin-top:12px" data-act="varApply">${below > 0 ? `Apply to set ${VS.si + 1} and the ${below} below` : `Apply to set ${VS.si + 1}`}</button>
    ${below > 0 ? `<button class="btn full" style="margin-top:8px" data-act="varApply" data-only="1">This set only</button>` : ''}
    <button class="btn ghost full" style="margin-top:8px" data-act="close">Cancel</button>`);
}
/* ---------------- new exercise form ---------------- */
let NX = null;   // {name, kind, machine, cats: [], toWorkout}
const KINDS = {
  wr: { label: 'Weight and reps', fields: ['reps', 'weight'] },
  r: { label: 'Reps only', fields: ['reps'] },
  t: { label: 'Time', fields: ['time'] },
  td: { label: 'Time and distance', fields: ['time', 'distance'] }
};
function allCategories() {          // most used first
  const c = new Map(); for (const x of S.exercises) for (const k of x.categories || []) c.set(k, (c.get(k) || 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
}
function renderNewExercise() {
  const chip = (act, v, label) => `<button class="chip" data-act="${act}" data-v="${esc(v)}">${esc(label)}</button>`;
  const cats = allCategories();
  openSheet(`<div class="row" style="padding:0 2px 8px"><h3 class="grow">New exercise</h3><button class="btn ghost" style="padding:0 10px" data-act="close">Cancel</button></div>
    <div class="scroll" style="padding:2px">
      <input id="nxname" placeholder="Name, e.g. Zercher squat" maxlength="60" aria-label="Exercise name" aria-describedby="nxerr" value="${esc(NX.name)}" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="done">
      <p id="nxerr" class="small" role="alert" style="margin:6px 2px 0;color:var(--bad)"></p>
      <p class="small muted" style="margin:10px 2px 6px">What you log</p>
      <div class="chips" style="flex-wrap:wrap">${Object.entries(KINDS).map(([k, v]) => chip('nxKind', k, v.label)).join('')}</div>
      <div id="nxload"><p class="small muted" style="margin:14px 2px 6px">Weight is</p>
        <div class="chips" style="flex-wrap:wrap">${chip('nxLoad', 'weight', 'kg / lbs')}${chip('nxLoad', 'machine', 'Machine reading (Keiser)')}</div></div>
      ${cats.length ? `<p class="small muted" style="margin:14px 2px 6px">Category (optional)</p><div class="chips" style="flex-wrap:wrap">${cats.map(c => chip('nxCat', c, c)).join('')}</div>` : ''}
    </div>
    <div style="padding:10px 0 calc(12px + var(--safe-b))"><button class="btn pri full" data-act="saveExercise">${NX.toWorkout ? 'Add to workout' : 'Add exercise'}</button></div>`, { full: true });
  nxSync();
  if (!NX.name) setTimeout(() => { const i = $('#nxname'); if (i) i.focus(); }, 250);
}
function nxSync() {                 // update the chips in place, so a half-typed name survives
  const on = { nxKind: v => v === NX.kind, nxLoad: v => (v === 'machine') === NX.machine, nxCat: v => NX.cats.includes(v) };
  document.querySelectorAll('#sheet .chip').forEach(b => { const is = on[b.dataset.act](b.dataset.v); b.classList.toggle('on', is); b.setAttribute('aria-pressed', is); });
  $('#nxload').hidden = !KINDS[NX.kind].fields.includes('weight');
}
let pickerQ = '';
function renderPicker() {
  // Full-height sheet pinned to the top: the search box and results stay above the keyboard however short the list gets.
  openSheet(`<div class="row" style="padding:0 2px 8px"><input type="search" id="pq" placeholder="Search or create exercise" aria-label="Search exercises" data-act-input="pq" value="${esc(pickerQ)}" autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false" enterkeyhint="search">
    <button class="btn ghost" style="padding:0 10px" data-act="close">Cancel</button></div>
    <div id="pqlist" class="list scroll">${pickerListHtml()}</div>`, { full: true });
  setTimeout(() => { const i = $('#pq'); if (i) i.focus(); }, 250);
}
function pickerListHtml() {
  const lu = lastUsedMap(); const q = pickerQ.trim().toLowerCase();
  const list = S.exercises.filter(x => !q || x.name.toLowerCase().includes(q)).sort(byRecent(lu)).slice(0, 60);
  return `${q ? createRow(pickerQ, true) : '<button class="item" data-act="newExercise" data-w="1"><b>+ New exercise</b></button>'}
    ${list.map(x => `<button class="item" data-act="pick" data-x="${esc(x.id)}"><div class="grow"><div style="font-weight:600">${esc(x.name)}</div><div class="tiny muted">${esc((x.categories || []).join(', ') || 'No category')}${lu.get(x.id) ? ` · last ${fmtDate(lu.get(x.id))}` : ''}</div></div></button>`).join('')}`;
}
const inputs = {
  wname(el) { const w = curW(); if (w) { w.name = el.value.slice(0, 60); save(); } },
  exq(el) { ui.exQ = el.value; const l = $('#exlist'); if (l) l.innerHTML = exerciseListHtml(); if (scrollY > 0) scrollTo(0, 0); },
  pq(el) { pickerQ = el.value; const l = $('#pqlist'); if (l) { l.innerHTML = pickerListHtml(); l.scrollTop = 0; } },
  gymname(el) { const g = S.gyms.find(g => g.id === el.dataset.g); const v = el.value.trim(); if (g && v) { g.name = v.slice(0, 40); save(); renderTop(); } },
  icloud(el) { S.settings.icloudOnFinish = el.value; save(); },
  async restore(el) {
    const f = el.files && el.files[0]; el.value = ''; if (!f) return;
    try {
      const d = JSON.parse(await f.text());
      if (!validBackup(d)) return toast('That file is not a Gym Log backup');
      pendingRestore = d;
      confirmSheet(`Replace everything on this phone with this backup?<br><span class="small muted">${esc(f.name)} · ${d.workouts.length} workouts · saved ${d.exportedAt ? fmtDate(d.exportedAt) : 'unknown date'}</span>`, 'Replace with backup', 'doRestore');
    } catch (e) { toast('Could not read that file'); }
  }
};

/* ---------------- events ---------------- */
document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (e.target.id === 'scrim') return act.close();
  if (!b || !act[b.dataset.act]) return;
  act[b.dataset.act](b.dataset, b, e);
});
document.addEventListener('input', e => { const k = e.target.dataset && e.target.dataset.actInput; if (k && k !== 'restore' && k !== 'icloud' && inputs[k]) inputs[k](e.target); });
document.addEventListener('change', e => { const k = e.target.dataset && e.target.dataset.actInput; if (k === 'restore' || k === 'icloud') inputs[k](e.target); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && S) save(true); else tickClock(); });
document.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'newvar') { e.preventDefault(); act.varNew(); }
  if (e.key === 'Enter' && e.target.id === 'nxname') { e.preventDefault(); e.target.blur(); } });

/* ---------------- boot ---------------- */
(async function boot() {
  await store.open();
  let s = await store.get('state');
  if (!s) {
    try { const r = await fetch('seed.json', { cache: 'no-store' }); if (r.ok) { const d = await r.json(); if (validBackup(d)) s = d; } } catch (e) { /* no seed in production */ }
  }
  S = normalize(s || blankState()); reindex();
  if (!s) S.source = 'new';
  await save(true);
  try { if (navigator.storage && navigator.storage.persist) { const p = await navigator.storage.persist(); S.meta.persisted = p; } } catch (e) { /* ignore */ }
  const a = activeWorkout(); if (a) { ui.view = 'workout'; ui.wid = a.id; }
  render();
  const pe = () => { const el = $('#persist'); if (el) el.textContent = store.db ? (S.meta.persisted ? 'on this device, protected' : 'on this device (iOS may clear it if storage runs out)') : 'temporary (this browser blocked storage)'; };
  pe(); new MutationObserver(pe).observe($('#view'), { childList: true });
  if ('serviceWorker' in navigator && location.protocol === 'https:' && window.self === window.top) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
}
