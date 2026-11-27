/* =========================================================================
   Netzwerk Labor · App: Navigation, Schritt-Panel, Abfrage, Üben, Spickzettel
   ========================================================================= */
import { Stage } from './scene.js';
import { SECTIONS, ALL, LIVE, GLOSSARY } from './course.js';
import { PROTOCOLS, META, TRIES } from './protocols.js';
import { createExplorer } from './explorer.js';
import { createSimulator } from './sim/index.js';
import { icon } from './icons.js';
import { PATH, pathKey } from './path.js';
import { createLadezeit } from './ladezeit.js';
const lz = createLadezeit({ icon });

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const KEY = 'netzwerk-labor-v1';
const PE_KEY = 'netzwerk-labor-pe';
const SIM_KEY = 'netzwerk-labor-sim';
const isRecord = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const fields = ['done', 'seen', 'visited', 'pos', 'goals', 'review'];
const store = { done: {}, seen: {}, drill: [], visited: {}, pos: {}, goals: {}, review: {} };
const legacyKeys = [];
function readProgress(key) {
  try {
    const data = JSON.parse(localStorage.getItem(key));
    if (isRecord(data) && (key === KEY || Array.isArray(data.drill) || fields.some((k) => isRecord(data[k])))) return data;
  } catch { /* ungültiger oder gesperrter Speicher */ }
  return {};
}
function mergeProgress(data) {
  for (const k of fields) {
    if (!isRecord(data[k])) continue;
    const entries = { ...store[k], ...data[k] };
    if (k === 'visited') for (const [id, steps] of Object.entries(data.visited)) {
      if (Array.isArray(steps) && Array.isArray(store.visited[id])) entries[id] = [...new Set([...store.visited[id], ...steps])];
    }
    store[k] = entries;
  }
  if (Array.isArray(data.drill)) store.drill.push(...data.drill);
  if (Object.hasOwn(data, 'last')) store.last = data.last;
}
function sanitizeStore(target) {
  target.drill = (Array.isArray(target.drill) ? target.drill : [])
    .filter((r) => Number.isFinite(r?.t) && Number.isInteger(r.ok) && r.ok >= 0)
    .map((r) => ({ t: r.t, ok: r.ok, ...(Number.isInteger(r.total) && r.total > 0 ? { total: r.total } : {}) }))
    .sort((a, b) => a.t - b.t)
    .filter((r, i, history) => i === 0 || r.t !== history[i - 1].t || r.ok !== history[i - 1].ok)
    .slice(-30);
  for (const k of fields) if (!isRecord(target[k])) target[k] = {};
  for (const [k, v] of Object.entries(target.done)) if (!Object.hasOwn(byId, k) || (!v || (typeof v !== 'string' && typeof v !== 'boolean'))) delete target.done[k];
  for (const [k, v] of Object.entries(target.seen)) if (!Object.hasOwn(byId, k) || !Number.isInteger(v) || v < 0) delete target.seen[k];
  for (const [k, v] of Object.entries(target.visited)) if (!Object.hasOwn(byId, k) || !Array.isArray(v) || !v.every((n) => Number.isInteger(n) && n >= 0)) delete target.visited[k];
  for (const [k, v] of Object.entries(target.pos)) if (!Object.hasOwn(byId, k) || !Number.isInteger(v) || v < 0) delete target.pos[k];
  for (const [k, v] of Object.entries(target.goals)) if (typeof v !== 'boolean') delete target.goals[k];
  for (const [k, v] of Object.entries(target.review)) if (!Number.isFinite(v?.dueAt) || typeof v.ok !== 'boolean' || !Number.isInteger(v.streak) || v.streak < 0 || v.streak > 3) delete target.review[k];
  if (typeof target.last !== 'string' || !Object.hasOwn(byId, target.last) || !byId[target.last].steps) target.last = null;
}
function readExplorerSolved() {
  try {
    const raw = JSON.parse(localStorage.getItem(PE_KEY) || '{}');
    return sanitizeExplorerSolved(raw);
  } catch { return {}; }
}
function readSimStorage() {
  try {
    const raw = JSON.parse(localStorage.getItem(SIM_KEY) || 'null');
    return isRecord(raw) ? raw : null;
  } catch { return null; }
}
function sanitizeExplorerSolved(raw) {
  if (!isRecord(raw)) return {};
  const validProtoIds = new Set(PROTOCOLS.map((p) => p.id));
  const clean = {};
  for (const [id, arr] of Object.entries(raw)) {
    if (!validProtoIds.has(id) || !Array.isArray(arr)) continue;
    const maxLen = (TRIES[id] || []).length;
    if (!maxLen) continue;
    clean[id] = arr.slice(0, maxLen).map(Boolean);
  }
  return clean;
}
const byId = Object.fromEntries(ALL.map((l) => [l.id, l]));
try {
  // Nur den früheren Schlüssel dieser Anwendung übernehmen, nie fremde Einträge.
  const key = ['cc', 'na-labor-v1'].join('');
  const old = readProgress(key);
  if (Object.keys(old).length) { mergeProgress(old); legacyKeys.push(key); }
  mergeProgress(readProgress(KEY));
} catch { /* privat/gesperrt: ohne Speichern weiter */ }
sanitizeStore(store);
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(store));
    for (const key of legacyKeys) localStorage.removeItem(key);
    legacyKeys.length = 0;
  } catch { /* privat/voll: ohne Speichern weiter */ }
}
if (legacyKeys.length) save();

const totalExplorerTries = () => Object.values(TRIES).reduce((sum, list) => sum + list.length, 0);
const countExplorerSolved = (solved = readExplorerSolved()) =>
  Object.values(solved).reduce((sum, arr) => sum + arr.filter(Boolean).length, 0);

function exportProgressData() {
  const explorer = readExplorerSolved();
  const simData = readSimStorage();
  const payload = {
    app: 'netzwerk-labor',
    version: 1,
    exportedAt: new Date().toISOString(),
    progress: { ...store },
    explorer,
    sim: simData,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `netzwerk-labor-fortschritt-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  const doneCount = LIVE.filter((l) => store.done[l.id]).length;
  return `Export gespeichert (${doneCount} Lektionen, ${countExplorerSolved(explorer)} Explorer-Aufgaben${simData ? ', Simulator' : ''}).`;
}

async function importProgressFile(file) {
  let raw;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    return { ok: false, msg: 'Ungültige JSON-Datei. Bitte eine Export-Datei aus dem Netzwerk Labor wählen.' };
  }
  if (!isRecord(raw)) {
    return { ok: false, msg: 'Ungültiges Dateiformat: JSON-Objekt erwartet.' };
  }
  if (raw.app !== undefined && raw.app !== 'netzwerk-labor') {
    return { ok: false, msg: 'Diese Datei gehört nicht zum Netzwerk Labor.' };
  }
  if (raw.version !== undefined && (!Number.isInteger(raw.version) || raw.version < 1 || raw.version > 1)) {
    return { ok: false, msg: `Unbekannte Export-Version (${raw.version}).` };
  }
  const hasEnvelope = isRecord(raw.progress) || isRecord(raw.explorer) || isRecord(raw.sim);
  const hasLegacyStore = Array.isArray(raw.drill) || fields.some((k) => isRecord(raw[k]));
  if (!hasEnvelope && !hasLegacyStore) {
    return { ok: false, msg: 'Keine gültigen Fortschrittsdaten gefunden (progress/explorer/sim fehlen).' };
  }
  const progressIn = isRecord(raw.progress) ? raw.progress : hasLegacyStore ? raw : null;
  const explorerIn = isRecord(raw.explorer) ? raw.explorer : null;
  const simIn = isRecord(raw.sim) ? raw.sim : null;
  if (progressIn) {
    const next = { done: {}, seen: {}, drill: [], visited: {}, pos: {}, goals: {}, review: {}, last: null };
    for (const k of fields) if (isRecord(progressIn[k])) next[k] = { ...progressIn[k] };
    if (Array.isArray(progressIn.drill)) next.drill = [...progressIn.drill];
    if (typeof progressIn.last === 'string') next.last = progressIn.last;
    sanitizeStore(next);
    for (const k of fields) store[k] = next[k];
    store.drill = next.drill;
    store.last = next.last;
    save();
  }
  let peSolved = countExplorerSolved();
  if (explorerIn) {
    const cleanPe = sanitizeExplorerSolved(explorerIn);
    try { localStorage.setItem(PE_KEY, JSON.stringify(cleanPe)); } catch { /* privat/voll */ }
    pe?.reloadSolved?.(cleanPe);
    peSolved = countExplorerSolved(cleanPe);
  }
  if (simIn) {
    try { localStorage.setItem(SIM_KEY, JSON.stringify(simIn)); } catch { /* privat/voll */ }
    sim?.reloadState?.(simIn);
  }
  const doneCount = LIVE.filter((l) => store.done[l.id]).length;
  const reviewCount = Object.keys(store.review).length;
  return {
    ok: true,
    msg: `Import erfolgreich: ${doneCount} Lektionen, ${reviewCount} Wiederholungen, ${peSolved} Explorer-Aufgaben${simIn ? ' und Simulator-Daten' : ''} übernommen.`,
  };
}

let lastBackupStatus = null;
function renderMasteryStrip({ withBackup = false } = {}) {
  const done = LIVE.filter((l) => store.done[l.id]).length;
  const due = dueItems().length;
  const reviews = Object.values(store.review);
  const mastered = reviews.filter((r) => r.ok && r.streak >= 2).length;
  const peSolved = countExplorerSolved();
  const peTotal = totalExplorerTries();
  const simSum = sim?.getStateSummary?.() || { savedCount: 0, labDone: 0, labTotal: 0 };
  const simSub = `Labs · ${simSum.savedCount} Gespeichert`;
  const recent = store.drill.slice(-3);
  const recentTxt = recent.length
    ? recent.map((r) => `${r.ok}/${r.total ?? 10}`).join(' · ')
    : 'noch keine Runde';
  const status = withBackup ? lastBackupStatus : null;
  if (withBackup) lastBackupStatus = null;
  return `<section class="card mastery-strip" aria-label="Lernstand${withBackup ? ' und Datensicherung' : ''}">
    <div class="mastery-stats">
      <div class="mstat"><small>LEKTIONEN</small><b>${done}/${LIVE.length}</b></div>
      <div class="mstat"><small>GESICHERT (SRS)</small><b>${mastered}</b><span>${due} fällig</span></div>
      <div class="mstat"><small>EXPLORER</small><b>${peSolved}/${peTotal}</b><span>Aufgaben</span></div>
      <div class="mstat"><small>SIMULATOR-LABS</small><b>${simSum.labDone}/${simSum.labTotal}</b><span>${esc(simSub)}</span></div>
      <div class="mstat"><small>LETZTE RUNDEN</small><b>${esc(recentTxt)}</b></div>
    </div>
    ${withBackup ? `<div class="mastery-backup">
      <button type="button" class="btn sm" id="exportBtn">↓ Export (JSON)</button>
      <button type="button" class="btn sm" id="importBtn">↑ Import (JSON)</button>
      <input type="file" id="importFile" accept=".json,application/json" hidden>
    </div>` : ''}
    ${status ? `<div class="backup-msg ${status.ok ? 'ok' : 'no'}" id="backupMsg" role="status">${esc(status.msg)}</div>` : withBackup ? '<div class="backup-msg" id="backupMsg" role="status" hidden></div>' : ''}
  </section>`;
}

function wireMasteryBackup(root, onImported) {
  const exp = $('#exportBtn', root);
  const imp = $('#importBtn', root);
  const fileIn = $('#importFile', root);
  const msg = $('#backupMsg', root);
  const showMsg = (ok, text) => {
    lastBackupStatus = { ok, msg: text };
    if (!msg) return;
    msg.hidden = false;
    msg.className = `backup-msg ${ok ? 'ok' : 'no'}`;
    msg.textContent = text;
  };
  if (exp) exp.onclick = () => showMsg(true, exportProgressData());
  if (imp && fileIn) {
    imp.onclick = () => { fileIn.value = ''; fileIn.click(); };
    fileIn.onchange = async () => {
      const f = fileIn.files?.[0];
      if (!f) return;
      const res = await importProgressFile(f);
      lastBackupStatus = res;
      if (res.ok && onImported) onImported();
      else showMsg(res.ok, res.msg);
    };
  }
}

function focusHeading(heading, preventScroll = true) {
  if (!heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll });
}

const ICON = {
  menu: icon('menu', 18), search: icon('search', 16), replay: icon('replay', 15), pause: icon('pause', 15), play: icon('play', 15),
  cam: icon('cam', 15), bulb: icon('bulb', 14), arrowR: icon('arrowR', 15), arrowL: icon('arrowL', 15),
  logo: `<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#09090b"/>
    <path d="M16 9.5 9.5 21h13Z" fill="none" stroke="#fafafa" stroke-width="1.6" stroke-linejoin="round" opacity=".55"/>
    <circle cx="16" cy="9.5" r="3" fill="#fafafa"/><circle cx="9.5" cy="21.5" r="3" fill="#fafafa"/><circle cx="22.5" cy="21.5" r="3" fill="none" stroke="#fafafa" stroke-width="1.8"/></svg>`,
};

/* ---------------- Shell ---------------- */
$('#root').innerHTML = `
<header class="top">
  <button class="iconbtn" id="menuBtn" title="Kurs (M)" aria-label="Kursmenü öffnen" aria-expanded="false" aria-controls="drawer">${ICON.menu}</button>
  <a class="brand" href="#/" title="Kursübersicht">${ICON.logo}<span>Netzwerk <em>Labor</em></span></a>
  <label class="search">${ICON.search}<input id="q" aria-label="Lektion, Protokoll oder Port suchen" placeholder="Lektion, Protokoll, Port…" autocomplete="off"><kbd>⌘K</kbd></label>
  <button class="iconbtn" id="helpBtn" title="Tastenkürzel (?)" aria-label="Tastenkürzel anzeigen" aria-haspopup="dialog">${icon('help', 17)}</button>
  <div class="exam" title="Netzwerktechnik für Fachinformatiker:innen"><span>FISI · Netzwerktechnik</span><b>interaktiv · kostenlos</b></div>
</header>
<dialog class="card shortcut-dialog" id="shortcutHelp" aria-labelledby="shortcutTitle">
  <div class="dlg-in">
    <div class="dlg-head">
      <h2 id="shortcutTitle">Tastenkürzel</h2>
      <form method="dialog"><button class="iconbtn dlg-x" aria-label="Schließen">${icon('x', 16)}</button></form>
    </div>
    <dl>
      <div><dt><kbd>←</kbd> <kbd>→</kbd></dt><dd>Schritt oder Paket wechseln</dd></div>
      <div><dt><kbd>Leertaste</kbd></dt><dd>Abspielen oder pausieren</dd></div>
      <div><dt><kbd>R</kbd></dt><dd>Schritt oder Paket wiederholen</dd></div>
      <div><dt><kbd>0</kbd></dt><dd>Kamera zurücksetzen</dd></div>
      <div><dt><kbd>A</kbd></dt><dd>Lektion automatisch abspielen</dd></div>
      <div><dt>Klick auf Gerät</dt><dd>Inspektor mit Adressen und Tabellen · <kbd>Esc</kbd> schließt</dd></div>
      <div><dt><kbd>1</kbd>–<kbd>8</kbd></dt><dd>Bits umschalten (Oktett-Übung)</dd></div>
      <div><dt><kbd>S</kbd></dt><dd>Netzwerk / Sequenz <span class="dlg-tag">nur Explorer</span></dd></div>
      <div><dt><kbd>Leertaste</kbd> · <kbd>.</kbd></dt><dd>Play/Pause · Einzelschritt · <kbd>⌘</kbd>/<kbd>Strg</kbd>+<kbd>Z</kbd> Rückgängig <span class="dlg-tag">Simulator</span></dd></div>
      <div><dt><kbd>M</kbd></dt><dd>Kursmenü öffnen / schließen</dd></div>
      <div><dt><kbd>⌘</kbd> / <kbd>Strg</kbd> + <kbd>K</kbd></dt><dd>Globale Suche</dd></div>
      <div><dt><kbd>?</kbd></dt><dd>Diese Hilfe</dd></div>
    </dl>
    <form method="dialog" class="dlg-foot"><button class="btn go" autofocus>Schließen</button></form>
  </div>
</dialog>
<div class="scrim" id="scrim"></div>
<aside class="drawer" id="drawer">
  <div class="tabs">
    <button class="tab" data-go="#/">${icon('learn', 16)} Lernen</button>
    <button class="tab" data-go="#/pfad">${icon('path', 16)} Lernpfad</button>
    <button class="tab" data-go="#/ueben">${icon('practice', 16)} Üben</button>
    <button class="tab" data-go="#/spick">${icon('sheet', 16)} Spickzettel</button>
    <button class="tab" data-go="#/glossar">${icon('glossary', 16)} Glossar</button>
    <button class="tab" data-go="#/p">${icon('protocol', 16)} Protokolle</button>
    <button class="tab" data-go="#/ladezeit">${icon('timer', 16)} Ladezeit-Labor</button>
    <button class="tab" data-go="#/sim">${icon('sim', 16)} Simulator</button>
  </div>
  <button class="iconbtn" id="drawerClose" aria-label="Menü schließen" style="position:absolute;right:12px;top:14px;width:28px;height:28px">${icon('x', 14)}</button>
  <div class="tree" id="tree"></div>
  <div class="card prog" id="prog"></div>
</aside>
<main class="app" id="lessonView" hidden>
  <section class="left">
    <div class="card lesson">
      <div class="crumbs" id="crumbs"></div>
      <div class="titlerow"><h1 id="title"></h1><span id="chips" style="display:flex;gap:8px"></span></div>
      <p class="lede" id="lede"></p>
      <div class="stagewrap">
        <div class="metrics" id="metrics"></div>
        <div class="stage" id="stage"></div>
        <aside class="insp card" id="insp" hidden tabindex="-1" aria-labelledby="inspTitle"></aside>
      </div>
      <div id="lessonTools" style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;margin-top:8px">
        <div class="legend" id="legend" style="position:static;max-width:100%"></div>
        <div class="ctrls" style="position:static;flex-wrap:wrap"><span class="hint">Ziehen = drehen · Scrollen = zoomen</span>
          <button class="iconbtn" id="camBtn" title="Kamera zurücksetzen (0)" aria-label="Kamera zurücksetzen">${ICON.cam}</button>
          <button class="iconbtn" id="replayBtn" title="Wiederholen (R)" aria-label="Wiederholen">${ICON.replay}</button>
          <button class="iconbtn" id="pauseBtn" title="Pause (Leertaste)" aria-label="Pause">${ICON.pause}</button>
          <button class="btn sm auto-btn" id="autoBtn" type="button" aria-pressed="false" title="Schritte automatisch abspielen (A)">Auto</button></div>
      </div>
    </div>
    <div class="card timeline"><div class="tl-head"><span>IN DIESER LEKTION</span><span id="tlCount"></span></div><div class="dots" id="dots"></div></div>
  </section>
  <section class="right">
    <div class="card panel" id="stepPanel"></div>
    <div class="card panel"><div class="ph">DAS LERNST DU</div><ul class="objs" id="objs"></ul></div>
    <div class="card panel src" id="sources"></div>
  </section>
</main>
<main class="app" id="pageView" hidden><div class="page"><div class="page-in" id="page"></div></div></main>`;

let stage = null;
try { stage = new Stage($('#stage')); window.__stage = stage; stage.active = false; stage.onDevice = (info) => openInspector(info, true); $('#stage').classList.add('inspectable'); } catch {
  $('#stage').innerHTML = '<div style="display:grid;place-items:center;height:100%;color:var(--muted);text-align:center;padding:20px">3D ist in diesem Browser nicht verfügbar (WebGL).<br>Text, Abfrage und Üben funktionieren trotzdem.</div>';
}
const lessonWrap = $('#lessonView .stagewrap');
const lessonTools = $('#lessonTools');
const orbitBtn = $('.orbit-btn', lessonWrap);
if (orbitBtn) $('.ctrls', lessonTools).prepend(orbitBtn);
$('.ctrls', lessonTools).hidden = !stage;
const pe = createExplorer({
  lessonHref: (id) => lessonHash(id),
  lessonTitle: (id) => Object.hasOwn(byId, id) ? byId[id].title + (byId[id].steps ? '' : ' (geplant)') : null,
  onShow: () => {
    $('#lessonView').hidden = true; $('#pageView').hidden = true;
    if (stage) stage.active = false;
    sim?.hide?.();
    cur.view = 'p'; renderTree();
  },
});
const sim = createSimulator({
  lessonHref: (id) => lessonHash(id),
  lessonTitle: (id) => Object.hasOwn(byId, id) ? byId[id].title + (byId[id].steps ? '' : ' (geplant)') : null,
  onShow: (modeId) => {
    $('#lessonView').hidden = true; $('#pageView').hidden = true;
    if (stage) stage.active = false;
    pe.hide();
    cur.view = 'sim';
    if (modeId !== undefined) cur.id = modeId;
    document.title = 'Simulator · Netzwerk Labor';
    renderTree();
  },
  onProgressChange: () => {
    renderTree();
    if (cur.view === 'start') renderStart();
    else if (cur.view === 'ueben') renderDrill();
  },
});
const drawer = $('#drawer'), scrim = $('#scrim');
let drawerFocusTimer;
const openDrawer = (on) => {
  clearTimeout(drawerFocusTimer);
  const returnFocus = !on && drawer.contains(document.activeElement);
  drawer.classList.toggle('open', on); scrim.classList.toggle('open', on);
  drawer.inert = !on; $('#menuBtn').setAttribute('aria-expanded', on);
  $('#lessonView').inert = on; $('#pageView').inert = on; $('#protoView').inert = on;
  const simView = document.getElementById('simView');
  if (simView) simView.inert = on;
  if (on && document.activeElement !== $('#q')) drawerFocusTimer = setTimeout(() => {
    ($('.tab.on', drawer) || $('.tab', drawer))?.focus({ preventScroll: true });
  }, 50);
  if (returnFocus) $('#menuBtn').focus({ preventScroll: true });
};
drawer.inert = true;
$('#menuBtn').onclick = () => openDrawer(!drawer.classList.contains('open'));
scrim.onclick = () => openDrawer(false);
$('#drawerClose').onclick = () => openDrawer(false);
const helpDialog = $('#shortcutHelp');
$('#helpBtn').onclick = () => helpDialog.showModal();
helpDialog.addEventListener('click', (e) => { if (e.target === helpDialog) helpDialog.close(); });
drawer.querySelectorAll('.tab').forEach((b) => b.onclick = () => { location.hash = b.dataset.go; openDrawer(false); });
$('#camBtn').onclick = () => stage?.resetCamera();
$('#replayBtn').onclick = () => {
  stage?.replay();
  setPauseIcon();
};
$('#pauseBtn').onclick = () => { stage?.togglePause(); setPauseIcon(); };
/* Geräte-Inspektor: Klick auf ein Gerät oder sein Namensschild zeigt, was es weiß und tut */
const KIND_INFO = {
  pc: ['Endgerät', 'Schicht 3–7', 'Sendet und empfängt eigene Daten. Kennt seine IP-Adresse, die Maske, das Gateway und einen ARP-Cache.', [['ARP-Cache', 'arp -a · ip neigh'], ['IP-Konfiguration', 'ipconfig · ip addr']]],
  switch: ['Switch', 'Schicht 2', 'Leitet Frames anhand der MAC-Adresstabelle an den richtigen Port. Unbekannte Ziele und Broadcasts flutet er.', [['MAC-Adresstabelle', 'show mac address-table'], ['VLANs', 'show vlan']]],
  router: ['Router', 'Schicht 3', 'Verbindet Netze. Wählt für jedes Paket anhand der Routing-Tabelle den nächsten Hop und baut einen neuen Ethernet-Header.', [['Routing-Tabelle', 'show ip route'], ['ARP-Tabelle', 'show ip arp']]],
  server: ['Server', 'Schicht 3–7', 'Bietet Dienste an, zum Beispiel Web, DNS oder DHCP, und lauscht dafür auf festen Ports.', [['Offene Ports', 'ss -tlnp · netstat -an'], ['ARP-Cache', 'ip neigh']]],
  ap: ['Access Point', 'Schicht 2', 'Verbindet WLAN-Clients mit dem kabelgebundenen Netz und setzt 802.11-Frames in Ethernet-Frames um.', [['Verbundene Clients', 'Client-Liste im Controller']]],
  cloud: ['Fremdes Netz', '–', 'Steht für Netze, die du nicht verwaltest, zum Beispiel das Internet oder ein Provider-Netz.', []],
  firewall: ['Firewall', 'Schicht 3–7', 'Lässt Verkehr zwischen Zonen nur nach Regeln durch. Merkt sich erlaubte Verbindungen (stateful).', [['Regeln', 'Regelwerk der Firewall'], ['Verbindungen', 'State-Tabelle']]],
};
const LINK_NAME = { utp: 'Kupfer (RJ-45)', fiber: 'Glasfaser', trunk: 'Trunk (802.1Q)', console: 'Konsole' };
let inspected = null, inspectorReturn = null;
function openInspector(info, focus) {
  if (!info) return;
  const box = $('#insp');
  const [type, layer, role, cmds] = KIND_INFO[info.kind] || [info.kind, '', '', []];
  inspected = info.id;
  if (focus) inspectorReturn = document.activeElement;
  box.innerHTML = `<div class="insp-h"><div><small>${esc(type)} · ${esc(layer)}</small><h3 id="inspTitle">${esc(info.name)}</h3>${info.sub ? `<code>${esc(info.sub)}</code>` : ''}</div>
      <button class="iconbtn" type="button" id="inspClose" aria-label="Inspektor schließen">${icon('x', 14)}</button></div>
    <p class="insp-role">${role}</p>
    ${info.flows.length ? `<div class="insp-sec"><small>IN DIESEM SCHRITT</small><ul>${info.flows.map((f) => `<li><b>${f.role}</b> ${esc(f.label)} <span>${esc(f.from)} → ${esc(f.to)}</span></li>`).join('')}</ul></div>`
      : `<div class="insp-sec"><small>IN DIESEM SCHRITT</small><p class="insp-quiet">${info.hi ? 'Hervorgehoben, aber ohne Paketverkehr.' : 'Kein Paket läuft über dieses Gerät.'}</p></div>`}
    ${info.table ? `<div class="insp-sec"><small>${esc(info.table.title).toUpperCase()} · STAND JETZT</small><table><tr>${info.table.cols.map((c) => `<th>${c}</th>`).join('')}</tr>${info.table.rows.length ? info.table.rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${info.table.cols.length}" class="insp-quiet">(leer)</td></tr>`}</table></div>` : ''}
    ${info.links.length ? `<div class="insp-sec"><small>VERBUNDEN MIT</small><ul>${info.links.map((l) => `<li>${esc(l.peer)} <span>${LINK_NAME[l.kind] || esc(l.kind)}${l.note ? ` · ${esc(String(l.note).replace(/<[^>]*>/g, ''))}` : ''}</span></li>`).join('')}</ul></div>` : ''}
    ${cmds.length ? `<div class="insp-sec"><small>SO SIEHST DU ES AM ECHTEN GERÄT</small><ul>${cmds.map(([t, c]) => `<li>${t} <code>${esc(c)}</code></li>`).join('')}</ul></div>` : ''}`;
  box.hidden = false;
  $('#inspClose').onclick = () => closeInspector(true);
  if (focus) box.focus({ preventScroll: true });
}
function closeInspector(restore) {
  const box = $('#insp');
  if (box.hidden) return;
  box.hidden = true; inspected = null;
  if (restore && inspectorReturn?.isConnected) inspectorReturn.focus({ preventScroll: true });
  inspectorReturn = null;
}
function refreshInspector() {
  if (!inspected || !stage) return;
  const info = stage.inspect(inspected);
  if (info && stage.s?.show && !stage.s.show.includes(inspected)) closeInspector(false);
  else if (info) openInspector(info, false);
  else closeInspector(false);
}

/* Auto-Modus: weiter, wenn die Animation einmal durchgelaufen ist und der Text gelesen sein kann */
const auto = { on: false, since: 0, read: 0, lastT: 0, looped: false, last: true, next: null };
function setAuto(on) {
  auto.on = on;
  const b = $('#autoBtn');
  b.setAttribute('aria-pressed', String(on));
  b.classList.toggle('on', on);
  b.textContent = on ? 'Auto an' : 'Auto';
  if (on) { auto.since = performance.now(); auto.lastT = stage?.t ?? 0; auto.looped = false; if (stage?.paused) $('#pauseBtn').click(); }
}
$('#autoBtn').onclick = () => setAuto(!auto.on);
setInterval(() => {
  if (!auto.on || cur.view !== 'lesson' || !stage || stage.paused || document.hidden) return;
  const t = stage.t;
  if (t < auto.lastT - 0.05) auto.looped = true;
  auto.lastT = t;
  const animDone = !(Number.isFinite(stage.cycle) && stage.cycle > 0) || auto.looped;
  if (!animDone || performance.now() - auto.since < auto.read) return;
  if (auto.last) { setAuto(false); return; }
  auto.since = performance.now() + 1e9;
  auto.next?.();
}, 250);
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
function setPauseIcon() {
  if (!stage) return;
  const button = $('#pauseBtn');
  button.innerHTML = stage.paused ? ICON.play : ICON.pause;
  const label = stage.staticFrame === true ? 'Abspielen' : stage.paused ? 'Fortsetzen' : 'Pause';
  button.title = `${label} (Leertaste)`;
  button.setAttribute('aria-label', label);
  lessonWrap.classList.toggle('paused', !!stage.paused);
}
reducedMotion.addEventListener('change', setPauseIcon);
$('#q').addEventListener('input', () => { renderTree(); openDrawer(true); });
$('#q').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { e.target.value = ''; renderTree(); openDrawer(false); e.target.blur(); }
  else if (e.key === 'Enter') {
    const first = $('#tree a.les');
    if (first) {
      e.preventDefault();
      location.hash = first.getAttribute('href');
      e.target.value = '';
      renderTree();
      openDrawer(false);
      e.target.blur();
    }
  }
});

/* ---------------- Baum ---------------- */
const searchText = (l) => (l._st ||= [l.title, l.lede, ...(l.plan || []), ...(l.objectives || []).map((o) => o[0]),
  ...GLOSSARY.filter((g) => g[3] === l.id).flatMap((g) => [g[0], g[1]])].join(' ').toLowerCase());
const protoSearchText = (p) => (p._st ||= [p.name, p.full, p.desc, p.cat, ...(p.facts || []).flat(),
  ...(META[p.id]?.ports || []).map(String), ...(META[p.id]?.tr || [])].join(' ').toLowerCase());
const simPresetSearchText = (p) => (p._st ||= [
  'simulator', 'topologie', p.id, p.title, p.subtitle, p.desc,
  ...(p.topology?.devices || []).flatMap((d) => [d.type, d.name]),
].filter(Boolean).join(' ').toLowerCase());
const simLabSearchText = (l) => (l._st ||= [
  'simulator', 'lab', 'aufgabe', 'übung', 'praxis', 'fisi',
  l.id, l.title, l.subtitle, l.desc, l.scenario, l.difficulty,
  ...(l.relatedLessons || []), ...(l.lessonIds || []), ...(l.tags || []),
].filter(Boolean).join(' ').toLowerCase());
function isSimLabSolved(labId) {
  if (typeof sim?.isLabSolved === 'function') return sim.isLabSolved(labId);
  const entry = readSimStorage()?.labs?.[labId];
  return Boolean(entry === true || entry?.solved);
}
function matchSimPresets(ql) {
  if (!ql) return [];
  const out = [];
  for (const lab of (sim.labs || [])) {
    if (simLabSearchText(lab).includes(ql)) {
      const solved = isSimLabSolved(lab.id);
      out.push({
        id: `lab:${lab.id}`,
        href: `#/sim/lab/${lab.id}`,
        title: lab.title,
        why: solved ? 'Lab ✓' : 'Lab',
        done: solved,
      });
    }
  }
  const sandboxHay = 'simulator sandkasten sandbox topologie netzwerk ping traceroute router switch lan rack';
  if (sandboxHay.includes(ql)) {
    out.push({ id: 'sandbox', href: '#/sim/sandbox', title: 'Sandkasten (Freie Topologie)', why: 'Simulator' });
  }
  for (const p of (sim.presets || [])) {
    if (simPresetSearchText(p).includes(ql)) {
      const devCount = p.topology?.devices?.length;
      out.push({ id: p.id, href: `#/sim/preset/${p.id}`, title: p.title, why: devCount ? `${devCount} Geräte` : 'Vorlage' });
    }
  }
  return out;
}
function matchProtocols(ql) {
  if (!ql) return [];
  const portQ = /^\d{1,5}$/.test(ql) ? +ql : null;
  const trQ = /^(tcp|udp)$/.test(ql) ? ql.toUpperCase() : null;
  const anyPortHit = portQ != null && PROTOCOLS.some((p) => (META[p.id]?.ports || []).includes(portQ));
  const out = [];
  for (const p of PROTOCOLS) {
    const m = META[p.id] || { ports: [], tr: [] };
    if (portQ != null && m.ports.includes(portQ)) { out.push({ p, why: `Port ${portQ}` }); continue; }
    if (portQ != null && anyPortHit) continue;
    if (trQ && m.tr.includes(trQ)) { out.push({ p, why: trQ }); continue; }
    if (protoSearchText(p).includes(ql)) out.push({ p, why: `${p.packets.length} Pkt` });
  }
  return out;
}
function renderTree() {
  const q = $('#q').value.trim().toLowerCase();
  const total = ALL.length, live = LIVE.length, done = LIVE.filter((l) => store.done[l.id]).length;
  const planned = total - live;
  let html = `<div class="tree-h"><span>${icon('course', 15)} Kurs</span><small>${planned ? `${total} Lektionen · ${live} spielbar` : `${live} Lektionen`}</small></div>`;
  let hits = 0;
  for (const s of SECTIONS) {
    const ls = s.lessons.filter((l) => !q || searchText(l).includes(q));
    if (!ls.length) continue;
    hits += ls.length;
    const open = q || ls.some((l) => l.id === cur.lesson?.id) ? 'open' : '';
    const d = s.lessons.filter((l) => store.done[l.id]).length;
    html += `<details class="sec" ${open}><summary><span class="car">›</span><span class="fold" style="background:${s.color}"></span>${s.n}. ${s.title}<small>${d}/${s.lessons.length}</small></summary>`;
    for (const l of ls) {
      const st = store.done[l.id] ? icon('check', 13) : l.steps ? icon('dot', 12) : icon('circle', 10, 'faint');
      html += `<a class="les ${l.steps ? '' : 'plan'} ${store.done[l.id] ? 'done' : ''} ${cur.view === 'lesson' && l.id === cur.lesson?.id ? 'cur' : ''}" href="${lessonHash(l.id)}"><span class="st">${st}</span>${l.title}${l.steps ? (store.done[l.id] ? '' : '<span class="live">3D</span>') : '<span class="soon">geplant</span>'}</a>`;
    }
    html += '</details>';
  }
  const protoHits = q ? matchProtocols(q) : [];
  if (protoHits.length) {
    hits += protoHits.length;
    html += `<details class="sec" open><summary><span class="car">›</span><span class="fold" style="background:var(--blue)"></span>Protokoll-Explorer<small>${protoHits.length}</small></summary>`;
    for (const { p, why } of protoHits) {
      html += `<a class="les proto-hit ${cur.view === 'p' && cur.protocol === p.id ? 'cur' : ''}" href="#/p/${p.id}"><span class="st">${icon('protocol', 13)}</span>${esc(p.name)}<span class="live">${esc(why)}</span></a>`;
    }
    html += '</details>';
  }
  const simHits = q ? matchSimPresets(q) : [];
  if (simHits.length) {
    hits += simHits.length;
    html += `<details class="sec" open><summary><span class="car">›</span><span class="fold" style="background:var(--orange)"></span>Netzwerk-Simulator<small>${simHits.length}</small></summary>`;
    for (const { id, href, title, why, done: isDone } of simHits) {
      html += `<a class="les sim-hit ${isDone ? 'done' : ''} ${cur.view === 'sim' && cur.id === id ? 'cur' : ''}" href="${href}"><span class="st">${isDone ? icon('check', 13) : icon('sim', 13)}</span>${esc(title)}<span class="live">${esc(why)}</span></a>`;
    }
    html += '</details>';
  }
  if (q && !hits) html += `<p style="color:var(--muted);padding:8px 6px">Nichts gefunden für „${esc(q)}“.</p>`;
  $('#tree').innerHTML = html;
  $('#tree').querySelectorAll('a').forEach((a) => a.onclick = (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    if ($('#q').value) { $('#q').value = ''; renderTree(); }
    openDrawer(false);
    location.hash = href;
  });
  $('#prog').innerHTML = `<div style="display:flex;justify-content:space-between"><span>FORTSCHRITT</span><span>${done} / ${live} fertig</span></div><div class="bar"><i style="width:${(done / live) * 100}%"></i></div>${planned ? `<small style="font-weight:500;color:var(--muted)">${planned} weitere Lektionen geplant</small>` : ''}`;
  drawer.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', (b.dataset.go === '#/' && (cur.view === 'lesson' || cur.view === 'start')) || b.dataset.go === '#/' + cur.view));
}

/* ---------------- Router ---------------- */
const cur = { view: '', id: null, lesson: null, protocol: null, step: 0 };
const lessonHash = (id, s = 0) => `#/l/${id}${byId[id].steps ? '/' + (s + 1) : ''}`;
const validNumber = (part, max) => /^\d+$/.test(part ?? '') && +part >= 1 && +part <= max;
function route() {
  const hash = location.hash;
  const parts = hash.match(/^#\/([^?]*)(?:\?(.*))?$/);
  const [rawView, id, number, ...rest] = (parts?.[1] ?? '').split('/');
  const view = rawView === 'explorer' ? 'p' : rawView === 'spickzettel' ? 'spick' : rawView;
  const query = parts?.[2];
  const catalog = view === 'p' && (id === undefined || (id === '' && number === undefined));
  const simCatalog = view === 'sim' && (id === undefined || (id === '' && number === undefined));
  const normalize = (url) => { if (url !== hash) history.replaceState(history.state, '', url); };
  if (!hash || hash === '#/') showPage('start', renderStart);
  else if (query !== undefined && !catalog && view !== 'sim') showNotFound(view);
  else if (view === 'ueben' && !rest.length && (
    id === undefined
    || ((id === 'faellig' || id === 'rechnen') && number === undefined)
    || (id === 'modul' && (number === undefined || SECTIONS.some((s) => s.n === number || String(+s.n) === number)))
  )) {
    const mode = id === 'faellig' ? 'due' : id === 'rechnen' ? 'math' : id === 'modul' ? 'modul' : 'mix';
    const secObj = mode === 'modul'
      ? (SECTIONS.find((s) => s.n === number || String(+s.n) === number) || SECTIONS[0])
      : null;
    const secN = secObj ? secObj.n : null;
    if (mode === 'modul') normalize(`#/ueben/modul/${secN}`);
    const sameConfig = drill && drill.mode === mode && drill.secN === secN;
    const ongoing = sameConfig && (mode === 'math' ? drill.totalCount > 0 || drill.answered : (drill.i < drill.qs.length && (drill.i > 0 || drill.answered)));
    if (!sameConfig || (cur.view !== 'ueben' && !ongoing)) newDrill(mode, secN);
    showPage('ueben', renderDrill);
  } else if (view === 'spick' && id === undefined) {
    normalize('#/spick');
    showPage('spick', renderSpick);
  } else if (view === 'glossar' && id === undefined) showPage('glossar', renderGlossar);
  else if (view === 'pfad' && id === undefined) showPage('pfad', renderPfad);
  else if (view === 'ladezeit' && id === undefined) showPage('ladezeit', () => lz.render($('#page')));
  else if (simCatalog) {
    cur.id = null;
    showPage('sim', () => sim.renderIndex($('#page')));
  } else if (view === 'sim' && id === 'sandbox' && number === undefined && !rest.length) {
    const entering = !sim.visible || cur.id !== 'sandbox';
    cur.id = 'sandbox';
    sim.show('sandbox');
    if (entering) focusHeading($('#simView h1'));
  } else if (view === 'sim' && id === 'preset' && number && !rest.length) {
    const presets = sim.presets || [];
    if (presets.length && !presets.some((p) => p.id === number)) showNotFound('sim');
    else {
      const entering = !sim.visible || cur.id !== number;
      cur.id = number;
      sim.show(number);
      if (entering) focusHeading($('#simView h1'));
    }
  } else if (view === 'sim' && id === 'lab' && number && !rest.length) {
    const labs = sim.labs || [];
    if (labs.length && !labs.some((l) => l.id === number)) showNotFound('sim');
    else {
      const modeId = `lab:${number}`;
      const entering = !sim.visible || cur.id !== modeId;
      cur.id = modeId;
      sim.show(modeId);
      if (entering) focusHeading($('#simView h1'));
    }
  } else if (view === 'sim' && id && number === undefined && !rest.length && (sim.labs || []).some((l) => l.id === id)) {
    normalize(`#/sim/lab/${id}`);
    const modeId = `lab:${id}`;
    const entering = !sim.visible || cur.id !== modeId;
    cur.id = modeId;
    sim.show(modeId);
    if (entering) focusHeading($('#simView h1'));
  } else if (view === 'sim' && id && number === undefined && !rest.length && (sim.presets || []).some((p) => p.id === id)) {
    normalize(`#/sim/preset/${id}`);
    const entering = !sim.visible || cur.id !== id;
    cur.id = id;
    sim.show(id);
    if (entering) focusHeading($('#simView h1'));
  } else if (catalog) {
    if (rawView === 'explorer') normalize(query ? `#/p/?${query}` : '#/p');
    showPage('p', () => pe.renderIndex($('#page'), new URLSearchParams(query).get('q') || ''));
  } else if (view === 'p' && !rest.length) {
    const protocol = pe.protocols.find((p) => p.id === id);
    if (!protocol) showNotFound(view);
    else {
      const valid = validNumber(number, protocol.packets.length), n = valid ? +number : 1;
      normalize(`#/p/${id}/${n}`);
      const entering = !pe.visible || cur.protocol !== id;
      cur.protocol = id;
      pe.show(id, n);
      linkStandards();
      $('#peNow .route-notice')?.remove();
      if (number !== undefined && !valid) $('#peNow').insertAdjacentHTML('afterbegin', routeNotice('Paket'));
      if (entering) focusHeading($('#peTitle'));
    }
  } else if (view === 'l' && !rest.length && id && Object.hasOwn(byId, id)) {
    const lesson = byId[id];
    if (!lesson.steps) {
      normalize(lessonHash(id));
      showPage('lesson', () => renderPlanned(lesson), lesson);
    } else {
      const valid = validNumber(number, lesson.steps.length + 1), step = valid ? +number - 1 : 0;
      normalize(lessonHash(id, step));
      showLesson(lesson, step, number !== undefined && !valid);
    }
  } else showNotFound(view);
}
function routeNotice(unit) {
  return `<p class="route-notice" role="status">Ungültige Nummer im Link. Geöffnet wurde ${unit} 1.</p>`;
}
function linkStandards() {
  for (const fact of document.querySelectorAll('#peInfo .pe-facts > div')) {
    if (fact.firstElementChild.textContent !== 'Standard') continue;
    const value = fact.lastElementChild;
    if (value.querySelector('a')) continue;
    value.innerHTML = value.innerHTML.replace(/\bRFC (\d+(?:,\s*\d+)*)/g, (_, numbers) =>
      numbers.match(/\d+/g).map((n) => `<a href="https://www.rfc-editor.org/rfc/rfc${n}.html" target="_blank" rel="noopener">RFC ${n}</a>`).join(', '));
  }
}
function showNotFound(view) {
  const title = view === 'l' ? 'Lektion nicht gefunden' : view === 'p' ? 'Protokoll nicht gefunden' : view === 'sim' ? 'Simulator-Vorlage nicht gefunden' : 'Seite nicht gefunden';
  const link = view === 'p' ? '<a class="btn" href="#/p">Zur Protokollübersicht</a>' : view === 'sim' ? '<a class="btn" href="#/sim">Zum Simulator</a>' : '<a class="btn" href="#/">Zur Kursübersicht</a>';
  showPage('missing', () => { $('#page').innerHTML = `<h1>${title}</h1><p>Prüfe den Link oder öffne die Übersicht.</p>${link}`; });
}
function showPage(view, fn, lesson) {
  pe.hide(); sim.hide(); lz.stop($('#page')); closeInspector(false); cur.view = view; cur.lesson = lesson || cur.lesson;
  if (stage) stage.active = false;
  document.title = ({ start: 'Netzwerk Labor · Kursübersicht', ueben: 'Üben · Netzwerk Labor', spick: 'Spickzettel · Netzwerk Labor', pfad: 'Lernpfad · Netzwerk Labor', ladezeit: 'Ladezeit-Labor · Netzwerk Labor', glossar: 'Glossar · Netzwerk Labor', p: 'Protokolle · Netzwerk Labor', sim: 'Simulator · Netzwerk Labor', missing: 'Nicht gefunden · Netzwerk Labor' })[view] || `${lesson?.title || 'Netzwerk Labor'} · Netzwerk Labor`;
  $('#lessonView').hidden = true; $('#pageView').hidden = false;
  fn(); renderTree();
  $('#pageView .page').scrollTop = 0;
  focusHeading($('#page h1'));
}

function nextOpenLesson(after) {
  const i = LIVE.indexOf(after);
  return [...LIVE.slice(i + 1), ...LIVE.slice(0, Math.max(0, i))].find((l) => !store.done[l.id]);
}

/* ---------------- Lektion ---------------- */
let renderedLesson;
function showLesson(lesson, step, corrected) {
  pe.hide(); sim.hide();
  const lessonView = $('#lessonView');
  const wasVisible = !lessonView.hidden;
  const previousStep = cur.step;
  const fresh = renderedLesson !== lesson;
  const quiz = step === lesson.steps.length;
  const focusedNav = document.activeElement?.closest('#prev:focus-visible, #next:focus-visible');
  lessonView.hidden = false; $('#pageView').hidden = true;
  cur.view = 'lesson'; renderedLesson = lesson;
  cur.lesson = lesson; cur.step = step;
  lessonView.classList.toggle('quiz-mode', quiz);
  lessonWrap.classList.toggle('quiz', quiz);
  lessonWrap.inert = quiz; lessonWrap.setAttribute('aria-hidden', quiz);
  lessonTools.hidden = quiz;
  if (stage && orbitBtn?.getAttribute('aria-pressed') === 'true' && (fresh || !wasVisible || previousStep !== step)) stage.setTouchOrbit(false);
  store.last = lesson.id; store.pos[lesson.id] = step; store.seen[lesson.id] = Math.max(store.seen[lesson.id] || 0, step);
  const vis = new Set(store.visited[lesson.id] || []); vis.add(step); store.visited[lesson.id] = [...vis]; save();
  const sec = lesson.section, idx = sec.lessons.findIndex((x) => x.id === lesson.id) + 1;
  if (fresh) {
    $('#crumbs').innerHTML = `<span>${sec.n}. ${sec.title}</span><span>Lektion ${idx} von ${sec.lessons.length}</span><span style="color:var(--muted-2)">${sec.domain}</span>`;
    $('#title').textContent = lesson.title;
    $('#chips').innerHTML = `<span class="chip y">${icon('clock', 13)} ${lesson.min} Min.</span><span class="chip g">${icon('level', 13)} ${lesson.level}</span><span class="chip v">${icon('steps', 13)} ${lesson.steps.length} Schritte</span>`;
    $('#lede').textContent = lesson.lede;
    $('#metrics').innerHTML = lesson.metrics.map(([k, ic]) => `<div class="metric" data-k="${k}"><div class="k"><span>${ic}</span>${k}</div><div class="v">–</div></div>`).join('');
    $('#legend').innerHTML = lesson.scene.type === 'net'
      ? `<span><i style="background:#a6d38b"></i>Frame</span><span><i style="background:#e5534b"></i>Broadcast</span><span><i style="background:#7fc278"></i>Antwort</span><span><i style="background:#93c0ef"></i>IP-Header</span>`
      : lesson.scene.type === 'octet' ? `<span><i style="background:#a6d38b"></i>Bit = 1</span><span><i style="background:#d0d0d2"></i>Bit = 0</span><span><i style="background:#f6cfa8"></i>wird geprüft</span>`
        : lesson.scene.type === 'addr' ? `<span><i style="background:#7fb2ea"></i>Netz-Bit</span><span><i style="background:#f2a66b"></i>Host-Bit</span><span><i style="background:#e5534b"></i>Präfix-Grenze</span>`
        : `<span><i style="background:#5b9bd5"></i>Netzadresse</span><span><i style="background:#d0683a"></i>Broadcast</span><span><i style="background:#e5534b"></i>Host</span>`;
  }
  if (fresh || !wasVisible) {
    const jit = lesson.jit;
    const matchedProtos = PROTOCOLS.filter((p) => p.lesson === lesson.id);
    const protoCards = matchedProtos.map((p) => {
      const tries = (TRIES[p.id] || []).length;
      return `<a class="proto-cta" href="#/p/${p.id}">
        <small>PROTOKOLL-EXPLORER (INTERAKTIV)</small>
        <b>${icon('protocol', 14)} ${esc(p.name)} Paket für Paket →</b>
        <span>${p.packets.length} Pakete${tries ? ` · ${tries} ${tries === 1 ? 'Aufgabe' : 'Aufgaben'}` : ''}</span>
      </a>`;
    }).join('');
    const matchedLabs = sim?.getLabsForLesson?.(lesson.id) || [];
    const labCards = matchedLabs.map((lab) => {
      const solved = isSimLabSolved(lab.id);
      const meta = [lab.difficulty, lab.durationMin ? `~${lab.durationMin} Min.` : ''].filter(Boolean).join(' · ');
      return `<a class="sim-lab-cta${solved ? ' solved' : ''}" href="#/sim/lab/${esc(lab.id)}">
        <small>SIMULATOR-LAB (PRAXIS)${solved ? ' · ✓ GELÖST' : ''}</small>
        <b>${solved ? icon('check', 14) : icon('sim', 14)} ${esc(lab.title)} →</b>
        <span>${esc(lab.subtitle || lab.desc || 'Geführte Aufgabe im Netzwerk-Simulator')}${meta ? ` · ${esc(meta)}` : ''}</span>
      </a>`;
    }).join('');
    $('#sources').innerHTML = `<div class="ph">QUELLEN</div>
      ${protoCards}
      ${labCards}
      <div class="primary"><small>KOSTENLOSES VIDEO (EXTERN)</small><a href="${jit.url}" target="_blank" rel="noopener">Jeremy's IT Lab · ${jit.day}: ${jit.title} ${icon('ext', 12, 'ext')}</a></div>
      ${lesson.sources.filter(([t]) => !t.includes(jit.day)).map(([t, u]) => `<a href="${u}" target="_blank" rel="noopener">${t} ${icon('ext', 12, 'ext')}</a>`).join('')}
      ${lesson.old ? `<a href="${lesson.old}" target="_blank" rel="noopener">Ausführliche Text-Lektion mit Drill ${icon('ext', 12, 'ext')}</a>` : ''}
      ${jit.url.includes('/@') ? `<small style="display:block;color:var(--muted-2);margin-top:6px">Im Kanal nach „${jit.day}“ suchen.</small>` : ''}
      <div class="ask">Etwas unklar? Frag in der Klasse, deine Lehrkraft oder einen KI-Assistenten: „Warum ist das so?“</div>`;
  }
  document.title = `${lesson.title} · Netzwerk Labor`;
  const s = lesson.steps[Math.min(step, lesson.steps.length - 1)];
  if (!quiz && lesson.scene.type === 'net') {
    const L = { frame: ['#a6d38b', 'Frame'], data: ['#f6b98a', 'Daten'], bcast: ['#e5534b', 'Broadcast'], reply: ['#7fc278', 'Antwort'], arp: ['#f2c14e', 'Steuerung (ARP, Hello, SYN …)'], layers: ['#93c0ef', 'Paket mit Headern'] };
    const used = [...new Set((s.flows || []).map((f) => (f.layers ? 'layers' : f.kind || 'data')))];
    if (s.parcel) used.push('layers');
    $('#legend').innerHTML = [...new Set(used)].map((k) => `<span><i style="background:${L[k][0]}"></i>${L[k][1]}</span>`).join('');
  }
  // Zeitleiste
  const n = lesson.steps.length;
  $('#tlCount').textContent = quiz ? 'Abfrage' : `Schritt ${step + 1} von ${n}`;
  const dots = $('#dots');
  if (fresh) {
    dots.style.setProperty('--rail-inset', `${50 / (n + 1)}%`);
    dots.innerHTML = '<span class="dot-rail" aria-hidden="true"></span>' + lesson.steps.map((st, i) => `<button class="dot" data-i="${i}" title="${st.title.replace(/"/g, '')}"><b>${i + 1}</b><small>${short(st.title)}</small></button>`).join('')
      + `<button class="dot quiz" data-i="${n}" title="Abfrage"><b>?</b><small>Abfrage</small></button>`;
  }
  dots.style.setProperty('--rail-progress', step / n);
  dots.querySelectorAll('.dot').forEach((d, i) => {
    d.classList.toggle('past', i < step);
    d.classList.toggle('cur', i === step);
    if (i === step) d.setAttribute('aria-current', 'step');
    else d.removeAttribute('aria-current');
  });
  // Ziele
  const seenSet = new Set(store.visited[lesson.id] || []);
  const practical = (i) => lesson.id === 'oktett' && i === lesson.objectives.length - 1;
  const objDone = (at, i) => (practical(i) ? !!store.goals.oktett : store.done[lesson.id] || (seenSet.has(at) && step > at));
  $('#objs').innerHTML = lesson.objectives.map(([t, at], i) => `<li class="${objDone(at, i) ? 'done' : ''}"><i>${objDone(at, i) ? '✓' : ''}</i>${t}</li>`).join('');
  if (stage) stage.active = !quiz;
  if (quiz) { closeInspector(false); renderQuiz(lesson); }
  else {
    renderStep(lesson, step, s, !fresh && wasVisible ? Math.sign(step - previousStep) : 0);
    if (corrected) $('#stepPanel').insertAdjacentHTML('afterbegin', routeNotice('Schritt'));
    if (s.m) setMetrics(s.m);
    if (s.bits) updateBits(s.bits);
    if (stage) {
      if (stage.def !== lesson.scene) stage.load(lesson.scene);
      stage.onReadout = lesson.scene.type === 'octet' ? (m) => updateBits(m['BINÄR']) : null;
      stage.step(s);
      refreshInspector();
    }
    setPauseIcon();
  }
  $('.right', lessonView).scrollTop = 0;
  if (quiz) focusHeading($('#stepPanel h2'), !matchMedia('(max-width: 1000px)').matches);
  else if (fresh || !wasVisible) focusHeading($('#title'));
  else if (focusedNav) {
    const panel = $('#stepPanel');
    const nextFocus = $(`#${focusedNav.id}:enabled`, panel) || $('.nav button:enabled', panel) || $('h2', panel);
    if (nextFocus?.matches('h2')) focusHeading(nextFocus);
    else nextFocus?.focus({ preventScroll: true });
  }
  renderTree();
}
const short = (t) => (t.length > 22 ? t.slice(0, 21) + '…' : t);
function setMetrics(m) {
  for (const el of document.querySelectorAll('#metrics .metric')) {
    const v = m[el.dataset.k];
    if (v === undefined) continue;
    const box = el.querySelector('.v');
    if (box.textContent !== String(v)) { box.textContent = v; el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); clearTimeout(el._ft); el._ft = setTimeout(() => el.classList.remove('flash'), 900); }
  }
}
function go(i) { location.hash = lessonHash(cur.lesson.id, i); }

function moveStep(direction) {
  const next = cur.step + direction;
  if (next < 0 || next > cur.lesson.steps.length) return false;
  go(next);
  return true;
}

const timeline = $('#dots');
timeline.onclick = (e) => {
  const dot = e.target.closest('.dot');
  if (dot) go(+dot.dataset.i);
};
let swipeStart;
timeline.addEventListener('touchstart', (e) => {
  const touch = e.touches.length === 1 ? e.touches[0] : null;
  swipeStart = touch && { x: touch.clientX, y: touch.clientY, at: e.timeStamp };
}, { passive: true });
timeline.addEventListener('touchcancel', () => { swipeStart = null; });
timeline.addEventListener('touchend', (e) => {
  if (!swipeStart || e.touches.length) return;
  const { x, y, at } = swipeStart;
  swipeStart = null;
  const touch = e.changedTouches[0];
  const dx = touch.clientX - x, dy = touch.clientY - y;
  if (e.timeStamp - at < 700 && Math.abs(dx) > 50 && Math.abs(dy) < Math.abs(dx) * 0.6) {
    e.preventDefault();
    moveStep(dx < 0 ? 1 : -1);
  }
}, { passive: false });

let currentBits = '';
function updateBits(bits) {
  currentBits = bits;
  const value = parseInt(bits, 2);
  setMetrics({ 'BINÄR': bits, DEZIMAL: String(value) });
  const task = $('#stepPanel .step-copy .bit-task');
  if (!task) return;
  task.querySelectorAll('[data-bit]').forEach((b, i) => {
    const on = bits[i] === '1';
    b.setAttribute('aria-pressed', String(on));
    b.classList.toggle('go', on);
  });
  const target = +task.dataset.target;
  const done = value === target;
  const readout = $('output', task);
  const result = `${bits} = ${value} · Ziel: ${target}${done ? ' · geschafft ✓' : ''}`;
  if (readout.textContent !== result) readout.textContent = result;
  $('.goalmsg', task).hidden = !done;
  if (done && !store.goals.oktett) {
    store.goals.oktett = true; save();
    const item = $('#objs li:last-child');
    item.classList.add('done'); $('i', item).textContent = '✓';
  }
}
function toggleBit(i) {
  if (!cur.lesson.steps[cur.step]?.interactive) return;
  if (stage) stage.toggleBit(i);
  else updateBits(currentBits.slice(0, i) + (currentBits[i] === '1' ? '0' : '1') + currentBits.slice(i + 1));
}

function renderStep(lesson, i, s, direction) {
  const n = lesson.steps.length;
  const next = i + 1 < n ? lesson.steps[i + 1].title : 'Abfrage';
  const panel = $('#stepPanel');
  const oldCopy = direction && !reducedMotion.matches && $('.step-copy', panel);
  const outgoing = oldCopy && oldCopy.cloneNode(true);
  if (outgoing) {
    Object.assign(outgoing.style, {
      top: `${oldCopy.offsetTop}px`, left: `${oldCopy.offsetLeft}px`, width: `${oldCopy.offsetWidth}px`,
    });
    Array.from(outgoing.children).forEach((el, index) => {
      const { opacity, transform } = getComputedStyle(oldCopy.children[index]);
      Object.assign(el.style, { opacity, transform });
    });
  }
  panel.style.setProperty('--step-shift', `${direction * 14}px`);
  panel.innerHTML = `
    <div class="ph"><span>SCHRITT ${i + 1} / ${n}</span><span class="badge ${s.tag}">${s.tag}</span></div>
    <div class="step-copy${outgoing ? ' step-enter' : ''}">
      <h2>${s.title}</h2>
      ${s.text.map((p) => (p.startsWith('<pre') ? p : `<p>${p}</p>`)).join('')}
      ${s.interactive ? `<div class="bit-task" data-target="${s.target}">
        <div role="group" aria-label="Bits einstellen" style="display:flex;flex-wrap:wrap;gap:8px">
          ${Array.from({ length: 8 }, (_, bit) => `<button type="button" class="btn sm" data-bit="${bit}" aria-label="Stellenwert ${128 >> bit}" aria-pressed="false">${128 >> bit}</button>`).join('')}
        </div>
        <p style="margin:8px 0"><output></output></p>
        <div class="tip goalmsg" hidden style="background:var(--green)"><div class="ic">✓</div><div><small>GESCHAFFT</small>Richtig eingestellt. Probier noch 99 und 240.</div></div>
      </div>` : ''}
      ${s.tip ? `<div class="tip"><div class="ic">${ICON.bulb}</div><div><small>GUT ZU WISSEN</small>${s.tip}</div></div>` : ''}
    </div>
    <div class="nav">
      <button class="btn" id="prev" ${i === 0 ? 'disabled' : ''}>${ICON.arrowL} Zurück</button>
      <button class="btn go" id="next"><span><small>Weiter:</small>${next}</span>${ICON.arrowR}</button>
    </div>
    <div class="keys"><kbd>←</kbd><kbd>→</kbd> Schritt · <kbd>R</kbd> wiederholen · <kbd>Leertaste</kbd> Pause</div>`;
  $('#prev').onclick = () => go(i - 1);
  $('#next').onclick = () => go(i + 1);
  auto.next = () => go(i + 1); auto.last = i + 1 >= n;
  auto.read = Math.min(14000, 2500 + 220 * ([...panel.querySelectorAll('.step-copy')].at(-1)?.textContent || '').split(/\s+/).length);
  auto.since = performance.now(); auto.looped = false; auto.lastT = 0;
  $('.bit-task', panel)?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-bit]');
    if (b) toggleBit(+b.dataset.bit);
  });
  if (outgoing) {
    outgoing.className = 'step-leave';
    outgoing.inert = true;
    outgoing.setAttribute('aria-hidden', 'true');
    $('.goalmsg', outgoing)?.classList.remove('goalmsg');
    panel.append(outgoing);
    setTimeout(() => outgoing.remove(), 170);
  }
}

function renderQuiz(lesson) {
  const answers = new Map();
  const n = lesson.steps.length;
  let round = lesson.quiz.map((q, i) => ({ i, order: q.a.map((_, ai) => ai) }));
  let retry = false;
  const panel = $('#stepPanel');
  const continueLink = () => {
    const next = nextOpenLesson(lesson);
    return next
      ? `<a class="btn go" href="${lessonHash(next.id)}"><span><small>Weiter lernen</small>${next.title}</span>${ICON.arrowR}</a>`
      : '<a class="btn go" href="#/ueben">Zum Üben →</a>';
  };
  const draw = () => {
    panel.innerHTML = `
      <div class="ph"><span>${retry ? 'WIEDERHOLUNG' : 'ABFRAGE'}</span></div>
      <h2>${retry ? 'Offene Fragen' : 'Abfrage'}</h2>
      ${round.map(({ i, order }) => {
        const q = lesson.quiz[i];
        return `<div class="q" data-q="${i}"><div class="qt">${i + 1}. ${q.q}</div><div class="opts">${order.map((ai) =>
          `<button type="button" class="opt" data-a="${ai}">${q.a[ai]}</button>`).join('')}</div></div>`;
      }).join('')}
      <div class="result" id="quizResult" role="status" hidden></div>
      <div class="nav" id="quizNav" style="margin-top:12px">
        <button class="btn" id="prev">${ICON.arrowL} Zurück</button>
        ${store.done[lesson.id] ? continueLink() : ''}
      </div>`;
    panel.querySelectorAll('.opt').forEach((b) => b.onclick = () => {
      const question = b.closest('.q'), i = +question.dataset.q, q = lesson.quiz[i], picked = +b.dataset.a;
      const ok = picked === q.ok;
      answers.set(i, ok);
      recordReview(quizId(lesson.id, i), ok, retry);
      question.querySelectorAll('.opt').forEach((option) => {
        option.disabled = true;
        const ai = +option.dataset.a;
        if (ai === q.ok) option.classList.add('right');
        else if (ai === picked) option.classList.add('wrong');
      });
      question.insertAdjacentHTML('beforeend', `<div class="verdict ${ok ? 'ok' : 'no'}">${ok ? icon('check', 14) + ' Richtig.' : `${icon('x', 14)} Richtig ist: ${q.a[q.ok]}.`}${q.why ? ' ' + q.why : ''}</div>`);
      focusHeading($('.verdict', question));
      if (round.every(({ i }) => answers.has(i))) finish();
    });
    $('#prev').onclick = () => go(n - 1);
  };
  const finish = () => {
    const wrong = round.filter(({ i }) => !answers.get(i));
    const score = [...answers.values()].filter(Boolean).length;
    const result = $('#quizResult'), nav = $('#quizNav');
    result.hidden = false;
    if (wrong.length) {
      result.style.background = 'var(--yellow)';
      result.textContent = `${score} / ${lesson.quiz.length} richtig. Du kannst die offenen Fragen nochmal versuchen.`;
      $('#prev').insertAdjacentHTML('afterend', `<button class="btn go" id="again">Nochmal versuchen ${icon('again', 15)}</button>`);
      $('#again').onclick = () => {
        retry = true;
        let slot;
        round = wrong.map(({ i, order }) => {
          answers.delete(i);
          const q = lesson.quiz[i], mixed = mixOptions(q, order, slot);
          slot = mixed.indexOf(q.ok);
          return { i, order: mixed };
        });
        panel.parentElement.scrollTop = 0;
        draw();
        focusHeading($('.qt', panel), false);
      };
    } else {
      store.done[lesson.id] ||= new Date().toISOString().slice(0, 10); save(); renderTree();
      $('#objs').querySelectorAll('li').forEach((li, i) => {
        if (lesson.id === 'oktett' && i === lesson.objectives.length - 1 && !store.goals.oktett) return;
        li.classList.add('done'); $('i', li).textContent = '✓';
      });
      result.textContent = `${score} / ${lesson.quiz.length} richtig. Lektion abgeschlossen ✓`;
    }
    if (!wrong.length && !$('a', nav)) nav.insertAdjacentHTML('beforeend', continueLink());
    result.scrollIntoView({ block: 'center', behavior: reducedMotion.matches ? 'auto' : 'smooth' });
  };
  draw();
}

/* ---------------- Startseite: Kursübersicht ---------------- */
function renderStart() {
  const done = LIVE.filter((l) => store.done[l.id]).length;
  const previous = store.last && byId[store.last];
  const resume = previous && !store.done[previous.id];
  const next = resume ? previous : nextOpenLesson(previous);
  const savedStep = resume && store.pos[next.id] <= next.steps.length ? store.pos[next.id] : 0;
  const ring = (p) => `<svg viewBox="0 0 36 36" class="ring"><circle cx="18" cy="18" r="15" />${p > 0 ? `<circle cx="18" cy="18" r="15" style="stroke-dasharray:${(p * 94.2).toFixed(1)} 94.2" />` : ''}</svg>`;
  $('#page').innerHTML = `
    <section class="hero card">
      <div class="hero-txt">
        <div class="kick">Netzwerktechnik · interaktiv · auf Deutsch</div>
        <h1>Netzwerke verstehen, <mark>einen Schritt</mark> nach dem anderen.</h1>
        <p class="lede">${LIVE.length} Lektionen mit 3D-Netzwerken zum Drehen, Anhalten und Wiederholen. Jede endet mit einer Abfrage. Fachbegriffe und Befehle auf Englisch, so wie in der Prüfung.</p>
        <div class="hero-cta">
          ${next ? `<a class="btn go" href="${lessonHash(next.id, savedStep)}"><span><small>${store.last ? 'Weiter lernen' : 'Loslegen'}</small>${next.title}</span>→</a>` : ''}
          <a class="btn" href="#/pfad">${icon('path', 15)} Lernpfad</a>
          <a class="btn" href="#/ueben/faellig">Heute fällig: ${dueItems().length}</a>
          <a class="btn${next ? '' : ' go'}" href="#/ueben">${icon('practice', 15)} Üben</a>
          <a class="btn" href="#/p">${icon('protocol', 15)} Protokoll-Explorer</a>
          <a class="btn" href="#/sim">${icon('sim', 15)} Simulator</a>
        </div>
      </div>
      <div class="hero-stat">${ring(done / LIVE.length)}<b>${done}<small>/${LIVE.length}</small></b><span>Lektionen fertig</span></div>
    </section>
    ${renderMasteryStrip({ withBackup: true })}
    <div class="secgrid">
      ${SECTIONS.map((s) => {
        const live = s.lessons.filter((l) => l.steps), d = s.lessons.filter((l) => store.done[l.id]).length;
        const planned = s.lessons.length - live.length;
        return `<div class="card seccard">
          <div class="sc-head"><span class="fold" style="background:${s.color}"></span><span class="n">${s.n}</span><b>${s.title}</b><small>${d}/${s.lessons.length}</small></div>
          <div class="sc-dom">${s.domain}</div>
          <div class="sc-list">${s.lessons.map((l) => `<a class="lchip ${l.steps ? 'live' : 'plan'} ${store.done[l.id] ? 'done' : ''}" href="${lessonHash(l.id)}">${store.done[l.id] ? icon('check', 12) + ' ' : ''}${l.title}</a>`).join('')}</div>
          <div class="sc-bar"><i style="width:${(d / s.lessons.length) * 100}%;background:${s.color}"></i></div>
          <small class="sc-foot">${live.length} spielbar${planned ? ` · ${planned} geplant` : ''}</small>
        </div>`;
      }).join('')}
    </div>
    <footer class="card about">
      <b>Über dieses Projekt</b>
      <p class="author">${icon('user', 14)} Erstellt von <b>Robert Marić</b></p>
      <p>Unabhängiges, kostenloses Lernprojekt von Azubis für Azubis (Fachinformatik Systemintegration). Nicht verbunden mit Herstellern, Zertifizierungsanbietern oder Prüfungsstellen. Befehlsbeispiele zeigen eine weit verbreitete Router- und Switch-CLI-Syntax; Protokolle folgen den offenen Standards (RFC, IEEE).</p>
      <p>Weiterführende Links führen nur zu frei zugänglichen Quellen. Technik: <a href="https://threejs.org" target="_blank" rel="noopener">three.js</a> (MIT-Lizenz), Schrift <a href="https://vercel.com/font" target="_blank" rel="noopener">Geist</a> (SIL Open Font License), Icons <a href="https://lucide.dev" target="_blank" rel="noopener">Lucide</a> (ISC-Lizenz), Gestaltung angelehnt an <a href="https://ui.shadcn.com" target="_blank" rel="noopener">shadcn/ui</a> (MIT-Lizenz). Beispieladressen stammen meist aus Dokumentationsbereichen (RFC 5737, RFC 3849) oder privaten Netzen.</p>
    </footer>`;
  wireMasteryBackup($('#page'), () => { renderStart(); renderTree(); });
}

/* ---------------- Geplante Lektion ---------------- */
function renderPlanned(l) {
  const sec = l.section;
  const i = ALL.indexOf(l);
  const prev = ALL[i - 1], next = ALL[i + 1];
  $('#page').innerHTML = `
    <div class="crumbs" style="margin-top:8px"><span>${sec.n}. ${sec.title}</span><span>Lektion ${sec.lessons.findIndex((x) => x.id === l.id) + 1} von ${sec.lessons.length}</span></div>
    <div class="titlerow"><h1>${l.title}</h1><span class="chip o">geplant</span><span class="chip y">Jeremy's IT Lab · ${l.jit.day}</span></div>
    <p class="lede">Diese Lektion ist in der Gliederung, aber noch nicht gebaut. Sie kommt dran, sobald die vorherigen sitzen (Zone der nächsten Entwicklung).</p>
    <div class="planned">
      <div class="card box"><div class="empty3d"><div style="text-align:center"><div>${icon('sim', 34)}</div>3D-Bühne entsteht mit der Lektion</div></div></div>
      <div style="display:flex;flex-direction:column;gap:14px">
        <div class="card box"><h3>DAS LERNST DU</h3><ul class="objs">${l.plan.map((p) => `<li><i></i>${p}</li>`).join('')}</ul></div>
        <div class="card box"><h3>BIS DAHIN</h3><p style="margin:0;font-size:12.5px">Das Thema gibt es schon als kostenloses Video: ${l.jit.day} bei <a href="https://www.youtube.com/@JeremysITLab" target="_blank" rel="noopener">Jeremy's IT Lab ${icon('ext', 12, 'ext')}</a> anschauen.</p></div>
        <div class="nav" style="grid-template-columns:1fr 1fr">
          ${prev ? `<a class="btn" href="${lessonHash(prev.id)}" style="text-decoration:none">${ICON.arrowL} ${prev.title}</a>` : '<span></span>'}
          ${next ? `<a class="btn go" href="${lessonHash(next.id)}" style="text-decoration:none"><span><small>Weiter:</small>${next.title}</span>${ICON.arrowR}</a>` : ''}
        </div>
      </div>
    </div>`;
}

/* ---------------- Üben (verschachteltes Abrufen & Endlos-Rechnen) ---------------- */
const rnd = (n) => Math.floor(Math.random() * n);
const bin8 = (n) => n.toString(2).padStart(8, '0');
const MASK = { 24: 0, 25: 128, 26: 192, 27: 224, 28: 240, 29: 248, 30: 252 };
const GEN = [
  ['bin-dez', 'Oktett', 256, (v) => ({
    kind: 'dec',
    q: `<code>${bin8(v)}</code> = ? (dezimal)`, a: String(v),
    why: `Addiere die Stellenwerte der 1-Bits: ${bin8(v).split('').map((b, i) => (b === '1' ? 128 >> i : 0)).filter(Boolean).join(' + ') || '0'} = ${v}.`,
  })],
  ['dez-bin', 'Oktett', 256, (v) => ({
    kind: 'bin',
    q: `<b>${v}</b> als 8 Bit?`, a: bin8(v), why: `Von links passende Stellenwerte abziehen. Das ergibt ${bin8(v)}.`,
  })],
  ['subnetz-maske', 'Subnetting', 7, (v) => {
    const p = 24 + v;
    return {
      kind: 'dec', prefix: '255.255.255.',
      q: `Maske für <b>/${p}</b>? (letztes Oktett)`, a: String(MASK[p]),
      why: `/${p} hat ${v} Netz-Bits im letzten Oktett: ${bin8(MASK[p])} = ${MASK[p]}.`,
    };
  }],
  ['subnetz-hosts', 'Subnetting', 7, (v) => {
    const p = 24 + v, h = 2 ** (32 - p) - 2;
    return {
      kind: 'dec',
      q: `Nutzbare Hosts in einem <b>/${p}</b>?`, a: String(h),
      why: `Host-Bits: 32 − ${p}. Netzadresse und Broadcast abziehen: 2^${32 - p} − 2 = ${h}.`,
    };
  }],
  ['subnetz-netz', 'Subnetting', 4 * 254, (v) => {
    const p = 25 + Math.floor(v / 254), host = v % 254 + 1, bs = 256 - MASK[p], net = Math.floor(host / bs) * bs;
    return {
      kind: 'dec', prefix: '192.168.10.', cidr: p,
      q: `Netzadresse von <code>192.168.10.${host}/${p}</code>? (nur letztes Oktett)`, a: String(net),
      why: `Blockgröße 256 − ${MASK[p]} = ${bs}. Größtes Vielfaches ≤ ${host}: ${net}.`,
    };
  }],
  ['subnetz-broadcast', 'Subnetting', 4 * 254, (v) => {
    const p = 25 + Math.floor(v / 254), host = v % 254 + 1, bs = 256 - MASK[p], bc = Math.floor(host / bs) * bs + bs - 1;
    return {
      kind: 'dec', prefix: '10.0.0.', cidr: p,
      q: `Broadcast von <code>10.0.0.${host}/${p}</code>? (nur letztes Oktett)`, a: String(bc),
      why: `Blockgröße ${bs}, das Subnetz endet eins vor dem nächsten Block: ${bc}.`,
    };
  }],
];
function checkMathAnswer(raw, q) {
  const clean = String(raw ?? '').replace(/\s+/g, '');
  if (!clean) return false;
  if (q.kind === 'bin') {
    return /^[01]{1,8}$/.test(clean) && parseInt(clean, 2) === parseInt(q.a, 2);
  }
  const normInt = (s) => s.replace(/^0+(?=\d)/, '');
  if (q.prefix && clean.includes('.')) {
    let ipPart = clean;
    if (q.cidr && ipPart.includes('/')) {
      const [addr, suf, extra] = ipPart.split('/');
      if (extra !== undefined || !/^\d+$/.test(suf) || +suf !== q.cidr) return false;
      ipPart = addr;
    }
    const octs = ipPart.split('.');
    if (octs.length !== 4 || !octs.every((o) => /^\d+$/.test(o))) return false;
    const norm = octs.map(normInt);
    return `${norm[0]}.${norm[1]}.${norm[2]}.` === q.prefix && norm[3] === q.a;
  }
  return /^\d+$/.test(clean) && normInt(clean) === q.a;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
function mixOptions(q, previous, precedingSlot) {
  const order = shuffle(q.a.map((_, i) => i));
  const slots = order.map((_, i) => i).filter((i) => i !== previous?.indexOf(q.ok) && i !== precedingSlot);
  if (slots.length) {
    const from = order.indexOf(q.ok), to = slots[rnd(slots.length)];
    [order[from], order[to]] = [order[to], order[from]];
  }
  return order;
}
const quizId = (lesson, i) => `${lesson}:${i}`;
const quizItems = LIVE.flatMap((lesson) => lesson.quiz.map((q, i) => ({ id: quizId(lesson.id, i), lesson, q })));
const generators = GEN.map(([type, from, count, generate]) => ({ id: `gen:${type}`, from, count, generate }));
const exerciseItems = [...quizItems, ...generators];
const beginnerTopics = ['geraete', 'oktett', 'ipv4'];
const intervals = [1, 3, 7];

function recordReview(id, ok, retry) {
  const now = new Date(), previous = store.review[id];
  // Bei einer Korrektur in derselben Runde bleibt die nächste Wiederholung fällig.
  if (previous && previous.dueAt > +now && (ok || retry)) {
    store.review[id] = { ...previous, ok };
  } else {
    const streak = ok ? Math.min((previous?.streak ?? 0) + 1, intervals.length) : 0;
    now.setHours(0, 0, 0, 0);
    now.setDate(now.getDate() + intervals[Math.max(0, streak - 1)]);
    store.review[id] = { ok, streak, dueAt: +now };
  }
  save();
}
function dueItems() {
  const now = Date.now();
  return exerciseItems.filter(({ id }) => store.review[id]?.dueAt <= now)
    .sort((a, b) => store.review[a.id].dueAt - store.review[b.id].dueAt);
}
function drillQuestion(item, previous, slots) {
  if (item.generate) {
    const prevSame = previous && previous.item === item ? previous : null;
    const v = rnd(item.count - (prevSame ? 1 : 0));
    const variant = prevSame && v >= prevSame.variant ? v + 1 : v;
    return { item, variant, from: item.from, ...item.generate(variant) };
  }
  const { q, lesson } = item;
  const order = mixOptions(q, previous?.order, slots.get(lesson.id));
  slots.set(lesson.id, order.indexOf(q.ok));
  return { item, order, from: lesson.title, q: q.q, opts: order.map((i) => q.a[i]), a: order.indexOf(q.ok),
    why: `Richtig: ${q.a[q.ok]}.${q.why ? ' ' + q.why : ''}`, lesson };
}
function nextMathQuestion(previous) {
  const pool = previous && generators.length > 1 ? generators.filter((g) => g !== previous.item) : generators;
  const item = pool[rnd(pool.length)];
  return drillQuestion(item, previous, new Map());
}
let drill;
function newDrill(mode = 'mix', secN = null) {
  const slots = new Map();
  if (mode === 'math') {
    const first = nextMathQuestion(null);
    drill = {
      mode: 'math', secN: null, qs: [first], i: 0, count: 1, slots, missed: [], res: [],
      answered: false, given: null, okCount: 0, totalCount: 0, streak: 0, bestStreak: 0,
    };
    return;
  }
  const due = dueItems();
  const beginner = !LIVE.some((l) => store.done[l.id]);
  let items = [];
  if (mode === 'due') {
    items = due.slice(0, 10);
  } else if (mode === 'modul') {
    const sec = SECTIONS.find((s) => s.n === secN) || SECTIONS[0];
    secN = sec.n;
    const secLessonIds = new Set(sec.lessons.map((l) => l.id));
    const secPool = [
      ...quizItems.filter(({ lesson }) => secLessonIds.has(lesson.id)),
      ...(sec.n === '01' ? generators.slice(0, 2) : []),
      ...(sec.n === '03' ? generators.slice(2) : []),
    ];
    const now = Date.now();
    const secDue = secPool.filter(({ id }) => store.review[id]?.dueAt <= now);
    const picked = new Set(secDue.map((x) => x.id));
    const secUnseen = shuffle(secPool.filter((x) => !picked.has(x.id) && !Object.hasOwn(store.review, x.id)));
    for (const x of secUnseen) picked.add(x.id);
    const secRest = shuffle(secPool.filter((x) => !picked.has(x.id)));
    items = [...secDue, ...secUnseen, ...secRest].slice(0, 10);
  } else {
    // Gemischt: Fällige -> Neue -> Auffüllen aus gesamtem Pool (nie Sackgasse, auch bei 45/45 fertig)
    items = [...due.slice(0, 10)];
    const picked = new Set(items.map((x) => x.id));
    const unseen = (item) => !picked.has(item.id) && !Object.hasOwn(store.review, item.id);
    if (items.length < 10) {
      let fresh;
      if (beginner) {
        fresh = [
          ...generators.slice(0, 4),
          ...beginnerTopics.flatMap((id) => quizItems.filter(({ lesson }) => lesson.id === id)),
        ].filter(unseen);
      } else {
        const skills = [
          ...(store.done.oktett || store.done.ipv4 ? generators.slice(0, 2) : []),
          ...(store.done.subnetting || store.done.vlsm ? generators.slice(2) : []),
        ];
        fresh = shuffle([...quizItems.filter(({ lesson }) => store.done[lesson.id]), ...skills].filter(unseen));
      }
      for (const x of shuffle(fresh).slice(0, 10 - items.length)) { items.push(x); picked.add(x.id); }
    }
    if (items.length < 10) {
      const donePool = quizItems.filter(({ lesson }) => store.done[lesson.id]);
      const fallback = shuffle([...(donePool.length ? [...donePool, ...generators] : exerciseItems)].filter((x) => !picked.has(x.id)));
      for (const x of fallback.slice(0, 10 - items.length)) { items.push(x); picked.add(x.id); }
    }
    if (items.length < 10) {
      const anyLeft = shuffle(exerciseItems.filter((x) => !picked.has(x.id)));
      items.push(...anyLeft.slice(0, 10 - items.length));
    }
  }
  const qs = items.slice(0, 10).map((item) => drillQuestion(item, null, slots));
  drill = { mode, secN, qs, i: 0, count: qs.length, slots, missed: [], res: [], answered: false, given: null, beginner };
}
function drillModesHtml() {
  const dueCount = dueItems().length;
  const activeSec = drill?.secN || SECTIONS[0].n;
  return `<nav class="drill-modes" aria-label="Übungsmodus">
      <a class="mchip ${drill.mode === 'due' ? 'on' : ''}" href="#/ueben/faellig">Fällig <small>${dueCount}</small></a>
      <a class="mchip ${drill.mode === 'math' ? 'on' : ''}" href="#/ueben/rechnen">Endlos-Rechnen</a>
      <a class="mchip ${drill.mode === 'modul' ? 'on' : ''}" href="#/ueben/modul/${activeSec}">Nach Modul</a>
      <a class="mchip ${drill.mode === 'mix' ? 'on' : ''}" href="#/ueben">Gemischt</a>
    </nav>
    ${drill.mode === 'modul' ? `<nav class="drill-secs" aria-label="Modul wählen">${SECTIONS.map((s) =>
      `<a class="mchip sm ${s.n === activeSec ? 'on' : ''}" href="#/ueben/modul/${s.n}"${s.n === activeSec ? ' aria-current="page"' : ''}><span class="dot-c" style="background:${s.color}"></span>${s.n}. ${esc(s.title)}</a>`).join('')}</nav>` : ''}`;
}
function renderDrill(focus = false) {
  const page = $('#page');
  const modesBar = drillModesHtml();
  if (drill.mode !== 'math' && drill.i >= drill.qs.length) {
    const correct = drill.res.slice(0, drill.count).filter(Boolean).length;
    const corrected = drill.res.slice(drill.count).filter(Boolean).length;
    const next = nextOpenLesson();
    page.innerHTML = `<h1>Üben</h1>${modesBar}${renderMasteryStrip()}<div class="card drill">
      <h2 class="ask-q">${drill.count ? `${correct} / ${drill.count} auf Anhieb richtig` : 'Heute ist nichts fällig'}</h2>
      ${drill.missed.length ? `<p>In der Wiederholung gelöst: ${corrected} / ${drill.missed.length}.</p>` : ''}
      ${drill.count ? '<p>Die nächste Wiederholung erscheint unter „Fällig“ und auf der Kursübersicht.</p>'
        : '<p>Alle geplanten Wiederholungen sind erledigt. Du kannst jederzeit frei weiterüben:</p>'}
      <div class="hero-cta">
        ${drill.count ? `<button class="btn go" id="again">Neue Runde ${icon('again', 15)}</button>` : ''}
        ${!drill.count ? '<a class="btn go" href="#/ueben/rechnen">Endlos-Rechnen →</a><a class="btn" href="#/ueben">Gemischt üben</a>' : ''}
        ${!drill.count && next ? `<a class="btn" href="${lessonHash(next.id)}">Weiter lernen →</a>` : ''}
        <a class="btn" href="#/">Zur Kursübersicht</a>
      </div></div>`;
    if ($('#again')) $('#again').onclick = () => { newDrill(drill.mode, drill.secN); renderDrill(true); };
    if (focus) focusHeading($('h2', page), false);
    return;
  }
  const q = drill.qs[drill.i];
  const isMath = drill.mode === 'math';
  const retry = !isMath && drill.i >= drill.count;
  const start = retry ? drill.count : 0, end = retry ? drill.qs.length : drill.count;
  const secObj = drill.mode === 'modul' ? SECTIONS.find((s) => s.n === drill.secN) : null;
  const ledeText = isMath
    ? 'Unbegrenzte Zufallsaufgaben zu Binärzahlen und Subnetting – ohne Wartezeit. Volle IP oder nur das letzte Oktett sind beide okay.'
    : retry ? 'Jetzt wiederholst du die Fehler aus dieser Runde.'
      : drill.mode === 'due' ? 'Wiederholungen, die heute fällig sind.'
        : drill.mode === 'modul' ? `Gezieltes Training zu Modul ${secObj.n}: ${secObj.title}.`
          : drill.beginner ? 'Einstieg mit Oktett, Netzwerkgeräten und Subnetting-Grundlagen.'
            : 'Fällige Wiederholungen, neue Fragen und freies Training aus dem gesamten Kurs.';
  const choices = q.opts ? `<div class="q"><div class="opts" style="max-width:520px">${q.opts.map((o, i) =>
    `<button type="button" class="opt" data-a="${i}">${o}</button>`).join('')}</div></div>` : '';
  page.innerHTML = `
    <h1>Üben</h1>
    ${modesBar}
    <p class="lede">${esc(ledeText)}</p>
    ${!isMath ? renderMasteryStrip() : ''}
    <div class="card drill">
      <div class="meta">
        <span>${isMath ? `Aufgabe ${drill.i + 1} · ${drill.okCount}/${drill.totalCount} richtig · Serie: ${drill.streak}` : `${retry ? 'Wiederholung' : 'Frage'} ${drill.i - start + 1} von ${end - start}`}</span>
        <span class="from">aus: ${esc(q.from)}</span>
      </div>
      ${isMath ? '' : `<div class="pbar" aria-hidden="true">${drill.qs.slice(start, end).map((_, k) => `<i class="${k + start < drill.i ? (drill.res[k + start] ? 'ok' : 'no') : k + start === drill.i ? 'cur' : ''}"></i>`).join('')}</div>`}
      <h2 class="ask-q" id="drillQuestion">${q.q}</h2>
      ${q.opts ? (retry ? `<p>Ruf die Antwort zuerst aus dem Kopf ab.</p><details ${drill.answered ? 'open' : ''}><summary>Antworten anzeigen</summary>${choices}</details>` : choices)
        : '<form id="f" style="display:flex;gap:10px;margin-top:10px;flex-wrap:wrap"><input class="ans" id="ans" autocomplete="off" inputmode="decimal" aria-label="Antwort eingeben"><button class="btn go">Prüfen ↵</button></form>'}
      <div id="fb"></div>
    </div>`;
  const showFeedback = (focusFeedback) => {
    const ok = drill.res[drill.i], val = drill.given;
    if (q.opts) page.querySelectorAll('.opt').forEach((b) => {
      b.disabled = true;
      if (+b.dataset.a === q.a) b.classList.add('right');
      else if (+b.dataset.a === val) b.classList.add('wrong');
    });
    else { $('#ans').value = val; $('#ans').disabled = true; $('#f button').disabled = true; }
    const next = isMath
      ? 'Nächste Aufgabe'
      : drill.i + 1 < end ? 'Nächste Frage' : !retry && drill.missed.length ? 'Fehler wiederholen' : 'Ergebnis';
    $('#fb').innerHTML = `<div class="fb ${ok ? 'ok' : 'no'}">${ok ? icon('check', 14) + ' Richtig. ' : icon('x', 14) + ' Nicht ganz. '}${q.why}
        ${q.lesson ? ` <a href="${lessonHash(q.lesson.id)}">Zur Lektion</a>` : ''}</div>
      <button class="btn go" id="nx" style="display:inline-flex;margin-top:12px">${next} →</button>`;
    $('#nx').onclick = nextQ;
    if (focusFeedback) focusHeading($('#fb .fb'), false);
  };
  const check = (val) => {
    if (drill.answered) return;
    drill.answered = true; drill.given = val;
    const ok = q.opts ? val === q.a : checkMathAnswer(val, q);
    drill.res[drill.i] = ok;
    if (isMath) {
      drill.totalCount++;
      if (ok) { drill.okCount++; drill.streak++; drill.bestStreak = Math.max(drill.bestStreak, drill.streak); }
      else drill.streak = 0;
      const metaLeft = $('.drill .meta span:first-child', page);
      if (metaLeft) metaLeft.textContent = `Aufgabe ${drill.i + 1} · ${drill.okCount}/${drill.totalCount} richtig · Serie: ${drill.streak}`;
    } else {
      if (!ok && !retry) drill.missed.push(q);
      recordReview(q.item.id, ok, retry);
    }
    showFeedback(true);
  };
  const nextQ = () => {
    drill.i++; drill.answered = false; drill.given = null;
    if (isMath) {
      drill.qs.push(nextMathQuestion(q));
      drill.count = drill.qs.length;
    } else {
      if (drill.i === drill.count) {
        drill.qs.push(...drill.missed.map((m) => drillQuestion(m.item, m, drill.slots)));
      }
      if (drill.i >= drill.qs.length) {
        store.drill.push({ t: Date.now(), ok: drill.res.slice(0, drill.count).filter(Boolean).length, total: drill.count });
        store.drill = store.drill.slice(-30); save();
      }
    }
    renderDrill(true);
  };
  if (q.opts) page.querySelectorAll('.opt').forEach((b) => b.onclick = () => check(+b.dataset.a));
  else $('#f').onsubmit = (e) => { e.preventDefault(); if ($('#ans').value.trim()) check($('#ans').value); };
  if (drill.answered) showFeedback(focus);
  else if (focus) {
    if (isMath && $('#ans')) $('#ans').focus({ preventScroll: true });
    else focusHeading($('#drillQuestion'), false);
  }
}

/* ---------------- Spickzettel ---------------- */
function renderSpick() {
  const rows = [24, 25, 26, 27, 28, 29, 30].map((p) => { const m = MASK[p]; const bs = 256 - m; return `<tr><td>/${p}</td><td>255.255.255.${m}</td><td>${bs}</td><td>${2 ** (p - 24)}</td><td>${bs - 2}</td></tr>`; }).join('');
  $('#page').innerHTML = `<div class="spick">
    <h1>Spickzettel</h1><p class="lede">Die verdichtete Essenz des Kurses. Druckt sauber auf eine A4-Seite (⌘P / Strg+P).</p>
    <div class="grid3">
      <div class="card box"><h3><span class="n">1</span>STELLENWERTE</h3>
        <table class="t"><tr>${[128, 64, 32, 16, 8, 4, 2, 1].map((v) => `<td style="text-align:center">${v}</td>`).join('')}</tr></table>
        <p style="font-size:12px;margin:8px 0 0">Binär → dezimal: 1-Bits addieren.<br>Dezimal → binär: von links abziehen.<br>Oktett: 0 bis 255.</p></div>
      <div class="card box"><h3><span class="n">2</span>SCHICHTEN & PDUs</h3>
        <table class="t"><tr><th>#</th><th>Schicht</th><th>PDU</th><th>Adresse</th></tr>
        <tr><td>4</td><td>Transport</td><td>Segment / Datagramm</td><td>Port</td></tr><tr><td>3</td><td>Vermittlung</td><td>Paket</td><td>IP</td></tr>
        <tr><td>2</td><td>Sicherung</td><td>Frame</td><td>MAC</td></tr><tr><td>1</td><td>Bitübertragung</td><td>Bits</td><td>–</td></tr></table></div>
      <div class="card box"><h3><span class="n">3</span>SWITCH-ENTSCHEIDUNGEN</h3>
        <table class="t"><tr><td>lernen</td><td>aus der Quell-MAC</td></tr><tr><td>weiterleiten</td><td>Ziel bekannt</td></tr><tr><td>fluten</td><td>Ziel unbekannt / Broadcast</td></tr><tr><td>aging</td><td>300 s</td></tr></table></div>
    </div>
    <div class="grid2" style="margin-top:14px">
      <div class="card box"><h3><span class="n">4</span>SUBNETZ-TABELLE (LETZTES OKTETT)</h3>
        <table class="t"><tr><th>Präfix</th><th>Maske</th><th>Block</th><th>Subnetze aus /24</th><th>Hosts</th></tr>${rows}</table>
        <p style="font-size:12px;margin:8px 0 0">Blockgröße = 256 − Maske · nutzbare Hosts (normale Subnetze) = 2^h − 2 · Netz = größtes Vielfaches ≤ Host</p></div>
      <div class="card box"><h3><span class="n">5</span>ARP & PAKETREISE</h3>
        <table class="t"><tr><td>ARP Request</td><td>Broadcast ffff.ffff.ffff</td></tr><tr><td>ARP Reply</td><td>Unicast</td></tr>
        <tr><td>fremdes Netz</td><td>an Standard-Gateway</td></tr><tr><td>MAC</td><td>wechselt pro Hop</td></tr><tr><td>IP</td><td>bleibt Ende-zu-Ende</td></tr><tr><td>TTL</td><td>−1 pro Router</td></tr></table></div>
    </div>
    <div class="card box" style="margin-top:14px"><h3><span class="n">6</span>CLI-BEFEHLE</h3>
      <div class="grid2"><pre>show mac address-table
show interfaces trunk
show spanning-tree
show ip ospf neighbor
show ip nat translations
show access-lists
show port-security interface fa0/1
show arp
show ip route
show vlan brief
show running-config</pre><pre>vlan 10
 name VERKAUF
interface fa0/1
 switchport mode access
 switchport access vlan 10</pre></div></div>
    <div class="grid3" style="margin-top:14px">
      <div class="card box"><h3><span class="n">7</span>PORTS</h3><table class="t"><tr><th>TCP</th></tr><tr><td>FTP 20/21 · SSH 22 · Telnet 23</td></tr><tr><td>SMTP 25 · HTTP 80 · HTTPS 443</td></tr><tr><th>UDP</th></tr><tr><td>DHCP 67/68 · TFTP 69 · SNMP 161</td></tr><tr><td>Syslog 514 · DNS 53 (auch TCP)</td></tr></table></div>
      <div class="card box"><h3><span class="n">8</span>ROUTING & STP</h3><table class="t"><tr><td>AD</td><td>connected 0 · static 1 · OSPF 110</td></tr><tr><td>Wahl</td><td>längstes Präfix zuerst</td></tr><tr><td>Root Bridge</td><td>niedrigste Bridge-ID</td></tr><tr><td>STP-Kosten</td><td>100M 19 · 1G 4 · 10G 2</td></tr><tr><td>OSPF Hello</td><td>224.0.0.5 · 10 s / 40 s</td></tr></table></div>
      <div class="card box"><h3><span class="n">9</span>DIENSTE & SICHERHEIT</h3><table class="t"><tr><td>DHCP</td><td>Discover · Offer · Request · Ack</td></tr><tr><td>NAT/PAT</td><td>inside local → inside global</td></tr><tr><td>ACL std</td><td>nur Quelle · nah am Ziel</td></tr><tr><td>ACL ext</td><td>Quelle/Ziel/Port · nah an Quelle</td></tr><tr><td>Port Security</td><td>max 1 · shutdown → err-disabled</td></tr></table></div>
    </div>
  </div>`;
}

/* ---------------- Glossar ---------------- */
/* ---------------- Lernpfad ---------------- */
function pathProgress(st) {
  const done = st.check.filter((_, i) => store.goals[pathKey(st.n, i)]).length;
  return { done, total: st.check.length };
}
function renderPfad() {
  const all = PATH.reduce((a, st) => { const p = pathProgress(st); return { done: a.done + p.done, total: a.total + p.total }; }, { done: 0, total: 0 });
  const openAt = Math.max(0, PATH.findIndex((st) => { const p = pathProgress(st); return p.done < p.total; }));
  const reveal = (label, q, a) => `<div class="pf-q"><b>${label}</b><p>${q}</p><details><summary>Antwort zeigen</summary><p>${a}</p></details></div>`;
  $('#page').innerHTML = `<div class="pfad">
    <h1>Lernpfad</h1>
    <p class="lede">Neun Etappen, eine pro Modul, jede gleich aufgebaut: ein Experiment in 2 Minuten, eine Vorhersage, ein typischer Fehler, eine Übung, bei der du auch absichtlich etwas kaputtmachst, eine Checkliste und eine Challenge. Plane etwa eine Stunde pro Tag. Die Reihenfolge ist wichtiger als das Tempo.</p>
    <div class="pf-total"><span>${all.done} / ${all.total} Punkte abgehakt</span><div class="sc-bar"><i style="width:${(all.done / all.total) * 100}%;background:var(--primary)"></i></div></div>
    ${PATH.map((st, k) => {
      const sec = SECTIONS.find((s) => s.n === st.n);
      const pr = pathProgress(st);
      return `<details class="card pf-stage" data-n="${st.n}" ${k === openAt ? 'open' : ''}>
        <summary><span class="fold" style="background:${sec.color}"></span><span class="n">Etappe ${+st.n}</span><b>${esc(sec.title)}</b><small>${st.weeks} · ${pr.done}/${pr.total}</small></summary>
        <p class="pf-goal">${icon('target', 14)} ${st.goal}</p>
        <div class="pf-grid">
          <div class="pf-box"><small>${icon('flask', 13)} EXPERIMENT · 2 MIN.</small><p>${st.experiment.text}</p><a class="btn sm" href="${st.experiment.href}">${st.experiment.label} →</a></div>
          ${reveal('Verstanden, wenn du vorhersagen kannst:', st.predict.q, st.predict.a)}
          <div class="pf-box pf-warn"><small>${icon('alert', 13)} TYPISCHER FEHLER</small><p>${st.mistake}</p></div>
          <div class="pf-box"><small>${icon('practice', 13)} ÜBUNG</small><p>${st.practice.text}</p><a class="btn sm" href="${st.practice.href}">${st.practice.label} →</a></div>
        </div>
        <div class="pf-check"><small>CHECKLISTE · DAS KANNST DU DANACH</small>
          ${st.check.map((c, i) => `<label><input type="checkbox" data-k="${pathKey(st.n, i)}" ${store.goals[pathKey(st.n, i)] ? 'checked' : ''}> <span>${c}</span></label>`).join('')}
        </div>
        ${reveal('Challenge', st.challenge.q, st.challenge.a)}
        <div class="pf-foot"><a class="btn sm" href="#/ueben/modul/${st.n}">${icon('practice', 13)} Modul ${+st.n} üben</a></div>
      </details>`;
    }).join('')}
  </div>`;
  $('#page').querySelectorAll('.pf-check input').forEach((box) => box.addEventListener('change', () => {
    if (box.checked) store.goals[box.dataset.k] = true; else delete store.goals[box.dataset.k];
    save();
    const st = PATH.find((x) => box.dataset.k.startsWith(`pfad-${x.n}-`));
    const pr = pathProgress(st);
    const stage = box.closest('.pf-stage');
    stage.querySelector('summary small').textContent = `${st.weeks} · ${pr.done}/${pr.total}`;
    const tot = PATH.reduce((a, x) => { const q = pathProgress(x); return { done: a.done + q.done, total: a.total + q.total }; }, { done: 0, total: 0 });
    $('#page').querySelector('.pf-total span').textContent = `${tot.done} / ${tot.total} Punkte abgehakt`;
    $('#page').querySelector('.pf-total i').style.width = `${(tot.done / tot.total) * 100}%`;
  }));
}

function renderGlossar() {
  const page = $('#page');
  page.innerHTML = `<div class="gl-head">
      <div><h1>Glossar</h1><p class="lede">Die festen Begriffe dieses Kurses. Deutsch fürs Verstehen und die IHK, Englisch für Praxis und Dokumentation.</p></div>
      <div class="gl-bar">
        <label class="search gl-search">${ICON.search}<input id="glQ" placeholder="Begriff filtern…" aria-label="Glossar filtern" autocomplete="off"></label>
        <span class="gl-count" id="glCount" role="status" aria-live="polite"></span>
      </div>
    </div>
    <div class="card box" id="glBox"></div>`;
  const box = $('#glBox', page);
  const count = $('#glCount', page);
  const inp = $('#glQ', page);
  const draw = () => {
    const q = inp.value.trim().toLowerCase();
    const hits = q
      ? GLOSSARY.filter(([de, e, d, l]) => [de, e, d, byId[l]?.title || ''].join(' ').toLowerCase().includes(q))
      : GLOSSARY;
    count.textContent = q ? `${hits.length} von ${GLOSSARY.length} Begriffen` : `${GLOSSARY.length} Begriffe`;
    box.innerHTML = hits.length
      ? `<dl class="gl">${hits.map(([de, e, d, l]) => `<dt>${de}<span class="en">${e}</span></dt><dd>${d} ${byId[l] ? `<a href="${lessonHash(l)}" style="font-size:11px;color:var(--muted)">→ ${byId[l].title}</a>` : ''}</dd>`).join('')}</dl>`
      : `<p class="lede" style="margin:4px 0">Kein Begriff gefunden für „${esc(inp.value.trim())}“.</p>`;
  };
  draw();
  inp.addEventListener('input', draw);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Escape' && inp.value) { inp.value = ''; draw(); } });
}

/* ---------------- Tastatur ---------------- */
addEventListener('keydown', (e) => {
  if ($('#shortcutHelp').open) return;
  const key = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && key === 'k' && !e.isComposing) { e.preventDefault(); $('#q').focus(); return; }
  const inField = !!e.target.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])');
  if (inField) {
    if (e.key === 'Escape' && cur.view === 'sim' && sim.visible) {
      if (drawer.classList.contains('open')) openDrawer(false);
      else e.target.blur?.();
    }
    return;
  }
  if (e.defaultPrevented || e.isComposing) return;
  if (cur.view === 'sim' && sim.visible && (e.metaKey || e.ctrlKey) && !e.altKey) {
    if (!drawer.classList.contains('open') && (key === 'z' || key === 'y')) { sim.key(e); return; }
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (key === '?' && !e.repeat) { e.preventDefault(); $('#helpBtn').click(); return; }
  if (e.key === 'Escape') {
    if (drawer.classList.contains('open')) return openDrawer(false);
    if (!$('#insp').hidden) return closeInspector(true);
    if (cur.view === 'sim' && sim.visible) { sim.key(e); return; }
    return;
  }
  if (key === 'm' && !e.repeat) return openDrawer(!drawer.classList.contains('open'));
  if (drawer.classList.contains('open')) return;
  if (cur.view === 'sim' && sim.visible) { sim.key(e); return; }
  if (cur.view === 'p' && pe.visible) { pe.key(e); return; }
  if (cur.view === 'ladezeit') { lz.key(e, $('#page')); return; }
  if (cur.view !== 'lesson' || !cur.lesson?.steps) return;
  const n = cur.lesson.steps.length;
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
    if (!e.repeat && moveStep(e.key === 'ArrowRight' ? 1 : -1)) e.preventDefault();
  } else if (stage && cur.step < n && (e.key === ' ' || e.code === 'Space')) {
    if (e.target.closest?.('button:not(.dot.cur), a, summary')) return;
    e.preventDefault();
    if (!e.repeat) $('#pauseBtn').click();
  } else if (cur.step < n && !e.repeat) {
    if (stage && key === 'r') $('#replayBtn').click();
    else if (key === 'a') $('#autoBtn').click();
    else if (stage && key === '0') $('#camBtn').click();
    else if (/^[1-8]$/.test(key)) toggleBit(+key - 1);
  }
});

addEventListener('hashchange', route);
route();
