'use strict';
/* Rad + Bahn – Navigation mit Sprachansagen.
   Nutzt die Wegstücke (steps) von Transitous. Die Abbiegerichtung wird aus der Geometrie berechnet,
   weil Transitous dort überall nur „CONTINUE“ liefert. Läuft nur, solange die App im Vordergrund ist. */

/* ================= Geometrie ================= */
const EARTH = 6371000, RAD = Math.PI / 180;
// Punkte als [lon, lat]
function distM(a, b) {
  const x = (b[0] - a[0]) * Math.cos((a[1] + b[1]) / 2 * RAD), y = b[1] - a[1];
  return Math.sqrt(x * x + y * y) * RAD * EARTH;
}
function bearingDeg(a, b) {
  const x = (b[0] - a[0]) * Math.cos((a[1] + b[1]) / 2 * RAD), y = b[1] - a[1];
  return (Math.atan2(x, y) / RAD + 360) % 360;
}
const angDiff = (a, b) => ((b - a + 540) % 360) - 180; // >0 = rechts

// Punkt auf der Linie nach d Metern
function pointAt(L, d) {
  const c = L.cum, n = c.length;
  if (d <= 0) return L.pts[0];
  if (d >= c[n - 1]) return L.pts[n - 1];
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid] <= d) lo = mid; else hi = mid; }
  const seg = c[hi] - c[lo], t = seg ? (d - c[lo]) / seg : 0, a = L.pts[lo], b = L.pts[hi];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
const bearingAt = (L, d, back, fwd) => bearingDeg(pointAt(L, d - back), pointAt(L, d + fwd));

// Position auf die Linie projizieren → wie weit entlang, wie weit daneben
function projectOn(L, pos, prevAlong) {
  const mx = Math.cos(pos[1] * RAD) * RAD * EARTH, my = RAD * EARTH;
  let best = null;
  for (let i = 0; i < L.pts.length - 1; i++) {
    const a = L.pts[i], b = L.pts[i + 1];
    const ax = (a[0] - pos[0]) * mx, ay = (a[1] - pos[1]) * my;
    const dx = (b[0] - a[0]) * mx, dy = (b[1] - a[1]) * my, len2 = dx * dx + dy * dy;
    let t = len2 ? -(ax * dx + ay * dy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    const along = L.cum[i] + t * (L.cum[i + 1] - L.cum[i]);
    // Bei Schleifen nicht nach hinten springen
    const score = off + (prevAlong != null && along < prevAlong - 25 ? 25 : 0);
    if (!best || score < best.score) best = { score, off, along };
  }
  return best || { off: Infinity, along: 0 };
}

/* ================= Abschnitte vorbereiten ================= */
// „in die Arcisstraße“, „in den Isarradweg“, „auf den Königsplatz“
function streetPrep(name) {
  if (/(straße|strasse|gasse|allee|chaussee|promenade|zeile|brücke|unterführung|passage)$/i.test(name)) return 'in die ' + name;
  if (/(weg|ring|damm|steig|pfad|graben|anger|steg|kai|tunnel)$/i.test(name)) return 'in den ' + name;
  if (/(platz|markt|hof)$/i.test(name)) return 'auf den ' + name;
  return 'auf ' + name;
}
function manText(m) {
  if (m.kind === 'stairs') return 'Treppe nehmen';
  const side = m.delta > 0 ? 'rechts' : 'links', a = Math.abs(m.delta);
  const st = m.street ? ' ' + streetPrep(m.street) : '';
  if (a < 30) return 'Geradeaus weiter' + st;
  if (a < 60) return `Leicht ${side} halten${st}`;
  if (a < 135) return `${side[0].toUpperCase() + side.slice(1)} abbiegen${st}`;
  return `Scharf ${side} abbiegen${st}`;
}
const lc = (t) => (/^(Treppe|Beschilderung)/.test(t) ? t : t[0].toLowerCase() + t.slice(1));
// Interne Gang-/Treppen-Codes in Bahnhöfen (z. B. „TH01“, „UB03“) sind keine Straßennamen
const realName = (n) => (n && !/^[A-ZÄÖÜ]{1,4}\s?-?\d{1,3}[A-Z]?$/.test(n.trim()) ? n.trim() : '');
// Uhrzeit zum Vorlesen: „8 Uhr 39“
function speakTime(iso) { const d = new Date(iso); return `${d.getHours()} Uhr${d.getMinutes() ? ' ' + d.getMinutes() : ''}`; }

function buildStreetLeg(l, prevLeg, nextLeg) {
  const steps = (l.steps || []).filter((s) => s.polyline && s.polyline.points);
  let pts = [];
  const stepStart = [];
  if (steps.length) {
    steps.forEach((s) => {
      const p = decodePolyline(s.polyline.points, s.polyline.precision);
      let start = pts.length;
      if (pts.length && p.length && distM(pts[pts.length - 1], p[0]) < 1) { p.shift(); start = pts.length - 1; }
      pts = pts.concat(p);
      stepStart.push(Math.max(0, Math.min(start, pts.length - 1)));
    });
  } else if (l.legGeometry && l.legGeometry.points) {
    pts = decodePolyline(l.legGeometry.points, l.legGeometry.precision);
  }
  if (pts.length < 2) pts = [[l.from.lon, l.from.lat], [l.to.lon, l.to.lat]];
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + distM(pts[i - 1], pts[i]));
  const L = { type: 'street', l, mode: l.mode, pts, cum, total: cum[cum.length - 1], along: 0, off: 0, said: {} };
  const bike = l.mode !== 'WALK';
  L.far = bike ? 120 : 50; L.near = bike ? 35 : 15; L.arrive = bike ? 25 : 15;
  L.speed = l.distance && l.duration ? l.distance / l.duration : bike ? 4.2 : S.settings.walk / 3.6;

  // Kandidaten: Wechsel des OSM-Wegs (dort ist meist eine Kreuzung)
  const raw = [];
  let curName = steps[0] ? realName(steps[0].streetName) : '';
  for (let k = 1; k < steps.length; k++) {
    const at = cum[stepStart[k]] || 0, s = steps[k];
    const name = realName(s.streetName);
    if (at < 6 || at > L.total - 6) { if (name) curName = name; continue; }
    const stairs = s.relativeDirection === 'STAIRS' && steps[k - 1].relativeDirection !== 'STAIRS';
    const delta = angDiff(bearingAt(L, at, 15, 0), bearingAt(L, at, 0, 15));
    const nameChange = !!name && name !== curName;
    if (Math.abs(delta) >= 30 || nameChange || stairs) {
      // Ohne Namen (Gehweg, Weg): nächsten Namen in Kürze nehmen
      let street = name;
      for (let j = k + 1; !street && j < steps.length && (cum[stepStart[j]] || 0) - at < 40; j++) street = realName(steps[j].streetName);
      raw.push({ at, delta, nameChange, stairs, street, onStreet: curName });
    }
    if (name) curName = name;
  }
  // Dicht beieinander liegende Punkte zusammenfassen (z. B. Zickzack an Fußgängerampeln)
  const man = [];
  for (let i = 0; i < raw.length;) {
    let j = i;
    while (j + 1 < raw.length && raw[j + 1].at - raw[j].at < 15 && !raw[j + 1].stairs && !raw[i].stairs) j++;
    const first = raw[i], last = raw[j];
    const delta = i === j ? first.delta : angDiff(bearingAt(L, first.at, 15, 0), bearingAt(L, last.at, 0, 15));
    const nameChange = raw.slice(i, j + 1).some((r) => r.nameChange);
    // Name der Straße, auf die man abbiegt – nicht nennen, wenn man schon auf ihr ist
    let street = last.street;
    if (street && street === first.onStreet) street = '';
    if (first.stairs) man.push({ at: first.at, kind: 'stairs', delta: 0 });
    else if (Math.abs(delta) >= 30 || nameChange) man.push({ at: first.at, kind: 'turn', delta, street });
    i = j + 1;
  }
  // Im Bahnhof: statt Gängen und Treppen einmal „der Beschilderung folgen“
  const prevL = prevLeg, nextL = nextLeg;
  if (nextL && isTransit(nextL)) {
    const st = man.find((m) => m.kind === 'stairs' && m.at > L.total - 150);
    if (st) {
      man.splice(man.indexOf(st));
      const tr = nextL.from.track ? ` zu Gleis ${nextL.from.track}` : '';
      man.push({ at: st.at, kind: 'station', delta: 0, text: `Beschilderung${tr} folgen` });
    }
  }
  if (prevL && isTransit(prevL)) {
    const lastSt = man.filter((m) => m.kind === 'stairs' && m.at < 150).pop();
    if (lastSt) { man.splice(0, man.indexOf(lastSt) + 1); L.exitFirst = true; }
  }
  man.forEach((m) => { if (!m.text) m.text = manText(m); });
  L.man = man;
  return L;
}
function buildTransitLeg(l) {
  return { type: 'transit', l, said: {},
    stops: (l.intermediateStops || []).map((s) => ({ name: s.name, pos: [s.lon, s.lat],
      t: new Date(s.departure || s.arrival || s.scheduledDeparture || s.scheduledArrival).getTime() })),
    from: [l.from.lon, l.from.lat], to: [l.to.lon, l.to.lat],
    dep: new Date(l.startTime).getTime(), arr: new Date(l.endTime).getTime() };
}
function buildLeg(l, i, legs) {
  if (isTransit(l)) return buildTransitLeg(l);
  return buildStreetLeg(l, legs[i - 1], legs[i + 1]);
}

/* ================= Texte ================= */
function spokenLine(l) {
  const n = lineName(l);
  return /^\d/.test(n) ? `${modeInfo(l.mode)[1]} ${n}` : n;
}
// Entfernungen zum Vorlesen: gerundet, „In 50 Metern“, „1,5 Kilometer“
const roundM = (m) => (m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50);
const kmTxt = (m) => String(Math.round(m / 100) / 10).replace('.', ',');
function speakDist(m) { // nach „In“
  if (m < 950) return `${roundM(m)} Metern`;
  const k = kmTxt(m); return k === '1' ? 'einem Kilometer' : `${k} Kilometern`;
}
const speakLen = (m) => (m < 950 ? `${roundM(m)} Meter` : `${kmTxt(m)} Kilometer`);
function legTarget(i) {
  const legs = NAV.it.legs, l = legs[i], next = legs[i + 1];
  if (!next) return 'zum Ziel';
  if (isTransit(next)) return `zur Haltestelle ${next.from.name}`;
  if (next.mode === 'RENTAL') return `zur ${next.rental && next.rental.systemName || 'Leihrad'}-Station ${next.rental && next.rental.fromStationName || next.from.name || ''}`.trim();
  if (l.mode === 'RENTAL') return l.rental && l.rental.toStationName ? `zur Station ${l.rental.toStationName}` : 'zum Abstellort';
  return `nach ${stopName(l.to, false, false)}`;
}
function departText(l) {
  const tr = l.from.track ? `, Gleis ${l.from.track}` : '';
  return `${spokenLine(l)}${l.headsign ? ' Richtung ' + l.headsign : ''}, Abfahrt ${speakTime(l.startTime)}${tr}`;
}
function introText(i) {
  const l = NAV.it.legs[i], L = NAV.legs[i];
  if (L.type === 'transit') return departText(l) + '.';
  const how = l.mode === 'WALK' ? 'Zu Fuß' : l.mode === 'RENTAL' ? 'Mit dem Leihrad' : 'Mit dem Rad';
  let t = `${how} ${speakLen(L.total)} ${legTarget(i)}.`;
  if (L.exitFirst) t += ' Folge zuerst der Beschilderung zum Ausgang.';
  else if (L.man[0] && L.man[0].at < L.near + 10) { t += ' ' + L.man[0].text + '.'; L.said.f0 = L.said.n0 = true; }
  return t;
}
function arriveText(i) {
  const legs = NAV.it.legs, l = legs[i], next = legs[i + 1];
  let t = '';
  if (l.mode === 'RENTAL') t = 'Hier das Rad zurückgeben und die Ausleihe beenden. ';
  else if (l.mode === 'BIKE' && next) t = 'Rad abstellen. ';
  if (!next) return t + 'Du hast dein Ziel erreicht.';
  if (isTransit(next)) return t + `Haltestelle ${next.from.name} erreicht.`;
  if (next.mode === 'RENTAL') return t + `Station ${next.rental && next.rental.fromStationName || next.from.name} erreicht. Leih dir hier ein Rad aus.`;
  return t.trim();
}

/* ================= Sprache ================= */
let deVoice = null;
function pickVoice() {
  if (!window.speechSynthesis) return;
  const v = speechSynthesis.getVoices() || [];
  deVoice = v.find((x) => /^de[-_]DE/i.test(x.lang)) || v.find((x) => /^de/i.test(x.lang)) || null;
}
if (window.speechSynthesis) { pickVoice(); speechSynthesis.addEventListener && speechSynthesis.addEventListener('voiceschanged', pickVoice); }
function say(text, urgent) {
  if (!NAV || !text) return;
  NAV.spoken.push(text);
  NAV.lastSaid = text;
  if (!S.settings.voice || !window.speechSynthesis || !window.SpeechSynthesisUtterance) return;
  try {
    if (urgent) speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'de-DE';
    try { if (deVoice) u.voice = deVoice; } catch (e) { /* Standardstimme */ }
    speechSynthesis.speak(u);
  } catch (e) { /* ohne Sprache weiter */ }
}
const sayOnce = (L, key, text, urgent) => { if (L.said[key]) return; L.said[key] = true; say(text, urgent); };
const buzz = (p) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* egal */ } };

/* ================= Bildschirm anlassen ================= */
let wakeLock = null;
async function keepAwake() {
  try {
    if (NAV && 'wakeLock' in navigator && document.visibilityState === 'visible' && !wakeLock) {
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLock.addEventListener && wakeLock.addEventListener('release', () => { wakeLock = null; });
    }
  } catch (e) { /* z. B. Energiesparmodus */ }
}
function releaseAwake() { try { if (wakeLock) wakeLock.release(); } catch (e) { /* egal */ } wakeLock = null; }
document.addEventListener('visibilitychange', () => {
  if (!NAV || document.visibilityState !== 'visible') return;
  keepAwake(); navTick();
});

/* ================= Start / Ende ================= */
let navTimer = 0;
function startNav(it) {
  if (NAV) return;
  const copy = JSON.parse(JSON.stringify(it));
  NAV = { it: copy, legs: copy.legs.map((l, i, a) => buildLeg(l, i, a)), i: 0, fix: null, fixes: 0, spoken: [], done: false,
    offSince: null, lastReroute: 0, rerouting: false, msg: '' };
  $('scrDetail').classList.add('navigating');
  $('mapWrap').classList.remove('big');
  openLayer('navPanel');
  keepAwake();
  startTracking();
  setFollow(true);
  if (map) setTimeout(() => map.resize(), 50);
  say('Navigation gestartet. ' + introText(0), true);
  NAV.legs[0].introDone = true;
  if (lastFix) navFix(lastFix);
  navTimer = setInterval(navTick, 1000);
  navTick();
}
function stopNav() {
  if (!NAV) return;
  clearInterval(navTimer); navTimer = 0;
  NAV = null;
  releaseAwake();
  try { if (window.speechSynthesis) speechSynthesis.cancel(); } catch (e) { /* egal */ }
  $('scrDetail').classList.remove('navigating');
  $('navTop').hidden = true;
  setFollow(false);
  if (map) {
    map.easeTo({ padding: { top: 0, bottom: 0, left: 0, right: 0 }, pitch: 0, bearing: 0, duration: 0 });
    setTimeout(() => { map.resize(); if (D) { drawRoute(D); fitRoute(false); } }, 60);
  }
}
onClose.navPanel = stopNav;
$('navStop').onclick = back;
$('navVoice').onclick = () => {
  S.settings.voice = !S.settings.voice; save();
  if (!S.settings.voice) { try { speechSynthesis.cancel(); } catch (e) { /* egal */ } }
  else if (NAV) say('Ansagen an.');
  renderNav();
};
$('navPrev').onclick = () => { if (NAV && NAV.i > 0) goLeg(NAV.i - 1, true); };
$('navNextBtn').onclick = () => { if (NAV && NAV.i < NAV.legs.length - 1) goLeg(NAV.i + 1, true); };
$('navNewConn').onclick = () => {
  if (!NAV) return;
  const last = NAV.it.legs[NAV.it.legs.length - 1].to;
  const to = R && R.b ? { name: R.b.name, lat: R.b.lat, lon: R.b.lon } : { name: 'Ziel', lat: last.lat, lon: last.lon };
  // Navigation und Details schließen, dann ab hier neu suchen
  afterPop = () => startSearch(true, { from: { gps: true }, to });
  history.go(-2);
};

/* ================= Ablauf ================= */
function goLeg(i, manual) {
  const L = NAV.legs[i];
  NAV.i = i; NAV.offSince = null; NAV.msg = '';
  if (L.type === 'street') { L.along = 0; L.said = {}; }
  L.introDone = true;
  say(introText(i), manual);
  if (NAV.fix && L.type === 'street') tickStreet(L);
  renderNav();
}
function finishLeg(i) {
  const L = NAV.legs[i];
  const t = arriveText(i);
  if (i === NAV.legs.length - 1) {
    NAV.done = true; say(t, true); buzz([100, 80, 100]);
    clearInterval(navTimer); navTimer = 0; releaseAwake();
    renderNav(); return;
  }
  if (t) say(t, true);
  buzz(80);
  L.finished = true;
  goLeg(i + 1, false);
}
function navFix(c) {
  if (!NAV) return;
  NAV.fix = { pos: [c.longitude, c.latitude], acc: c.accuracy || 50, t: nowMs(),
    heading: c.heading, speed: c.speed };
  NAV.fixes++;
  navTick();
  navCamera();
}
const fixFresh = (maxAge, maxAcc) => NAV.fix && nowMs() - NAV.fix.t < maxAge && NAV.fix.acc <= maxAcc;
function navTick() {
  if (!NAV || NAV.done) { renderNav(); return; }
  const L = NAV.legs[NAV.i];
  if (L.type === 'street') tickStreet(L); else tickTransit(L);
  if (NAV) renderNav();
}

function tickStreet(L) {
  if (!fixFresh(30000, 100)) return;
  const pos = NAV.fix.pos;
  const pr = projectOn(L, pos, L.along);
  L.off = pr.off;
  // Weit weg von diesem Abschnitt, aber auf einem späteren? → dorthin springen
  if (pr.off > 50) {
    for (let j = NAV.i + 1; j < Math.min(NAV.legs.length, NAV.i + 4); j++) {
      const N = NAV.legs[j];
      if (N.type !== 'street') continue;
      const q = projectOn(N, pos, null);
      if (q.off < 20 && q.along < N.total - N.arrive) { goLeg(j, false); return; }
    }
  }
  const tol = Math.max(30, Math.min(NAV.fix.acc, 60) * 1.2);
  if (pr.off <= tol) {
    NAV.offSince = null;
    if (NAV.msg === 'off') NAV.msg = '';
    L.along = Math.max(pr.along, L.along - 15);
  } else {
    if (NAV.offSince == null) NAV.offSince = nowMs();
    if (nowMs() - NAV.offSince > 8000 && NAV.fix.acc <= 50) {
      if (pr.off > 1500) NAV.msg = 'far';
      else if (!NAV.rerouting && nowMs() - NAV.lastReroute > 20000) reroute(NAV.i);
      return;
    }
  }
  const rest = L.total - L.along;
  if (rest <= L.arrive || (pr.off <= tol && distM(pos, L.pts[L.pts.length - 1]) <= L.arrive)) { finishLeg(NAV.i); return; }

  // Abbiegen ankündigen: einmal vorher, einmal kurz davor
  const k = L.man.findIndex((m) => m.at > L.along + 3);
  if (k >= 0) {
    const m = L.man[k], d = m.at - L.along;
    const then = L.man[k + 1] && L.man[k + 1].at - m.at < 40 ? ', danach ' + lc(L.man[k + 1].text).replace(/ (in|auf) .*$/, '') : '';
    if (d <= L.near) {
      if (!L.said['n' + k]) {
        L.said['f' + k] = true;
        if (then) L.said['f' + (k + 1)] = true;
        sayOnce(L, 'n' + k, 'Jetzt ' + lc(m.text) + then + '.'); buzz(60);
      }
    } else if (d <= L.far && d > L.near * 1.6) {
      sayOnce(L, 'f' + k, `In ${speakDist(d)} ${lc(m.text)}.`);
    }
  } else {
    const d = rest;
    if (d <= L.far && d > L.near * 1.6 && L.total > L.far * 1.5) {
      const next = NAV.it.legs[NAV.i + 1];
      const what = !next ? 'erreichst du dein Ziel' : isTransit(next) ? `erreichst du die Haltestelle ${next.from.name}`
        : next.mode === 'RENTAL' ? 'erreichst du die Leihrad-Station' : L.mode === 'RENTAL' ? 'gibst du das Rad zurück' : '';
      if (what) sayOnce(L, 'end', `In ${speakDist(d)} ${what}.`);
    }
  }
  checkTight(L);
}

// Reicht die Zeit noch für die nächste Bahn?
function checkTight(L) {
  const next = NAV.legs[NAV.i + 1];
  L.tight = 0;
  if (!next || next.type !== 'transit') return;
  const need = (L.total - L.along) / L.speed, have = (next.dep - nowMs()) / 1000;
  if (have > 900) return;
  const line = spokenLine(next.l) + ' um ' + speakTime(next.l.startTime);
  if (need > have + 120) { L.tight = 2; sayOnce(L, 'miss', `Die ${line} schaffst du wahrscheinlich nicht mehr. Du kannst unten eine neue Verbindung ab hier suchen.`); }
  else if (need > have + 20) { L.tight = 1; sayOnce(L, 'tight', `Achtung, das wird knapp für die ${line}.`); }
}

function tickTransit(L) {
  const t = nowMs();
  const fresh = fixFresh(30000, 150);
  const pos = fresh ? NAV.fix.pos : null;
  if (!L.boarded) {
    if (t >= L.dep + 30000 || (pos && t >= L.dep - 60000 && distM(pos, L.from) > 300)) {
      L.boarded = true;
      const n = L.stops.length + 1;
      sayOnce(L, 'ride', `Du fährst bis ${L.l.to.name}, ${n === 1 ? 'eine Station' : n + ' Stationen'}.`);
    }
    return;
  }
  // Wie viele Halte noch? Mit GPS nach Lage, sonst nach Fahrplan
  let left = L.stops.filter((s) => s.t > t).length;
  if (pos) {
    let best = -1, bd = 250;
    L.stops.forEach((s, k) => { const d = distM(pos, s.pos); if (d < bd) { bd = d; best = k; } });
    if (best >= 0) left = L.stops.length - best - 1;
    else if (distM(pos, L.to) < 400 && L.stops.length && distM(pos, L.to) < distM(pos, L.stops[L.stops.length - 1].pos)) left = 0;
  }
  L.left = left;
  if (left === 0 && (L.stops.length || t >= L.arr - 90000)) sayOnce(L, 'last', `Nächster Halt: ${L.l.to.name}. Dort aussteigen.`);
  const there = pos ? t >= L.arr - 60000 && distM(pos, L.to) < 150 : t >= L.arr + 20000;
  if (there || t >= L.arr + 180000) {
    L.finished = true;
    const next = NAV.it.legs[NAV.i + 1];
    if (!next) { NAV.done = true; say(`Aussteigen. Du hast dein Ziel erreicht.`, true); renderNav(); return; }
    say(next && isTransit(next) ? `Aussteigen und umsteigen.` : 'Aussteigen.', true);
    buzz(80);
    goLeg(NAV.i + 1, false);
  }
}

/* ================= Abseits der Route: neu berechnen ================= */
async function reroute(i) {
  const L = NAV.legs[i], nav = NAV;
  nav.rerouting = true; nav.lastReroute = nowMs(); nav.msg = 'off';
  say('Du bist vom Weg abgekommen. Die Route wird neu berechnet.', true);
  renderNav();
  try {
    const p = new URLSearchParams();
    p.set('fromPlace', `${nav.fix.pos[1].toFixed(6)},${nav.fix.pos[0].toFixed(6)}`);
    p.set('toPlace', `${L.l.to.lat},${L.l.to.lon}`);
    p.set('time', new Date(nowMs()).toISOString());
    p.set('directModes', L.mode === 'WALK' ? 'WALK' : 'BIKE');
    p.set('transitModes', '');
    p.set('maxDirectTime', '7200');
    p.set('pedestrianSpeed', (S.settings.walk / 3.6).toFixed(3));
    const data = await fetchPlan(p);
    if (NAV !== nav || nav.i !== i) return;
    const it = (data.direct || [])[0];
    if (!it || !it.legs.length) throw new Error('keine Route');
    const legs = it.legs;
    const nl = { ...L.l,
      from: { ...L.l.from, lat: legs[0].from.lat, lon: legs[0].from.lon },
      steps: legs.flatMap((x) => x.steps || []),
      legGeometry: legs.length === 1 ? legs[0].legGeometry : null,
      distance: legs.reduce((s, x) => s + (x.distance || 0), 0),
      duration: legs.reduce((s, x) => s + (x.duration || 0), 0) };
    nav.it.legs[i] = nl;
    nav.legs[i] = buildStreetLeg(nl, null, nav.it.legs[i + 1]);
    nav.offSince = null; nav.msg = '';
    if (map) drawRoute(nav.it);
    navTick();
  } catch (e) {
    if (NAV === nav) nav.msg = 'rerr';
  } finally {
    nav.rerouting = false;
    renderNav();
  }
}

/* ================= Karte folgt in Fahrtrichtung ================= */
function navCamera() {
  if (!map || !NAV || !follow || !NAV.fix) return;
  const L = NAV.legs[NAV.i];
  let bearing = map.getBearing();
  if (L && L.type === 'street' && L.off < 30) bearing = bearingAt(L, L.along, 0, 25);
  else if (heading != null) bearing = heading;
  const h = $('map').clientHeight || 400;
  map.easeTo({ center: NAV.fix.pos, bearing, pitch: 45, zoom: L && L.mode === 'WALK' ? 17.5 : 16.8,
    padding: { top: Math.round(h * 0.35), bottom: 0, left: 0, right: 0 }, duration: 900 });
}

/* ================= Anzeige ================= */
const ARROW = (deg) => `<svg viewBox="0 0 48 48" width="44" height="44" style="transform:rotate(${Math.round(deg)}deg)" aria-hidden="true"><path d="M24 3 L39 20 H29.5 V45 H18.5 V20 H9 Z" fill="currentColor"/></svg>`;
function fmtNavDist(m) { return m >= 1000 ? fmtDist(m) : `${m < 100 ? Math.max(0, Math.round(m / 5) * 5) : Math.round(m / 10) * 10} m`; }
function minsUntil(t) {
  const m = Math.round((t - nowMs()) / 60000);
  return m <= 0 ? 'jetzt' : m < 60 ? `in ${m} Min.` : `um ${fmtT(new Date(t).toISOString())}`;
}
function legShort(l) {
  if (isTransit(l)) return `${lineChip(l)} ${l.headsign ? 'Richtung ' + esc(l.headsign) : ''} · ab ${esc(fmtT(l.startTime))}${l.from.track ? ' · Gl. ' + esc(l.from.track) : ''}`;
  const i = modeInfo(l.mode);
  return `${i[0]} ${fmtDur(l.duration)} ${l.mode === 'WALK' ? 'zu Fuß' : l.mode === 'RENTAL' ? 'mit dem Leihrad' : 'mit dem Rad'}`;
}
function renderNav() {
  if (!NAV) return;
  const top = $('navTop'); top.hidden = false;
  const L = NAV.legs[NAV.i], l = L.l;
  let ico = '', big = '', main = '', sub = '', cls = '';
  if (NAV.done) {
    ico = '🏁'; big = 'Ziel erreicht'; main = R && R.b ? esc(R.b.name) : ''; cls = 'done';
  } else if (L.type === 'street') {
    const k = L.man.findIndex((m) => m.at > L.along + 3);
    const rest = L.total - L.along;
    const tgt = legTarget(NAV.i);
    if (NAV.msg === 'off') { ico = '⟳'; big = 'Neue Route …'; main = 'Du bist vom Weg abgekommen'; cls = 'warn'; }
    else if (NAV.msg === 'far') { ico = '⚠'; big = 'Weit weg'; main = 'Du bist weit von der Route entfernt. Mit ▶ zum nächsten Abschnitt.'; cls = 'warn'; }
    else if (!NAV.fix) { ico = '📡'; big = 'GPS …'; main = 'Standort wird gesucht'; }
    else if (k >= 0) {
      const m = L.man[k];
      ico = m.kind === 'stairs' ? '🪜' : m.kind === 'station' ? '🚉' : ARROW(Math.max(-150, Math.min(150, m.delta)));
      big = fmtNavDist(m.at - L.along); main = esc(m.text);
    } else {
      const next = NAV.it.legs[NAV.i + 1];
      ico = !next ? '🏁' : isTransit(next) ? '🚉' : next.mode === 'RENTAL' ? '🚲' : ARROW(0);
      big = fmtNavDist(rest); main = esc(tgt[0].toUpperCase() + tgt.slice(1));
    }
    sub = `${modeInfo(l.mode)[0]} ${esc(tgt)} · noch ${fmtDist(Math.max(0, rest))}`;
    if (NAV.msg === 'rerr') sub += ' · Neuberechnung fehlgeschlagen';
  } else {
    ico = lineChip(l);
    if (!L.boarded) {
      big = minsUntil(L.dep); main = esc(l.headsign ? 'Richtung ' + l.headsign : lineName(l));
      sub = `ab ${esc(l.from.name)} ${esc(fmtT(l.startTime))}${l.from.track ? ' · Gleis ' + esc(l.from.track) : ''}`;
    } else {
      const left = L.left != null ? L.left : L.stops.filter((s) => s.t > nowMs()).length;
      big = left === 0 ? 'Nächster Halt aussteigen' : `noch ${left + 1} Halte`;
      cls = left === 0 ? 'warn' : '';
      main = 'bis ' + esc(l.to.name); sub = `an ${esc(fmtT(l.endTime))}${l.to.track ? ' · Gleis ' + esc(l.to.track) : ''}`;
    }
  }
  top.className = 'navtop ' + cls;
  $('navIco').innerHTML = ico; $('navBig').innerHTML = big; $('navMain').innerHTML = main; $('navSub').innerHTML = sub;

  // Unten: was danach kommt, Warnung, Ankunft
  const nextLeg = NAV.it.legs[NAV.i + 1];
  let nx = '';
  if (!NAV.done) {
    if (L.type === 'street' && l.mode === 'WALK' && nextLeg && nextLeg.mode === 'RENTAL') {
      const r = nextLeg.rental || {}, uri = r.rentalUriAndroid || r.rentalUriWeb;
      nx = `Danach: ${legShort(nextLeg)}${uri ? ` <a class="act" href="${esc(uri)}" target="_blank" rel="noopener">Rad ausleihen ↗</a>` : ''}`;
    } else if (L.type === 'street' && l.mode === 'RENTAL') {
      const r = l.rental || {}, uri = r.rentalUriAndroid || r.rentalUriWeb;
      nx = (uri ? `<a class="act" href="${esc(uri)}" target="_blank" rel="noopener">Leihrad-App öffnen ↗</a> ` : '') + (nextLeg ? 'Danach: ' + legShort(nextLeg) : '');
    } else if (nextLeg) nx = 'Danach: ' + legShort(nextLeg);
  }
  $('navNext').innerHTML = nx;
  const w = $('navWarn');
  const tight = !NAV.done && L.type === 'street' && L.tight;
  const missed = !NAV.done && L.type === 'transit' && !L.boarded && nowMs() > L.dep + 25000;
  w.hidden = !tight && !missed;
  if (tight) {
    const n = NAV.legs[NAV.i + 1];
    w.textContent = tight === 2 ? `Die ${lineName(n.l)} um ${fmtT(n.l.startTime)} schaffst du wahrscheinlich nicht mehr.`
      : `Knapp! ${lineName(n.l)} fährt ${minsUntil(n.dep)}.`;
  } else if (missed) w.textContent = 'Verpasst? Unten kannst du eine neue Verbindung ab hier suchen.';
  $('navNewConn').hidden = NAV.done;
  $('navVoice').textContent = S.settings.voice ? '🔊 Ansagen an' : '🔇 Ansagen aus';
  $('navVoice').classList.toggle('off', !S.settings.voice);
  $('navPrev').disabled = NAV.i === 0;
  $('navNextBtn').disabled = NAV.i >= NAV.legs.length - 1 || NAV.done;
  $('navFoot').textContent = NAV.done ? 'Gute Ankunft!' : `Abschnitt ${NAV.i + 1} von ${NAV.legs.length} · Ankunft ca. ${fmtT(etaIso())}`;
}
// Ankunft: mit Bahn laut Fahrplan, ohne weitere Bahn nach eigenem Tempo
function etaIso() {
  const legs = NAV.legs, i = NAV.i;
  const plan = NAV.it.legs[legs.length - 1].endTime;
  if (legs.slice(i + 1).some((x) => x.type === 'transit') || legs[i].type === 'transit') return plan;
  let s = 0;
  legs.slice(i).forEach((x, k) => { s += k === 0 ? Math.max(0, x.total - x.along) / x.speed : x.l.duration || x.total / x.speed; });
  return new Date(nowMs() + s * 1000).toISOString();
}
