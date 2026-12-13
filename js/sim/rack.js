/* =========================================================================
   Netzwerk Labor · Netzwerk-Simulator: Physischer 19"-Rack-Planer (Real-Life)
   Vorder-/Rückseite, 24-Port-Patchpanel (LSA+), Rangierfeld, 2-HE-Server,
   USV & PDU, interaktives Kabelstecken, Telemetrie & Verkabelungs-Pfad
   ========================================================================= */

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const SVG_NS = 'http://www.w3.org/2000/svg';

const RACKABLE_TYPES = new Set(['router', 'switch', 'l3switch', 'firewall', 'server']);

const DEVICE_BADGE = {
  router: { code: 'RTR', label: 'Router', accent: '#2563eb' },
  switch: { code: 'L2-SW', label: 'Layer-2-Switch', accent: '#16a34a' },
  l3switch: { code: 'L3-SW', label: 'Layer-3-Switch', accent: '#7c3aed' },
  firewall: { code: 'FW', label: 'Firewall', accent: '#dc2626' },
  server: { code: 'SRV', label: '2-HE Server', accent: '#18181b' },
  pc: { code: 'PC', label: 'Arbeitsplatz-PC', accent: '#2563eb' },
  ap: { code: 'AP', label: 'WLAN-AP', accent: '#0891b2' },
  hub: { code: 'HUB', label: 'Ethernet-Hub', accent: '#d97706' },
  cloud: { code: 'WAN', label: 'WAN / Übergabe', accent: '#52525b' },
};

const DEFAULT_WATTS = {
  server: 240,
  l3switch: 75,
  firewall: 65,
  router: 55,
  switch: 45,
};

const MEDIA_LABELS = {
  'rj45-100m': 'RJ-45 100M',
  'rj45-1g': 'RJ-45 1G',
  'sfp-1g': 'SFP 1G',
  'sfp-10g': 'SFP+ 10G',
  console: 'Konsole RS-232',
  'serial-wan': 'Seriell WAN',
  wifi: 'WLAN 802.11',
};

const CABLE_META = {
  auto: { label: 'Automatik', color: '#2563eb', dash: '' },
  straight: { label: 'Patchkabel Cat6A', color: '#2563eb', dash: '' },
  crossover: { label: 'Crossover-Kabel', color: '#0d9488', dash: '6 3' },
  'fiber-sm': { label: 'Glasfaser OS2 (SM)', color: '#d97706', dash: '' },
  'fiber-mm': { label: 'Glasfaser OM4 (MM)', color: '#0891b2', dash: '' },
  console: { label: 'Konsolenkabel (RS-232)', color: '#0284c7', dash: '4 3' },
  serial: { label: 'Serielles WAN-Kabel', color: '#dc2626', dash: '' },
};

function isDevicePowered(dev) {
  return dev?.powered !== false;
}

function inferPortMedia(iface) {
  if (iface && iface.media) return iface.media;
  const id = String(iface?.id || '').toLowerCase();
  if (id.startsWith('con') || id === 'rs232') return 'console';
  if (id.startsWith('sfp')) return 'sfp-1g';
  if (id.startsWith('ser')) return 'serial-wan';
  if (id.startsWith('wlan') || id.startsWith('wifi')) return 'wifi';
  return 'rj45-1g';
}

function areMediaCompatible(mediaA, mediaB) {
  if (!mediaA || !mediaB || mediaA === 'wifi' || mediaB === 'wifi') return false;
  if (mediaA === 'console' || mediaB === 'console') return mediaA === 'console' && mediaB === 'console';
  if (mediaA === 'serial-wan' || mediaB === 'serial-wan') {
    return mediaA === 'serial-wan' && mediaB === 'serial-wan';
  }
  const fiberA = mediaA === 'sfp-1g' || mediaA === 'sfp-10g';
  const fiberB = mediaB === 'sfp-1g' || mediaB === 'sfp-10g';
  if (fiberA || fiberB) return fiberA && fiberB;
  const copperA = mediaA === 'rj45-100m' || mediaA === 'rj45-1g';
  const copperB = mediaB === 'rj45-100m' || mediaB === 'rj45-1g';
  return copperA && copperB;
}

function physicalInterfaces(dev) {
  return (dev?.interfaces || []).filter((iface) => !iface.parentId && !iface.isSvi);
}

function primaryIpOf(dev) {
  for (const iface of dev?.interfaces || []) {
    if (iface.ip) return iface.ip;
  }
  for (const iface of dev?.interfaces || []) {
    if (iface.ipv6) return String(iface.ipv6).split('/')[0];
  }
  return '';
}

function formatSpeed(mbps) {
  const n = Number(mbps);
  if (!Number.isFinite(n) || n <= 0) return '';
  if (n < 1) return '9,6 kbit/s';
  if (n >= 1000) {
    const g = n / 1000;
    return `${Number.isInteger(g) ? g : g.toFixed(1)} Gbit/s`;
  }
  return `${n} Mbit/s`;
}

function hasActiveLink(activeLinkIds, linkId) {
  if (!activeLinkIds) return false;
  if (activeLinkIds instanceof Set) return activeLinkIds.has(linkId);
  if (Array.isArray(activeLinkIds)) return activeLinkIds.includes(linkId);
  return Boolean(activeLinkIds[linkId]);
}

function formatRackLabel(rackId) {
  const m = /^rack-(\d+)$/i.exec(String(rackId || ''));
  if (m) return `Rack ${m[1]}`;
  return String(rackId || 'Rack 1');
}

function buildLinkIndex(topology) {
  const byPort = new Map();
  const byId = new Map();
  const devMap = new Map();
  for (const dev of topology?.devices || []) {
    devMap.set(dev.id, dev);
  }
  for (const link of topology?.links || []) {
    const devA = devMap.get(link.a.deviceId) || null;
    const devB = devMap.get(link.b.deviceId) || null;
    const ifA = devA?.interfaces?.find((i) => i.id === link.a.ifaceId) || null;
    const ifB = devB?.interfaces?.find((i) => i.id === link.b.ifaceId) || null;
    byId.set(link.id, { link, devA, ifA, devB, ifB });
    byPort.set(`${link.a.deviceId}::${link.a.ifaceId}`, {
      link,
      peerDevice: devB,
      peerIface: ifB,
      selfDevice: devA,
      selfIface: ifA,
    });
    byPort.set(`${link.b.deviceId}::${link.b.ifaceId}`, {
      link,
      peerDevice: devA,
      peerIface: ifA,
      selfDevice: devB,
      selfIface: ifB,
    });
  }
  return { byPort, byId, devMap };
}

function findLagForPort(runtimeState, devId, ifaceId) {
  const groups = runtimeState?.lagGroups?.[devId];
  if (!Array.isArray(groups)) return null;
  return groups.find((g) => Array.isArray(g.members) && g.members.includes(ifaceId)) || null;
}

function isLinkPhysicallyUp(link, devA, ifA, devB, ifB) {
  if (!link || !link.up || link.faults?.cableCut) return false;
  if (devA && !isDevicePowered(devA)) return false;
  if (devB && !isDevicePowered(devB)) return false;
  if (ifA && !ifA.up) return false;
  if (ifB && !ifB.up) return false;
  return true;
}

function portLedClass(dev, iface, linkInfo, runtimeState) {
  if (!isDevicePowered(dev)) return 'led-off';
  if (!linkInfo) return 'led-off';
  const { link, peerDevice, peerIface } = linkInfo;
  if (!isLinkPhysicallyUp(link, dev, iface, peerDevice, peerIface)) {
    return 'led-down';
  }
  const stpPort = runtimeState?.stpStates?.[dev.id]?.ports?.[iface.id];
  if (stpPort && (stpPort.state === 'blocking' || stpPort.role === 'BLK')) {
    return 'led-blk';
  }
  const lag = findLagForPort(runtimeState, dev.id, iface.id);
  if (lag && lag.status === 'mismatch') {
    return 'led-blk';
  }
  const media = inferPortMedia(iface);
  if (link.cableType === 'console' || media === 'console') {
    return 'led-con';
  }
  const active = hasActiveLink(runtimeState?.activeLinkIds, link.id);
  return active ? 'led-up led-active' : 'led-up';
}

function buildPortTooltip(dev, iface, linkInfo, runtimeState, ppEntry) {
  const media = inferPortMedia(iface);
  const mediaText = MEDIA_LABELS[media] || media;
  const parts = [`${dev.name}:${iface.name || iface.id}`, mediaText];
  if (!isDevicePowered(dev)) parts.push('Stromlos (AUS)');
  const speed = linkInfo?.link?.speedMbps || iface.speedMbps;
  if (speed) parts.push(formatSpeed(speed));
  if (iface.ip) parts.push(iface.ip);
  if (iface.switchportMode === 'trunk') {
    parts.push(`Trunk (Native V${iface.nativeVlan || 1})`);
  } else if (iface.accessVlan) {
    parts.push(`VLAN ${iface.accessVlan}`);
  }
  const stpPort = runtimeState?.stpStates?.[dev.id]?.ports?.[iface.id];
  if (stpPort && stpPort.role) {
    parts.push(`STP ${stpPort.role}`);
  }
  const lag = findLagForPort(runtimeState, dev.id, iface.id);
  if (lag) {
    parts.push(`${lag.name || `lag${lag.group}`} (${lag.status})`);
  }
  if (ppEntry) {
    parts.push(`${ppEntry.ppLabel} ↔ Wanddose ${ppEntry.wallLabel}`);
  }
  if (linkInfo) {
    const peerLabel = linkInfo.peerDevice
      ? `${linkInfo.peerDevice.name}:${linkInfo.peerIface?.name || linkInfo.peerIface?.id || ''}`
      : 'unbekannt';
    const cableMeta = CABLE_META[linkInfo.link.cableType || 'straight'] || CABLE_META.straight;
    parts.push(`→ ${peerLabel} (${cableMeta.label})`);
    if (linkInfo.link.faults?.cableCut) {
      parts.push('Kabelbruch');
    } else if (!linkInfo.link.up) {
      parts.push('Link Down');
    } else if (linkInfo.peerDevice && !isDevicePowered(linkInfo.peerDevice)) {
      parts.push('Gegenstelle stromlos');
    }
  } else if (media !== 'wifi') {
    parts.push('Frei · Klick zum Kabelstecken');
  } else {
    parts.push('Funk (WLAN)');
  }
  return parts.join(' · ');
}

function computeRackLayout(topology, extraRackIds, minHeightU) {
  const rackIds = ['rack-1'];
  for (const id of extraRackIds) {
    if (!rackIds.includes(id)) rackIds.push(id);
  }
  const rackDevices = [];
  const deskDevices = [];

  for (const dev of topology?.devices || []) {
    if (RACKABLE_TYPES.has(dev.type)) {
      rackDevices.push(dev);
      if (dev.rack?.rackId && !rackIds.includes(dev.rack.rackId)) {
        rackIds.push(dev.rack.rackId);
      }
    } else {
      deskDevices.push(dev);
    }
  }

  const occupiedByRack = new Map();
  for (const rid of rackIds) occupiedByRack.set(rid, new Set());
  const placements = new Map();

  const isFree = (rid, u, h) => {
    const occ = occupiedByRack.get(rid);
    if (!occ || u < 1) return false;
    for (let k = u; k < u + h; k++) {
      if (occ.has(k)) return false;
    }
    return true;
  };
  const mark = (rid, u, h) => {
    const occ = occupiedByRack.get(rid);
    for (let k = u; k < u + h; k++) occ.add(k);
  };

  // Zuerst Geräte mit expliziter, konfliktfreier Rack-Position
  const unplaced = [];
  for (const dev of rackDevices) {
    const r = dev.rack;
    const defaultH = dev.type === 'server' ? 2 : 1;
    const h = Number.isInteger(r?.heightU) && r.heightU >= 1 && r.heightU <= 4 ? r.heightU : defaultH;
    if (r?.rackId && Number.isInteger(r.u) && r.u >= 1 && isFree(r.rackId, r.u, h)) {
      mark(r.rackId, r.u, h);
      placements.set(dev.id, { rackId: r.rackId, u: r.u, heightU: h });
    } else {
      unplaced.push(dev);
    }
  }

  // Danach deterministisch von oben (HE 1) nach unten einordnen
  const priorityOrder = { switch: 1, l3switch: 2, router: 3, firewall: 4, server: 5 };
  unplaced.sort((a, b) => (priorityOrder[a.type] || 9) - (priorityOrder[b.type] || 9));
  for (const dev of unplaced) {
    const rh = dev.rack?.heightU;
    const h = Number.isInteger(rh) && rh >= 1 && rh <= 4 ? rh : dev.type === 'server' ? 2 : 1;
    const targetRack = dev.rack?.rackId && occupiedByRack.has(dev.rack.rackId) ? dev.rack.rackId : 'rack-1';
    let placedU = 1;
    while (!isFree(targetRack, placedU, h)) placedU++;
    mark(targetRack, placedU, h);
    placements.set(dev.id, { rackId: targetRack, u: placedU, heightU: h });
  }

  let effectiveHeightU = minHeightU;
  for (const p of placements.values()) {
    const topEnd = p.u + p.heightU - 1;
    if (topEnd > effectiveHeightU) effectiveHeightU = topEnd;
  }

  return { rackIds, rackDevices, deskDevices, placements, occupiedByRack, effectiveHeightU };
}

function buildPatchpanelMap(topology, layout, linkIndex) {
  const byLinkId = new Map();
  const byRack = new Map();
  const byDeskPort = new Map();
  for (const rid of layout.rackIds) byRack.set(rid, []);

  let globalWallIdx = 0;
  for (const link of topology?.links || []) {
    const rec = linkIndex.byId.get(link.id);
    if (!rec || !rec.devA || !rec.devB) continue;
    const aRack = RACKABLE_TYPES.has(rec.devA.type);
    const bRack = RACKABLE_TYPES.has(rec.devB.type);
    if (aRack === bRack) continue; // Nur Raum/Desk <-> Rack geht über das Patchpanel

    const mediaA = inferPortMedia(rec.ifA);
    const mediaB = inferPortMedia(rec.ifB);
    // Konsolenkabel werden direkt vor Ort gesteckt (nicht über Gebäude-Patchpanel)
    if (link.cableType === 'console' || mediaA === 'console' || mediaB === 'console') continue;

    const rackDev = aRack ? rec.devA : rec.devB;
    const rackIface = aRack ? rec.ifA : rec.ifB;
    const deskDev = aRack ? rec.devB : rec.devA;
    const deskIface = aRack ? rec.ifB : rec.ifA;
    const placement = layout.placements.get(rackDev.id);
    const rackId = placement?.rackId || 'rack-1';
    const rackList = byRack.get(rackId) || [];
    if (rackList.length >= 24) continue;

    globalWallIdx += 1;
    const ppNum = rackList.length + 1;
    const entry = {
      ppNum,
      ppLabel: `PP-${ppNum}`,
      wallLabel: `D-${String(globalWallIdx).padStart(2, '0')}`,
      rackId,
      link,
      deskDev,
      deskIface,
      rackDev,
      rackIface,
    };
    rackList.push(entry);
    byRack.set(rackId, rackList);
    byLinkId.set(link.id, entry);
    byDeskPort.set(`${deskDev.id}::${deskIface?.id || ''}`, entry);
  }

  return { byLinkId, byRack, byDeskPort };
}

function computeRackTelemetry(layout) {
  let usedU = 0;
  let totalWatts = 0;
  let poweredOffCount = 0;
  let serverCount = 0;
  let serverAboveNet = false;

  for (const rid of layout.rackIds) {
    const occ = layout.occupiedByRack.get(rid);
    if (occ) usedU += occ.size;

    const devsInRack = layout.rackDevices.filter((d) => layout.placements.get(d.id)?.rackId === rid);
    let highestServerU = Infinity;
    let lowestNetU = 0;
    for (const dev of devsInRack) {
      const p = layout.placements.get(dev.id);
      if (!p) continue;
      const on = isDevicePowered(dev);
      if (!on) {
        poweredOffCount += 1;
      } else {
        const w =
          Number.isFinite(Number(dev.powerWatts)) && Number(dev.powerWatts) > 0
            ? Number(dev.powerWatts)
            : DEFAULT_WATTS[dev.type] || 50;
        totalWatts += w;
      }
      if (dev.type === 'server') {
        serverCount += 1;
        if (p.u < highestServerU) highestServerU = p.u;
      } else {
        const bottomU = p.u + p.heightU - 1;
        if (bottomU > lowestNetU) lowestNetU = bottomU;
      }
    }
    if (highestServerU < lowestNetU) {
      serverAboveNet = true;
    }
  }

  const totalU = layout.rackIds.length * layout.effectiveHeightU;
  const upsStandby = layout.rackDevices.length > 0 ? 18 : 12;
  const wattsWithUps = totalWatts + upsStandby;
  const btuPerHour = Math.round(wattsWithUps * 3.412);
  const upsCapacityW = 900; // 1500 VA · Leistungsfaktor 0,6
  const upsLoadPct = Math.min(100, Math.round((wattsWithUps / upsCapacityW) * 100));
  const autonomyMin = Math.min(180, Math.max(4, Math.round((216 / Math.max(25, wattsWithUps)) * 60)));

  let bpOk = true;
  let bpText = serverCount > 0 ? '✓ Schwere Server unten' : '✓ Best-Practice erfüllt';
  if (serverAboveNet) {
    bpOk = false;
    bpText = '⚠ Server über Switch montiert';
  } else if (poweredOffCount > 0) {
    bpOk = false;
    bpText = `⚠ ${poweredOffCount} Gerät${poweredOffCount > 1 ? 'e' : ''} stromlos`;
  } else if (upsLoadPct >= 85) {
    bpOk = false;
    bpText = `⚠ USV-Last kritisch (${upsLoadPct}%)`;
  }

  return {
    usedU,
    totalU,
    totalWatts: wattsWithUps,
    btuPerHour,
    upsLoadPct,
    autonomyMin,
    bpOk,
    bpText,
  };
}

function findNextFreeSlot(occupiedSet, currentU, heightU, maxU, direction) {
  const checkFree = (candidate) => {
    if (candidate < 1 || candidate + heightU - 1 > maxU) return false;
    for (let k = candidate; k < candidate + heightU; k++) {
      if (k >= currentU && k < currentU + heightU) continue;
      if (occupiedSet.has(k)) return false;
    }
    return true;
  };
  if (direction < 0) {
    for (let u = currentU - 1; u >= 1; u--) {
      if (checkFree(u)) return u;
    }
  } else {
    for (let u = currentU + 1; u <= maxU - heightU + 1; u++) {
      if (checkFree(u)) return u;
    }
  }
  return null;
}

function findAnyFreeSlot(occupiedSet, heightU, maxU) {
  for (let u = 1; u <= maxU - heightU + 1; u++) {
    let ok = true;
    for (let k = u; k < u + heightU; k++) {
      if (occupiedSet.has(k)) {
        ok = false;
        break;
      }
    }
    if (ok) return u;
  }
  return maxU + 1;
}

function describeCablingPath(linkId, linkIndex, ppMap) {
  const rec = linkIndex.byId.get(linkId);
  if (!rec || !rec.devA || !rec.devB) return null;
  const { link, devA, ifA, devB, ifB } = rec;
  const pp = ppMap.byLinkId.get(link.id) || null;
  const cableType = link.cableType || 'straight';
  const mediaA = inferPortMedia(ifA);
  const mediaB = inferPortMedia(ifB);
  const isCut = Boolean(link.faults?.cableCut);
  const bothPowered = isDevicePowered(devA) && isDevicePowered(devB);
  const isUp = isLinkPhysicallyUp(link, devA, ifA, devB, ifB);

  let statusLabel = 'Aktiv (UP)';
  let statusCls = 'ok';
  if (!bothPowered) {
    statusLabel = 'Stromlos (Gerät AUS)';
    statusCls = 'down';
  } else if (isCut) {
    statusLabel = 'Kabelbruch';
    statusCls = 'down';
  } else if (!isUp) {
    statusLabel = 'Link Down';
    statusCls = 'down';
  }

  let consoleTargetId = null;
  if (cableType === 'console' || mediaA === 'console' || mediaB === 'console') {
    consoleTargetId = RACKABLE_TYPES.has(devB.type)
      ? devB.id
      : RACKABLE_TYPES.has(devA.type)
        ? devA.id
        : devB.id;
  }

  const labelEnd = (dev, iface) => {
    const m = MEDIA_LABELS[inferPortMedia(iface)] || '';
    const portName = iface?.name || iface?.id || '?';
    return m ? `${dev.name} (${portName}, ${m})` : `${dev.name} (${portName})`;
  };

  if (pp) {
    const speedTxt = link.speedMbps ? formatSpeed(link.speedMbps) : '1 Gbit/s';
    return {
      linkId: link.id,
      statusLabel,
      statusCls,
      isUp: Boolean(link.up),
      consoleTargetId,
      chain: [
        { kind: 'node', text: labelEnd(pp.deskDev, pp.deskIface) },
        { kind: 'seg', text: 'Patchkabel Cat6' },
        { kind: 'wall', text: `Wanddose ${pp.wallLabel}` },
        { kind: 'seg', text: 'Cat7 Verlegekabel', heavy: true },
        { kind: 'pp', text: `Patchpanel ${pp.ppLabel}` },
        { kind: 'seg', text: 'Rangierkabel 0,5 m' },
        { kind: 'node', text: labelEnd(pp.rackDev, pp.rackIface) },
      ],
      explain: `Strukturierte Gebäudeverkabelung (${speedTxt}): Das starre Cat7-Verlegekabel läuft in der Wand von Wanddose ${pp.wallLabel} auf die LSA+-Leiste von ${pp.ppLabel}; flexible Patchkabel verbinden Endgerät und Switch.`,
    };
  }

  if (cableType === 'console' || mediaA === 'console' || mediaB === 'console') {
    const host = devA.type === 'pc' ? devA : devB;
    const hostIf = devA.type === 'pc' ? ifA : ifB;
    const target = host === devA ? devB : devA;
    const targetIf = host === devA ? ifB : ifA;
    return {
      linkId: link.id,
      statusLabel,
      statusCls,
      isUp: Boolean(link.up),
      consoleTargetId,
      chain: [
        { kind: 'node', text: `${host.name} (${hostIf?.name || 'rs232'})` },
        { kind: 'seg', text: 'Konsolenkabel (Rollover, 9600 Baud)' },
        { kind: 'node', text: `${target.name} (${targetIf?.name || 'con0'})` },
      ],
      explain:
        'Serielle Out-of-Band-Konsole (RS-232, 9600 8N1): Ermöglicht Erstinbetriebnahme und Notfall-Diagnose im Serverraum völlig unabhängig von IP-, VLAN- oder Routing-Fehlern.',
    };
  }

  if (cableType === 'fiber-sm' || cableType === 'fiber-mm' || mediaA.startsWith('sfp') || mediaB.startsWith('sfp')) {
    const isSm = cableType === 'fiber-sm';
    const fiberLabel = isSm ? 'Glasfaser OS2 (Singlemode)' : 'Glasfaser OM4 (Multimode)';
    return {
      linkId: link.id,
      statusLabel,
      statusCls,
      isUp: Boolean(link.up),
      consoleTargetId: null,
      chain: [
        { kind: 'node', text: labelEnd(devA, ifA) },
        { kind: 'seg', text: fiberLabel },
        { kind: 'node', text: labelEnd(devB, ifB) },
      ],
      explain: isSm
        ? 'Singlemode-Glasfaser (OS2, gelber Mantel) über SFP/SFP+-Transceiver trägt 1–10 Gbit/s störungsfrei über lange Gebäude- und Campus-Uplinks.'
        : 'Multimode-Glasfaser (OM4, türkiser Mantel) über SFP/SFP+-Module verbindet Core-Switches und Server im Rechenzentrum galvanisch getrennt mit bis zu 10 Gbit/s.',
    };
  }

  if (cableType === 'serial' || mediaA === 'serial-wan' || mediaB === 'serial-wan') {
    return {
      linkId: link.id,
      statusLabel,
      statusCls,
      isUp: Boolean(link.up),
      consoleTargetId: null,
      chain: [
        { kind: 'node', text: labelEnd(devA, ifA) },
        { kind: 'seg', text: 'Serielles WAN-Kabel (V.35 / X.21)' },
        { kind: 'node', text: labelEnd(devB, ifB) },
      ],
      explain:
        'Synchrone serielle Punkt-zu-Punkt-WAN-Verbindung zwischen Routern — klassisch für dedizierte Standort-Standleitungen.',
    };
  }

  const cableLabel =
    cableType === 'crossover' ? 'Crossover-Kabel Cat6A (0,5 m)' : 'Patchkabel Cat6A (0,5–1 m)';
  return {
    linkId: link.id,
    statusLabel,
    statusCls,
    isUp: Boolean(link.up),
    consoleTargetId: null,
    chain: [
      { kind: 'node', text: labelEnd(devA, ifA) },
      { kind: 'seg', text: cableLabel },
      { kind: 'node', text: labelEnd(devB, ifB) },
    ],
    explain:
      cableType === 'crossover'
        ? 'Rack-internes Uplink-Kabel: Gleichartige Geräte nutzten klassisch gekreuzte Sende-/Empfangspaare (Crossover); moderne Gigabit-Ports ergänzen Auto-MDI-X.'
        : 'Kurzes Rack-internes Patchkabel (0,5–1 m) über die seitliche Kabelführung — hält den Luftstrom im Kalt-/Warmgang frei und macht jeden Port rückverfolgbar.',
  };
}

/* ---------- Front & Rear Rack SVG Renderers ---------- */

function renderPatchpanelFrontSvg(rackEntries, selection, runtimeState) {
  const ports = [];
  for (let i = 0; i < 24; i++) {
    const entry = rackEntries[i] || null;
    const groupGap = Math.floor(i / 6) * 7;
    const x = 136 + i * 19 + groupGap;
    let ledColor = '#3f3f46';
    let isSel = false;
    let isUp = false;
    let tip = `Patchpanel PP-${i + 1} · Frei (Keystone Cat6A)`;
    if (entry) {
      isUp = isLinkPhysicallyUp(
        entry.link,
        entry.rackDev,
        entry.rackIface,
        entry.deskDev,
        entry.deskIface,
      );
      const active = isUp && hasActiveLink(runtimeState?.activeLinkIds, entry.link.id);
      ledColor = !isUp ? '#ef4444' : active ? '#86efac' : '#22c55e';
      isSel = Boolean(selection?.kind === 'link' && selection.id === entry.link.id);
      tip = `Patchpanel ${entry.ppLabel} ↔ Wanddose ${entry.wallLabel} (${entry.deskDev.name}:${entry.deskIface?.name || 'eth0'}) → ${entry.rackDev.name}:${entry.rackIface?.name || 'eth0'}`;
    }

    ports.push(`
      <g class="sim-rack-pp-port${entry ? ' is-mapped' : ''}${isSel ? ' is-sel' : ''}"
         transform="translate(${x}, 7)"
         ${entry ? `data-pp-link-id="${esc(entry.link.id)}" data-pp-up="${isUp ? '1' : '0'}"` : ''}
         data-pp-num="${i + 1}"
         data-tip="${esc(tip)}"
         role="${entry ? 'button' : 'presentation'}"
         ${entry ? 'tabindex="0"' : ''}>
        <title>${esc(tip)}</title>
        <rect x="-1.5" y="-4" width="17" height="25" rx="2" fill="transparent"/>
        <circle class="sim-rack-pp-led" cx="7" cy="-2" r="1.7" fill="${ledColor}"/>
        <rect x="0" y="1" width="14" height="12" rx="1.8" fill="${entry ? '#1e3a5f' : '#09090b'}" stroke="${isSel ? '#f59e0b' : entry ? '#3b82f6' : '#52525b'}" stroke-width="${isSel ? '1.6' : '1'}"/>
        <rect x="3" y="2.8" width="8" height="2.6" rx="0.5" fill="#09090b"/>
        <rect x="2.2" y="9.4" width="9.6" height="1.8" fill="#eab308" opacity="0.8"/>
        <text x="7" y="20" text-anchor="middle" font-size="6" font-weight="700" fill="${entry ? '#f4f4f5' : '#71717a'}">${i + 1}</text>
      </g>
    `);
  }

  return `
    <svg class="sim-rack-unit-svg" viewBox="0 0 640 30" aria-label="24-Port Keystone Patchpanel">
      <rect x="0" y="0.8" width="640" height="28.4" rx="2.5" fill="#18181b" stroke="#09090b" stroke-width="1.3"/>
      <rect x="0" y="0.8" width="15" height="28.4" rx="2" fill="#27272a"/>
      <rect x="625" y="0.8" width="15" height="28.4" rx="2" fill="#27272a"/>
      <circle cx="7.5" cy="8" r="2" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>
      <circle cx="7.5" cy="22" r="2" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>
      <circle cx="632.5" cy="8" r="2" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>
      <circle cx="632.5" cy="22" r="2" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>
      <text x="22" y="13.5" font-size="8" font-weight="800" fill="#fafafa" letter-spacing="0.05em">PATCHPANEL</text>
      <text x="22" y="23" font-size="6.4" font-weight="600" fill="#a1a1aa">24× KEYSTONE · ${rackEntries.length} BELEGT</text>
      ${ports.join('')}
    </svg>
  `;
}

function renderPatchpanelRearSvg(rackEntries, selection) {
  const blocks = [];
  for (let i = 0; i < 24; i++) {
    const entry = rackEntries[i] || null;
    const groupGap = Math.floor(i / 6) * 7;
    const x = 148 + i * 18.5 + groupGap;
    const isSel = Boolean(entry && selection?.kind === 'link' && selection.id === entry.link.id);
    const tip = entry
      ? `LSA+ Klemme ${entry.ppLabel} · Cat7 Verlegekabel → Wanddose ${entry.wallLabel} (${entry.deskDev.name})`
      : `LSA+ Klemme PP-${i + 1} · unbelegt`;
    blocks.push(`
      <g class="sim-rack-pp-port${entry ? ' is-mapped' : ''}${isSel ? ' is-sel' : ''}"
         transform="translate(${x}, 6)"
         ${entry ? `data-pp-rear-link-id="${esc(entry.link.id)}" data-pp-link-id="${esc(entry.link.id)}"` : ''}
         data-tip="${esc(tip)}">
        <title>${esc(tip)}</title>
        <rect x="0" y="0" width="13.5" height="14" rx="1.6" fill="${entry ? '#1e293b' : '#09090b'}" stroke="${isSel ? '#f59e0b' : entry ? '#60a5fa' : '#3f3f46'}" stroke-width="${isSel ? '1.6' : '1'}"/>
        <line x1="2.5" y1="3" x2="11" y2="3" stroke="#f59e0b" stroke-width="1.4"/>
        <line x1="2.5" y1="6.5" x2="11" y2="6.5" stroke="#22c55e" stroke-width="1.4"/>
        <line x1="2.5" y1="10" x2="11" y2="10" stroke="#3b82f6" stroke-width="1.4"/>
        <text x="6.7" y="22" text-anchor="middle" font-size="5.8" font-weight="700" fill="${entry ? '#f4f4f5' : '#71717a'}">${entry ? esc(entry.wallLabel) : i + 1}</text>
      </g>
    `);
  }

  return `
    <svg class="sim-rack-unit-svg" viewBox="0 0 640 32" aria-label="Patchpanel Rückseite LSA+ Klemmleisten">
      <rect x="0" y="0.8" width="640" height="30.4" rx="2.5" fill="#18181b" stroke="#09090b" stroke-width="1.3"/>
      <rect x="0" y="0.8" width="15" height="30.4" rx="2" fill="#27272a"/>
      <rect x="625" y="0.8" width="15" height="30.4" rx="2" fill="#27272a"/>
      <text x="22" y="13.5" font-size="7.6" font-weight="800" fill="#fafafa" letter-spacing="0.04em">LSA+ KLEMMLEISTEN</text>
      <text x="22" y="23.5" font-size="6.3" font-weight="600" fill="#93c5fd">Cat7 Verlegekabel → Wanddosen</text>
      ${blocks.join('')}
    </svg>
  `;
}

function renderRangierfeldSvg() {
  const rings = [];
  for (let i = 0; i < 5; i++) {
    const x = 166 + i * 90;
    rings.push(`
      <g transform="translate(${x}, 3.5)">
        <rect x="0" y="0" width="56" height="11" rx="3" fill="#09090b" stroke="#3f3f46" stroke-width="1"/>
        <line x1="8" y1="5.5" x2="48" y2="5.5" stroke="#27272a" stroke-width="3" stroke-dasharray="2 2"/>
        <rect x="4" y="-1" width="4" height="13" rx="1.2" fill="#52525b"/>
        <rect x="48" y="-1" width="4" height="13" rx="1.2" fill="#52525b"/>
      </g>
    `);
  }
  return `
    <svg class="sim-rack-unit-svg" viewBox="0 0 640 18" aria-label="1-HE Rangierfeld Kabelmanagement">
      <rect x="0" y="0.6" width="640" height="16.8" rx="2" fill="#18181b" stroke="#09090b" stroke-width="1.1"/>
      <rect x="0" y="0.6" width="15" height="16.8" rx="1.5" fill="#27272a"/>
      <rect x="625" y="0.6" width="15" height="16.8" rx="1.5" fill="#27272a"/>
      <text x="22" y="11.5" font-size="6.6" font-weight="800" fill="#a1a1aa" letter-spacing="0.06em">RANGIERFELD · 1 HE · BÜRSTENLEISTE</text>
      ${rings.join('')}
    </svg>
  `;
}

function renderUpsSvg(telemetry, isRear) {
  const pct = telemetry.upsLoadPct;
  const barW = Math.max(4, Math.round((pct / 100) * 68));
  const barColor = pct >= 85 ? '#ef4444' : pct >= 65 ? '#f59e0b' : '#22c55e';
  const statusTxt = pct >= 85 ? 'HOHE LAST' : 'ONLINE';

  if (isRear) {
    return `
      <svg class="sim-rack-unit-svg" viewBox="0 0 640 28" aria-label="USV 1500 VA Rückseite">
        <rect x="0" y="0.8" width="640" height="26.4" rx="2.5" fill="#18181b" stroke="#09090b" stroke-width="1.3"/>
        <rect x="0" y="0.8" width="15" height="26.4" rx="2" fill="#27272a"/>
        <rect x="625" y="0.8" width="15" height="26.4" rx="2" fill="#27272a"/>
        <text x="24" y="13" font-size="7.8" font-weight="800" fill="#fafafa">USV 1500 VA · RÜCKSEITE</text>
        <text x="24" y="22" font-size="6.4" font-weight="600" fill="#93c5fd">Batterie-Bus · 230 V Ausgang → PDU A/B</text>
        <rect x="260" y="6" width="64" height="16" rx="2.5" fill="#09090b" stroke="#52525b" stroke-width="1"/>
        <text x="292" y="16.5" text-anchor="middle" font-size="6.5" font-weight="800" fill="#22c55e">IEC IN 230V</text>
        <rect x="340" y="6" width="84" height="16" rx="2.5" fill="#09090b" stroke="#52525b" stroke-width="1"/>
        <text x="382" y="16.5" text-anchor="middle" font-size="6.5" font-weight="800" fill="#f59e0b">BATTERIE 48V</text>
        <text x="610" y="17" text-anchor="end" font-size="7.2" font-weight="800" fill="${barColor}">LAST ${pct}% · ~${telemetry.autonomyMin} MIN</text>
      </svg>
    `;
  }

  return `
    <svg class="sim-rack-unit-svg" viewBox="0 0 640 30" aria-label="USV 1500 VA Unterbrechungsfreie Stromversorgung">
      <rect x="0" y="0.8" width="640" height="28.4" rx="2.5" fill="#18181b" stroke="#09090b" stroke-width="1.3"/>
      <rect x="0" y="0.8" width="15" height="28.4" rx="2" fill="#27272a"/>
      <rect x="625" y="0.8" width="15" height="28.4" rx="2" fill="#27272a"/>
      <circle cx="7.5" cy="15" r="2.1" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>
      <circle cx="632.5" cy="15" r="2.1" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>
      <text x="24" y="13.5" font-size="8.2" font-weight="800" fill="#fafafa" letter-spacing="0.05em">USV 1500 VA</text>
      <text x="24" y="23" font-size="6.4" font-weight="600" fill="#a1a1aa">Online-Doppelwandler</text>

      <rect x="148" y="4.5" width="276" height="21" rx="3" fill="#052e16" stroke="#16a34a" stroke-width="1"/>
      <circle cx="160" cy="15" r="3" fill="${barColor}"/>
      <text x="170" y="13.5" font-size="7" font-weight="800" fill="#86efac">${statusTxt} · 230 V / 50 Hz</text>
      <text x="170" y="22" font-size="6.6" font-weight="700" fill="#dcfce7">Last: ${pct}% (~${telemetry.totalWatts} W) · Autonomie: ~${telemetry.autonomyMin} min</text>

      <text x="440" y="12" font-size="6.3" font-weight="700" fill="#a1a1aa">LASTBALKEN</text>
      <rect x="440" y="15.5" width="72" height="8" rx="2" fill="#09090b" stroke="#3f3f46" stroke-width="0.9"/>
      <rect x="442" y="17.5" width="${barW}" height="4" rx="1" fill="${barColor}"/>

      <text x="528" y="12" font-size="6.3" font-weight="700" fill="#a1a1aa">AKKU</text>
      <rect x="528" y="15.5" width="76" height="8" rx="2" fill="#09090b" stroke="#3f3f46" stroke-width="0.9"/>
      <rect x="530" y="17.5" width="72" height="4" rx="1" fill="#22c55e"/>
    </svg>
  `;
}

function renderPduSvg(devsInRack, isRear) {
  const outlets = [];
  for (let i = 0; i < 8; i++) {
    const dev = devsInRack[i] || null;
    const powered = dev ? isDevicePowered(dev) : false;
    const x = 166 + i * 56;
    const isRedundant = isRear && i >= 4;
    const borderCol = isRear ? (isRedundant ? '#dc2626' : '#52525b') : '#52525b';
    const label = isRear ? (isRedundant ? `B${i - 3}` : `A${i + 1}`) : `${i + 1}`;
    const tip = dev
      ? `PDU-Ausgang ${label}: ${dev.name} (${powered ? 'EIN' : 'AUS'}) · Klick schaltet Strom`
      : `PDU-Ausgang ${label}: Frei`;

    outlets.push(`
      <g class="${dev ? 'sim-rack-psu' : ''}" transform="translate(${x}, 4)"
         ${dev ? `data-psu-device-id="${esc(dev.id)}" role="button" tabindex="0"` : ''}
         data-pdu-slot="${isRear ? (isRedundant ? `b-${i - 3}` : `a-${i + 1}`) : `f-${i + 1}`}"
         data-tip="${esc(tip)}">
        <title>${esc(tip)}</title>
        <rect x="0" y="0" width="46" height="20" rx="3" fill="#09090b" stroke="${borderCol}" stroke-width="1.1"/>
        <circle cx="8" cy="10" r="2.2" fill="${dev ? (powered ? '#22c55e' : '#ef4444') : '#3f3f46'}"/>
        ${
          isRear
            ? `<rect x="15" y="4.5" width="18" height="11" rx="1.5" fill="#18181b" stroke="#52525b" stroke-width="0.8"/>
               <rect x="18" y="8" width="2" height="4" fill="#eab308"/>
               <rect x="23" y="6.5" width="2" height="4" fill="#eab308"/>
               <rect x="28" y="8" width="2" height="4" fill="#eab308"/>`
            : `<circle cx="20" cy="10" r="2" fill="#18181b" stroke="#71717a" stroke-width="0.8"/>
               <circle cx="30" cy="10" r="2" fill="#18181b" stroke="#71717a" stroke-width="0.8"/>`
        }
        <text x="40" y="12.5" text-anchor="middle" font-size="6.2" font-weight="800" fill="#d4d4d8">${esc(label)}</text>
      </g>
    `);
  }

  return `
    <svg class="sim-rack-unit-svg" viewBox="0 0 640 28" aria-label="PDU 230V Steckdosenleiste">
      <rect x="0" y="0.8" width="640" height="26.4" rx="2.5" fill="#18181b" stroke="#09090b" stroke-width="1.3"/>
      <rect x="0" y="0.8" width="15" height="26.4" rx="2" fill="#27272a"/>
      <rect x="625" y="0.8" width="15" height="26.4" rx="2" fill="#27272a"/>
      <rect x="22" y="6" width="24" height="16" rx="2.5" fill="#dc2626" stroke="#fca5a5" stroke-width="1"/>
      <text x="34" y="16.5" text-anchor="middle" font-size="7.2" font-weight="800" fill="#ffffff">I / O</text>
      <circle cx="56" cy="14" r="2.6" fill="#22c55e"/>
      <text x="65" y="12.5" font-size="7.8" font-weight="800" fill="#fafafa" letter-spacing="0.04em">${isRear ? 'PDU A / B' : 'PDU 230V'}</text>
      <text x="65" y="21.5" font-size="6.2" font-weight="600" fill="#a1a1aa">${isRear ? 'IEC C13 · Klick = Strom' : '8× 16 A · Schutzleiter'}</text>
      ${outlets.join('')}
    </svg>
  `;
}

function renderPortSocketSvg(dev, iface, x, y, linkInfo, runtimeState, selection, armedPort, ppEntry) {
  const media = inferPortMedia(iface);
  const ledCls = portLedClass(dev, iface, linkInfo, runtimeState);
  const linkId = linkInfo?.link?.id || '';
  const isSel = Boolean(linkId && selection?.kind === 'link' && selection.id === linkId);
  const isArmed = Boolean(armedPort && armedPort.deviceId === dev.id && armedPort.ifaceId === iface.id);
  const isCompat = Boolean(
    armedPort &&
      !linkInfo &&
      armedPort.deviceId !== dev.id &&
      areMediaCompatible(armedPort.media, media),
  );
  const tip = buildPortTooltip(dev, iface, linkInfo, runtimeState, ppEntry);
  const shortLabel = String(iface.name || iface.id || '').slice(0, 6);

  let socketBody = '';
  if (media === 'sfp-1g' || media === 'sfp-10g') {
    const rim = media === 'sfp-10g' ? '#d97706' : '#a1a1aa';
    const subTag = media === 'sfp-10g' ? '10G' : 'SFP';
    socketBody = `
      <rect x="0" y="5" width="23" height="14" rx="2" fill="#18181b" stroke="${isArmed ? '#f59e0b' : isCompat ? '#22c55e' : rim}" stroke-width="${isArmed || isCompat ? '1.8' : '1.3'}"/>
      <rect x="2.8" y="7.5" width="7.5" height="8.5" rx="1" fill="#09090b" stroke="#52525b" stroke-width="0.7"/>
      <rect x="12.5" y="7.5" width="7.5" height="8.5" rx="1" fill="#09090b" stroke="#52525b" stroke-width="0.7"/>
      <text x="11.5" y="14" text-anchor="middle" font-size="5" font-weight="800" fill="${rim}">${subTag}</text>
    `;
  } else if (media === 'console') {
    socketBody = `
      <rect x="0" y="5" width="21" height="14" rx="2" fill="#0c2340" stroke="${isArmed ? '#f59e0b' : isCompat ? '#22c55e' : '#38bdf8'}" stroke-width="${isArmed || isCompat ? '1.8' : '1.4'}"/>
      <rect x="5.5" y="6.8" width="10" height="2.6" rx="0.5" fill="#09090b"/>
      <rect x="2.5" y="15" width="16" height="2" fill="#38bdf8" opacity="0.75"/>
      <text x="10.5" y="13.5" text-anchor="middle" font-size="5.2" font-weight="800" fill="#bae6fd">CON</text>
    `;
  } else if (media === 'serial-wan') {
    socketBody = `
      <polygon points="2,6 21,6 19,18 4,18" fill="#27272a" stroke="${isArmed ? '#f59e0b' : isCompat ? '#22c55e' : '#dc2626'}" stroke-width="${isArmed || isCompat ? '1.8' : '1.4'}"/>
      <circle cx="8" cy="10.5" r="1" fill="#fca5a5"/>
      <circle cx="11.5" cy="10.5" r="1" fill="#fca5a5"/>
      <circle cx="15" cy="10.5" r="1" fill="#fca5a5"/>
      <circle cx="9.5" cy="14.5" r="1" fill="#fca5a5"/>
      <circle cx="13.5" cy="14.5" r="1" fill="#fca5a5"/>
    `;
  } else {
    const rim = media === 'rj45-100m' ? '#71717a' : '#a1a1aa';
    socketBody = `
      <rect x="0" y="5" width="21" height="14" rx="2" fill="#09090b" stroke="${isArmed ? '#f59e0b' : isCompat ? '#22c55e' : rim}" stroke-width="${isArmed || isCompat ? '1.8' : '1.2'}"/>
      <rect x="5.5" y="6.5" width="10" height="2.8" rx="0.5" fill="#09090b"/>
      <rect x="3" y="9.3" width="15" height="7.5" rx="0.8" fill="#18181b"/>
      <line x1="5" y1="14.5" x2="5" y2="16.8" stroke="#eab308" stroke-width="0.9"/>
      <line x1="7.5" y1="14.5" x2="7.5" y2="16.8" stroke="#eab308" stroke-width="0.9"/>
      <line x1="10" y1="14.5" x2="10" y2="16.8" stroke="#eab308" stroke-width="0.9"/>
      <line x1="12.5" y1="14.5" x2="12.5" y2="16.8" stroke="#eab308" stroke-width="0.9"/>
      <line x1="15" y1="14.5" x2="15" y2="16.8" stroke="#eab308" stroke-width="0.9"/>
    `;
  }

  const width = media === 'sfp-1g' || media === 'sfp-10g' || media === 'serial-wan' ? 23 : 21;
  const cls = ['sim-rack-port'];
  if (isSel) cls.push('is-sel');
  if (isArmed) cls.push('is-armed');
  if (isCompat) cls.push('is-compat-target');
  if (linkInfo) cls.push('is-occupied');

  return `
    <g class="${cls.join(' ')}" transform="translate(${x}, ${y})"
       data-device-id="${esc(dev.id)}"
       data-iface-id="${esc(iface.id)}"
       data-link-id="${esc(linkId)}"
       data-media="${esc(media)}"
       data-tip="${esc(tip)}"
       role="button" tabindex="0" aria-label="${esc(tip)}">
      <title>${esc(tip)}</title>
      <rect x="-2" y="-1" width="${width + 4}" height="28" rx="3.5" fill="transparent" class="sim-rack-port-hit"/>
      <circle cx="${width / 2}" cy="1.8" r="2.1" class="sim-rack-led ${esc(ledCls)}"/>
      ${socketBody}
      <text x="${width / 2}" y="25.5" text-anchor="middle" font-size="6.1" font-weight="700" fill="#d4d4d8">${esc(shortLabel)}</text>
    </g>
  `;
}

function renderServerFrontSvg(dev, linkIndex, runtimeState, selection, armedPort, ppMap, uidSet) {
  const powered = isDevicePowered(dev);
  const ip = primaryIpOf(dev);
  const uidOn = powered && uidSet.has(dev.id);
  const ports = physicalInterfaces(dev);
  const nameClip = String(dev.name || dev.id).slice(0, 14);
  const ipClip = ip.length > 18 ? `${ip.slice(0, 17)}…` : ip;

  // 8 Hot-Swap NVMe/SATA Drive Bays (2 Zeilen × 4 Einschübe)
  const bays = [];
  for (let i = 0; i < 8; i++) {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const bx = 174 + col * 70;
    const by = 8 + row * 28;
    const driveLed = !powered ? '#3f3f46' : i < 6 ? '#22c55e' : '#f59e0b';
    bays.push(`
      <g class="sim-rack-drive-bay" transform="translate(${bx}, ${by})">
        <rect x="0" y="0" width="64" height="23" rx="2.4" fill="#09090b" stroke="#3f3f46" stroke-width="1"/>
        <rect x="3" y="3" width="10" height="17" rx="1.4" fill="#27272a" stroke="#52525b" stroke-width="0.7"/>
        <rect x="5" y="6" width="2.8" height="11" rx="0.8" fill="#2563eb" opacity="${powered ? '0.9' : '0.35'}"/>
        <circle cx="19" cy="7.5" r="1.8" fill="${driveLed}"/>
        <circle cx="19" cy="15.5" r="1.4" fill="${powered ? '#52525b' : '#27272a'}"/>
        <line x1="25" y1="6.5" x2="58" y2="6.5" stroke="#27272a" stroke-width="1.4"/>
        <line x1="25" y1="11.5" x2="58" y2="11.5" stroke="#27272a" stroke-width="1.4"/>
        <line x1="25" y1="16.5" x2="58" y2="16.5" stroke="#27272a" stroke-width="1.4"/>
        <text x="59" y="20.5" text-anchor="end" font-size="5" font-weight="700" fill="#71717a">NVMe ${i}</text>
      </g>
    `);
  }

  // Rechte untere Zeile (unterhalb der Steuer-Buttons): Rückseiten-Port-Anker für Live-Kabel
  const rearStubs = ports
    .slice(0, 4)
    .map((iface, idx) => {
      const linkInfo = linkIndex.byPort.get(`${dev.id}::${iface.id}`) || null;
      const ppEntry = linkInfo ? ppMap.byLinkId.get(linkInfo.link.id) : null;
      return renderPortSocketSvg(
        dev,
        iface,
        468 + idx * 34,
        33,
        linkInfo,
        runtimeState,
        selection,
        armedPort,
        ppEntry,
      );
    })
    .join('');

  return `
    <svg class="sim-rack-unit-svg" viewBox="0 0 640 68" aria-label="${esc(dev.name)} (2-HE Server Vorderseite)">
      <rect x="0" y="1" width="640" height="66" rx="3" fill="#18181b" stroke="#09090b" stroke-width="1.4"/>
      <rect x="0" y="1" width="15" height="66" rx="2" fill="#27272a"/>
      <rect x="625" y="1" width="15" height="66" rx="2" fill="#27272a"/>
      <circle cx="7.5" cy="12" r="2.2" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>
      <circle cx="7.5" cy="56" r="2.2" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>
      <circle cx="632.5" cy="12" r="2.2" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>
      <circle cx="632.5" cy="56" r="2.2" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>

      <rect x="17" y="3" width="4" height="62" rx="1.5" fill="#16a34a"/>
      <rect x="26" y="7" width="36" height="13" rx="2.8" fill="#16a34a"/>
      <text x="44" y="16" text-anchor="middle" font-size="7" font-weight="800" fill="#ffffff">2U SRV</text>

      <!-- Power LED + Blue UID Locator LED -->
      <circle cx="73" cy="13.5" r="3" fill="${powered ? '#22c55e' : '#dc2626'}" stroke="#09090b" stroke-width="0.8"/>
      <g class="sim-rack-uid-led" data-uid-device-id="${esc(dev.id)}" role="button" tabindex="0">
        <title>UID-Locator-LED (${uidOn ? 'leuchtet blau' : 'aus'}) · Klick zum Umschalten</title>
        <rect x="83" y="8" width="24" height="11" rx="2.5" fill="${uidOn ? '#2563eb' : '#18181b'}" stroke="${uidOn ? '#93c5fd' : '#52525b'}" stroke-width="1"/>
        <text x="95" y="15.8" text-anchor="middle" font-size="5.6" font-weight="800" fill="${uidOn ? '#ffffff' : '#a1a1aa'}">UID</text>
      </g>
      ${
        !powered
          ? `<rect x="112" y="8" width="28" height="11" rx="2.5" fill="#dc2626"/>
             <text x="126" y="15.8" text-anchor="middle" font-size="5.8" font-weight="800" fill="#ffffff">AUS</text>`
          : ''
      }

      <text x="26" y="33" font-size="10.5" font-weight="800" fill="#fafafa">${esc(nameClip)}</text>
      <text x="26" y="44" font-size="7.6" font-weight="600" fill="#a1a1aa">${esc(ipClip || '2-HE Rack-Server')}</text>
      <text x="26" y="57" font-size="6.4" font-weight="700" fill="#93c5fd">8× Hot-Swap NVMe · Dual-PSU</text>

      <line x1="166" y1="6" x2="166" y2="62" stroke="#3f3f46" stroke-width="1"/>
      ${bays.join('')}
      <line x1="458" y1="6" x2="458" y2="62" stroke="#3f3f46" stroke-width="1"/>
      <text x="468" y="28" font-size="5.6" font-weight="700" fill="#93c5fd">RÜCKSEITEN-NICS:</text>
      ${rearStubs}
    </svg>
  `;
}

function renderServerRearSvg(dev, linkIndex, runtimeState, selection, armedPort, ppMap) {
  const powered = isDevicePowered(dev);
  const ports = physicalInterfaces(dev);
  const nameClip = String(dev.name || dev.id).slice(0, 14);
  const portSvgs = ports
    .map((iface, idx) => {
      const linkInfo = linkIndex.byPort.get(`${dev.id}::${iface.id}`) || null;
      const ppEntry = linkInfo ? ppMap.byLinkId.get(linkInfo.link.id) : null;
      return renderPortSocketSvg(dev, iface, 240 + idx * 34, 21, linkInfo, runtimeState, selection, armedPort, ppEntry);
    })
    .join('');

  return `
    <svg class="sim-rack-unit-svg" viewBox="0 0 640 68" aria-label="${esc(dev.name)} (2-HE Server Rückseite)">
      <rect x="0" y="1" width="640" height="66" rx="3" fill="#18181b" stroke="#09090b" stroke-width="1.4"/>
      <rect x="0" y="1" width="15" height="66" rx="2" fill="#27272a"/>
      <rect x="625" y="1" width="15" height="66" rx="2" fill="#27272a"/>

      <!-- PSU 1 (PDU A) -->
      <g class="sim-rack-psu" transform="translate(22, 7)"
         data-psu-device-id="${esc(dev.id)}"
         data-psu-anchor="${esc(dev.id)}::a"
         role="button" tabindex="0">
        <title>PSU 1 (IEC C14 → PDU A) · Klick schaltet Strom (${powered ? 'EIN' : 'AUS'})</title>
        <rect x="0" y="0" width="92" height="24" rx="2.5" fill="#09090b" stroke="#52525b" stroke-width="1.1"/>
        <rect x="5" y="5" width="22" height="14" rx="1.5" fill="#18181b" stroke="#71717a" stroke-width="0.9"/>
        <rect x="9" y="9" width="2.2" height="5" fill="#eab308"/>
        <rect x="14.5" y="7" width="2.2" height="5" fill="#eab308"/>
        <rect x="20" y="9" width="2.2" height="5" fill="#eab308"/>
        <circle cx="36" cy="12" r="2.6" fill="${powered ? '#22c55e' : '#ef4444'}"/>
        <text x="44" y="10.5" font-size="6.8" font-weight="800" fill="#fafafa">PSU 1</text>
        <text x="44" y="19" font-size="5.6" font-weight="700" fill="#a1a1aa">IEC C14 · PDU A</text>
      </g>

      <!-- PSU 2 (PDU B Redundant) -->
      <g class="sim-rack-psu" transform="translate(22, 37)"
         data-psu-device-id="${esc(dev.id)}"
         data-psu-anchor="${esc(dev.id)}::b"
         role="button" tabindex="0">
        <title>PSU 2 Redundant (IEC C14 → PDU B) · Klick schaltet Strom (${powered ? 'EIN' : 'AUS'})</title>
        <rect x="0" y="0" width="92" height="24" rx="2.5" fill="#18181b" stroke="#dc2626" stroke-width="1.1"/>
        <rect x="5" y="5" width="22" height="14" rx="1.5" fill="#09090b" stroke="#ef4444" stroke-width="0.9"/>
        <rect x="9" y="9" width="2.2" height="5" fill="#eab308"/>
        <rect x="14.5" y="7" width="2.2" height="5" fill="#eab308"/>
        <rect x="20" y="9" width="2.2" height="5" fill="#eab308"/>
        <circle cx="36" cy="12" r="2.6" fill="${powered ? '#22c55e' : '#ef4444'}"/>
        <text x="44" y="10.5" font-size="6.8" font-weight="800" fill="#ffe4e6">PSU 2</text>
        <text x="44" y="19" font-size="5.6" font-weight="700" fill="#fca5a5">Redundant · PDU B</text>
      </g>

      <line x1="122" y1="6" x2="122" y2="62" stroke="#3f3f46" stroke-width="1"/>
      <text x="132" y="21" font-size="9.5" font-weight="800" fill="#fafafa">${esc(nameClip)}</text>
      <text x="132" y="32" font-size="6.8" font-weight="700" fill="#93c5fd">RÜCKSEITE · NICS</text>
      <text x="132" y="45" font-size="6.4" font-weight="600" fill="#a1a1aa">${powered ? 'Dual-PSU aktiv' : 'Stromlos (AUS)'}</text>

      <!-- Echte Server-NICs (eth0, eth1, sfp0) -->
      ${portSvgs}

      <!-- Dedizierter BMC / IPMI Management-Port -->
      <g transform="translate(432, 24)">
        <title>BMC / IPMI Management-Port (mgmt0) · Out-of-Band Fernwartung</title>
        <rect x="0" y="0" width="68" height="36" rx="3" fill="#0f172a" stroke="#2563eb" stroke-width="1.1"/>
        <circle cx="13" cy="8" r="2" fill="${powered ? '#f59e0b' : '#3f3f46'}"/>
        <rect x="6" y="12" width="16" height="12" rx="1.6" fill="#09090b" stroke="#38bdf8" stroke-width="1"/>
        <text x="27" y="15" font-size="6.6" font-weight="800" fill="#dbeafe">mgmt0</text>
        <text x="27" y="24" font-size="5.6" font-weight="700" fill="#93c5fd">BMC/IPMI</text>
        <text x="34" y="32.5" text-anchor="middle" font-size="5" font-weight="700" fill="#60a5fa">OOB-FERNWARTUNG</text>
      </g>

      <!-- Abluft-Lüftergitter rechts unten -->
      <g transform="translate(514, 25)" opacity="${powered ? '0.9' : '0.4'}">
        <rect x="0" y="0" width="34" height="34" rx="4" fill="#09090b" stroke="#3f3f46" stroke-width="1"/>
        <circle cx="17" cy="17" r="12" fill="none" stroke="#52525b" stroke-width="1"/>
        <circle cx="17" cy="17" r="7" fill="none" stroke="#52525b" stroke-width="0.9"/>
        <circle cx="17" cy="17" r="2.5" fill="#71717a"/>
      </g>
      <g transform="translate(554, 25)" opacity="${powered ? '0.9' : '0.4'}">
        <rect x="0" y="0" width="34" height="34" rx="4" fill="#09090b" stroke="#3f3f46" stroke-width="1"/>
        <circle cx="17" cy="17" r="12" fill="none" stroke="#52525b" stroke-width="1"/>
        <circle cx="17" cy="17" r="7" fill="none" stroke="#52525b" stroke-width="0.9"/>
        <circle cx="17" cy="17" r="2.5" fill="#71717a"/>
      </g>
    </svg>
  `;
}

function renderNetGearFrontSvg(dev, linkIndex, runtimeState, selection, armedPort, ppMap) {
  const badge = DEVICE_BADGE[dev.type] || { code: 'DEV', label: dev.type, accent: '#52525b' };
  const powered = isDevicePowered(dev);
  const ports = physicalInterfaces(dev);
  const ip = primaryIpOf(dev);
  const isRoot = powered && Boolean(runtimeState?.stpStates?.[dev.id]?.isRoot);

  const portsAreaStart = 186;
  const portsAreaEnd = 562;
  const availW = portsAreaEnd - portsAreaStart;
  const step = ports.length > 0 ? Math.min(32, Math.max(24, Math.floor(availW / ports.length))) : 30;

  const portSvgs = ports
    .map((iface, idx) => {
      const px = portsAreaStart + idx * step;
      const linkInfo = linkIndex.byPort.get(`${dev.id}::${iface.id}`) || null;
      const ppEntry = linkInfo ? ppMap.byLinkId.get(linkInfo.link.id) : null;
      return renderPortSocketSvg(dev, iface, px, 4, linkInfo, runtimeState, selection, armedPort, ppEntry);
    })
    .join('');

  const nameClip = String(dev.name || dev.id).slice(0, 14);
  const ipClip = ip.length > 18 ? `${ip.slice(0, 17)}…` : ip;

  return `
    <svg class="sim-rack-unit-svg" viewBox="0 0 640 34" aria-label="${esc(dev.name)} (${esc(badge.label)})">
      <rect x="0" y="0.8" width="640" height="32.4" rx="2.8" fill="#18181b" stroke="#09090b" stroke-width="1.4"/>
      <rect x="15" y="1.3" width="610" height="1.5" fill="#ffffff" opacity="0.06"/>
      <rect x="0" y="0.8" width="15" height="32.4" rx="2" fill="#27272a"/>
      <rect x="625" y="0.8" width="15" height="32.4" rx="2" fill="#27272a"/>
      <circle cx="7.5" cy="8.5" r="2" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>
      <circle cx="7.5" cy="25.5" r="2" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>
      <circle cx="632.5" cy="8.5" r="2" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>
      <circle cx="632.5" cy="25.5" r="2" fill="#09090b" stroke="#71717a" stroke-width="0.9"/>

      <rect x="17" y="2.5" width="3.8" height="29" rx="1.2" fill="${esc(badge.accent)}"/>
      <rect x="25" y="4" width="34" height="11" rx="2.4" fill="${esc(badge.accent)}"/>
      <text x="42" y="11.8" text-anchor="middle" font-size="6.5" font-weight="800" fill="#ffffff">${esc(badge.code)}</text>
      <circle cx="67" cy="9.5" r="2.5" fill="${powered ? '#22c55e' : '#dc2626'}"/>
      ${
        !powered
          ? `<rect x="74" y="4" width="26" height="11" rx="2.2" fill="#dc2626"/>
             <text x="87" y="11.8" text-anchor="middle" font-size="6" font-weight="800" fill="#ffffff">AUS</text>`
          : isRoot
            ? `<rect x="74" y="4" width="31" height="11" rx="2.2" fill="#fef3c7" stroke="#d97706" stroke-width="0.8"/>
               <text x="89.5" y="11.8" text-anchor="middle" font-size="6.2" font-weight="800" fill="#92400e">ROOT</text>`
            : ''
      }
      <text x="25" y="23.5" font-size="9.2" font-weight="800" fill="#fafafa">${esc(nameClip)}</text>
      <text x="25" y="31" font-size="6.6" font-weight="600" fill="#a1a1aa">${esc(ipClip || badge.label)}</text>
      <line x1="176" y1="4" x2="176" y2="30" stroke="#3f3f46" stroke-width="1"/>
      ${portSvgs}
    </svg>
  `;
}

function renderNetGearRearSvg(dev, linkIndex) {
  const badge = DEVICE_BADGE[dev.type] || { code: 'DEV', label: dev.type, accent: '#52525b' };
  const powered = isDevicePowered(dev);
  const ports = physicalInterfaces(dev);
  const activeCount = ports.filter((iface) => {
    const info = linkIndex.byPort.get(`${dev.id}::${iface.id}`);
    return info && isLinkPhysicallyUp(info.link, dev, iface, info.peerDevice, info.peerIface);
  }).length;
  const nameClip = String(dev.name || dev.id).slice(0, 14);

  return `
    <svg class="sim-rack-unit-svg" viewBox="0 0 640 34" aria-label="${esc(dev.name)} Rückseite Strom & Abluft">
      <rect x="0" y="0.8" width="640" height="32.4" rx="2.8" fill="#18181b" stroke="#09090b" stroke-width="1.4"/>
      <rect x="0" y="0.8" width="15" height="32.4" rx="2" fill="#27272a"/>
      <rect x="625" y="0.8" width="15" height="32.4" rx="2" fill="#27272a"/>

      <!-- IEC C14 Kaltgeräte-Eingang -->
      <g class="sim-rack-psu" transform="translate(22, 5)"
         data-psu-device-id="${esc(dev.id)}"
         data-psu-anchor="${esc(dev.id)}::a"
         role="button" tabindex="0">
        <title>IEC C14 Netzeingang (${esc(dev.name)}) · Klick schaltet Gerät ${powered ? 'aus' : 'ein'}</title>
        <rect x="0" y="0" width="96" height="24" rx="2.5" fill="#09090b" stroke="#52525b" stroke-width="1.1"/>
        <rect x="5" y="5" width="22" height="14" rx="1.5" fill="#18181b" stroke="#71717a" stroke-width="0.9"/>
        <rect x="9" y="9" width="2.2" height="5" fill="#eab308"/>
        <rect x="14.5" y="7" width="2.2" height="5" fill="#eab308"/>
        <rect x="20" y="9" width="2.2" height="5" fill="#eab308"/>
        <circle cx="36" cy="12" r="2.5" fill="${powered ? '#22c55e' : '#ef4444'}"/>
        <text x="44" y="10.8" font-size="6.5" font-weight="800" fill="#fafafa">IEC C14</text>
        <text x="44" y="19" font-size="5.6" font-weight="700" fill="#a1a1aa">${powered ? '230 V EIN' : 'STROMLOS'}</text>
      </g>

      <!-- Abluft-Lüftergitter -->
      <g transform="translate(132, 4)" opacity="${powered ? '0.9' : '0.35'}">
        <rect x="0" y="0" width="26" height="26" rx="3" fill="#09090b" stroke="#3f3f46" stroke-width="1"/>
        <circle cx="13" cy="13" r="9.5" fill="none" stroke="#52525b" stroke-width="0.9"/>
        <circle cx="13" cy="13" r="4.5" fill="none" stroke="#52525b" stroke-width="0.8"/>
        <circle cx="13" cy="13" r="1.8" fill="#71717a"/>
      </g>
      <g transform="translate(164, 4)" opacity="${powered ? '0.9' : '0.35'}">
        <rect x="0" y="0" width="26" height="26" rx="3" fill="#09090b" stroke="#3f3f46" stroke-width="1"/>
        <circle cx="13" cy="13" r="9.5" fill="none" stroke="#52525b" stroke-width="0.9"/>
        <circle cx="13" cy="13" r="4.5" fill="none" stroke="#52525b" stroke-width="0.8"/>
        <circle cx="13" cy="13" r="1.8" fill="#71717a"/>
      </g>
      <text x="200" y="15" font-size="6.4" font-weight="700" fill="#a1a1aa">← ABLUFT (WARMGANG)</text>
      <text x="200" y="24" font-size="6" font-weight="600" fill="#71717a">Netzteil → PDU A</text>

      <line x1="312" y1="4" x2="312" y2="30" stroke="#3f3f46" stroke-width="1"/>
      <rect x="322" y="10" width="32" height="13" rx="2.4" fill="${esc(badge.accent)}"/>
      <text x="338" y="19" text-anchor="middle" font-size="6.5" font-weight="800" fill="#ffffff">${esc(badge.code)}</text>
      <text x="362" y="15.5" font-size="9" font-weight="800" fill="#fafafa">${esc(nameClip)}</text>
      <text x="362" y="25.5" font-size="6.8" font-weight="600" fill="#93c5fd">Front-Ports: ${activeCount}/${ports.length} aktiv (Vorderseite)</text>
    </svg>
  `;
}

/**
 * Erstellt die interaktive 19-Zoll-Rack-Planer-Ansicht (Vorder- & Rückseite).
 * @param {HTMLElement} containerEl
 * @param {{
 *   onSelectDevice?: (deviceId: string) => void,
 *   onSelectLink?: (linkId: string) => void,
 *   onOpenConsole?: (deviceId: string) => void,
 *   onMoveRack?: (deviceId: string, nextRack: { rackId: string, u: number, heightU: number }) => void,
 *   onToggleLink?: (linkId: string) => void,
 *   onAddRack?: (rackId: string) => void,
 *   onConnectPorts?: (aDevId: string, aIfId: string, bDevId: string, bIfId: string) => void,
 *   onRemoveLink?: (linkId: string) => void,
 *   onTogglePower?: (deviceId: string, powered: boolean) => void,
 *   onAutoPackRack?: () => void,
 *   getActiveCableType?: () => string
 * }} [callbacks]
 */
export function createRackView(
  containerEl,
  {
    onSelectDevice,
    onSelectLink,
    onOpenConsole,
    onMoveRack,
    onToggleLink,
    onAddRack,
    onConnectPorts,
    onRemoveLink,
    onTogglePower,
    onAutoPackRack,
    getActiveCableType,
  } = {},
) {
  let rackHeightU = 12;
  let viewSide = 'front'; // 'front' | 'rear'
  let showCables = true;
  const extraRackIds = [];
  const uidLocatorOn = new Set();
  let armedPort = null; // { deviceId, ifaceId, deviceName, ifaceName, media }
  let hoveredLinkId = null;
  let lastTopology = null;
  let lastSelection = null;
  let lastRuntimeState = {};
  let lastLinkIndex = null;
  let lastPpMap = null;
  let layoutRaf = 0;
  let resizeObs = null;
  let dragDeviceId = null;

  function onGlobalKeyDown(ev) {
    if (ev.key === 'Escape' && armedPort) {
      armedPort = null;
      renderInternal();
    }
  }
  window.addEventListener('keydown', onGlobalKeyDown);

  function renderPathCard(linkId) {
    const cardEl = containerEl.querySelector('.sim-rack-path-card');
    if (!cardEl) return;

    const effectiveLinkId =
      linkId || (lastSelection?.kind === 'link' ? lastSelection.id : null);

    const info =
      effectiveLinkId && lastLinkIndex && lastPpMap
        ? describeCablingPath(effectiveLinkId, lastLinkIndex, lastPpMap)
        : null;

    if (!info) {
      cardEl.innerHTML = `
        <div class="sim-rack-path-head">
          <b>Verkabelungs-Pfad („Wo kommt was hin?“)</b>
          <span class="sim-rack-status-pill">${viewSide === 'front' ? 'Vorderseite: Daten & Patchpanel' : 'Rückseite: Server-NICs, LSA+ & Strom'}</span>
        </div>
        <div class="sim-rack-path-explain">
          Klicke auf einen <b>freien Port</b>, um direkt im Rack ein Kabel zu stecken · Bewege die Maus über ein Kabel oder einen belegten Port für die komplette Gebäudeverkabelung (Wanddose → Patchpanel → Switch).
        </div>
      `;
      return;
    }

    const chainHtml = info.chain
      .map((item) => {
        if (item.kind === 'seg') {
          return `<span class="sim-rack-path-seg${item.heavy ? ' is-heavy' : ''}">${item.heavy ? '══' : '──'} ${esc(item.text)} ${item.heavy ? '══▶' : '──▶'}</span>`;
        }
        const cls =
          item.kind === 'wall'
            ? 'sim-rack-path-node is-wall'
            : item.kind === 'pp'
              ? 'sim-rack-path-node is-pp'
              : 'sim-rack-path-node';
        return `<span class="${cls}">${esc(item.text)}</span>`;
      })
      .join('');

    cardEl.innerHTML = `
      <div class="sim-rack-path-head">
        <div class="sim-rack-bar-group">
          <b>Verkabelungs-Pfad</b>
          <span class="sim-rack-status-pill ${info.statusCls === 'ok' ? 'ok' : 'down'}">${esc(info.statusLabel)}</span>
        </div>
        <div class="sim-rack-path-actions">
          ${
            info.consoleTargetId
              ? `<button type="button" class="btn sm go" data-path-act="console" data-target-id="${esc(info.consoleTargetId)}">Konsole öffnen</button>`
              : ''
          }
          <button type="button" class="btn sm" data-path-act="toggle" data-link-id="${esc(info.linkId)}">${info.isUp ? 'Link aus' : 'Link ein'}</button>
          <button type="button" class="btn sm danger" data-path-act="remove" data-link-id="${esc(info.linkId)}">Trennen</button>
        </div>
      </div>
      <div class="sim-rack-path-chain">${chainHtml}</div>
      <div class="sim-rack-path-explain">${esc(info.explain)}</div>
    `;

    cardEl.querySelectorAll('[data-path-act]').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const act = btn.dataset.pathAct;
        if (act === 'console' && btn.dataset.targetId && typeof onOpenConsole === 'function') {
          onOpenConsole(btn.dataset.targetId);
        } else if (act === 'toggle' && btn.dataset.linkId && typeof onToggleLink === 'function') {
          onToggleLink(btn.dataset.linkId);
        } else if (act === 'remove' && btn.dataset.linkId && typeof onRemoveLink === 'function') {
          hoveredLinkId = null;
          onRemoveLink(btn.dataset.linkId);
        }
      });
    });
  }

  function highlightLinkVisuals(linkId) {
    containerEl.querySelectorAll('.sim-rack-cable.is-hover').forEach((el) => el.classList.remove('is-hover'));
    if (!linkId) return;
    const safeId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(linkId) : linkId;
    containerEl
      .querySelectorAll(`.sim-rack-cable[data-link-id="${safeId}"]`)
      .forEach((el) => el.classList.add('is-hover'));
  }

  function findConsoleTargetForDesk(dev, linkIndex) {
    for (const iface of physicalInterfaces(dev)) {
      const info = linkIndex.byPort.get(`${dev.id}::${iface.id}`);
      if (!info) continue;
      const { link, peerDevice } = info;
      if (!peerDevice || !isLinkPhysicallyUp(link, dev, iface, peerDevice, info.peerIface)) continue;
      if (link.cableType === 'console' || inferPortMedia(iface) === 'console') {
        return peerDevice;
      }
    }
    return null;
  }

  function createCableGroup(svgEl, pathD, opts) {
    const {
      linkId,
      clsList,
      stroke,
      strokeWidth,
      dash,
      tip,
      dots = [],
      cutPoint = null,
      interactive = true,
    } = opts;

    const g = document.createElementNS(SVG_NS, 'g');
    g.setAttribute('class', clsList.join(' '));
    if (linkId) g.dataset.linkId = linkId;

    if (tip) {
      const titleEl = document.createElementNS(SVG_NS, 'title');
      titleEl.textContent = tip;
      g.appendChild(titleEl);
    }

    if (interactive) {
      const hit = document.createElementNS(SVG_NS, 'path');
      hit.setAttribute('class', 'sim-rack-cable-hit');
      hit.setAttribute('d', pathD);
      g.appendChild(hit);
    }

    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', pathD);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', stroke);
    path.setAttribute('stroke-width', String(strokeWidth));
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    if (dash) path.setAttribute('stroke-dasharray', dash);
    g.appendChild(path);

    for (const pt of dots) {
      const dot = document.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('cx', String(pt.x));
      dot.setAttribute('cy', String(pt.y));
      dot.setAttribute('r', String(pt.r || 3.2));
      dot.setAttribute('fill', stroke);
      dot.setAttribute('stroke', '#09090b');
      dot.setAttribute('stroke-width', '1');
      g.appendChild(dot);
    }

    if (cutPoint) {
      const badgeG = document.createElementNS(SVG_NS, 'g');
      badgeG.setAttribute('class', 'sim-rack-cable-cut');
      badgeG.setAttribute('transform', `translate(${cutPoint.x}, ${cutPoint.y})`);
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('r', '7.5');
      circle.setAttribute('fill', '#dc2626');
      circle.setAttribute('stroke', '#09090b');
      circle.setAttribute('stroke-width', '1.2');
      const txt = document.createElementNS(SVG_NS, 'text');
      txt.setAttribute('text-anchor', 'middle');
      txt.setAttribute('dominant-baseline', 'central');
      txt.setAttribute('font-size', '8.5');
      txt.setAttribute('font-weight', '800');
      txt.setAttribute('fill', '#ffffff');
      txt.textContent = '✕';
      badgeG.appendChild(circle);
      badgeG.appendChild(txt);
      g.appendChild(badgeG);
    }

    if (interactive && linkId) {
      g.addEventListener('mouseenter', () => {
        hoveredLinkId = linkId;
        highlightLinkVisuals(linkId);
        renderPathCard(linkId);
      });
      g.addEventListener('mouseleave', () => {
        hoveredLinkId = null;
        highlightLinkVisuals(null);
        renderPathCard(null);
      });
      g.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (typeof onSelectLink === 'function') onSelectLink(linkId);
      });
      g.addEventListener('dblclick', (ev) => {
        ev.stopPropagation();
        if (typeof onToggleLink === 'function') onToggleLink(linkId);
      });
    }

    svgEl.appendChild(g);
  }

  function routeViaSideDuct(aPos, bPos, lane) {
    // Route sauber entlang der horizontalen Slot-Fuge (mit weichen Bögen) in den nächsten
    // seitlichen Kabelkanal, sodass niemals ein Kabel quer über Geräte-Hostnamen links läuft!
    const distLeft = Math.abs(aPos.x - aPos.cabLeft) + Math.abs(bPos.x - bPos.cabLeft);
    const distRight = Math.abs(aPos.x - aPos.cabRight) + Math.abs(bPos.x - bPos.cabRight);
    const useLeft = distLeft + 65 < distRight;
    const ductX = (useLeft ? aPos.cabLeft : aPos.cabRight) + lane;
    const gapYA = aPos.gapY;
    const gapYB = bPos.gapY;
    const midY = (gapYA + gapYB) / 2;
    const dirA = ductX >= aPos.x ? 1 : -1;
    const dirB = bPos.x >= ductX ? 1 : -1;
    const rA = Math.min(6, Math.abs(ductX - aPos.x) / 2, Math.abs(gapYA - aPos.y) / 2);
    const rB = Math.min(6, Math.abs(bPos.x - ductX) / 2, Math.abs(gapYB - bPos.y) / 2);
    const rDuct = Math.min(6, Math.abs(gapYB - gapYA) / 2);
    const dirY = gapYB >= gapYA ? 1 : -1;

    const d = [
      `M ${aPos.x} ${aPos.y}`,
      `L ${aPos.x} ${gapYA - rA}`,
      `Q ${aPos.x} ${gapYA} ${aPos.x + dirA * rA} ${gapYA}`,
      `L ${ductX - dirA * rDuct} ${gapYA}`,
      `Q ${ductX} ${gapYA} ${ductX} ${gapYA + dirY * rDuct}`,
      `L ${ductX} ${gapYB - dirY * rDuct}`,
      `Q ${ductX} ${gapYB} ${ductX + dirB * rDuct} ${gapYB}`,
      `L ${bPos.x - dirB * rB} ${gapYB}`,
      `Q ${bPos.x} ${gapYB} ${bPos.x} ${gapYB - rB}`,
      `L ${bPos.x} ${bPos.y}`,
    ].join(' ');
    return { d, midX: ductX, midY };
  }

  function drawCableOverlay() {
    const stageEl = containerEl.querySelector('.sim-rack-stage');
    const svgEl = containerEl.querySelector('.sim-rack-cables-svg');
    if (!stageEl || !svgEl) return;

    svgEl.innerHTML = '';
    if (!showCables || !lastTopology || !lastLinkIndex || !lastPpMap) return;

    const stageRect = stageEl.getBoundingClientRect();
    if (stageRect.width <= 0 || stageRect.height <= 0) return;

    svgEl.setAttribute('viewBox', `0 0 ${stageRect.width} ${stageRect.height}`);
    svgEl.setAttribute('width', String(stageRect.width));
    svgEl.setAttribute('height', String(stageRect.height));

    // Port-Zentren relativ zu .sim-rack-stage messen (bei Desk-Ports exakt auf .sim-rack-desk-jack!)
    const portCenters = new Map();
    stageEl.querySelectorAll('[data-device-id][data-iface-id]').forEach((el) => {
      const key = `${el.dataset.deviceId}::${el.dataset.ifaceId}`;
      const anchorEl = el.classList.contains('sim-rack-desk-port')
        ? el.querySelector('.sim-rack-desk-jack') || el
        : el;
      const r = anchorEl.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      const cabEl = el.closest('.sim-rack-cabinet');
      const cabRect = cabEl ? cabEl.getBoundingClientRect() : null;
      const unitEl = el.closest('.sim-rack-unit');
      const unitRect = unitEl ? unitEl.getBoundingClientRect() : null;
      portCenters.set(key, {
        x: r.left + r.width / 2 - stageRect.left,
        y: r.top + r.height / 2 - stageRect.top,
        rackId: cabEl ? cabEl.dataset.rackId : null,
        cabLeft: cabRect ? cabRect.left - stageRect.left + 8 : null,
        cabRight: cabRect ? cabRect.right - stageRect.left - 8 : null,
        gapY: unitRect ? unitRect.bottom - stageRect.top + 1 : r.bottom - stageRect.top + 2,
      });
    });

    // Patchpanel-Port-Zentren messen (Front oder Rear LSA+)
    const ppCenters = new Map();
    stageEl.querySelectorAll('[data-pp-link-id]').forEach((el) => {
      const lid = el.dataset.ppLinkId;
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      const cabEl = el.closest('.sim-rack-cabinet');
      const cabRect = cabEl ? cabEl.getBoundingClientRect() : null;
      const ppWrap = el.closest('.sim-rack-patchpanel');
      const ppRect = ppWrap ? ppWrap.getBoundingClientRect() : null;
      ppCenters.set(lid, {
        x: r.left + r.width / 2 - stageRect.left,
        y: r.top + r.height / 2 - stageRect.top,
        rackId: cabEl ? cabEl.dataset.rackId : null,
        cabLeft: cabRect ? cabRect.left - stageRect.left + 8 : null,
        cabRight: cabRect ? cabRect.right - stageRect.left - 8 : null,
        gapY: ppRect ? ppRect.bottom - stageRect.top + 6 : r.bottom - stageRect.top + 6,
      });
    });

    if (viewSide === 'rear') {
      drawRearOverlay(stageEl, svgEl, stageRect, portCenters, ppCenters);
      return;
    }

    // FRONT VIEW: Strukturierte Patchpanel-Verkabelung + Rack-interne Kabel + Konsolenkabel
    const links = lastTopology.links || [];
    links.forEach((link, idx) => {
      const rec = lastLinkIndex.byId.get(link.id);
      if (!rec) return;
      const aPos = portCenters.get(`${link.a.deviceId}::${link.a.ifaceId}`);
      const bPos = portCenters.get(`${link.b.deviceId}::${link.b.ifaceId}`);
      const ppEntry = lastPpMap.byLinkId.get(link.id) || null;
      const ppPos = ppEntry ? ppCenters.get(link.id) : null;

      const cableType = link.cableType || 'straight';
      const cableMeta = CABLE_META[cableType] || CABLE_META.straight;
      const isCut = Boolean(link.faults?.cableCut);
      const isPhysUp = isLinkPhysicallyUp(link, rec.devA, rec.ifA, rec.devB, rec.ifB);
      const isDown = !isPhysUp;
      const isSel = Boolean(lastSelection?.kind === 'link' && lastSelection.id === link.id);
      const isActive = hasActiveLink(lastRuntimeState?.activeLinkIds, link.id);
      const tip = `${cableMeta.label} (${rec.devA?.name || link.a.deviceId}:${rec.ifA?.name || link.a.ifaceId} ↔ ${rec.devB?.name || link.b.deviceId}:${rec.ifB?.name || link.b.ifaceId})${isCut ? ' · Kabelbruch' : isDown ? ' · Down' : ''}`;

      const baseCls = ['sim-rack-cable', `cable-${cableType}`];
      if (isDown) baseCls.push('is-down');
      if (isCut) baseCls.push('is-cut');
      if (isSel) baseCls.push('is-sel');
      if (isActive && !isDown) baseCls.push('is-active');

      const lane = ((idx % 5) - 2) * 2.8;

      if (ppEntry && ppPos) {
        const rackPos = portCenters.get(`${ppEntry.rackDev.id}::${ppEntry.rackIface?.id || ''}`);
        const deskPos = portCenters.get(`${ppEntry.deskDev.id}::${ppEntry.deskIface?.id || ''}`);

        // 1) Kurzes Rangierkabel im Rack: Patchpanel PP-k -> seitlicher Kabelkanal -> Switch/Router-Port
        if (rackPos) {
          const routed = routeViaSideDuct(ppPos, rackPos, lane);
          createCableGroup(svgEl, routed.d, {
            linkId: link.id,
            clsList: baseCls,
            stroke: isDown ? '#dc2626' : cableMeta.color,
            strokeWidth: isSel ? 3.8 : 2.5,
            dash: isDown ? '5 4' : cableMeta.dash,
            tip: `Rangierkabel (${ppEntry.ppLabel} → ${ppEntry.rackDev.name}:${ppEntry.rackIface?.name || ''}) · ${tip}`,
            dots: [ppPos, rackPos],
            cutPoint: isCut ? { x: routed.midX, y: routed.midY } : null,
          });
        }

        // 2) Gebäude-Verlegekabel (Wanddose D-0k -> Patchpanel PP-k) am linken RJ-45-Punkt des Desk-Ports verankert
        if (deskPos) {
          const exitX = (ppPos.cabRight || ppPos.x + 60) + 12 + (idx % 4) * 4;
          const dWall = `M ${ppPos.x} ${ppPos.y - 2} C ${ppPos.x + 18} ${ppPos.y - 16}, ${exitX} ${ppPos.y - 14}, ${exitX} ${ppPos.y + 4} L ${exitX} ${deskPos.y} L ${deskPos.x} ${deskPos.y}`;
          createCableGroup(svgEl, dWall, {
            linkId: link.id,
            clsList: [...baseCls, 'cable-structured'],
            stroke: isDown ? '#dc2626' : '#71717a',
            strokeWidth: isSel ? 3.2 : 1.9,
            dash: isDown ? '5 4' : '6 3',
            tip: `Cat7-Verlegekabel (Wanddose ${ppEntry.wallLabel} ↔ Patchpanel ${ppEntry.ppLabel}) · ${tip}`,
            dots: [{ x: deskPos.x, y: deskPos.y, r: isSel ? 4 : 3.2 }],
          });
        }
        return;
      }

      if (!aPos || !bPos) return;

      if (aPos.rackId && aPos.rackId === bPos.rackId && aPos.cabLeft !== null && aPos.cabRight !== null) {
        const routed = routeViaSideDuct(aPos, bPos, lane);
        createCableGroup(svgEl, routed.d, {
          linkId: link.id,
          clsList: baseCls,
          stroke: isDown ? '#dc2626' : cableMeta.color,
          strokeWidth: isSel ? 3.8 : 2.6,
          dash: isDown ? '5 4' : cableMeta.dash,
          tip,
          dots: [aPos, bPos],
          cutPoint: isCut ? { x: routed.midX, y: routed.midY } : null,
        });
      } else if (aPos.rackId && bPos.rackId) {
        // Inter-Rack-Verbindung: beide Seiten sauber über die Slot-Fuge in den jeweiligen Kanal führen
        const aIsLeft = aPos.x <= bPos.x;
        const ductA = (aIsLeft ? aPos.cabRight : aPos.cabLeft) + lane * 0.6;
        const ductB = (aIsLeft ? bPos.cabLeft : bPos.cabRight) + lane * 0.6;
        const midX = (ductA + ductB) / 2;
        const midY = (aPos.gapY + bPos.gapY) / 2;
        const d = `M ${aPos.x} ${aPos.y} L ${aPos.x} ${aPos.gapY} L ${ductA} ${aPos.gapY} C ${midX} ${aPos.gapY}, ${midX} ${bPos.gapY}, ${ductB} ${bPos.gapY} L ${bPos.x} ${bPos.gapY} L ${bPos.x} ${bPos.y}`;
        createCableGroup(svgEl, d, {
          linkId: link.id,
          clsList: baseCls,
          stroke: isDown ? '#dc2626' : cableMeta.color,
          strokeWidth: isSel ? 3.8 : 2.5,
          dash: isDown ? '5 4' : cableMeta.dash,
          tip,
          dots: [aPos, bPos],
          cutPoint: isCut ? { x: midX, y: midY } : null,
        });
      } else {
        // Direktes Konsolenkabel (Desk left-edge jack -> Rack CON)
        const rackEnd = aPos.rackId ? aPos : bPos.rackId ? bPos : aPos;
        const otherEnd = rackEnd === aPos ? bPos : aPos;
        const ductX = (rackEnd.cabRight || rackEnd.x) + 6 + (idx % 4) * 3;
        const d = `M ${rackEnd.x} ${rackEnd.y} L ${rackEnd.x} ${rackEnd.gapY} L ${ductX} ${rackEnd.gapY} C ${ductX + 26} ${rackEnd.gapY}, ${otherEnd.x - 28} ${otherEnd.y}, ${otherEnd.x} ${otherEnd.y}`;
        createCableGroup(svgEl, d, {
          linkId: link.id,
          clsList: baseCls,
          stroke: isDown ? '#dc2626' : cableMeta.color,
          strokeWidth: isSel ? 3.8 : 2.5,
          dash: isDown ? '5 4' : cableMeta.dash,
          tip,
          dots: [aPos, bPos],
          cutPoint: isCut ? { x: (ductX + otherEnd.x) / 2, y: (rackEnd.gapY + otherEnd.y) / 2 } : null,
        });
      }
    });
  }

  function drawRearOverlay(stageEl, svgEl, stageRect, portCenters, ppCenters) {
    // 1. Kaltgerätekabel (IEC C13) von jedem Geräte-Netzteil (PSU 1 -> PDU A schwarz, PSU 2 -> PDU B rot)
    stageEl.querySelectorAll('.sim-rack-cabinet').forEach((cabEl) => {
      const cabRect = cabEl.getBoundingClientRect();
      const leftDuctX = cabRect.left - stageRect.left + 8;
      const pduSlotsA = Array.from(cabEl.querySelectorAll('[data-pdu-slot^="a-"]'));
      const pduSlotsB = Array.from(cabEl.querySelectorAll('[data-pdu-slot^="b-"]'));
      let idxA = 0;
      let idxB = 0;

      cabEl.querySelectorAll('[data-psu-anchor]').forEach((psuEl) => {
        const [devId, rail] = String(psuEl.dataset.psuAnchor || '').split('::');
        const dev = lastLinkIndex.devMap.get(devId);
        const powered = isDevicePowered(dev);
        const r = psuEl.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return;

        const startX = r.left + 14 - stageRect.left;
        const startY = r.top + r.height / 2 - stageRect.top;

        const targetSlot =
          rail === 'b'
            ? pduSlotsB[idxB++ % Math.max(1, pduSlotsB.length)]
            : pduSlotsA[idxA++ % Math.max(1, pduSlotsA.length)];
        if (!targetSlot) return;
        const tr = targetSlot.getBoundingClientRect();
        const endX = tr.left + tr.width / 2 - stageRect.left;
        const endY = tr.top + tr.height / 2 - stageRect.top;

        const ductOffset = rail === 'b' ? 3.5 : -2.5;
        const dx = leftDuctX + ductOffset;
        const pduTopY = tr.top - stageRect.top - 5 - (rail === 'b' ? 3 : 0);
        const d = `M ${startX} ${startY} L ${dx} ${startY} L ${dx} ${pduTopY} L ${endX} ${pduTopY} L ${endX} ${endY}`;

        const cls = ['sim-rack-cable', rail === 'b' ? 'cable-power-b' : 'cable-power-a'];
        if (!powered) cls.push('is-down');
        createCableGroup(svgEl, d, {
          linkId: '',
          clsList: cls,
          stroke: !powered ? '#b91c1c' : rail === 'b' ? '#dc2626' : '#3f3f46',
          strokeWidth: 2.6,
          dash: powered ? '' : '4 4',
          tip: `Kaltgerätekabel IEC C13 (${dev?.name || devId} · ${rail === 'b' ? 'PSU 2 → PDU B' : 'PSU 1 → PDU A'})${powered ? '' : ' · Stromlos'}`,
          dots: [
            { x: startX, y: startY, r: 2.8 },
            { x: endX, y: endY, r: 2.8 },
          ],
          interactive: false,
        });
      });
    });

    // 2. Strukturierte Cat7-Verlegekabel: LSA+ Klemmleiste (Patchpanel Rückseite) -> Büro-Wanddosen
    let wallIdx = 0;
    for (const [linkId, ppEntry] of lastPpMap.byLinkId.entries()) {
      const ppPos = ppCenters.get(linkId);
      const deskPos = portCenters.get(`${ppEntry.deskDev.id}::${ppEntry.deskIface?.id || ''}`);
      if (!ppPos || !deskPos) continue;
      wallIdx += 1;
      const isSel = Boolean(lastSelection?.kind === 'link' && lastSelection.id === linkId);
      const isUp = isLinkPhysicallyUp(
        ppEntry.link,
        ppEntry.rackDev,
        ppEntry.rackIface,
        ppEntry.deskDev,
        ppEntry.deskIface,
      );
      const ductX = (ppPos.cabRight || ppPos.x + 40) + 10 + (wallIdx % 4) * 3.5;
      const d = `M ${ppPos.x} ${ppPos.y} L ${ppPos.x} ${ppPos.gapY} L ${ductX} ${ppPos.gapY} L ${ductX} ${deskPos.y} L ${deskPos.x} ${deskPos.y}`;
      createCableGroup(svgEl, d, {
        linkId,
        clsList: ['sim-rack-cable', 'cable-structured', ...(isSel ? ['is-sel'] : []), ...(!isUp ? ['is-down'] : [])],
        stroke: !isUp ? '#dc2626' : '#2563eb',
        strokeWidth: isSel ? 3.8 : 2.5,
        dash: !isUp ? '5 4' : '',
        tip: `Cat7-Verlegekabel (LSA+ ${ppEntry.ppLabel} → Wanddose ${ppEntry.wallLabel} · ${ppEntry.deskDev.name})`,
        dots: [ppPos, deskPos],
      });
    }

    // 3. Server-Rückseiten-NICs (eth0 / eth1 / sfp0): Datenkabel aus dem Server in den rechten Kanal führen
    for (const link of lastTopology.links || []) {
      const rec = lastLinkIndex.byId.get(link.id);
      if (!rec) continue;
      const aPos = portCenters.get(`${link.a.deviceId}::${link.a.ifaceId}`);
      const bPos = portCenters.get(`${link.b.deviceId}::${link.b.ifaceId}`);
      if (!aPos && !bPos) continue;
      if (lastPpMap.byLinkId.has(link.id)) continue;

      const cableType = link.cableType || 'straight';
      const cableMeta = CABLE_META[cableType] || CABLE_META.straight;
      const isUp = isLinkPhysicallyUp(link, rec.devA, rec.ifA, rec.devB, rec.ifB);
      const isSel = Boolean(lastSelection?.kind === 'link' && lastSelection.id === link.id);
      const cls = ['sim-rack-cable', `cable-${cableType}`, ...(isSel ? ['is-sel'] : []), ...(!isUp ? ['is-down'] : [])];

      if (aPos && bPos) {
        const routed = routeViaSideDuct(aPos, bPos, 2);
        createCableGroup(svgEl, routed.d, {
          linkId: link.id,
          clsList: cls,
          stroke: !isUp ? '#dc2626' : cableMeta.color,
          strokeWidth: isSel ? 3.8 : 2.6,
          dash: !isUp ? '5 4' : cableMeta.dash,
          tip: `${cableMeta.label} (${rec.devA?.name}:${rec.ifA?.name} ↔ ${rec.devB?.name}:${rec.ifB?.name})`,
          dots: [aPos, bPos],
        });
      } else {
        // Ein Ende ist ein Server-Rear-Port, das andere liegt auf der Vorderseite eines Switches/Routers
        const srvPos = aPos || bPos;
        const peerDev = aPos ? rec.devB : rec.devA;
        const peerIf = aPos ? rec.ifB : rec.ifA;
        const ductX = (srvPos.cabRight || srvPos.x + 60) - 2;
        const d = `M ${srvPos.x} ${srvPos.y} L ${srvPos.x} ${srvPos.gapY} L ${ductX} ${srvPos.gapY} L ${ductX} ${srvPos.gapY - 22}`;
        createCableGroup(svgEl, d, {
          linkId: link.id,
          clsList: cls,
          stroke: !isUp ? '#dc2626' : cableMeta.color,
          strokeWidth: isSel ? 3.8 : 2.6,
          dash: !isUp ? '5 4' : cableMeta.dash,
          tip: `${cableMeta.label} → Vorderseite ${peerDev?.name || ''}:${peerIf?.name || ''}`,
          dots: [srvPos],
        });
      }
    }
  }

  function scheduleCables() {
    cancelAnimationFrame(layoutRaf);
    layoutRaf = requestAnimationFrame(() => {
      drawCableOverlay();
    });
  }

  function renderInternal() {
    const topology = lastTopology || { devices: [], links: [] };
    const selection = lastSelection;
    const runtimeState = lastRuntimeState || {};
    const linkIndex = buildLinkIndex(topology);
    const layout = computeRackLayout(topology, extraRackIds, rackHeightU);
    const ppMap = buildPatchpanelMap(topology, layout, linkIndex);
    const telemetry = computeRackTelemetry(layout);
    lastLinkIndex = linkIndex;
    lastPpMap = ppMap;
    if (hoveredLinkId && !linkIndex.byId.has(hoveredLinkId)) {
      hoveredLinkId = null;
    }

    // Arm-Status prüfen (falls Gerät/Port inzwischen gelöscht oder belegt wurde)
    if (armedPort) {
      const stillDev = linkIndex.devMap.get(armedPort.deviceId);
      const stillFree = !linkIndex.byPort.has(`${armedPort.deviceId}::${armedPort.ifaceId}`);
      if (!stillDev || !stillFree) armedPort = null;
    }

    const nextRackNum = layout.rackIds.length + 1;
    const isRear = viewSide === 'rear';

    // 1. Schränke rendern
    const cabinetsHtml = layout.rackIds
      .map((rackId) => {
        const occ = layout.occupiedByRack.get(rackId) || new Set();
        const devsInRack = layout.rackDevices.filter((d) => layout.placements.get(d.id)?.rackId === rackId);
        const ppEntries = ppMap.byRack.get(rackId) || [];
        const byStartU = new Map();
        const coveredBy2U = new Set();
        for (const d of devsInRack) {
          const p = layout.placements.get(d.id);
          byStartU.set(p.u, { dev: d, placement: p });
          for (let k = 1; k < p.heightU; k++) coveredBy2U.add(p.u + k);
        }

        const slotsHtml = [];
        for (let u = 1; u <= layout.effectiveHeightU; u++) {
          if (coveredBy2U.has(u)) continue;
          const entry = byStartU.get(u);
          if (entry) {
            const { dev, placement } = entry;
            const isSel = Boolean(selection?.kind === 'device' && selection.id === dev.id);
            const powered = isDevicePowered(dev);
            const upTarget = findNextFreeSlot(occ, placement.u, placement.heightU, layout.effectiveHeightU, -1);
            const downTarget = findNextFreeSlot(occ, placement.u, placement.heightU, layout.effectiveHeightU, 1);
            const canSwapRack = layout.rackIds.length > 1;
            const uLabel = placement.heightU > 1 ? `HE ${u}–${u + placement.heightU - 1}` : `HE ${u}`;

            let faceplateSvg = '';
            if (dev.type === 'server') {
              faceplateSvg = isRear
                ? renderServerRearSvg(dev, linkIndex, runtimeState, selection, armedPort, ppMap)
                : renderServerFrontSvg(dev, linkIndex, runtimeState, selection, armedPort, ppMap, uidLocatorOn);
            } else {
              faceplateSvg = isRear
                ? renderNetGearRearSvg(dev, linkIndex)
                : renderNetGearFrontSvg(dev, linkIndex, runtimeState, selection, armedPort, ppMap);
            }

            const flipBtnHtml =
              dev.type === 'server' && !isRear
                ? `<button type="button" class="sim-rack-ctrl-btn sim-rack-flip-btn" data-act="flip-rear" data-device-id="${esc(dev.id)}" title="Zur Rückseite wechseln (NICs, BMC/IPMI &amp; Netzteile)" aria-label="${esc(dev.name)}: Rückseite anzeigen">NICs &amp; PSU →</button>`
                : isRear
                  ? `<button type="button" class="sim-rack-ctrl-btn sim-rack-flip-btn" data-act="flip-front" data-device-id="${esc(dev.id)}" title="Zur Vorderseite wechseln" aria-label="${esc(dev.name)}: Vorderseite anzeigen">← Front</button>`
                  : '';

            slotsHtml.push(`
              <div class="sim-rack-slot occupied${placement.heightU > 1 ? ` u-${placement.heightU}` : ''}" data-rack-id="${esc(rackId)}" data-u="${u}">
                <span class="sim-rack-u-num">${esc(uLabel)}</span>
                <div class="sim-rack-unit type-${esc(dev.type)}${placement.heightU > 1 ? ` u-${placement.heightU}` : ''}${isSel ? ' sel' : ''}${powered ? '' : ' is-powered-off'}"
                     draggable="true"
                     data-device-id="${esc(dev.id)}"
                     data-rack-id="${esc(rackId)}"
                     data-u="${placement.u}"
                     data-height-u="${placement.heightU}">
                  ${faceplateSvg}
                  <div class="sim-rack-unit-ctrls">
                    ${flipBtnHtml}
                    <button type="button" class="sim-rack-ctrl-btn sim-rack-power-btn${powered ? '' : ' is-off'}" data-act="power" data-device-id="${esc(dev.id)}"
                            aria-pressed="${powered ? 'true' : 'false'}"
                            aria-label="${powered ? `${esc(dev.name)}: Gerät ausschalten` : `${esc(dev.name)}: Gerät einschalten`}"
                            title="${powered ? `${esc(dev.name)} ausschalten (Strom trennen)` : `${esc(dev.name)} einschalten`}">⏻</button>
                    <button type="button" class="sim-rack-ctrl-btn" data-act="up" data-device-id="${esc(dev.id)}"
                            aria-label="${esc(dev.name)}: Eine HE nach oben"
                            title="Eine HE nach oben verschieben"${upTarget === null ? ' disabled' : ''}>▲</button>
                    <button type="button" class="sim-rack-ctrl-btn" data-act="down" data-device-id="${esc(dev.id)}"
                            aria-label="${esc(dev.name)}: Eine HE nach unten"
                            title="Eine HE nach unten verschieben"${downTarget === null ? ' disabled' : ''}>▼</button>
                    ${
                      canSwapRack
                        ? `<button type="button" class="sim-rack-ctrl-btn" data-act="swap-rack" data-device-id="${esc(dev.id)}" aria-label="${esc(dev.name)}: Rack wechseln" title="In anderes Rack verschieben">⇄</button>`
                        : ''
                    }
                    <button type="button" class="sim-rack-ctrl-btn" data-act="console" data-device-id="${esc(dev.id)}" aria-label="${esc(dev.name)}: Konsole öffnen" title="Konsole für ${esc(dev.name)} öffnen">&gt;_</button>
                  </div>
                </div>
              </div>
            `);
          } else {
            slotsHtml.push(`
              <div class="sim-rack-slot empty" data-rack-id="${esc(rackId)}" data-u="${u}">
                <span class="sim-rack-u-num">HE ${u}</span>
                <div class="sim-rack-empty-slot" data-rack-id="${esc(rackId)}" data-u="${u}">
                  <span>Freier Einschub · HE ${u}</span>
                </div>
              </div>
            `);
          }
        }

        const freeU = Math.max(0, layout.effectiveHeightU - occ.size);
        return `
          <div class="sim-rack-cabinet${isRear ? ' is-rear' : ''}" data-rack-id="${esc(rackId)}">
            <div class="sim-rack-cab-head">
              <b>${esc(formatRackLabel(rackId))} · 19"-Schrank (${isRear ? 'Rückseite' : 'Vorderseite'})</b>
              <span class="sim-rack-cab-meta">${devsInRack.length} Geräte · ${freeU} HE frei</span>
            </div>
            <div class="sim-rack-frame">
              <div class="sim-rack-duct left" aria-hidden="true"></div>
              <div class="sim-rack-bay">
                <div class="sim-rack-patchpanel">${isRear ? renderPatchpanelRearSvg(ppEntries, selection) : renderPatchpanelFrontSvg(ppEntries, selection, runtimeState)}</div>
                ${isRear ? '' : `<div class="sim-rack-rangierfeld">${renderRangierfeldSvg()}</div>`}
                <div class="sim-rack-slots">${slotsHtml.join('')}</div>
                <div class="sim-rack-pdu">${renderPduSvg(devsInRack, isRear)}</div>
                <div class="sim-rack-ups">${renderUpsSvg(telemetry, isRear)}</div>
              </div>
              <div class="sim-rack-duct right" aria-hidden="true"></div>
            </div>
          </div>
        `;
      })
      .join('');

    // 2. Arbeitsplatz & Raum (Desk / Wanddosen-Bereich)
    const deskHtml = layout.deskDevices.length
      ? layout.deskDevices
          .map((dev) => {
            const badge = DEVICE_BADGE[dev.type] || { code: 'DEV', label: dev.type, accent: '#52525b' };
            const isSel = Boolean(selection?.kind === 'device' && selection.id === dev.id);
            const ip = primaryIpOf(dev);
            const consoleTarget = dev.type === 'pc' ? findConsoleTargetForDesk(dev, linkIndex) : null;
            const portsHtml = physicalInterfaces(dev)
              .map((iface) => {
                const info = linkIndex.byPort.get(`${dev.id}::${iface.id}`) || null;
                const ppEntry = ppMap.byDeskPort.get(`${dev.id}::${iface.id}`) || null;
                const media = inferPortMedia(iface);
                const ledCls = portLedClass(dev, iface, info, runtimeState);
                const linkId = info?.link?.id || '';
                const portSel = Boolean(linkId && selection?.kind === 'link' && selection.id === linkId);
                const isArmed = Boolean(armedPort && armedPort.deviceId === dev.id && armedPort.ifaceId === iface.id);
                const isCompat = Boolean(
                  armedPort && !info && armedPort.deviceId !== dev.id && areMediaCompatible(armedPort.media, media),
                );
                const tip = buildPortTooltip(dev, iface, info, runtimeState, ppEntry);
                const peerShort = info?.peerDevice ? `→ ${info.peerDevice.name}` : 'Frei';
                const cls = ['sim-rack-desk-port'];
                if (portSel) cls.push('is-sel');
                if (isArmed) cls.push('is-armed');
                if (isCompat) cls.push('is-compat-target');

                return `
                  <button type="button" class="${cls.join(' ')}"
                          data-device-id="${esc(dev.id)}"
                          data-iface-id="${esc(iface.id)}"
                          data-link-id="${esc(linkId)}"
                          data-media="${esc(media)}"
                          data-tip="${esc(tip)}"
                          title="${esc(tip)}">
                    <span class="sim-rack-desk-jack" aria-hidden="true"></span>
                    <span class="sim-rack-led ${esc(ledCls)}" aria-hidden="true"></span>
                    <b>${esc(iface.name || iface.id)}</b>
                    <small>${esc(MEDIA_LABELS[media] || media)} · ${esc(peerShort)}</small>
                    ${ppEntry ? `<span class="sim-rack-wall-tag">Dose ${esc(ppEntry.wallLabel)}</span>` : ''}
                  </button>
                `;
              })
              .join('');

            return `
              <div class="sim-rack-desk-card${isSel ? ' sel' : ''}" data-device-id="${esc(dev.id)}">
                <div class="sim-rack-desk-head">
                  <span class="sim-rack-desk-badge" style="background:${esc(badge.accent)}">${esc(badge.code)}</span>
                  <b>${esc(dev.name)}</b>
                  ${ip ? `<span class="sim-rack-desk-ip">${esc(ip)}</span>` : ''}
                </div>
                <div class="sim-rack-desk-ports">${portsHtml}</div>
                ${
                  consoleTarget
                    ? `<button type="button" class="btn sm go sim-rack-con-btn" data-console-target="${esc(consoleTarget.id)}">Konsole öffnen → ${esc(consoleTarget.name)}</button>`
                    : ''
                }
              </div>
            `;
          })
          .join('')
      : '<div class="sim-empty">Keine Arbeitsplatz- oder Wandgeräte (PC, WLAN-AP, Hub, WAN) in dieser Topologie.</div>';

    const activeCable = typeof getActiveCableType === 'function' ? getActiveCableType() : 'auto';
    const activeCableLabel = CABLE_META[activeCable]?.label || 'Automatik';
    const armBannerHtml = armedPort
      ? `
        <div class="sim-rack-arm-banner" role="status">
          <span><b>Kabel stecken:</b> Wähle einen kompatiblen Zielport für <b>${esc(armedPort.deviceName)} · ${esc(armedPort.ifaceName)}</b> (${esc(MEDIA_LABELS[armedPort.media] || armedPort.media)} · ${esc(activeCableLabel)}) …</span>
          <button type="button" class="btn sm sim-rack-arm-cancel">Abbrechen</button>
        </div>
      `
      : '';

    containerEl.innerHTML = `
      <div class="sim-rack">
        <div class="sim-rack-bar">
          <div class="sim-rack-bar-group">
            <div class="pe-seg sim-rack-view-seg" role="group" aria-label="Rack-Ansicht Vorderseite oder Rückseite">
              <button type="button" data-side="front" class="${!isRear ? 'on' : ''}" aria-pressed="${!isRear ? 'true' : 'false'}" title="Vorderseite: Patchpanel, Ports, Server-Laufwerke">Vorderseite</button><button type="button" data-side="rear" class="${isRear ? 'on' : ''}" aria-pressed="${isRear ? 'true' : 'false'}" title="Rückseite: Netzteile, PDU, Server-NICs &amp; LSA+">Rückseite</button>
            </div>
            <button type="button" class="btn sm sim-rack-autopack" title="Geräte nach Rechenzentrums-Regeln anordnen (Switches oben, schwere Server unten)">Auto-Bestücken</button>
            <button type="button" class="btn sm sim-rack-add" title="Zusätzlichen 19-Zoll-Schrank anlegen">+ ${nextRackNum}. Rack</button>
            <label class="sim-rack-bar-group" style="font-size:11px;font-weight:700;gap:4px">
              <span>Höhe</span>
              <select class="sim-select sim-rack-height" aria-label="Rack-Höhe in Höheneinheiten">
                <option value="12"${rackHeightU === 12 ? ' selected' : ''}>12 HE</option>
                <option value="16"${rackHeightU === 16 ? ' selected' : ''}>16 HE</option>
                <option value="24"${rackHeightU === 24 ? ' selected' : ''}>24 HE</option>
              </select>
            </label>
            <label class="sim-rack-toggle">
              <input type="checkbox" class="sim-rack-cables-chk"${showCables ? ' checked' : ''}>
              <span>Kabel</span>
            </label>
          </div>
          <div class="sim-rack-legend" aria-label="Legende für Ports und Kabel">
            <span class="sim-rack-leg-item"><i class="sim-rack-leg-line" style="border-color:#2563eb"></i>Patch</span>
            <span class="sim-rack-leg-item"><i class="sim-rack-leg-line" style="border-color:#d97706"></i>LWL SM</span>
            <span class="sim-rack-leg-item"><i class="sim-rack-leg-line" style="border-color:#0891b2"></i>LWL MM</span>
            <span class="sim-rack-leg-item"><i class="sim-rack-leg-line dashed" style="border-color:#0284c7"></i>Konsole</span>
            ${
              isRear
                ? `<span class="sim-rack-leg-item"><i class="sim-rack-leg-line" style="border-color:#3f3f46"></i>PDU A</span>
                   <span class="sim-rack-leg-item"><i class="sim-rack-leg-line" style="border-color:#dc2626"></i>PDU B</span>`
                : `<span class="sim-rack-leg-item"><i class="sim-rack-leg-line dashed" style="border-color:#71717a"></i>Verlegekabel</span>`
            }
          </div>
        </div>

        <div class="sim-rack-telemetry" aria-label="Rack-Telemetrie und Best-Practice-Check">
          <span class="sim-rack-metric"><span>Belegte HE</span><b>${telemetry.usedU} / ${telemetry.totalU} HE</b></span>
          <span class="sim-rack-metric"><span>Leistung</span><b>~${telemetry.totalWatts} W</b></span>
          <span class="sim-rack-metric"><span>Wärmelast</span><b>~${telemetry.btuPerHour} BTU/h</b></span>
          <span class="sim-rack-metric"><span>USV-Autonomie</span><b>~${telemetry.autonomyMin} min</b></span>
          <span class="sim-rack-bp-pill ${telemetry.bpOk ? 'ok' : 'warn'}">${esc(telemetry.bpText)}</span>
        </div>

        ${armBannerHtml}

        <div class="sim-rack-stage">
          <div class="sim-rack-cabinets">${cabinetsHtml}</div>
          <aside class="sim-rack-room" aria-label="Büro, Wanddosen und Arbeitsplätze">
            <div class="sim-rack-room-h">Büro &amp; Wanddosen (${layout.deskDevices.length})</div>
            <div class="sim-rack-desk-list">${deskHtml}</div>
          </aside>
          <svg class="sim-rack-cables-svg" aria-hidden="true"></svg>
        </div>

        <div class="sim-rack-path-card"></div>
      </div>
    `;

    renderPathCard(hoveredLinkId);
    bindEvents(layout, linkIndex);
    observeStage();
    scheduleCables();
  }

  function observeStage() {
    if (resizeObs) {
      resizeObs.disconnect();
      resizeObs = null;
    }
    const stageEl = containerEl.querySelector('.sim-rack-stage');
    if (stageEl && typeof ResizeObserver === 'function') {
      resizeObs = new ResizeObserver(() => scheduleCables());
      resizeObs.observe(stageEl);
    }
  }

  function handlePortActivation(el, linkIndex) {
    const devId = el.dataset.deviceId;
    const ifaceId = el.dataset.ifaceId;
    const linkId = el.dataset.linkId;
    const media = el.dataset.media;
    const dev = linkIndex.devMap.get(devId);
    const iface = dev?.interfaces?.find((i) => i.id === ifaceId);
    const info = linkIndex.byPort.get(`${devId}::${ifaceId}`) || null;

    // 1. Wenn Kabelstecken aktiv ist:
    if (armedPort) {
      if (armedPort.deviceId === devId && armedPort.ifaceId === ifaceId) {
        armedPort = null;
        renderInternal();
        return;
      }
      if (!info && media !== 'wifi' && armedPort.deviceId !== devId) {
        const srcDev = armedPort.deviceId;
        const srcIf = armedPort.ifaceId;
        armedPort = null;
        if (typeof onConnectPorts === 'function') {
          onConnectPorts(srcDev, srcIf, devId, ifaceId);
        }
        renderInternal();
        return;
      }
      // Klick auf belegten Port hebt Arm-Modus auf und wählt Link aus
      armedPort = null;
      renderInternal();
    }

    // 2. Freier Port (kein Wi-Fi): direktes Kabelstecken im Rack aktivieren!
    if (!info && media !== 'wifi' && dev && iface) {
      armedPort = {
        deviceId: devId,
        ifaceId,
        deviceName: dev.name || devId,
        ifaceName: iface.name || ifaceId,
        media: inferPortMedia(iface),
      };
      renderInternal();
      return;
    }

    // 3. Belegter Port: Link auswählen & Verkabelungs-Pfad anzeigen
    if (linkId) {
      if (typeof onSelectLink === 'function') onSelectLink(linkId);
      renderPathCard(linkId);
      return;
    }
    if (devId && typeof onSelectDevice === 'function') {
      onSelectDevice(devId);
    }
  }

  function bindEvents(layout, linkIndex) {
    // Vorderseite / Rückseite Umschalter
    containerEl.querySelectorAll('.sim-rack-view-seg button').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextSide = btn.dataset.side === 'rear' ? 'rear' : 'front';
        if (nextSide !== viewSide) {
          viewSide = nextSide;
          renderInternal();
        }
      });
    });

    // Auto-Bestücken
    const autoBtn = containerEl.querySelector('.sim-rack-autopack');
    if (autoBtn) {
      autoBtn.addEventListener('click', () => {
        if (typeof onAutoPackRack === 'function') onAutoPackRack();
      });
    }

    // + Rack
    const addBtn = containerEl.querySelector('.sim-rack-add');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        const nextId = `rack-${layout.rackIds.length + 1}`;
        if (!extraRackIds.includes(nextId)) extraRackIds.push(nextId);
        if (typeof onAddRack === 'function') onAddRack(nextId);
        renderInternal();
      });
    }

    // Rack-Höhe
    const heightSel = containerEl.querySelector('.sim-rack-height');
    if (heightSel) {
      heightSel.addEventListener('change', () => {
        rackHeightU = Number(heightSel.value) || 12;
        renderInternal();
      });
    }

    // Kabel-Sichtbarkeit
    const cablesChk = containerEl.querySelector('.sim-rack-cables-chk');
    if (cablesChk) {
      cablesChk.addEventListener('change', () => {
        showCables = cablesChk.checked;
        drawCableOverlay();
      });
    }

    // Kabelstecken abbrechen
    const cancelArmBtn = containerEl.querySelector('.sim-rack-arm-cancel');
    if (cancelArmBtn) {
      cancelArmBtn.addEventListener('click', () => {
        armedPort = null;
        renderInternal();
      });
    }

    // Patchpanel Keystone / LSA+ Ports
    containerEl.querySelectorAll('.sim-rack-pp-port[data-pp-link-id]').forEach((ppEl) => {
      const lid = ppEl.dataset.ppLinkId;
      ppEl.addEventListener('mouseenter', () => {
        hoveredLinkId = lid;
        highlightLinkVisuals(lid);
        renderPathCard(lid);
      });
      ppEl.addEventListener('mouseleave', () => {
        hoveredLinkId = null;
        highlightLinkVisuals(null);
        renderPathCard(null);
      });
      ppEl.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (lid && typeof onSelectLink === 'function') onSelectLink(lid);
      });
      ppEl.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          ev.stopPropagation();
          if (lid && typeof onSelectLink === 'function') onSelectLink(lid);
        }
      });
    });

    // Front-/Rear-Ports & Desk-Ports
    containerEl.querySelectorAll('.sim-rack-port, .sim-rack-desk-port').forEach((portEl) => {
      portEl.addEventListener('mouseenter', () => {
        const lid = portEl.dataset.linkId;
        if (lid) {
          hoveredLinkId = lid;
          highlightLinkVisuals(lid);
          renderPathCard(lid);
        }
      });
      portEl.addEventListener('mouseleave', () => {
        if (hoveredLinkId) {
          hoveredLinkId = null;
          highlightLinkVisuals(null);
          renderPathCard(null);
        }
      });
      portEl.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (ev.shiftKey && portEl.dataset.linkId && typeof onToggleLink === 'function') {
          onToggleLink(portEl.dataset.linkId);
          return;
        }
        handlePortActivation(portEl, linkIndex);
      });
      portEl.addEventListener('dblclick', (ev) => {
        ev.stopPropagation();
        if (portEl.dataset.linkId && typeof onToggleLink === 'function') {
          onToggleLink(portEl.dataset.linkId);
        }
      });
      portEl.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          ev.stopPropagation();
          handlePortActivation(portEl, linkIndex);
        }
      });
    });

    // Server Blue UID Locator LED
    containerEl.querySelectorAll('.sim-rack-uid-led').forEach((uidEl) => {
      const toggleUid = (ev) => {
        ev.stopPropagation();
        const devId = uidEl.dataset.uidDeviceId;
        if (!devId) return;
        if (uidLocatorOn.has(devId)) uidLocatorOn.delete(devId);
        else uidLocatorOn.add(devId);
        renderInternal();
      };
      uidEl.addEventListener('click', toggleUid);
      uidEl.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          toggleUid(ev);
        }
      });
    });

    // Rear PSU & PDU Power-Schalter
    containerEl.querySelectorAll('.sim-rack-psu[data-psu-device-id]').forEach((psuEl) => {
      const togglePsu = (ev) => {
        ev.stopPropagation();
        const devId = psuEl.dataset.psuDeviceId;
        const dev = linkIndex.devMap.get(devId);
        if (dev && typeof onTogglePower === 'function') {
          onTogglePower(devId, !isDevicePowered(dev));
        }
      };
      psuEl.addEventListener('click', togglePsu);
      psuEl.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          togglePsu(ev);
        }
      });
    });

    // Rack-Gerät auswählen + Dragstart
    containerEl.querySelectorAll('.sim-rack-unit').forEach((unitEl) => {
      unitEl.addEventListener('click', () => {
        const devId = unitEl.dataset.deviceId;
        if (devId && typeof onSelectDevice === 'function') onSelectDevice(devId);
      });
      unitEl.addEventListener('dragstart', (ev) => {
        dragDeviceId = unitEl.dataset.deviceId;
        if (ev.dataTransfer) {
          ev.dataTransfer.effectAllowed = 'move';
          ev.dataTransfer.setData('text/plain', dragDeviceId || '');
        }
      });
      unitEl.addEventListener('dragend', () => {
        dragDeviceId = null;
        containerEl.querySelectorAll('.sim-rack-slot.drag-over').forEach((s) => s.classList.remove('drag-over'));
      });
    });

    // Leere Slots als Drop-Ziele
    containerEl.querySelectorAll('.sim-rack-slot.empty').forEach((slotEl) => {
      const canDropHere = () => {
        if (!dragDeviceId) return false;
        const cur = layout.placements.get(dragDeviceId);
        const heightU = Number.isInteger(cur?.heightU) && cur.heightU >= 1 && cur.heightU <= 4 ? cur.heightU : 1;
        const targetRackId = slotEl.dataset.rackId;
        const targetU = Number(slotEl.dataset.u);
        if (targetU + heightU - 1 > layout.effectiveHeightU) return false;
        const occ = layout.occupiedByRack.get(targetRackId) || new Set();
        for (let k = targetU; k < targetU + heightU; k++) {
          if (cur && cur.rackId === targetRackId && k >= cur.u && k < cur.u + cur.heightU) continue;
          if (occ.has(k)) return false;
        }
        return true;
      };
      slotEl.addEventListener('dragover', (ev) => {
        if (!canDropHere()) return;
        ev.preventDefault();
        slotEl.classList.add('drag-over');
      });
      slotEl.addEventListener('dragleave', () => {
        slotEl.classList.remove('drag-over');
      });
      slotEl.addEventListener('drop', (ev) => {
        ev.preventDefault();
        slotEl.classList.remove('drag-over');
        const devId = dragDeviceId || ev.dataTransfer?.getData('text/plain');
        dragDeviceId = null;
        if (!devId) return;
        const targetRackId = slotEl.dataset.rackId;
        const targetU = Number(slotEl.dataset.u);
        const cur = layout.placements.get(devId);
        const heightU = Number.isInteger(cur?.heightU) && cur.heightU >= 1 && cur.heightU <= 4 ? cur.heightU : 1;
        if (typeof onMoveRack === 'function') {
          onMoveRack(devId, { rackId: targetRackId, u: targetU, heightU });
        }
      });
    });

    // Unit-Controls: Flip, Power, Up, Down, Rack-Wechsel, Konsole
    containerEl.querySelectorAll('.sim-rack-ctrl-btn').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const act = btn.dataset.act;
        const devId = btn.dataset.deviceId;
        const cur = layout.placements.get(devId);
        if (!devId || !cur) return;

        if (act === 'flip-rear') {
          viewSide = 'rear';
          renderInternal();
          return;
        }
        if (act === 'flip-front') {
          viewSide = 'front';
          renderInternal();
          return;
        }
        if (act === 'power') {
          const dev = linkIndex.devMap.get(devId);
          if (dev && typeof onTogglePower === 'function') {
            onTogglePower(devId, !isDevicePowered(dev));
          }
          return;
        }
        if (act === 'console') {
          if (typeof onOpenConsole === 'function') onOpenConsole(devId);
          return;
        }
        if (act === 'up' || act === 'down') {
          const occ = layout.occupiedByRack.get(cur.rackId) || new Set();
          const nextU = findNextFreeSlot(
            occ,
            cur.u,
            cur.heightU,
            layout.effectiveHeightU,
            act === 'up' ? -1 : 1,
          );
          if (nextU !== null && typeof onMoveRack === 'function') {
            onMoveRack(devId, { rackId: cur.rackId, u: nextU, heightU: cur.heightU });
          }
          return;
        }
        if (act === 'swap-rack') {
          const idx = layout.rackIds.indexOf(cur.rackId);
          const nextRackId = layout.rackIds[(idx + 1) % layout.rackIds.length];
          const occ = layout.occupiedByRack.get(nextRackId) || new Set();
          const freeU = findAnyFreeSlot(occ, cur.heightU, layout.effectiveHeightU);
          if (typeof onMoveRack === 'function') {
            onMoveRack(devId, { rackId: nextRackId, u: freeU, heightU: cur.heightU });
          }
        }
      });
    });

    // Desk-Karten anklicken & Konsolen-Button
    containerEl.querySelectorAll('.sim-rack-desk-card').forEach((cardEl) => {
      cardEl.addEventListener('click', () => {
        const devId = cardEl.dataset.deviceId;
        if (devId && typeof onSelectDevice === 'function') onSelectDevice(devId);
      });
    });

    containerEl.querySelectorAll('.sim-rack-con-btn').forEach((btn) => {
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const targetId = btn.dataset.consoleTarget;
        if (targetId && typeof onOpenConsole === 'function') onOpenConsole(targetId);
      });
    });
  }

  function updateTraffic(activeLinkIds) {
    lastRuntimeState = { ...lastRuntimeState, activeLinkIds };
    if (!containerEl || !containerEl.firstElementChild) return;

    containerEl.querySelectorAll('.sim-rack-cable[data-link-id]').forEach((el) => {
      const lid = el.dataset.linkId;
      const on = Boolean(lid && !el.classList.contains('is-down') && hasActiveLink(activeLinkIds, lid));
      el.classList.toggle('is-active', on);
    });

    containerEl.querySelectorAll('.sim-rack-port[data-link-id], .sim-rack-desk-port[data-link-id]').forEach((portEl) => {
      const lid = portEl.dataset.linkId;
      const led = portEl.querySelector('.sim-rack-led');
      if (!led || !led.classList.contains('led-up')) return;
      const on = Boolean(lid && hasActiveLink(activeLinkIds, lid));
      led.classList.toggle('led-active', on);
    });

    containerEl.querySelectorAll('.sim-rack-pp-port[data-pp-link-id][data-pp-up="1"]').forEach((ppEl) => {
      const lid = ppEl.dataset.ppLinkId;
      const led = ppEl.querySelector('.sim-rack-pp-led');
      if (!led) return;
      const on = Boolean(lid && hasActiveLink(activeLinkIds, lid));
      led.setAttribute('fill', on ? '#86efac' : '#22c55e');
    });
  }

  return {
    render(topology, selection, runtimeState = {}) {
      lastTopology = topology;
      lastSelection = selection || null;
      lastRuntimeState = runtimeState || {};
      renderInternal();
    },
    updateTraffic,
    destroy() {
      cancelAnimationFrame(layoutRaf);
      window.removeEventListener('keydown', onGlobalKeyDown);
      if (resizeObs) {
        resizeObs.disconnect();
        resizeObs = null;
      }
      containerEl.innerHTML = '';
    },
  };
}
