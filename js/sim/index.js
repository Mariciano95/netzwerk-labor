/* =========================================================================
   Netzwerk Labor · Netzwerk-Simulator: Haupt-Controller, Inspektor & Übersicht
   ========================================================================= */
import {
  createSimulation,
  createDefaultDeviceSpec,
  validateTopologyJSON,
  validateCableCompatibility,
  isValidIpv4,
  isValidMask,
  macToLinkLocal,
  STARTER_TOPOLOGIES,
  LABS,
  getLabById,
  getLabsForLesson,
  evaluateLab,
  computeAutoRackLayout,
} from './engine/index.js';
import {
  createCanvas,
  DEVICE_META,
  DEVICE_ORDER,
  deviceIconSvg,
  vlanTone,
  CABLE_META,
  formatPortMediaLabel,
} from './canvas.js';
import { createTerminal } from './terminal.js';
import { createPacketInspector, downloadPcapBytes } from './inspector.js';
import { createRackView } from './rack.js';
import { createToolsPanel } from './tools.js';
import { createLabPanel } from './labs.js';
import { LAB_TOPICS } from './meta.js';
import { LIVE } from '../course.js';
import { icon } from '../icons.js';

const STORAGE_KEY = 'netzwerk-labor-sim';
const MAX_UNDO = 50;
const MAX_LOG = 240;
const SPEEDS = [0.5, 1, 2];
const SIM_MS_PER_REAL_MS = 0.25;      // Simulationszeit je echter ms, wenn nichts unterwegs ist
const SIM_MS_PER_REAL_MS_WIRE = 0.04; // langsamer, solange ein Paket sichtbar über eine Leitung läuft
const STP_PRIORITIES = Array.from({ length: 16 }, (_, i) => i * 4096);

const LAG_MODE_LABELS = {
  active: 'LACP Aktiv',
  passive: 'LACP Passiv',
  on: 'Statisch',
};

const STP_STATE_LABELS = {
  forwarding: 'Forwarding',
  blocking: 'Blockiert',
  disabled: 'Deaktiviert',
};

const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const clone = (obj) => (typeof structuredClone === 'function' ? structuredClone(obj) : JSON.parse(JSON.stringify(obj)));
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isSwitchDevice = (dev) => Boolean(dev && (dev.type === 'switch' || dev.type === 'l3switch'));
const isRouterLike = (dev) => Boolean(dev && (dev.type === 'router' || dev.type === 'l3switch' || dev.type === 'firewall'));
const isHostDevice = (dev) => Boolean(dev && (dev.type === 'pc' || dev.type === 'server'));

const LOG_FILTERS = [
  { id: 'all', label: 'Alle' },
  { id: 'l3', label: 'Routing / L3' },
  { id: 'l2', label: 'Layer 2' },
  { id: 'dhcp-dns', label: 'DHCP / DNS' },
  { id: 'nat-acl', label: 'NAT / ACL' },
  { id: 'ipv6', label: 'IPv6' },
  { id: 'drop', label: 'Verworfen' },
];

const ROUTE_SOURCE_META = {
  connected: { code: 'C', title: 'Direkt verbunden', cls: 'src-c' },
  static: { code: 'S', title: 'Statische Route', cls: 'src-s' },
  ospf: { code: 'O', title: 'OSPF (dynamisch)', cls: 'src-o' },
  slaac: { code: 'RA', title: 'SLAAC (Router Advertisement)', cls: 'src-o' },
};

function protoBadgeClass(proto) {
  const p = String(proto || '').toUpperCase();
  if (p === 'STP') return 'proto-stp';
  if (p === 'LACP') return 'proto-lacp';
  if (p === '802.1Q') return 'proto-dot1q';
  if (p === 'ARP') return 'proto-arp';
  if (p === 'ICMP') return 'proto-icmp';
  if (p === 'OSPF') return 'proto-ospf';
  if (p === 'DHCP') return 'proto-dhcp';
  if (p === 'DNS') return 'proto-dns';
  if (p === 'TCP') return 'proto-tcp';
  if (p === 'UDP') return 'proto-udp';
  if (p === 'IPV6') return 'proto-ipv6';
  if (p === 'ICMPV6') return 'proto-icmpv6';
  if (p === 'NDP') return 'proto-ndp';
  if (p === 'NAT') return 'proto-nat';
  if (p === 'ACL') return 'proto-acl';
  return '';
}

function stripIpv6Prefix(cidr) {
  return String(cidr || '').split('/')[0].trim();
}

function formatAllowedVlans(v) {
  if (v === 'all' || !Array.isArray(v)) return 'all';
  return v.join(',');
}

function parseAllowedVlans(raw) {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'all') {
    return { ok: true, value: 'all' };
  }
  const parts = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return { ok: false, error: 'Bitte „all“ oder VLAN-IDs (z. B. 1,10,20) angeben.' };
  const nums = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      return { ok: false, error: `Ungültige VLAN-ID „${part}“ (erlaubt: „all“ oder 1–4094).` };
    }
    const id = Number(part);
    if (!Number.isInteger(id) || id < 1 || id > 4094) {
      return { ok: false, error: `VLAN-ID ${id} liegt außerhalb von 1–4094.` };
    }
    if (!nums.includes(id)) nums.push(id);
  }
  nums.sort((a, b) => a - b);
  return { ok: true, value: nums };
}

function formatSpeedMbps(mbps) {
  const n = Number(mbps) || 0;
  if (n >= 1000) {
    const g = n / 1000;
    return `${Number.isInteger(g) ? g : g.toFixed(1)} Gbit/s`;
  }
  return `${n} Mbit/s`;
}

function vlanPillHtml(vlanId, extra = '') {
  const id = Number(vlanId) || 1;
  const tone = vlanTone(id);
  return `<span class="sim-vlan-chip" style="background:${tone.bg};color:${tone.fg};border-color:${tone.stroke}">V${id}${extra ? ' ' + esc(extra) : ''}</span>`;
}

const IC = {
  play: icon('play', 13),
  pause: icon('pause', 13),
  step: '<svg class="i" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 4 15 12 5 20 5 4"/><line x1="19" x2="19" y1="5" y2="19"/></svg>',
  reset: icon('replay', 13),
  select: '<svg class="i" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 3l14 9-6 1.5L10.5 20z"/></svg>',
  cable: '<svg class="i" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="5" r="2.5"/><path d="M7 17c4-4 6-6 10-10"/></svg>',
  undo: '<svg class="i" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
  redo: '<svg class="i" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 14l5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/></svg>',
};

const ACTION_LABELS = {
  forwarded: { label: 'Weitergeleitet', cls: 'act-forwarded' },
  flooded: { label: 'Geflutet', cls: 'act-flooded' },
  dropped: { label: 'Verworfen', cls: 'act-dropped' },
  delivered: { label: 'Zugestellt', cls: 'act-delivered' },
  'arp-request': { label: 'ARP-Anfrage', cls: 'act-arp-request' },
  'arp-reply': { label: 'ARP-Antwort', cls: 'act-arp-reply' },
  'ttl-exceeded': { label: 'TTL abgelaufen', cls: 'act-ttl-exceeded' },
  unreachable: { label: 'Nicht erreichbar', cls: 'act-unreachable' },
  'stp-blocked': { label: 'STP blockiert', cls: 'act-stp-blocked' },
  'vlan-dropped': { label: 'VLAN verworfen', cls: 'act-vlan-dropped' },
  'acl-denied': { label: 'ACL verweigert', cls: 'act-acl-denied' },
  'nat-translated': { label: 'NAT übersetzt', cls: 'act-nat-translated' },
  'dhcp-assigned': { label: 'DHCP zugewiesen', cls: 'act-dhcp-assigned' },
  'dns-resolved': { label: 'DNS aufgelöst', cls: 'act-dns-resolved' },
  'slaac-configured': { label: 'SLAAC konfiguriert', cls: 'act-slaac-configured' },
  'fault-dropped': { label: 'Fehlerinjektion', cls: 'act-fault-dropped' },
  'mtu-dropped': { label: 'MTU überschritten', cls: 'act-mtu-dropped' },
};

function defaultStore() {
  return {
    version: 1,
    autosave: null,
    savedTopologies: [],
    labs: {},
    // Work in progress per lab ("lab:<id>"); the sandbox has its own slot (autosave)
    drafts: {},
    prefs: { dialect: 'standard', mode: 'realtime', speed: 1 },
  };
}

function sanitizeStore(raw) {
  const base = defaultStore();
  if (!isObj(raw)) return base;
  if (raw.autosave) {
    const v = validateTopologyJSON(raw.autosave);
    if (v.ok) base.autosave = v.data;
  }
  if (Array.isArray(raw.savedTopologies)) {
    base.savedTopologies = raw.savedTopologies
      .filter((item) => isObj(item) && typeof item.id === 'string' && typeof item.name === 'string' && item.topology)
      .map((item) => {
        const v = validateTopologyJSON(item.topology);
        if (!v.ok) return null;
        return {
          id: item.id,
          name: item.name.slice(0, 64),
          savedAt: typeof item.savedAt === 'string' ? item.savedAt : new Date().toISOString(),
          topology: v.data,
        };
      })
      .filter(Boolean)
      .slice(0, 20);
  }
  if (isObj(raw.labs)) {
    for (const [k, val] of Object.entries(raw.labs)) {
      if (typeof val === 'boolean') {
        if (val) base.labs[k] = { solved: true, score: 100, bestScore: 100, maxPoints: 100 };
      } else if (isObj(val)) {
        const maxPoints = Number.isFinite(val.maxPoints) && val.maxPoints > 0
          ? Math.round(val.maxPoints)
          : Number.isFinite(val.maxScore) && val.maxScore > 0
            ? Math.round(val.maxScore)
            : 100;
        const rawScore = Number.isFinite(val.bestScore)
          ? val.bestScore
          : Number.isFinite(val.score)
            ? val.score
            : 0;
        const score = Math.max(0, Math.min(maxPoints, Math.round(rawScore)));
        const entry = {
          solved: Boolean(val.solved),
          score,
          bestScore: score,
          maxPoints,
        };
        if (typeof val.solvedAt === 'string') entry.solvedAt = val.solvedAt;
        base.labs[k] = entry;
      }
    }
  }
  if (isObj(raw.drafts)) {
    for (const [k, topo] of Object.entries(raw.drafts).slice(0, 30)) {
      if (!/^lab:[\w-]+$/.test(k)) continue;
      const v = validateTopologyJSON(topo);
      if (v.ok) base.drafts[k] = v.data;
    }
  }
  if (isObj(raw.prefs)) {
    if (raw.prefs.dialect === 'standard' || raw.prefs.dialect === 'classic-cli') {
      base.prefs.dialect = raw.prefs.dialect;
    }
    if (raw.prefs.mode === 'realtime' || raw.prefs.mode === 'step') {
      base.prefs.mode = raw.prefs.mode;
    }
    if (SPEEDS.includes(raw.prefs.speed)) {
      base.prefs.speed = raw.prefs.speed;
    }
  }
  return base;
}

function readStore() {
  try {
    return sanitizeStore(JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'));
  } catch {
    return defaultStore();
  }
}

function writeStore(data) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    /* Speicher voll oder privat */
  }
}

function emptyTopology(name = 'Leere Topologie', dialect = 'standard') {
  return {
    schema: 'netzwerk-labor-topo',
    version: 1,
    name,
    devices: [],
    links: [],
    settings: { dialect },
  };
}

function starterById(id) {
  return (STARTER_TOPOLOGIES || []).find((p) => p.id === id) || null;
}

function defaultStarterTopology() {
  const pref = starterById('two-subnets') || (STARTER_TOPOLOGIES || [])[0];
  return pref ? clone(pref.topology) : emptyTopology('Sandkasten');
}

export function createSimulator({ lessonHref, lessonTitle, onShow, onProgressChange } = {}) {
  let store = readStore();
  let sim = createSimulation(store.autosave ? clone(store.autosave) : defaultStarterTopology());

  // UI-Zustand
  let currentModeId = 'sandbox';
  let activeLab = null; // LabDefinition | null
  let loadedFromLab = false;
  let activeView = 'logical'; // 'logical' | 'rack'
  let selection = null; // { kind: 'device' | 'link', id: string } | null
  let activeTab = 'config'; // 'lab' | 'config' | 'console' | 'log' | 'tools'
  let selectedCableType = 'auto';
  let serialSession = null; // { sourceDeviceId, targetDeviceId } | null
  let simMode = store.prefs.mode || 'realtime'; // 'realtime' | 'step'
  let speed = store.prefs.speed || 1;
  let playing = simMode === 'realtime';
  let logFilter = 'all';
  let eventFeed = [];
  let undoStack = [];
  let redoStack = [];
  let autosaveTimer = 0;
  // Where the current topology is saved: 'sandbox', 'lab:<id>' or null (templates are not saved)
  let saveSlot = 'sandbox';
  let clockRaf = 0;
  let lastFrameMs = 0;
  let hintTimer = 0;
  let uiRefreshQueued = false;
  const openAccIds = new Set();
  const activeLinkFlashIds = new Set();
  const activeLinkTimers = new Map();

  // Haupt-DOM-Ansicht (#simView)
  const view = document.createElement('main');
  view.className = 'app sim';
  view.id = 'simView';
  view.hidden = true;
  view.innerHTML = `
    <section class="left sim-left">
      <div class="card sim-stage-card">
        <div class="sim-head">
          <div class="sim-head-title">
            <div class="crumbs">
              <span><a href="#/sim">Simulator</a></span>
              <span id="simCrumbMode">Sandkasten</span>
            </div>
            <h1 id="simTitle" tabindex="-1">Netzwerk-Simulator</h1>
          </div>
          <div class="sim-editor-bar">
            <div class="pe-seg sim-view-seg" role="group" aria-label="Ansicht">
              <button type="button" id="simViewLogical" class="on" aria-pressed="true" title="Logische 2D-Topologie">Logisch</button><button type="button" id="simViewRack" aria-pressed="false" title="Physischer 19-Zoll-Rack-Planer"><span class="sim-lbl-wide">Physisch (19"-Rack)</span><span class="sim-lbl-narrow" aria-hidden="true">Rack</span></button>
            </div>
            <div class="pe-seg" role="group" aria-label="Werkzeug">
              <button type="button" id="simToolSelect" class="on" aria-pressed="true" title="Geräte auswählen und verschieben">${IC.select} <span class="sim-lbl-opt">Auswählen</span></button><button type="button" id="simToolCable" aria-pressed="false" title="Geräte per Kabel verbinden (C)">${IC.cable} <span class="sim-lbl-opt">Kabel</span></button>
            </div>
            <div class="sim-cable-picker-wrap" id="simCablePickerWrap" hidden>
              <span class="sim-cable-dot" id="simCableDot" style="background:#2563eb" aria-hidden="true"></span>
              <select class="sim-select sim-cable-picker" id="simCableTypePick" aria-label="Kabeltyp wählen">
                <option value="auto">Auto</option>
                <option value="straight">Patch (RJ-45)</option>
                <option value="crossover">Crossover</option>
                <option value="fiber-sm">Glasfaser SM</option>
                <option value="fiber-mm">Glasfaser MM</option>
                <option value="console">Konsole (RS-232)</option>
                <option value="serial">Seriell WAN</option>
              </select>
            </div>
            <button type="button" class="btn sm" id="simUndo" title="Rückgängig (Strg/⌘+Z)" aria-label="Rückgängig" disabled>${IC.undo}</button>
            <button type="button" class="btn sm" id="simRedo" title="Wiederholen (Strg/⌘+Y)" aria-label="Wiederholen" disabled>${IC.redo}</button>
            <select class="sim-select" id="simPresetPick" aria-label="Vorlage laden" style="max-width:190px"></select>
            <button type="button" class="btn sm" id="simSaveSnap" title="Topologie lokal speichern">Speichern</button>
            <button type="button" class="btn sm" id="simExportJson" title="Topologie als JSON herunterladen">Export</button>
            <button type="button" class="btn sm" id="simImportJson" title="JSON-Topologie laden">Import</button>
            <button type="button" class="btn sm danger" id="simClearCanvas" title="Arbeitsfläche leeren">Leeren</button>
            <input type="file" id="simImportFile" accept=".json,application/json" hidden>
          </div>
        </div>

        <div class="sim-palette" id="simPalette" aria-label="Geräte-Palette (ziehen oder anklicken)"></div>

        <div class="sim-canvas-wrap" id="simCanvasWrap">
          <div class="sim-canvas-hint sim-hint" id="simCanvasHint" hidden></div>
          <div class="sim-zoom-ctrls sim-zoom-ctrl">
            <button type="button" class="btn sm" id="simZoomIn" title="Vergrößern" aria-label="Vergrößern">+</button>
            <button type="button" class="btn sm" id="simZoomOut" title="Verkleinern" aria-label="Verkleinern">−</button>
            <button type="button" class="btn sm" id="simZoomFit" title="Alles einpassen">Einpassen</button>
          </div>
          <div class="sim-toolbar" role="region" aria-label="Simulationssteuerung">
            <div class="pe-seg sim-seg" role="group" aria-label="Simulationsmodus">
              <button type="button" id="simModeRt" class="on" aria-pressed="true">Echtzeit</button><button type="button" id="simModeStep" aria-pressed="false">Einzelschritt</button>
            </div>
            <button type="button" class="btn sm go" id="simPlayBtn" aria-pressed="true" title="Abspielen / Pause (Leertaste)">${IC.pause}<span>Pause</span></button>
            <button type="button" class="btn sm" id="simStepBtn" title="Nächstes diskretes Ereignis ausführen (.)">${IC.step}<span>Schritt</span></button>
            <button type="button" class="btn sm" id="simSpeedBtn" title="Simulationsgeschwindigkeit">1×</button>
            <span class="sim-clock" id="simClock" aria-label="Simulationszeit">t = 0 ms</span>
            <span class="sim-queue-badge idle" id="simQueueBadge" title="Ausstehende Ereignisse in der Warteschlange">0 Events</span>
            <button type="button" class="btn sm" id="simResetRt" aria-label="Laufzeit zurücksetzen" title="Laufzeit zurücksetzen (Uhr, ARP/MAC-Tabellen, Protokoll)">${IC.reset}</button>
          </div>
        </div>

        <div class="sim-rack-wrap" id="simRackWrap" hidden></div>

        <div class="sim-timeline-bar" id="simTimelineBar" role="region" aria-label="Zeitstrahl und Snapshots" hidden>
          <div class="sim-timeline-row">
            <button type="button" class="btn sm" id="simRewindBtn" title="Einen Checkpoint zurückspulen" disabled>${icon('arrowL', 13)} Zurück</button>
            <input type="range" class="sim-timeline-slider" id="simTimelineSlider" min="0" max="0" value="0" step="1" aria-label="Simulations-Zeitstrahl" disabled>
            <span class="sim-timeline-meta" id="simTimelineMeta">t = 0 ms · 0 Checkpoints</span>
            <button type="button" class="btn sm" id="simAddSnapBtn" title="Manuellen Snapshot für Zeitreise &amp; Routen-Diff erstellen">+ Snapshot</button>
          </div>
          <div class="sim-snap-bar" id="simSnapBar" hidden>
            <div class="sim-snap-list" id="simSnapList"></div>
          </div>
        </div>
      </div>
    </section>

    <section class="right sim-right">
      <div class="card sim-panel">
        <div class="sim-tabs">
          <div class="pe-seg" role="tablist" aria-label="Inspektor">
            <button type="button" role="tab" id="simTabLab" data-tab="lab" aria-selected="false" tabindex="-1" hidden>Aufgabe</button><button type="button" role="tab" id="simTabConfig" data-tab="config" aria-selected="true" tabindex="0" class="on">Konfig</button><button type="button" role="tab" id="simTabConsole" data-tab="console" aria-selected="false" tabindex="-1">Konsole</button><button type="button" role="tab" id="simTabLog" data-tab="log" aria-selected="false" tabindex="-1">Protokoll <span id="simLogCount"></span></button><button type="button" role="tab" id="simTabTools" data-tab="tools" aria-selected="false" tabindex="-1">Werkzeuge <span class="sim-tab-badge warn" id="simToolsBadge" hidden>0</span></button>
          </div>
        </div>
        <div class="sim-tab-body" id="simBodyLab" role="tabpanel" aria-labelledby="simTabLab" hidden></div>
        <div class="sim-tab-body" id="simBodyConfig" role="tabpanel" aria-labelledby="simTabConfig"></div>
        <div class="sim-tab-body" id="simBodyConsole" role="tabpanel" aria-labelledby="simTabConsole" hidden>
          <div class="sim-form-row" style="flex:none">
            <label for="simTermDevPick">Gerät</label>
            <select class="sim-select" id="simTermDevPick" aria-label="Gerät für Konsole wählen"></select>
          </div>
          <div id="simTermMount" style="display:flex;flex-direction:column;flex:1;min-height:0"></div>
        </div>
        <div class="sim-tab-body" id="simBodyLog" role="tabpanel" aria-labelledby="simTabLog" hidden></div>
        <div class="sim-tab-body" id="simBodyTools" role="tabpanel" aria-labelledby="simTabTools" hidden></div>
        <div class="sim-pi-overlay" id="simPiOverlay" hidden role="dialog" tabindex="-1" aria-label="Paket-Inspektor"></div>
      </div>
    </section>
  `;
  document.querySelector('#pageView').before(view);

  // Canvas & Terminal instanziieren
  const canvasWrap = $('#simCanvasWrap', view);
  const hintEl = $('#simCanvasHint', view);

  function setCanvasHint(msg, autoClearMs = 0) {
    clearTimeout(hintTimer);
    if (!msg) {
      hintEl.hidden = true;
      hintEl.textContent = '';
      return;
    }
    hintEl.textContent = msg;
    hintEl.hidden = false;
    if (autoClearMs > 0) {
      hintTimer = setTimeout(() => {
        hintEl.hidden = true;
      }, autoClearMs);
    }
  }

  function currentDialect() {
    return sim.getTopology().settings?.dialect || store.prefs.dialect || 'standard';
  }

  function findPeerIp(excludeDeviceId) {
    const topo = sim.getTopology();
    let fallbackV6 = '';
    for (const d of topo.devices) {
      if (d.id === excludeDeviceId) continue;
      for (const iface of d.interfaces) {
        if (iface.ip) return iface.ip;
        if (!fallbackV6 && iface.ipv6) fallbackV6 = stripIpv6Prefix(iface.ipv6);
      }
    }
    return fallbackV6;
  }

  function findSuggestedDnsHost(topo) {
    for (const d of (topo?.devices || [])) {
      if (Array.isArray(d.dnsRecords) && d.dnsRecords.length) {
        return d.dnsRecords[0].name || '';
      }
    }
    return '';
  }

  function listAllTargetIps(excludeDeviceId) {
    const topo = sim.getTopology();
    const out = [];
    const seen = new Set();
    for (const d of topo.devices) {
      if (d.id === excludeDeviceId) continue;
      for (const iface of d.interfaces) {
        if (iface.ip && !seen.has(iface.ip)) {
          seen.add(iface.ip);
          out.push({ ip: iface.ip, label: `${d.name} (${iface.name}) · ${iface.ip}` });
        }
        if (iface.ipv6) {
          const v6 = stripIpv6Prefix(iface.ipv6);
          if (v6 && !seen.has(v6)) {
            seen.add(v6);
            out.push({ ip: v6, label: `${d.name} (${iface.name}) · ${v6}` });
          }
        }
      }
    }
    for (const d of topo.devices) {
      for (const rec of (d.dnsRecords || [])) {
        if (rec.name && !seen.has(rec.name)) {
          seen.add(rec.name);
          out.push({ ip: rec.name, label: `DNS ${rec.type}: ${rec.name} → ${rec.value}` });
        }
      }
    }
    return out;
  }

  function startSimActivity(hintRealtime, hintStep) {
    updateClockUi();
    if (sim.getPendingCount() === 0) {
      renderCanvas();
      syncTerminalDevice();
      if (activeTab === 'config') renderInspector();
      if (activeTab === 'log') renderLogPanel();
      if (hintRealtime) setCanvasHint(hintRealtime, 2400);
      return;
    }
    if (simMode === 'realtime') {
      playing = true;
      updatePlaybackUi();
      ensureClockRunning();
      if (hintRealtime) setCanvasHint(hintRealtime, 2400);
    } else if (hintStep) {
      setCanvasHint(hintStep, 0);
    }
  }

  function nextDeviceSpec(topo, type, x, y) {
    let idx = topo.devices.filter((d) => d.type === type).length + 1;
    const existingIds = new Set(topo.devices.map((d) => d.id));
    const existingNames = new Set(topo.devices.map((d) => d.name.toLowerCase()));
    let spec = createDefaultDeviceSpec(type, idx, x, y);
    while (existingIds.has(spec.id) || existingNames.has(spec.name.toLowerCase())) {
      idx += 1;
      spec = createDefaultDeviceSpec(type, idx, x, y);
    }
    return spec;
  }

  let suppressEventRender = false;

  function collectCanvasMeta(topo) {
    const stpStates = new Map();
    const lagGroups = new Map();
    for (const d of topo.devices) {
      if (isSwitchDevice(d)) {
        const stp = sim.getStpState?.(d.id);
        if (stp) stpStates.set(d.id, stp);
        const lags = sim.getLagGroups?.(d.id);
        if (Array.isArray(lags) && lags.length) lagGroups.set(d.id, lags);
      }
    }
    return { stpStates, lagGroups };
  }

  function renderCanvas() {
    const topo = sim.getTopology();
    const meta = collectCanvasMeta(topo);
    if (activeView === 'rack') {
      rackView.render(topo, selection, {
        stpStates: Object.fromEntries(meta.stpStates),
        lagGroups: Object.fromEntries(meta.lagGroups),
        activeLinkIds: activeLinkFlashIds,
      });
    } else {
      canvas.render(topo, selection, meta);
    }
  }

  function flashActiveLink(linkId) {
    if (!linkId) return;
    activeLinkFlashIds.add(linkId);
    if (activeView === 'rack' && !view.hidden) {
      rackView.updateTraffic?.(activeLinkFlashIds);
    }
    clearTimeout(activeLinkTimers.get(linkId));
    activeLinkTimers.set(
      linkId,
      setTimeout(() => {
        activeLinkFlashIds.delete(linkId);
        activeLinkTimers.delete(linkId);
        if (activeView === 'rack' && !view.hidden) {
          rackView.updateTraffic?.(activeLinkFlashIds);
        }
      }, 650),
    );
  }

  const piOverlayEl = $('#simPiOverlay', view);

  let piReturn = null;
  function closePacketInspector() {
    if (piOverlayEl.hidden) return;
    const hadFocus = piOverlayEl.contains(document.activeElement);
    piOverlayEl.hidden = true;
    if (hadFocus && piReturn) {
      // Das Protokoll kann inzwischen neu gezeichnet sein: dann die Zeile desselben Pakets suchen
      const el = piReturn.el?.isConnected ? piReturn.el : view.querySelector(`[data-log-pkt="${CSS.escape(piReturn.id)}"]`);
      el?.focus({ preventScroll: true });
    }
    piReturn = null;
  }

  function openPacketInspector(packetId) {
    if (!packetId || typeof sim.getPacketDetail !== 'function') {
      setCanvasHint('Für dieses Ereignis sind keine Paketdetails erfasst.', 2400);
      return;
    }
    const detail = sim.getPacketDetail(packetId);
    if (!detail) {
      setCanvasHint('Paket nicht mehr im Capture-Puffer vorhanden.', 2400);
      return;
    }
    if (piOverlayEl.hidden) piReturn = { el: document.activeElement, id: String(packetId) };
    piOverlayEl.hidden = false;
    packetInspector.showPacket(detail);
    piOverlayEl.focus({ preventScroll: true });
    if (matchMedia('(max-width: 1000px)').matches) piOverlayEl.scrollIntoView({ block: 'start' });
  }

  function getToolsSim() {
    return new Proxy(sim, {
      get(target, prop) {
        if (prop === 'getRoutingTable') {
          return typeof target.getRoutingTable === 'function'
            ? target.getRoutingTable.bind(target)
            : target.getRoutes.bind(target);
        }
        if (prop === 'getTimeMs') {
          return typeof target.getTimeMs === 'function'
            ? target.getTimeMs.bind(target)
            : target.getTime.bind(target);
        }
        const val = target[prop];
        return typeof val === 'function' ? val.bind(target) : val;
      },
    });
  }

  const packetInspector = createPacketInspector(piOverlayEl, {
    onSelectDevice(devId) {
      if (!sim.getTopology().devices.some((d) => d.id === devId)) return;
      serialSession = null;
      selection = { kind: 'device', id: devId };
      closePacketInspector();
      setActiveTab('config');
      renderCanvas();
      syncTerminalDevice();
    },
    onDownloadPcap(detail) {
      if (typeof sim.exportPcap !== 'function') {
        setCanvasHint('PCAP-Export wird von dieser Engine-Version nicht unterstützt.', 2600);
        return;
      }
      const bytes = sim.exportPcap();
      downloadPcapBytes(bytes, `netzwerk-labor-${detail?.id || 'capture'}.pcap`);
      setCanvasHint('PCAP-Datei heruntergeladen (kompatibel mit Wireshark).', 2400);
    },
    onClose() {
      closePacketInspector();
    },
  });

  function connectDevicePorts(devA, ifA, devB, ifB, cableType) {
    const topo = sim.getTopology();
    const dA = topo.devices.find((d) => d.id === devA);
    const dB = topo.devices.find((d) => d.id === devB);
    const iA = dA?.interfaces.find((i) => i.id === ifA);
    const iB = dB?.interfaces.find((i) => i.id === ifB);
    if (!dA || !dB || !iA || !iB) return { ok: false, error: 'Port oder Gerät nicht gefunden.' };
    const reqCable = cableType && cableType !== 'auto' ? cableType : selectedCableType;
    const effectiveCableArg = reqCable && reqCable !== 'auto' ? reqCable : undefined;
    const compat = validateCableCompatibility(dA.type, iA, dB.type, iB, effectiveCableArg);
    if (!compat.ok) {
      setCanvasHint(`Verbindung abgelehnt: ${compat.error || 'Inkompatible Kabel-/Port-Kombination.'}`, 4000);
      return { ok: false, error: compat.error };
    }
    pushUndo();
    try {
      const created = sim.addLink(
        { deviceId: devA, ifaceId: ifA },
        { deviceId: devB, ifaceId: ifB },
        { up: true, cableType: effectiveCableArg || compat.resolvedCable },
      );
      if (!created) {
        undoStack.pop();
        updateUndoUi();
        setCanvasHint('Verbindung konnte nicht erstellt werden (Port bereits belegt oder inkompatibel).', 3200);
        return { ok: false, error: 'Port bereits belegt oder inkompatibel.' };
      }
      selection = { kind: 'link', id: created.id };
      afterTopologyChange({ refit: false });
      const cLbl = CABLE_META[created.cableType || 'straight']?.label || 'Kabel';
      if (compat.warning) {
        setCanvasHint(`${cLbl} verbunden · Hinweis: ${compat.warning}`, 3800);
      } else {
        setCanvasHint(`${cLbl} verbunden (${dA.name}:${iA.name} ↔ ${dB.name}:${iB.name}).`, 2400);
      }
      return { ok: true, link: created };
    } catch (err) {
      undoStack.pop();
      updateUndoUi();
      setCanvasHint(err?.message || 'Verbindung konnte nicht erstellt werden.', 3200);
      return { ok: false, error: err?.message };
    }
  }

  function findNextLab(lab) {
    if (!lab || !Array.isArray(LABS)) return null;
    const idx = LABS.findIndex((l) => l.id === lab.id);
    return idx >= 0 && idx + 1 < LABS.length ? LABS[idx + 1] : null;
  }

  function labPanelOpts(lab) {
    return {
      nextLab: findNextLab(lab),
      lessonHref,
      lessonTitle,
    };
  }

  function syncLabModeUi() {
    const inLab = Boolean(activeLab);
    view.classList.toggle('sim-lab-mode', inLab);
    for (const sel of ['#simPresetPick', '#simClearCanvas', '#simImportJson', '#simSaveSnap']) {
      const el = $(sel, view);
      if (el) el.hidden = inLab;
    }
  }

  function exitLabMode() {
    flushAutosave();
    if (!activeLab && $('#simTabLab', view).hidden) {
      syncLabModeUi();
      return;
    }
    activeLab = null;
    syncLabModeUi();
    $('#simTabLab', view).hidden = true;
    labPanel.clear();
    if (activeTab === 'lab') setActiveTab('config');
  }

  const labPanel = createLabPanel($('#simBodyLab', view), {
    onEvaluate() {
      if (!activeLab) return null;
      const res = evaluateLab(sim, activeLab.id);
      const prev = store.labs[activeLab.id];
      const prevScore = Number.isFinite(prev?.bestScore) ? prev.bestScore : Number.isFinite(prev?.score) ? prev.score : 0;
      const score = Number.isFinite(res?.score) ? Math.round(res.score) : 0;
      const maxPoints = Number.isFinite(res?.maxPoints) && res.maxPoints > 0
        ? Math.round(res.maxPoints)
        : Number.isFinite(activeLab.maxPoints) && activeLab.maxPoints > 0
          ? Math.round(activeLab.maxPoints)
          : 100;
      const best = Math.max(prevScore, score);
      const nowSolved = Boolean(res?.passed || res?.solved);
      const wasSolved = Boolean(prev === true || prev?.solved);
      const solved = wasSolved || nowSolved;
      const nextProgress = {
        solved,
        score: best,
        bestScore: best,
        maxPoints,
        ...(prev?.solvedAt ? { solvedAt: prev.solvedAt } : nowSolved ? { solvedAt: new Date().toISOString() } : {}),
      };
      store.labs[activeLab.id] = nextProgress;
      writeStore(store);
      labPanel.setLab(activeLab, nextProgress, labPanelOpts(activeLab));
      labPanel.showEvaluation(res);
      onProgressChange?.();
      if (nowSolved) {
        setCanvasHint(`Lab „${activeLab.title}“ bestanden (${score}/${maxPoints} P)!`, 3800);
      } else {
        setCanvasHint(`Auswertung: ${score}/${maxPoints} P — prüfe die offenen Punkte im Aufgabe-Tab.`, 3200);
      }
      return res;
    },
    onResetLab() {
      if (!activeLab) return;
      if (store.drafts) delete store.drafts[`lab:${activeLab.id}`];
      applyTopologySnapshot(clone(activeLab.startTopology), { refit: true, clearHistory: true });
      labPanel.setLab(activeLab, store.labs[activeLab.id] || null, labPanelOpts(activeLab));
      setCanvasHint(`Lab „${activeLab.title}“ auf den Ausgangszustand zurückgesetzt.`, 2600);
    },
    onSelectDevice(devId) {
      if (!devId || !sim.getTopology().devices.some((d) => d.id === devId)) return;
      serialSession = null;
      selection = { kind: 'device', id: devId };
      closePacketInspector();
      setActiveTab('config');
      renderCanvas();
      syncTerminalDevice();
    },
    onExitLab() {
      exitLabMode();
      location.hash = '#/sim';
    },
  });

  const rackView = createRackView($('#simRackWrap', view), {
    onSelectDevice(devId) {
      serialSession = null;
      selection = { kind: 'device', id: devId };
      renderCanvas();
      renderInspector();
      syncTerminalDevice();
      if (activeTab === 'log') renderLogPanel();
      if (activeTab === 'tools') toolsPanel.render();
    },
    onSelectLink(linkId) {
      selection = { kind: 'link', id: linkId };
      renderCanvas();
      renderInspector();
    },
    onOpenConsole(targetDevId) {
      const topo = sim.getTopology();
      if (!topo.devices.some((d) => d.id === targetDevId)) return;
      // Prüfen ob das aktuell ausgewählte Gerät per Konsolenkabel mit dem Ziel verbunden ist
      if (selection?.kind === 'device' && selection.id !== targetDevId) {
        const ct = sim.getConsoleTarget?.(selection.id);
        if (ct && ct.targetDeviceId === targetDevId) {
          serialSession = { sourceDeviceId: selection.id, targetDeviceId: targetDevId };
          setActiveTab('console');
          return;
        }
      }
      serialSession = null;
      selection = { kind: 'device', id: targetDevId };
      renderCanvas();
      renderInspector();
      setActiveTab('console');
    },
    onMoveRack(devId, nextRack) {
      if (typeof sim.setDeviceRack !== 'function') return;
      const snapBefore = clone(sim.getTopology());
      const res = sim.setDeviceRack(devId, nextRack);
      if (res && res.ok === false) {
        setCanvasHint(res.error || 'Rack-Position konnte nicht geändert werden.', 3000);
        return;
      }
      commitUndoSnapshot(snapBefore);
      afterTopologyChange({ refit: false });
    },
    onToggleLink(linkId) {
      const link = sim.getTopology().links.find((l) => l.id === linkId);
      if (!link) return;
      pushUndo();
      sim.setLinkUp(linkId, !link.up);
      afterTopologyChange({ refit: false });
    },
    onAddRack(rackId) {
      setCanvasHint(`Neuer 19"-Schrank (${rackId}) angelegt.`, 2000);
    },
    onConnectPorts(aDevOrObj, aIf, bDev, bIf, cableType) {
      if (isObj(aDevOrObj)) {
        return connectDevicePorts(
          aDevOrObj.fromDeviceId ?? aDevOrObj.devA ?? aDevOrObj.aDeviceId,
          aDevOrObj.fromIfaceId ?? aDevOrObj.ifA ?? aDevOrObj.aIfaceId,
          aDevOrObj.toDeviceId ?? aDevOrObj.devB ?? aDevOrObj.bDeviceId,
          aDevOrObj.toIfaceId ?? aDevOrObj.ifB ?? aDevOrObj.bIfaceId,
          aDevOrObj.cableType,
        );
      }
      return connectDevicePorts(aDevOrObj, aIf, bDev, bIf, cableType);
    },
    onRemoveLink(linkId) {
      if (!linkId || !sim.getTopology().links.some((l) => l.id === linkId)) return;
      pushUndo();
      sim.removeLink(linkId);
      if (selection?.kind === 'link' && selection.id === linkId) selection = null;
      afterTopologyChange({ refit: false });
      setCanvasHint('Patchkabel entfernt.', 2000);
    },
    onTogglePower(deviceId, powered) {
      const dev = sim.getTopology().devices.find((d) => d.id === deviceId);
      if (!dev || typeof sim.setDevicePower !== 'function') return;
      const nextPow = typeof powered === 'boolean' ? powered : dev.powered === false;
      pushUndo();
      sim.setDevicePower(deviceId, nextPow);
      afterTopologyChange({ refit: false });
      setCanvasHint(`${dev.name} ${nextPow ? 'eingeschaltet' : 'ausgeschaltet (stromlos)'}.`, 2200);
    },
    onAutoPackRack() {
      if (typeof computeAutoRackLayout !== 'function' || typeof sim.setDeviceRack !== 'function') return;
      const topo = sim.getTopology();
      const layout = computeAutoRackLayout(topo);
      if (!layout) return;
      const entries = layout instanceof Map
        ? [...layout.entries()]
        : Array.isArray(layout)
          ? layout.map((item) => [item.deviceId || item.id, item.rack ?? { rackId: item.rackId || 'rack-1', u: item.u, heightU: item.heightU || 1 }])
          : isObj(layout)
            ? Object.entries(layout)
            : [];
      if (!entries.length) return;
      const snapBefore = clone(topo);
      for (const [devId] of entries) {
        if (devId) sim.setDeviceRack(devId, null);
      }
      for (const [devId, rack] of entries) {
        if (devId && rack) sim.setDeviceRack(devId, rack);
      }
      commitUndoSnapshot(snapBefore);
      afterTopologyChange({ refit: false });
      setCanvasHint('19"-Schrank automatisch gepackt (optimale HE-Anordnung).', 2400);
    },
    getActiveCableType() {
      return selectedCableType;
    },
  });

  const toolsPanel = createToolsPanel($('#simBodyTools', view), {
    getSim: getToolsSim,
    getSelectedDeviceId: () => (selection?.kind === 'device' ? selection.id : null),
    onSelectDevice(devId) {
      if (!sim.getTopology().devices.some((d) => d.id === devId)) return;
      serialSession = null;
      selection = { kind: 'device', id: devId };
      closePacketInspector();
      setActiveTab('config');
      renderCanvas();
      syncTerminalDevice();
    },
    onSelectLink(linkId) {
      if (!sim.getTopology().links.some((l) => l.id === linkId)) return;
      selection = { kind: 'link', id: linkId };
      closePacketInspector();
      setActiveTab('config');
      renderCanvas();
    },
    onInspectPacket(packetId) {
      openPacketInspector(packetId);
    },
    onTopologyMutated(info) {
      if (info?.snapBefore) commitUndoSnapshot(info.snapBefore);
      afterTopologyChange({ refit: false });
      ensureClockRunning();
      if (info?.message) setCanvasHint(info.message, 3200);
    },
  });

  const canvas = createCanvas(canvasWrap, {
    validateCable(aType, aIf, bType, bIf, cableType) {
      return validateCableCompatibility(aType, aIf, bType, bIf, cableType);
    },
    onSelect(nextSel) {
      serialSession = null;
      selection = nextSel;
      renderCanvas();
      renderInspector();
      syncTerminalDevice();
      if (activeTab === 'log') renderLogPanel();
      if (activeTab === 'tools') toolsPanel.render();
    },
    onMoveDevice(deviceId, x, y) {
      pushUndo();
      sim.moveDevice(deviceId, x, y);
      afterTopologyChange({ refit: false });
    },
    onDropDevice(type, x, y) {
      pushUndo();
      const spec = nextDeviceSpec(sim.getTopology(), type, x, y);
      sim.addDevice(spec);
      serialSession = null;
      selection = { kind: 'device', id: spec.id };
      syncPaletteSelection();
      afterTopologyChange({ refit: false });
      setCanvasHint(`${spec.name} hinzugefügt.`, 2200);
    },
    onCreateLink(devA, ifA, devB, ifB, cableType) {
      connectDevicePorts(devA, ifA, devB, ifB, cableType);
    },
    onInspectPacket(packetId) {
      openPacketInspector(packetId);
    },
    onHint(msg) {
      setCanvasHint(msg);
    },
    onCancelMode() {
      syncPaletteSelection();
    },
  });

  const terminal = createTerminal($('#simTermMount', view), {
    onExec(deviceId, cmd, dialect) {
      const res = sim.execCli(deviceId, cmd, dialect);
      // Falls Befehl Topologie verändert hat (z. B. IP/Route/VLAN/STP/LAG/Hostname), Ansicht synchronisieren
      renderCanvas();
      syncTerminalDevice();
      scheduleAutosave();
      updateClockUi();
      renderTimelineBar();
      updateToolsBadge();
      if (sim.getPendingCount() > 0) {
        if (simMode === 'realtime') {
          playing = true;
          updatePlaybackUi();
          ensureClockRunning();
        } else {
          setCanvasHint(`${sim.getPendingCount()} Ereignis(se) bereit — klicke „Schritt“ oder drücke [.]`, 3500);
        }
      }
      if (activeTab === 'config') renderInspector();
      if (activeTab === 'log') renderLogPanel();
      if (activeTab === 'tools') toolsPanel.render();
      return res;
    },
    getPrompt(deviceId, dialect) {
      try {
        return sim.getCliPrompt(deviceId, dialect);
      } catch {
        return '$ ';
      }
    },
    getCompletions(deviceId, partial, dialect) {
      try {
        return sim.getCliCompletions(deviceId, partial, dialect) || [];
      } catch {
        return [];
      }
    },
    onSerialConnect(targetDeviceId) {
      const curId = selection?.kind === 'device' ? selection.id : termDevPick.value;
      if (!curId || !targetDeviceId) return;
      serialSession = { sourceDeviceId: curId, targetDeviceId };
      syncTerminalDevice();
      terminal.focus();
      setCanvasHint(`Serielle Konsole (RS-232) mit ${deviceNameById(targetDeviceId)} verbunden.`, 2400);
    },
    onSerialDisconnect() {
      serialSession = null;
      syncTerminalDevice();
      terminal.focus();
      setCanvasHint('Serielle Konsolensitzung getrennt.', 2000);
    },
  });

  /* ---------- Engine-Events ---------- */
  function attachEngineListeners() {
    sim.on((evt) => {
      if (!evt) return;
      if (evt.kind === 'packet:tx') {
        if (activeView === 'logical') {
          canvas.animatePacket(evt);
        }
        flashActiveLink(evt.linkId);
        eventFeed.push(evt);
        if (eventFeed.length > MAX_LOG) eventFeed.shift();
      } else if (evt.kind === 'decision') {
        eventFeed.push(evt);
        if (eventFeed.length > MAX_LOG) eventFeed.shift();
        if (
          activeView === 'logical' &&
          (evt.action === 'dropped' ||
            evt.action === 'ttl-exceeded' ||
            evt.action === 'unreachable' ||
            evt.action === 'stp-blocked' ||
            evt.action === 'vlan-dropped' ||
            evt.action === 'acl-denied' ||
            evt.action === 'fault-dropped' ||
            evt.action === 'mtu-dropped')
        ) {
          const short = evt.action === 'ttl-exceeded'
            ? 'TTL = 0'
            : evt.action === 'stp-blocked'
              ? 'STP BLK'
              : evt.action === 'vlan-dropped'
                ? 'VLAN ✕'
                : evt.action === 'acl-denied'
                  ? 'ACL ✕'
                  : evt.action === 'mtu-dropped'
                    ? 'MTU ✕'
                    : evt.action === 'fault-dropped'
                      ? 'Verlust ✕'
                      : 'Drop ✕';
          canvas.showDropBadge(evt.deviceId, short);
        }
        if (!suppressEventRender) {
          if (evt.action === 'dhcp-assigned' || evt.action === 'slaac-configured') {
            renderCanvas();
            syncTerminalDevice();
            if (activeTab === 'config') renderInspector();
            if (activeTab === 'log') renderLogPanel();
          } else if (evt.action === 'nat-translated' || evt.action === 'acl-denied' || evt.action === 'dns-resolved') {
            if (activeTab === 'log') renderLogPanel();
            if (activeTab === 'config') renderInspector();
          }
        }
        if (simMode === 'step') {
          const devName = deviceNameById(evt.deviceId);
          const act = ACTION_LABELS[evt.action]?.label || evt.action;
          setCanvasHint(`t = ${Math.round(evt.timeMs)} ms · ${devName}: ${act} — ${evt.reason}`, 0);
        }
      } else if (evt.kind === 'stp:converge') {
        eventFeed.push(evt);
        if (eventFeed.length > MAX_LOG) eventFeed.shift();
        if (!suppressEventRender) {
          renderCanvas();
          if (activeTab === 'config') renderInspector();
          if (activeTab === 'log') renderLogPanel();
          if (simMode === 'step') {
            const rootName = deviceNameById(evt.rootDeviceId);
            setCanvasHint(`t = ${Math.round(evt.timeMs ?? sim.getTime())} ms · STP konvergiert — Root Bridge: ${rootName}`, 0);
          }
        }
      } else if (evt.kind === 'ospf:converge') {
        eventFeed.push(evt);
        if (eventFeed.length > MAX_LOG) eventFeed.shift();
        if (!suppressEventRender) {
          renderCanvas();
          if (activeTab === 'config') renderInspector();
          if (activeTab === 'log') renderLogPanel();
          if (simMode === 'step') {
            setCanvasHint(`t = ${Math.round(evt.timeMs ?? sim.getTime())} ms · OSPF konvergiert (${evt.routerCount ?? '?'} Router)`, 0);
          }
        }
      } else if (evt.kind === 'cli:output') {
        terminal.appendOutput(evt.deviceId, evt.lines);
      }
      if (sim.getPendingCount() > 0) ensureClockRunning();
      queueUiRefresh();
    });
  }
  attachEngineListeners();

  function queueUiRefresh() {
    if (uiRefreshQueued) return;
    uiRefreshQueued = true;
    requestAnimationFrame(() => {
      uiRefreshQueued = false;
      updateClockUi();
      updateLogBadge();
      updateToolsBadge();
      renderTimelineBar();
      if (activeView === 'rack') rackView.updateTraffic?.(activeLinkFlashIds);
      if (activeTab === 'log') renderLogPanel();
      if (activeTab === 'tools') toolsPanel.render();
    });
  }

  function deviceNameById(id) {
    return sim.getTopology().devices.find((d) => d.id === id)?.name || id;
  }

  /* ---------- Undo / Redo & Autosave ---------- */
  function commitUndoSnapshot(snap) {
    undoStack.push(snap);
    if (undoStack.length > MAX_UNDO) undoStack.shift();
    redoStack = [];
    updateUndoUi();
  }

  function pushUndo() {
    commitUndoSnapshot(clone(sim.getTopology()));
  }

  function updateUndoUi() {
    $('#simUndo', view).disabled = undoStack.length === 0;
    $('#simRedo', view).disabled = redoStack.length === 0;
  }

  function undo() {
    if (!undoStack.length) return;
    redoStack.push(clone(sim.getTopology()));
    const prev = undoStack.pop();
    applyTopologySnapshot(prev, { refit: false });
    updateUndoUi();
    setCanvasHint('Änderung rückgängig gemacht.', 1600);
  }

  function redo() {
    if (!redoStack.length) return;
    undoStack.push(clone(sim.getTopology()));
    const next = redoStack.pop();
    applyTopologySnapshot(next, { refit: false });
    updateUndoUi();
    setCanvasHint('Änderung wiederhergestellt.', 1600);
  }

  function saveNow() {
    clearTimeout(autosaveTimer);
    autosaveTimer = 0;
    if (saveSlot === 'sandbox') store.autosave = clone(sim.getTopology());
    else if (saveSlot?.startsWith('lab:')) {
      if (!store.drafts) store.drafts = {};
      store.drafts[saveSlot] = clone(sim.getTopology());
    }
    store.prefs.mode = simMode;
    store.prefs.speed = speed;
    store.prefs.dialect = currentDialect();
    writeStore(store);
  }

  function scheduleAutosave() {
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(saveNow, 350);
  }

  // Write a pending change to the slot it belongs to before switching slots
  function flushAutosave() {
    if (autosaveTimer) saveNow();
  }

  function switchSlot(slot) {
    flushAutosave();
    saveSlot = slot;
  }

  function applyTopologySnapshot(topo, { refit = true, clearHistory = false } = {}) {
    canvas.clearAnimations();
    closePacketInspector();
    serialSession = null;
    eventFeed = [];
    suppressEventRender = true;
    try {
      sim.loadTopology(clone(topo));
    } finally {
      suppressEventRender = false;
    }
    if (clearHistory) {
      undoStack = [];
      redoStack = [];
      updateUndoUi();
    }
    // Auswahl validieren
    const curTopo = sim.getTopology();
    if (selection?.kind === 'device' && !curTopo.devices.some((d) => d.id === selection.id)) {
      selection = null;
    } else if (selection?.kind === 'link' && !curTopo.links.some((l) => l.id === selection.id)) {
      selection = null;
    }
    if (!selection && curTopo.devices.length) {
      selection = { kind: 'device', id: curTopo.devices[0].id };
    }
    $('#simTitle', view).textContent = curTopo.name || 'Netzwerk-Simulator';
    renderCanvas();
    if (refit && activeView === 'logical') requestAnimationFrame(() => canvas.fitView());
    renderInspector();
    syncTerminalDevice();
    renderLogPanel();
    if (activeTab === 'tools') toolsPanel.render();
    updateClockUi();
    updateLogBadge();
    updateToolsBadge();
    renderTimelineBar();
    ensureClockRunning();
    scheduleAutosave();
  }

  function afterTopologyChange({ refit = false } = {}) {
    const topo = sim.getTopology();
    $('#simTitle', view).textContent = topo.name || 'Netzwerk-Simulator';
    renderCanvas();
    if (refit && activeView === 'logical') canvas.fitView();
    renderInspector();
    syncTerminalDevice();
    if (activeTab === 'log') renderLogPanel();
    if (activeTab === 'tools') toolsPanel.render();
    updateClockUi();
    updateToolsBadge();
    renderTimelineBar();
    ensureClockRunning();
    scheduleAutosave();
  }

  /* ---------- Simulations-Uhr (Echtzeit vs. Einzelschritt) ---------- */
  function updateClockUi() {
    const t = Math.round(sim.getTime());
    const pending = sim.getPendingCount();
    $('#simClock', view).textContent = `t = ${t} ms`;
    const qb = $('#simQueueBadge', view);
    qb.textContent = pending === 1 ? '1 Event' : `${pending} Events`;
    qb.classList.toggle('idle', pending === 0);
  }

  function updatePlaybackUi() {
    const isRt = simMode === 'realtime';
    const isRunning = playing && isRt;
    const rtBtn = $('#simModeRt', view);
    const stepBtn = $('#simModeStep', view);
    rtBtn.classList.toggle('on', isRt);
    rtBtn.setAttribute('aria-pressed', String(isRt));
    stepBtn.classList.toggle('on', !isRt);
    stepBtn.setAttribute('aria-pressed', String(!isRt));
    const playBtn = $('#simPlayBtn', view);
    playBtn.innerHTML = isRunning
      ? `${IC.pause}<span>Pause</span>`
      : `${IC.play}<span>Start</span>`;
    playBtn.classList.toggle('go', !isRunning);
    playBtn.setAttribute('aria-pressed', String(isRunning));
    $('#simSpeedBtn', view).textContent = `${speed}×`;
    canvas.setSpeed(speed);
    // Echtzeit: Pakete stehen dort, wo die Simulation sie gerade hat (Pause friert sie ein).
    canvas.setSimClock(isRt ? () => sim.getTime() : null);
  }

  function stopClockLoop() {
    if (clockRaf) {
      cancelAnimationFrame(clockRaf);
      clockRaf = 0;
    }
    lastFrameMs = 0;
  }

  function ensureClockRunning() {
    if (view.hidden || document.hidden || simMode !== 'realtime' || !playing) return;
    if (sim.getPendingCount() <= 0) return;
    if (!clockRaf) {
      lastFrameMs = performance.now();
      clockRaf = requestAnimationFrame(clockTick);
    }
  }

  function clockTick(now) {
    clockRaf = 0;
    if (view.hidden || document.hidden || simMode !== 'realtime' || !playing) return;
    if (sim.getPendingCount() <= 0) {
      lastFrameMs = 0;
      return;
    }
    const dtReal = Math.min(60, Math.max(0, now - (lastFrameMs || now)));
    lastFrameMs = now;
    // Adaptive Uhr: Pakete auf der Leitung laufen didaktisch langsam, Wartezeiten (Timeouts) schnell.
    // Die Animation liest dieselbe Simulationszeit, Bild und Engine bleiben dadurch synchron.
    const rate = canvas.hasPacketsInFlight() ? SIM_MS_PER_REAL_MS_WIRE : SIM_MS_PER_REAL_MS;
    const dtSim = Math.max(0.05, dtReal * rate * speed);
    sim.tick(dtSim);
    updateClockUi();
    if (sim.getPendingCount() > 0 && !view.hidden && !document.hidden && simMode === 'realtime' && playing) {
      clockRaf = requestAnimationFrame(clockTick);
    } else {
      lastFrameMs = 0;
    }
  }

  function executeSingleStep() {
    if (sim.getPendingCount() === 0) {
      setCanvasHint('Keine ausstehenden Ereignisse in der Warteschlange. Starte z. B. einen Ping oder Traceroute.', 2800);
      return;
    }
    if (simMode === 'realtime' && playing) {
      playing = false;
      stopClockLoop();
      updatePlaybackUi();
    }
    sim.step();
    updateClockUi();
    updateLogBadge();
    updateToolsBadge();
    renderTimelineBar();
    if (activeTab === 'log') renderLogPanel();
    if (activeTab === 'tools') toolsPanel.render();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopClockLoop();
    } else if (!view.hidden && simMode === 'realtime' && playing) {
      ensureClockRunning();
    }
  });

  /* ---------- Palette & Werkzeug-Steuerung ---------- */
  function renderPalette() {
    const pal = $('#simPalette', view);
    pal.innerHTML = DEVICE_ORDER.map((type) => {
      const m = DEVICE_META[type];
      return `<button type="button" class="sim-pal-item sim-dev-chip" data-type="${type}" draggable="true" title="${esc(m.desc)} — ziehen oder anklicken">
        <span class="sim-dev-ic">${deviceIconSvg(type, 16)}</span>
        <span>${esc(m.label)}</span>
      </button>`;
    }).join('');

    pal.addEventListener('dragstart', (e) => {
      const chip = e.target.closest('[data-type]');
      if (!chip) return;
      e.dataTransfer.setData('text/sim-device', chip.dataset.type);
      e.dataTransfer.effectAllowed = 'copy';
      canvas.setPlacingType(null);
      syncPaletteSelection();
    });

    pal.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-type]');
      if (!chip) return;
      const type = chip.dataset.type;
      if (canvas.getPlacingType() === type) {
        canvas.setPlacingType(null);
      } else {
        setToolMode('select');
        canvas.setPlacingType(type);
      }
      syncPaletteSelection();
    });

    pal.addEventListener('dblclick', (e) => {
      const chip = e.target.closest('[data-type]');
      if (!chip) return;
      const type = chip.dataset.type;
      canvas.setPlacingType(null);
      syncPaletteSelection();
      const center = canvas.getViewportCenter();
      const jitter = (sim.getTopology().devices.length % 5) * 18 - 36;
      pushUndo();
      const spec = nextDeviceSpec(sim.getTopology(), type, center.x + jitter, center.y + jitter);
      sim.addDevice(spec);
      selection = { kind: 'device', id: spec.id };
      afterTopologyChange({ refit: false });
    });
  }

  function syncPaletteSelection() {
    const activeType = canvas.getPlacingType();
    view.querySelectorAll('.sim-pal-item').forEach((btn) => {
      btn.classList.toggle('on', btn.dataset.type === activeType);
    });
  }

  function setToolMode(nextMode) {
    canvas.setMode(nextMode);
    const isSelect = nextMode === 'select';
    const selBtn = $('#simToolSelect', view);
    const cabBtn = $('#simToolCable', view);
    selBtn.classList.toggle('on', isSelect);
    selBtn.setAttribute('aria-pressed', String(isSelect));
    cabBtn.classList.toggle('on', !isSelect);
    cabBtn.setAttribute('aria-pressed', String(!isSelect));
    $('#simCablePickerWrap', view).hidden = isSelect;
    syncPaletteSelection();
  }

  function setActiveView(nextView) {
    activeView = nextView === 'rack' ? 'rack' : 'logical';
    const isRack = activeView === 'rack';
    const logBtn = $('#simViewLogical', view);
    const rackBtn = $('#simViewRack', view);
    logBtn.classList.toggle('on', !isRack);
    logBtn.setAttribute('aria-pressed', String(!isRack));
    rackBtn.classList.toggle('on', isRack);
    rackBtn.setAttribute('aria-pressed', String(isRack));
    $('#simCanvasWrap', view).hidden = isRack;
    $('#simPalette', view).hidden = isRack;
    $('#simRackWrap', view).hidden = !isRack;
    if (isRack) {
      canvas.cancelTransient();
      if (canvas.getMode() === 'cable') setToolMode('select');
    }
    renderCanvas();
    if (!isRack) requestAnimationFrame(() => canvas.fitView());
  }

  function syncAfterTimeTravel() {
    canvas.clearAnimations();
    closePacketInspector();
    eventFeed = (sim.getEventLog?.() || []).slice(-MAX_LOG);
    renderCanvas();
    renderInspector();
    syncTerminalDevice();
    if (activeTab === 'log') renderLogPanel();
    if (activeTab === 'tools') toolsPanel.render();
    updateClockUi();
    updateLogBadge();
    updateToolsBadge();
    renderTimelineBar();
  }

  function findEarlierCheckpoint(cps, curMs) {
    let earlier = null;
    for (let i = 0; i < cps.length; i++) {
      if (cps[i].timeMs < curMs - 0.5) earlier = cps[i];
    }
    return earlier;
  }

  function renderTimelineBar() {
    const timelineBar = $('#simTimelineBar', view);
    const slider = $('#simTimelineSlider', view);
    const metaEl = $('#simTimelineMeta', view);
    const rewindBtn = $('#simRewindBtn', view);
    const snapBar = $('#simSnapBar', view);
    const snapList = $('#simSnapList', view);
    if (!slider || !metaEl || !rewindBtn || !snapBar || !snapList) return;

    const info = sim.getTimelineInfo?.() || { minMs: 0, maxMs: 0, currentMs: sim.getTime(), checkpoints: [] };
    const cps = Array.isArray(info.checkpoints) ? info.checkpoints : [];
    const curMs = Number(info.currentMs ?? sim.getTime()) || 0;
    const manualSnaps = (sim.getSnapshots?.() || []).filter((s) => !s.auto);

    if (timelineBar) {
      timelineBar.hidden = cps.length <= 1 && eventFeed.length === 0 && manualSnaps.length === 0;
    }

    slider.min = '0';
    slider.max = String(Math.max(0, cps.length - 1));
    slider.disabled = cps.length <= 1;

    let curIdx = 0;
    for (let i = 0; i < cps.length; i++) {
      if (cps[i].timeMs <= curMs + 0.5) curIdx = i;
    }
    slider.value = String(curIdx);
    rewindBtn.disabled = !findEarlierCheckpoint(cps, curMs);
    metaEl.textContent = `t = ${Math.round(curMs)} ms · ${cps.length} ${cps.length === 1 ? 'Checkpoint' : 'Checkpoints'}`;

    snapBar.hidden = manualSnaps.length === 0;
    snapList.innerHTML = manualSnaps
      .map(
        (s) => `
          <span class="sim-snap-pill">
            <button type="button" class="sim-snap-restore" data-snap-id="${esc(s.id)}" title="Snapshot „${esc(s.label)}“ wiederherstellen (t = ${Math.round(s.timeMs)} ms)">${esc(s.label)} · ${Math.round(s.timeMs)}ms</button>
            <button type="button" class="sim-snap-del" data-snap-del="${esc(s.id)}" aria-label="Snapshot ${esc(s.label)} löschen" title="Snapshot löschen">×</button>
          </span>
        `,
      )
      .join('');
  }

  function updateToolsBadge() {
    const badge = $('#simToolsBadge', view);
    if (!badge) return;
    let count = 0;
    try {
      const list = sim.diagnoseFailures?.();
      count = Array.isArray(list) ? list.length : 0;
    } catch {
      count = 0;
    }
    badge.hidden = count === 0;
    badge.textContent = String(count);
  }

  function populatePresetDropdown() {
    const sel = $('#simPresetPick', view);
    sel.innerHTML = `<option value="">Vorlage laden…</option>` +
      (STARTER_TOPOLOGIES || [])
        .map((p) => `<option value="${esc(p.id)}">${esc(p.title)}</option>`)
        .join('');
  }

  renderPalette();
  populatePresetDropdown();

  /* ---------- Toolbar-Events ---------- */
  $('#simViewLogical', view).onclick = () => setActiveView('logical');
  $('#simViewRack', view).onclick = () => setActiveView('rack');
  $('#simToolSelect', view).onclick = () => setToolMode('select');
  $('#simToolCable', view).onclick = () => {
    if (activeView === 'rack') setActiveView('logical');
    setToolMode(canvas.getMode() === 'cable' ? 'select' : 'cable');
  };
  $('#simCableTypePick', view).onchange = (e) => {
    const nextType = e.target.value || 'auto';
    selectedCableType = CABLE_META[nextType] ? nextType : 'auto';
    canvas.setCableType(selectedCableType);
    const dot = $('#simCableDot', view);
    if (dot) dot.style.background = CABLE_META[selectedCableType]?.color || '#2563eb';
  };
  $('#simRewindBtn', view).onclick = () => {
    const info = sim.getTimelineInfo?.();
    const cps = info?.checkpoints || [];
    if (!cps.length || typeof sim.rewindToTime !== 'function') return;
    const curMs = Number(info.currentMs ?? sim.getTime()) || 0;
    const prevCp = findEarlierCheckpoint(cps, curMs);
    if (!prevCp) return;
    if (playing) {
      playing = false;
      stopClockLoop();
      updatePlaybackUi();
    }
    const res = sim.rewindToTime(prevCp.timeMs);
    if (res?.ok) {
      syncAfterTimeTravel();
      setCanvasHint(`Zurückgespult auf t = ${Math.round(res.timeMs)} ms (${prevCp.label}).`, 2200);
    }
  };
  $('#simTimelineSlider', view).oninput = (e) => {
    const info = sim.getTimelineInfo?.();
    const cps = info?.checkpoints || [];
    const idx = Number(e.target.value);
    const cp = cps[idx];
    if (!cp) return;
    if (playing) {
      playing = false;
      stopClockLoop();
      updatePlaybackUi();
    }
    let ok = false;
    if (cp.id && typeof sim.restoreSnapshot === 'function') {
      const snapRes = sim.restoreSnapshot(cp.id);
      ok = Boolean(snapRes?.ok);
    }
    if (!ok && typeof sim.rewindToTime === 'function') {
      const rwRes = sim.rewindToTime(cp.timeMs);
      ok = Boolean(rwRes?.ok);
    }
    if (ok) syncAfterTimeTravel();
  };
  $('#simAddSnapBtn', view).onclick = () => {
    if (typeof sim.createSnapshot !== 'function') return;
    const manualCount = (sim.getSnapshots?.() || []).filter((s) => !s.auto).length;
    const snap = sim.createSnapshot(`Snap ${manualCount + 1}`);
    renderTimelineBar();
    toolsPanel.render();
    setCanvasHint(`Snapshot „${snap.label}“ bei t = ${Math.round(snap.timeMs)} ms gespeichert.`, 2200);
  };
  $('#simSnapList', view).onclick = (e) => {
    const delBtn = e.target.closest('[data-snap-del]');
    if (delBtn) {
      sim.deleteSnapshot?.(delBtn.dataset.snapDel);
      renderTimelineBar();
      if (activeTab === 'tools') toolsPanel.render();
      return;
    }
    const resBtn = e.target.closest('[data-snap-id]');
    if (resBtn && typeof sim.restoreSnapshot === 'function') {
      if (playing) {
        playing = false;
        stopClockLoop();
        updatePlaybackUi();
      }
      const res = sim.restoreSnapshot(resBtn.dataset.snapId);
      if (res?.ok) {
        syncAfterTimeTravel();
        setCanvasHint('Snapshot wiederhergestellt.', 2200);
      } else {
        setCanvasHint(res?.error || 'Snapshot konnte nicht wiederhergestellt werden.', 2800);
      }
    }
  };
  $('#simUndo', view).onclick = undo;
  $('#simRedo', view).onclick = redo;
  $('#simZoomIn', view).onclick = () => canvas.zoomIn();
  $('#simZoomOut', view).onclick = () => canvas.zoomOut();
  $('#simZoomFit', view).onclick = () => canvas.fitView();

  $('#simPresetPick', view).onchange = (e) => {
    const id = e.target.value;
    e.target.value = '';
    if (!id) return;
    const preset = starterById(id);
    if (!preset) return;
    exitLabMode();
    loadedFromLab = false;
    pushUndo();
    currentModeId = id;
    $('#simCrumbMode', view).textContent = preset.title;
    applyTopologySnapshot(preset.topology, { refit: true });
    setCanvasHint(`Vorlage „${preset.title}“ geladen.`, 2400);
  };

  $('#simSaveSnap', view).onclick = () => {
    const topo = clone(sim.getTopology());
    const name = topo.name || `Topologie ${store.savedTopologies.length + 1}`;
    const existingIdx = store.savedTopologies.findIndex((s) => s.name === name);
    const entry = {
      id: existingIdx >= 0 ? store.savedTopologies[existingIdx].id : `topo-${Date.now().toString(36)}`,
      name,
      savedAt: new Date().toISOString(),
      topology: topo,
    };
    if (existingIdx >= 0) store.savedTopologies[existingIdx] = entry;
    else store.savedTopologies.unshift(entry);
    store.savedTopologies = store.savedTopologies.slice(0, 20);
    if (saveSlot === 'sandbox') store.autosave = topo;
    writeStore(store);
    onProgressChange?.();
    setCanvasHint(`„${name}“ lokal gespeichert (${store.savedTopologies.length} gesichert).`, 2600);
  };

  $('#simExportJson', view).onclick = () => {
    const topo = sim.getTopology();
    const slug = (topo.name || 'topologie').toLowerCase().replace(/[^a-z0-9äöüß-]+/gi, '-').replace(/^-|-$/g, '') || 'topologie';
    const blob = new Blob([JSON.stringify(topo, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `netzwerk-labor-${slug}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setCanvasHint('JSON-Topologie exportiert.', 2200);
  };

  const fileInput = $('#simImportFile', view);
  $('#simImportJson', view).onclick = () => {
    fileInput.value = '';
    fileInput.click();
  };
  fileInput.onchange = async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const raw = JSON.parse(await file.text());
      const res = validateTopologyJSON(raw);
      if (!res.ok) {
        setCanvasHint(`Import fehlgeschlagen: ${res.error}`, 4000);
        return;
      }
      exitLabMode();
      loadedFromLab = false;
      pushUndo();
      currentModeId = 'sandbox';
      $('#simCrumbMode', view).textContent = 'Importiert';
      applyTopologySnapshot(res.data, { refit: true });
      setCanvasHint(`Topologie „${res.data.name}“ importiert.`, 2600);
    } catch {
      setCanvasHint('Ungültige JSON-Datei.', 3500);
    }
  };

  $('#simClearCanvas', view).onclick = () => {
    if (!sim.getTopology().devices.length) return;
    exitLabMode();
    loadedFromLab = false;
    pushUndo();
    currentModeId = 'sandbox';
    $('#simCrumbMode', view).textContent = 'Sandkasten';
    applyTopologySnapshot(emptyTopology('Eigene Topologie', currentDialect()), { refit: true });
    setCanvasHint('Arbeitsfläche geleert. Ziehe Geräte aus der Palette hinein.', 2800);
  };

  // Wiedergabe-Steuerung
  $('#simModeRt', view).onclick = () => {
    simMode = 'realtime';
    playing = true;
    store.prefs.mode = simMode;
    writeStore(store);
    updatePlaybackUi();
    setCanvasHint('');
    ensureClockRunning();
  };

  $('#simModeStep', view).onclick = () => {
    simMode = 'step';
    playing = false;
    stopClockLoop();
    store.prefs.mode = simMode;
    writeStore(store);
    updatePlaybackUi();
    setCanvasHint('Einzelschritt-Modus aktiv: Klicke „Schritt“ oder drücke [.] für jedes einzelne Ereignis.', 3200);
  };

  $('#simPlayBtn', view).onclick = () => {
    if (simMode === 'step') {
      simMode = 'realtime';
      playing = true;
    } else {
      playing = !playing;
    }
    updatePlaybackUi();
    if (playing) ensureClockRunning();
    else stopClockLoop();
  };

  $('#simStepBtn', view).onclick = executeSingleStep;

  $('#simSpeedBtn', view).onclick = () => {
    speed = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length];
    store.prefs.speed = speed;
    writeStore(store);
    updatePlaybackUi();
  };

  $('#simResetRt', view).onclick = () => {
    sim.resetRuntime();
    canvas.clearAnimations();
    closePacketInspector();
    eventFeed = [];
    renderCanvas();
    updateClockUi();
    updateLogBadge();
    updateToolsBadge();
    renderTimelineBar();
    if (activeTab === 'config') renderInspector();
    if (activeTab === 'log') renderLogPanel();
    if (activeTab === 'tools') toolsPanel.render();
    setCanvasHint('Laufzeit zurückgesetzt (Uhr, ARP/MAC-Tabellen & Protokoll geleert).', 2400);
  };

  /* ---------- Rechte Tabs (Aufgabe / Konfig / Konsole / Protokoll / Werkzeuge) ---------- */
  const tablist = $('.sim-tabs .pe-seg', view);
  function setActiveTab(tab, { focusTerminal = true } = {}) {
    if (tab === 'lab' && !activeLab) tab = 'config';
    activeTab = tab;
    closePacketInspector();
    tablist.querySelectorAll('[role="tab"]').forEach((btn) => {
      const on = btn.dataset.tab === tab;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-selected', String(on));
      btn.tabIndex = on ? 0 : -1;
    });
    $('#simBodyLab', view).hidden = tab !== 'lab';
    $('#simBodyConfig', view).hidden = tab !== 'config';
    $('#simBodyConsole', view).hidden = tab !== 'console';
    $('#simBodyLog', view).hidden = tab !== 'log';
    $('#simBodyTools', view).hidden = tab !== 'tools';
    if (tab === 'config') renderInspector();
    else if (tab === 'console') {
      syncTerminalDevice();
      // Arrow keys on the tab list keep focus there, so the user can move on to the next tab
      if (focusTerminal) requestAnimationFrame(() => terminal.focus());
    } else if (tab === 'log') {
      renderLogPanel();
    } else if (tab === 'tools') {
      toolsPanel.render();
    }
  }

  tablist.onclick = (e) => {
    const btn = e.target.closest('[role="tab"]');
    if (btn && !btn.hidden) setActiveTab(btn.dataset.tab);
  };
  tablist.addEventListener('keydown', (e) => {
    const tabs = [...tablist.querySelectorAll('[role="tab"]:not([hidden])')];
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
    setActiveTab(tabs[next].dataset.tab, { focusTerminal: false });
    tabs[next].focus();
  });

  /* ---------- Konsole synchronisieren ---------- */
  const termDevPick = $('#simTermDevPick', view);
  termDevPick.onchange = () => {
    const id = termDevPick.value;
    if (!id) return;
    serialSession = null;
    selection = { kind: 'device', id };
    renderCanvas();
    syncTerminalDevice();
    renderInspector();
  };

  function resolveConsoleTarget(deviceId) {
    if (!deviceId || typeof sim.getConsoleTarget !== 'function') return null;
    const info = sim.getConsoleTarget(deviceId);
    if (!info || !info.targetDeviceId) return null;
    const targetDev = sim.getTopology().devices.find((d) => d.id === info.targetDeviceId);
    if (!targetDev) return null;
    return {
      id: targetDev.id,
      name: targetDev.name,
      type: targetDev.type,
      linkId: info.linkId,
    };
  }

  function syncTerminalDevice() {
    const topo = sim.getTopology();
    const curDev = selection?.kind === 'device'
      ? topo.devices.find((d) => d.id === selection.id)
      : topo.devices[0] || null;

    termDevPick.innerHTML = topo.devices.length
      ? topo.devices
          .map((d) => `<option value="${esc(d.id)}"${d.id === curDev?.id ? ' selected' : ''}>${esc(d.name)} (${esc(DEVICE_META[d.type]?.label || d.type)})</option>`)
          .join('')
      : '<option value="">Keine Geräte vorhanden</option>';
    termDevPick.disabled = !topo.devices.length;

    // Prüfen ob aktive serielle Konsolensitzung noch physisch verbunden ist
    if (serialSession) {
      const liveTarget = resolveConsoleTarget(serialSession.sourceDeviceId);
      const srcDev = topo.devices.find((d) => d.id === serialSession.sourceDeviceId);
      const tgtDev = liveTarget && liveTarget.id === serialSession.targetDeviceId
        ? topo.devices.find((d) => d.id === serialSession.targetDeviceId)
        : null;
      if (srcDev && tgtDev) {
        terminal.setDevice(
          tgtDev,
          currentDialect(),
          findPeerIp(tgtDev.id),
          {
            host: findSuggestedDnsHost(topo),
            serialVia: { id: srcDev.id, name: srcDev.name },
          },
        );
        return;
      }
      serialSession = null;
    }

    const cTarget = curDev ? resolveConsoleTarget(curDev.id) : null;
    terminal.setDevice(
      curDev,
      currentDialect(),
      curDev ? findPeerIp(curDev.id) : '',
      {
        host: findSuggestedDnsHost(topo),
        consoleTarget: cTarget,
      },
    );
  }

  /* ---------- Inspektor: Konfig-Tab ---------- */
  function renderInspector() {
    const box = $('#simBodyConfig', view);
    const topo = sim.getTopology();

    if (!selection) {
      box.innerHTML = `
        <div class="sim-empty">
          <b>Kein Element ausgewählt</b><br>
          Klicke ein Gerät oder Kabel auf der Arbeitsfläche an, um IP-Adressen, Routen, Link-Status oder Ping/Traceroute zu steuern.<br><br>
          <span style="color:var(--ink)">${topo.devices.length} Geräte · ${topo.links.length} Kabel</span>
        </div>
        <div class="sim-section">
          <div class="sim-sec-h"><span>Topologie-Name</span></div>
          <div class="sim-form-row">
            <input type="text" class="sim-input" id="simTopoNameInput" value="${esc(topo.name || '')}" aria-label="Name der Topologie">
            <button type="button" class="btn sm" id="simTopoNameSave">OK</button>
          </div>
        </div>
      `;
      $('#simTopoNameSave', box).onclick = () => {
        const val = $('#simTopoNameInput', box).value.trim();
        if (!val) return;
        const next = clone(sim.getTopology());
        next.name = val.slice(0, 64);
        pushUndo();
        applyTopologySnapshot(next, { refit: false });
      };
      return;
    }

    // Kabel-Inspektor
    if (selection.kind === 'link') {
      const link = topo.links.find((l) => l.id === selection.id);
      if (!link) {
        selection = null;
        renderInspector();
        return;
      }
      const devA = topo.devices.find((d) => d.id === link.a.deviceId);
      const devB = topo.devices.find((d) => d.id === link.b.deviceId);
      const ifA = devA?.interfaces.find((i) => i.id === link.a.ifaceId);
      const ifB = devB?.interfaces.find((i) => i.id === link.b.ifaceId);
      const faults = link.faults || {};
      const isCut = Boolean(faults.cableCut);
      const effectiveUp = Boolean(link.up && !isCut && ifA?.up !== false && ifB?.up !== false);
      const cableType = link.cableType && CABLE_META[link.cableType] ? link.cableType : 'straight';
      const cableInfo = CABLE_META[cableType];
      const mediaA = ifA ? formatPortMediaLabel(ifA) : '—';
      const mediaB = ifB ? formatPortMediaLabel(ifB) : '—';
      const effSpeedMbps = faults.bandwidthMbps || link.speedMbps || Math.min(ifA?.speedMbps || 1000, ifB?.speedMbps || 1000);
      const effLatencyMs = faults.latencyMs ?? link.latencyMs ?? 5;
      const hasAnyFault = Boolean(
        faults.cableCut ||
        faults.latencyMs !== undefined ||
        faults.jitterMs ||
        faults.lossPct ||
        faults.bandwidthMbps ||
        (faults.mtu && faults.mtu !== 1500),
      );

      // Optionale Layer-2-Hinweise (Trunk / Access VLAN / LAG / STP)
      const l2Chips = [];
      const swA = isSwitchDevice(devA);
      const swB = isSwitchDevice(devB);
      if ((swA && ifA?.switchportMode === 'trunk') || (swB && ifB?.switchportMode === 'trunk')) {
        l2Chips.push('<span class="sim-l2-tag tag-trunk">802.1Q Trunk</span>');
      } else {
        const av = swA ? ifA?.accessVlan : swB ? ifB?.accessVlan : null;
        if (av && av !== 1) l2Chips.push(vlanPillHtml(av, 'Access'));
      }
      const cg = ifA?.channelGroup || ifB?.channelGroup;
      if (cg) l2Chips.push(`<span class="sim-l2-tag tag-lag">lag${esc(cg)}</span>`);
      const stpA = swA ? sim.getStpState?.(devA.id) : null;
      const stpB = swB ? sim.getStpState?.(devB.id) : null;
      const stpPortA = stpA?.enabled ? (stpA.ports?.[link.a.ifaceId] || stpA.ports?.[ifA?.name]) : null;
      const stpPortB = stpB?.enabled ? (stpB.ports?.[link.b.ifaceId] || stpB.ports?.[ifB?.name]) : null;
      if (effectiveUp && (stpPortA?.role === 'BLK' || stpPortB?.role === 'BLK')) {
        l2Chips.push('<span class="sim-l2-tag tag-blk">STP Blockiert</span>');
      } else if (effectiveUp && swA && swB && stpPortA?.role && stpPortB?.role) {
        l2Chips.push(`<span class="sim-l2-tag tag-stp">STP: ${esc(stpPortA.role)} ↔ ${esc(stpPortB.role)}</span>`);
      }

      box.innerHTML = `
        <div class="sim-link-card sim-link-info">
          <div class="sim-sec-h">
            <span>Verbindung</span>
            <span class="sim-toggle ${effectiveUp ? 'up' : 'down'}">${isCut ? `${icon('alert', 12)} Kabelbruch` : effectiveUp ? `${icon('check', 12)} Aktiv` : `${icon('x', 12)} Getrennt`}</span>
          </div>
          <div style="font-weight:800;font-size:13px">
            ${esc(devA?.name || '?')} <code>${esc(ifA?.name || link.a.ifaceId)}</code>
            ↔
            ${esc(devB?.name || '?')} <code>${esc(ifB?.name || link.b.ifaceId)}</code>
          </div>
          <div class="sim-l2-chips">
            <span class="sim-cable-badge"><i class="sim-cable-dot" style="background:${esc(cableInfo.color)}"></i>${esc(cableInfo.label)}</span>
            ${l2Chips.join('')}
          </div>
          <div style="font-size:11px;color:var(--muted);line-height:1.5">
            Ports: <b>${esc(mediaA)}</b> ↔ <b>${esc(mediaB)}</b><br>
            Effektive Rate: <b>${esc(formatSpeedMbps(effSpeedMbps))}</b> · Latenz: <b>${esc(effLatencyMs)} ms</b>${faults.mtu ? ` · MTU: <b>${esc(faults.mtu)} B</b>` : ''}
            ${link.up && !isCut && !effectiveUp ? '<br><b style="color:var(--rust)">Hinweis: Mindestens ein angeschlossenes Interface ist administrativ Down.</b>' : ''}
          </div>
          <div class="sim-form-row">
            <button type="button" class="btn sm ${link.up ? '' : 'go'}" id="simLinkToggle">
              ${link.up ? 'Link Down' : 'Link Up'}
            </button>
            <button type="button" class="btn sm sim-cut-btn${isCut ? ' active' : ''}" id="simLinkCutToggle" title="Physischen Kabelbruch simulieren">
              ${isCut ? `${icon('replay', 12)} Kabel reparieren` : `${icon('alert', 12)} Kabel trennen (Cut)`}
            </button>
          </div>
          <div class="sim-form-row">
            <button type="button" class="btn sm" id="simLinkPcapBtn" title="Aufgezeichnete Pakete dieses Links als PCAP herunterladen">PCAP exportieren (.pcap)</button>
            <button type="button" class="btn sm danger" id="simLinkDelete">Kabel entfernen</button>
          </div>
        </div>

        <div class="sim-section">
          <div class="sim-sec-h">
            <span>Fehlerinjektion</span>
            <span id="simFaultErr" class="sim-inline-err"></span>
          </div>
          <div class="sim-fault-grid">
            <div class="sim-fault-field">
              <label for="simFaultLatency">Latenz (ms)</label>
              <input type="number" min="0" max="10000" step="1" class="sim-input" id="simFaultLatency" value="${esc(faults.latencyMs ?? '')}" placeholder="${esc(link.latencyMs ?? 5)}">
            </div>
            <div class="sim-fault-field">
              <label for="simFaultJitter">Jitter (ms)</label>
              <input type="number" min="0" max="5000" step="1" class="sim-input" id="simFaultJitter" value="${esc(faults.jitterMs ?? '')}" placeholder="0">
            </div>
            <div class="sim-fault-field">
              <label for="simFaultLoss">Paketverlust (%)</label>
              <input type="number" min="0" max="100" step="1" class="sim-input" id="simFaultLoss" value="${esc(faults.lossPct ?? '')}" placeholder="0">
            </div>
            <div class="sim-fault-field">
              <label for="simFaultBw">Bandbreite (Mbit/s)</label>
              <input type="number" min="1" max="100000" step="1" class="sim-input" id="simFaultBw" value="${esc(faults.bandwidthMbps ?? '')}" placeholder="${esc(link.speedMbps || 1000)}">
            </div>
            <div class="sim-fault-field">
              <label for="simFaultMtu">MTU (Bytes)</label>
              <input type="number" min="68" max="9000" step="1" class="sim-input" id="simFaultMtu" value="${esc(faults.mtu ?? '')}" placeholder="1500">
            </div>
          </div>
          <div class="sim-form-row">
            <button type="button" class="btn sm go" id="simFaultApply">Fehlerinjektion anwenden</button>
            <button type="button" class="btn sm" id="simFaultReset" ${hasAnyFault ? '' : 'disabled'}>Zurücksetzen</button>
          </div>
        </div>
      `;

      const applyFaults = (nextFaults) => {
        const errEl = $('#simFaultErr', box);
        if (typeof sim.setLinkFaults !== 'function') {
          if (errEl) errEl.textContent = 'Fehlerinjektion wird von dieser Engine-Version nicht unterstützt.';
          return;
        }
        const snapBefore = clone(sim.getTopology());
        const res = sim.setLinkFaults(link.id, nextFaults);
        if (res && res.ok === false) {
          if (errEl) errEl.textContent = res.error || 'Ungültige Fehlerparameter.';
          return;
        }
        if (errEl) errEl.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      };

      $('#simLinkToggle', box).onclick = () => {
        pushUndo();
        sim.setLinkUp(link.id, !link.up);
        afterTopologyChange({ refit: false });
      };
      $('#simLinkCutToggle', box).onclick = () => {
        applyFaults({ ...faults, cableCut: !isCut });
      };
      $('#simFaultApply', box).onclick = () => {
        const readNum = (sel) => {
          const raw = $(sel, box)?.value.trim();
          if (!raw) return undefined;
          const n = Number(raw);
          return Number.isFinite(n) ? n : NaN;
        };
        const latencyMs = readNum('#simFaultLatency');
        const jitterMs = readNum('#simFaultJitter');
        const lossPct = readNum('#simFaultLoss');
        const bandwidthMbps = readNum('#simFaultBw');
        const mtu = readNum('#simFaultMtu');
        const errEl = $('#simFaultErr', box);
        if ([latencyMs, jitterMs, lossPct, bandwidthMbps, mtu].some((v) => Number.isNaN(v))) {
          if (errEl) errEl.textContent = 'Bitte nur gültige Zahlenwerte eingeben.';
          return;
        }
        if (latencyMs !== undefined && (latencyMs < 0 || latencyMs > 10000)) {
          if (errEl) errEl.textContent = 'Latenz muss zwischen 0 und 10000 ms liegen.';
          return;
        }
        if (jitterMs !== undefined && (jitterMs < 0 || jitterMs > 5000)) {
          if (errEl) errEl.textContent = 'Jitter muss zwischen 0 und 5000 ms liegen.';
          return;
        }
        if (lossPct !== undefined && (lossPct < 0 || lossPct > 100)) {
          if (errEl) errEl.textContent = 'Paketverlust muss zwischen 0 und 100 % liegen.';
          return;
        }
        if (bandwidthMbps !== undefined && (bandwidthMbps <= 0 || bandwidthMbps > 100000)) {
          if (errEl) errEl.textContent = 'Bandbreite muss zwischen 1 und 100000 Mbit/s liegen.';
          return;
        }
        if (mtu !== undefined && (!Number.isInteger(mtu) || mtu < 68 || mtu > 9000)) {
          if (errEl) errEl.textContent = 'MTU muss eine Ganzzahl zwischen 68 und 9000 Bytes sein.';
          return;
        }
        const nextFaults = {};
        if (isCut) nextFaults.cableCut = true;
        if (latencyMs !== undefined) nextFaults.latencyMs = latencyMs;
        if (jitterMs > 0) nextFaults.jitterMs = jitterMs;
        if (lossPct > 0) nextFaults.lossPct = lossPct;
        if (bandwidthMbps !== undefined) nextFaults.bandwidthMbps = bandwidthMbps;
        if (mtu !== undefined) nextFaults.mtu = mtu;
        applyFaults(nextFaults);
      };
      $('#simFaultReset', box).onclick = () => {
        applyFaults({});
      };
      $('#simLinkPcapBtn', box).onclick = () => {
        if (typeof sim.exportPcap !== 'function') {
          setCanvasHint('PCAP-Export wird nicht unterstützt.', 2600);
          return;
        }
        const bytes = sim.exportPcap(link.id);
        const slugA = (devA?.name || 'a').toLowerCase().replace(/[^a-z0-9-]+/gi, '-');
        const slugB = (devB?.name || 'b').toLowerCase().replace(/[^a-z0-9-]+/gi, '-');
        downloadPcapBytes(bytes, `link-${slugA}-${slugB}.pcap`);
        setCanvasHint(`PCAP für ${devA?.name || '?'} ↔ ${devB?.name || '?'} exportiert.`, 2400);
      };
      $('#simLinkDelete', box).onclick = () => {
        pushUndo();
        sim.removeLink(link.id);
        selection = null;
        afterTopologyChange({ refit: false });
      };
      return;
    }

    // Geräte-Inspektor
    const dev = topo.devices.find((d) => d.id === selection.id);
    if (!dev) {
      selection = null;
      renderInspector();
      return;
    }
    const meta = DEVICE_META[dev.type] || { label: dev.type, l3: true, host: false };
    const isSwitch = isSwitchDevice(dev);
    const isRouter = isRouterLike(dev);
    const isHost = isHostDevice(dev);
    const dialect = currentDialect();
    const hasIp = dev.interfaces.some((i) => i.ip);
    const hasIpv6 = dev.interfaces.some((i) => i.ipv6 || i.ipv6LinkLocal);
    const showQuickTools = Boolean(meta.l3 || hasIp || hasIpv6);
    const peerTargets = listAllTargetIps(dev.id);
    const defaultDst = peerTargets[0]?.ip || '';

    const accOpen = (id) => (openAccIds.has(id) ? ' open' : '');

    // Map verbundener Links pro Interface
    const peerByIface = new Map();
    for (const l of topo.links) {
      if (l.a.deviceId === dev.id) {
        const other = topo.devices.find((d) => d.id === l.b.deviceId);
        peerByIface.set(l.a.ifaceId, { link: l, peerName: other?.name || l.b.deviceId });
      } else if (l.b.deviceId === dev.id) {
        const other = topo.devices.find((d) => d.id === l.a.deviceId);
        peerByIface.set(l.b.ifaceId, { link: l, peerName: other?.name || l.a.deviceId });
      }
    }

    // Switch-spezifische Layer-2-Daten (STP, VLANs)
    const stpState = isSwitch ? (sim.getStpState?.(dev.id) || null) : null;
    const stpEnabled = stpState ? Boolean(stpState.enabled) : (dev.stpEnabled !== false);
    const stpPriority = stpState?.priority ?? dev.stpPriority ?? 32768;
    const switchVlans = isSwitch
      ? (sim.getVlans?.(dev.id) || dev.vlans || [{ id: 1, name: 'default' }])
      : [];

    let stpSectionHtml = '';
    let vlanSectionHtml = '';
    let switchportSectionHtml = '';
    let sviSectionHtml = '';

    if (isSwitch) {
      const rootName = stpState?.rootDeviceId ? deviceNameById(stpState.rootDeviceId) : '';
      const stpStatusBadge = !stpEnabled
        ? '<span class="sim-stp-pill off">Deaktiviert</span>'
        : stpState?.isRoot
          ? `<span class="sim-stp-pill root">${icon('target', 12)} Root Bridge</span>`
          : stpState
            ? `<span class="sim-stp-pill info">Root: ${esc(rootName)} · Kosten ${stpState.rootCost ?? 0}</span>`
            : '<span class="sim-stp-pill info">Aktiv</span>';

      stpSectionHtml = `
        <div class="sim-section">
          <div class="sim-sec-h">
            <span>Spanning Tree (STP)</span>
            ${stpStatusBadge}
          </div>
          <div class="sim-form-row">
            <label for="simStpToggle">STP aktiv</label>
            <button type="button" class="sim-toggle ${stpEnabled ? 'up' : 'down'}" id="simStpToggle" aria-pressed="${stpEnabled}">${stpEnabled ? 'Aktiv' : 'Aus'}</button>
            <label for="simStpPriority" style="min-width:auto;margin-left:auto">Priorität</label>
            <select class="sim-select" id="simStpPriority" style="max-width:105px" ${stpEnabled ? '' : 'disabled'}>
              ${STP_PRIORITIES.map((p) => `<option value="${p}"${p === stpPriority ? ' selected' : ''}>${p}</option>`).join('')}
            </select>
          </div>
          <div id="simStpErr" class="sim-inline-err"></div>
        </div>
      `;

      const vlanRowsHtml = switchVlans.map((v) => `
        <div class="sim-vlan-row">
          ${vlanPillHtml(v.id)}
          <span class="sim-vlan-name">${esc(v.name)}</span>
          ${v.id !== 1
            ? `<button type="button" class="btn sm danger sim-del-vlan" data-del-vlan="${esc(v.id)}" aria-label="VLAN ${esc(v.id)} löschen" title="VLAN ${esc(v.id)} löschen">✕</button>`
            : '<span class="sim-vlan-def">Standard</span>'}
        </div>
      `).join('');

      vlanSectionHtml = `
        <div class="sim-section">
          <div class="sim-sec-h">
            <span>VLAN-Datenbank (${switchVlans.length})</span>
            <span id="simVlanErr" class="sim-inline-err"></span>
          </div>
          <div class="sim-vlan-list">${vlanRowsHtml}</div>
          <div class="sim-form-row" style="gap:5px">
            <input type="number" min="2" max="4094" class="sim-input" id="simVlanId" placeholder="ID" aria-label="Neue VLAN-ID" style="max-width:74px;flex:0 0 74px">
            <input type="text" class="sim-input" id="simVlanName" placeholder="Name (z. B. Buero)" aria-label="Neuer VLAN-Name">
            <button type="button" class="btn sm" id="simAddVlanBtn">+ VLAN</button>
          </div>
        </div>
      `;

      const physIfaces = dev.interfaces.filter((i) => !i.isSvi);
      const sviIfaces = dev.interfaces.filter((i) => i.isSvi);

      const swRows = physIfaces.map((iface) => {
        const conn = peerByIface.get(iface.id);
        const spMode = iface.switchportMode === 'trunk' ? 'trunk' : 'access';
        const accVlan = iface.accessVlan ?? 1;
        const natVlan = iface.nativeVlan ?? 1;
        const allowedStr = formatAllowedVlans(iface.allowedVlans);
        const chGrp = iface.channelGroup || '';
        const chMode = iface.channelMode || 'active';
        const stpPort = stpState?.enabled
          ? (stpState.ports?.[iface.id] || stpState.ports?.[iface.name] || null)
          : null;
        const stpRoleHtml = stpPort && stpPort.role !== 'DIS' && iface.up !== false
          ? `<span class="sim-role-pill role-${esc(String(stpPort.role).toLowerCase())}">${esc(stpPort.role)}</span>`
          : '';
        const lagChoices = [1, 2, 3, 4];
        if (chGrp && !lagChoices.includes(Number(chGrp))) lagChoices.push(Number(chGrp));

        const vlanOpts = [...switchVlans];
        if (!vlanOpts.some((v) => v.id === accVlan)) vlanOpts.push({ id: accVlan, name: `VLAN${accVlan}` });
        const natOpts = [...switchVlans];
        if (!natOpts.some((v) => v.id === natVlan)) natOpts.push({ id: natVlan, name: `VLAN${natVlan}` });

        return `
          <div class="sim-swport-row" data-if="${esc(iface.id)}">
            <div class="sim-swport-head">
              <div class="sim-swport-id">
                <b>${esc(iface.name)}</b>
                ${conn ? `<span class="sim-swport-peer">↔ ${esc(conn.peerName)}</span>` : '<span class="sim-swport-peer free">frei</span>'}
                ${stpRoleHtml}
              </div>
              <button type="button" class="sim-toggle ${iface.up ? 'up' : 'down'} sim-if-up" title="Port ein-/ausschalten">${iface.up ? 'Up' : 'Down'}</button>
            </div>
            <div class="sim-swport-grid">
              <select class="sim-select sim-sp-mode" aria-label="Modus für ${esc(iface.name)}">
                <option value="access"${spMode === 'access' ? ' selected' : ''}>Access</option>
                <option value="trunk"${spMode === 'trunk' ? ' selected' : ''}>Trunk</option>
              </select>
              ${spMode === 'access'
                ? `<select class="sim-select sim-sp-vlan" aria-label="Access-VLAN für ${esc(iface.name)}">
                     ${vlanOpts.map((v) => `<option value="${v.id}"${v.id === accVlan ? ' selected' : ''}>VLAN ${v.id} · ${esc(v.name)}</option>`).join('')}
                   </select>`
                : `<select class="sim-select sim-sp-native" aria-label="Native VLAN für ${esc(iface.name)}" title="Native VLAN">
                     ${natOpts.map((v) => `<option value="${v.id}"${v.id === natVlan ? ' selected' : ''}>Native V${v.id}</option>`).join('')}
                   </select>`}
            </div>
            ${spMode === 'trunk' ? `
              <div class="sim-swport-grid sim-swport-allowed-row">
                <input type="text" class="sim-input sim-sp-allowed" value="${esc(allowedStr)}" placeholder="all oder 1,10,20" aria-label="Erlaubte VLANs auf ${esc(iface.name)}" title="Erlaubte VLANs (all oder Kommaliste)">
                <button type="button" class="btn sm sim-sp-allowed-ok" style="padding:2px 7px;min-width:0;font-size:11px">OK</button>
              </div>
            ` : ''}
            <div class="sim-swport-grid">
              <select class="sim-select sim-sp-lag-grp" aria-label="LAG-Gruppe für ${esc(iface.name)}">
                <option value=""${!chGrp ? ' selected' : ''}>LAG: —</option>
                ${lagChoices.map((g) => `<option value="${esc(g)}"${Number(chGrp) === g ? ' selected' : ''}>lag${esc(g)}</option>`).join('')}
              </select>
              <select class="sim-select sim-sp-lag-mode" aria-label="LAG-Modus für ${esc(iface.name)}" ${chGrp ? '' : 'disabled'}>
                <option value="active"${chMode === 'active' ? ' selected' : ''}>LACP Aktiv</option>
                <option value="passive"${chMode === 'passive' ? ' selected' : ''}>LACP Passiv</option>
                <option value="on"${chMode === 'on' ? ' selected' : ''}>Statisch</option>
              </select>
            </div>
            ${dev.type === 'l3switch' ? `
              <div class="sim-swport-grid sim-swport-l3-row">
                <input type="text" class="sim-input sim-if-ip" value="${esc(iface.ip || '')}" placeholder="L3-IPv4 (optional)" aria-label="IPv4-Adresse für ${esc(iface.name)}">
                <input type="text" class="sim-input sim-if-mask" value="${esc(iface.mask || '')}" placeholder="Maske" aria-label="Subnetzmaske für ${esc(iface.name)}">
                <button type="button" class="btn sm sim-if-save" style="padding:2px 6px;min-width:0;font-size:11px">IP</button>
              </div>
              <div class="sim-swport-grid sim-swport-l3-row">
                <input type="text" class="sim-input sim-if-v6" value="${esc(iface.ipv6 || '')}" placeholder="IPv6 (z. B. 2001:db8::1/64)" aria-label="IPv6 für ${esc(iface.name)}">
                <input type="text" class="sim-input sim-if-ra" value="${esc(iface.raPrefix || '')}" placeholder="RA-Präfix" aria-label="RA-Präfix für ${esc(iface.name)}">
                <button type="button" class="btn sm sim-if-v6-save" style="padding:2px 6px;min-width:0;font-size:11px">v6</button>
              </div>
              ${(iface.ipv6LinkLocal || (iface.mac ? macToLinkLocal(iface.mac) : '')) ? `<div class="sim-ll-hint">LL: ${esc(iface.ipv6LinkLocal || macToLinkLocal(iface.mac))}</div>` : ''}
            ` : ''}
          </div>
        `;
      }).join('');

      switchportSectionHtml = `
        <div class="sim-section">
          <div class="sim-sec-h">
            <span>Switchports (${physIfaces.length})</span>
            <span id="simIfErr" class="sim-inline-err"></span>
          </div>
          <div class="sim-swport-list">${swRows}</div>
        </div>
      `;

      if (dev.type === 'l3switch' || dev.type === 'switch') {
        const isL2 = dev.type === 'switch';
        const sviRows = sviIfaces.length
          ? sviIfaces.map((svi) => `
              <div class="sim-swport-row sim-svi-row" data-if="${esc(svi.id)}">
                <div class="sim-swport-head">
                  <div class="sim-swport-id">
                    <b>${esc(svi.name)}</b>
                    ${svi.vlanId ? vlanPillHtml(svi.vlanId, 'SVI') : '<span class="sim-tag-mini tag-svi">SVI</span>'}
                  </div>
                  <div style="display:flex;gap:4px;align-items:center">
                    <button type="button" class="sim-toggle ${svi.up ? 'up' : 'down'} sim-if-up">${svi.up ? 'Up' : 'Down'}</button>
                    <button type="button" class="btn sm danger sim-del-logif" data-logif="${esc(svi.id)}" style="padding:1px 6px;min-width:0;font-size:11px" title="SVI entfernen">✕</button>
                  </div>
                </div>
                <div class="sim-swport-grid sim-swport-l3-row">
                  <input type="text" class="sim-input sim-if-ip" value="${esc(svi.ip || '')}" placeholder="IPv4" aria-label="IPv4 für ${esc(svi.name)}">
                  <input type="text" class="sim-input sim-if-mask" value="${esc(svi.mask || '')}" placeholder="Maske" aria-label="Maske für ${esc(svi.name)}">
                  <button type="button" class="btn sm sim-if-save" style="padding:2px 6px;min-width:0;font-size:11px">IP</button>
                </div>
                ${isL2 ? '' : `<div class="sim-swport-grid sim-swport-l3-row">
                  <input type="text" class="sim-input sim-if-v6" value="${esc(svi.ipv6 || '')}" placeholder="IPv6 CIDR" aria-label="IPv6 für ${esc(svi.name)}">
                  <input type="text" class="sim-input sim-if-ra" value="${esc(svi.raPrefix || '')}" placeholder="RA-Präfix" aria-label="RA-Präfix für ${esc(svi.name)}">
                  <button type="button" class="btn sm sim-if-v6-save" style="padding:2px 6px;min-width:0;font-size:11px">v6</button>
                </div>
                ${(svi.ipv6LinkLocal || (svi.mac ? macToLinkLocal(svi.mac) : '')) ? `<div class="sim-ll-hint">LL: ${esc(svi.ipv6LinkLocal || macToLinkLocal(svi.mac))}</div>` : ''}`}
              </div>
            `).join('')
          : `<div style="font-size:11px;color:var(--muted)">${isL2 ? 'Noch keine Management-Adresse. Ohne sie ist der Switch nur per Konsole erreichbar.' : 'Noch keine SVIs angelegt.'}</div>`;
        const gw = isL2 ? (dev.routes || []).find((r) => r.dst === '0.0.0.0' && r.mask === '0.0.0.0') : null;

        sviSectionHtml = `
          <details class="sim-acc" data-acc="svi"${accOpen('svi')}>
            <summary>
              <span class="sim-acc-title">${isL2 ? 'Management-Adresse (SVI)' : 'SVIs / VLAN-Interfaces'}</span>
              <span class="sim-acc-badge${sviIfaces.length ? ' on' : ''}">${sviIfaces.length}</span>
            </summary>
            <div class="sim-acc-body">
              <div id="simSviErr" class="sim-inline-err"></div>
              <div class="sim-swport-list">${sviRows}</div>
              <div class="sim-grid-3">
                <input type="number" min="1" max="4094" class="sim-input" id="simSviVlan" placeholder="VLAN-ID" aria-label="SVI VLAN-ID">
                <input type="text" class="sim-input" id="simSviIp" placeholder="${isL2 ? '192.168.1.2' : '10.10.0.1'}" aria-label="SVI IPv4">
                <input type="text" class="sim-input" id="simSviMask" value="255.255.255.0" placeholder="Maske" aria-label="SVI Maske">
              </div>
              <button type="button" class="btn sm" id="simAddSviBtn">${isL2 ? (sviIfaces.length ? 'Management-Adresse ersetzen' : '+ Management-Adresse') : '+ SVI anlegen'}</button>
              ${isL2 ? `
              <div class="sim-sec-h" style="margin-top:10px"><span>Default-Gateway ${gw ? `· ${esc(gw.nextHop)}` : '· keins'}</span><span id="simMgmtGwErr" class="sim-inline-err"></span></div>
              <div class="sim-form-row" style="gap:5px">
                <input type="text" class="sim-input" id="simMgmtGw" value="${esc(gw?.nextHop || '')}" placeholder="z. B. 192.168.1.1" aria-label="Default-Gateway des Switches">
                <button type="button" class="btn sm" id="simMgmtGwBtn">Setzen</button>
              </div>
              <p class="sim-ll-hint">Ein Layer-2-Switch routet nicht. Das Gateway braucht er nur, damit Antworten seiner Management-Adresse in fremde Netze zurückfinden.</p>` : ''}
            </div>
          </details>
        `;
      }
    }

    const ifRows = !isSwitch
      ? dev.interfaces.map((iface) => {
          const conn = peerByIface.get(iface.id);
          const isSub = Boolean(iface.parentId);
          const badges = [];
          if (isSub && iface.vlanId) badges.push(vlanPillHtml(iface.vlanId, 'ROAS'));
          if (iface.dhcp) badges.push('<span class="sim-tag-mini tag-dhcp">DHCP</span>');
          if (iface.slaac) badges.push('<span class="sim-tag-mini tag-v6">SLAAC</span>');
          if (iface.aclIn) badges.push(`<span class="sim-tag-mini tag-acl">In:${esc(iface.aclIn)}</span>`);
          if (iface.aclOut) badges.push(`<span class="sim-tag-mini tag-acl">Out:${esc(iface.aclOut)}</span>`);
          return `
            <tr data-if="${esc(iface.id)}">
              <td>
                <b>${esc(iface.name)}</b>
                ${badges.length ? `<div class="sim-if-badges">${badges.join('')}</div>` : ''}
                <div style="font-size:11px;color:var(--muted)">${esc(iface.mac)}</div>
                ${isSub
                  ? `<div style="font-size:11px;color:var(--ink-2)">über ${esc(iface.parentId)}</div>`
                  : conn
                    ? `<div style="font-size:11px;color:var(--ink-2)">↔ ${esc(conn.peerName)}</div>`
                    : '<div style="font-size:11px;color:var(--muted-2)">frei</div>'}
              </td>
              <td>
                ${meta.l3 || dev.type === 'ap'
                  ? `<div style="display:flex;flex-direction:column;gap:3px">
                       <input type="text" class="sim-input sim-if-ip" value="${esc(iface.ip || '')}" placeholder="IPv4 (z. B. 192.168.1.10)" aria-label="IPv4-Adresse für ${esc(iface.name)}">
                       <input type="text" class="sim-input sim-if-mask" value="${esc(iface.mask || '')}" placeholder="Maske (255.255.255.0)" aria-label="Subnetzmaske für ${esc(iface.name)}">
                     </div>
                     ${meta.l3 ? `
                       <div class="sim-if-extra">
                         <div style="display:flex;gap:3px;align-items:center">
                           <input type="text" class="sim-input sim-if-v6" value="${esc(iface.ipv6 || '')}" placeholder="IPv6 (z. B. 2001:db8:1::1/64)" aria-label="IPv6 für ${esc(iface.name)}">
                           <button type="button" class="btn sm sim-if-v6-save" style="padding:2px 5px;min-width:0;font-size:11px" title="IPv6 speichern">v6</button>
                         </div>
                         ${isRouter ? `<input type="text" class="sim-input sim-if-ra" value="${esc(iface.raPrefix || '')}" placeholder="RA-Präfix (z. B. 2001:db8:1::/64)" aria-label="RA-Präfix für ${esc(iface.name)}">` : ''}
                         ${(iface.ipv6LinkLocal || (iface.mac ? macToLinkLocal(iface.mac) : '')) ? `<div class="sim-ll-hint">LL: ${esc(iface.ipv6LinkLocal || macToLinkLocal(iface.mac))}</div>` : ''}
                       </div>
                     ` : ''}`
                  : '<span style="color:var(--muted);font-size:11px">Layer 1</span>'}
              </td>
              <td style="text-align:right;white-space:nowrap;vertical-align:top">
                <button type="button" class="sim-toggle ${iface.up ? 'up' : 'down'} sim-if-up" title="Interface ein-/ausschalten">${iface.up ? 'Up' : 'Down'}</button>
                ${meta.l3 || dev.type === 'ap'
                  ? `<div><button type="button" class="btn sm sim-if-save" style="margin-top:4px;padding:2px 6px;min-width:0;font-size:11px">OK</button></div>`
                  : ''}
                ${isSub
                  ? `<div><button type="button" class="btn sm danger sim-del-logif" data-logif="${esc(iface.id)}" style="margin-top:4px;padding:1px 6px;min-width:0;font-size:11px" title="Subinterface entfernen">✕</button></div>`
                  : ''}
              </td>
            </tr>
          `;
        }).join('')
      : '';

    // ROAS Subinterface-Erstellung für Router & Firewalls
    let roasAccHtml = '';
    if (dev.type === 'router' || dev.type === 'firewall') {
      const physParents = dev.interfaces.filter((i) => !i.parentId && !i.isSvi);
      const subCount = dev.interfaces.filter((i) => i.parentId).length;
      roasAccHtml = `
        <details class="sim-acc" data-acc="roas"${accOpen('roas')}>
          <summary>
            <span class="sim-acc-title">Subinterfaces (ROAS · 802.1Q)</span>
            <span class="sim-acc-badge${subCount ? ' on' : ''}">${subCount}</span>
          </summary>
          <div class="sim-acc-body">
            <div id="simRoasErr" class="sim-inline-err"></div>
            <div class="sim-grid-2">
              <select class="sim-select" id="simRoasParent" aria-label="Eltern-Port">
                ${physParents.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}
              </select>
              <input type="number" min="1" max="4094" class="sim-input" id="simRoasVlan" placeholder="VLAN-ID (z. B. 10)" aria-label="VLAN-ID">
            </div>
            <div class="sim-grid-2">
              <input type="text" class="sim-input" id="simRoasIp" placeholder="IPv4 (z. B. 10.10.0.1)" aria-label="Subinterface IPv4">
              <input type="text" class="sim-input" id="simRoasMask" value="255.255.255.0" placeholder="Maske" aria-label="Subinterface Maske">
            </div>
            <button type="button" class="btn sm" id="simAddSubifBtn">+ Subinterface anlegen</button>
          </div>
        </details>
      `;
    }

    // Host Auto-Konfiguration (DHCP-Client, SLAAC, DNS-Server)
    let hostNetHtml = '';
    if (isHost) {
      hostNetHtml = `
        <div class="sim-section">
          <div class="sim-sec-h">
            <span>Auto-Konfiguration &amp; DNS</span>
            <span id="simHostNetErr" class="sim-inline-err"></span>
          </div>
          <div class="sim-form-row">
            <button type="button" class="btn sm" id="simReqDhcpBtn" title="DHCP-Adresse per DORA anfordern">DHCP-Client (DORA)</button>
            <button type="button" class="btn sm" id="simReqSlaacBtn" title="IPv6-Adresse per Router Solicitation (SLAAC) anfordern">SLAAC (IPv6)</button>
          </div>
          <div class="sim-form-row">
            <label for="simDnsSrvInput">DNS-Server</label>
            <input type="text" class="sim-input" id="simDnsSrvInput" value="${esc(dev.dnsServer || '')}" placeholder="z. B. 8.8.8.8">
            <button type="button" class="btn sm" id="simDnsSrvSave">OK</button>
          </div>
        </div>
      `;
    }

    // Statische IPv4-Routen
    const routes = dev.routes || [];
    const routeRows = routes.length
      ? routes.map((r, idx) => `
          <tr>
            <td><code>${esc(r.dst)}</code></td>
            <td><code>${esc(r.mask)}</code></td>
            <td><code>${esc(r.nextHop || r.iface || '—')}</code></td>
            <td style="text-align:right"><button type="button" class="btn sm danger sim-del-route" data-ridx="${idx}" style="padding:1px 6px;min-width:0;font-size:11px" aria-label="Route löschen">✕</button></td>
          </tr>
        `).join('')
      : '<tr><td colspan="4" style="color:var(--muted);text-align:center">Keine statischen Routen eingetragen.</td></tr>';

    // Statische IPv6-Routen Akkordeon (alle L3-Geräte)
    let ipv6RoutesAccHtml = '';
    if (meta.l3) {
      const routes6 = dev.routes6 || [];
      const r6Rows = routes6.length
        ? routes6.map((r, idx) => `
            <tr>
              <td><code>${esc(r.dst)}</code></td>
              <td><code>${esc(r.nextHop || r.iface || '—')}</code></td>
              <td style="text-align:right"><button type="button" class="btn sm danger sim-del-route6" data-r6idx="${idx}" style="padding:1px 6px;min-width:0;font-size:11px" aria-label="IPv6-Route löschen">✕</button></td>
            </tr>
          `).join('')
        : '<tr><td colspan="3" style="color:var(--muted);text-align:center">Keine statischen IPv6-Routen.</td></tr>';

      ipv6RoutesAccHtml = `
        <details class="sim-acc" data-acc="ipv6-routes"${accOpen('ipv6-routes')}>
          <summary>
            <span class="sim-acc-title">IPv6-Routen (statisch)</span>
            <span class="sim-acc-badge${routes6.length ? ' on' : ''}">${routes6.length}</span>
          </summary>
          <div class="sim-acc-body">
            <div id="simRoute6Err" class="sim-inline-err"></div>
            <table class="sim-route-table">
              <thead><tr><th>Ziel-Präfix</th><th>Next Hop</th><th></th></tr></thead>
              <tbody>${r6Rows}</tbody>
            </table>
            <div class="sim-form-row" style="gap:5px">
              <input type="text" class="sim-input" id="simRt6Dst" placeholder="::/0 oder 2001:db8:2::/64" aria-label="IPv6-Zielpräfix">
              <input type="text" class="sim-input" id="simRt6Gw" placeholder="Next Hop (z. B. fe80::1)" aria-label="IPv6 Next Hop">
              <button type="button" class="btn sm" id="simAddRoute6Btn">+</button>
            </div>
          </div>
        </details>
      `;
    }

    // OSPF Akkordeon (Router, L3-Switch, Firewall)
    let ospfAccHtml = '';
    if (isRouter) {
      const ospf = dev.ospf || { enabled: false, routerId: '', networks: [] };
      const ospfNets = ospf.networks || [];
      const ospfNetRows = ospfNets.length
        ? ospfNets.map((n, idx) => `
            <div class="sim-acl-rule">
              <code>${esc(n.network)} / ${esc(n.mask)}</code>
              <span class="sim-tag-mini">Area ${esc(n.area ?? 0)}</span>
              <button type="button" class="btn sm danger sim-del-ospf-net" data-nidx="${idx}" style="padding:1px 5px;min-width:0;font-size:11px" title="Netz entfernen">✕</button>
            </div>
          `).join('')
        : '<div style="font-size:11px;color:var(--muted)">Noch keine OSPF-Netze angekündigt.</div>';

      ospfAccHtml = `
        <details class="sim-acc" data-acc="ospf"${accOpen('ospf')}>
          <summary>
            <span class="sim-acc-title">OSPF (Area 0)</span>
            <span class="sim-acc-badge${ospf.enabled ? ' on' : ''}">${ospf.enabled ? `Aktiv · ${ospfNets.length}` : 'Aus'}</span>
          </summary>
          <div class="sim-acc-body">
            <div id="simOspfErr" class="sim-inline-err"></div>
            <div class="sim-form-row">
              <label for="simOspfToggle">OSPF-Prozess</label>
              <button type="button" class="sim-toggle ${ospf.enabled ? 'up' : 'down'}" id="simOspfToggle">${ospf.enabled ? 'Aktiv' : 'Aus'}</button>
            </div>
            <div class="sim-form-row">
              <label for="simOspfRid">Router-ID</label>
              <input type="text" class="sim-input" id="simOspfRid" value="${esc(ospf.routerId || '')}" placeholder="auto (höchste IPv4)">
              <button type="button" class="btn sm" id="simOspfRidSave">OK</button>
            </div>
            <div style="display:flex;flex-direction:column;gap:4px">${ospfNetRows}</div>
            <div class="sim-grid-3">
              <input type="text" class="sim-input" id="simOspfNet" placeholder="10.0.1.0" aria-label="OSPF Netzwerk">
              <input type="text" class="sim-input" id="simOspfMask" value="255.255.255.0" placeholder="Maske" aria-label="OSPF Maske">
              <input type="number" min="0" max="65535" class="sim-input" id="simOspfArea" value="0" placeholder="Area" aria-label="OSPF Area">
            </div>
            <button type="button" class="btn sm" id="simAddOspfNetBtn">+ Netz ankündigen</button>
          </div>
        </details>
      `;
    }

    // NAT / PAT Akkordeon (Router, L3-Switch, Firewall)
    let natAccHtml = '';
    if (isRouter) {
      const nat = dev.nat || { enabled: false, insideIfaces: [], outsideIface: '', mode: 'pat' };
      const insideSet = new Set(nat.insideIfaces || []);
      natAccHtml = `
        <details class="sim-acc" data-acc="nat"${accOpen('nat')}>
          <summary>
            <span class="sim-acc-title">NAT / PAT (Masquerade)</span>
            <span class="sim-acc-badge${nat.enabled ? ' on' : ''}">${nat.enabled ? 'PAT Aktiv' : 'Aus'}</span>
          </summary>
          <div class="sim-acc-body">
            <div id="simNatErr" class="sim-inline-err"></div>
            <div class="sim-form-row">
              <label for="simNatToggle">NAT/PAT</label>
              <button type="button" class="sim-toggle ${nat.enabled ? 'up' : 'down'}" id="simNatToggle">${nat.enabled ? 'Aktiv' : 'Aus'}</button>
            </div>
            <div style="font-size:11px;font-weight:700;color:var(--ink-2)">Inside-Interfaces (LAN):</div>
            <div class="sim-chk-list">
              ${dev.interfaces.map((iface) => `
                <label class="sim-chk-chip">
                  <input type="checkbox" class="sim-nat-in-chk" value="${esc(iface.id)}"${insideSet.has(iface.id) ? ' checked' : ''}>
                  <span>${esc(iface.name)}</span>
                </label>
              `).join('')}
            </div>
            <div class="sim-form-row">
              <label for="simNatOut">Outside (WAN)</label>
              <select class="sim-select" id="simNatOut">
                <option value="">— wählen —</option>
                ${dev.interfaces.map((iface) => `<option value="${esc(iface.id)}"${nat.outsideIface === iface.id ? ' selected' : ''}>${esc(iface.name)}${iface.ip ? ` (${esc(iface.ip)})` : ''}</option>`).join('')}
              </select>
            </div>
            <button type="button" class="btn sm" id="simNatSaveBtn">NAT-Konfig übernehmen</button>
          </div>
        </details>
      `;
    }

    // ACL / Firewall-Regeln Akkordeon (Router, L3-Switch, Firewall)
    let aclAccHtml = '';
    if (isRouter) {
      const aclsWithHits = sim.getAclsWithHits?.(dev.id) || (dev.acls || []).map((a) => ({
        name: a.name,
        rules: (a.rules || []).map((r, i) => ({ ...r, ruleNumber: i + 1, hits: 0 })),
        implicitDenyHits: 0,
        boundInterfaces: [],
      }));
      const aclNames = aclsWithHits.map((a) => a.name);

      const aclCardsHtml = aclsWithHits.length
        ? aclsWithHits.map((acl) => `
            <div class="sim-acl-card">
              <div class="sim-acl-head">
                <span>${esc(acl.name)} (${acl.rules.length})</span>
                <button type="button" class="btn sm danger sim-del-acl" data-acl="${esc(acl.name)}" style="padding:1px 6px;min-width:0;font-size:11px">ACL löschen</button>
              </div>
              ${acl.rules.map((r, rIdx) => `
                <div class="sim-acl-rule">
                  <span class="sim-tag-mini ${r.action === 'permit' ? 'tag-permit' : 'tag-deny'}">${esc(r.action)}</span>
                  <code>${esc(r.protocol)} ${esc(r.src)} → ${esc(r.dst)}${r.dstPort ? ` :${esc(r.dstPort)}` : ''}</code>
                  <span class="sim-hit-pill${r.hits ? '' : ' zero'}" title="Treffer">${esc(r.hits ?? 0)}</span>
                  <button type="button" class="btn sm danger sim-del-acl-rule" data-acl="${esc(acl.name)}" data-ridx="${rIdx}" style="padding:0 5px;min-width:0;font-size:11px" title="Regel entfernen">✕</button>
                </div>
              `).join('')}
              ${acl.implicitDenyHits ? `<div style="font-size:11px;color:var(--rust)">Implizites <code>deny any any</code>: ${esc(acl.implicitDenyHits)} Treffer</div>` : ''}
            </div>
          `).join('')
        : '<div style="font-size:11px;color:var(--muted)">Noch keine ACLs definiert.</div>';

      const bindRows = dev.interfaces.map((iface) => `
        <tr data-acl-if="${esc(iface.id)}">
          <td><b>${esc(iface.name)}</b></td>
          <td>
            <select class="sim-select sim-acl-bind" data-dir="in" aria-label="ACL-In für ${esc(iface.name)}" style="padding:2px 4px;font-size:11px">
              <option value="">—</option>
              ${aclNames.map((n) => `<option value="${esc(n)}"${iface.aclIn === n ? ' selected' : ''}>${esc(n)}</option>`).join('')}
            </select>
          </td>
          <td>
            <select class="sim-select sim-acl-bind" data-dir="out" aria-label="ACL-Out für ${esc(iface.name)}" style="padding:2px 4px;font-size:11px">
              <option value="">—</option>
              ${aclNames.map((n) => `<option value="${esc(n)}"${iface.aclOut === n ? ' selected' : ''}>${esc(n)}</option>`).join('')}
            </select>
          </td>
        </tr>
      `).join('');

      aclAccHtml = `
        <details class="sim-acc" data-acc="acl"${accOpen('acl')}>
          <summary>
            <span class="sim-acc-title">ACL / Firewall-Regeln</span>
            <span class="sim-acc-badge${aclsWithHits.length ? ' on' : ''}">${aclsWithHits.length}</span>
          </summary>
          <div class="sim-acc-body">
            <div id="simAclErr" class="sim-inline-err"></div>
            ${aclCardsHtml}
            <div style="font-size:11px;font-weight:800;color:var(--muted);text-transform:uppercase;margin-top:2px">Regel hinzufügen</div>
            <div class="sim-grid-3">
              <input type="text" class="sim-input" id="simAclName" list="simAclNameList" value="${esc(aclNames[0] || '')}" placeholder="ACL-Name" aria-label="ACL-Name">
              <datalist id="simAclNameList">${aclNames.map((n) => `<option value="${esc(n)}"></option>`).join('')}</datalist>
              <select class="sim-select" id="simAclAction" aria-label="Aktion">
                <option value="permit">permit</option>
                <option value="deny">deny</option>
              </select>
              <select class="sim-select" id="simAclProto" aria-label="Protokoll">
                <option value="any">any</option>
                <option value="ip">ip</option>
                <option value="icmp">icmp</option>
                <option value="tcp">tcp</option>
                <option value="udp">udp</option>
                <option value="ipv6">ipv6</option>
              </select>
            </div>
            <div class="sim-grid-3">
              <input type="text" class="sim-input" id="simAclSrc" value="any" placeholder="Quelle (any/CIDR)" aria-label="Quelle">
              <input type="text" class="sim-input" id="simAclDst" value="any" placeholder="Ziel (any/CIDR)" aria-label="Ziel">
              <input type="number" min="1" max="65535" class="sim-input" id="simAclPort" placeholder="Port (opt.)" aria-label="Ziel-Port">
            </div>
            <button type="button" class="btn sm" id="simAddAclRuleBtn">+ Regel anfügen</button>
            ${aclNames.length ? `
              <div style="font-size:11px;font-weight:800;color:var(--muted);text-transform:uppercase;margin-top:4px">Interface-Bindung</div>
              <table class="sim-mini-table">
                <thead><tr><th>Port</th><th>ACL-In</th><th>ACL-Out</th></tr></thead>
                <tbody>${bindRows}</tbody>
              </table>
            ` : ''}
          </div>
        </details>
      `;
    }

    // DHCP-Pools Akkordeon (Router, L3-Switch, Firewall, Server)
    let dhcpAccHtml = '';
    if (isRouter || dev.type === 'server') {
      const pools = dev.dhcpPools || [];
      const poolCards = pools.length
        ? pools.map((p) => `
            <div class="sim-pool-card">
              <div class="sim-pool-head">
                <span>${esc(p.name)}</span>
                <button type="button" class="btn sm danger sim-del-pool" data-pool="${esc(p.name)}" style="padding:1px 6px;min-width:0;font-size:11px" title="Pool löschen">✕</button>
              </div>
              <div style="font-size:11px;color:var(--ink-2)">
                Netz: <code>${esc(p.network)}/${esc(p.mask)}</code><br>
                Bereich: <code>${esc(p.rangeStart)} – ${esc(p.rangeEnd)}</code>
                ${p.gateway ? `<br>GW: <code>${esc(p.gateway)}</code>` : ''}${p.dns ? ` · DNS: <code>${esc(p.dns)}</code>` : ''}
              </div>
            </div>
          `).join('')
        : '<div style="font-size:11px;color:var(--muted)">Keine DHCP-Pools eingerichtet.</div>';

      dhcpAccHtml = `
        <details class="sim-acc" data-acc="dhcp"${accOpen('dhcp')}>
          <summary>
            <span class="sim-acc-title">DHCP-Pools</span>
            <span class="sim-acc-badge${pools.length ? ' on' : ''}">${pools.length}</span>
          </summary>
          <div class="sim-acc-body">
            <div id="simDhcpErr" class="sim-inline-err"></div>
            ${poolCards}
            <div class="sim-grid-2">
              <input type="text" class="sim-input" id="simPoolName" placeholder="Pool-Name (z. B. LAN)" aria-label="DHCP Pool-Name">
              <input type="text" class="sim-input" id="simPoolMask" value="255.255.255.0" placeholder="Maske" aria-label="DHCP Maske">
            </div>
            <div class="sim-grid-3">
              <input type="text" class="sim-input" id="simPoolNet" placeholder="Netz (192.168.10.0)" aria-label="DHCP Netz">
              <input type="text" class="sim-input" id="simPoolStart" placeholder="Start-IP" aria-label="DHCP Start-IP">
              <input type="text" class="sim-input" id="simPoolEnd" placeholder="End-IP" aria-label="DHCP End-IP">
            </div>
            <div class="sim-grid-2">
              <input type="text" class="sim-input" id="simPoolGw" placeholder="Gateway (opt.)" aria-label="DHCP Gateway">
              <input type="text" class="sim-input" id="simPoolDns" placeholder="DNS-Server (opt.)" aria-label="DHCP DNS">
            </div>
            <button type="button" class="btn sm" id="simAddPoolBtn">+ DHCP-Pool speichern</button>
          </div>
        </details>
      `;
    }

    // DNS-Einträge Akkordeon (Server, Router, L3-Switch, Firewall)
    let dnsAccHtml = '';
    if (dev.type === 'server' || isRouter) {
      const records = dev.dnsRecords || [];
      const dnsRows = records.length
        ? records.map((rec) => `
            <tr>
              <td><span class="sim-tag-mini">${esc(rec.type)}</span></td>
              <td><code>${esc(rec.name)}</code></td>
              <td><code>${esc(rec.value)}</code></td>
              <td style="text-align:right"><button type="button" class="btn sm danger sim-del-dns" data-dns-name="${esc(rec.name)}" data-dns-type="${esc(rec.type)}" style="padding:1px 5px;min-width:0;font-size:11px" title="Eintrag löschen">✕</button></td>
            </tr>
          `).join('')
        : '<tr><td colspan="4" style="color:var(--muted);text-align:center">Keine DNS-Einträge vorhanden.</td></tr>';

      dnsAccHtml = `
        <details class="sim-acc" data-acc="dns"${accOpen('dns')}>
          <summary>
            <span class="sim-acc-title">DNS-Einträge</span>
            <span class="sim-acc-badge${records.length ? ' on' : ''}">${records.length}</span>
          </summary>
          <div class="sim-acc-body">
            <div id="simDnsErr" class="sim-inline-err"></div>
            <table class="sim-mini-table">
              <thead><tr><th>Typ</th><th>Name</th><th>Wert</th><th></th></tr></thead>
              <tbody>${dnsRows}</tbody>
            </table>
            <div class="sim-grid-3">
              <select class="sim-select" id="simDnsType" aria-label="DNS-Typ">
                <option value="A">A</option>
                <option value="AAAA">AAAA</option>
                <option value="CNAME">CNAME</option>
              </select>
              <input type="text" class="sim-input" id="simDnsName" placeholder="web.schule.local" aria-label="DNS-Name">
              <input type="text" class="sim-input" id="simDnsVal" placeholder="IP oder Alias" aria-label="DNS-Wert">
            </div>
            <button type="button" class="btn sm" id="simAddDnsBtn">+ DNS-Eintrag</button>
          </div>
        </details>
      `;
    }

    const consoleTarget = resolveConsoleTarget(dev.id);

    box.innerHTML = `
      <div class="sim-section">
        <div class="sim-sec-h">
          <span style="display:inline-flex;align-items:center;gap:6px">${deviceIconSvg(dev.type, 18)} ${esc(meta.label)}</span>
          <button type="button" class="btn sm" id="simOpenConsoleBtn" style="padding:2px 8px;min-width:0;font-size:11px">Konsole →</button>
        </div>
        <div class="sim-form-row">
          <label for="simDevName">Hostname</label>
          <input type="text" class="sim-input" id="simDevName" value="${esc(dev.name)}">
          <button type="button" class="btn sm" id="simDevNameSave">OK</button>
        </div>
        ${!meta.host && dev.type !== 'hub' ? `
          <div class="sim-form-row">
            <label for="simDialectPick">CLI-Dialekt</label>
            <select class="sim-select" id="simDialectPick">
              <option value="standard"${dialect === 'standard' ? ' selected' : ''}>Standard (Neutral)</option>
              <option value="classic-cli"${dialect === 'classic-cli' ? ' selected' : ''}>Classic CLI</option>
            </select>
          </div>
        ` : ''}
      </div>

      ${consoleTarget ? `
        <div class="sim-console-banner">
          <span>RS-232 Konsole verbunden</span>
          <button type="button" class="btn sm go" id="simOpenSerialBtn">Serielle Konsole → ${esc(consoleTarget.name)}</button>
        </div>
      ` : ''}

      ${showQuickTools ? `
        <div class="sim-quick-tools sim-quick-box">
          <div class="sim-sec-h"><span>Schnelltests (Ping · DNS · TCP)</span><span id="simQuickErr" class="sim-inline-err"></span></div>
          <div class="sim-form-row" style="gap:5px">
            <input type="text" class="sim-input" id="simPingTarget" list="simTargetIps" value="${esc(defaultDst)}" placeholder="IPv4, IPv6 oder Hostname…">
            <input type="number" min="1" max="65535" class="sim-input" id="simTcpPort" value="80" title="Ziel-Port für HTTP/TCP-Test" aria-label="TCP-Port" style="max-width:64px;flex:0 0 64px">
            <datalist id="simTargetIps">
              ${peerTargets.map((t) => `<option value="${esc(t.ip)}">${esc(t.label)}</option>`).join('')}
            </datalist>
          </div>
          <div class="sim-form-row" style="gap:5px">
            <button type="button" class="btn sm go" id="simRunPing">Ping (4×)</button>
            <button type="button" class="btn sm" id="simRunTrace">Traceroute</button>
            <button type="button" class="btn sm" id="simRunDns">DNS-Abfrage</button>
            <button type="button" class="btn sm" id="simRunTcp">HTTP/TCP</button>
          </div>
        </div>
      ` : ''}

      ${hostNetHtml}

      ${isSwitch ? stpSectionHtml + vlanSectionHtml + switchportSectionHtml + sviSectionHtml : `
        <div class="sim-section">
          <div class="sim-sec-h"><span>Schnittstellen (${dev.interfaces.length})</span><span id="simIfErr" class="sim-inline-err"></span></div>
          <table class="sim-if-table">
            <thead><tr><th>Port</th><th>IPv4 / IPv6</th><th style="text-align:right">Status</th></tr></thead>
            <tbody>${ifRows}</tbody>
          </table>
        </div>
        ${roasAccHtml}
      `}

      ${meta.l3 ? `
        <div class="sim-section">
          <div class="sim-sec-h"><span>Statische Routen (${routes.length})</span><span id="simRouteErr" class="sim-inline-err"></span></div>
          <table class="sim-route-table">
            <thead><tr><th>Zielnetz</th><th>Maske</th><th>Next Hop</th><th></th></tr></thead>
            <tbody>${routeRows}</tbody>
          </table>
          <div class="sim-form-row" style="gap:5px">
            <input type="text" class="sim-input" id="simRtDst" placeholder="0.0.0.0" aria-label="Zielnetz">
            <input type="text" class="sim-input" id="simRtMask" placeholder="0.0.0.0" aria-label="Subnetzmaske">
            <input type="text" class="sim-input" id="simRtGw" placeholder="Next Hop" aria-label="Next Hop">
            <button type="button" class="btn sm" id="simAddRouteBtn">+</button>
          </div>
        </div>
      ` : ''}

      ${ipv6RoutesAccHtml}
      ${ospfAccHtml}
      ${natAccHtml}
      ${aclAccHtml}
      ${dhcpAccHtml}
      ${dnsAccHtml}

      <div class="sim-danger-row">
        <button type="button" class="btn sm danger" id="simDelDevice">Gerät entfernen</button>
      </div>
    `;

    // Akkordeon-Zustand merken
    box.querySelectorAll('details.sim-acc[data-acc]').forEach((dEl) => {
      dEl.addEventListener('toggle', () => {
        const key = dEl.dataset.acc;
        if (dEl.open) openAccIds.add(key);
        else openAccIds.delete(key);
      });
    });

    // Konsole direkt öffnen (und ggf. serielle RS-232 Konsole zum Zielgerät)
    $('#simOpenConsoleBtn', box).onclick = () => {
      serialSession = null;
      setActiveTab('console');
    };
    const serialBtn = $('#simOpenSerialBtn', box);
    if (serialBtn && consoleTarget) {
      serialBtn.onclick = () => {
        serialSession = { sourceDeviceId: dev.id, targetDeviceId: consoleTarget.id };
        setActiveTab('console');
      };
    }

    // Hostname ändern
    const saveName = () => {
      const nextName = $('#simDevName', box).value.trim();
      if (!nextName || nextName === dev.name) return;
      pushUndo();
      sim.updateDevice(dev.id, { name: nextName.slice(0, 24) });
      afterTopologyChange({ refit: false });
    };
    $('#simDevNameSave', box).onclick = saveName;
    $('#simDevName', box).addEventListener('keydown', (e) => {
      if (e.key === 'Enter') saveName();
    });

    // CLI-Dialekt umschalten
    const dialSel = $('#simDialectPick', box);
    if (dialSel) {
      dialSel.onchange = () => {
        const nextDialect = dialSel.value === 'classic-cli' ? 'classic-cli' : 'standard';
        const nextTopo = clone(sim.getTopology());
        nextTopo.settings = { ...(nextTopo.settings || {}), dialect: nextDialect };
        store.prefs.dialect = nextDialect;
        writeStore(store);
        applyTopologySnapshot(nextTopo, { refit: false });
        setCanvasHint(`CLI-Dialekt auf „${nextDialect === 'classic-cli' ? 'Classic CLI' : 'Standard (Neutral)'}“ umgestellt.`, 2200);
      };
    }

    // Schnelltests: Ping (IPv4/IPv6/Hostname), Traceroute, DNS-Abfrage, HTTP/TCP
    const quickErr = $('#simQuickErr', box);
    const triggerProbe = (kind) => {
      const dst = $('#simPingTarget', box)?.value.trim();
      if (!dst) {
        if (quickErr) quickErr.textContent = 'Ziel eingeben.';
        setCanvasHint('Bitte eine Ziel-IPv4, IPv6 oder einen Hostnamen eingeben.', 2600);
        return;
      }
      if (quickErr) quickErr.textContent = '';
      let res;
      let label = '';
      if (kind === 'ping') {
        res = sim.ping(dev.id, dst, { count: 4 });
        label = `Ping nach ${dst}`;
      } else if (kind === 'trace') {
        res = sim.traceroute(dev.id, dst);
        label = `Traceroute nach ${dst}`;
      } else if (kind === 'dns') {
        if (!sim.dnsLookup) {
          if (quickErr) quickErr.textContent = 'DNS-Abfrage nicht verfügbar.';
          return;
        }
        res = sim.dnsLookup(dev.id, dst);
        label = `DNS-Abfrage für ${dst}`;
      } else if (kind === 'tcp') {
        if (!sim.testTcp) {
          if (quickErr) quickErr.textContent = 'TCP-Test nicht verfügbar.';
          return;
        }
        const port = Number($('#simTcpPort', box)?.value) || 80;
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
          if (quickErr) quickErr.textContent = 'Port 1–65535 angeben.';
          return;
        }
        res = sim.testTcp(dev.id, dst, port);
        label = `TCP-Test ${dst}:${port}`;
      }
      if (res && res.ok === false) {
        const msg = res.error || 'Test konnte nicht gestartet werden.';
        if (quickErr) quickErr.textContent = msg;
        setCanvasHint(msg, 3200);
        return;
      }
      startSimActivity(
        `${label} von ${dev.name} läuft…`,
        `${label} gestartet — klicke „Schritt“ oder drücke [.]`,
      );
    };
    $('#simRunPing', box)?.addEventListener('click', () => triggerProbe('ping'));
    $('#simRunTrace', box)?.addEventListener('click', () => triggerProbe('trace'));
    $('#simRunDns', box)?.addEventListener('click', () => triggerProbe('dns'));
    $('#simRunTcp', box)?.addEventListener('click', () => triggerProbe('tcp'));
    $('#simPingTarget', box)?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') triggerProbe('ping');
    });

    // Host Auto-Konfig (DHCP, SLAAC, DNS-Server)
    if (isHost) {
      const hostErr = $('#simHostNetErr', box);
      $('#simReqDhcpBtn', box)?.addEventListener('click', () => {
        if (!sim.requestDhcp) {
          if (hostErr) hostErr.textContent = 'DHCP-Client nicht verfügbar.';
          return;
        }
        const res = sim.requestDhcp(dev.id);
        if (res && res.ok === false) {
          if (hostErr) hostErr.textContent = res.error || 'DHCP-Anfrage fehlgeschlagen.';
          return;
        }
        if (hostErr) hostErr.textContent = '';
        startSimActivity(
          `DHCP-DORA von ${dev.name} gestartet…`,
          `DHCP-Discover von ${dev.name} bereit — klicke „Schritt“ oder drücke [.]`,
        );
      });

      $('#simReqSlaacBtn', box)?.addEventListener('click', () => {
        if (!sim.triggerSlaac) {
          if (hostErr) hostErr.textContent = 'SLAAC nicht verfügbar.';
          return;
        }
        const res = sim.triggerSlaac(dev.id);
        if (res && res.ok === false) {
          if (hostErr) hostErr.textContent = res.error || 'SLAAC fehlgeschlagen.';
          return;
        }
        if (hostErr) hostErr.textContent = '';
        startSimActivity(
          `SLAAC (Router Solicitation) von ${dev.name} gestartet…`,
          `SLAAC-Anfrage von ${dev.name} bereit — klicke „Schritt“ oder drücke [.]`,
        );
      });

      const saveDnsSrv = () => {
        const val = $('#simDnsSrvInput', box)?.value.trim() || '';
        if (val && !isValidIpv4(val)) {
          if (hostErr) hostErr.textContent = 'Ungültige DNS-Server-IPv4.';
          return;
        }
        const snapBefore = clone(sim.getTopology());
        const res = sim.setDnsServer
          ? sim.setDnsServer(dev.id, val || null)
          : { ok: false, error: 'DNS-Server-Einstellung nicht verfügbar.' };
        if (res && res.ok === false) {
          if (hostErr) hostErr.textContent = res.error || 'DNS-Server konnte nicht gespeichert werden.';
          return;
        }
        if (hostErr) hostErr.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      };
      $('#simDnsSrvSave', box)?.addEventListener('click', saveDnsSrv);
      $('#simDnsSrvInput', box)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveDnsSrv(); });
    }

    // Hilfsfunktion: IPv6 auf einem Interface speichern
    const bindIpv6Controls = (containerEl, ifaceId, errEl) => {
      const saveV6 = () => {
        const ipv6Val = containerEl.querySelector('.sim-if-v6')?.value.trim() || '';
        const raEl = containerEl.querySelector('.sim-if-ra');
        const patch = { ipv6: ipv6Val || null };
        if (raEl) patch.raPrefix = raEl.value.trim() || null;
        const snapBefore = clone(sim.getTopology());
        const res = sim.configureIpv6
          ? sim.configureIpv6(dev.id, ifaceId, patch)
          : { ok: false, error: 'IPv6-Konfiguration wird von dieser Engine-Version nicht unterstützt.' };
        if (res && res.ok === false) {
          if (errEl) errEl.textContent = res.error || 'Ungültige IPv6-Angabe.';
          return;
        }
        if (errEl) errEl.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      };
      containerEl.querySelector('.sim-if-v6-save')?.addEventListener('click', saveV6);
      containerEl.querySelector('.sim-if-v6')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveV6(); });
      containerEl.querySelector('.sim-if-ra')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveV6(); });
    };

    // Logisches Interface (ROAS-Subinterface oder SVI) entfernen
    box.querySelectorAll('.sim-del-logif').forEach((btn) => {
      btn.addEventListener('click', () => {
        const targetIfId = btn.dataset.logif;
        const snapBefore = clone(sim.getTopology());
        const res = sim.removeLogicalInterface
          ? sim.removeLogicalInterface(dev.id, targetIfId)
          : { ok: false, error: 'Entfernen logischer Interfaces nicht verfügbar.' };
        if (res && res.ok === false) {
          setCanvasHint(res.error || 'Interface konnte nicht entfernt werden.', 3000);
          return;
        }
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      });
    });

    // Switch-Steuerungen (STP, VLAN-Datenbank, Switchports, SVIs)
    if (isSwitch) {
      const stpErr = $('#simStpErr', box);
      const applyStpPatch = (patch) => {
        const snapBefore = clone(sim.getTopology());
        const res = sim.setStpConfig
          ? sim.setStpConfig(dev.id, patch)
          : { ok: false, error: 'STP-Konfiguration wird von dieser Engine-Version nicht unterstützt.' };
        if (res && res.ok === false) {
          if (stpErr) stpErr.textContent = res.error || 'STP-Einstellung konnte nicht übernommen werden.';
          return false;
        }
        if (stpErr) stpErr.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
        return true;
      };

      $('#simStpToggle', box)?.addEventListener('click', () => {
        applyStpPatch({ enabled: !stpEnabled });
      });

      $('#simStpPriority', box)?.addEventListener('change', (e) => {
        const prio = Number(e.target.value);
        if (!applyStpPatch({ priority: prio })) {
          e.target.value = String(stpPriority);
        }
      });

      // VLAN hinzufügen / löschen
      const vlanErr = $('#simVlanErr', box);
      const addVlan = () => {
        const idRaw = $('#simVlanId', box).value.trim();
        const nameRaw = $('#simVlanName', box).value.trim();
        const id = Number(idRaw);
        if (!idRaw || !Number.isInteger(id) || id < 2 || id > 4094) {
          if (vlanErr) vlanErr.textContent = 'VLAN-ID muss zwischen 2 und 4094 liegen.';
          return;
        }
        const vName = nameRaw || `VLAN${String(id).padStart(4, '0')}`;
        const snapBefore = clone(sim.getTopology());
        const res = sim.setVlan
          ? sim.setVlan(dev.id, id, vName)
          : { ok: false, error: 'VLAN-Verwaltung wird von dieser Engine-Version nicht unterstützt.' };
        if (res && res.ok === false) {
          if (vlanErr) vlanErr.textContent = res.error || 'VLAN konnte nicht angelegt werden.';
          return;
        }
        if (vlanErr) vlanErr.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      };
      $('#simAddVlanBtn', box)?.addEventListener('click', addVlan);
      $('#simVlanId', box)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') addVlan(); });
      $('#simVlanName', box)?.addEventListener('keydown', (e) => { if (e.key === 'Enter') addVlan(); });

      box.querySelectorAll('.sim-del-vlan').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = Number(btn.dataset.delVlan);
          const snapBefore = clone(sim.getTopology());
          const res = sim.deleteVlan
            ? sim.deleteVlan(dev.id, id)
            : { ok: false, error: 'VLAN konnte nicht gelöscht werden.' };
          if (res && res.ok === false) {
            if (vlanErr) vlanErr.textContent = res.error || 'VLAN konnte nicht gelöscht werden.';
            return;
          }
          if (vlanErr) vlanErr.textContent = '';
          commitUndoSnapshot(snapBefore);
          afterTopologyChange({ refit: false });
        });
      });

      // Switchports & SVIs bearbeiten
      const ifErr = $('#simIfErr', box);
      const sviErr = $('#simSviErr', box);
      const applySwitchport = (ifaceId, patch) => {
        const snapBefore = clone(sim.getTopology());
        const res = sim.configureSwitchport
          ? sim.configureSwitchport(dev.id, ifaceId, patch)
          : { ok: false, error: 'Switchport-Konfiguration wird von dieser Engine-Version nicht unterstützt.' };
        if (res && res.ok === false) {
          if (ifErr) ifErr.textContent = res.error || 'Switchport-Änderung fehlgeschlagen.';
          return false;
        }
        if (ifErr) ifErr.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
        return true;
      };

      box.querySelectorAll('.sim-swport-row[data-if]').forEach((row) => {
        const ifaceId = row.dataset.if;
        const iface = dev.interfaces.find((i) => i.id === ifaceId);
        if (!iface) return;
        const errTarget = row.classList.contains('sim-svi-row') ? sviErr : ifErr;

        row.querySelector('.sim-if-up')?.addEventListener('click', () => {
          pushUndo();
          sim.configureInterface(dev.id, ifaceId, { up: !iface.up });
          afterTopologyChange({ refit: false });
        });

        row.querySelector('.sim-sp-mode')?.addEventListener('change', (e) => {
          const nextMode = e.target.value === 'trunk' ? 'trunk' : 'access';
          if (!applySwitchport(ifaceId, { switchportMode: nextMode })) {
            e.target.value = iface.switchportMode === 'trunk' ? 'trunk' : 'access';
          }
        });

        row.querySelector('.sim-sp-vlan')?.addEventListener('change', (e) => {
          const nextVlan = Number(e.target.value);
          if (!applySwitchport(ifaceId, { accessVlan: nextVlan })) {
            e.target.value = String(iface.accessVlan ?? 1);
          }
        });

        row.querySelector('.sim-sp-native')?.addEventListener('change', (e) => {
          const nextNat = Number(e.target.value);
          if (!applySwitchport(ifaceId, { nativeVlan: nextNat })) {
            e.target.value = String(iface.nativeVlan ?? 1);
          }
        });

        const applyAllowed = () => {
          const inp = row.querySelector('.sim-sp-allowed');
          if (!inp) return;
          const parsed = parseAllowedVlans(inp.value);
          if (!parsed.ok) {
            if (ifErr) ifErr.textContent = parsed.error;
            return;
          }
          applySwitchport(ifaceId, { allowedVlans: parsed.value });
        };
        row.querySelector('.sim-sp-allowed-ok')?.addEventListener('click', applyAllowed);
        row.querySelector('.sim-sp-allowed')?.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') applyAllowed();
        });

        const lagGrpSel = row.querySelector('.sim-sp-lag-grp');
        const lagModeSel = row.querySelector('.sim-sp-lag-mode');
        lagGrpSel?.addEventListener('change', () => {
          const val = lagGrpSel.value;
          if (!val) {
            if (!applySwitchport(ifaceId, { channelGroup: null })) {
              lagGrpSel.value = iface.channelGroup ? String(iface.channelGroup) : '';
            }
          } else {
            const grp = Number(val);
            const mode = lagModeSel?.value || iface.channelMode || 'active';
            if (!applySwitchport(ifaceId, { channelGroup: grp, channelMode: mode })) {
              lagGrpSel.value = iface.channelGroup ? String(iface.channelGroup) : '';
            }
          }
        });

        lagModeSel?.addEventListener('change', () => {
          const grp = Number(lagGrpSel?.value || iface.channelGroup);
          if (!grp) return;
          if (!applySwitchport(ifaceId, { channelGroup: grp, channelMode: lagModeSel.value })) {
            lagModeSel.value = iface.channelMode || 'active';
          }
        });

        // L3-Switch: optionale IPv4- & IPv6-Adressen pro Port / SVI (L2-Switch: nur die Management-SVI)
        if (dev.type === 'l3switch' || row.classList.contains('sim-svi-row')) {
          const applyL3Ip = () => {
            const ip = row.querySelector('.sim-if-ip')?.value.trim() || '';
            const mask = row.querySelector('.sim-if-mask')?.value.trim() || '';
            const effectiveMask = ip ? (mask || '255.255.255.0') : '';
            if (ip && !isValidIpv4(ip)) {
              if (errTarget) errTarget.textContent = 'Ungültige IPv4-Adresse';
              return;
            }
            if (ip && !isValidMask(effectiveMask)) {
              if (errTarget) errTarget.textContent = 'Ungültige Subnetzmaske (z. B. 255.255.255.0)';
              return;
            }
            const snapBefore = clone(sim.getTopology());
            const updated = sim.configureInterface(dev.id, ifaceId, {
              ip: ip || undefined,
              mask: ip ? effectiveMask : undefined,
            });
            if (!updated) {
              if (errTarget) errTarget.textContent = 'IPv4/Maske konnte nicht übernommen werden';
              return;
            }
            if (errTarget) errTarget.textContent = '';
            commitUndoSnapshot(snapBefore);
            afterTopologyChange({ refit: false });
          };
          row.querySelector('.sim-if-save')?.addEventListener('click', applyL3Ip);
          row.querySelector('.sim-if-ip')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyL3Ip(); });
          row.querySelector('.sim-if-mask')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyL3Ip(); });
          bindIpv6Controls(row, ifaceId, errTarget);
        }
      });

      // Default-Gateway der Management-Adresse (L2-Switch)
      $('#simMgmtGw', box)?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') $('#simMgmtGwBtn', box)?.click();
      });
      $('#simMgmtGwBtn', box)?.addEventListener('click', () => {
        const gwIp = $('#simMgmtGw', box)?.value.trim() || '';
        const errEl = $('#simMgmtGwErr', box);
        if (gwIp && !isValidIpv4(gwIp)) {
          if (errEl) errEl.textContent = 'Gültige IPv4-Adresse angeben.';
          return;
        }
        const snapBefore = clone(sim.getTopology());
        sim.removeRoute(dev.id, '0.0.0.0', '0.0.0.0');
        if (gwIp && !sim.addRoute(dev.id, { dst: '0.0.0.0', mask: '0.0.0.0', nextHop: gwIp })) {
          if (errEl) errEl.textContent = 'Gateway konnte nicht gesetzt werden.';
          return;
        }
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      });

      // SVI anlegen (L3-Switch) bzw. Management-Adresse (L2-Switch)
      $('#simAddSviBtn', box)?.addEventListener('click', () => {
        const vlanId = Number($('#simSviVlan', box)?.value);
        const ip = $('#simSviIp', box)?.value.trim() || '';
        const mask = $('#simSviMask', box)?.value.trim() || '255.255.255.0';
        if (!Number.isInteger(vlanId) || vlanId < 1 || vlanId > 4094) {
          if (sviErr) sviErr.textContent = 'VLAN-ID zwischen 1 und 4094 angeben.';
          return;
        }
        if (!isValidIpv4(ip) || !isValidMask(mask)) {
          if (sviErr) sviErr.textContent = 'Gültige IPv4-Adresse und Maske angeben.';
          return;
        }
        const snapBefore = clone(sim.getTopology());
        const res = sim.addSvi
          ? sim.addSvi(dev.id, vlanId, ip, mask)
          : { ok: false, error: 'SVI-Erstellung nicht verfügbar.' };
        if (res && res.ok === false) {
          if (sviErr) sviErr.textContent = res.error || 'SVI konnte nicht angelegt werden.';
          return;
        }
        if (sviErr) sviErr.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      });
    } else {
      // Schnittstellen bearbeiten (Nicht-Switch-Geräte)
      const errEl = $('#simIfErr', box);
      box.querySelectorAll('tr[data-if]').forEach((row) => {
        const ifaceId = row.dataset.if;
        const iface = dev.interfaces.find((i) => i.id === ifaceId);
        if (!iface) return;

        row.querySelector('.sim-if-up')?.addEventListener('click', () => {
          pushUndo();
          sim.configureInterface(dev.id, ifaceId, { up: !iface.up });
          afterTopologyChange({ refit: false });
        });

        const applyIp = () => {
          const ip = row.querySelector('.sim-if-ip')?.value.trim() || '';
          const mask = row.querySelector('.sim-if-mask')?.value.trim() || '';
          const effectiveMask = ip ? (mask || '255.255.255.0') : '';
          if (ip && !isValidIpv4(ip)) {
            if (errEl) errEl.textContent = 'Ungültige IPv4-Adresse';
            return;
          }
          if (ip && !isValidMask(effectiveMask)) {
            if (errEl) errEl.textContent = 'Ungültige Subnetzmaske (z. B. 255.255.255.0)';
            return;
          }
          const snapBefore = clone(sim.getTopology());
          const updated = sim.configureInterface(dev.id, ifaceId, {
            ip: ip || undefined,
            mask: ip ? effectiveMask : undefined,
          });
          if (!updated) {
            if (errEl) errEl.textContent = 'IPv4/Maske konnte nicht übernommen werden';
            return;
          }
          if (errEl) errEl.textContent = '';
          commitUndoSnapshot(snapBefore);
          afterTopologyChange({ refit: false });
        };

        row.querySelector('.sim-if-save')?.addEventListener('click', applyIp);
        row.querySelector('.sim-if-ip')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyIp(); });
        row.querySelector('.sim-if-mask')?.addEventListener('keydown', (e) => { if (e.key === 'Enter') applyIp(); });
        if (meta.l3) bindIpv6Controls(row, ifaceId, errEl);
      });

      // ROAS Subinterface anlegen (Router / Firewall)
      $('#simAddSubifBtn', box)?.addEventListener('click', () => {
        const roasErr = $('#simRoasErr', box);
        const parentId = $('#simRoasParent', box)?.value || '';
        const vlanId = Number($('#simRoasVlan', box)?.value);
        const ip = $('#simRoasIp', box)?.value.trim() || '';
        const mask = $('#simRoasMask', box)?.value.trim() || '255.255.255.0';
        if (!parentId) {
          if (roasErr) roasErr.textContent = 'Eltern-Port wählen.';
          return;
        }
        if (!Number.isInteger(vlanId) || vlanId < 1 || vlanId > 4094) {
          if (roasErr) roasErr.textContent = 'VLAN-ID zwischen 1 und 4094 angeben.';
          return;
        }
        if (!isValidIpv4(ip) || !isValidMask(mask)) {
          if (roasErr) roasErr.textContent = 'Gültige IPv4-Adresse und Maske angeben.';
          return;
        }
        const snapBefore = clone(sim.getTopology());
        const res = sim.addSubinterface
          ? sim.addSubinterface(dev.id, parentId, vlanId, ip, mask)
          : { ok: false, error: 'Subinterface-Erstellung nicht verfügbar.' };
        if (res && res.ok === false) {
          if (roasErr) roasErr.textContent = res.error || 'Subinterface konnte nicht angelegt werden.';
          return;
        }
        if (roasErr) roasErr.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      });
    }

    // Statische IPv4-Routen
    box.querySelectorAll('.sim-del-route').forEach((btn) => {
      btn.onclick = () => {
        const r = routes[Number(btn.dataset.ridx)];
        if (!r) return;
        pushUndo();
        sim.removeRoute(dev.id, r.dst, r.mask);
        afterTopologyChange({ refit: false });
      };
    });

    const addRouteBtn = $('#simAddRouteBtn', box);
    if (addRouteBtn) {
      addRouteBtn.onclick = () => {
        const dst = $('#simRtDst', box).value.trim();
        const mask = $('#simRtMask', box).value.trim();
        const nextHop = $('#simRtGw', box).value.trim();
        const errEl = $('#simRouteErr', box);
        if (!dst || !mask || !nextHop || !isValidIpv4(dst) || !isValidMask(mask) || !isValidIpv4(nextHop)) {
          errEl.textContent = 'Ziel, gültige Maske & Next Hop als IPv4 angeben';
          return;
        }
        const snapBefore = clone(sim.getTopology());
        const added = sim.addRoute(dev.id, { dst, mask, nextHop });
        if (!added) {
          errEl.textContent = 'Route konnte nicht hinzugefügt werden';
          return;
        }
        errEl.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      };
    }

    // Statische IPv6-Routen
    if (meta.l3) {
      const r6Err = $('#simRoute6Err', box);
      box.querySelectorAll('.sim-del-route6').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.r6idx);
          const snapBefore = clone(sim.getTopology());
          const res = sim.removeRoute6
            ? sim.removeRoute6(dev.id, idx)
            : { ok: false, error: 'IPv6-Routen werden nicht unterstützt.' };
          if (res && res.ok === false) {
            if (r6Err) r6Err.textContent = res.error || 'IPv6-Route konnte nicht gelöscht werden.';
            return;
          }
          if (r6Err) r6Err.textContent = '';
          commitUndoSnapshot(snapBefore);
          afterTopologyChange({ refit: false });
        });
      });

      $('#simAddRoute6Btn', box)?.addEventListener('click', () => {
        const dst = $('#simRt6Dst', box)?.value.trim() || '';
        const nextHop = $('#simRt6Gw', box)?.value.trim() || '';
        if (!dst || !nextHop) {
          if (r6Err) r6Err.textContent = 'Ziel-Präfix und Next Hop angeben.';
          return;
        }
        const snapBefore = clone(sim.getTopology());
        const res = sim.addRoute6
          ? sim.addRoute6(dev.id, { dst, nextHop })
          : { ok: false, error: 'IPv6-Routen werden nicht unterstützt.' };
        if (res && res.ok === false) {
          if (r6Err) r6Err.textContent = res.error || 'IPv6-Route konnte nicht hinzugefügt werden.';
          return;
        }
        if (r6Err) r6Err.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      });
    }

    // OSPF-Steuerung
    if (isRouter) {
      const ospfErr = $('#simOspfErr', box);
      const applyOspf = (nextCfg) => {
        const snapBefore = clone(sim.getTopology());
        const res = sim.configureOspf
          ? sim.configureOspf(dev.id, nextCfg)
          : { ok: false, error: 'OSPF wird von dieser Engine-Version nicht unterstützt.' };
        if (res && res.ok === false) {
          if (ospfErr) ospfErr.textContent = res.error || 'OSPF-Konfiguration ungültig.';
          return;
        }
        if (ospfErr) ospfErr.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      };

      $('#simOspfToggle', box)?.addEventListener('click', () => {
        const cur = dev.ospf || { enabled: false, networks: [] };
        applyOspf({ ...cur, enabled: !cur.enabled, networks: [...(cur.networks || [])] });
      });

      $('#simOspfRidSave', box)?.addEventListener('click', () => {
        const cur = dev.ospf || { enabled: false, networks: [] };
        const rid = $('#simOspfRid', box)?.value.trim() || '';
        if (rid && !isValidIpv4(rid)) {
          if (ospfErr) ospfErr.textContent = 'Router-ID muss eine gültige IPv4-Adresse sein.';
          return;
        }
        applyOspf({ ...cur, routerId: rid || undefined, networks: [...(cur.networks || [])] });
      });

      box.querySelectorAll('.sim-del-ospf-net').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cur = dev.ospf || { enabled: false, networks: [] };
          const idx = Number(btn.dataset.nidx);
          const nets = (cur.networks || []).filter((_, i) => i !== idx);
          applyOspf({ ...cur, networks: nets });
        });
      });

      $('#simAddOspfNetBtn', box)?.addEventListener('click', () => {
        const network = $('#simOspfNet', box)?.value.trim() || '';
        const mask = $('#simOspfMask', box)?.value.trim() || '';
        const area = Number($('#simOspfArea', box)?.value || 0);
        if (!isValidIpv4(network) || !isValidMask(mask)) {
          if (ospfErr) ospfErr.textContent = 'Gültiges IPv4-Netz und Maske angeben.';
          return;
        }
        const cur = dev.ospf || { enabled: true, networks: [] };
        applyOspf({
          ...cur,
          enabled: true,
          networks: [...(cur.networks || []), { network, mask, area: Number.isInteger(area) ? area : 0 }],
        });
      });
    }

    // NAT / PAT Steuerung
    if (isRouter) {
      const natErr = $('#simNatErr', box);
      const readNatForm = (enabledOverride) => {
        const cur = dev.nat || { enabled: false, insideIfaces: [], outsideIface: '', mode: 'pat' };
        const insideIfaces = [...box.querySelectorAll('.sim-nat-in-chk:checked')].map((el) => el.value);
        const outsideIface = $('#simNatOut', box)?.value || undefined;
        return {
          enabled: enabledOverride !== undefined ? enabledOverride : Boolean(cur.enabled),
          insideIfaces,
          outsideIface,
          mode: 'pat',
        };
      };
      const applyNat = (cfg) => {
        const snapBefore = clone(sim.getTopology());
        const res = sim.configureNat
          ? sim.configureNat(dev.id, cfg)
          : { ok: false, error: 'NAT/PAT wird von dieser Engine-Version nicht unterstützt.' };
        if (res && res.ok === false) {
          if (natErr) natErr.textContent = res.error || 'NAT-Konfiguration ungültig.';
          return;
        }
        if (natErr) natErr.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      };

      $('#simNatToggle', box)?.addEventListener('click', () => {
        const cur = dev.nat || { enabled: false };
        applyNat(readNatForm(!cur.enabled));
      });
      $('#simNatSaveBtn', box)?.addEventListener('click', () => {
        applyNat(readNatForm());
      });
    }

    // ACL / Firewall Steuerung
    if (isRouter) {
      const aclErr = $('#simAclErr', box);
      box.querySelectorAll('.sim-del-acl').forEach((btn) => {
        btn.addEventListener('click', () => {
          const name = btn.dataset.acl;
          const snapBefore = clone(sim.getTopology());
          const res = sim.removeAcl
            ? sim.removeAcl(dev.id, name)
            : { ok: false, error: 'ACL-Verwaltung nicht verfügbar.' };
          if (res && res.ok === false) {
            if (aclErr) aclErr.textContent = res.error || 'ACL konnte nicht gelöscht werden.';
            return;
          }
          if (aclErr) aclErr.textContent = '';
          commitUndoSnapshot(snapBefore);
          afterTopologyChange({ refit: false });
        });
      });

      box.querySelectorAll('.sim-del-acl-rule').forEach((btn) => {
        btn.addEventListener('click', () => {
          const name = btn.dataset.acl;
          const rIdx = Number(btn.dataset.ridx);
          const existing = (dev.acls || []).find((a) => a.name === name);
          if (!existing) return;
          const nextRules = existing.rules.filter((_, i) => i !== rIdx);
          const snapBefore = clone(sim.getTopology());
          const res = sim.setAcl
            ? sim.setAcl(dev.id, name, nextRules)
            : { ok: false, error: 'ACL-Verwaltung nicht verfügbar.' };
          if (res && res.ok === false) {
            if (aclErr) aclErr.textContent = res.error || 'Regel konnte nicht entfernt werden.';
            return;
          }
          if (aclErr) aclErr.textContent = '';
          commitUndoSnapshot(snapBefore);
          afterTopologyChange({ refit: false });
        });
      });

      $('#simAddAclRuleBtn', box)?.addEventListener('click', () => {
        const name = $('#simAclName', box)?.value.trim() || '';
        const action = $('#simAclAction', box)?.value === 'deny' ? 'deny' : 'permit';
        const protocol = $('#simAclProto', box)?.value || 'any';
        const src = $('#simAclSrc', box)?.value.trim() || 'any';
        const dst = $('#simAclDst', box)?.value.trim() || 'any';
        const portRaw = $('#simAclPort', box)?.value.trim() || '';
        if (!name) {
          if (aclErr) aclErr.textContent = 'Bitte einen ACL-Namen angeben.';
          return;
        }
        const rule = { action, protocol, src, dst };
        if (portRaw) {
          const p = Number(portRaw);
          if (!Number.isInteger(p) || p < 1 || p > 65535) {
            if (aclErr) aclErr.textContent = 'Port muss zwischen 1 und 65535 liegen.';
            return;
          }
          rule.dstPort = p;
        }
        const existing = (dev.acls || []).find((a) => a.name === name);
        const nextRules = [...(existing?.rules || []), rule];
        const snapBefore = clone(sim.getTopology());
        const res = sim.setAcl
          ? sim.setAcl(dev.id, name, nextRules)
          : { ok: false, error: 'ACL-Verwaltung nicht verfügbar.' };
        if (res && res.ok === false) {
          if (aclErr) aclErr.textContent = res.error || 'ACL-Regel ungültig.';
          return;
        }
        if (aclErr) aclErr.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      });

      box.querySelectorAll('.sim-acl-bind').forEach((sel) => {
        sel.addEventListener('change', () => {
          const row = sel.closest('[data-acl-if]');
          const ifaceId = row?.dataset.aclIf;
          const dir = sel.dataset.dir === 'out' ? 'out' : 'in';
          const aclName = sel.value || null;
          if (!ifaceId) return;
          const snapBefore = clone(sim.getTopology());
          const res = sim.bindAcl
            ? sim.bindAcl(dev.id, ifaceId, dir, aclName)
            : { ok: false, error: 'ACL-Bindung nicht verfügbar.' };
          if (res && res.ok === false) {
            if (aclErr) aclErr.textContent = res.error || 'ACL-Bindung fehlgeschlagen.';
            const curIf = dev.interfaces.find((i) => i.id === ifaceId);
            sel.value = (dir === 'out' ? curIf?.aclOut : curIf?.aclIn) || '';
            return;
          }
          if (aclErr) aclErr.textContent = '';
          commitUndoSnapshot(snapBefore);
          afterTopologyChange({ refit: false });
        });
      });
    }

    // DHCP-Pools Steuerung
    if (isRouter || dev.type === 'server') {
      const dhcpErr = $('#simDhcpErr', box);
      box.querySelectorAll('.sim-del-pool').forEach((btn) => {
        btn.addEventListener('click', () => {
          const name = btn.dataset.pool;
          const snapBefore = clone(sim.getTopology());
          const res = sim.removeDhcpPool
            ? sim.removeDhcpPool(dev.id, name)
            : { ok: false, error: 'DHCP-Verwaltung nicht verfügbar.' };
          if (res && res.ok === false) {
            if (dhcpErr) dhcpErr.textContent = res.error || 'Pool konnte nicht gelöscht werden.';
            return;
          }
          if (dhcpErr) dhcpErr.textContent = '';
          commitUndoSnapshot(snapBefore);
          afterTopologyChange({ refit: false });
        });
      });

      $('#simAddPoolBtn', box)?.addEventListener('click', () => {
        const name = $('#simPoolName', box)?.value.trim() || '';
        const network = $('#simPoolNet', box)?.value.trim() || '';
        const mask = $('#simPoolMask', box)?.value.trim() || '255.255.255.0';
        const rangeStart = $('#simPoolStart', box)?.value.trim() || '';
        const rangeEnd = $('#simPoolEnd', box)?.value.trim() || '';
        const gateway = $('#simPoolGw', box)?.value.trim() || undefined;
        const dns = $('#simPoolDns', box)?.value.trim() || undefined;
        if (!name || !isValidIpv4(network) || !isValidMask(mask) || !isValidIpv4(rangeStart) || !isValidIpv4(rangeEnd)) {
          if (dhcpErr) dhcpErr.textContent = 'Name, Netz, Maske sowie Start- und End-IP angeben.';
          return;
        }
        const snapBefore = clone(sim.getTopology());
        const res = sim.setDhcpPool
          ? sim.setDhcpPool(dev.id, { name, network, mask, rangeStart, rangeEnd, gateway, dns })
          : { ok: false, error: 'DHCP-Verwaltung nicht verfügbar.' };
        if (res && res.ok === false) {
          if (dhcpErr) dhcpErr.textContent = res.error || 'DHCP-Pool ungültig.';
          return;
        }
        if (dhcpErr) dhcpErr.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      });
    }

    // DNS-Einträge Steuerung
    if (dev.type === 'server' || isRouter) {
      const dnsErr = $('#simDnsErr', box);
      box.querySelectorAll('.sim-del-dns').forEach((btn) => {
        btn.addEventListener('click', () => {
          const name = btn.dataset.dnsName;
          const type = btn.dataset.dnsType;
          const snapBefore = clone(sim.getTopology());
          const res = sim.removeDnsRecord
            ? sim.removeDnsRecord(dev.id, name, type)
            : { ok: false, error: 'DNS-Verwaltung nicht verfügbar.' };
          if (res && res.ok === false) {
            if (dnsErr) dnsErr.textContent = res.error || 'DNS-Eintrag konnte nicht gelöscht werden.';
            return;
          }
          if (dnsErr) dnsErr.textContent = '';
          commitUndoSnapshot(snapBefore);
          afterTopologyChange({ refit: false });
        });
      });

      $('#simAddDnsBtn', box)?.addEventListener('click', () => {
        const type = $('#simDnsType', box)?.value || 'A';
        const name = $('#simDnsName', box)?.value.trim() || '';
        const value = $('#simDnsVal', box)?.value.trim() || '';
        if (!name || !value) {
          if (dnsErr) dnsErr.textContent = 'Hostname und Zielwert angeben.';
          return;
        }
        const snapBefore = clone(sim.getTopology());
        const res = sim.setDnsRecord
          ? sim.setDnsRecord(dev.id, { name, type, value })
          : { ok: false, error: 'DNS-Verwaltung nicht verfügbar.' };
        if (res && res.ok === false) {
          if (dnsErr) dnsErr.textContent = res.error || 'DNS-Eintrag ungültig.';
          return;
        }
        if (dnsErr) dnsErr.textContent = '';
        commitUndoSnapshot(snapBefore);
        afterTopologyChange({ refit: false });
      });
    }

    // Gerät löschen
    $('#simDelDevice', box).onclick = () => {
      pushUndo();
      sim.removeDevice(dev.id);
      selection = null;
      afterTopologyChange({ refit: false });
    };
  }

  /* ---------- Inspektor: Protokoll-Tab (Entscheidungen, L2 & L3+ Live-Tabellen) ---------- */
  function updateLogBadge() {
    const decisions = eventFeed.filter((e) => e.kind === 'decision' || e.kind === 'stp:converge' || e.kind === 'ospf:converge').length;
    $('#simLogCount', view).textContent = decisions ? `(${decisions})` : '';
  }

  function renderLogPanel() {
    const box = $('#simBodyLog', view);
    const topo = sim.getTopology();
    const selDev = selection?.kind === 'device'
      ? topo.devices.find((d) => d.id === selection.id)
      : topo.devices[0] || null;

    const nowMs = sim.getTime();
    const arpEntries = selDev ? (sim.getArpTable(selDev.id) || []) : [];
    const macEntries = selDev ? (sim.getMacTable?.(selDev.id) || []) : [];
    const isSelSwitch = isSwitchDevice(selDev);
    const selMeta = selDev ? (DEVICE_META[selDev.type] || { l3: false }) : { l3: false };
    const stpState = isSelSwitch ? (sim.getStpState?.(selDev.id) || null) : null;
    const lagGroups = isSelSwitch ? (sim.getLagGroups?.(selDev.id) || []) : [];

    // M3 Live-Tabellen defensiv abrufen
    const routes4 = selDev && selMeta.l3 ? (sim.getRoutes?.(selDev.id) || []) : [];
    const ospfNeighbors = selDev ? (sim.getOspfNeighbors?.(selDev.id) || []) : [];
    const natEntries = selDev ? (sim.getNatTranslations?.(selDev.id) || []) : [];
    const dhcpLeases = selDev ? (sim.getDhcpLeases?.(selDev.id) || []) : [];
    const aclsWithHits = selDev ? (sim.getAclsWithHits?.(selDev.id) || []) : [];
    const routes6 = selDev && selMeta.l3 ? (sim.getIpv6Routes?.(selDev.id) || []) : [];
    const ndpNeighbors = selDev && selMeta.l3 ? (sim.getIpv6Neighbors?.(selDev.id) || []) : [];

    const filtered = eventFeed.filter((evt) => {
      if (logFilter === 'all') {
        return evt.kind === 'decision' || evt.kind === 'packet:tx' || evt.kind === 'stp:converge' || evt.kind === 'ospf:converge';
      }
      const p = String(evt.protocol || evt.packet?.protocol || '').toUpperCase();
      if (logFilter === 'l3') {
        if (evt.kind === 'ospf:converge') return true;
        return p === 'ICMP' || p === 'ARP' || p === 'IPV4' || p === 'OSPF' || p === 'TCP' || p === 'UDP';
      }
      if (logFilter === 'l2') {
        if (evt.kind === 'stp:converge') return true;
        return p === 'STP' || p === 'LACP' || p === '802.1Q' || evt.action === 'stp-blocked' || evt.action === 'vlan-dropped';
      }
      if (logFilter === 'dhcp-dns') {
        return p === 'DHCP' || p === 'DNS' || evt.action === 'dhcp-assigned' || evt.action === 'dns-resolved';
      }
      if (logFilter === 'nat-acl') {
        return p === 'NAT' || p === 'ACL' || evt.action === 'nat-translated' || evt.action === 'acl-denied' || Boolean(evt.packet?.natTranslated);
      }
      if (logFilter === 'ipv6') {
        return p === 'IPV6' || p === 'ICMPV6' || p === 'NDP' || evt.packet?.ethType === 'IPv6' || evt.action === 'slaac-configured';
      }
      if (logFilter === 'drop') {
        return evt.kind === 'decision' && (
          evt.action === 'dropped' ||
          evt.action === 'ttl-exceeded' ||
          evt.action === 'unreachable' ||
          evt.action === 'stp-blocked' ||
          evt.action === 'vlan-dropped' ||
          evt.action === 'acl-denied' ||
          evt.action === 'fault-dropped' ||
          evt.action === 'mtu-dropped'
        );
      }
      return true;
    });

    const itemsHtml = filtered.length
      ? filtered.slice(-120).map((evt) => {
          if (evt.kind === 'stp:converge') {
            const rootName = deviceNameById(evt.rootDeviceId);
            return `
              <div class="sim-log-item act-stp-converge" data-log-dev="${esc(evt.rootDeviceId || '')}" role="button" tabindex="0" style="cursor:pointer">
                <div class="sim-log-meta">
                  <span class="sim-log-time">${Math.round(evt.timeMs ?? 0)} ms</span>
                  <span class="sim-log-dev">${esc(rootName)}</span>
                  <span class="sim-proto-badge proto-stp">STP</span>
                  <span class="sim-act-badge act-stp-converge">Konvergiert</span>
                </div>
                <div class="sim-log-reason">Root Bridge gewählt: ${esc(rootName)} (${esc(evt.rootBridgeId || '—')})</div>
              </div>
            `;
          }
          if (evt.kind === 'ospf:converge') {
            return `
              <div class="sim-log-item act-ospf-converge">
                <div class="sim-log-meta">
                  <span class="sim-log-time">${Math.round(evt.timeMs ?? 0)} ms</span>
                  <span class="sim-log-dev">OSPF Area 0</span>
                  <span class="sim-proto-badge proto-ospf">OSPF</span>
                  <span class="sim-act-badge act-ospf-converge">Konvergiert</span>
                </div>
                <div class="sim-log-reason">Dijkstra-SPF abgeschlossen (${esc(evt.routerCount ?? 0)} aktive OSPF-Router).</div>
              </div>
            `;
          }
          if (evt.kind === 'decision') {
            const act = ACTION_LABELS[evt.action] || { label: evt.action, cls: 'act-forwarded' };
            const devName = deviceNameById(evt.deviceId);
            const proto = evt.protocol || evt.packet?.protocol || 'ETH';
            const protoCls = protoBadgeClass(proto);
            const pktId = evt.packet?.id || '';
            return `
              <div class="sim-log-item ${act.cls}${pktId ? ' inspectable' : ''}" data-log-dev="${esc(evt.deviceId)}"${pktId ? ` data-log-pkt="${esc(pktId)}" title="Klicken für Paket-Inspektor"` : ''} role="button" tabindex="0" style="cursor:pointer">
                <div class="sim-log-meta">
                  <span class="sim-log-time">${Math.round(evt.timeMs)} ms</span>
                  <span class="sim-log-dev">${esc(devName)}</span>
                  <span class="sim-proto-badge ${protoCls}">${esc(proto)}</span>
                  <span class="sim-act-badge ${act.cls}">${esc(act.label)}</span>
                </div>
                <div class="sim-log-reason">${esc(evt.reason || evt.summary || '')}</div>
              </div>
            `;
          }
          const fromName = deviceNameById(evt.fromDeviceId);
          const toName = deviceNameById(evt.toDeviceId);
          const proto = evt.packet?.protocol || 'ETH';
          const protoCls = protoBadgeClass(proto);
          const tagHtml = evt.packet?.tagged && evt.packet?.vlanId ? vlanPillHtml(evt.packet.vlanId) : '';
          const natHtml = evt.packet?.natTranslated
            ? `<span class="sim-proto-badge proto-nat" title="${esc(evt.packet.natTranslated)}">NAT</span>`
            : '';
          const pktId = evt.packet?.id || '';
          return `
            <div class="sim-log-item${pktId ? ' inspectable' : ''}" data-log-dev="${esc(evt.fromDeviceId)}"${pktId ? ` data-log-pkt="${esc(pktId)}" title="Klicken für Paket-Inspektor"` : ''} role="button" tabindex="0" style="cursor:pointer">
              <div class="sim-log-meta">
                <span class="sim-log-time">${Math.round(evt.timeMs)} ms</span>
                <span class="sim-log-dev">${esc(fromName)} → ${esc(toName)}</span>
                <span class="sim-proto-badge ${protoCls}">${esc(proto)}</span>
                ${tagHtml}${natHtml}
              </div>
              <div class="sim-log-reason">${esc(evt.packet?.label || 'Frame übertragen')}</div>
            </div>
          `;
        }).join('')
      : '<div class="sim-empty">Noch keine Ereignisse für diesen Filter protokolliert. Starte z. B. einen Ping, DHCP-DORA oder DNS-Test.</div>';

    const resolvePortName = (dev, key) => {
      if (!key) return '—';
      if (/^(?:po|lag)\d+$/i.test(String(key))) return String(key).replace(/^(?:po|lag)/i, 'lag');
      const found = dev?.interfaces?.find((i) => i.id === key || i.name === key);
      return found ? found.name : key;
    };

    const arpHtml = arpEntries.length
      ? arpEntries.map((e) => `<tr><td><code>${esc(e.ip)}</code></td><td><code>${esc(e.mac)}</code></td><td>${esc(e.ifaceName || e.ifaceId || '—')}</td></tr>`).join('')
      : '<tr><td colspan="3" style="color:var(--muted);text-align:center">ARP-Cache ist leer.</td></tr>';

    const macHtml = macEntries.length
      ? macEntries.map((e) => {
          const vlan = e.vlan ?? 1;
          const portLabel = resolvePortName(selDev, e.iface || e.ifaceName || e.ifaceId);
          let expiry = '—';
          if (e.expiresAtMs === Infinity) expiry = 'statisch';
          else if (typeof e.expiresAtMs === 'number') {
            const remSec = Math.max(0, Math.round((e.expiresAtMs - nowMs) / 1000));
            expiry = `${remSec} s`;
          }
          return `<tr><td>${vlanPillHtml(vlan)}</td><td><code>${esc(e.mac)}</code></td><td>${esc(portLabel)}</td><td style="text-align:right;color:var(--muted)">${esc(expiry)}</td></tr>`;
        }).join('')
      : '<tr><td colspan="4" style="color:var(--muted);text-align:center">MAC-Adresstabelle ist leer.</td></tr>';

    // Routing-Tabelle (IPv4)
    let routeTableHtml = '';
    if (selDev && selMeta.l3 && routes4.length) {
      const rtRows = routes4.map((r) => {
        const srcKey = r.source || r.type || 'static';
        const srcMeta = ROUTE_SOURCE_META[srcKey] || ROUTE_SOURCE_META.static;
        const pfx = r.prefix != null ? `/${r.prefix}` : '';
        const portName = resolvePortName(selDev, r.ifaceName || r.ifaceId);
        return `
          <tr>
            <td><span class="sim-rt-src ${srcMeta.cls}" title="${esc(srcMeta.title)}">${esc(srcMeta.code)}</span></td>
            <td><code>${esc(r.dst)}${esc(pfx)}</code></td>
            <td><code>${esc(r.nextHop || 'direkt')}</code></td>
            <td>${esc(portName)}</td>
            <td style="text-align:right">${esc(r.metric ?? 0)}</td>
          </tr>
        `;
      }).join('');
      routeTableHtml = `
        <div class="sim-section">
          <div class="sim-sec-h"><span>Routing-Tabelle (IPv4) · ${esc(selDev.name)}</span><span>${routes4.length}</span></div>
          <table class="sim-mini-table">
            <thead><tr><th>Q</th><th>Ziel</th><th>Next-Hop</th><th>Port</th><th style="text-align:right">Metrik</th></tr></thead>
            <tbody>${rtRows}</tbody>
          </table>
        </div>
      `;
    }

    // OSPF-Nachbarn
    let ospfTableHtml = '';
    if (selDev && (selDev.ospf?.enabled || ospfNeighbors.length)) {
      const ospfRows = ospfNeighbors.length
        ? ospfNeighbors.map((n) => `
            <tr>
              <td><code>${esc(n.routerId)}</code></td>
              <td><code>${esc(n.ip)}</code></td>
              <td>${esc(resolvePortName(selDev, n.iface))}</td>
              <td>${esc(n.area ?? 0)}</td>
              <td><span class="sim-lag-status up">${esc(n.state || 'FULL')}</span></td>
              <td style="text-align:right">${esc(n.cost ?? 1)}</td>
            </tr>
          `).join('')
        : '<tr><td colspan="6" style="color:var(--muted);text-align:center">Keine aktiven OSPF-Nachbarn.</td></tr>';
      ospfTableHtml = `
        <div class="sim-section">
          <div class="sim-sec-h"><span>OSPF-Nachbarn · ${esc(selDev.name)}</span><span>${ospfNeighbors.length}</span></div>
          <table class="sim-mini-table">
            <thead><tr><th>Router-ID</th><th>IP</th><th>Port</th><th>Area</th><th>Status</th><th style="text-align:right">Kosten</th></tr></thead>
            <tbody>${ospfRows}</tbody>
          </table>
        </div>
      `;
    }

    // NAT-Übersetzungen (PAT)
    let natTableHtml = '';
    if (selDev && (selDev.nat?.enabled || natEntries.length)) {
      const natRows = natEntries.length
        ? natEntries.map((t) => `
            <tr>
              <td><span class="sim-tag-mini">${esc(t.protocol)}</span></td>
              <td><code>${esc(t.insideLocal)}:${esc(t.insideLocalPort)}</code></td>
              <td><code>${esc(t.insideGlobal)}:${esc(t.insideGlobalPort)}</code></td>
              <td><code>${esc(t.outsideIp)}:${esc(t.outsidePort)}</code></td>
            </tr>
          `).join('')
        : '<tr><td colspan="4" style="color:var(--muted);text-align:center">Keine aktiven NAT-Übersetzungen.</td></tr>';
      natTableHtml = `
        <div class="sim-section">
          <div class="sim-sec-h"><span>NAT-Übersetzungen (PAT) · ${esc(selDev.name)}</span><span>${natEntries.length}</span></div>
          <table class="sim-mini-table">
            <thead><tr><th>Proto</th><th>Inside Local</th><th>Inside Global</th><th>Outside</th></tr></thead>
            <tbody>${natRows}</tbody>
          </table>
        </div>
      `;
    }

    // DHCP-Leases
    let dhcpTableHtml = '';
    if (selDev && ((selDev.dhcpPools && selDev.dhcpPools.length) || dhcpLeases.length)) {
      const leaseRows = dhcpLeases.length
        ? dhcpLeases.map((l) => `
            <tr>
              <td><code>${esc(l.ip)}</code></td>
              <td><code>${esc(l.mac)}</code></td>
              <td>${esc(l.hostname || '—')}</td>
              <td>${esc(l.pool || '—')}</td>
            </tr>
          `).join('')
        : '<tr><td colspan="4" style="color:var(--muted);text-align:center">Noch keine DHCP-Leases vergeben.</td></tr>';
      dhcpTableHtml = `
        <div class="sim-section">
          <div class="sim-sec-h"><span>DHCP-Leases · ${esc(selDev.name)}</span><span>${dhcpLeases.length}</span></div>
          <table class="sim-mini-table">
            <thead><tr><th>IP</th><th>MAC</th><th>Hostname</th><th>Pool</th></tr></thead>
            <tbody>${leaseRows}</tbody>
          </table>
        </div>
      `;
    }

    // ACL-Treffer
    let aclTableHtml = '';
    const hasBoundAcl = Boolean(selDev?.interfaces?.some((i) => i.aclIn || i.aclOut));
    if (selDev && (aclsWithHits.length || hasBoundAcl)) {
      const aclBlocks = aclsWithHits.map((acl) => {
        const binds = (acl.boundInterfaces || [])
          .map((b) => `${resolvePortName(selDev, b.ifaceId)} (${b.direction})`)
          .join(', ');
        const rRows = (acl.rules || []).map((r) => `
          <tr>
            <td>${esc(r.ruleNumber ?? '')}</td>
            <td><span class="sim-tag-mini ${r.action === 'permit' ? 'tag-permit' : 'tag-deny'}">${esc(r.action)}</span></td>
            <td><code>${esc(r.protocol)} ${esc(r.src)} → ${esc(r.dst)}${r.dstPort ? ` :${esc(r.dstPort)}` : ''}</code></td>
            <td style="text-align:right"><span class="sim-hit-pill${r.hits ? '' : ' zero'}">${esc(r.hits ?? 0)}</span></td>
          </tr>
        `).join('');
        return `
          <div style="font-size:11px;font-weight:800;color:var(--ink-2)">
            ${esc(acl.name)}${binds ? ` · <span style="font-weight:600;color:var(--muted)">${esc(binds)}</span>` : ''}
          </div>
          <table class="sim-mini-table">
            <thead><tr><th>#</th><th>Aktion</th><th>Regel</th><th style="text-align:right">Treffer</th></tr></thead>
            <tbody>
              ${rRows}
              <tr>
                <td>—</td>
                <td><span class="sim-tag-mini tag-deny">deny</span></td>
                <td><code>any any (implizit)</code></td>
                <td style="text-align:right"><span class="sim-hit-pill${acl.implicitDenyHits ? '' : ' zero'}">${esc(acl.implicitDenyHits ?? 0)}</span></td>
              </tr>
            </tbody>
          </table>
        `;
      }).join('');
      aclTableHtml = `
        <div class="sim-section">
          <div class="sim-sec-h"><span>ACL-Treffer · ${esc(selDev.name)}</span><span>${aclsWithHits.length}</span></div>
          ${aclBlocks || '<div style="font-size:11px;color:var(--muted)">Keine ACL-Regeln aktiv.</div>'}
        </div>
      `;
    }

    // IPv6-Routen & NDP-Nachbarn
    let ipv6TablesHtml = '';
    const selHasIpv6 = Boolean(
      selDev && (
        routes6.length ||
        ndpNeighbors.length ||
        selDev.interfaces?.some((i) => i.ipv6 || i.raPrefix)
      ),
    );
    if (selDev && selMeta.l3 && selHasIpv6) {
      const r6Rows = routes6.length
        ? routes6.map((r) => {
            const srcMeta = ROUTE_SOURCE_META[r.type] || ROUTE_SOURCE_META.static;
            const dstStr = String(r.dst).includes('/') ? r.dst : `${r.dst}/${r.prefix ?? 64}`;
            return `
              <tr>
                <td><span class="sim-rt-src ${srcMeta.cls}" title="${esc(srcMeta.title)}">${esc(srcMeta.code)}</span></td>
                <td><code>${esc(dstStr)}</code></td>
                <td><code>${esc(r.nextHop || 'direkt')}</code></td>
                <td>${esc(resolvePortName(selDev, r.ifaceName || r.ifaceId))}</td>
              </tr>
            `;
          }).join('')
        : '<tr><td colspan="4" style="color:var(--muted);text-align:center">Keine IPv6-Routen.</td></tr>';

      const ndpRows = ndpNeighbors.length
        ? ndpNeighbors.map((n) => `
            <tr>
              <td><code>${esc(n.ip)}</code></td>
              <td><code>${esc(n.mac)}</code></td>
              <td>${esc(resolvePortName(selDev, n.ifaceName || n.ifaceId))}</td>
            </tr>
          `).join('')
        : '<tr><td colspan="3" style="color:var(--muted);text-align:center">NDP-Nachbartabelle ist leer.</td></tr>';

      ipv6TablesHtml = `
        <div class="sim-section">
          <div class="sim-sec-h"><span>IPv6-Routen · ${esc(selDev.name)}</span><span>${routes6.length}</span></div>
          <table class="sim-mini-table">
            <thead><tr><th>Q</th><th>Ziel-Präfix</th><th>Next-Hop</th><th>Port</th></tr></thead>
            <tbody>${r6Rows}</tbody>
          </table>
        </div>
        <div class="sim-section">
          <div class="sim-sec-h"><span>NDP-Nachbarn (IPv6) · ${esc(selDev.name)}</span><span>${ndpNeighbors.length}</span></div>
          <table class="sim-mini-table">
            <thead><tr><th>IPv6</th><th>MAC</th><th>Port</th></tr></thead>
            <tbody>${ndpRows}</tbody>
          </table>
        </div>
      `;
    }

    // STP-Status-Tabelle (für Switches)
    let stpTableHtml = '';
    if (isSelSwitch) {
      if (!stpState || !stpState.enabled) {
        stpTableHtml = `
          <div class="sim-section">
            <div class="sim-sec-h"><span>STP-Status · ${esc(selDev.name)}</span><span class="sim-stp-pill off">Deaktiviert</span></div>
            <div style="font-size:11px;color:var(--muted)">Spanning Tree ist auf diesem Switch ausgeschaltet.</div>
          </div>
        `;
      } else {
        const rootName = deviceNameById(stpState.rootDeviceId);
        const portEntries = Object.entries(stpState.ports || {});
        const stpRows = portEntries.length
          ? portEntries.map(([key, p]) => {
              const pName = resolvePortName(selDev, p.portId || key);
              const logName = resolvePortName(selDev, p.logicalPort || p.portId || key);
              const role = p.role || 'DIS';
              const stateLabel = STP_STATE_LABELS[p.state] || p.state || '—';
              return `
                <tr>
                  <td><b>${esc(pName)}</b></td>
                  <td><code>${esc(logName)}</code></td>
                  <td><span class="sim-role-pill role-${esc(role.toLowerCase())}">${esc(role)}</span></td>
                  <td>${esc(stateLabel)}</td>
                  <td style="text-align:right">${esc(p.cost ?? '—')}</td>
                </tr>
              `;
            }).join('')
          : '<tr><td colspan="5" style="color:var(--muted);text-align:center">Keine aktiven Switch-Ports.</td></tr>';

        stpTableHtml = `
          <div class="sim-section">
            <div class="sim-sec-h">
              <span>STP-Status · ${esc(selDev.name)}</span>
              ${stpState.isRoot
                ? `<span class="sim-stp-pill root">${icon('target', 12)} Root Bridge</span>`
                : `<span class="sim-stp-pill info">Root: ${esc(rootName)}</span>`}
            </div>
            <div class="sim-stp-summary">
              <span><b>Root-ID:</b> <code>${esc(stpState.rootBridgeId || '—')}</code></span>
              <span><b>Root-Kosten:</b> ${esc(stpState.rootCost ?? 0)}</span>
            </div>
            <table class="sim-mini-table sim-stp-table">
              <thead><tr><th>Port</th><th>Logisch</th><th>Rolle</th><th>Zustand</th><th style="text-align:right">Kosten</th></tr></thead>
              <tbody>${stpRows}</tbody>
            </table>
          </div>
        `;
      }
    }

    // Link Aggregation (LAG) Tabelle (wenn Switch LAG-Gruppen besitzt)
    let lagTableHtml = '';
    if (isSelSwitch && lagGroups.length) {
      const lagRows = lagGroups.map((g) => {
        const modeText = LAG_MODE_LABELS[g.mode] || g.mode || '—';
        const memberNames = (g.members || []).map((m) => resolvePortName(selDev, m)).join(', ');
        const statusCls = g.status === 'up' ? 'up' : g.status === 'mismatch' ? 'mismatch' : 'down';
        const statusLabel = g.status === 'up' ? 'Aktiv' : g.status === 'mismatch' ? 'Konflikt' : 'Down';
        const chanName = String(g.name || `lag${g.group}`).replace(/^(?:po|lag)(\d+)$/i, 'lag$1');
        return `
          <tr>
            <td><b>${esc(chanName)}</b></td>
            <td>${esc(modeText)}</td>
            <td><code>${esc(memberNames || '—')}</code></td>
            <td>${esc(formatSpeedMbps(g.speedMbps))}</td>
            <td style="text-align:right"><span class="sim-lag-status ${statusCls}">${statusLabel}</span></td>
          </tr>
        `;
      }).join('');

      lagTableHtml = `
        <div class="sim-section">
          <div class="sim-sec-h"><span>Link Aggregation (LAG) · ${esc(selDev.name)}</span><span>${lagGroups.length}</span></div>
          <table class="sim-mini-table sim-lag-table">
            <thead><tr><th>Kanal</th><th>Modus</th><th>Mitglieder</th><th>Bandbreite</th><th style="text-align:right">Status</th></tr></thead>
            <tbody>${lagRows}</tbody>
          </table>
        </div>
      `;
    }

    const filterPillsHtml = LOG_FILTERS.map((f) => `
      <button type="button" class="sim-filter-pill${logFilter === f.id ? ' on' : ''}" aria-pressed="${logFilter === f.id}" data-log-filter="${esc(f.id)}">${esc(f.label)}</button>
    `).join('');

    box.innerHTML = `
      <div class="sim-log-head sim-log-bar">
        <div class="sim-filter-pills" role="group" aria-label="Protokoll filtern">
          ${filterPillsHtml}
        </div>
        <div style="display:flex;gap:5px;flex:none">
          <button type="button" class="btn sm" id="simExportAllPcap" title="Alle erfassten Pakete als PCAP für Wireshark exportieren">Alle PCAP</button>
          <button type="button" class="btn sm" id="simClearLog">Leeren</button>
        </div>
      </div>

      <div class="sim-log" id="simLogList">${itemsHtml}</div>

      ${selDev ? `
        <div class="sim-tables">
          ${routeTableHtml}
          ${ospfTableHtml}
          ${natTableHtml}
          ${dhcpTableHtml}
          ${aclTableHtml}
          ${ipv6TablesHtml}
          ${selDev.type === 'switch' || selDev.type === 'l3switch' || selDev.type === 'ap' ? `
            <div class="sim-section">
              <div class="sim-sec-h">
                <span>MAC-Adresstabelle · ${esc(selDev.name)} (${macEntries.length})</span>
                <button type="button" class="btn sm" id="simClearMacBtn" style="padding:1px 7px;min-width:0;font-size:11px" ${macEntries.length ? '' : 'disabled'}>Leeren</button>
              </div>
              <table class="sim-mac-table sim-mini-table">
                <thead><tr><th>VLAN</th><th>MAC</th><th>Port</th><th style="text-align:right">Ablauf</th></tr></thead>
                <tbody>${macHtml}</tbody>
              </table>
            </div>
          ` : ''}
          ${stpTableHtml}
          ${lagTableHtml}
          <div class="sim-section">
            <div class="sim-sec-h"><span>ARP-Tabelle · ${esc(selDev.name)}</span><span>${arpEntries.length}</span></div>
            <table class="sim-arp-table sim-mini-table">
              <thead><tr><th>IPv4</th><th>MAC-Adresse</th><th>Port</th></tr></thead>
              <tbody>${arpHtml}</tbody>
            </table>
          </div>
        </div>
      ` : ''}
    `;

    box.querySelectorAll('[data-log-filter]').forEach((btn) => {
      btn.onclick = () => {
        logFilter = btn.dataset.logFilter || 'all';
        renderLogPanel();
      };
    });
    $('#simExportAllPcap', box).onclick = () => {
      if (typeof sim.exportPcap !== 'function') {
        setCanvasHint('PCAP-Export wird nicht unterstützt.', 2600);
        return;
      }
      const bytes = sim.exportPcap();
      downloadPcapBytes(bytes, 'netzwerk-labor-capture.pcap');
      setCanvasHint('Alle erfassten Pakete als PCAP exportiert.', 2400);
    };
    $('#simClearLog', box).onclick = () => {
      eventFeed = [];
      sim.clearEventLog();
      updateLogBadge();
      renderLogPanel();
    };
    const clearMacBtn = $('#simClearMacBtn', box);
    if (clearMacBtn && selDev) {
      clearMacBtn.onclick = () => {
        sim.clearMacTable?.(selDev.id);
        renderLogPanel();
        setCanvasHint(`MAC-Adresstabelle auf ${selDev.name} geleert.`, 2000);
      };
    }

    const listEl = $('#simLogList', box);
    listEl.scrollTop = listEl.scrollHeight;
    listEl.onkeydown = (e) => {
      if ((e.key !== 'Enter' && e.key !== ' ') || !e.target.matches('.sim-log-item[role="button"]')) return;
      e.preventDefault();
      e.stopPropagation();
      e.target.click();
    };
    listEl.onclick = (e) => {
      const item = e.target.closest('.sim-log-item');
      if (!item) return;
      const pktId = item.dataset.logPkt;
      if (pktId) {
        openPacketInspector(pktId);
        return;
      }
      const devId = item.dataset.logDev;
      if (devId && sim.getTopology().devices.some((d) => d.id === devId)) {
        serialSession = null;
        selection = { kind: 'device', id: devId };
        renderCanvas();
        syncTerminalDevice();
        renderLogPanel();
      }
    };
  }

  /* ---------- Öffentliche Controller-Methoden ---------- */
  function isLabSolved(labId) {
    const entry = store.labs?.[labId];
    return Boolean(entry === true || entry?.solved);
  }

  function show(modeOrPresetId = 'sandbox') {
    const rawId = modeOrPresetId || 'sandbox';
    const labLookupId = rawId.startsWith('lab:') ? rawId.slice(4) : rawId;
    const lab = typeof getLabById === 'function' ? getLabById(labLookupId) : null;
    const resolvedModeId = lab ? `lab:${lab.id}` : rawId;
    currentModeId = resolvedModeId;
    view.hidden = false;
    onShow?.(resolvedModeId);

    if (lab) {
      activeLab = lab;
      loadedFromLab = true;
      syncLabModeUi();
      $('#simTabLab', view).hidden = false;
      $('#simCrumbMode', view).textContent = `Lab · ${lab.title}`;
      document.title = `${lab.title} · Lab · Netzwerk Labor`;
      const targetView = lab.initialView === 'rack' ? 'rack' : 'logical';
      if (activeView !== targetView) {
        setActiveView(targetView);
      }
      switchSlot(`lab:${lab.id}`);
      const savedDraft = store.drafts?.[`lab:${lab.id}`];
      // Only a draft that differs from the start counts as "your last state"
      const draft = savedDraft && JSON.stringify(savedDraft) !== JSON.stringify(validateTopologyJSON(clone(lab.startTopology)).data ?? lab.startTopology)
        ? savedDraft
        : null;
      applyTopologySnapshot(clone(draft || lab.startTopology), { refit: true, clearHistory: true });
      labPanel.setLab(lab, store.labs[lab.id] || null, labPanelOpts(lab));
      setActiveTab('lab');
      if (draft) setCanvasHint('Dein letzter Stand in diesem Lab ist wiederhergestellt. „Zurücksetzen“ lädt den Ausgangszustand.', 3600);
    } else {
      exitLabMode();
      const preset = starterById(rawId);
      if (preset) {
        // Templates always open fresh and never overwrite the sandbox
        switchSlot(null);
        loadedFromLab = true;
        $('#simCrumbMode', view).textContent = preset.title;
        document.title = `${preset.title} · Simulator · Netzwerk Labor`;
        applyTopologySnapshot(preset.topology, { refit: true, clearHistory: true });
      } else {
        switchSlot('sandbox');
        $('#simCrumbMode', view).textContent = 'Sandkasten';
        document.title = 'Sandkasten · Simulator · Netzwerk Labor';
        // Nach einem Lab-Besuch Sandbox-Autosave wiederherstellen; beim Erstbesuch 'two-subnets' laden
        const curTopo = sim.getTopology();
        if (loadedFromLab) {
          loadedFromLab = false;
          applyTopologySnapshot(store.autosave ? clone(store.autosave) : defaultStarterTopology(), { refit: true, clearHistory: true });
        } else if (!curTopo.devices.length && !store.autosave) {
          applyTopologySnapshot(defaultStarterTopology(), { refit: true, clearHistory: true });
        } else {
          $('#simTitle', view).textContent = curTopo.name || 'Netzwerk-Simulator';
          renderCanvas();
          if (activeView === 'logical') requestAnimationFrame(() => canvas.fitView());
          renderInspector();
          syncTerminalDevice();
          if (activeTab === 'log') renderLogPanel();
          if (activeTab === 'tools') toolsPanel.render();
          updateClockUi();
        }
      }
    }

    updatePlaybackUi();
    updateUndoUi();
    updateLogBadge();
    updateToolsBadge();
    renderTimelineBar();
    if (simMode === 'realtime' && playing) ensureClockRunning();
  }

  function hide() {
    if (view.hidden) return;
    flushAutosave();
    stopClockLoop();
    closePacketInspector();
    canvas.clearAnimations();
    canvas.cancelTransient();
    view.hidden = true;
  }

  function key(e) {
    if (view.hidden) return false;
    const k = e.key.toLowerCase();

    if ((e.metaKey || e.ctrlKey) && !e.altKey) {
      if (k === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo();
        return true;
      }
      if ((k === 'z' && e.shiftKey) || k === 'y') {
        e.preventDefault();
        redo();
        return true;
      }
      return false;
    }

    if (e.key === 'Escape') {
      if (!piOverlayEl.hidden) {
        closePacketInspector();
        e.preventDefault();
        return true;
      }
      if (canvas.cancelTransient()) {
        e.preventDefault();
        return true;
      }
      if (canvas.getMode() === 'cable') {
        setToolMode('select');
        e.preventDefault();
        return true;
      }
      if (selection) {
        selection = null;
        renderCanvas();
        renderInspector();
        e.preventDefault();
        return true;
      }
      return false;
    }

    if (e.key === ' ' || e.code === 'Space') {
      if (e.target.closest?.('button, a, summary')) return false;
      e.preventDefault();
      if (!e.repeat) $('#simPlayBtn', view).click();
      return true;
    }

    if (e.key === '.') {
      e.preventDefault();
      executeSingleStep();
      return true;
    }

    if (k === 'c' && !e.repeat) {
      e.preventDefault();
      setToolMode(canvas.getMode() === 'cable' ? 'select' : 'cable');
      return true;
    }

    if ((e.key === 'Delete' || e.key === 'Backspace') && selection) {
      e.preventDefault();
      pushUndo();
      if (selection.kind === 'device') sim.removeDevice(selection.id);
      else if (selection.kind === 'link') sim.removeLink(selection.id);
      selection = null;
      afterTopologyChange({ refit: false });
      return true;
    }

    return false;
  }

  function reloadState(nextState) {
    store = nextState !== undefined ? sanitizeStore(nextState) : readStore();
    if (nextState !== undefined) writeStore(store);
    simMode = store.prefs.mode || 'realtime';
    speed = store.prefs.speed || 1;
    if (store.autosave && saveSlot === 'sandbox') {
      loadedFromLab = false;
      applyTopologySnapshot(store.autosave, { refit: !view.hidden, clearHistory: true });
    }
    updatePlaybackUi();
    onProgressChange?.();
  }

  function getStateSummary() {
    const allLabs = LABS || [];
    const labDone = allLabs.filter((l) => isLabSolved(l.id)).length;
    return {
      savedCount: (store.savedTopologies || []).length,
      labDone,
      labTotal: allLabs.length,
    };
  }

  function labDiffClass(diff) {
    const d = String(diff || '').toLowerCase();
    if (d.includes('prüf') || d.includes('pruef') || d.includes('schwer') || d.includes('fortg')) return 'diff-pruefungsnah';
    if (d.includes('mittel')) return 'diff-mittel';
    return 'diff-einstieg';
  }

  /* ---------- Übersichtsseite (#/sim im #pageView) ---------- */
  function renderIndex(container) {
    store = readStore();
    const labs = LABS || [];
    const presets = STARTER_TOPOLOGIES || [];
    const saved = store.savedTopologies || [];
    const solvedCount = labs.filter((l) => isLabSolved(l.id)).length;

    const labCard = (lab) => {
      const prog = store.labs?.[lab.id];
      const solved = isLabSolved(lab.id);
      const score = Number.isFinite(prog?.bestScore) ? prog.bestScore : Number.isFinite(prog?.score) ? prog.score : 0;
      const maxPoints = Number.isFinite(prog?.maxPoints) && prog.maxPoints > 0
        ? prog.maxPoints
        : Number.isFinite(lab.maxPoints) && lab.maxPoints > 0
          ? lab.maxPoints
          : 100;
      const statusCls = solved ? 'is-solved' : score > 0 ? 'is-partial' : 'is-open';
      const statusTxt = solved
        ? `${icon('check', 12)} Gelöst · ${Math.max(score, maxPoints)}/${maxPoints} P`
        : score > 0
          ? `Teilweise · ${score}/${maxPoints} P`
          : 'Offen';
      const diffLabel = lab.difficulty || 'Einstieg';
      const durLabel = lab.durationMin ? `~${lab.durationMin} Min.` : '';
      return `
        <a class="card sim-preset-card sim-lab-idx-card${solved ? ' is-solved' : ''}" href="#/sim/lab/${esc(lab.id)}">
          <div class="sim-lab-idx-top">
            <span class="sim-lab-diff ${labDiffClass(diffLabel)}">${esc(diffLabel)}</span>
            ${durLabel ? `<span class="sim-lab-dur">${icon('clock', 12)} ${esc(durLabel)}</span>` : ''}
            <span class="sim-lab-status-pill ${statusCls}">${statusTxt}</span>
          </div>
          <h3>${esc(lab.title)}</h3>
          ${lab.subtitle ? `<small>${esc(lab.subtitle)}</small>` : ''}
          <p>${esc(lab.desc || lab.scenario || '')}</p>
          <div class="sim-preset-foot">
            <span>${(lab.tasks || []).length || (lab.checks || []).length || 0} Teilaufgaben · Auto-Prüfung</span>
            <span>${solved ? 'Erneut öffnen →' : 'Lab starten →'}</span>
          </div>
        </a>
      `;
    };

    // Nach Thema gruppiert, innerhalb des Themas vom Einstieg bis prüfungsnah
    const topicSections = LAB_TOPICS.map((topic) => {
      const own = labs.filter((l) => l.topic === topic.id);
      const done = own.filter((l) => isLabSolved(l.id)).length;
      const lessons = topic.lessons.map((id) => LIVE.find((l) => l.id === id)).filter(Boolean);
      return `
        <section class="sim-topic" id="thema-${esc(topic.id)}" aria-labelledby="themaTitel-${esc(topic.id)}">
          <div class="sim-topic-head">
            <h3 id="themaTitel-${esc(topic.id)}">${esc(topic.title)}</h3>
            <span class="sim-topic-count${done === own.length ? ' is-done' : ''}">${done === own.length ? icon('check', 12) : ''} ${done}/${own.length} gelöst</span>
          </div>
          <p class="sim-topic-lessons">Lektionen dazu: ${lessons.map((l) => `<a href="#/l/${esc(l.id)}/1">${esc(l.title)}</a>`).join(' · ')}</p>
          <div class="sim-lab-grid">${own.map(labCard).join('')}</div>
        </section>
      `;
    }).join('');

    const presetCards = presets.map((p) => {
      const devs = p.topology?.devices?.length || 0;
      const links = p.topology?.links?.length || 0;
      return `
        <a class="card sim-preset-card" href="#/sim/preset/${esc(p.id)}">
          <h3>${esc(p.title)}</h3>
          <small>${esc(p.subtitle || '')}</small>
          <p>${esc(p.desc || '')}</p>
          <div class="sim-preset-foot">
            <span>${devs} Geräte · ${links} Kabel</span>
            <span>Öffnen →</span>
          </div>
        </a>
      `;
    }).join('');

    const savedSection = saved.length
      ? `
        <h2 class="sim-section-h page-h">GESPEICHERTE TOPOLOGIEN (${saved.length})</h2>
        <div class="sim-saved-grid sim-saved-list">
          ${saved.map((s) => `
            <div class="card sim-preset-card" data-saved-id="${esc(s.id)}">
              <h3>${esc(s.name)}</h3>
              <small>Gespeichert am ${esc(new Date(s.savedAt).toLocaleDateString('de-DE'))}</small>
              <p>${s.topology?.devices?.length || 0} Geräte · ${s.topology?.links?.length || 0} Kabel</p>
              <div class="sim-preset-foot">
                <button type="button" class="btn sm go sim-open-saved" data-open-saved="${esc(s.id)}">Öffnen →</button>
                <button type="button" class="btn sm danger sim-del-saved" data-del-saved="${esc(s.id)}">Löschen</button>
              </div>
            </div>
          `).join('')}
        </div>
      `
      : '';

    container.innerHTML = `
      <section class="sim-hero">
        <div>
          <small class="kicker">NETZWERK-SIMULATOR · LERNMODUS &amp; SANDBOX</small>
          <h1>Eigene Netze bauen, im 19"-Rack patchen &amp; Labs lösen</h1>
          <p class="lede">Baue Netze logisch oder direkt im physischen 19"-Schrank, konfiguriere VLANs, OSPF, DHCP, DNS, NAT/PAT, ACLs sowie IPv4 &amp; IPv6, prüfe Pakete im Byte-Inspektor (inkl. PCAP-Export) und trainiere mit ${labs.length} geführten FISI-Labs mit automatischer Auswertung.</p>
          <div class="sim-hero-actions">
            <a class="btn go" href="#/sim/sandbox">Freie Sandbox öffnen →</a>
            <button type="button" class="btn" id="simIdxImportBtn">JSON importieren</button>
            <input type="file" id="simIdxImportFile" accept=".json,application/json" hidden>
          </div>
          <div id="simIdxMsg" style="margin-top:8px;font-size:12px;font-weight:700;color:var(--rust)"></div>
        </div>
      </section>

      ${labs.length ? `
        <div class="sim-sec-h sim-section-h page-h">
          <h2>GEFÜHRTE FISI-LABS (${labs.length})</h2>
          <span>${solvedCount}/${labs.length} gelöst · automatische Auswertung</span>
        </div>
        <p class="sim-topic-intro">Jedes Thema beginnt mit einem Einstieg und endet prüfungsnah. Fang dort an, wo du in den Lektionen gerade bist.</p>
        ${topicSections}
      ` : ''}

      <h2 class="sim-section-h page-h">STARTER-TOPOLOGIEN (${presets.length})</h2>
      <div class="sim-preset-grid">${presetCards}</div>

      ${savedSection}
    `;

    // JSON-Import auf der Übersichtsseite
    const idxFile = $('#simIdxImportFile', container);
    $('#simIdxImportBtn', container).onclick = () => {
      idxFile.value = '';
      idxFile.click();
    };
    idxFile.onchange = async () => {
      const file = idxFile.files?.[0];
      if (!file) return;
      const msg = $('#simIdxMsg', container);
      try {
        const raw = JSON.parse(await file.text());
        const res = validateTopologyJSON(raw);
        if (!res.ok) {
          msg.textContent = `Ungültige Topologie: ${res.error}`;
          return;
        }
        exitLabMode();
        switchSlot('sandbox');
        loadedFromLab = false;
        store.autosave = res.data;
        writeStore(store);
        applyTopologySnapshot(res.data, { refit: true, clearHistory: true });
        location.hash = '#/sim/sandbox';
      } catch {
        msg.textContent = 'Datei konnte nicht als JSON gelesen werden.';
      }
    };

    // Gespeicherte Topologien öffnen / löschen
    container.querySelectorAll('[data-open-saved]').forEach((btn) => {
      btn.onclick = () => {
        const item = store.savedTopologies.find((s) => s.id === btn.dataset.openSaved);
        if (!item) return;
        exitLabMode();
        switchSlot('sandbox');
        loadedFromLab = false;
        store.autosave = clone(item.topology);
        writeStore(store);
        applyTopologySnapshot(item.topology, { refit: true, clearHistory: true });
        location.hash = '#/sim/sandbox';
      };
    });
    container.querySelectorAll('[data-del-saved]').forEach((btn) => {
      btn.onclick = () => {
        store.savedTopologies = store.savedTopologies.filter((s) => s.id !== btn.dataset.delSaved);
        writeStore(store);
        onProgressChange?.();
        renderIndex(container);
      };
    });
  }

  return {
    show,
    hide,
    renderIndex,
    key,
    reloadState,
    getStateSummary,
    isLabSolved,
    getLabsForLesson(lessonId) {
      return typeof getLabsForLesson === 'function' ? getLabsForLesson(lessonId) : [];
    },
    get labs() {
      return LABS || [];
    },
    get presets() {
      return STARTER_TOPOLOGIES || [];
    },
    get visible() {
      return !view.hidden;
    },
  };
}
