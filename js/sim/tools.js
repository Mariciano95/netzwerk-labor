/* =========================================================================
   Netzwerk Labor · Netzwerk-Simulator: FISI-Werkzeuge
   Subnetz-Rechner (+ VLSM/Binär), Routen-Tabellen-Diff & Fehleranalyse
   ========================================================================= */
import { computeSubnetInfo, diffRouteTables } from './engine/index.js';
import { icon } from '../icons.js';

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const ROUTE_SRC_BADGE = {
  connected: { code: 'C', cls: 'src-c' },
  static: { code: 'S', cls: 'src-s' },
  ospf: { code: 'O', cls: 'src-o' },
  slaac: { code: 'RA', cls: 'src-o' },
};

function cloneRoutes(routes) {
  return (routes || []).map((r) => ({ ...r }));
}

function ipToInt(ip) {
  const parts = String(ip || '').split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return (((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + parts[3]) >>> 0;
}

function intToIp(num) {
  const u = num >>> 0;
  return `${(u >>> 24) & 255}.${(u >>> 16) & 255}.${(u >>> 8) & 255}.${u & 255}`;
}

function computeVlsmSplits(info, count) {
  if (!info || !info.ok || !count || count < 2) return [];
  const extraBits = Math.round(Math.log2(count));
  const childPrefix = info.prefix + extraBits;
  if (childPrefix > 30) return [];
  const baseInt = ipToInt(info.network);
  if (baseInt === null) return [];
  const blockSize = Math.pow(2, 32 - childPrefix);
  const out = [];
  for (let i = 0; i < count; i++) {
    const netIp = intToIp((baseInt + i * blockSize) >>> 0);
    const sub = computeSubnetInfo(`${netIp}/${childPrefix}`);
    if (sub && sub.ok) {
      out.push({
        cidr: `${sub.network}/${sub.prefix}`,
        network: sub.network,
        broadcast: sub.broadcast,
        range: `${sub.firstHost} – ${sub.lastHost}`,
        hosts: sub.usableHosts,
      });
    }
  }
  return out;
}

function renderBinaryBitsHtml(binaryStr, prefix) {
  const bits = String(binaryStr || '').replace(/[^01]/g, '');
  if (bits.length !== 32) return `<code>${esc(binaryStr || '')}</code>`;
  const parts = [];
  for (let i = 0; i < 32; i++) {
    if (i > 0 && i % 8 === 0) parts.push('<span class="sim-bin-dot">.</span>');
    const cls = i < prefix ? 'sim-bin-net' : 'sim-bin-host';
    parts.push(`<span class="${cls}">${bits[i]}</span>`);
  }
  return parts.join('');
}

function formatRouteLine(r) {
  if (!r) return '';
  const target = `${r.dst}/${r.prefix ?? ''}`;
  const via = r.nextHop ? `via ${r.nextHop}` : r.ifaceName || r.ifaceId || 'direkt';
  const met = Number.isFinite(r.metric) ? ` · Metrik ${r.metric}` : '';
  return `${target} ${via}${met}`;
}

function routeSrcHtml(r) {
  const key = r?.source || r?.type || 'static';
  const meta = ROUTE_SRC_BADGE[key] || { code: String(key).slice(0, 2).toUpperCase(), cls: 'src-s' };
  return `<span class="sim-rt-src ${esc(meta.cls)}">${esc(meta.code)}</span>`;
}

function formatTimeMs(ms) {
  const v = Number(ms);
  if (!Number.isFinite(v)) return '0 ms';
  return `${Math.round(v * 10) / 10} ms`;
}

/**
 * Erstellt das Werkzeuge-Panel (Subnetz-Rechner, Routen-Diff, Fehleranalyse).
 * @param {HTMLElement} containerEl
 * @param {{
 *   getSim: () => any,
 *   getSelectedDeviceId?: () => string | null,
 *   onSelectDevice?: (deviceId: string) => void,
 *   onSelectLink?: (linkId: string) => void,
 *   onInspectPacket?: (packetId: string) => void,
 *   onTopologyMutated?: (info?: { snapBefore?: any, message?: string }) => void
 * }} callbacks
 */
export function createToolsPanel(
  containerEl,
  { getSim, getSelectedDeviceId, onSelectDevice, onSelectLink, onInspectPacket, onTopologyMutated } = {},
) {
  let activeSubtab = 'subnet'; // 'subnet' | 'routediff' | 'diagnose'
  let subnetInput = '192.168.10.42/26';
  let subnetMaskInput = '';
  let vlsmCount = 0; // 0 | 2 | 4 | 8
  let diffDeviceId = '';
  let baselineSource = 'manual'; // 'manual' | snapshotId
  let drillFeedback = '';
  const baselines = new Map(); // deviceId -> { timeMs, label, routes }
  const snapshotRoutes = new Map(); // `${snapshotId}::${deviceId}` -> routes

  function getDiagnoses() {
    const sim = typeof getSim === 'function' ? getSim() : null;
    if (!sim || typeof sim.diagnoseFailures !== 'function') return [];
    try {
      const res = sim.diagnoseFailures();
      return Array.isArray(res) ? res : [];
    } catch {
      return [];
    }
  }

  function routingDevices() {
    const sim = typeof getSim === 'function' ? getSim() : null;
    const devs = sim?.getTopology?.()?.devices || [];
    return devs.filter((d) => d.type !== 'hub' && d.type !== 'ap');
  }

  function resolveDiffDeviceId() {
    const devs = routingDevices();
    if (!devs.length) return '';
    if (diffDeviceId && devs.some((d) => d.id === diffDeviceId)) return diffDeviceId;
    const selId = typeof getSelectedDeviceId === 'function' ? getSelectedDeviceId() : null;
    if (selId && devs.some((d) => d.id === selId)) return selId;
    const preferred = devs.find((d) => d.type === 'router' || d.type === 'l3switch' || d.type === 'firewall');
    return (preferred || devs[0]).id;
  }

  function syncSnapshotRouteCache() {
    const sim = typeof getSim === 'function' ? getSim() : null;
    if (!sim || typeof sim.getSnapshots !== 'function') return;
    const snaps = sim.getSnapshots() || [];
    const nowMs = Number(sim.getTimeMs?.() || 0);
    const devs = routingDevices();
    for (const s of snaps) {
      if (s.auto) continue;
      const probeKey = `${s.id}::__seen__`;
      if (snapshotRoutes.has(probeKey)) continue;
      if (Math.abs((Number(s.timeMs) || 0) - nowMs) < 1) {
        snapshotRoutes.set(probeKey, []);
        for (const d of devs) {
          snapshotRoutes.set(`${s.id}::${d.id}`, cloneRoutes(sim.getRoutingTable?.(d.id) || []));
        }
      }
    }
  }

  function captureRouteBaseline(deviceId, label = 'Baseline') {
    const sim = typeof getSim === 'function' ? getSim() : null;
    if (!sim) return false;
    const targetId = deviceId || resolveDiffDeviceId();
    if (!targetId) return false;
    const routes = cloneRoutes(sim.getRoutingTable?.(targetId) || []);
    const timeMs = sim.getTimeMs?.() || 0;
    baselines.set(targetId, { timeMs, label, routes });
    syncSnapshotRouteCache();
    return true;
  }

  function fillFromSelectedDevice() {
    const sim = typeof getSim === 'function' ? getSim() : null;
    if (!sim) return;
    const topo = sim.getTopology?.();
    const selId = typeof getSelectedDeviceId === 'function' ? getSelectedDeviceId() : null;
    const ordered = [];
    if (selId) {
      const found = topo?.devices?.find((d) => d.id === selId);
      if (found) ordered.push(found);
    }
    for (const d of topo?.devices || []) {
      if (d.id !== selId) ordered.push(d);
    }
    for (const dev of ordered) {
      const iface = (dev.interfaces || []).find((i) => i.ip && i.mask);
      if (iface) {
        subnetInput = iface.ip;
        subnetMaskInput = iface.mask;
        return;
      }
    }
  }

  function renderSubnetTab() {
    const maskArg = subnetMaskInput.trim() || undefined;
    const info = computeSubnetInfo(subnetInput.trim(), maskArg);

    let resultHtml = '';
    if (!info || !info.ok) {
      resultHtml = `<div class="sim-inline-err">${esc(info?.error || 'Bitte eine gültige IPv4/CIDR-Adresse eingeben (z. B. 192.168.10.42/26).')}</div>`;
    } else {
      const vlsmList = vlsmCount >= 2 ? computeVlsmSplits(info, vlsmCount) : [];
      const vlsmTooDeep = vlsmCount >= 2 && info.prefix + Math.round(Math.log2(vlsmCount)) > 30;
      const hostRange =
        info.usableHosts > 0 ? `${info.firstHost} – ${info.lastHost}` : `${info.firstHost} (Punkt-zu-Punkt / Host)`;

      resultHtml = `
        <div class="sim-tools-kv-grid">
          <div class="sim-tools-kv"><span class="sim-tools-kv-k">Netzadresse</span><code class="sim-tools-kv-v">${esc(info.network)}/${esc(info.prefix)}</code></div>
          <div class="sim-tools-kv"><span class="sim-tools-kv-k">Broadcast</span><code class="sim-tools-kv-v">${info.hasBroadcast === false ? 'keiner (/31 und /32, RFC 3021)' : esc(info.broadcast)}</code></div>
          <div class="sim-tools-kv wide"><span class="sim-tools-kv-k">Nutzbarer Hostbereich</span><code class="sim-tools-kv-v">${esc(hostRange)}</code></div>
          <div class="sim-tools-kv"><span class="sim-tools-kv-k">Nutzbare Hosts</span><b class="sim-tools-kv-v">${esc(Number(info.usableHosts ?? 0).toLocaleString('de-DE'))} <small>(${esc(Number(info.totalAddresses ?? 0).toLocaleString('de-DE'))} ges.)</small></b></div>
          <div class="sim-tools-kv"><span class="sim-tools-kv-k">Klasse / Bereich</span><b class="sim-tools-kv-v">Kl. ${esc(info.ipClass)} · ${esc(info.scope || (info.isPrivate ? 'Privat' : 'Öffentlich'))}</b></div>
          <div class="sim-tools-kv"><span class="sim-tools-kv-k">Subnetzmaske</span><code class="sim-tools-kv-v">${esc(info.mask)}</code></div>
          <div class="sim-tools-kv"><span class="sim-tools-kv-k">Wildcard-Maske</span><code class="sim-tools-kv-v">${esc(info.wildcard)}</code></div>
        </div>

        <div class="sim-tools-bin-box">
          <div class="sim-tools-bin-row">
            <span class="sim-tools-bin-lbl">IPv4</span>
            <span class="sim-tools-bin-bits">${renderBinaryBitsHtml(info.binaryIp, info.prefix)}</span>
          </div>
          <div class="sim-tools-bin-row">
            <span class="sim-tools-bin-lbl">Maske</span>
            <span class="sim-tools-bin-bits">${renderBinaryBitsHtml(info.binaryMask, info.prefix)}</span>
          </div>
          <div class="sim-tools-bin-legend">
            <span><i class="sim-bin-net">■</i> Netzanteil (/${esc(info.prefix)})</span>
            <span><i class="sim-bin-host">■</i> Hostanteil (${esc(32 - info.prefix)} Bit)</span>
          </div>
        </div>

        ${
          vlsmTooDeep
            ? `<div class="sim-inline-err">Präfix /${esc(info.prefix)} lässt sich nicht weiter in ${esc(vlsmCount)} gleich große nutzbare Teilnetze (≤ /30) aufteilen.</div>`
            : vlsmList.length
              ? `
                <div class="sim-tools-vlsm">
                  <div class="sim-section-h">Gleich große Teilnetze (FLSM, ${esc(vlsmList.length)} Stück)</div>
                  <p class="sim-ll-hint">Alle Teilnetze haben dieselbe Maske. VLSM hieße: unterschiedliche Masken je nach Bedarf.</p>
                  <table class="sim-mini-table">
                    <thead><tr><th>Subnetz</th><th>Hostbereich</th><th>Broadcast</th></tr></thead>
                    <tbody>
                      ${vlsmList
                        .map(
                          (s) => `
                            <tr>
                              <td><code>${esc(s.cidr)}</code></td>
                              <td><code>${esc(s.range)}</code></td>
                              <td><code>${esc(s.broadcast)}</code></td>
                            </tr>
                          `,
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>
              `
              : ''
        }
      `;
    }

    return `
      <div class="sim-tools-form">
        <div class="sim-form-row">
          <label for="simToolsSubnetIn">IPv4 / CIDR</label>
          <input id="simToolsSubnetIn" class="sim-input" type="text" value="${esc(subnetInput)}" placeholder="z. B. 192.168.10.42/26" spellcheck="false">
        </div>
        <div class="sim-form-row">
          <label for="simToolsMaskIn">Maske (opt.)</label>
          <input id="simToolsMaskIn" class="sim-input" type="text" value="${esc(subnetMaskInput)}" placeholder="z. B. 255.255.255.192" spellcheck="false">
        </div>
        <div class="sim-tools-actions">
          <button type="button" class="btn sm" id="simToolsAutofill">Aus gewähltem Gerät</button>
          <div class="pe-seg sim-tools-vlsm-seg" role="group" aria-label="Gleich große Teilnetze">
            <button type="button" data-vlsm="0"${vlsmCount === 0 ? ' class="on"' : ''}>Teilen aus</button><button type="button" data-vlsm="2"${vlsmCount === 2 ? ' class="on"' : ''}>÷2</button><button type="button" data-vlsm="4"${vlsmCount === 4 ? ' class="on"' : ''}>÷4</button><button type="button" data-vlsm="8"${vlsmCount === 8 ? ' class="on"' : ''}>÷8</button>
          </div>
        </div>
      </div>
      <div class="sim-tools-subnet-out">${resultHtml}</div>
    `;
  }

  function renderRouteDiffTab() {
    const sim = typeof getSim === 'function' ? getSim() : null;
    const devs = routingDevices();
    if (!devs.length) {
      return '<div class="sim-empty">Keine Geräte mit Routing-Tabelle in der aktuellen Topologie.</div>';
    }

    const activeDevId = resolveDiffDeviceId();
    diffDeviceId = activeDevId;
    const currentRoutes = cloneRoutes(sim?.getRoutingTable?.(activeDevId) || []);
    const manualBase = baselines.get(activeDevId) || null;
    const snapshots = (sim?.getSnapshots?.() || []).filter(
      (s) => !s.auto && snapshotRoutes.has(`${s.id}::${activeDevId}`),
    );
    if (baselineSource !== 'manual' && !snapshots.some((s) => s.id === baselineSource)) {
      baselineSource = 'manual';
    }

    // Baseline-Routen ermitteln
    let beforeRoutes = null;
    let beforeCaption = '';
    if (baselineSource === 'manual') {
      if (manualBase) {
        beforeRoutes = manualBase.routes;
        beforeCaption = `${manualBase.label} bei t = ${formatTimeMs(manualBase.timeMs)} (${manualBase.routes.length} Routen)`;
      }
    } else {
      const snap = snapshots.find((s) => s.id === baselineSource);
      const cached = snapshotRoutes.get(`${baselineSource}::${activeDevId}`);
      if (snap && cached) {
        beforeRoutes = cached;
        beforeCaption = `Snapshot „${snap.label}“ bei t = ${formatTimeMs(snap.timeMs)}`;
      } else if (manualBase) {
        beforeRoutes = manualBase.routes;
        beforeCaption = `${manualBase.label} bei t = ${formatTimeMs(manualBase.timeMs)}`;
      }
    }

    let diffBody = '';
    if (!beforeRoutes) {
      diffBody = `
        <div class="sim-empty">
          Noch keine Baseline für dieses Gerät gespeichert.<br>
          Merke dir zuerst die aktuelle Routing-Tabelle, ändere dann Links/OSPF/Routen und vergleiche die Unterschiede live.
        </div>
      `;
    } else {
      const diff = diffRouteTables(beforeRoutes, currentRoutes) || {
        added: [],
        removed: [],
        changed: [],
        unchanged: [],
      };
      const added = diff.added || [];
      const removed = diff.removed || [];
      const changed = diff.changed || [];
      const unchangedCount = Array.isArray(diff.unchanged) ? diff.unchanged.length : Number(diff.unchanged) || 0;

      const rows = [];
      for (const r of added) {
        rows.push(`
          <div class="sim-tools-diff-row is-add">
            <span class="sim-diff-sign">+</span>
            ${routeSrcHtml(r)}
            <div class="sim-diff-main"><code>${esc(formatRouteLine(r))}</code></div>
          </div>
        `);
      }
      for (const r of removed) {
        rows.push(`
          <div class="sim-tools-diff-row is-rem">
            <span class="sim-diff-sign">−</span>
            ${routeSrcHtml(r)}
            <div class="sim-diff-main"><code>${esc(formatRouteLine(r))}</code></div>
          </div>
        `);
      }
      for (const item of changed) {
        const before = item.before || item.from || item;
        const after = item.after || item.to || item;
        const changesText = Array.isArray(item.changes) && item.changes.length
          ? item.changes.join(' · ')
          : `vorher: ${formatRouteLine(before)}`;
        rows.push(`
          <div class="sim-tools-diff-row is-chg">
            <span class="sim-diff-sign">~</span>
            ${routeSrcHtml(after)}
            <div class="sim-diff-main">
              <code>${esc(formatRouteLine(after))}</code>
              <div class="sim-diff-sub">${esc(changesText)}</div>
            </div>
          </div>
        `);
      }

      diffBody = `
        <div class="sim-tools-diff-meta">Vergleich: ${esc(beforeCaption)} → aktuell (${currentRoutes.length} Routen)</div>
        <div class="sim-tools-diff-stats">
          <span class="sim-diff-pill diff-add">+${added.length} Hinzugefügt</span>
          <span class="sim-diff-pill diff-rem">−${removed.length} Entfernt</span>
          <span class="sim-diff-pill diff-chg">~${changed.length} Geändert</span>
          <span class="sim-diff-pill diff-same">=${unchangedCount} Unverändert</span>
        </div>
        ${
          rows.length
            ? `<div class="sim-tools-diff-list">${rows.join('')}</div>`
            : '<div class="sim-tools-ok-card">Keine Abweichungen zur gemerkten Baseline — die Routing-Tabelle ist identisch.</div>'
        }
      `;
    }

    return `
      <div class="sim-tools-diff-bar">
        <div class="sim-form-row">
          <label for="simToolsDiffDev">Gerät</label>
          <select id="simToolsDiffDev" class="sim-select">
            ${devs
              .map(
                (d) =>
                  `<option value="${esc(d.id)}"${d.id === activeDevId ? ' selected' : ''}>${esc(d.name)} (${esc(d.type)})</option>`,
              )
              .join('')}
          </select>
        </div>
        <div class="sim-tools-actions">
          <button type="button" class="btn sm go" id="simToolsCapBase">Baseline merken</button>
          ${
            snapshots.length
              ? `
                <select id="simToolsSnapPick" class="sim-select" aria-label="Vergleichs-Basis">
                  <option value="manual"${baselineSource === 'manual' ? ' selected' : ''}>Gemerkte Baseline</option>
                  ${snapshots
                    .map(
                      (s) =>
                        `<option value="${esc(s.id)}"${baselineSource === s.id ? ' selected' : ''}>Snapshot: ${esc(s.label)}</option>`,
                    )
                    .join('')}
                </select>
              `
              : ''
          }
        </div>
      </div>
      <div class="sim-tools-diff-out">${diffBody}</div>
    `;
  }

  const INFRA_TYPES = new Set(['switch', 'l3switch', 'router', 'firewall']);

  function cloneTopo(topo) {
    return typeof structuredClone === 'function' ? structuredClone(topo) : JSON.parse(JSON.stringify(topo));
  }

  function hasLinkFaults(link) {
    const f = link?.faults;
    if (!f) return false;
    return Boolean(
      f.cableCut ||
      f.latencyMs !== undefined ||
      f.jitterMs ||
      f.lossPct ||
      f.bandwidthMbps ||
      (f.mtu && f.mtu !== 1500),
    );
  }

  function describeLink(topo, link) {
    const devA = (topo?.devices || []).find((d) => d.id === link.a.deviceId);
    const devB = (topo?.devices || []).find((d) => d.id === link.b.deviceId);
    const ifA = devA?.interfaces?.find((i) => i.id === link.a.ifaceId);
    const ifB = devB?.interfaces?.find((i) => i.id === link.b.ifaceId);
    return `${devA?.name || link.a.deviceId}:${ifA?.name || link.a.ifaceId} ↔ ${devB?.name || link.b.deviceId}:${ifB?.name || link.b.ifaceId}`;
  }

  function pickDrillLink(topo, { preferCore = true } = {}) {
    const devs = new Map((topo?.devices || []).map((d) => [d.id, d]));
    const dataLinks = (topo?.links || []).filter((l) => l.cableType !== 'console');
    if (!dataLinks.length) return null;
    const isActive = (l) => {
      const a = devs.get(l.a.deviceId);
      const b = devs.get(l.b.deviceId);
      return Boolean(l.up && !l.faults?.cableCut && a?.powered !== false && b?.powered !== false);
    };
    const isCore = (l) => {
      const a = devs.get(l.a.deviceId);
      const b = devs.get(l.b.deviceId);
      return Boolean(a && b && INFRA_TYPES.has(a.type) && INFRA_TYPES.has(b.type));
    };
    const touchesInfra = (l) => {
      const a = devs.get(l.a.deviceId);
      const b = devs.get(l.b.deviceId);
      return Boolean((a && INFRA_TYPES.has(a.type)) || (b && INFRA_TYPES.has(b.type)));
    };
    if (preferCore) {
      return (
        dataLinks.find((l) => isActive(l) && isCore(l)) ||
        dataLinks.find((l) => isActive(l) && touchesInfra(l)) ||
        dataLinks.find((l) => isActive(l)) ||
        dataLinks[0]
      );
    }
    return (
      dataLinks.find((l) => isActive(l) && touchesInfra(l)) ||
      dataLinks.find((l) => isActive(l)) ||
      dataLinks[0]
    );
  }

  function pickPowerTarget(topo) {
    const devs = topo?.devices || [];
    return (
      devs.find((d) => (d.type === 'switch' || d.type === 'l3switch') && d.powered !== false) ||
      devs.find((d) => (d.type === 'router' || d.type === 'firewall') && d.powered !== false) ||
      devs.find((d) => d.powered !== false) ||
      null
    );
  }

  function runDrill(kind) {
    const sim = typeof getSim === 'function' ? getSim() : null;
    const topo = sim?.getTopology?.();
    if (!sim || !topo) return;

    const snapBefore = cloneTopo(topo);
    let msg = '';
    let mutated = false;

    if (kind === 'cable-cut') {
      const link = pickDrillLink(topo, { preferCore: true });
      if (!link || typeof sim.setLinkFaults !== 'function') {
        drillFeedback = 'Kein passendes Datenkabel für einen Kabelbruch gefunden.';
        renderFull();
        return;
      }
      const res = sim.setLinkFaults(link.id, { ...(link.faults || {}), cableCut: true });
      if (res?.ok !== false) {
        mutated = true;
        msg = `Drill aktiv: Kabelbruch auf ${describeLink(topo, link)} ausgelöst.`;
      }
    } else if (kind === 'power-off') {
      const dev = pickPowerTarget(topo);
      if (!dev || typeof sim.setDevicePower !== 'function') {
        drillFeedback = 'Kein eingeschalteter Switch oder Router zum Abschalten gefunden.';
        renderFull();
        return;
      }
      const res = sim.setDevicePower(dev.id, false);
      if (res?.ok !== false) {
        mutated = true;
        msg = `Drill aktiv: ${dev.name} stromlos geschaltet — prüfe Links & Ausfalldiagnose.`;
      }
    } else if (kind === 'loss-30') {
      const link = pickDrillLink(topo, { preferCore: false });
      if (!link || typeof sim.setLinkFaults !== 'function') {
        drillFeedback = 'Kein aktives Datenkabel für Paketverlust gefunden.';
        renderFull();
        return;
      }
      const res = sim.setLinkFaults(link.id, { ...(link.faults || {}), lossPct: 30 });
      if (res?.ok !== false) {
        mutated = true;
        msg = `Drill aktiv: 30 % Paketverlust auf ${describeLink(topo, link)} eingestellt.`;
      }
    } else if (kind === 'mtu-576') {
      const link = pickDrillLink(topo, { preferCore: false });
      if (!link || typeof sim.setLinkFaults !== 'function') {
        drillFeedback = 'Kein aktives Datenkabel für MTU-Begrenzung gefunden.';
        renderFull();
        return;
      }
      const res = sim.setLinkFaults(link.id, { ...(link.faults || {}), mtu: 576 });
      if (res?.ok !== false) {
        mutated = true;
        msg = `Drill aktiv: MTU 576 B auf ${describeLink(topo, link)} gesetzt.`;
      }
    } else if (kind === 'clear-all') {
      let restoredDevs = 0;
      let clearedLinks = 0;
      if (typeof sim.setDevicePower === 'function') {
        for (const d of topo.devices || []) {
          if (d.powered === false) {
            sim.setDevicePower(d.id, true);
            restoredDevs += 1;
          }
        }
      }
      if (typeof sim.setLinkFaults === 'function') {
        for (const l of topo.links || []) {
          if (hasLinkFaults(l)) {
            sim.setLinkFaults(l.id, {});
            clearedLinks += 1;
          }
        }
      }
      if (restoredDevs > 0 || clearedLinks > 0) {
        mutated = true;
        msg = `Alle Störungen aufgehoben (${restoredDevs} Gerät${restoredDevs === 1 ? '' : 'e'} eingeschaltet, ${clearedLinks} Link${clearedLinks === 1 ? '' : 's'} bereinigt).`;
      } else {
        drillFeedback = 'Keine aktiven Störungen oder stromlosen Geräte vorhanden.';
        renderFull();
        return;
      }
    }

    if (mutated) {
      drillFeedback = msg;
      if (typeof onTopologyMutated === 'function') {
        onTopologyMutated({ snapBefore, message: msg });
      } else {
        renderFull();
      }
    }
  }

  function renderDiagnoseTab(diagnoses) {
    const sim = typeof getSim === 'function' ? getSim() : null;
    const topo = sim?.getTopology?.() || { devices: [], links: [] };
    const hasLinks = (topo.links || []).some((l) => l.cableType !== 'console');
    const hasPowerTarget = Boolean(pickPowerTarget(topo));
    const hasActiveDisruptions =
      (topo.devices || []).some((d) => d.powered === false) ||
      (topo.links || []).some((l) => hasLinkFaults(l));

    const countText =
      diagnoses.length === 0
        ? 'Keine Fehler erkannt'
        : diagnoses.length === 1
          ? '1 Problem erkannt'
          : `${diagnoses.length} Probleme erkannt`;

    const drillBarHtml = `
      <div class="sim-drill-bar" role="region" aria-label="Absichtlich kaputt machen (Fehlersuche üben)">
        <div class="sim-drill-head">
          <b>${icon('alert', 13)} Absichtlich kaputt machen (Fehlersuche üben)</b>
          <span>1-Klick-Störung in der aktiven Topologie auslösen</span>
        </div>
        <div class="sim-drill-btns">
          <button type="button" class="btn sm sim-drill-btn" data-drill="cable-cut"${hasLinks ? '' : ' disabled'}>Kabelbruch</button>
          <button type="button" class="btn sm sim-drill-btn" data-drill="power-off"${hasPowerTarget ? '' : ' disabled'}>Switch stromlos</button>
          <button type="button" class="btn sm sim-drill-btn" data-drill="loss-30"${hasLinks ? '' : ' disabled'}>30 % Paketverlust</button>
          <button type="button" class="btn sm sim-drill-btn" data-drill="mtu-576"${hasLinks ? '' : ' disabled'}>MTU 576 B</button>
          <button type="button" class="btn sm sim-drill-reset" data-drill="clear-all"${hasActiveDisruptions ? '' : ' disabled'}>${icon('replay', 12)} Alle Störungen aufheben</button>
        </div>
        ${drillFeedback ? `<div class="sim-drill-msg" role="status">${esc(drillFeedback)}</div>` : ''}
      </div>
    `;

    const cardsHtml = diagnoses.length
      ? `<div class="sim-diag-list">
          ${diagnoses
            .map((item) => {
              const sev = item.severity === 'warn' ? 'warn' : 'error';
              const sevLabel = sev === 'warn' ? 'Hinweis' : 'Fehler';
              const sugs = Array.isArray(item.suggestions) ? item.suggestions : [];
              const jumps = [];
              if (item.deviceId) {
                jumps.push(
                  `<button type="button" class="btn sm" data-jump-dev="${esc(item.deviceId)}">Gerät öffnen</button>`,
                );
              }
              if (item.linkId) {
                jumps.push(
                  `<button type="button" class="btn sm" data-jump-link="${esc(item.linkId)}">Link öffnen</button>`,
                );
              }
              if (item.packetId) {
                jumps.push(
                  `<button type="button" class="btn sm" data-jump-pkt="${esc(item.packetId)}">Paket inspizieren</button>`,
                );
              }
              return `
                <article class="sim-diag-card sev-${sev}">
                  <div class="sim-diag-head">
                    <span class="sim-diag-sev">${esc(sevLabel)}</span>
                    ${item.category ? `<span class="sim-diag-cat">${esc(item.category)}</span>` : ''}
                  </div>
                  <div class="sim-diag-title">${esc(item.title)}</div>
                  ${item.explanation ? `<p class="sim-diag-exp">${esc(item.explanation)}</p>` : ''}
                  ${
                    sugs.length
                      ? `<ul class="sim-diag-sugs">${sugs.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>`
                      : ''
                  }
                  ${jumps.length ? `<div class="sim-diag-jumps">${jumps.join('')}</div>` : ''}
                </article>
              `;
            })
            .join('')}
        </div>`
      : `
        <div class="sim-tools-ok-card">
          <b>Alles im grünen Bereich</b><br>
          Keine blockierten Pakete, Kabelbrüche, ACL-Sperren oder Konfigurationsfehler erkannt.
          Starte z. B. einen Ping oder löse oben eine 1-Klick-Störung aus, um die Ursachenanalyse live zu beobachten.
        </div>
      `;

    return `
      ${drillBarHtml}
      <div class="sim-tools-diag-bar">
        <span class="sim-tools-diag-count${diagnoses.length ? ' has-err' : ''}">${esc(countText)}</span>
        <button type="button" class="btn sm" id="simToolsDiagRefresh">Neu prüfen</button>
      </div>
      <div class="sim-tools-diag-out">${cardsHtml}</div>
    `;
  }

  function bindTabEvents() {
    containerEl.querySelectorAll('.sim-tools-seg button[data-subtab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        activeSubtab = btn.dataset.subtab;
        renderFull();
        containerEl.querySelector(`.sim-tools-seg button[data-subtab="${activeSubtab}"]`)?.focus({ preventScroll: true });
      });
      btn.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        if (!step) return;
        e.preventDefault();
        const all = [...containerEl.querySelectorAll('.sim-tools-seg button[data-subtab]')];
        all[(all.indexOf(btn) + step + all.length) % all.length].click();
      });
    });

    if (activeSubtab === 'subnet') {
      const ipIn = containerEl.querySelector('#simToolsSubnetIn');
      const maskIn = containerEl.querySelector('#simToolsMaskIn');
      const autofillBtn = containerEl.querySelector('#simToolsAutofill');

      const updateSubnetOut = () => {
        subnetInput = ipIn ? ipIn.value : subnetInput;
        subnetMaskInput = maskIn ? maskIn.value : subnetMaskInput;
        const outEl = containerEl.querySelector('.sim-tools-subnet-out');
        if (!outEl) return;
        const tmp = document.createElement('div');
        tmp.innerHTML = renderSubnetTab();
        const freshOut = tmp.querySelector('.sim-tools-subnet-out');
        if (freshOut) outEl.innerHTML = freshOut.innerHTML;
      };

      if (ipIn) ipIn.addEventListener('input', updateSubnetOut);
      if (maskIn) maskIn.addEventListener('input', updateSubnetOut);
      if (autofillBtn) {
        autofillBtn.addEventListener('click', () => {
          fillFromSelectedDevice();
          renderFull();
        });
      }
      containerEl.querySelectorAll('.sim-tools-vlsm-seg button[data-vlsm]').forEach((btn) => {
        btn.addEventListener('click', () => {
          vlsmCount = Number(btn.dataset.vlsm) || 0;
          renderFull();
        });
      });
    } else if (activeSubtab === 'routediff') {
      const devSel = containerEl.querySelector('#simToolsDiffDev');
      const capBtn = containerEl.querySelector('#simToolsCapBase');
      const snapPick = containerEl.querySelector('#simToolsSnapPick');

      if (devSel) {
        devSel.addEventListener('change', () => {
          diffDeviceId = devSel.value;
          renderFull();
        });
      }
      if (capBtn) {
        capBtn.addEventListener('click', () => {
          captureRouteBaseline(diffDeviceId, 'Baseline');
          baselineSource = 'manual';
          renderFull();
        });
      }
      if (snapPick) {
        snapPick.addEventListener('change', () => {
          baselineSource = snapPick.value;
          renderFull();
        });
      }
    } else if (activeSubtab === 'diagnose') {
      const refBtn = containerEl.querySelector('#simToolsDiagRefresh');
      if (refBtn) refBtn.addEventListener('click', () => renderFull());

      containerEl.querySelectorAll('[data-drill]').forEach((btn) => {
        btn.addEventListener('click', () => {
          runDrill(btn.dataset.drill);
        });
      });

      containerEl.querySelectorAll('[data-jump-dev]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (typeof onSelectDevice === 'function') onSelectDevice(btn.dataset.jumpDev);
        });
      });
      containerEl.querySelectorAll('[data-jump-link]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (typeof onSelectLink === 'function') onSelectLink(btn.dataset.jumpLink);
        });
      });
      containerEl.querySelectorAll('[data-jump-pkt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (typeof onInspectPacket === 'function') onInspectPacket(btn.dataset.jumpPkt);
        });
      });
    }
  }

  function renderFull() {
    const diagnoses = getDiagnoses();
    const bodyHtml =
      activeSubtab === 'subnet'
        ? renderSubnetTab()
        : activeSubtab === 'routediff'
          ? renderRouteDiffTab()
          : renderDiagnoseTab(diagnoses);

    const badge = diagnoses.length > 0 ? ` <span class="sim-tools-diag-badge">${diagnoses.length}</span>` : '';

    containerEl.innerHTML = `
      <div class="sim-tools">
        <div class="pe-seg sim-tools-seg" role="tablist" aria-label="FISI-Werkzeuge">
          <button type="button" role="tab" data-subtab="subnet" aria-selected="${activeSubtab === 'subnet'}" class="${activeSubtab === 'subnet' ? 'on' : ''}">Subnetz</button><button type="button" role="tab" data-subtab="routediff" aria-selected="${activeSubtab === 'routediff'}" class="${activeSubtab === 'routediff' ? 'on' : ''}">Routen-Diff</button><button type="button" role="tab" data-subtab="diagnose" aria-selected="${activeSubtab === 'diagnose'}" class="${activeSubtab === 'diagnose' ? 'on' : ''}">Fehler${badge}</button>
        </div>
        <div class="sim-tools-body">${bodyHtml}</div>
      </div>
    `;
    bindTabEvents();
  }

  return {
    render() {
      syncSnapshotRouteCache();
      // Eingabefokus im Subnetz-Rechner bei Live-Ticks nicht zerstören
      if (
        activeSubtab === 'subnet' &&
        containerEl.querySelector('.sim-tools-subnet-out') &&
        containerEl.contains(document.activeElement) &&
        document.activeElement.tagName === 'INPUT'
      ) {
        const diagnoses = getDiagnoses();
        const diagBtn = containerEl.querySelector('button[data-subtab="diagnose"]');
        if (diagBtn) {
          diagBtn.innerHTML =
            diagnoses.length > 0
              ? `Fehler <span class="sim-tools-diag-badge">${diagnoses.length}</span>`
              : 'Fehler';
        }
        return;
      }
      renderFull();
    },
    captureRouteBaseline(deviceId) {
      const ok = captureRouteBaseline(deviceId, 'Baseline');
      if (ok && activeSubtab === 'routediff') {
        renderFull();
      }
      return ok;
    },
  };
}
