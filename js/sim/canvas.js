/* =========================================================================
   Netzwerk Labor · Simulator: Interaktiver 2D-SVG-Topologie-Editor
   Zink-Design (shadcn/ui), 0 externe Abhängigkeiten, flüssig bei 50+ Geräten.
   ========================================================================= */

const SVG_NS = 'http://www.w3.org/2000/svg';
const GRID = 10;
const MIN_SCALE = 0.3;
const MAX_SCALE = 2.5;
const PORT_OFFSET = 64;
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const CABLE_META = {
  auto: { id: 'auto', label: 'Auto', color: '#2563eb', pill: '', sheen: false },
  straight: { id: 'straight', label: 'Patch (RJ-45)', color: '#2563eb', pill: '', sheen: false },
  crossover: { id: 'crossover', label: 'Crossover', color: '#0d9488', pill: '', sheen: false },
  'fiber-sm': { id: 'fiber-sm', label: 'Glasfaser SM', color: '#d97706', pill: 'SM', sheen: true },
  'fiber-mm': { id: 'fiber-mm', label: 'Glasfaser MM', color: '#0891b2', pill: 'MM', sheen: true },
  console: { id: 'console', label: 'Konsole (RS-232)', color: '#0284c7', pill: 'CON', sheen: false },
  serial: { id: 'serial', label: 'Seriell WAN', color: '#dc2626', pill: 'WAN', sheen: false },
};

export function inferPortMedia(iface) {
  const raw = String(iface?.media || '').toLowerCase();
  if (raw === 'sfp-1g' || raw === 'sfp-10g' || raw === 'fiber' || raw === 'sfp' || raw === 'sfp+' || raw === 'optical') return 'fiber';
  if (raw === 'console' || raw === 'rs232') return 'console';
  if (raw === 'serial-wan' || raw === 'serial' || raw === 'wan') return 'serial';
  if (raw === 'wifi' || raw === 'wlan') return 'wifi';
  if (raw === 'rj45-100m' || raw === 'rj45-1g' || raw === 'copper' || raw === 'rj45' || raw === 'ethernet') return 'copper';
  const name = String(iface?.name || iface?.id || '').toLowerCase();
  if (/^sfp|^fo|^opt/.test(name)) return 'fiber';
  if (/^con|^tty|^rs232/.test(name)) return 'console';
  if (/^ser|^s\d|^wan/.test(name)) return 'serial';
  if (/^wlan|^wifi/.test(name)) return 'wifi';
  return 'copper';
}

export function formatPortMediaLabel(iface) {
  const raw = String(iface?.media || '').toLowerCase();
  if (raw === 'rj45-100m') return '100M RJ-45';
  if (raw === 'rj45-1g') return '1G RJ-45';
  if (raw === 'sfp-1g') return '1G SFP';
  if (raw === 'sfp-10g') return '10G SFP+';
  if (raw === 'console') return 'Konsole';
  if (raw === 'serial-wan') return 'Seriell WAN';
  if (raw === 'wifi') return 'WLAN';
  const media = inferPortMedia(iface);
  if (media === 'console') return 'Konsole';
  if (media === 'serial') return 'Seriell WAN';
  if (media === 'wifi') return 'WLAN';
  const spd = Number(iface?.speedMbps) || 1000;
  const spdText = spd >= 1000
    ? `${Number.isInteger(spd / 1000) ? spd / 1000 : (spd / 1000).toFixed(1)}G`
    : `${spd}M`;
  return media === 'fiber' ? `${spdText} SFP` : `${spdText} RJ-45`;
}

function checkPortForCable(iface, cableType) {
  const media = inferPortMedia(iface);
  if (media === 'wifi') {
    return { ok: false, reason: 'WLAN-Port (kabellos)' };
  }
  if (!cableType || cableType === 'auto') return { ok: true };
  if (cableType === 'straight' || cableType === 'crossover') {
    return media === 'copper' ? { ok: true } : { ok: false, reason: 'Nur RJ-45 Kupferport' };
  }
  if (cableType === 'fiber-sm' || cableType === 'fiber-mm') {
    return media === 'fiber' ? { ok: true } : { ok: false, reason: 'Nur SFP-Glasfaserport' };
  }
  if (cableType === 'console') {
    return media === 'console' ? { ok: true } : { ok: false, reason: 'Nur Konsolen-Port' };
  }
  if (cableType === 'serial') {
    return media === 'serial' ? { ok: true } : { ok: false, reason: 'Nur Seriell-WAN-Port' };
  }
  return { ok: true };
}

function formatFaultSummary(link) {
  const f = link?.faults || {};
  if (f.cableCut || link?.cableCut) {
    return { text: '✂ Kabelbruch', cut: true };
  }
  const parts = [];
  const lat = Number(f.latencyMs) || 0;
  const jit = Number(f.jitterMs) || 0;
  const loss = Number(f.lossPct) || 0;
  const bw = Number(f.bandwidthMbps) || 0;
  const mtu = Number(f.mtu) || 0;
  if (lat > 0 && jit > 0) parts.push(`${Math.round(lat)}±${Math.round(jit)}ms`);
  else if (lat > 0) parts.push(`${Math.round(lat)}ms`);
  else if (jit > 0) parts.push(`±${Math.round(jit)}ms`);
  if (loss > 0) parts.push(`${loss}%`);
  if (bw > 0) parts.push(bw >= 1000 ? `${+(bw / 1000).toFixed(1)}G` : `${bw}M`);
  if (mtu > 0 && mtu !== 1500) parts.push(`MTU ${mtu}`);
  if (!parts.length) return null;
  return { text: `⚡ ${parts.join(' · ')}`, cut: false };
}

export const DEVICE_META = {
  pc: {
    type: 'pc',
    label: 'PC',
    short: 'PC',
    tint: '#f0fdf4',
    l3: true,
    host: true,
    desc: 'Arbeitsplatzrechner (Linux-Shell)',
  },
  server: {
    type: 'server',
    label: 'Server',
    short: 'SRV',
    tint: '#dbeafe',
    l3: true,
    host: true,
    desc: 'Server-Host (Linux-Shell)',
  },
  switch: {
    type: 'switch',
    label: 'Switch',
    short: 'SW',
    tint: '#dcfce7',
    l3: false,
    host: false,
    desc: 'Layer-2-Switch (MAC-Lernen)',
  },
  l3switch: {
    type: 'l3switch',
    label: 'L3-Switch',
    short: 'L3',
    tint: '#ccfbf1',
    l3: true,
    host: false,
    desc: 'Layer-3-Switch (Switching & Routing)',
  },
  router: {
    type: 'router',
    label: 'Router',
    short: 'R',
    tint: '#dbeafe',
    l3: true,
    host: false,
    desc: 'IPv4-Router (Subnetz-Übergang)',
  },
  firewall: {
    type: 'firewall',
    label: 'Firewall',
    short: 'FW',
    tint: '#ffe4e6',
    l3: true,
    host: false,
    desc: 'Netzwerk-Firewall (WAN / LAN / DMZ)',
  },
  ap: {
    type: 'ap',
    label: 'AP',
    short: 'AP',
    tint: '#ede9fe',
    l3: false,
    host: false,
    desc: 'Wireless Access Point',
  },
  hub: {
    type: 'hub',
    label: 'Hub',
    short: 'HUB',
    tint: '#fef3c7',
    l3: false,
    host: false,
    desc: 'Layer-1-Hub (flutet alle Ports)',
  },
  cloud: {
    type: 'cloud',
    label: 'Cloud',
    short: 'WAN',
    tint: '#f4f4f5',
    l3: true,
    host: false,
    desc: 'Externes Netz / WAN-Wolke',
  },
};

export const DEVICE_ORDER = [
  'pc',
  'server',
  'switch',
  'l3switch',
  'router',
  'firewall',
  'ap',
  'hub',
  'cloud',
];

const VLAN_PALETTE = [
  { bg: '#dcfce7', fg: '#15803d', stroke: '#16a34a' }, // grün (z. B. VLAN 10)
  { bg: '#ede9fe', fg: '#6d28d9', stroke: '#7c3aed' }, // violett (z. B. VLAN 20)
  { bg: '#dbeafe', fg: '#1d4ed8', stroke: '#2563eb' }, // blau (z. B. VLAN 30)
  { bg: '#ffedd5', fg: '#c2410c', stroke: '#ea580c' }, // orange (z. B. VLAN 40)
  { bg: '#fef3c7', fg: '#b45309', stroke: '#d97706' }, // amber
  { bg: '#ffe4e6', fg: '#be123c', stroke: '#dc2626' }, // rot
];

const VLAN_FIXED = {
  1: { bg: '#f4f4f5', fg: '#52525b', stroke: '#a1a1aa' },
  10: VLAN_PALETTE[0],
  20: VLAN_PALETTE[1],
  30: VLAN_PALETTE[2],
  40: VLAN_PALETTE[3],
  99: VLAN_PALETTE[4],
};

export function vlanTone(vlanId) {
  const id = Number(vlanId) || 1;
  if (VLAN_FIXED[id]) return VLAN_FIXED[id];
  const idx = Math.abs(Math.floor(id / 10) + (id % 7)) % VLAN_PALETTE.length;
  return VLAN_PALETTE[idx];
}

function isSwitchType(type) {
  return type === 'switch' || type === 'l3switch';
}

function lookupEntry(mapOrObj, key) {
  if (!mapOrObj || key == null) return undefined;
  if (mapOrObj instanceof Map) return mapOrObj.get(key);
  return mapOrObj[key];
}

function lookupStpPort(stpState, iface, ifaceId) {
  if (!stpState || !stpState.enabled || !stpState.ports) return null;
  return (
    stpState.ports[ifaceId] ||
    (iface?.id ? stpState.ports[iface.id] : null) ||
    (iface?.name ? stpState.ports[iface.name] : null) ||
    null
  );
}

function findLagForIface(lagList, iface, ifaceId) {
  if (!Array.isArray(lagList) || !lagList.length) return null;
  for (const g of lagList) {
    const members = g.members || [];
    if (
      members.includes(ifaceId) ||
      (iface?.id && members.includes(iface.id)) ||
      (iface?.name && members.includes(iface.name)) ||
      (iface?.channelGroup && g.group === iface.channelGroup)
    ) {
      return g;
    }
  }
  return null;
}

/**
 * Liefert das SVG-Markup (ViewBox -24 -24 48 48) für jeden der 9 Gerätetypen.
 */
export function deviceIconInner(type) {
  const fill = '#ffffff';
  const ink = '#18181b';
  const tint = DEVICE_META[type]?.tint || '#f4f4f5';

  switch (type) {
    case 'pc':
      return `
        <rect x="-17" y="-16" width="34" height="23" rx="3.5" fill="${fill}" stroke="${ink}" stroke-width="1.6"/>
        <rect x="-13.5" y="-12.5" width="27" height="16" rx="1.8" fill="${tint}" stroke="${ink}" stroke-width="1.2"/>
        <path d="M-9 -6h9M-9 -2h14" stroke="${ink}" stroke-width="1.3" stroke-linecap="round"/>
        <path d="M-5 7h10l2 6H-7z" fill="${fill}" stroke="${ink}" stroke-width="1.5" stroke-linejoin="round"/>
        <path d="M-11 13h22" stroke="${ink}" stroke-width="1.8" stroke-linecap="round"/>
      `;
    case 'server':
      return `
        <rect x="-14" y="-18" width="28" height="36" rx="4" fill="${fill}" stroke="${ink}" stroke-width="1.6"/>
        <rect x="-10" y="-13" width="20" height="7" rx="1.5" fill="${tint}" stroke="${ink}" stroke-width="1.2"/>
        <rect x="-10" y="-3" width="20" height="7" rx="1.5" fill="${tint}" stroke="${ink}" stroke-width="1.2"/>
        <rect x="-10" y="7" width="20" height="7" rx="1.5" fill="${tint}" stroke="${ink}" stroke-width="1.2"/>
        <circle cx="6.5" cy="-9.5" r="1.4" fill="#16a34a"/>
        <circle cx="6.5" cy="0.5" r="1.4" fill="#16a34a"/>
        <circle cx="6.5" cy="10.5" r="1.4" fill="#d97706"/>
        <path d="M-7 -9.5h8M-7 0.5h8M-7 10.5h8" stroke="${ink}" stroke-width="1.2" stroke-linecap="round"/>
      `;
    case 'switch':
      return `
        <rect x="-20" y="-13" width="40" height="26" rx="4.5" fill="${fill}" stroke="${ink}" stroke-width="1.6"/>
        <rect x="-16.5" y="-9.5" width="33" height="19" rx="2.5" fill="${tint}" stroke="${ink}" stroke-width="1.1"/>
        <path d="M-11 -4h14m-3 -3 3 3-3 3M11 4H-3m3 -3-3 3 3 3" fill="none" stroke="${ink}" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>
      `;
    case 'l3switch':
      return `
        <rect x="-19" y="-17" width="38" height="34" rx="5" fill="${fill}" stroke="${ink}" stroke-width="1.6"/>
        <rect x="-15.5" y="-13.5" width="31" height="27" rx="3" fill="${tint}" stroke="${ink}" stroke-width="1.1"/>
        <circle cx="0" cy="0" r="7.5" fill="${fill}" stroke="${ink}" stroke-width="1.3"/>
        <path d="M0 -11v4M0 7v4M-11 0h4M7 0h4" stroke="${ink}" stroke-width="1.6" stroke-linecap="round"/>
        <text x="0" y="3" text-anchor="middle" font-size="8.5" font-weight="800" fill="${ink}">L3</text>
      `;
    case 'router':
      return `
        <circle cx="0" cy="0" r="19" fill="${fill}" stroke="${ink}" stroke-width="1.6"/>
        <circle cx="0" cy="0" r="15.2" fill="${tint}" stroke="${ink}" stroke-width="1.1"/>
        <path d="M0 -12v7m-2.5 -2.5L0 -5l2.5 -2.5M0 12V5m-2.5 2.5L0 5l2.5 2.5M-12 0h7m-2.5 -2.5L-5 0l-2.5 2.5M12 0H5m2.5 -2.5L5 0l2.5 2.5"
              fill="none" stroke="${ink}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
      `;
    case 'firewall':
      return `
        <rect x="-18" y="-15" width="36" height="30" rx="4.5" fill="${fill}" stroke="${ink}" stroke-width="1.6"/>
        <rect x="-14.5" y="-11.5" width="29" height="23" rx="2.5" fill="${tint}" stroke="${ink}" stroke-width="1.1"/>
        <path d="M-14.5 -4h29M-14.5 4h29M-5 -11.5v7.5M5 -11.5v7.5M0 -4v8M-9 -4v8M9 -4v8M-5 4v7.5M5 4v7.5"
              stroke="${ink}" stroke-width="1.2"/>
        <path d="M0 -7c2.4 2.8 3.6 5.2 3.6 7.4a3.6 3.6 0 1 1-7.2 0c0-2.2 1.2-4.6 3.6-7.4z" fill="#dc2626" stroke="${ink}" stroke-width="1.1"/>
      `;
    case 'ap':
      return `
        <path d="M-11 -11a15 15 0 0 1 22 0M-7 -7a9.5 9.5 0 0 1 14 0" fill="none" stroke="${ink}" stroke-width="1.6" stroke-linecap="round"/>
        <circle cx="0" cy="-3.5" r="2" fill="${ink}"/>
        <rect x="-18" y="2" width="36" height="14" rx="4" fill="${fill}" stroke="${ink}" stroke-width="1.6"/>
        <rect x="-14" y="5" width="28" height="8" rx="2" fill="${tint}" stroke="${ink}" stroke-width="1.1"/>
        <circle cx="-8" cy="9" r="1.4" fill="#16a34a"/>
        <circle cx="-3" cy="9" r="1.4" fill="#16a34a"/>
      `;
    case 'hub':
      return `
        <rect x="-20" y="-12" width="40" height="24" rx="4" fill="${fill}" stroke="${ink}" stroke-width="1.6"/>
        <rect x="-16.5" y="-8.5" width="33" height="17" rx="2" fill="${tint}" stroke="${ink}" stroke-width="1.1"/>
        <path d="M-12 0h24" stroke="${ink}" stroke-width="1.8" stroke-linecap="round"/>
        <circle cx="-10" cy="0" r="2.2" fill="${fill}" stroke="${ink}" stroke-width="1.2"/>
        <circle cx="-3.3" cy="0" r="2.2" fill="${fill}" stroke="${ink}" stroke-width="1.2"/>
        <circle cx="3.3" cy="0" r="2.2" fill="${fill}" stroke="${ink}" stroke-width="1.2"/>
        <circle cx="10" cy="0" r="2.2" fill="${fill}" stroke="${ink}" stroke-width="1.2"/>
      `;
    case 'cloud':
      return `
        <path d="M-13 11h26a8 8 0 0 0 1.4-15.8A10.5 10.5 0 0 0-5.8-8.2 7.5 7.5 0 0 0-16.5-2.5 7 7 0 0 0-13 11z"
              fill="${tint}" stroke="${ink}" stroke-width="1.7" stroke-linejoin="round"/>
        <path d="M-8 4h16" stroke="${ink}" stroke-width="1.2" stroke-linecap="round" stroke-dasharray="2 3"/>
      `;
    default:
      return `<rect x="-16" y="-16" width="32" height="32" rx="5" fill="${fill}" stroke="${ink}" stroke-width="1.6"/>`;
  }
}

export function deviceIconSvg(type, size = 22) {
  return `<svg width="${size}" height="${size}" viewBox="-24 -24 48 48" aria-hidden="true">${deviceIconInner(type)}</svg>`;
}

function el(tag, attrs = {}, parent = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (parent) parent.appendChild(node);
  return node;
}

function snap(v) {
  return Math.round(v / GRID) * GRID;
}

function maskToPrefix(mask) {
  if (!mask) return '';
  if (/^\/?\d{1,2}$/.test(String(mask))) return String(mask).replace(/^\//, '');
  const parts = String(mask).split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return '';
  let bits = 0;
  for (const p of parts) {
    let x = p;
    for (let i = 7; i >= 0; i--) {
      if ((x >> i) & 1) bits++;
    }
  }
  return String(bits);
}

function primaryIpLabel(device) {
  const ifaces = device.interfaces || [];
  const physIps = ifaces.filter((i) => !i.parentId && !i.isSvi && i.ip);
  const logIps = ifaces.filter((i) => (i.parentId || i.isSvi) && i.ip);
  const ips = physIps.length ? [...physIps, ...logIps] : logIps;
  if (!ips.length) return '';
  const first = ips[0];
  const pfx = maskToPrefix(first.mask);
  const base = pfx ? `${first.ip}/${pfx}` : first.ip;
  return ips.length > 1 ? `${base} +${ips.length - 1}` : base;
}

function abbreviateIpv6(raw) {
  const s = String(raw || '');
  if (s.length <= 18) return s;
  const slash = s.indexOf('/');
  if (slash > 0) {
    const addr = s.slice(0, slash);
    const pfx = s.slice(slash);
    if (addr.length > 13) {
      const tail = addr.includes('::') ? addr.slice(addr.lastIndexOf('::')) : addr.slice(-4);
      const headBudget = Math.max(6, 17 - pfx.length - tail.length);
      if (headBudget + tail.length + 1 < addr.length) {
        return `${addr.slice(0, headBudget)}…${tail}${pfx}`;
      }
    }
    return `${addr.slice(0, Math.max(8, 17 - pfx.length))}…${pfx}`;
  }
  return `${s.slice(0, 16)}…`;
}

function primaryIpv6Info(device) {
  const ifaces = device.interfaces || [];
  const physV6 = ifaces.filter((i) => !i.parentId && !i.isSvi && i.ipv6);
  const logV6 = ifaces.filter((i) => (i.parentId || i.isSvi) && i.ipv6);
  const list = physV6.length ? [...physV6, ...logV6] : logV6;
  if (!list.length) return { text: '', fullList: [] };
  const compact = abbreviateIpv6(list[0].ipv6);
  const text = list.length > 1 ? `${compact} +${list.length - 1}` : compact;
  return {
    text,
    fullList: list.map((i) => `${i.name}: ${i.ipv6}`),
  };
}

function countCollection(col) {
  if (!col) return 0;
  if (Array.isArray(col)) return col.length;
  if (typeof col === 'object') return Object.keys(col).length;
  return 0;
}

function deviceServiceBadges(device) {
  const all = [];
  if (device.ospf?.enabled) all.push({ key: 'ospf', label: 'OSPF' });
  if (device.nat?.enabled) all.push({ key: 'nat', label: 'NAT' });
  const hasAcl = countCollection(device.acls) > 0 ||
    (device.interfaces || []).some((i) => Boolean(i.aclIn || i.aclOut));
  if (hasAcl) all.push({ key: 'acl', label: 'ACL' });
  if (countCollection(device.dhcpPools) > 0) all.push({ key: 'dhcp', label: 'DHCP' });
  if (countCollection(device.dnsRecords) > 0) all.push({ key: 'dns', label: 'DNS' });
  const hasV6 = (device.interfaces || []).some((i) => Boolean(i.ipv6 || i.raPrefix)) ||
    (Array.isArray(device.routes6) && device.routes6.length > 0);
  if (hasV6) all.push({ key: 'ipv6', label: 'IPv6' });

  if (all.length <= 3) return { visible: all, all };
  return {
    visible: [...all.slice(0, 3), { key: 'more', label: `+${all.length - 3}` }],
    all,
  };
}

function getFreeInterfaces(topology, deviceId) {
  const dev = topology.devices.find((d) => d.id === deviceId);
  if (!dev) return [];
  const used = new Set();
  for (const l of topology.links) {
    if (l.a.deviceId === deviceId) used.add(l.a.ifaceId);
    if (l.b.deviceId === deviceId) used.add(l.b.ifaceId);
  }
  return dev.interfaces.filter((i) => !i.parentId && !i.isSvi && !used.has(i.id));
}

function linkEffectiveUp(topology, link) {
  if (!link.up || link.faults?.cableCut || link.cableCut) return false;
  const devA = topology.devices.find((d) => d.id === link.a.deviceId);
  const devB = topology.devices.find((d) => d.id === link.b.deviceId);
  const ifA = devA?.interfaces.find((i) => i.id === link.a.ifaceId);
  const ifB = devB?.interfaces.find((i) => i.id === link.b.ifaceId);
  return Boolean(ifA?.up !== false && ifB?.up !== false);
}

/**
 * Erzeugt die interaktive 2D-SVG-Arbeitsfläche innerhalb von `container` (.sim-canvas-wrap).
 */
export function createCanvas(container, callbacks = {}) {
  const {
    onSelect = () => {},
    onMoveDevice = () => {},
    onDropDevice = () => {},
    onCreateLink = () => {},
    onInspectPacket = () => {},
    validateCable = null,
    onHint = () => {},
    onCancelMode = () => {},
  } = callbacks;

  const svg = el('svg', {
    class: 'sim-svg mode-select',
    role: 'application',
    'aria-label': 'Netzwerk-Topologie Arbeitsfläche',
  });

  // Grid & Defs
  const defs = el('defs', {}, svg);
  const pat = el('pattern', {
    id: 'simGridPattern',
    width: '24',
    height: '24',
    patternUnits: 'userSpaceOnUse',
  }, defs);
  el('path', {
    d: 'M 24 0 L 0 0 0 24',
    fill: 'none',
    stroke: '#e4e4e7',
    'stroke-width': '0.8',
  }, pat);
  el('circle', { cx: '0', cy: '0', r: '1.1', fill: '#d4d4d8' }, pat);

  // Hintergrund-Rechteck im Weltkoordinatensystem für sanftes Mitbewegen des Rasters
  const viewport = el('g', { class: 'sim-viewport' }, svg);
  const gridBg = el('rect', {
    class: 'sim-grid',
    x: '-4000',
    y: '-4000',
    width: '8000',
    height: '8000',
    fill: 'url(#simGridPattern)',
  }, viewport);
  const linksLayer = el('g', { class: 'sim-links' }, viewport);
  const lagLayer = el('g', { class: 'sim-lags' }, viewport);
  const cableLayer = el('g', { class: 'sim-cable-layer' }, viewport);
  const nodesLayer = el('g', { class: 'sim-nodes' }, viewport);
  const packetsLayer = el('g', { class: 'sim-packets' }, viewport);

  container.prepend(svg);

  // Layer-2-Legende (kompakt in der Ecke)
  const legendEl = document.createElement('div');
  legendEl.className = 'sim-legend';
  legendEl.setAttribute('aria-label', 'Legende Layer 2');
  legendEl.innerHTML = `
    <span class="sim-leg-item"><b class="sim-leg-pill stp-rp">RP</b> Root</span>
    <span class="sim-leg-item"><b class="sim-leg-pill stp-dp">DP</b> Desig.</span>
    <span class="sim-leg-item"><b class="sim-leg-pill stp-blk">BLK</b> Block.</span>
    <span class="sim-leg-item"><b class="sim-leg-pill leg-trunk">802.1Q</b> Trunk</span>
    <span class="sim-leg-item"><b class="sim-leg-pill leg-lag">lag#</b> LAG</span>
  `;
  container.appendChild(legendEl);

  // Port-Auswahl Popover (für Kabel-Werkzeug)
  const popover = document.createElement('div');
  popover.className = 'sim-port-popover';
  popover.hidden = true;
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', 'Port wählen');
  container.appendChild(popover);

  // Zustand
  let topology = { devices: [], links: [] };
  let selection = null; // { kind: 'device' | 'link', id: string } | null
  let lastMeta = {}; // { stpStates, lagGroups }
  let mode = 'select'; // 'select' | 'cable'
  let selectedCableType = 'auto'; // 'auto' | 'straight' | 'crossover' | 'fiber-sm' | 'fiber-mm' | 'console' | 'serial'
  let placingType = null; // Gerätetyp für Klick-Platzieren (Touch/Trackpad-Fallback)
  let cableSource = null; // { deviceId, ifaceId } | null
  let cablePreviewLine = null;
  let speed = 1;
  let spaceDown = false;

  // Viewport-Transformation
  const vp = { tx: 40, ty: 40, k: 1 };

  // DOM-Referenzen für schnelles Live-Dragging ohne komplettes Neuzeichnen
  const nodeEls = new Map(); // deviceId -> { g, x, y, hasRoot, bottomExtent }
  const linkEls = new Map(); // linkId -> { link, g, line, sheen, hit, midBadges, isUp, portA, portB, halfWA, halfWB, curveOffset, geom }
  let lagEls = []; // Array<{ devAId, devBId, g, perpOffset }>

  // Laufende Paket-Animationen
  let animations = [];
  let simClock = null;
  let dropBadges = [];
  let rafId = 0;

  function applyTransform() {
    viewport.setAttribute('transform', `translate(${vp.tx.toFixed(1)}, ${vp.ty.toFixed(1)}) scale(${vp.k.toFixed(4)})`);
    // Kleiner Maßstab (Handy): Beschriftungen gegensteuern, damit Namen lesbar bleiben
    svg.style.setProperty('--lbl', Math.max(1, Math.min(2.1, 0.84 / vp.k)).toFixed(3));
  }

  function clientToWorld(clientX, clientY) {
    const r = svg.getBoundingClientRect();
    return {
      x: (clientX - r.left - vp.tx) / vp.k,
      y: (clientY - r.top - vp.ty) / vp.k,
    };
  }

  function worldToClientOffset(wx, wy) {
    return {
      x: wx * vp.k + vp.tx,
      y: wy * vp.k + vp.ty,
    };
  }

  function updateCursorClasses() {
    svg.classList.toggle('mode-select', mode === 'select' && !placingType);
    svg.classList.toggle('mode-cable', mode === 'cable');
    svg.classList.toggle('mode-pan', spaceDown);
    svg.classList.toggle('mode-place', Boolean(placingType));
  }

  let popoverReturn = null;
  function hidePopover() {
    if (popover.contains(document.activeElement) && popoverReturn?.isConnected) popoverReturn.focus({ preventScroll: true });
    popoverReturn = null;
    popover.hidden = true;
    popover.innerHTML = '';
  }

  function clearCableState(emitHint = true) {
    cableSource = null;
    if (cablePreviewLine) {
      cablePreviewLine.remove();
      cablePreviewLine = null;
    }
    hidePopover();
    for (const { g } of nodeEls.values()) g.classList.remove('cable-src');
    if (emitHint) {
      if (mode === 'cable') onHint('Kabel-Modus: Startgerät anklicken (Esc zum Beenden).');
      else if (placingType) onHint(`Klicke auf die Arbeitsfläche, um „${DEVICE_META[placingType]?.label || placingType}“ zu platzieren.`);
      else onHint('');
    }
  }

  function evaluatePortCompatibility(dev, iface, role) {
    const single = checkPortForCable(iface, selectedCableType);
    if (!single.ok) return single;
    if (role === 'target' && cableSource) {
      const srcDev = topology.devices.find((d) => d.id === cableSource.deviceId);
      const srcIf = srcDev?.interfaces.find((i) => i.id === cableSource.ifaceId);
      if (srcDev && srcIf) {
        if (typeof validateCable === 'function') {
          try {
            const res = validateCable(
              srcDev.type,
              srcIf,
              dev.type,
              iface,
              selectedCableType === 'auto' ? undefined : selectedCableType,
            );
            if (res && res.ok === false) {
              return { ok: false, reason: res.error || res.reason || 'Inkompatibel' };
            }
          } catch {
            /* Fallback ignorieren */
          }
        } else {
          const mA = inferPortMedia(srcIf);
          const mB = inferPortMedia(iface);
          if (mA !== mB) {
            return { ok: false, reason: `Medium passt nicht (${formatPortMediaLabel(srcIf)} ↔ ${formatPortMediaLabel(iface)})` };
          }
        }
      }
    }
    return { ok: true };
  }

  function showPortPopover(deviceId, role, onPick) {
    const dev = topology.devices.find((d) => d.id === deviceId);
    const free = getFreeInterfaces(topology, deviceId);
    if (!dev || !free.length) {
      hidePopover();
      return;
    }
    const pos = worldToClientOffset(dev.x, dev.y);
    const rect = container.getBoundingClientRect();
    const top = Math.max(10, Math.min(rect.height - 190, pos.y - 26));
    popover.style.top = `${top}px`;

    const cableLbl = CABLE_META[selectedCableType]?.label || 'Auto';
    const title = role === 'source'
      ? `Port von ${dev.name} (${cableLbl})`
      : `Ziel-Port auf ${dev.name} (${cableLbl})`;
    popover.innerHTML = `<h4>${esc(title)}</h4>${free
      .map((iface) => {
        const active = role === 'source' && cableSource?.ifaceId === iface.id;
        const media = inferPortMedia(iface);
        const mediaLbl = formatPortMediaLabel(iface);
        const compat = evaluatePortCompatibility(dev, iface, role);
        const rightMeta = !compat.ok
          ? `<small class="sim-port-incompat">${esc(compat.reason || 'Inkompatibel')}</small>`
          : iface.ip
            ? `<small>${esc(iface.ip)}</small>`
            : '';
        return `<button type="button" class="sim-port-opt${active ? ' on' : ''}${compat.ok ? '' : ' incompatible'}" data-if="${esc(iface.id)}" ${compat.ok ? '' : 'disabled'} title="${esc(compat.ok ? `${iface.name} · ${mediaLbl}` : compat.reason || 'Inkompatibel')}"><span class="sim-port-opt-main"><b>${esc(iface.name)}</b><span class="sim-port-media media-${esc(media)}">${esc(mediaLbl)}</span></span>${rightMeta}</button>`;
      })
      .join('')}`;
    if (popover.hidden) popoverReturn = document.activeElement;
    popover.hidden = false;
    popover.style.left = `${Math.max(10, Math.min(rect.width - popover.offsetWidth - 10, pos.x + 28))}px`;
    popover.querySelector('button:not(:disabled)')?.focus({ preventScroll: true });
    popover.onclick = (e) => {
      e.stopPropagation();
      const btn = e.target.closest('[data-if]');
      if (!btn || btn.disabled) return;
      onPick(btn.dataset.if);
    };
  }

  // Parallele Links zwischen demselben Gerätepaar leicht krümmen
  function computeLinkCurves(links) {
    const groups = new Map();
    for (const l of links) {
      const key = [l.a.deviceId, l.b.deviceId].sort().join('::');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(l.id);
    }
    const offsets = new Map();
    for (const ids of groups.values()) {
      const n = ids.length;
      ids.forEach((id, idx) => {
        const offset = n === 1 ? 0 : (idx - (n - 1) / 2) * 32;
        offsets.set(id, offset);
      });
    }
    return offsets;
  }

  function linkGeometry(ax, ay, bx, by, curveOffset, opts = {}) {
    const dx = bx - ax;
    const dy = by - ay;
    const dist = Math.hypot(dx, dy) || 1;
    const ux = dx / dist;
    const uy = dy / dist;
    const nx = -uy;
    const ny = ux;
    const mx = (ax + bx) / 2 + nx * curveOffset;
    const my = (ay + by) / 2 + ny * curveOffset;
    const d = curveOffset
      ? `M ${ax} ${ay} Q ${mx} ${my} ${bx} ${by}`
      : `M ${ax} ${ay} L ${bx} ${by}`;

    // Punkt bei t auf quadratischer Bézier-Kurve
    const at = (t) => {
      if (!curveOffset) return { x: ax + dx * t, y: ay + dy * t };
      const u = 1 - t;
      return {
        x: u * u * ax + 2 * u * t * mx + t * t * bx,
        y: u * u * ay + 2 * u * t * my + t * t * by,
      };
    };

    // Richtungsabhängige Freistellung (verhindert Überlappung mit Knoten, ROOT- und Hostname-Badges)
    const calcEndpointOffset = (dirX, dirY, halfW, hasRoot, bottomExtent) => {
      let off = PORT_OFFSET;
      if (Math.abs(dirX) > 0.45) {
        off += Math.max(0, (halfW || 16) - 14) * 0.55 * Math.abs(dirX);
      }
      if (dirY > 0.35) {
        off += Math.max(0, (bottomExtent || 44) - 24) * dirY;
      } else if (dirY < -0.35 && hasRoot) {
        off += 18 * (-dirY);
      }
      return Math.min(off, dist * 0.36);
    };

    const dA = calcEndpointOffset(ux, uy, opts.halfWA, opts.rootA, opts.bottomA);
    const dB = calcEndpointOffset(-ux, -uy, opts.halfWB, opts.rootB, opts.bottomB);
    const tA = Math.min(0.36, dA / dist);
    const tB = Math.max(0.64, 1 - dB / dist);
    return {
      d,
      mid: at(0.5),
      posA: at(tA),
      posB: at(tB),
      at,
    };
  }

  function updateLinkDom(linkId) {
    const rec = linkEls.get(linkId);
    if (!rec) return;
    const { link, line, sheen, hit, midBadges, portA, portB, halfWA, halfWB, curveOffset } = rec;
    const a = nodeEls.get(link.a.deviceId);
    const b = nodeEls.get(link.b.deviceId);
    if (!a || !b) return;
    const geom = linkGeometry(a.x, a.y, b.x, b.y, curveOffset, {
      halfWA,
      halfWB,
      rootA: a.hasRoot,
      rootB: b.hasRoot,
      bottomA: a.bottomExtent,
      bottomB: b.bottomExtent,
    });
    line.setAttribute('d', geom.d);
    if (sheen) sheen.setAttribute('d', geom.d);
    hit.setAttribute('d', geom.d);
    if (Array.isArray(midBadges) && midBadges.length) {
      const stepY = 18;
      const startY = -((midBadges.length - 1) * stepY) / 2;
      midBadges.forEach((badge, idx) => {
        badge.setAttribute(
          'transform',
          `translate(${geom.mid.x.toFixed(1)}, ${(geom.mid.y + startY + idx * stepY).toFixed(1)})`,
        );
      });
    }
    if (portA) portA.setAttribute('transform', `translate(${geom.posA.x.toFixed(1)}, ${geom.posA.y.toFixed(1)})`);
    if (portB) portB.setAttribute('transform', `translate(${geom.posB.x.toFixed(1)}, ${geom.posB.y.toFixed(1)})`);
    rec.geom = geom;
  }

  function updateLagBadgeDom(entry) {
    const a = nodeEls.get(entry.devAId);
    const b = nodeEls.get(entry.devBId);
    if (!a || !b) return;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = -dy / dist;
    const ny = dx / dist;
    const mx = (a.x + b.x) / 2 + nx * (entry.perpOffset || 0);
    const my = (a.y + b.y) / 2 + ny * (entry.perpOffset || 0);
    entry.g.setAttribute('transform', `translate(${mx.toFixed(1)}, ${my.toFixed(1)})`);
  }

  function createPortBadge(parent, label, up, opts = {}) {
    const { stpRole = null, accessVlan = null } = opts;
    const rootG = el('g', { class: 'sim-port-group' }, parent);

    const wPort = Math.max(30, label.length * 6.5 + 14);
    const hasStp = stpRole === 'RP' || stpRole === 'DP' || stpRole === 'BLK';
    const wStp = hasStp ? (stpRole === 'BLK' ? 27 : 22) : 0;
    const hasVlan = Number.isInteger(accessVlan) && accessVlan > 1;
    const vText = hasVlan ? `V${accessVlan}` : '';
    const wVlan = hasVlan ? Math.max(24, vText.length * 6 + 9) : 0;

    const gap = 2.5;
    const totalW = wPort + (hasStp ? gap + wStp : 0) + (hasVlan ? gap + wVlan : 0);
    let cursorX = -totalW / 2;

    // 1. Port-Pille
    const pg = el('g', {
      class: `sim-port-badge ${up ? 'up' : 'down'}`,
      transform: `translate(${(cursorX + wPort / 2).toFixed(1)}, 0)`,
    }, rootG);
    el('rect', {
      x: (-wPort / 2).toFixed(1),
      y: '-8',
      width: wPort.toFixed(1),
      height: '16',
      rx: '5',
    }, pg);
    el('circle', {
      cx: (-wPort / 2 + 6).toFixed(1),
      cy: '0',
      r: '2.5',
      fill: up ? '#16a34a' : '#dc2626',
    }, pg);
    const txt = el('text', {
      x: '4.5',
      y: '0',
      'text-anchor': 'middle',
      'font-size': '9.5',
      'font-weight': '700',
    }, pg);
    txt.textContent = label;
    cursorX += wPort;

    // 2. STP-Rollen-Badge (RP / DP / BLK) direkt neben dem Port-Label
    if (hasStp) {
      cursorX += gap;
      const sg = el('g', {
        class: `sim-stp-badge stp-${stpRole.toLowerCase()}`,
        transform: `translate(${(cursorX + wStp / 2).toFixed(1)}, 0)`,
      }, rootG);
      el('rect', {
        x: (-wStp / 2).toFixed(1),
        y: '-8',
        width: wStp.toFixed(1),
        height: '16',
        rx: '4.5',
      }, sg);
      const st = el('text', {
        x: '0',
        y: '0',
      }, sg);
      st.textContent = stpRole;
      cursorX += wStp;
    }

    // 3. Access-VLAN-Pille (z. B. V10, V20)
    if (hasVlan) {
      cursorX += gap;
      const tone = vlanTone(accessVlan);
      const vg = el('g', {
        class: 'sim-vlan-pill',
        transform: `translate(${(cursorX + wVlan / 2).toFixed(1)}, 0)`,
      }, rootG);
      el('rect', {
        x: (-wVlan / 2).toFixed(1),
        y: '-8',
        width: wVlan.toFixed(1),
        height: '16',
        rx: '4.5',
        fill: tone.bg,
        stroke: tone.stroke,
      }, vg);
      const vt = el('text', {
        x: '0',
        y: '0',
        fill: tone.fg,
      }, vg);
      vt.textContent = vText;
    }

    return { g: rootG, halfW: totalW / 2 };
  }

  function createCablePill(parent, cableType, label) {
    const g = el('g', { class: `sim-cable-pill cable-${cableType}` }, parent);
    const w = Math.max(26, label.length * 7.2 + 10);
    el('rect', {
      x: (-w / 2).toFixed(1),
      y: '-7.5',
      width: w.toFixed(1),
      height: '15',
      rx: '5',
    }, g);
    const t = el('text', { x: '0', y: '0' }, g);
    t.textContent = label;
    return g;
  }

  function createFaultBadge(parent, faultInfo) {
    const g = el('g', { class: `sim-fault-badge${faultInfo.cut ? ' cut' : ''}` }, parent);
    const w = Math.max(54, faultInfo.text.length * 6.4 + 14);
    el('rect', {
      x: (-w / 2).toFixed(1),
      y: '-8.5',
      width: w.toFixed(1),
      height: '17',
      rx: '6',
    }, g);
    const t = el('text', { x: '0', y: '0' }, g);
    t.textContent = faultInfo.text;
    return g;
  }

  function createTrunkPill(parent, yOffset = 0) {
    const g = el('g', {
      class: 'sim-trunk-pill',
      transform: yOffset ? `translate(0, ${yOffset})` : undefined,
    }, parent);
    el('rect', {
      x: '-21',
      y: '-8',
      width: '42',
      height: '16',
      rx: '6',
    }, g);
    const t = el('text', { x: '0', y: '0' }, g);
    t.textContent = '802.1Q';
    return g;
  }

  function createLagBundleBadge(parent, label, status, isTrunk) {
    const cls = status === 'mismatch' ? 'lag-mismatch' : status === 'up' ? 'lag-up' : 'lag-down';
    const g = el('g', { class: `sim-lag-pill ${cls}` }, parent);
    const w = Math.max(30, label.length * 6.8 + 14);
    el('rect', {
      x: (-w / 2).toFixed(1),
      y: '-9',
      width: w.toFixed(1),
      height: '18',
      rx: '7',
    }, g);
    const t = el('text', { x: '0', y: '0' }, g);
    t.textContent = label;
    if (isTrunk) {
      createTrunkPill(g, 17);
    }
    return g;
  }

  function createServiceBadges(parent, badges, yOffset) {
    if (!badges.length) return null;
    const gap = 3;
    const items = badges.map((b) => ({
      ...b,
      w: Math.max(22, b.label.length * 6.5 + 8),
    }));
    const totalW = items.reduce((acc, it) => acc + it.w, 0) + gap * (items.length - 1);
    const rowG = el('g', {
      class: 'sim-svc-row',
      transform: `translate(0, ${yOffset})`,
    }, parent);
    let cx = -totalW / 2;
    for (const it of items) {
      const pg = el('g', {
        class: `sim-svc-pill svc-${it.key}`,
        transform: `translate(${(cx + it.w / 2).toFixed(1)}, 0)`,
      }, rowG);
      el('rect', {
        x: (-it.w / 2).toFixed(1),
        y: '-7',
        width: it.w.toFixed(1),
        height: '14',
        rx: '4.5',
      }, pg);
      const t = el('text', { x: '0', y: '0' }, pg);
      t.textContent = it.label;
      cx += it.w + gap;
    }
    return rowG;
  }

  function render(nextTopology, nextSelection = selection, meta = lastMeta) {
    topology = nextTopology || { devices: [], links: [] };
    selection = nextSelection;
    lastMeta = meta || {};
    const stpStates = lastMeta.stpStates || null;
    const lagGroups = lastMeta.lagGroups || null;

    linksLayer.innerHTML = '';
    lagLayer.innerHTML = '';
    nodesLayer.innerHTML = '';
    nodeEls.clear();
    linkEls.clear();
    lagEls = [];

    const devMap = new Map(topology.devices.map((d) => [d.id, d]));
    const curves = computeLinkCurves(topology.links);

    // 1. Knoten-Positionen & Ausdehnung (ROOT / IP / Dienste) vorab registrieren
    for (const dev of topology.devices) {
      const stp = isSwitchType(dev.type) ? lookupEntry(stpStates, dev.id) : null;
      const hasRoot = Boolean(stp && stp.enabled && stp.isRoot);
      const hasV4 = Boolean(primaryIpLabel(dev));
      const hasV6 = Boolean(primaryIpv6Info(dev).text);
      const hasSvc = deviceServiceBadges(dev).visible.length > 0;
      let bottomExtent = 42;
      if (hasV4) bottomExtent += 17;
      if (hasV6) bottomExtent += hasV4 ? 16 : 17;
      if (hasSvc) bottomExtent += 15;
      nodeEls.set(dev.id, { g: null, x: dev.x, y: dev.y, hasRoot, bottomExtent });
    }

    // 2. LAG-Bündel zwischen Gerätepaaren vorab erfassen (für sauberes Midpoint-Badge)
    const lagBundles = new Map(); // key -> { devAId, devBId, label, status, isTrunk, linkIds }
    const linkLagKey = new Map(); // linkId -> bundleKey

    for (const link of topology.links) {
      const devA = devMap.get(link.a.deviceId);
      const devB = devMap.get(link.b.deviceId);
      if (!devA || !devB) continue;
      const ifA = devA.interfaces.find((i) => i.id === link.a.ifaceId);
      const ifB = devB.interfaces.find((i) => i.id === link.b.ifaceId);
      const lagA = isSwitchType(devA.type)
        ? findLagForIface(lookupEntry(lagGroups, devA.id), ifA, link.a.ifaceId)
        : null;
      const lagB = isSwitchType(devB.type)
        ? findLagForIface(lookupEntry(lagGroups, devB.id), ifB, link.b.ifaceId)
        : null;
      const grpNum = lagA?.group || lagB?.group || ifA?.channelGroup || ifB?.channelGroup || null;
      if (!grpNum) continue;

      const pair = [devA.id, devB.id].sort();
      const bKey = `${pair[0]}::${pair[1]}::${grpNum}`;
      linkLagKey.set(link.id, bKey);

      const isTrunk = (isSwitchType(devA.type) && ifA?.switchportMode === 'trunk') ||
        (isSwitchType(devB.type) && ifB?.switchportMode === 'trunk');
      const statuses = [lagA?.status, lagB?.status].filter(Boolean);
      const status = statuses.includes('mismatch')
        ? 'mismatch'
        : statuses.includes('up')
          ? 'up'
          : 'down';
      const rawLabel = lagA?.name || lagB?.name || `lag${grpNum}`;
      const label = String(rawLabel).replace(/^(?:po|lag)(\d+)$/i, 'lag$1');

      if (!lagBundles.has(bKey)) {
        lagBundles.set(bKey, {
          pairKey: `${pair[0]}::${pair[1]}`,
          devAId: pair[0],
          devBId: pair[1],
          label,
          status,
          isTrunk,
          linkIds: [link.id],
        });
      } else {
        const b = lagBundles.get(bKey);
        b.linkIds.push(link.id);
        if (isTrunk) b.isTrunk = true;
        if (status === 'mismatch') b.status = 'mismatch';
        else if (status === 'up' && b.status !== 'mismatch') b.status = 'up';
      }
    }

    // 3. Links zeichnen
    for (const link of topology.links) {
      const devA = devMap.get(link.a.deviceId);
      const devB = devMap.get(link.b.deviceId);
      if (!devA || !devB) continue;
      const ifA = devA.interfaces.find((i) => i.id === link.a.ifaceId);
      const ifB = devB.interfaces.find((i) => i.id === link.b.ifaceId);
      const isUp = linkEffectiveUp(topology, link);
      const isSel = selection?.kind === 'link' && selection.id === link.id;
      const curveOffset = curves.get(link.id) || 0;

      const swA = isSwitchType(devA.type);
      const swB = isSwitchType(devB.type);
      const isSwitchToSwitch = swA && swB;

      const stpA = swA ? lookupEntry(stpStates, devA.id) : null;
      const stpB = swB ? lookupEntry(stpStates, devB.id) : null;
      const stpPortA = isUp ? lookupStpPort(stpA, ifA, link.a.ifaceId) : null;
      const stpPortB = isUp ? lookupStpPort(stpB, ifB, link.b.ifaceId) : null;

      const roleA = stpPortA && (isSwitchToSwitch || stpPortA.role === 'RP' || stpPortA.role === 'BLK') && stpPortA.role !== 'DIS'
        ? stpPortA.role
        : null;
      const roleB = stpPortB && (isSwitchToSwitch || stpPortB.role === 'RP' || stpPortB.role === 'BLK') && stpPortB.role !== 'DIS'
        ? stpPortB.role
        : null;
      const isStpBlocked = isUp && (roleA === 'BLK' || roleB === 'BLK' || stpPortA?.state === 'blocking' || stpPortB?.state === 'blocking');

      const hasSubA = devA.interfaces.some((i) => i.parentId === link.a.ifaceId);
      const hasSubB = devB.interfaces.some((i) => i.parentId === link.b.ifaceId);
      const isTrunk = (swA && ifA?.switchportMode === 'trunk') || (swB && ifB?.switchportMode === 'trunk') || hasSubA || hasSubB;
      const bKey = linkLagKey.get(link.id);
      const bundle = bKey ? lagBundles.get(bKey) : null;

      const accessVlanA = swA && (ifA?.switchportMode || 'access') === 'access' && ifA?.accessVlan && ifA.accessVlan !== 1
        ? ifA.accessVlan
        : null;
      const accessVlanB = swB && (ifB?.switchportMode || 'access') === 'access' && ifB?.accessVlan && ifB.accessVlan !== 1
        ? ifB.accessVlan
        : null;

      const cableType = link.cableType && CABLE_META[link.cableType] ? link.cableType : 'straight';
      const cableInfo = CABLE_META[cableType];
      const faultInfo = formatFaultSummary(link);

      const classes = ['sim-link', isUp ? 'up' : 'down', `cable-${cableType}`];
      if (isTrunk) classes.push('trunk');
      if (isStpBlocked) classes.push('stp-blocked');
      if (bundle) classes.push(bundle.status === 'mismatch' ? 'lag-mismatch-link' : 'lag-member');
      if (faultInfo) classes.push(faultInfo.cut ? 'cable-cut' : 'has-fault');
      if (isSel) classes.push('sel');

      const g = el('g', {
        class: classes.join(' '),
        'data-link-id': link.id,
        'data-cable-type': cableType,
      }, linksLayer);

      const hit = el('path', {
        class: 'sim-link-hit',
        style: 'stroke: transparent; stroke-width: 16px; fill: none;',
      }, g);

      const line = el('path', {
        class: 'sim-link-line',
        fill: 'none',
      }, g);

      let sheen = null;
      if (cableInfo.sheen) {
        sheen = el('path', {
          class: `sim-link-sheen sheen-${cableType}`,
          fill: 'none',
        }, g);
      }

      const portAObj = createPortBadge(g, ifA?.name || link.a.ifaceId, isUp && ifA?.up !== false, {
        stpRole: roleA,
        accessVlan: accessVlanA,
      });
      const portBObj = createPortBadge(g, ifB?.name || link.b.ifaceId, isUp && ifB?.up !== false, {
        stpRole: roleB,
        accessVlan: accessVlanB,
      });

      const midBadges = [];
      if (faultInfo) {
        midBadges.push(createFaultBadge(g, faultInfo));
      } else if (!isUp) {
        const xBadge = el('g', { class: 'sim-link-x' }, g);
        el('circle', { r: '10' }, xBadge);
        const xt = el('text', { x: '0', y: '0' }, xBadge);
        xt.textContent = '✕';
        midBadges.push(xBadge);
      }
      if (cableInfo.pill) {
        midBadges.push(createCablePill(g, cableType, cableInfo.pill));
      }
      // 802.1Q Midpoint-Pille (bei LAG-Bündeln wird sie zentral am LAG-Badge angezeigt)
      if (isTrunk && !bundle) {
        midBadges.push(createTrunkPill(g));
      }

      linkEls.set(link.id, {
        link,
        g,
        line,
        sheen,
        hit,
        midBadges,
        isUp,
        portA: portAObj.g,
        portB: portBObj.g,
        halfWA: portAObj.halfW,
        halfWB: portBObj.halfW,
        curveOffset,
        geom: null,
      });
      updateLinkDom(link.id);
    }

    // 4. LAG-Bündel-Badges rendern (ein Badge pro LAG-Gruppe zwischen zwei Switches)
    const bundlesByPair = new Map();
    for (const b of lagBundles.values()) {
      if (!bundlesByPair.has(b.pairKey)) bundlesByPair.set(b.pairKey, []);
      bundlesByPair.get(b.pairKey).push(b);
    }
    for (const list of bundlesByPair.values()) {
      list.forEach((b, idx) => {
        const perpOffset = list.length === 1 ? 0 : (idx - (list.length - 1) / 2) * 28;
        const g = createLagBundleBadge(lagLayer, b.label, b.status, b.isTrunk);
        const entry = { devAId: b.devAId, devBId: b.devBId, g, perpOffset };
        lagEls.push(entry);
        updateLagBadgeDom(entry);
      });
    }

    // 5. Geräte zeichnen
    for (const dev of topology.devices) {
      const isSel = selection?.kind === 'device' && selection.id === dev.id;
      const isCableSrc = cableSource?.deviceId === dev.id;
      const stp = isSwitchType(dev.type) ? lookupEntry(stpStates, dev.id) : null;
      const isRootBridge = Boolean(stp && stp.enabled && stp.isRoot);

      const g = el('g', {
        class: `sim-node${isSel ? ' sel' : ''}${isCableSrc ? ' cable-src' : ''}${isRootBridge ? ' stp-root' : ''}`,
        'data-device-id': dev.id,
        transform: `translate(${dev.x}, ${dev.y})`,
        tabindex: '0',
        role: 'button',
        'aria-label': `${dev.name} (${DEVICE_META[dev.type]?.label || dev.type})${isRootBridge ? ' — STP Root Bridge' : ''}`,
      }, nodesLayer);

      // Auswahl-Ring
      if (isSel || isCableSrc) {
        el('circle', {
          class: 'sim-sel-ring',
          cx: '0',
          cy: '0',
          r: '26',
        }, g);
      }

      // Dezenter Schatten (passend zur Silhouette, performant ohne SVG-Filter)
      if (dev.type === 'router') {
        el('circle', {
          class: 'sim-node-shadow',
          cx: '2',
          cy: '2.5',
          r: '19',
          style: 'opacity: 0.16;',
        }, g);
      } else if (dev.type !== 'cloud') {
        el('rect', {
          class: 'sim-node-shadow',
          x: '-18',
          y: '-15',
          width: '36',
          height: '30',
          rx: '5',
          transform: 'translate(2, 2.5)',
          style: 'opacity: 0.14;',
        }, g);
      }

      // Geräte-Symbol
      const body = el('g', { class: 'sim-node-body' }, g);
      body.innerHTML = deviceIconInner(dev.type);

      // Goldene STP-ROOT-Plakette über der gewählten Root Bridge
      if (isRootBridge) {
        const ry = dev.type === 'l3switch' ? -27 : -23;
        const rg = el('g', { class: 'sim-root-badge', transform: `translate(0, ${ry})` }, g);
        el('rect', {
          x: '-22',
          y: '-8',
          width: '44',
          height: '16',
          rx: '6',
        }, rg);
        const rt = el('text', { x: '0', y: '0' }, rg);
        rt.textContent = 'ROOT';
      }

      // Hostname-Pille
      const ipText = primaryIpLabel(dev);
      const v6Info = primaryIpv6Info(dev);
      const svcInfo = deviceServiceBadges(dev);

      // Kompakter SVG-Tooltip mit IPv4, IPv6 und Diensten
      const tipParts = [`${dev.name} (${DEVICE_META[dev.type]?.label || dev.type})`];
      if (ipText) tipParts.push(`IPv4: ${ipText}`);
      if (v6Info.fullList.length) tipParts.push(`IPv6: ${v6Info.fullList.join(', ')}`);
      if (svcInfo.all.length) tipParts.push(`Dienste: ${svcInfo.all.map((s) => s.label).join(', ')}`);
      const titleEl = el('title', {}, g);
      titleEl.textContent = tipParts.join('\n');

      const nameW = Math.max(46, dev.name.length * 7.6 + 18);
      const lblG = el('g', { class: 'sim-lbl-scale' }, g);
      const labelG = el('g', { class: 'sim-node-label', transform: 'translate(0, 31)' }, lblG);
      el('rect', {
        x: (-nameW / 2).toFixed(1),
        y: '-10',
        width: nameW.toFixed(1),
        height: '20',
        rx: '10',
      }, labelG);
      const nt = el('text', {
        x: '0',
        y: '0',
      }, labelG);
      nt.textContent = dev.name;

      // Primäre IP-Plakette (IPv4, oder IPv6 wenn kein IPv4 konfiguriert)
      let nextBadgeY = 49;
      if (ipText) {
        const ipW = Math.max(66, ipText.length * 6.3 + 14);
        const ipG = el('g', { class: 'sim-ip-badge', transform: `translate(0, ${nextBadgeY})` }, lblG);
        el('rect', {
          x: (-ipW / 2).toFixed(1),
          y: '-8.5',
          width: ipW.toFixed(1),
          height: '17',
          rx: '5.5',
        }, ipG);
        const it = el('text', {
          x: '0',
          y: '0',
        }, ipG);
        it.textContent = ipText;
        nextBadgeY += 17;
      }

      // IPv6-Plakette (primär bei IPv6-only, kompakt sekundär bei Dual-Stack)
      if (v6Info.text) {
        const isSecondary = Boolean(ipText);
        const charW = isSecondary ? 5.5 : 6.4;
        const v6W = Math.max(68, v6Info.text.length * charW + 14);
        const h = isSecondary ? 14.5 : 17;
        const v6G = el('g', {
          class: `sim-ip-badge ipv6${isSecondary ? ' secondary' : ''}`,
          transform: `translate(0, ${nextBadgeY})`,
        }, lblG);
        el('rect', {
          x: (-v6W / 2).toFixed(1),
          y: (-h / 2).toFixed(1),
          width: v6W.toFixed(1),
          height: h.toFixed(1),
          rx: '5',
        }, v6G);
        const vt = el('text', {
          x: '0',
          y: '0',
        }, v6G);
        vt.textContent = v6Info.text;
        const v6Title = el('title', {}, v6G);
        v6Title.textContent = v6Info.fullList.join('\n');
        nextBadgeY += isSecondary ? 16 : 17;
      }

      // Kompakte Geräte-Dienst-Plaketten (OSPF, NAT, ACL, DHCP, DNS, IPv6 — max. 3 + +N)
      if (svcInfo.visible.length) {
        createServiceBadges(lblG, svcInfo.visible, nextBadgeY);
      }

      const prevNodeRec = nodeEls.get(dev.id) || {};
      nodeEls.set(dev.id, { ...prevNodeRec, g, x: dev.x, y: dev.y });
    }
  }

  /* ---------- Zeiger-Interaktionen (Drag, Pan, Kabel, Klick-Platzieren) ---------- */
  let pointerState = null;

  function onPointerDown(e) {
    if (e.button === 2) return;
    hidePopover();

    // 0. Animiertes Paket live auf dem Kabel anklicken -> Paket-Inspektor
    const targetPkt = e.target.closest('.sim-pkt[data-packet-id]');
    if (targetPkt && e.button === 0) {
      e.preventDefault();
      e.stopPropagation();
      onInspectPacket(targetPkt.dataset.packetId);
      return;
    }

    const targetNode = e.target.closest('.sim-node');
    const targetLink = e.target.closest('.sim-link');
    const world = clientToWorld(e.clientX, e.clientY);

    // 1. Mittlere Maustaste oder Leertaste -> Panning
    if (e.button === 1 || spaceDown) {
      e.preventDefault();
      pointerState = {
        kind: 'pan',
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origTx: vp.tx,
        origTy: vp.ty,
      };
      svg.classList.add('panning');
      try { svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      return;
    }

    // 2. Klick-Platzieren aus der Palette aktiv
    if (placingType && e.button === 0) {
      e.preventDefault();
      const t = placingType;
      placingType = null;
      updateCursorClasses();
      onHint('');
      onDropDevice(t, snap(world.x), snap(world.y));
      return;
    }

    // 3. Kabel-Modus
    if (mode === 'cable' && e.button === 0) {
      if (targetNode) {
        e.preventDefault();
        const deviceId = targetNode.dataset.deviceId;
        handleCableClick(deviceId, e.shiftKey);
      } else {
        clearCableState();
      }
      return;
    }

    // 4. Auswahl-Modus: Gerät ziehen / auswählen
    if (targetNode && e.button === 0) {
      e.preventDefault();
      const deviceId = targetNode.dataset.deviceId;
      const rec = nodeEls.get(deviceId);
      onSelect({ kind: 'device', id: deviceId });
      pointerState = {
        kind: 'drag-node',
        pointerId: e.pointerId,
        deviceId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origX: rec.x,
        origY: rec.y,
        moved: false,
      };
      try { svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
      return;
    }

    // 5. Auswahl-Modus: Kabel anklicken
    if (targetLink && e.button === 0) {
      e.preventDefault();
      onSelect({ kind: 'link', id: targetLink.dataset.linkId });
      return;
    }

    // 6. Hintergrund ziehen -> Pan (und bei kurzem Klick Auswahl aufheben)
    if (e.button === 0) {
      pointerState = {
        kind: 'pan-bg',
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origTx: vp.tx,
        origTy: vp.ty,
        moved: false,
      };
      try { svg.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    }
  }

  function onPointerMove(e) {
    const world = clientToWorld(e.clientX, e.clientY);

    // Kabel-Vorschau aktualisieren
    if (mode === 'cable' && cableSource && cablePreviewLine) {
      const src = nodeEls.get(cableSource.deviceId);
      if (src) {
        cablePreviewLine.setAttribute('x1', src.x);
        cablePreviewLine.setAttribute('y1', src.y);
        cablePreviewLine.setAttribute('x2', world.x.toFixed(1));
        cablePreviewLine.setAttribute('y2', world.y.toFixed(1));
      }
    }

    if (!pointerState || pointerState.pointerId !== e.pointerId) return;

    if (pointerState.kind === 'pan' || pointerState.kind === 'pan-bg') {
      const dx = e.clientX - pointerState.startX;
      const dy = e.clientY - pointerState.startY;
      if (Math.hypot(dx, dy) > 3) {
        pointerState.moved = true;
        svg.classList.add('panning');
      }
      vp.tx = pointerState.origTx + dx;
      vp.ty = pointerState.origTy + dy;
      applyTransform();
      return;
    }

    if (pointerState.kind === 'drag-node') {
      const dx = (e.clientX - pointerState.startClientX) / vp.k;
      const dy = (e.clientY - pointerState.startClientY) / vp.k;
      if (!pointerState.moved && Math.hypot(dx * vp.k, dy * vp.k) > 3) {
        pointerState.moved = true;
        svg.classList.add('dragging');
      }
      if (!pointerState.moved) return;
      const nx = snap(pointerState.origX + dx);
      const ny = snap(pointerState.origY + dy);
      const rec = nodeEls.get(pointerState.deviceId);
      if (rec && (rec.x !== nx || rec.y !== ny)) {
        rec.x = nx;
        rec.y = ny;
        rec.g.setAttribute('transform', `translate(${nx}, ${ny})`);
        // Verbundene Links & LAG-Badges direkt nachführen
        for (const [lid, lrec] of linkEls.entries()) {
          if (lrec.link.a.deviceId === pointerState.deviceId || lrec.link.b.deviceId === pointerState.deviceId) {
            updateLinkDom(lid);
          }
        }
        for (const entry of lagEls) {
          if (entry.devAId === pointerState.deviceId || entry.devBId === pointerState.deviceId) {
            updateLagBadgeDom(entry);
          }
        }
      }
    }
  }

  function onPointerUp(e) {
    if (!pointerState || pointerState.pointerId !== e.pointerId) return;
    const st = pointerState;
    pointerState = null;
    svg.classList.remove('panning', 'dragging');
    try { svg.releasePointerCapture(e.pointerId); } catch { /* bereits freigegeben */ }

    if (st.kind === 'drag-node' && st.moved) {
      const rec = nodeEls.get(st.deviceId);
      if (rec && (rec.x !== st.origX || rec.y !== st.origY)) {
        onMoveDevice(st.deviceId, rec.x, rec.y);
      }
    } else if (st.kind === 'pan-bg' && !st.moved) {
      onSelect(null);
    }
  }

  // The browser took the gesture away (scroll, system dialog): undo a half-done drag
  // instead of committing it, and never treat it as a click
  function onPointerCancel(e) {
    if (!pointerState || pointerState.pointerId !== e.pointerId) return;
    const st = pointerState;
    pointerState = null;
    svg.classList.remove('panning', 'dragging');
    try { svg.releasePointerCapture(e.pointerId); } catch { /* bereits freigegeben */ }
    if (st.kind === 'drag-node' && st.moved) {
      const rec = nodeEls.get(st.deviceId);
      if (rec) {
        rec.x = st.origX;
        rec.y = st.origY;
        rec.g.setAttribute('transform', `translate(${st.origX}, ${st.origY})`);
        for (const [lid, lrec] of linkEls.entries()) {
          if (lrec.link.a.deviceId === st.deviceId || lrec.link.b.deviceId === st.deviceId) updateLinkDom(lid);
        }
        for (const entry of lagEls) {
          if (entry.devAId === st.deviceId || entry.devBId === st.deviceId) updateLagBadgeDom(entry);
        }
      }
    }
  }

  function handleCableClick(deviceId, askTargetPort) {
    const dev = topology.devices.find((d) => d.id === deviceId);
    if (!dev) return;

    if (!cableSource) {
      const free = getFreeInterfaces(topology, deviceId);
      if (!free.length) {
        onHint(`Keine freien Ports auf ${dev.name} verfügbar.`);
        return;
      }
      const compatFree = free.filter((i) => evaluatePortCompatibility(dev, i, 'source').ok);
      if (!compatFree.length) {
        const cLabel = CABLE_META[selectedCableType]?.label || selectedCableType;
        onHint(`Kein freier Port auf ${dev.name} passt zum Kabeltyp „${cLabel}“.`);
        showPortPopover(deviceId, 'source', () => {});
        return;
      }
      const firstCompat = compatFree[0];
      cableSource = { deviceId, ifaceId: firstCompat.id };
      const srcRec = nodeEls.get(deviceId);
      srcRec?.g.classList.add('cable-src');

      if (cablePreviewLine) cablePreviewLine.remove();
      cablePreviewLine = el('line', {
        class: `sim-link-preview cable-${selectedCableType}`,
        x1: srcRec.x,
        y1: srcRec.y,
        x2: srcRec.x,
        y2: srcRec.y,
      }, cableLayer);

      onHint(`Kabel von ${dev.name} (${firstCompat.name} · ${formatPortMediaLabel(firstCompat)}) → Zielgerät anklicken${free.length > 1 ? ' oder anderen Port im Menü wählen' : ''}.`);
      if (free.length > 1) {
        showPortPopover(deviceId, 'source', (ifaceId) => {
          cableSource = { deviceId, ifaceId };
          const iface = dev.interfaces.find((i) => i.id === ifaceId);
          onHint(`Kabel von ${dev.name} (${iface?.name || ifaceId} · ${formatPortMediaLabel(iface)}) → Zielgerät anklicken.`);
          hidePopover();
        });
      }
      return;
    }

    if (cableSource.deviceId === deviceId) {
      clearCableState();
      return;
    }

    const freeTarget = getFreeInterfaces(topology, deviceId);
    if (!freeTarget.length) {
      onHint(`Keine freien Ports auf ${dev.name} verfügbar.`);
      return;
    }

    const compatTargets = freeTarget.filter((i) => evaluatePortCompatibility(dev, i, 'target').ok);
    if (!compatTargets.length) {
      const firstErr = evaluatePortCompatibility(dev, freeTarget[0], 'target').reason || 'Inkompatible Port-Kombination.';
      onHint(`Verbindung nicht möglich: ${firstErr}`);
      showPortPopover(deviceId, 'target', () => {});
      return;
    }

    const finishLink = (targetIfaceId) => {
      const src = cableSource;
      clearCableState(false);
      onCreateLink(src.deviceId, src.ifaceId, deviceId, targetIfaceId, selectedCableType);
    };

    const distinctMedia = new Set(compatTargets.map((i) => inferPortMedia(i)));
    if ((askTargetPort && freeTarget.length > 1) || (selectedCableType === 'auto' && distinctMedia.size > 1)) {
      showPortPopover(deviceId, 'target', finishLink);
    } else {
      finishLink(compatTargets[0].id);
    }
  }

  // Mausrad-Zoom zum Cursor
  function onWheel(e) {
    e.preventDefault();
    const r = svg.getBoundingClientRect();
    const mx = e.clientX - r.left;
    const my = e.clientY - r.top;
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomAt(vp.k * factor, mx, my);
  }

  function zoomAt(nextK, cx, cy) {
    const clamped = Math.max(MIN_SCALE, Math.min(MAX_SCALE, nextK));
    const ratio = clamped / vp.k;
    vp.tx = cx - (cx - vp.tx) * ratio;
    vp.ty = cy - (cy - vp.ty) * ratio;
    vp.k = clamped;
    applyTransform();
  }

  // HTML5 Drag & Drop aus der Gerätepalette
  container.addEventListener('dragover', (e) => {
    if (e.dataTransfer?.types?.includes('text/sim-device')) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      container.classList.add('drag-over');
    }
  });
  container.addEventListener('dragleave', (e) => {
    if (!container.contains(e.relatedTarget)) container.classList.remove('drag-over');
  });
  container.addEventListener('drop', (e) => {
    container.classList.remove('drag-over');
    const type = e.dataTransfer?.getData('text/sim-device');
    if (!type || !DEVICE_META[type]) return;
    e.preventDefault();
    const world = clientToWorld(e.clientX, e.clientY);
    onDropDevice(type, snap(world.x), snap(world.y));
  });

  // Tastatur-Navigation auf SVG-Geräten (Enter/Space wählt aus)
  svg.addEventListener('keydown', (e) => {
    const node = e.target.closest('.sim-node');
    if (!node) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (mode === 'cable') handleCableClick(node.dataset.deviceId, e.shiftKey);
      else onSelect({ kind: 'device', id: node.dataset.deviceId });
    }
  });

  svg.addEventListener('pointerdown', onPointerDown);
  svg.addEventListener('pointermove', onPointerMove);
  svg.addEventListener('pointerup', onPointerUp);
  svg.addEventListener('pointercancel', onPointerCancel);
  svg.addEventListener('wheel', onWheel, { passive: false });

  /* ---------- Paket-Animationen (requestAnimationFrame) ---------- */
  function packetClass(packet) {
    if (!packet) return 'sim-pkt-eth';
    const proto = String(packet.protocol || '').toUpperCase();
    if (proto === 'ARP') return 'sim-pkt-arp';
    if (proto === 'STP') return 'sim-pkt-stp';
    if (proto === 'LACP') return 'sim-pkt-lacp';
    if (proto === 'OSPF') return 'sim-pkt-ospf';
    if (proto === 'DHCP') return 'sim-pkt-dhcp';
    if (proto === 'DNS') return 'sim-pkt-dns';
    if (proto === 'TCP' || proto === 'HTTP' || proto === 'UDP') return 'sim-pkt-tcp';
    if (proto === 'IPV6' || proto === 'ICMPV6' || proto === 'NDP') return 'sim-pkt-ipv6';
    if (proto === 'ACL') return 'sim-pkt-drop';
    if (proto === 'NAT') return 'sim-pkt-nat';
    if (packet.icmpType === 0) return 'sim-pkt-reply';
    if (packet.icmpType === 3 || packet.icmpType === 11) return 'sim-pkt-drop';
    if (proto === 'ICMP') return 'sim-pkt-icmp';
    if (packet.ethType === 'IPv6') return 'sim-pkt-ipv6';
    return 'sim-pkt-eth';
  }

  function packetShortLabel(packet) {
    if (!packet) return 'ETH';
    const isTagged = Boolean(packet.tagged && packet.vlanId);
    const suffix = isTagged ? ` · V${packet.vlanId}` : '';
    const proto = String(packet.protocol || '').toUpperCase();
    let base = '';
    if (proto === 'ARP') {
      base = isTagged ? 'ARP' : (packet.arpOp === 'reply' ? 'ARP Reply' : 'ARP Req');
    } else if (proto === 'ICMP') {
      if (packet.icmpType === 0) base = isTagged ? 'ICMP' : 'ICMP Reply';
      else if (packet.icmpType === 8) base = isTagged ? 'ICMP' : 'ICMP Echo';
      else if (packet.icmpType === 11) base = 'TTL = 0';
      else if (packet.icmpType === 3) base = 'Unreach ✕';
      else base = 'ICMP';
    } else if (proto === 'STP' || proto === 'LACP' || proto === 'OSPF') {
      base = proto;
    } else if (proto === 'DHCP') {
      const lbl = String(packet.label || '').trim();
      base = lbl ? lbl.slice(0, 14) : 'DHCP';
    } else if (proto === 'DNS') {
      const lbl = String(packet.label || '').trim();
      base = lbl && lbl.length <= 14 ? lbl : 'DNS';
    } else if (proto === 'TCP') {
      const port = packet.dstPort || packet.srcPort;
      if (port === 80 || port === 443) base = port === 443 ? 'HTTPS' : 'HTTP';
      else base = port ? `TCP :${port}` : (packet.label ? String(packet.label).slice(0, 14) : 'TCP');
    } else if (proto === 'UDP') {
      const port = packet.dstPort || packet.srcPort;
      base = port ? `UDP :${port}` : 'UDP';
    } else if (proto === 'ICMPV6' || proto === 'NDP' || proto === 'IPV6') {
      const lbl = String(packet.label || '').trim();
      base = lbl ? lbl.slice(0, 14) : packet.protocol;
    } else if (proto === 'ACL') {
      base = 'ACL ✕';
    } else {
      base = packet.label ? String(packet.label).slice(0, 14) : (packet.protocol || 'PKT');
    }
    return base + suffix;
  }

  function ensureRaf() {
    if (!rafId && (animations.length || dropBadges.length)) {
      rafId = requestAnimationFrame(stepAnimations);
    }
  }

  function stepAnimations(now) {
    rafId = 0;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const nextAnims = [];
    const simNow = simClock ? simClock() : null;
    for (const anim of animations) {
      // In real-time mode the packet position comes straight from simulation time,
      // so pausing freezes it and it arrives exactly when the engine delivers it.
      const t = simNow !== null && anim.simStart !== undefined
        ? Math.max(0, Math.min(1, (simNow - anim.simStart) / anim.simDur))
        : Math.min(1, (now - anim.start) / anim.dur);
      const pt = anim.getPoint(reduced ? 0.5 : t);
      anim.g.setAttribute('transform', `translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`);
      if (t > 0.85) anim.g.setAttribute('opacity', ((1 - t) / 0.15).toFixed(2));
      if (t < 1) nextAnims.push(anim);
      else anim.g.remove();
    }
    animations = nextAnims;

    const nextDrops = [];
    for (const d of dropBadges) {
      const t = (now - d.start) / d.dur;
      if (t < 1) {
        const yOff = reduced ? -32 : -26 - t * 14;
        d.g.setAttribute('transform', `translate(${d.x.toFixed(1)}, ${(d.y + yOff).toFixed(1)})`);
        if (t > 0.65) d.g.setAttribute('opacity', ((1 - t) / 0.35).toFixed(2));
        nextDrops.push(d);
      } else {
        d.g.remove();
      }
    }
    dropBadges = nextDrops;

    if (animations.length || dropBadges.length) {
      rafId = requestAnimationFrame(stepAnimations);
    }
  }

  function animatePacket({ linkId, fromDeviceId, toDeviceId, packet, durationMs = 10, timeMs }) {
    const lrec = linkEls.get(linkId);
    const fromRec = nodeEls.get(fromDeviceId);
    const toRec = nodeEls.get(toDeviceId);
    if (!fromRec || !toRec) return;

    const isTagged = Boolean(packet?.tagged && packet?.vlanId);
    const cls = packetClass(packet);
    const text = packetShortLabel(packet);
    const w = Math.max(46, text.length * 6.4 + 16);
    const pktId = packet?.id || '';
    const g = el('g', {
      class: `sim-pkt ${cls}${isTagged ? ' pkt-tagged' : ''}${pktId ? ' clickable' : ''}`,
      'data-packet-id': pktId || undefined,
    }, packetsLayer);
    if (pktId) {
      const pt = el('title', {}, g);
      pt.textContent = `${text} — Klicken zum Inspizieren`;
    }
    if (isTagged) {
      el('rect', {
        class: 'sim-pkt-tag-ring',
        x: (-w / 2 - 2.5).toFixed(1),
        y: '-12.5',
        width: (w + 5).toFixed(1),
        height: '25',
        rx: '9.5',
      }, g);
    }
    el('rect', {
      x: (-w / 2).toFixed(1),
      y: '-10',
      width: w.toFixed(1),
      height: '20',
      rx: '7',
    }, g);
    const txt = el('text', {
      x: '0',
      y: '0',
    }, g);
    txt.textContent = text;

    const forward = lrec ? lrec.link.a.deviceId === fromDeviceId : true;
    const getPoint = (t) => {
      if (lrec?.geom) return lrec.geom.at(forward ? t : 1 - t);
      return {
        x: fromRec.x + (toRec.x - fromRec.x) * t,
        y: fromRec.y + (toRec.y - fromRec.y) * t,
      };
    };

    const visualDur = Math.max(260, Math.min(820, Math.max(durationMs, 10) * 32)) / Math.max(0.25, speed);
    const startPt = getPoint(0);
    g.setAttribute('transform', `translate(${startPt.x.toFixed(1)}, ${startPt.y.toFixed(1)})`);
    animations.push({
      g,
      start: performance.now(),
      dur: visualDur,
      getPoint,
      ...(Number.isFinite(timeMs) ? { simStart: timeMs, simDur: Math.max(0.5, durationMs) } : {}),
    });
    ensureRaf();
  }

  function showDropBadge(deviceId, label = 'Drop ✕') {
    const rec = nodeEls.get(deviceId);
    if (!rec) return;
    const w = Math.max(48, label.length * 6.6 + 12);
    const g = el('g', { class: 'sim-pkt sim-pkt-drop' }, packetsLayer);
    el('rect', {
      x: (-w / 2).toFixed(1),
      y: '-10',
      width: w.toFixed(1),
      height: '20',
      rx: '7',
    }, g);
    const txt = el('text', {
      x: '0',
      y: '0',
    }, g);
    txt.textContent = label;
    g.setAttribute('transform', `translate(${rec.x}, ${rec.y - 26})`);
    dropBadges.push({ g, x: rec.x, y: rec.y, start: performance.now(), dur: 950 });
    ensureRaf();
  }

  function clearAnimations() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    for (const a of animations) a.g.remove();
    for (const d of dropBadges) d.g.remove();
    animations = [];
    dropBadges = [];
  }

  /* ---------- Viewport-Helfer ---------- */
  function fitView(pad = 78) {
    const rect = svg.getBoundingClientRect();
    const w = rect.width || 720;
    const h = rect.height || 440;
    if (!topology.devices.length) {
      vp.k = 1;
      vp.tx = w / 2 - 260;
      vp.ty = h / 2 - 160;
      applyTransform();
      return;
    }
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const d of topology.devices) {
      if (d.x < minX) minX = d.x;
      if (d.x > maxX) maxX = d.x;
      if (d.y < minY) minY = d.y;
      if (d.y > maxY) maxY = d.y;
    }
    // Schmal: Rand knapp halten und oben Platz für die Zoomleiste lassen (Legende steht darunter)
    const narrow = w < 560;
    if (narrow) pad = Math.min(pad, 12);
    const top = narrow ? Math.min(58, h * 0.2) : 0;
    const spanX = Math.max(160, (maxX - minX) + 130);
    const spanY = Math.max(140, (maxY - minY) + 175);
    const scale = Math.max(MIN_SCALE, Math.min(1.25, Math.min((w - pad * 2) / spanX, (h - top - pad * 2) / spanY)));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2 + 12;
    vp.k = scale;
    vp.tx = w / 2 - cx * scale;
    vp.ty = top + (h - top) / 2 - cy * scale;
    applyTransform();
  }

  function getViewportCenter() {
    const rect = svg.getBoundingClientRect();
    const w = rect.width || 720;
    const h = rect.height || 440;
    return {
      x: snap((w / 2 - vp.tx) / vp.k),
      y: snap((h / 2 - vp.ty) / vp.k),
    };
  }

  function zoomBy(factor) {
    const rect = svg.getBoundingClientRect();
    zoomAt(vp.k * factor, (rect.width || 720) / 2, (rect.height || 440) / 2);
  }

  applyTransform();

  return {
    render,
    setMode(nextMode) {
      mode = nextMode === 'cable' ? 'cable' : 'select';
      if (mode === 'cable') placingType = null;
      clearCableState();
      updateCursorClasses();
    },
    getMode: () => mode,
    setCableType(nextType) {
      selectedCableType = nextType && CABLE_META[nextType] ? nextType : 'auto';
      if (cableSource) clearCableState(true);
    },
    getCableType: () => selectedCableType,
    setPlacingType(type) {
      placingType = type || null;
      if (placingType) mode = 'select';
      clearCableState(false);
      updateCursorClasses();
      if (placingType) {
        onHint(`Klicke auf die Arbeitsfläche, um „${DEVICE_META[placingType]?.label || placingType}“ zu platzieren (Esc zum Abbrechen).`);
      } else {
        onHint('');
      }
    },
    getPlacingType: () => placingType,
    setSpacePan(down) {
      spaceDown = Boolean(down);
      updateCursorClasses();
    },
    setSpeed(s) {
      speed = s || 1;
    },
    /** fn returns the simulation time while it drives the animation, or null for wall-clock mode */
    setSimClock(fn) {
      simClock = typeof fn === 'function' ? fn : null;
    },
    hasPacketsInFlight() {
      return animations.length > 0;
    },
    cancelTransient() {
      if (placingType || cableSource || !popover.hidden) {
        placingType = null;
        clearCableState();
        updateCursorClasses();
        onCancelMode();
        return true;
      }
      return false;
    },
    fitView,
    zoomIn: () => zoomBy(1.2),
    zoomOut: () => zoomBy(1 / 1.2),
    getViewportCenter,
    animatePacket,
    showDropBadge,
    clearAnimations,
  };
}
