/* =========================================================================
   Netzwerk Labor · Protokoll-Explorer: Katalog, 3D-Netz, Sequenz, Mitschnitt,
   Paketdetails. Eigene Stage (lazy), damit die Lektion beim Wechsel nicht neu lädt.
   ========================================================================= */
import { Stage } from './scene.js';
import { PROTOCOLS, PCATS, TRIES, META, buildProtocol } from './protocols.js';
import { packetBytes, hex2 } from './bytes.js';
import { icon } from './icons.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const byId = Object.fromEntries(PROTOCOLS.map((p) => [p.id, p]));
const KC = { data: '#f6b98a', reply: '#7fc278', bcast: '#e5534b', arp: '#f2c14e', frame: '#a6d38b' };
const LC = { l2: '#a6d38b', tag: '#c9b3ec', l3: '#93c0ef', l4: '#f6cfa8', l7: '#f2a66b' };
const EXAMS = { Profi: 'b', AP1: 'g', AP2: 'y' };
const SPEEDS = [0.5, 1, 2];
const IC = {
  play: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5v14l12-7z"/></svg>',
  pause: '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',
  replay: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg>',
  net: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M12 3 3 8l9 5 9-5-9-5zM3 13l9 5 9-5"/></svg>',
  seq: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 3v18M19 3v18M5 8h14M19 14H5"/></svg>',
  cam: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 3 3 8l9 5 9-5-9-5zM3 8v8l9 5 9-5V8"/></svg>',
};

// Broadcast-Pfade zu einem Hop-Baum zusammenfassen, damit am ersten Hop keine Pakete stapeln
function treeFlows(k) {
  const seen = new Set(), out = [];
  for (const path of k.paths) {
    let start = 0;
    while (start < path.length - 1 && seen.has(`${start}:${path[start]}->${path[start + 1]}`)) start++;
    if (start >= path.length - 1) continue;
    for (let j = start; j < path.length - 1; j++) seen.add(`${j}:${path[j]}->${path[j + 1]}`);
    out.push({
      path: path.slice(start),
      at: start * 1.0,
      kind: k.kind || 'data',
      label: start === 0 ? `${k.no} · ${k.proto}` : '',
      drop: k.drop && path === k.paths[0],
    });
  }
  return out;
}

// Element nur innerhalb seines eigenen Scroll-Containers sichtbar halten (Seite bleibt stehen)
function keepInBox(box, el, padTop = 0) {
  if (!box || !el || box.scrollHeight <= box.clientHeight + 1) return;
  const br = box.getBoundingClientRect(), er = el.getBoundingClientRect();
  if (!br.height || !er.height) return;
  if (er.top < br.top + padTop) box.scrollTop -= (br.top + padTop - er.top) + 4;
  else if (er.bottom > br.bottom) box.scrollTop += (er.bottom - br.bottom) + 4;
}

function hashQuery() {
  const m = location.hash.match(/^#\/p\/\?q=(.*)$/);
  if (!m) return '';
  try { return decodeURIComponent(m[1]); } catch { return ''; }
}

export function createExplorer({ lessonHref, lessonTitle, onShow }) {
  const view = document.createElement('main');
  view.className = 'app pe';
  view.id = 'protoView';
  view.hidden = true;
  view.innerHTML = `
  <section class="left">
    <div class="card lesson">
      <div class="crumbs" id="peCrumbs"></div>
      <div class="titlerow"><h1 id="peTitle"></h1><span id="peChips" class="pe-chips"></span></div>
      <p class="lede" id="peLede"></p>
      <div class="pe-bar">
        <div class="pe-seg" role="tablist" aria-label="Ansicht">
          <button type="button" role="tab" id="peTabNet" data-v="net" aria-controls="peStage" aria-selected="true" tabindex="0" class="on">${IC.net} Netzwerk</button><button type="button" role="tab" id="peTabSeq" data-v="seq" aria-controls="peSeq" aria-selected="false" tabindex="-1">${IC.seq} Sequenz</button>
        </div>
        <div class="pe-phases" id="pePhases"></div>
        <button type="button" class="btn sm pe-jump" id="peJump">↓ Mitschnitt</button>
      </div>
      <div class="stagewrap pe-wrap">
        <div class="metrics" id="peMetrics"></div>
        <div class="stage" id="peStage" role="tabpanel" aria-labelledby="peTabNet"></div>
        <div class="pe-seqv" id="peSeq" role="tabpanel" aria-labelledby="peTabSeq" hidden></div>
        <div class="pe-ctrl">
          <button type="button" class="btn sm" id="peSpeed" title="Tempo" aria-label="Tempo 1×">1×</button>
          <button type="button" class="btn sm" id="pePrev" title="Vorheriges Paket (←)" aria-label="Vorheriges Paket">←</button>
          <button type="button" class="btn go sm" id="pePlay" title="Abspielen (Leertaste)">${IC.play}<span>Abspielen</span></button>
          <button type="button" class="btn sm" id="peNext" title="Nächstes Paket (→)" aria-label="Nächstes Paket">Schritt →</button>
          <button type="button" class="btn sm" id="peReplay" title="Von vorn (R)" aria-label="Von vorn">${IC.replay}</button>
          <button type="button" class="btn sm" id="peCam" title="Kamera zurücksetzen (0)" aria-label="Kamera zurücksetzen">${IC.cam}</button>
        </div>
      </div>
    </div>
    <div class="card pe-cap" id="peCap">
      <div class="tl-head"><span>PAKETMITSCHNITT</span><span id="peCount"></span></div>
      <div class="pe-tablewrap"><table class="pe-table"><thead><tr><th>Nr.</th><th>Zeit</th><th>Quelle</th><th>Ziel</th><th>Protokoll</th><th>Info</th><th>Größe</th></tr></thead><tbody id="peRows"></tbody></table></div>
    </div>
  </section>
  <section class="right">
    <div class="card panel" id="peNow"></div>
    <div class="card panel pe-try" id="peTry"></div>
    <div class="card panel" id="peDetail"></div>
    <div class="card panel" id="peInfo"></div>
  </section>`;
  document.querySelector('#pageView').before(view);

  // WebGL-Stage erst beim ersten Öffnen des Explorers anlegen; bei Fehler auf Sequenz umschalten
  let stage = null, stageTried = false, stageFailed = false;
  function ensureStage() {
    if (stageTried) return stage;
    stageTried = true;
    try {
      stage = new Stage($('#peStage', view));
      stage.active = false;
      window.__pe = stage;
    } catch {
      stage = null;
      stageFailed = true;
      $('#peStage', view).innerHTML = '<div style="display:grid;place-items:center;height:100%;color:var(--muted);text-align:center;padding:20px">3D ist in diesem Browser nicht verfügbar (WebGL).<br>Nutze stattdessen die Sequenzansicht.</div>';
      st.view = 'seq';
    }
    return stage;
  }

  const st = { p: null, i: 0, playing: false, view: 'net', speed: 1, timer: 0, stepTotal: 0 };
  const TKEY = 'netzwerk-labor-pe';
  function readSolved() {
    try {
      const raw = JSON.parse(localStorage.getItem(TKEY) || '{}');
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
      // Beschädigte Einträge verwerfen, damit .filter() & Co. sicher bleiben
      const out = {};
      for (const [id, arr] of Object.entries(raw)) if (Array.isArray(arr)) out[id] = arr.map(Boolean);
      return out;
    } catch { return {}; }
  }
  let solved = readSolved();
  const saveSolved = () => { try { localStorage.setItem(TKEY, JSON.stringify(solved)); } catch { /* ohne Speichern */ } };
  function reloadSolved(next) {
    if (next && typeof next === 'object' && !Array.isArray(next)) {
      solved = {};
      for (const [id, arr] of Object.entries(next)) if (Array.isArray(arr)) solved[id] = arr.map(Boolean);
    } else {
      solved = readSolved();
    }
    if (st.p) renderTry();
  }

  /* ---------- Steuerung ---------- */
  const tablist = $('.pe-seg', view);
  tablist.onclick = (e) => { const b = e.target.closest('[role="tab"]'); if (b) setView(b.dataset.v); };
  tablist.addEventListener('keydown', (e) => {
    const tabs = [...tablist.querySelectorAll('[role="tab"]')];
    const idx = tabs.indexOf(document.activeElement);
    if (idx < 0) return;
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    e.stopPropagation();
    setView(tabs[next].dataset.v);
    tabs[next].focus();
  });

  $('#peJump', view).onclick = () => {
    $('#peCap', view)?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  };
  $('#peSpeed', view).onclick = () => {
    const old = st.speed;
    st.speed = SPEEDS[(SPEEDS.indexOf(st.speed) + 1) % SPEEDS.length];
    if (stage) stage.speed = st.speed;
    // nur die verbleibende Flugzeit umskalieren, nicht die feste Einblend-Wartezeit (flowStart)
    const settle = stage && st.view !== 'seq' ? stage.flowWaitMs : 0;
    if (st.playing) {
      const rem = Math.max(0, st.due - performance.now());
      const flight = Math.max(0, rem - settle);
      schedule(settle + flight * old / st.speed);
    } else if (st.remaining != null) {
      const flight = Math.max(0, st.remaining - settle);
      st.remaining = settle + flight * old / st.speed;
    }
    const sb = $('#peSpeed', view);
    sb.textContent = `${st.speed}×`;
    sb.setAttribute('aria-label', `Tempo ${st.speed}×`);
  };
  $('#pePrev', view).onclick = () => { if (st.i > 0) { stop(); select(st.i - 1, { push: true }); } };
  $('#peNext', view).onclick = () => { if (st.p && st.i < st.p.packets.length - 1) { stop(); select(st.i + 1, { push: true }); } };
  $('#pePlay', view).onclick = () => (st.playing ? pause() : play());
  $('#peReplay', view).onclick = () => { stop(); select(0, { push: true, forcePlay: true }); play(); };
  $('#peCam', view).onclick = () => stage?.resetCamera();
  $('#peStage', view).addEventListener('dblclick', () => { if (st.view === 'net') stage?.resetCamera(); });
  $('#peRows', view).onclick = (e) => { const tr = e.target.closest('tr'); if (tr) { stop(); select(+tr.dataset.i, { push: true }); } };
  $('#peSeq', view).onclick = (e) => { const g = e.target.closest('[data-i]'); if (g) { stop(); select(+g.dataset.i, { push: true }); } };
  // Enter/Leertaste auf einer Tabellenzeile oder Sequenz-Zeile wählt das Paket
  for (const id of ['#peRows', '#peSeq']) $(id, view).addEventListener('keydown', (e) => {
    const t = e.target.closest('[data-i]');
    if (!t || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault(); e.stopPropagation(); stop(); select(+t.dataset.i, { push: true });
    $(`${id} [data-i="${t.dataset.i}"]`, view)?.focus({ preventScroll: true });
  });

  const det = $('#peDetail', view);
  const togglePin = (k) => {
    if (!k) return;
    if (det.dataset.pin === k.dataset.k) { delete det.dataset.pin; linkHex(null, true); return; }
    det.dataset.pin = k.dataset.k; linkHex(k.dataset.k, true);
  };
  det.addEventListener('mouseover', (e) => { const k = e.target.closest('[data-k]'); linkHex(k?.dataset.k, false); });
  det.addEventListener('mouseleave', () => linkHex(null, false));
  det.addEventListener('focusin', (e) => { const k = e.target.closest('[data-k]'); if (k) linkHex(k.dataset.k, false); });
  det.addEventListener('keydown', (e) => {
    const cur = e.target.closest('.pe-hex [data-k]');
    if (!cur) return;
    const items = [...det.querySelectorAll('.pe-hex [data-k]')];
    const i = items.indexOf(cur);
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 16, ArrowUp: -16, Home: -Infinity, End: Infinity }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    e.stopPropagation(); // ←/→ wechseln sonst global das Paket
    const j = Math.max(0, Math.min(items.length - 1, Number.isFinite(step) ? i + step : (step < 0 ? 0 : items.length - 1)));
    cur.tabIndex = -1;
    items[j].tabIndex = 0;
    items[j].focus();
  });
  det.addEventListener('focusout', (e) => { if (!det.contains(e.relatedTarget)) linkHex(null, false); });
  det.addEventListener('click', (e) => { togglePin(e.target.closest('[data-k]')); });
  det.addEventListener('keydown', (e) => {
    const k = e.target.closest('[data-k]');
    if (!k || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault(); e.stopPropagation();
    togglePin(k);
  });

  function applyStagePacket(k, forcePlay = false) {
    if (!stage) return;
    const ends = new Set([k.from, ...[k.to].flat()]);
    stage.step({
      title: k.info, hi: [...ends], links: k.links, subs: k.sub,
      flows: treeFlows(k),
    }, false, forcePlay);
    stage._pkt = st.i;
  }

  function setView(v) {
    const prevView = st.view;
    const frac = st.stepTotal > 0
      ? Math.min(1, Math.max(0, (st.playing ? st.due - performance.now() : (st.remaining ?? st.stepTotal)) / st.stepTotal))
      : 1;
    if (v === 'net' && !stageTried) ensureStage();
    if (v === 'net' && stageFailed && prevView === 'net') v = 'seq';
    st.view = v;
    tablist.querySelectorAll('[role="tab"]').forEach((b) => {
      const on = b.dataset.v === v;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    });
    $('#peSeq', view).hidden = v !== 'seq';
    const stageEl = $('#peStage', view);
    stageEl.inert = v !== 'net';
    stageEl.setAttribute('aria-hidden', String(v !== 'net'));
    $('#peCam', view).hidden = v !== 'net' || !stage;
    view.querySelector('.pe-wrap').classList.toggle('seqmode', v === 'seq');
    if (v === 'net' && stage && st.p) {
      if (stage._proto !== st.p) {
        stage.load(st.p.scene);
        stage.speed = st.speed;
        stage._proto = st.p;
        stage._pkt = -1;
      }
      stage.active = !view.hidden;
      if (st.i >= 0 && stage._pkt !== st.i) applyStagePacket(st.p.packets[st.i], st.playing);
    } else if (stage) {
      stage.active = false;
    }
    if (v === 'seq' && st.p) renderSeq();
    // Takt beim Wechsel zwischen 3D-Netz und Sequenz sauber umrechnen
    if (prevView !== v && st.p) {
      if (st.playing) {
        if (v === 'net' && stage) { stage.replay(); schedule(stepMs()); }
        else schedule(Math.max(300, Math.round(frac * stepMs())));
      } else if (st.remaining != null) {
        if (v === 'net' && stage) {
          stage.t = 0; stage.staticFrame = false; stage.paused = true;
          st.remaining = st.stepTotal = stepMs();
        } else {
          st.stepTotal = stepMs();
          st.remaining = Math.max(250, Math.round(frac * st.stepTotal));
        }
      }
    }
  }

  // Wiedergabe: playing = Auto-Fortschritt. Pause friert Paket und Takt ein, Fortsetzen macht dort weiter.
  function stepMs() {
    const k = st.p.packets[st.i];
    const hops = Math.max(1, ...k.paths.map((p) => p.length - 1));
    const base = st.view === 'seq' || !stage ? 1600 : hops * 1000 + 900;
    const settle = stage && st.view !== 'seq' ? stage.flowWaitMs : 0;
    return base / st.speed + settle;
  }
  function play() {
    if (!st.p) return;
    const resume = st.remaining != null && st.remainingAt === st.i;
    let restarted = false;
    if (!resume && st.i >= st.p.packets.length - 1) {
      select(0, { push: false, forcePlay: true });
      restarted = true;
    }
    st.playing = true; setPlayBtn();
    if (stage && st.view === 'net') {
      stage.staticFrame = false;
      if (!resume && !restarted) stage.replay();
      else stage.paused = false;
    }
    schedule(resume ? st.remaining : undefined);
    st.remaining = null;
  }
  function pause() {
    if (!st.playing) return;
    st.remaining = Math.max(0, st.due - performance.now()); st.remainingAt = st.i;
    st.playing = false; clearTimeout(st.timer); setPlayBtn();
    if (stage) stage.paused = true;
  }
  // Manuelle Auswahl: Auto-Fortschritt aus, das gewählte Paket läuft aber als Animation
  function stop() {
    st.playing = false; st.remaining = null; clearTimeout(st.timer); setPlayBtn();
    if (stage && !stage.staticFrame) stage.paused = false;
  }
  function setPlayBtn() {
    const b = $('#pePlay', view);
    const label = st.playing ? 'Pause' : (st.remaining != null ? 'Weiter' : 'Abspielen');
    b.innerHTML = `${st.playing ? IC.pause : IC.play}<span>${label}</span>`;
    b.title = `${label} (Leertaste)`;
    b.setAttribute('aria-label', label);
    b.setAttribute('aria-pressed', String(st.playing));
    view.querySelector('.pe-wrap').classList.toggle('paused', !st.playing && st.remaining != null);
  }
  // Nächstes Paket, sobald das aktuelle angekommen ist
  function schedule(ms = stepMs()) {
    clearTimeout(st.timer);
    if (!st.playing) return;
    st.stepTotal = Math.max(1, ms);
    st.due = performance.now() + ms;
    st.timer = setTimeout(() => {
      if (!st.playing) return;
      // Auf langsamen Geräten läuft die Szene nach: erst weiter, wenn das Paket angekommen ist
      if (stage && st.view === 'net' && stage.active && !stage.staticFrame && stage.t < stage.restAt - 0.61) { schedule(150); return; }
      if (st.i >= st.p.packets.length - 1) { stop(); return; }
      select(st.i + 1, { push: false, forcePlay: true });
      schedule();
    }, ms);
  }

  document.addEventListener('visibilitychange', () => { if (document.hidden && st.playing) pause(); });
  matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => {
    if (e.matches && st.playing) pause();
  });

  /* ---------- Paket wählen ---------- */
  function select(i, { push = false, forcePlay = false } = {}) {
    const p = st.p; if (!p) return;
    i = Math.max(0, Math.min(p.packets.length - 1, i));
    const dir = Math.sign(i - st.i);
    st.i = i;
    const k = p.packets[i];
    const nextHash = `#/p/${p.id}/${i + 1}`;
    if (push && location.hash !== nextHash) history.pushState(null, '', nextHash);
    else history.replaceState(null, '', nextHash);
    // Kennzahlen vor stage.step aktualisieren, damit fit() die aktuelle Höhe von .metrics misst
    setMetrics(k);
    if (stage && st.view === 'net') applyStagePacket(k, forcePlay);
    $('#pePhases', view).querySelectorAll('.ph-chip').forEach((c) => c.classList.toggle('on', c.dataset.ph === k.phase));
    view.querySelectorAll('#peRows tr').forEach((tr, j) => {
      tr.classList.toggle('cur', j === i);
      tr.classList.toggle('past', j < i);
      if (j === i) tr.setAttribute('aria-current', 'true'); else tr.removeAttribute('aria-current');
    });
    const tw = $('.pe-tablewrap', view);
    keepInBox(tw, $('#peRows tr.cur', view), tw?.querySelector('thead')?.offsetHeight || 0);
    $('#peCount', view).textContent = `Paket ${i + 1} von ${p.packets.length}`;
    $('#pePrev', view).disabled = i === 0;
    $('#peNext', view).disabled = i === p.packets.length - 1;
    if (st.view === 'seq') renderSeq();
    renderNow(k, dir);
    renderDetail(k);
    renderTry();
  }
  function setMetrics(k) {
    const m = { PAKET: `${k.no} / ${st.p.packets.length}`, PROTOKOLL: k.proto, WEG: `${k.src} → ${k.dst}` };
    for (const el of view.querySelectorAll('#peMetrics .metric')) {
      const box = el.querySelector('.v'), v = m[el.dataset.k];
      if (box.textContent !== v) {
        box.textContent = v;
        el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
        clearTimeout(el._ft); el._ft = setTimeout(() => el.classList.remove('flash'), 900);
      }
    }
  }

  /* ---------- Sequenzdiagramm ---------- */
  function renderSeq() {
    const p = st.p, box = $('#peSeq', view);
    if (!p || box.hidden) return;
    const actors = p.nodes.filter((id) => p.packets.some((k) => k.from === id || [k.to].flat().includes(id)));
    const W = Math.max(box.clientWidth || 640, 120 * actors.length), colW = W / actors.length, X = (id) => colW * (actors.indexOf(id) + 0.5);
    const top = 56, row = 46, H = top + p.packets.length * row + 24;
    const dev = Object.fromEntries(p.scene.devices.map((d) => [d.id, d]));
    const boxW = Math.min(colW - 12, 140), subMax = Math.max(10, Math.floor((boxW - 10) / 5.8));
    let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Sequenzdiagramm">
      <defs>${Object.entries(KC).map(([k, c]) => `<marker id="ah-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="${c}" stroke="#18181b" stroke-width="1"/></marker>`).join('')}</defs>`;
    actors.forEach((id) => {
      const x = X(id), d = dev[id], sub = d.sub || '';
      svg += `<line x1="${x}" y1="${top - 8}" x2="${x}" y2="${H - 8}" stroke="#e4e4e7" stroke-dasharray="4 4"/>
        <g transform="translate(${x},22)">${sub ? `<title>${esc(d.label)} · ${esc(sub)}</title>` : ''}<rect x="-${boxW / 2}" y="-16" width="${boxW}" height="34" rx="8" fill="#f4f4f5" stroke="#d4d4d8" stroke-width="1.2"/>
        <text y="-2" text-anchor="middle" font-weight="700" font-size="11.5" fill="#18181b">${esc(d.label)}</text><text y="11" text-anchor="middle" font-size="9.5" fill="#71717a">${esc(trim(sub, subMax))}</text></g>`;
    });
    p.packets.forEach((k, i) => {
      const y = top + i * row + 26, cur = i === st.i, kind = k.kind || 'data', col = KC[kind];
      svg += `<g data-i="${i}" class="sq${cur ? ' cur' : ''}${i < st.i ? ' past' : ''}" style="cursor:pointer" role="button" tabindex="0" aria-label="Paket ${k.no}: ${esc(k.proto)}, ${esc(k.info)}"${cur ? ' aria-current="true"' : ''}>
        <rect x="4" y="${y - 30}" width="${W - 8}" height="${row - 2}" rx="8" fill="${cur ? '#fef3c7' : 'transparent'}"/>`;
      for (const to of [k.to].flat().filter((t) => actors.includes(t))) {
        const x1 = X(k.from), x2 = X(to), dirn = Math.sign(x2 - x1) || 1;
        svg += `<line x1="${x1 + dirn * 4}" y1="${y}" x2="${x2 - dirn * 4}" y2="${y}" stroke="${col}" stroke-width="${cur ? 3.4 : 2.4}" ${kind === 'bcast' && Array.isArray(k.to) ? 'stroke-dasharray="6 4"' : ''} marker-end="url(#ah-${kind})"/>`;
      }
      const xs = [k.from, ...[k.to].flat()].filter((t) => actors.includes(t)).map(X);
      const minX = Math.min(...xs), maxX = Math.max(...xs), mid = (minX + maxX) / 2;
      svg += `<text x="${mid}" y="${y - 7}" text-anchor="middle" font-size="10.5" font-weight="${cur ? 700 : 500}" fill="#18181b">${k.no}. ${esc(k.proto)} · ${esc(trim(k.info, Math.max(18, (maxX - minX) / 6.6)))}</text></g>`;
    });
    box.innerHTML = svg + '</svg>';
    keepInBox(box, box.querySelector('.sq.cur'), 8);
  }
  const trim = (s, n) => (s.length > n ? s.slice(0, Math.max(8, Math.floor(n)) - 1) + '…' : s);

  /* ---------- Panels ---------- */
  function renderNow(k, dir) {
    const p = st.p, el = $('#peNow', view);
    el.style.setProperty('--step-shift', `${dir * 14}px`);
    el.innerHTML = `<div class="ph"><span>PAKET ${k.no} / ${p.packets.length}</span><span class="badge">${esc(k.phase || k.proto)}</span></div>
      <div class="step-copy${dir ? ' step-enter' : ''}"><h2>${esc(k.info)}</h2><p>${k.note || ''}</p>
      <div class="pe-route"><span class="pe-proto" style="--c:${KC[k.kind || 'data']}">${esc(k.proto)}</span><code>${esc(k.src)}</code> → <code>${esc(k.dst)}</code> · ${k.size} Byte</div></div>`;
  }
  function renderDetail(k) {
    const el = $('#peDetail', view), total = k.layers.reduce((s, l) => s + Math.max(l.b, 4), 0);
    delete el.dataset.pin;
    el.innerHTML = `<div class="ph"><span>PAKETDETAILS</span><span style="color:var(--muted-2)">wie in Wireshark</span></div>
      <div class="pe-lbar">${k.layers.map((l) => `<i style="flex:${Math.max(l.b, 4) / total};background:${LC[l.c]}" title="${esc(l.n)} · ${l.b} Byte"></i>`).join('')}</div>
      <div class="pe-lkeys">${k.layers.map((l) => `<span><b style="background:${LC[l.c]}"></b>${esc(l.n)} <small>${l.b}</small></span>`).join('')}</div>
      ${hexGrid(k)}
      ${k.layers.map((l, j) => `<details class="pe-layer" style="--c:${LC[l.c]}" data-l="${j}" ${j === k.layers.length - 1 || l.f.some((f) => f[4]) ? 'open' : ''}>
        <summary><b>${esc(l.n)}</b>${l.b ? ` · ${l.b} Byte` : ''}<span>${esc(l.s || '')}</span></summary>
        <dl>${l.f.map(([n, v, d, bsp, hi], fi) => `<div class="${hi ? 'hi' : ''}" data-k="${j}|${fi}" tabindex="0"><dt>${esc(n)}</dt><dd><code>${esc(v)}</code>${bsp ? '<em class="bsp">BSP.</em>' : ''}${d ? `<small>${esc(d)}</small>` : ''}</dd></div>`).join('')}</dl>
      </details>`).join('')}
      <p class="pe-foot"><em class="bsp">BSP.</em> Beispielwert, in jeder echten Aufzeichnung anders. <code>··</code> Bytes, die man nicht lesen kann (verschlüsselt oder Inhalt).</p>`;
  }
  /* ---------- Hex-Ansicht: jedes Byte kennt sein Feld ---------- */
  function hexGrid(k) {
    const cells = packetBytes(k);
    if (!cells.some((c) => c.gap == null)) return '';
    let rowStart = null, row = [], html = '';
    const flush = () => {
      if (!row.length) return;
      html += `<div class="hx-row"><span class="hx-off">${rowStart.toString(16).padStart(4, '0')}</span>${row.join('')}</div>`;
      row = [];
      rowStart = null;
    };
    for (const c of cells) {
      const key = c.f >= 0 ? `${c.l}|${c.f}` : `${c.l}|x|${c.name || ''}`;
      const col = LC[k.layers[c.l].c];
      const fieldName = c.f >= 0 ? k.layers[c.l].f[c.f][0] : (c.name || k.layers[c.l].n);
      if (c.gap != null) {
        flush();
        const gapLabel = `${k.layers[c.l].n} · ${fieldName} (${c.gap} Byte)`;
        html += `<div class="hx-row"><span class="hx-off">${c.offset.toString(16).padStart(4, '0')}</span><span class="hx-gap" data-k="${esc(key)}" tabindex="-1" aria-label="${esc(gapLabel)}" style="--c:${col}" title="${esc(c.name || '')}">… ${c.gap} Byte ${esc(k.layers[c.l].n)}</span></div>`;
        continue;
      }
      if (rowStart === null) rowStart = c.offset;
      const byteHex = hex2(c.v);
      row.push(`<i data-k="${esc(key)}" tabindex="-1" aria-label="${esc(`${byteHex} · ${fieldName}`)}" style="--c:${col}" title="${esc(fieldName)}${c.ch ? ` · „${esc(c.ch)}“` : ''}">${byteHex}</i>`);
      if (row.length === 16) flush();
    }
    flush();
    // Ein einziger Tabstopp für alle Bytes (roving tabindex), weiter mit den Pfeiltasten
    html = html.replace('tabindex="-1"', 'tabindex="0"');
    return `<div class="pe-hex" role="group" aria-label="Bytes des Pakets in Hexadezimal. Pfeiltasten wechseln das Byte, Pos1 und Ende springen an den Rand.">${html}</div>
      <div class="pe-hexinfo" id="peHexInfo" aria-live="polite">Fahre über ein Byte oder ein Feld: Beide werden markiert.</div>`;
  }
  function linkHex(key, pin) {
    const el = $('#peDetail', view);
    if (!pin && el.dataset.pin) return;
    el.querySelectorAll('.on-k').forEach((x) => x.classList.remove('on-k'));
    const info = $('#peHexInfo', el);
    if (!key) { if (info) info.textContent = 'Fahre über ein Byte oder ein Feld: Beide werden markiert.'; return; }
    const sel = `[data-k="${CSS.escape(key)}"]`;
    const bytes = [...el.querySelectorAll(`.pe-hex ${sel}`)];
    el.querySelectorAll(sel).forEach((x) => x.classList.add('on-k'));
    const [l, f, ...rest] = key.split('|');
    const name = rest.join('|');
    const layer = st.p.packets[st.i].layers[+l];
    const fld = f !== 'x' ? layer.f[+f] : null;
    const row = fld && el.querySelector(`.pe-layer ${sel}`);
    if (row && pin) { row.closest('details').open = true; keepInBox($('.right', view), row, 8); }
    const n = bytes.filter((b) => b.tagName === 'I').length;
    if (info) info.innerHTML = `<b>${esc(layer.n)} · ${esc(fld ? fld[0] : (name || layer.n))}</b>${n ? ` <span class="num">${n} Byte: ${bytes.filter((b) => b.tagName === 'I').map((b) => b.textContent).join(' ')}</span>` : ''}${fld ? `<br><code>${esc(fld[1])}</code> ${esc(fld[2] || '')}` : ''}`;
  }
  /* ---------- Probier es: das richtige Paket finden ---------- */
  function renderTry(msg = {}) {
    const p = st.p, list = TRIES[p.id] || [], done = solved[p.id] || [];
    const el = $('#peTry', view);
    el.hidden = !list.length;
    el.innerHTML = `<div class="ph"><span>PROBIER ES</span><span style="color:var(--muted-2)">${done.filter(Boolean).length} / ${list.length}</span></div>
      <p class="pe-try-h">Wähle ein Paket (Tabelle, Sequenz oder ←/→) und prüfe es.</p>
      ${list.map(([q, , why], j) => `<div class="pe-q ${done[j] ? 'ok' : ''}" data-q="${j}">
        <div class="pe-q-t"><i>${done[j] ? '✓' : j + 1}</i>${esc(q)}</div>
        ${done[j] ? `<small class="pe-q-ok" role="status" tabindex="-1">Paket ${list[j][1]}: ${esc(why)}</small>`
          : `<button type="button" class="btn sm" data-try="${j}">Paket ${st.i + 1} ist es</button>${msg[j] ? `<small class="no" role="status">${esc(msg[j])}</small>` : ''}`}
      </div>`).join('')}`;
  }
  $('#peTry', view).addEventListener('click', (e) => {
    const b = e.target.closest('[data-try]'); if (!b) return;
    const j = +b.dataset.try, [, want] = TRIES[st.p.id][j];
    if (st.i + 1 === want) {
      (solved[st.p.id] ||= [])[j] = true; saveSolved(); renderTry();
      $(`.pe-q[data-q="${j}"] .pe-q-ok`, view)?.focus({ preventScroll: true });
    } else {
      const k = st.p.packets[st.i];
      renderTry({ [j]: `Nicht Paket ${st.i + 1} (${k.proto}, ${k.info.slice(0, 40)}${k.info.length > 40 ? '…' : ''}). Schau dir die anderen Pakete an.` });
      $(`[data-try="${j}"]`, view)?.focus();
    }
  });
  function renderInfo(p) {
    const l = p.lesson && lessonTitle(p.lesson);
    $('#peInfo', view).innerHTML = `<div class="ph"><span>STECKBRIEF</span><span class="badge">${esc(p.cat)}</span></div>
      <h2 style="margin-bottom:2px">${esc(p.name)}</h2><p class="pe-full">${esc(p.full)}</p><p>${p.desc}</p>
      <dl class="pe-facts">${p.facts.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
      <div class="ph" style="margin-top:14px">BEFEHLE</div>
      <table class="t pe-cmds">${p.cmds.map(([os, c, w]) => `<tr><td>${esc(os)}</td><td><code>${esc(c)}</code>${w ? `<small>${esc(w)}</small>` : ''}</td></tr>`).join('')}</table>
      <div class="ph" style="margin-top:14px">PRÜFUNGSFALLEN</div>
      <ul class="pe-traps">${p.traps.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      ${l ? `<a class="btn" style="margin-top:12px;display:inline-flex" href="${lessonHref(p.lesson)}">${icon('learn', 15)} Lektion: ${esc(l)} →</a>` : ''}`;
  }

  /* ---------- Protokoll laden ---------- */
  function show(id, n) {
    const p = buildProtocol(byId[id]);
    solved = readSolved();
    view.hidden = false;
    onShow?.();
    if (st.view === 'net') ensureStage();
    document.title = `${p.name} · Protokolle · Netzwerk Labor`;
    const target = Math.max(0, Math.min(p.packets.length - 1, (n || 1) - 1));
    if (st.p !== p) {
      stop();
      st.p = p; st.i = -1;
      $('#peCrumbs', view).innerHTML = `<span><a href="#/p">Protokolle</a></span><span>${esc(p.cat)}</span><span style="color:var(--muted-2)">${p.packets.length} Pakete</span>`;
      $('#peTitle', view).textContent = p.name;
      $('#peChips', view).innerHTML = p.exam.map((e) => `<span class="chip ${EXAMS[e]}">${e}</span>`).join('') + `<span class="chip">Schicht ${esc(p.facts[0][1].split(' (')[0])}</span>`;
      $('#peLede', view).textContent = p.full;
      $('#pePhases', view).innerHTML = p.phases.map((ph, j) => `<span class="ph-chip" data-ph="${esc(ph)}"><b>${j + 1}</b>${esc(ph)}</span>`).join('');
      $('#peMetrics', view).innerHTML = [['PAKET', '#'], ['PROTOKOLL', '◆'], ['WEG', '→']].map(([k, ic]) => `<div class="metric" data-k="${k}"><div class="k"><span>${ic}</span>${k}</div><div class="v">–</div></div>`).join('');
      $('#peRows', view).innerHTML = p.packets.map((k, j) => `<tr data-i="${j}" tabindex="0" aria-label="Paket ${k.no}: ${esc(k.proto)}, ${esc(k.info)}"><td>${k.no}</td><td>${k.time.toFixed(3)}s</td><td>${esc(k.src)}</td><td>${esc(k.dst)}</td>
        <td><span class="pe-proto" style="--c:${KC[k.kind || 'data']}">${esc(k.proto)}</span></td><td class="info">${esc(k.info)}</td><td>${k.size} B</td></tr>`).join('');
      renderInfo(p);
      if (stage) { stage.load(p.scene); stage.speed = st.speed; stage._proto = p; stage._pkt = -1; }
    } else if (target !== st.i && st.playing) {
      stop();
    }
    setView(st.view);
    if (target !== st.i) select(target, { push: false });
    else renderTry();
  }
  function hide() { stop(); view.hidden = true; if (stage) stage.active = false; }

  /* ---------- Katalog (Input bleibt stabil, Filter im Hash) ---------- */
  function renderIndex(page, q) {
    const initial = q !== undefined ? q : hashQuery();
    page.innerHTML = `<div class="pe-hero"><div><small class="kicker">PROTOKOLL-EXPLORER · FISI & NETZWERKTECHNIK</small><h1>Wie das Netz wirklich spricht</h1>
      <p class="lede">${PROTOCOLS.length} Protokolle Paket für Paket: als 3D-Netz, als Sequenzdiagramm und als Mitschnitt wie in Wireshark. Jedes Header-Feld ist erklärt, dazu Ports, Befehle und Prüfungsfallen für die IHK-Prüfung (AP1, AP2) und die Praxis. „Profi“ markiert Stoff, der über die IHK hinausgeht.</p></div>
      <label class="search pe-search"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><input id="peQ" placeholder="Protokoll, Port, Begriff…" value="${esc(initial)}" aria-label="Protokolle filtern" autocomplete="off"></label></div>
      <div id="peGrid"></div>`;
    const grid = $('#peGrid', page);
    const renderGrid = (val, syncHash = false) => {
      const ql = val.trim().toLowerCase();
      // Zahl = Port, „tcp“/„udp“ = Transport, sonst Volltext. Der Grund steht auf der Karte.
      const portQ = /^\d{1,5}$/.test(ql) ? +ql : null, trQ = /^(tcp|udp)$/.test(ql) ? ql.toUpperCase() : null;
      const why = {};
      const match = (p) => {
        if (!ql) return true;
        const m = META[p.id] || { ports: [], tr: [] };
        if (portQ != null) return m.ports.includes(portQ) && (why[p.id] = `Port ${portQ}`);
        if (trQ) return m.tr.includes(trQ) && (why[p.id] = `läuft über ${trQ}`);
        const hit = [p.name, p.full, p.desc, p.cat, ...p.facts.flat()].join(' ').toLowerCase().includes(ql);
        return hit && (why[p.id] = p.name.toLowerCase().includes(ql) ? '' : 'im Text erwähnt', true);
      };
      grid.classList.toggle('pe-filtered', syncHash);
      grid.innerHTML = PCATS.map((c) => {
        const list = PROTOCOLS.filter((p) => p.cat === c && match(p));
        return list.length ? `<h3 class="pe-cat">${esc(c)}</h3><div class="pe-grid">${list.map((p) => `
          <a class="card pe-card" href="#/p/${p.id}"><div class="pe-card-h"><b>${esc(p.name)}</b><span>${p.exam.map((e) => `<i class="chip ${EXAMS[e]}">${e}</i>`).join('')}</span></div>
          <small>${esc(p.full)}</small>${why[p.id] ? `<span class="pe-why">${icon('check', 12)} ${esc(why[p.id])}</span>` : ''}<p>${esc(p.desc.split('. ')[0])}.</p>
          <div class="pe-card-f"><span>${esc((([k, v]) => `${k}: ${v}`)(p.facts.find(([k]) => /Port/.test(k)) || p.facts[0]))}</span><span>${p.packets.length} Pakete →</span></div></a>`).join('')}</div>` : '';
      }).join('') || '<p class="lede">Nichts gefunden.</p>';
      if (syncHash) {
        const nextHash = val.trim() ? `#/p/?q=${encodeURIComponent(val)}` : '#/p';
        if (location.hash !== nextHash) history.replaceState(null, '', nextHash);
      }
    };
    renderGrid(initial, false);
    const inp = $('#peQ', page);
    inp.oninput = () => renderGrid(inp.value, true);
  }

  /* ---------- Tastatur ---------- */
  function key(e) {
    if (view.hidden || !st.p) return false;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      if (e.target.closest?.('.pe-seg')) return false;
      const next = st.i + (e.key === 'ArrowRight' ? 1 : -1);
      if (next < 0 || next >= st.p.packets.length) return false;
      e.preventDefault();
      if (!e.repeat) { stop(); select(next, { push: true }); }
      return true;
    }
    if (e.key === ' ' || e.code === 'Space') {
      if (e.target.closest?.('button, a, summary, [data-k]')) return true;
      e.preventDefault();
      if (!e.repeat) $('#pePlay', view).click();
      return true;
    }
    if (e.key.toLowerCase() === 'r' && !e.repeat) { $('#peReplay', view).click(); return true; }
    if (e.key.toLowerCase() === 's' && !e.repeat) { setView(st.view === 'net' ? 'seq' : 'net'); return true; }
    if (e.key === '0' && !e.repeat && st.view === 'net') { stage?.resetCamera(); return true; }
    return false;
  }

  let resizeTimer = 0;
  addEventListener('resize', () => {
    if (view.hidden || st.view !== 'seq') return;
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const seq = $('#peSeq', view);
      const activeI = seq.contains(document.activeElement) ? document.activeElement.closest('[data-i]')?.dataset.i : null;
      renderSeq();
      if (activeI != null) seq.querySelector(`[data-i="${activeI}"]`)?.focus({ preventScroll: true });
    }, 150);
  });
  return { show, hide, renderIndex, key, reloadSolved, protocols: PROTOCOLS, get visible() { return !view.hidden; } };
}
