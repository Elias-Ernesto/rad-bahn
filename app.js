'use strict';
/* Rad + Bahn – eigene Oberfläche für den Routenplaner Transitous (MOTIS).
   Gespeichert wird nur lokal im Browser (localStorage). */

const API = 'https://api.transitous.org';
const MAP_STYLE = window.RB_MAP_STYLE || 'https://tiles.openfreemap.org/styles/liberty';
const STORE = 'radbahn:v1';
const EMOJIS = ['🏠', '🎓', '💼', '🏋️', '🛒', '👵', '❤️', '🍻', '⛰️', '🚉', '🏊', '📍'];
const DEFAULT_SETTINGS = { v: 2, pre: 20, post: 30, direct: 40, walk: 4.7, bikePre: false, onlyMyRadl: true, respectReturn: true, voice: true, bikePost: false };
const DEFAULT_TOGGLES = { rental: true, bike: true, dt: false };
const DEFAULT_FAVS = [
  { id: 'home', name: 'Zuhause', emoji: '🏠' },
  { id: 'uni', name: 'Uni', emoji: '🎓' },
  { id: 'work', name: 'Arbeit', emoji: '💼' },
  { id: 'gym', name: 'Sport', emoji: '🏋️' },
];
// Mit dem Deutschlandticket nutzbar (Nahverkehr)
const DT_MODES = ['REGIONAL_RAIL', 'SUBURBAN', 'SUBWAY', 'TRAM', 'BUS', 'FERRY', 'FUNICULAR', 'AERIAL_LIFT'];
const LONG_MODES = ['HIGHSPEED_RAIL', 'LONG_DISTANCE', 'NIGHT_RAIL', 'COACH', 'AIRPLANE'];
const STREET_MODES = ['WALK', 'BIKE', 'RENTAL', 'CAR', 'FLEX', 'CAR_PARKING', 'CAR_DROPOFF', 'ODM'];
const MODE_INFO = {
  WALK: ['🚶', 'Fußweg'], BIKE: ['🚴', 'Eigenes Rad'], RENTAL: ['🚲', 'Leihrad'],
  BUS: ['🚌', 'Bus'], TRAM: ['🚋', 'Tram'], SUBWAY: ['🚇', 'U-Bahn'], METRO: ['🚇', 'U-Bahn'],
  SUBURBAN: ['🚆', 'S-Bahn'], REGIONAL_RAIL: ['🚆', 'Regionalzug'], RAIL: ['🚆', 'Zug'],
  HIGHSPEED_RAIL: ['🚄', 'Fernzug'], LONG_DISTANCE: ['🚄', 'Fernzug'], NIGHT_RAIL: ['🛌', 'Nachtzug'],
  COACH: ['🚍', 'Fernbus'], FERRY: ['⛴️', 'Fähre'], AIRPLANE: ['✈️', 'Flug'],
  FUNICULAR: ['🚞', 'Standseilbahn'], AERIAL_LIFT: ['🚡', 'Seilbahn'], OTHER: ['🚏', 'ÖPNV'],
};
const STREET_COLORS = { WALK: '#6b7772', BIKE: '#1f8a5c', RENTAL: '#e0561b' };
const MODE_COLORS = { SUBURBAN: '#408335', SUBWAY: '#0065ae', TRAM: '#d82020', BUS: '#00586a',
  REGIONAL_RAIL: '#36397f', HIGHSPEED_RAIL: '#9e1a1a', LONG_DISTANCE: '#9e1a1a', NIGHT_RAIL: '#2c2a5c', COACH: '#73d700' };

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isTransit = (l) => !STREET_MODES.includes(l.mode);
const modeInfo = (m) => MODE_INFO[m] || MODE_INFO.OTHER;
// Uhrzeit; RB_NOW nur für automatische Tests
const nowMs = () => (window.RB_NOW ? window.RB_NOW() : Date.now());

/* ================= Speicher ================= */
function load() {
  try {
    const d = JSON.parse(localStorage.getItem(STORE));
    if (d && Array.isArray(d.favs)) {
      const old = d.settings || {};
      // v2: letzte Meile Standard 30 statt 20 Minuten
      if (!old.v && (old.post == null || old.post === 20)) old.post = 30;
      d.settings = { ...DEFAULT_SETTINGS, ...old, v: DEFAULT_SETTINGS.v };
      d.toggles = { ...DEFAULT_TOGGLES, ...(d.toggles || {}) };
      return d;
    }
  } catch (e) { /* kaputter Speicher → neu anfangen */ }
  return { favs: DEFAULT_FAVS.map((f) => ({ ...f })), settings: { ...DEFAULT_SETTINGS },
    toggles: { ...DEFAULT_TOGGLES }, from: null, to: null };
}
let S = load();
const save = () => localStorage.setItem(STORE, JSON.stringify(S));

/* ================= Zeit-Hilfen ================= */
const pad2 = (n) => String(n).padStart(2, '0');
const fmtT = (iso) => { const d = new Date(iso); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
function dayLabel(d) {
  const today = new Date(), tom = new Date(); tom.setDate(today.getDate() + 1);
  const dm = `${d.getDate()}.${d.getMonth() + 1}.`;
  if (sameDay(d, today)) return 'Heute';
  if (sameDay(d, tom)) return `Morgen, ${WD[d.getDay()]} ${dm}`;
  return `${WD[d.getDay()]} ${dm}`;
}
function fmtDur(sec) {
  const m = Math.max(1, Math.round(sec / 60));
  if (m < 60) return `${m} Min.`;
  const h = Math.floor(m / 60), r = m % 60;
  return `${h} Std.${r ? ' ' + r + ' Min.' : ''}`;
}
const fmtDist = (m) => (m >= 1000 ? `${(m / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(m / 10) * 10} m`);
const delayMin = (act, sch) => (act && sch ? Math.round((new Date(act) - new Date(sch)) / 60000) : 0);
// Plan-Zeit + Verspätung, wie man es von der Bahn kennt
function timeHtml(act, sch, rt) {
  const d = delayMin(act, sch);
  const base = esc(fmtT(sch || act));
  if (!rt) return base;
  if (d > 0) return `${base} <span class="late">+${d}</span>`;
  if (d < 0) return `<span class="ontime">${base}</span> <span class="ontime">${d}</span>`;
  return `<span class="ontime">${base}</span>`;
}

/* ================= Zeitauswahl ================= */
// Bei jedem Öffnen der App: „Jetzt“
const T = { mode: 'now', date: null };
function defaultDate() { const d = new Date(Date.now() + 10 * 60000); d.setSeconds(0, 0); d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5); return d; }
function renderTime() {
  document.querySelectorAll('#timeMode button').forEach((b) => b.classList.toggle('on', b.dataset.v === T.mode));
  $('timeBox').hidden = T.mode === 'now';
  if (T.mode === 'now') return;
  const chips = $('dayChips'); chips.innerHTML = '';
  for (let i = 0; i < 8; i++) {
    const d = new Date(); d.setDate(d.getDate() + i);
    const b = document.createElement('button');
    b.textContent = i === 0 ? 'Heute' : i === 1 ? 'Morgen' : `${WD[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}.`;
    b.classList.toggle('on', sameDay(d, T.date));
    b.onclick = () => { T.date.setFullYear(d.getFullYear(), d.getMonth(), d.getDate()); renderTime(); };
    chips.appendChild(b);
  }
  $('timeInput').value = `${pad2(T.date.getHours())}:${pad2(T.date.getMinutes())}`;
}
document.querySelectorAll('#timeMode button').forEach((b) => b.onclick = () => {
  T.mode = b.dataset.v;
  if (T.mode !== 'now' && !T.date) T.date = defaultDate();
  renderTime();
});
$('timeInput').onchange = (e) => {
  const [h, m] = (e.target.value || '').split(':').map(Number);
  if (!isNaN(h) && !isNaN(m)) T.date.setHours(h, m, 0, 0);
  renderTime();
};
$('tMinus').onclick = () => { T.date = new Date(T.date.getTime() - 15 * 60000); renderTime(); };
$('tPlus').onclick = () => { T.date = new Date(T.date.getTime() + 15 * 60000); renderTime(); };

/* ================= Orte ================= */
function placeText(p) {
  if (!p) return { val: 'Ort wählen …', sub: '', empty: true };
  if (p.gps) return { val: '📍 Mein Standort', sub: 'Wird bei der Suche neu ermittelt' };
  if (p.favId) {
    const f = S.favs.find((x) => x.id === p.favId);
    if (f) return { val: `${f.emoji || '📍'} ${f.name}`, sub: f.label || 'Adresse fehlt noch', missing: f.lat == null };
    return { val: 'Ort wählen …', sub: '', empty: true };
  }
  return { val: p.name, sub: p.sub || '' };
}
// Ohne Standortabfrage: Ist der Ort benutzbar?
function placeReady(p) {
  if (!p) return false;
  if (p.gps) return true;
  if (p.favId) { const f = S.favs.find((x) => x.id === p.favId); return !!(f && f.lat != null); }
  return p.lat != null;
}
// Koordinaten holen; „Mein Standort“ wird jedes Mal frisch bestimmt
async function resolvePlace(p) {
  if (p.gps) { const c = await locateOnce(); return { lat: c.lat, lon: c.lon, name: 'Mein Standort' }; }
  if (p.favId) { const f = S.favs.find((x) => x.id === p.favId); return { lat: f.lat, lon: f.lon, name: f.name }; }
  return { lat: p.lat, lon: p.lon, name: p.name };
}
function geoOnce(opts) {
  return new Promise((res, rej) => navigator.geolocation.getCurrentPosition(
    (p) => res({ lat: +p.coords.latitude.toFixed(6), lon: +p.coords.longitude.toFixed(6), acc: p.coords.accuracy }), rej, opts));
}
async function locateOnce() {
  if (!navigator.geolocation) throw new Error('Dieses Gerät kann keinen Standort bestimmen.');
  try {
    return await geoOnce({ enableHighAccuracy: true, timeout: 12000, maximumAge: 0 });
  } catch (e) {
    if (e && e.code === 1) throw new Error('Standort nicht erlaubt. Bitte in Chrome bei dieser Seite den Standortzugriff erlauben.');
    try { return await geoOnce({ enableHighAccuracy: false, timeout: 10000, maximumAge: 60000 }); }
    catch (e2) { throw new Error('Standort konnte nicht ermittelt werden. Ist GPS/Standort eingeschaltet?'); }
  }
}

/* ================= Hauptseite ================= */
function render() {
  for (const k of ['from', 'to']) {
    const t = placeText(S[k]);
    $(k + 'Val').textContent = t.val;
    $(k + 'Val').classList.toggle('empty', !!t.empty);
    $(k + 'Sub').textContent = t.sub;
    $(k + 'Sub').style.color = t.missing ? 'var(--warn)' : '';
  }
  $('tRental').checked = S.toggles.rental;
  $('tBike').checked = S.toggles.bike;
  $('tDT').checked = S.toggles.dt;
  $('rentalDesc').textContent = (S.settings.onlyMyRadl ? 'MyRadl' : 'Alle Anbieter') + ' · zur Bahn, von der Bahn und direkt';
  const bp = [S.settings.bikePre && 'zur ersten Station', S.settings.bikePost && 'ab der letzten Station'].filter(Boolean);
  $('bikeDesc').textContent = bp.length ? 'Direkt, ' + bp.join(' und ') : 'Für die ganze Strecke direkt';
  $('sBikePre').checked = S.settings.bikePre;
  $('sBikePost').checked = S.settings.bikePost;
  $('bikeSubs1').hidden = $('bikeSubs2').hidden = !S.toggles.bike;
  const ok = placeReady(S.from) && placeReady(S.to);
  let hint = '';
  if (S.from && !placeReady(S.from)) hint = 'Für den Start ist noch keine Adresse eingetragen. Tippe auf ⭐, um sie zu ergänzen.';
  else if (S.to && !placeReady(S.to)) hint = 'Für das Ziel ist noch keine Adresse eingetragen. Tippe auf ⭐, um sie zu ergänzen.';
  $('goHint').textContent = hint;
  $('goHint').classList.toggle('warn', !!hint);
  $('go').disabled = !ok;
}
$('swap').onclick = () => { [S.from, S.to] = [S.to, S.from]; save(); render(); };
$('tRental').onchange = (e) => { S.toggles.rental = e.target.checked; save(); render(); };
$('tBike').onchange = (e) => { S.toggles.bike = e.target.checked; save(); render(); };
$('tDT').onchange = (e) => { S.toggles.dt = e.target.checked; save(); render(); };
$('sBikePre').onchange = (e) => { S.settings.bikePre = e.target.checked; save(); render(); };
$('sBikePost').onchange = (e) => { S.settings.bikePost = e.target.checked; save(); render(); };

/* ================= Ebenen & Zurück-Taste ================= */
const stack = [];
const onClose = {};
function openLayer(id) {
  const el = $(id);
  el.style.zIndex = 10 + stack.length;
  el.classList.add('open');
  if (!el.matches('#scrDetail')) el.scrollTop = 0;
  stack.push(id);
  history.pushState({ depth: stack.length }, '');
}
// Oberste Ebene gegen eine andere tauschen (ohne Verlaufseintrag)
function swapLayer(id) {
  const old = stack.pop();
  $(old).classList.remove('open');
  if (onClose[old]) onClose[old]();
  const el = $(id);
  el.style.zIndex = 10 + stack.length;
  el.classList.add('open'); el.scrollTop = 0;
  stack.push(id);
}
const back = () => history.back();
let afterPop = null;
window.addEventListener('popstate', () => {
  const depth = (history.state && history.state.depth) || 0;
  while (stack.length > depth) {
    const id = stack.pop();
    $(id).classList.remove('open');
    if (onClose[id]) onClose[id]();
  }
  if (afterPop) { const f = afterPop; afterPop = null; f(); }
});
document.querySelectorAll('[data-back]').forEach((b) => b.onclick = back);

/* ================= Suche nach Adressen (Transitous) ================= */
function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
let biasPos = '48.137,11.575'; // München als Standard-Mittelpunkt
async function geocode(text) {
  const u = `${API}/api/v1/geocode?language=de&place=${biasPos}&text=${encodeURIComponent(text)}`;
  const r = await fetch(u);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const seen = new Set();
  return (await r.json()).map((x) => {
    const areas = x.areas || [];
    const area = areas.find((a) => a.default) || areas.find((a) => a.matched);
    const street = x.street ? `${x.street}${x.houseNumber ? ' ' + x.houseNumber : ''}` : '';
    const name = x.type === 'ADDRESS' && street ? street : x.name;
    const sub = [x.zip, area && area.name].filter(Boolean).join(' ');
    const icon = x.type === 'STOP' ? '🚉' : x.type === 'ADDRESS' ? '🏘️' : '📍';
    return { name, sub, icon, lat: x.lat, lon: x.lon, label: sub ? `${name}, ${sub}` : name };
  }).filter((x) => { const k = x.label.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8);
}
function searchInto(input, box, onPick) {
  let seq = 0;
  input.oninput = debounce(async () => {
    const q = input.value.trim();
    if (q.length < 3) { box.hidden = true; return; }
    const my = ++seq;
    box.hidden = false; box.innerHTML = '<div class="spin">Suche …</div>';
    try {
      const res = await geocode(q);
      if (my !== seq) return;
      if (!res.length) { box.innerHTML = '<div class="spin">Nichts gefunden.</div>'; return; }
      box.innerHTML = '';
      res.forEach((r) => {
        const b = document.createElement('button'); b.className = 'item';
        b.innerHTML = `<span class="ico">${r.icon}</span><span class="txt"><span class="n">${esc(r.name)}</span><span class="a">${esc(r.sub)}</span></span>`;
        b.onclick = () => onPick(r);
        box.appendChild(b);
      });
    } catch (e) {
      if (my === seq) box.innerHTML = '<div class="spin">Suche gerade nicht erreichbar. Internet prüfen?</div>';
    }
  }, 350);
}

/* ================= Ort wählen ================= */
let pickTarget = 'from';
function openPick(which) {
  pickTarget = which;
  $('pickTitle').textContent = which === 'from' ? 'Von wo?' : 'Wohin?';
  $('pickSearch').value = ''; $('pickResults').hidden = true;
  const box = $('pickFavs'); box.innerHTML = '';
  if (!S.favs.length) box.innerHTML = '<div class="spin">Noch keine Orte. Über ⭐ kannst du welche anlegen.</div>';
  S.favs.forEach((f) => {
    const b = document.createElement('button'); b.className = 'item';
    b.innerHTML = `<span class="ico">${f.emoji || '📍'}</span><span class="txt"><span class="n">${esc(f.name)}</span>` +
      `<span class="a ${f.lat == null ? 'missing' : ''}">${esc(f.label || 'Adresse fehlt noch – antippen zum Eintragen')}</span></span>`;
    b.onclick = () => {
      if (f.lat == null) { editFor(f.id, which, true); return; }
      S[which] = { favId: f.id }; save(); render(); back();
    };
    box.appendChild(b);
  });
  openLayer('pickSheet');
}
searchInto($('pickSearch'), $('pickResults'), (r) => {
  S[pickTarget] = { name: r.name, sub: r.sub, lat: r.lat, lon: r.lon }; save(); render(); back();
});
$('pickGps').onclick = () => { S[pickTarget] = { gps: true }; save(); render(); back(); };
$('pickFrom').onclick = () => openPick('from');
$('pickTo').onclick = () => openPick('to');

/* ================= Orte verwalten ================= */
function renderFavList() {
  const box = $('favList'); box.innerHTML = '';
  if (!S.favs.length) box.innerHTML = '<div class="spin">Noch keine Orte.</div>';
  S.favs.forEach((f, i) => {
    const row = document.createElement('div'); row.className = 'item';
    row.innerHTML = `<span class="ico">${f.emoji || '📍'}</span><span class="txt"><span class="n">${esc(f.name)}</span>` +
      `<span class="a ${f.lat == null ? 'missing' : ''}">${esc(f.label || 'Adresse fehlt noch')}</span></span>`;
    const up = document.createElement('button'); up.className = 'small'; up.textContent = '▲'; up.disabled = i === 0;
    up.setAttribute('aria-label', 'Nach oben');
    up.onclick = () => { [S.favs[i - 1], S.favs[i]] = [S.favs[i], S.favs[i - 1]]; save(); renderFavList(); };
    const ed = document.createElement('button'); ed.className = 'small'; ed.textContent = 'Bearbeiten';
    ed.onclick = () => editFor(f.id, null, false);
    row.append(up, ed);
    box.appendChild(row);
  });
}
$('btnFavs').onclick = () => { renderFavList(); openLayer('favSheet'); };
$('favAdd').onclick = () => editFor(null, null, false);

let editing = null, editReturnTo = null;
// replace = true: Fenster „Ort wählen“ wird durch „Ort bearbeiten“ ersetzt
function editFor(id, returnTo, replace) {
  editReturnTo = returnTo;
  const f = id ? S.favs.find((x) => x.id === id) : null;
  editing = f ? { ...f } : { id: 'f' + Date.now(), name: '', emoji: '📍' };
  $('editTitle').textContent = f ? 'Ort bearbeiten' : 'Neuer Ort';
  $('editName').value = editing.name;
  $('editSearch').value = ''; $('editResults').hidden = true;
  $('editDelete').hidden = !f;
  renderEditChosen(); renderEmoji();
  if (replace) swapLayer('editSheet'); else openLayer('editSheet');
}
function renderEditChosen() {
  const c = $('editChosen');
  c.hidden = editing.lat == null;
  if (editing.lat != null) c.textContent = '✓ ' + editing.label;
}
function renderEmoji() {
  const box = $('editEmoji'); box.innerHTML = '';
  EMOJIS.forEach((e) => {
    const b = document.createElement('button'); b.textContent = e;
    b.classList.toggle('on', editing.emoji === e);
    b.onclick = () => { editing.emoji = e; renderEmoji(); };
    box.appendChild(b);
  });
}
searchInto($('editSearch'), $('editResults'), (r) => {
  editing.lat = r.lat; editing.lon = r.lon; editing.label = r.label;
  $('editResults').hidden = true; $('editSearch').value = '';
  renderEditChosen();
});
$('editSave').onclick = () => {
  const name = $('editName').value.trim();
  if (!name) { alert('Bitte einen Namen eingeben.'); return; }
  const f = { ...editing, name };
  const i = S.favs.findIndex((x) => x.id === f.id);
  if (i >= 0) S.favs[i] = f; else S.favs.push(f);
  if (editReturnTo && f.lat != null) S[editReturnTo] = { favId: f.id };
  save(); renderFavList(); render(); back();
};
$('editDelete').onclick = () => {
  if (!confirm(`„${editing.name}“ wirklich löschen?`)) return;
  S.favs = S.favs.filter((x) => x.id !== editing.id);
  for (const k of ['from', 'to']) if (S[k] && S[k].favId === editing.id) S[k] = null;
  save(); renderFavList(); render(); back();
};
$('exportBtn').onclick = async () => {
  const txt = JSON.stringify(S.favs);
  try { await navigator.clipboard.writeText(txt); alert('Deine Orte wurden in die Zwischenablage kopiert. Füge sie z. B. in eine Notiz ein.'); }
  catch (e) { prompt('Diesen Text kopieren und sicher aufbewahren:', txt); }
};
$('importBtn').onclick = () => {
  const txt = prompt('Exportierten Text hier einfügen. Achtung: Ersetzt deine aktuellen Orte.');
  if (!txt) return;
  try {
    const favs = JSON.parse(txt);
    if (!Array.isArray(favs) || !favs.every((f) => f && f.id && f.name)) throw new Error();
    S.favs = favs; S.from = S.to = null; save(); renderFavList(); render();
    alert(`${favs.length} Orte importiert.`);
  } catch (e) { alert('Das sieht nicht nach einem gültigen Export aus.'); }
};

/* ================= Einstellungen ================= */
const SET_FIELDS = { sPre: 'pre', sPost: 'post', sDirect: 'direct', sWalk: 'walk' };
const SET_BOOLS = { sOnlyMyRadl: 'onlyMyRadl', sReturn: 'respectReturn' };
function renderSettings() {
  for (const [id, k] of Object.entries(SET_FIELDS)) $(id).value = String(S.settings[k]).replace('.', ',');
  for (const [id, k] of Object.entries(SET_BOOLS)) $(id).checked = S.settings[k];
}
for (const [id, k] of Object.entries(SET_FIELDS)) $(id).onchange = (e) => {
  const v = parseFloat(String(e.target.value).replace(',', '.'));
  if (v > 0 && v < 200) { S.settings[k] = v; save(); render(); }
  renderSettings();
};
for (const [id, k] of Object.entries(SET_BOOLS)) $(id).onchange = (e) => { S.settings[k] = e.target.checked; save(); render(); };
$('sReset').onclick = () => {
  const keep = { bikePre: S.settings.bikePre, bikePost: S.settings.bikePost, voice: S.settings.voice };
  S.settings = { ...DEFAULT_SETTINGS, ...keep }; save(); renderSettings(); render();
};
$('btnSettings').onclick = () => { renderSettings(); openLayer('setSheet'); };

/* ================= Verbindungssuche ================= */
function buildQuery(a, b, when, arriveBy, cursor) {
  const st = S.settings, tg = S.toggles;
  const p = new URLSearchParams();
  p.set('fromPlace', `${a.lat},${a.lon}`);
  p.set('toPlace', `${b.lat},${b.lon}`);
  p.set('time', when.toISOString());
  if (arriveBy) p.set('arriveBy', 'true');
  if (cursor) p.set('pageCursor', cursor);
  const pre = ['WALK'], post = ['WALK'], direct = ['WALK'];
  if (tg.bike) { direct.push('BIKE'); if (st.bikePre) pre.push('BIKE'); if (st.bikePost) post.push('BIKE'); }
  if (tg.rental) { pre.push('RENTAL'); post.push('RENTAL'); direct.push('RENTAL'); }
  p.set('preTransitModes', pre.join(','));
  p.set('postTransitModes', post.join(','));
  p.set('directModes', direct.join(','));
  if (tg.rental) {
    for (const k of ['preTransit', 'postTransit', 'direct']) {
      p.set(`${k}RentalFormFactors`, 'BICYCLE');
      if (st.onlyMyRadl) p.set(`${k}RentalProviderGroups`, 'MyRadl');
    }
    if (!st.respectReturn) {
      p.set('ignorePreTransitRentalReturnConstraints', 'true');
      p.set('ignorePostTransitRentalReturnConstraints', 'true');
      p.set('ignoreDirectRentalReturnConstraints', 'true');
    }
  }
  p.set('maxPreTransitTime', String(Math.round(st.pre * 60)));
  p.set('maxPostTransitTime', String(Math.round(st.post * 60)));
  p.set('maxDirectTime', String(Math.round(st.direct * 60)));
  p.set('pedestrianSpeed', (st.walk / 3.6).toFixed(3));
  if (tg.dt) p.set('transitModes', DT_MODES.join(','));
  return p;
}
async function fetchPlan(params) {
  let r;
  try { r = await fetch(`${API}/api/v5/plan?${params}`); }
  catch (e) { throw new Error('Keine Verbindung zum Server. Bist du online?'); }
  if (!r.ok) {
    let msg = '';
    try { msg = (await r.json()).error || ''; } catch (e) { /* egal */ }
    throw new Error(`Der Routenplaner hat einen Fehler gemeldet (${r.status}). ${msg}`.trim());
  }
  return r.json();
}

let R = null;          // aktuelles Suchergebnis
let searchSeq = 0;
$('go').onclick = () => startSearch();
$('resRefresh').onclick = () => startSearch(true, R && R.places);

// places: {from, to} – Standard sind die Orte auf der Startseite
async function startSearch(again, places) {
  places = places || { from: S.from, to: S.to };
  const my = ++searchSeq;
  const when = T.mode === 'now' ? new Date() : new Date(T.date);
  const arriveBy = T.mode === 'arr';
  R = { loading: true, status: (places.from && places.from.gps) || (places.to && places.to.gps) ? 'Standort wird ermittelt …' : 'Verbindungen werden gesucht …',
    when, arriveBy, itins: [], direct: [], places };
  if (!again) openLayer('scrResults');
  renderResults();
  try {
    const a = await resolvePlace(places.from);
    const b = await resolvePlace(places.to);
    if (my !== searchSeq) return;
    R.a = a; R.b = b; R.status = 'Verbindungen werden gesucht …'; renderResults();
    biasPos = `${a.lat.toFixed(3)},${a.lon.toFixed(3)}`;
    const data = await fetchPlan(buildQuery(a, b, when, arriveBy));
    if (my !== searchSeq) return;
    R.itins = sortIt(data.itineraries || []);
    R.direct = bestDirects(data.direct || []);
    R.prev = data.previousPageCursor; R.next = data.nextPageCursor;
  } catch (e) {
    if (my !== searchSeq) return;
    R.error = e.message || String(e);
  }
  R.loading = false;
  renderResults();
}
async function loadMore(dir) {
  const cursor = dir === 'prev' ? R.prev : R.next;
  if (!cursor || R.paging) return;
  R.paging = dir; renderResults();
  try {
    const data = await fetchPlan(buildQuery(R.a, R.b, R.when, R.arriveBy, cursor));
    const known = new Set(R.itins.map((x) => x.id));
    const add = (data.itineraries || []).filter((x) => !known.has(x.id));
    R.itins = sortIt(R.itins.concat(add));
    if (dir === 'prev') R.prev = data.previousPageCursor; else R.next = data.nextPageCursor;
    if (!add.length) { if (dir === 'prev') R.prev = null; else R.next = null; }
  } catch (e) { alert(e.message); }
  R.paging = null; renderResults();
}
const sortIt = (list) => list.slice().sort((x, y) => new Date(x.startTime) - new Date(y.startTime) || x.duration - y.duration);
// Je Art (zu Fuß, eigenes Rad, Leihrad) nur die schnellste Direktverbindung
function bestDirects(list) {
  const best = {};
  for (const it of list) {
    const k = it.legs.some((l) => l.mode === 'RENTAL') ? 'RENTAL' : it.legs.some((l) => l.mode === 'BIKE') ? 'BIKE' : 'WALK';
    if (!best[k] || it.duration < best[k].duration) best[k] = it;
  }
  return ['BIKE', 'RENTAL', 'WALK'].filter((k) => best[k]).map((k) => ({ kind: k, it: best[k] }));
}
const usesLong = (it) => it.legs.some((l) => LONG_MODES.includes(l.mode));
const isCancelled = (it) => it.legs.some((l) => l.cancelled);
// Lesbare Schriftfarbe: Schwarz oder Weiß, je nachdem was auf der Linienfarbe besser zu lesen ist
function lum(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return null;
  const v = [0, 2, 4].map((i) => parseInt(m[1].substr(i, 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
}
const contrast = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
function lineChip(l) {
  const name = l.displayName || l.routeShortName || l.tripShortName || modeInfo(l.mode)[1];
  const bg = l.routeColor && lum(l.routeColor) != null ? '#' + l.routeColor : (MODE_COLORS[l.mode] || '#4a5a55');
  let fg = l.routeTextColor && lum(l.routeTextColor) != null ? '#' + l.routeTextColor : '#ffffff';
  const lb = lum(bg);
  if (contrast(lb, lum(fg)) < 3) fg = contrast(lb, 0) > contrast(lb, 1) ? '#000000' : '#ffffff';
  return `<span class="line" style="background:${esc(bg)};color:${esc(fg)}">${esc(name)}</span>`;
}
function chipsHtml(it) {
  const out = [];
  for (const l of it.legs) {
    if (isTransit(l)) out.push(lineChip(l));
    else if (l.mode === 'WALK') { if (l.duration >= 180 || it.legs.length === 1) out.push(`<span class="mini">🚶${Math.round(l.duration / 60)}</span>`); }
    else out.push(`<span class="mini">${modeInfo(l.mode)[0]}${Math.round(l.duration / 60)}</span>`);
  }
  return out.join('<span class="sep">›</span>');
}
const DIRECT_LABEL = { BIKE: ['🚴', 'Eigenes Rad'], RENTAL: ['🚲', 'Leihrad'], WALK: ['🚶', 'Zu Fuß'] };
function renderResults() {
  if (!R) return;
  $('resTitle').textContent = R.a && R.b ? `${R.a.name} → ${R.b.name}` : `${placeText(S.from).val} → ${placeText(S.to).val}`;
  const ws = `${R.arriveBy ? 'Ankunft' : 'Abfahrt'} ${dayLabel(R.when) === 'Heute' ? 'heute' : dayLabel(R.when)} ${fmtT(R.when)}`;
  $('resSub').textContent = T.mode === 'now' && !R.arriveBy ? `Ab jetzt (${fmtT(R.when)})` : ws;
  const box = $('resList');
  if (R.loading) { box.innerHTML = `<div class="spin big">${esc(R.status)}</div>`; return; }
  if (R.error) {
    box.innerHTML = `<div class="errbox"><p>${esc(R.error)}</p><div class="toolbar"><button class="primary" id="retry">Nochmal versuchen</button></div></div>`;
    $('retry').onclick = () => startSearch(true, R.places);
    return;
  }
  let h = '';
  if (R.direct.length) {
    h += '<div class="dayhdr" style="margin-top:4px">Ohne Bahn</div><div class="directs">';
    R.direct.forEach((d, i) => {
      const dist = d.it.legs.reduce((s, l) => s + (l.distance || 0), 0);
      h += `<button class="direct" data-direct="${i}"><b>${DIRECT_LABEL[d.kind][0]} ${fmtDur(d.it.duration)}</b><span>${DIRECT_LABEL[d.kind][1]}${dist ? ' · ' + fmtDist(dist) : ''}</span></button>`;
    });
    h += '</div>';
  }
  if (R.prev) h += `<button class="more" id="morePrev">${R.paging === 'prev' ? 'Lädt …' : '↑ Frühere Verbindungen'}</button>`;
  if (!R.itins.length) {
    h += `<div class="errbox" style="margin-top:10px"><p>Keine Verbindung mit Bahn oder Bus gefunden.</p><p class="hint">Tipp: Zeit ändern oder mehr Minuten für erste/letzte Meile in den Einstellungen erlauben.</p></div>`;
  }
  let lastDay = null;
  R.itins.forEach((it, i) => {
    const st = new Date(it.startTime);
    const label = dayLabel(st);
    if (label !== lastDay && (lastDay !== null || label !== 'Heute')) h += `<div class="dayhdr">${esc(label)}</div>`;
    lastDay = label;
    const first = it.legs.find(isTransit);
    const lastLeg = it.legs[it.legs.length - 1];
    const firstLeg = it.legs[0];
    let meta = '';
    if (first) {
      const tr = first.from.track ? ` · Gl. ${esc(first.from.track)}` : '';
      meta = `${esc(lineName(first))} um ${timeHtml(first.startTime, first.scheduledStartTime, first.realTime)} ab ${esc(first.from.name)}${tr}`;
    }
    const badges = (isCancelled(it) ? '<span class="badge x">Fällt aus</span>' : '') +
      (usesLong(it) ? '<span class="badge fv">Fernverkehr</span>' : '<span class="badge dt">🎫 D-Ticket</span>');
    h += `<button class="conn${isCancelled(it) ? ' cancelled' : ''}" data-it="${i}">
      <div class="ctimes"><b>${timeHtml(firstLeg.startTime, firstLeg.scheduledStartTime, firstLeg.realTime)}</b> → <b>${timeHtml(lastLeg.endTime, lastLeg.scheduledEndTime, lastLeg.realTime)}</b><span class="dur">${fmtDur(it.duration)}</span></div>
      <div class="chips">${chipsHtml(it)}</div>
      <div class="cmeta">${meta}</div>
      <div class="cmeta">${it.transfers === 0 ? 'Ohne Umstieg' : it.transfers === 1 ? '1× Umsteigen' : it.transfers + '× Umsteigen'}${badges}</div>
    </button>`;
  });
  if (R.next) h += `<button class="more" id="moreNext">${R.paging === 'next' ? 'Lädt …' : '↓ Spätere Verbindungen'}</button>`;
  h += '<p class="note">„🎫 D-Ticket“ heißt: nur Nahverkehr. Zeiten in Grün sind live bestätigt, Rot zeigt Verspätung.</p>';
  box.innerHTML = h;
  box.querySelectorAll('[data-it]').forEach((b) => b.onclick = () => openDetail(R.itins[+b.dataset.it]));
  box.querySelectorAll('[data-direct]').forEach((b) => b.onclick = () => openDetail(R.direct[+b.dataset.direct].it));
  if ($('morePrev')) $('morePrev').onclick = () => loadMore('prev');
  if ($('moreNext')) $('moreNext').onclick = () => loadMore('next');
}
function lineName(l) {
  const n = l.displayName || l.routeShortName || l.tripShortName || '';
  return n || modeInfo(l.mode)[1];
}

/* ================= Verbindungsdetails ================= */
let D = null;   // angezeigte Verbindung
let NAV = null; // laufende Navigation (nav.js)
function stopName(pl, isStart, isEnd) {
  if (pl.name === 'START' || (isStart && !pl.name)) return R && R.a ? R.a.name : 'Start';
  if (pl.name === 'END' || (isEnd && !pl.name)) return R && R.b ? R.b.name : 'Ziel';
  return pl.name || 'Abstellort';
}
// geo:-Link: Android fragt, mit welcher Karten-App (z. B. Organic Maps, OsmAnd) geöffnet wird – kein Google
function navLink(pl, name) {
  const label = encodeURIComponent(name || 'Ziel');
  return `<a class="act" href="geo:${pl.lat},${pl.lon}?q=${pl.lat},${pl.lon}(${label})">In Karten-App öffnen ↗</a>`;
}
function trackHtml(pl) {
  if (!pl.track && !pl.scheduledTrack) return '';
  const changed = pl.track && pl.scheduledTrack && pl.track !== pl.scheduledTrack;
  return `<div class="tr">Gl. ${changed ? `<span class="late">${esc(pl.track)}</span> statt ${esc(pl.scheduledTrack)}` : esc(pl.track || pl.scheduledTrack)}</div>`;
}
function stopRow(timeA, timeS, rt, name, color, extra) {
  return `<div class="stop" style="--c:${color}"><div class="tt">${timeHtml(timeA, timeS, rt)}</div><div><div class="dot"></div></div>
    <div><div class="nn">${esc(name)}</div>${extra || ''}</div></div>`;
}
function legColor(l) {
  if (!isTransit(l)) return STREET_COLORS[l.mode] || '#6b7772';
  return l.routeColor && lum(l.routeColor) != null ? '#' + l.routeColor : (MODE_COLORS[l.mode] || '#4a5a55');
}
function renderDetail(it) {
  const legs = it.legs, n = legs.length;
  let h = `<div class="dsum"><b>${timeHtml(legs[0].startTime, legs[0].scheduledStartTime, legs[0].realTime)} → ${timeHtml(legs[n - 1].endTime, legs[n - 1].scheduledEndTime, legs[n - 1].realTime)}</b>
    <span class="dur">${fmtDur(it.duration)} · ${it.transfers === 0 ? 'ohne Umstieg' : it.transfers + '× Umsteigen'}</span></div>
    <button class="navgo" id="navGo">▶ Fahrt starten</button><div class="legs">`;
  legs.forEach((l, i) => {
    const c = legColor(l);
    const fromName = stopName(l.from, i === 0, false);
    const toName = stopName(l.to, false, i === n - 1);
    // Haltepunkt am Anfang dieses Abschnitts (nur beim ersten oder wenn vorher kein Halt gezeigt wurde)
    if (i === 0 || isTransit(l)) h += stopRow(l.startTime, l.scheduledStartTime, l.realTime, fromName, c, isTransit(l) ? trackHtml(l.from) : '');

    if (isTransit(l)) {
      const stops = l.intermediateStops || [];
      const agency = l.agencyName ? esc(l.agencyName) + ' · ' : '';
      h += `<div class="seg2" data-leg="${i}" style="--c:${c}"><div></div><div><div class="bar"></div></div><div class="body">
        <div class="hd">${lineChip(l)} ${l.headsign ? 'Richtung ' + esc(l.headsign) : ''}</div>
        <div class="sm">${agency}${fmtDur(l.duration)}${l.cancelled ? ' · <span class="late">fällt aus</span>' : ''}${LONG_MODES.includes(l.mode) ? ' · <span style="color:var(--warn)">nicht im D-Ticket</span>' : ''}</div>
        ${stops.length ? `<details><summary>${stops.length} Zwischenhalt${stops.length > 1 ? 'e' : ''}</summary><ol>${stops.map((s) =>
          `<li><b>${esc(fmtT(s.scheduledDeparture || s.scheduledArrival || s.departure || s.arrival))}</b>${esc(s.name)}</li>`).join('')}</ol></details>` : ''}
      </div></div>`;
      h += stopRow(l.endTime, l.scheduledEndTime, l.realTime, toName, c, trackHtml(l.to));
    } else {
      const dist = l.distance ? ' · ' + fmtDist(l.distance) : '';
      let hd = '', acts = '';
      if (l.mode === 'WALK') {
        hd = `🚶 ${fmtDur(l.duration)} zu Fuß${dist}`;
        acts = navLink(l.to, toName);
      } else if (l.mode === 'BIKE') {
        hd = `🚴 ${fmtDur(l.duration)} mit dem eigenen Rad${dist}`;
        acts = navLink(l.to, toName);
      } else if (l.mode === 'RENTAL') {
        const r = l.rental || {};
        const ebike = r.propulsionType && r.propulsionType !== 'HUMAN' ? ' (E-Bike)' : '';
        hd = `🚲 ${esc(r.systemName || 'Leihrad')}${ebike}: ${fmtDur(l.duration)}${dist}`;
        const station = r.fromStationName ? `<div class="sm">Ausleihen an „${esc(r.fromStationName)}“${r.toStationName ? `, zurückgeben an „${esc(r.toStationName)}“` : ''}</div>` : '';
        hd += station;
        const uri = r.rentalUriAndroid || r.rentalUriWeb;
        if (uri) acts += `<a class="act" href="${esc(uri)}" target="_blank" rel="noopener">Rad ausleihen ↗</a>`;
        acts += navLink(l.to, toName);
      } else {
        hd = `${modeInfo(l.mode)[0]} ${fmtDur(l.duration)}${dist}`;
      }
      h += `<div class="seg2 ${l.mode === 'WALK' ? 'walk' : ''}" data-leg="${i}" style="--c:${c}"><div></div><div><div class="bar"></div></div><div class="body">
        <div class="hd">${hd}</div><div class="acts">${acts}</div></div></div>`;
      const nextIsTransit = i < n - 1 && isTransit(legs[i + 1]);
      if (i === n - 1) h += stopRow(l.endTime, l.scheduledEndTime, l.realTime, toName, c, '');
      else if (!nextIsTransit && legs[i + 1].mode !== l.mode) h += stopRow(l.endTime, l.scheduledEndTime, false, toName, c, '');
    }
  });
  h += '</div><p class="note">Tippe auf einen Abschnitt, um ihn auf der Karte zu sehen. „In Karten-App öffnen“ übergibt das Ziel an deine Navi-App (z. B. Organic Maps).</p>';
  $('detBody').innerHTML = h;
  $('detBody').scrollTop = 0;
  $('navGo').onclick = () => startNav(it);
  $('detBody').querySelectorAll('[data-leg]').forEach((el) => el.onclick = (e) => {
    if (e.target.closest('a, summary, details')) return;
    focusLeg(+el.dataset.leg);
  });
}
function openDetail(it) {
  D = it;
  $('mapWrap').classList.remove('big');
  openLayer('scrDetail');
  renderDetail(it);
  ensureMap().then(() => { if (!map) return; map.resize(); drawRoute(it); fitRoute(false); });
  startTracking();
}
onClose.scrDetail = () => stopTracking();

/* ================= Karte ================= */
let map = null, mapReady = null;
function decodePolyline(str, precision) {
  const f = Math.pow(10, precision || 6);
  const out = []; let i = 0, lat = 0, lon = 0;
  while (i < str.length) {
    for (let k = 0; k < 2; k++) {
      let shift = 0, result = 0, b;
      do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
      const d = (result & 1) ? ~(result >> 1) : (result >> 1);
      if (k === 0) lat += d; else lon += d;
    }
    out.push([lon / f, lat / f]);
  }
  return out;
}
const BLANK_STYLE = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#e8eeec' } }] };
function ensureMap() {
  if (mapReady) return mapReady;
  mapReady = new Promise((resolve) => {
    if (!window.maplibregl) { resolve(); return; }
    let done = false;
    const finish = () => { if (done) return; done = true; setupLayers(); resolve(); };
    try {
      map = new maplibregl.Map({ container: 'map', style: MAP_STYLE, center: [11.575, 48.137], zoom: 12,
        attributionControl: { compact: true }, dragRotate: true, pitchWithRotate: true });
    } catch (e) {
      // Gerät/Browser kann keine Karte zeichnen (kein WebGL) → Details trotzdem zeigen
      map = null;
      $('mapWrap').classList.add('nomap');
      locMsg('Die Karte kann auf diesem Gerät nicht angezeigt werden.');
      resolve(); return;
    }
    map.on('rotate', updateNorth); map.on('pitch', updateNorth);
    map.on('load', finish);
    // Kartenstil nicht ladbar (offline) → einfache Fläche, Route trotzdem sichtbar
    map.on('error', () => { if (!done && !map.isStyleLoaded()) { map.setStyle(BLANK_STYLE); map.once('style.load', finish); } });
    setTimeout(() => { if (!done) { map.setStyle(BLANK_STYLE); map.once('style.load', finish); } }, 12000);
    map.on('dragstart', () => setFollow(false));
  });
  return mapReady;
}
function setupLayers() {
  map.addSource('route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addSource('stops', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({ id: 'route-casing', type: 'line', source: 'route', filter: ['!=', ['get', 'walk'], 1],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 9 } });
  map.addLayer({ id: 'route-line', type: 'line', source: 'route', filter: ['!=', ['get', 'walk'], 1],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': 5 } });
  map.addLayer({ id: 'route-walk', type: 'line', source: 'route', filter: ['==', ['get', 'walk'], 1],
    layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#4f5b57', 'line-width': 4, 'line-dasharray': [0.1, 1.8] } });
  map.addLayer({ id: 'stops', type: 'circle', source: 'stops',
    paint: { 'circle-radius': 5, 'circle-color': '#ffffff', 'circle-stroke-width': 3, 'circle-stroke-color': ['get', 'color'] } });
}
let routeBounds = null, legBounds = [], endMarkers = [];
function drawRoute(it) {
  if (!map || !map.getSource('route')) return;
  const feats = [], stops = [];
  routeBounds = new maplibregl.LngLatBounds();
  legBounds = [];
  it.legs.forEach((l, i) => {
    let coords = l.legGeometry && l.legGeometry.points ? decodePolyline(l.legGeometry.points, l.legGeometry.precision) : [];
    if (coords.length < 2) coords = [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat]];
    const lb = new maplibregl.LngLatBounds();
    coords.forEach((c) => { lb.extend(c); routeBounds.extend(c); });
    legBounds[i] = lb;
    feats.push({ type: 'Feature', properties: { color: legColor(l), walk: l.mode === 'WALK' ? 1 : 0 }, geometry: { type: 'LineString', coordinates: coords } });
    if (isTransit(l)) {
      stops.push({ type: 'Feature', properties: { color: legColor(l) }, geometry: { type: 'Point', coordinates: [l.from.lon, l.from.lat] } });
      stops.push({ type: 'Feature', properties: { color: legColor(l) }, geometry: { type: 'Point', coordinates: [l.to.lon, l.to.lat] } });
    }
  });
  map.getSource('route').setData({ type: 'FeatureCollection', features: feats });
  map.getSource('stops').setData({ type: 'FeatureCollection', features: stops });
  endMarkers.forEach((m) => m.remove());
  const first = it.legs[0].from, last = it.legs[it.legs.length - 1].to;
  endMarkers = [mkPin(first, '#1f6f5c', 'A'), mkPin(last, '#b3261e', 'B')];
}
function mkPin(pl, color, txt) {
  const el = document.createElement('div');
  el.style.cssText = `width:26px;height:26px;border-radius:50%;background:${color};color:#fff;font:700 13px system-ui;display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)`;
  el.textContent = txt;
  return new maplibregl.Marker({ element: el }).setLngLat([pl.lon, pl.lat]).addTo(map);
}
function fitBoundsSafe(b, animate) {
  if (!map || !b || b.isEmpty()) return;
  map.fitBounds(b, { padding: { top: 60, bottom: 30, left: 40, right: 70 }, maxZoom: 17, duration: animate ? 600 : 0 });
}
function fitRoute(animate) { setFollow(false); fitBoundsSafe(routeBounds, animate); }
function focusLeg(i) {
  if (!map) return;
  setFollow(false);
  fitBoundsSafe(legBounds[i], true);
}
$('btnFit').onclick = () => fitRoute(true);
// Kompass-Knopf: zeigt, wo Norden ist; Antippen richtet die Karte wieder nach Norden aus
function updateNorth() {
  if (!map) return;
  const b = map.getBearing(), p = map.getPitch();
  $('btnNorth').hidden = Math.abs(b) < 0.5 && p < 0.5;
  $('northArrow').style.transform = `rotate(${-b}deg)`;
}
$('btnNorth').onclick = () => { if (map) map.easeTo({ bearing: 0, pitch: 0, duration: 400 }); };
$('btnBig').onclick = () => {
  $('mapWrap').classList.toggle('big');
  setTimeout(() => { if (map) map.resize(); }, 220);
};

/* ================= Live-Standort mit Blickrichtung ================= */
let watchId = null, meMarker = null, meEl = null, meOnMap = false, lastFix = null, follow = false;
let heading = null, shownHeading = null, compassSeen = false, headingRaf = 0;
const CONE_SVG = `<svg class="cone" viewBox="0 0 64 64" aria-hidden="true"><defs><radialGradient id="cg" cx="50%" cy="100%" r="100%">
  <stop offset="0" stop-color="#1a73e8" stop-opacity=".55"/><stop offset="1" stop-color="#1a73e8" stop-opacity="0"/></radialGradient></defs>
  <path d="M32 32 L14 2 A34 34 0 0 1 50 2 Z" fill="url(#cg)"/></svg>`;
function locMsg(t) {
  if (!t && $('mapWrap').classList.contains('nomap')) t = 'Die Karte kann auf diesem Gerät nicht angezeigt werden.';
  $('locMsg').hidden = !t; $('locMsg').textContent = t || '';
}
function startTracking() {
  if (!navigator.geolocation || watchId != null) return;
  watchId = navigator.geolocation.watchPosition(onFix, (e) => {
    if (e.code === 1) locMsg('Standort nicht erlaubt – in Chrome bei dieser Seite erlauben, um dich auf der Karte zu sehen.');
  }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 30000 });
  window.addEventListener('deviceorientationabsolute', onOrient);
  window.addEventListener('deviceorientation', onOrient);
}
function stopTracking() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  window.removeEventListener('deviceorientationabsolute', onOrient);
  window.removeEventListener('deviceorientation', onOrient);
  setFollow(false); locMsg('');
}
function onFix(p) {
  lastFix = p.coords; locMsg('');
  if (NAV) navFix(p.coords);
  if (!map || !window.maplibregl) return;
  if (!meMarker) {
    meEl = document.createElement('div'); meEl.className = 'me';
    meEl.innerHTML = CONE_SVG + '<div class="pt"></div>';
    meMarker = new maplibregl.Marker({ element: meEl, rotationAlignment: 'map', pitchAlignment: 'map' });
  }
  meMarker.setLngLat([p.coords.longitude, p.coords.latitude]);
  if (!meOnMap) { meMarker.addTo(map); meOnMap = true; }
  // Ohne Kompass: Bewegungsrichtung aus dem GPS nehmen
  if (!compassSeen && p.coords.heading != null && !isNaN(p.coords.heading) && (p.coords.speed || 0) > 0.7) setHeading(p.coords.heading);
  if (follow && !NAV) map.easeTo({ center: [p.coords.longitude, p.coords.latitude], duration: 500 });
}
function onOrient(e) {
  let h = null;
  if (typeof e.webkitCompassHeading === 'number') h = e.webkitCompassHeading;           // iPhone
  else if (e.absolute && typeof e.alpha === 'number') h = 360 - e.alpha;                 // Android
  if (h == null) return;
  const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
  compassSeen = true;
  setHeading((h + so + 360) % 360);
}
function setHeading(h) {
  if (heading == null) heading = h;
  else { const diff = ((h - heading + 540) % 360) - 180; heading = (heading + diff * 0.35 + 360) % 360; }
  if (!headingRaf) headingRaf = requestAnimationFrame(() => {
    headingRaf = 0;
    if (!meMarker || !meEl) return;
    if (shownHeading == null || Math.abs(((heading - shownHeading + 540) % 360) - 180) > 1) {
      meMarker.setRotation(heading); shownHeading = heading;
    }
    meEl.classList.add('has-heading');
  });
}
function setFollow(on) {
  follow = on;
  $('btnLocate').classList.toggle('on', on);
}
$('btnLocate').onclick = async () => {
  // iPhone verlangt eine Erlaubnis für den Kompass
  if (window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === 'function') {
    try { await DeviceOrientationEvent.requestPermission(); } catch (e) { /* egal */ }
  }
  startTracking();
  if (!lastFix || !map) { locMsg('Standort wird gesucht …'); setFollow(true); return; }
  setFollow(true);
  map.easeTo({ center: [lastFix.longitude, lastFix.latitude], zoom: Math.max(map.getZoom(), 16.5), duration: 600 });
};

/* ================= Start ================= */
render();
renderTime();
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
