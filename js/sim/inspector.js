/* =========================================================================
   Netzwerk Labor · Netzwerk-Simulator: Paket- & Entscheidungs-Inspektor
   OSI/TCP-IP-Schichten, interaktiver Hex/ASCII-Dump, Hop-Pfad & PCAP-Export
   ========================================================================= */

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const LAYER_STYLES = {
  l2: { key: 'l2', tag: 'L2', color: '#cfe3b2' },
  l3: { key: 'l3', tag: 'L3', color: '#d6e5f6' },
  l4: { key: 'l4', tag: 'L4', color: '#e7ddf5' },
  l7: { key: 'l7', tag: 'L7', color: '#fcdcbd' },
};

const ACTION_META = {
  forwarded: { label: 'Weitergeleitet', cls: 'act-forwarded' },
  flooded: { label: 'Geflutet', cls: 'act-flooded' },
  'nat-translated': { label: 'NAT', cls: 'act-nat-translated' },
  'acl-denied': { label: 'ACL verweigert', cls: 'act-acl-denied' },
  'stp-blocked': { label: 'STP blockiert', cls: 'act-stp-blocked' },
  'mtu-dropped': { label: 'MTU', cls: 'act-mtu-dropped' },
  'fault-dropped': { label: 'Fehlerinjektion', cls: 'act-fault-dropped' },
  delivered: { label: 'Zugestellt', cls: 'act-delivered' },
  dropped: { label: 'Verworfen', cls: 'act-dropped' },
  'vlan-dropped': { label: 'VLAN verworfen', cls: 'act-vlan-dropped' },
  'ttl-exceeded': { label: 'TTL abgelaufen', cls: 'act-ttl-exceeded' },
  unreachable: { label: 'Nicht erreichbar', cls: 'act-unreachable' },
  'arp-request': { label: 'ARP-Anfrage', cls: 'act-arp-request' },
  'arp-reply': { label: 'ARP-Antwort', cls: 'act-arp-reply' },
  'dhcp-assigned': { label: 'DHCP zugewiesen', cls: 'act-dhcp-assigned' },
  'dns-resolved': { label: 'DNS aufgelöst', cls: 'act-dns-resolved' },
  'slaac-configured': { label: 'SLAAC', cls: 'act-slaac-configured' },
};

function normalizeLayerKey(layerVal) {
  const raw = String(layerVal ?? '').toUpperCase();
  if (raw === '2' || raw.includes('2')) return 'l2';
  if (raw === '3' || raw.includes('3')) return 'l3';
  if (raw === '4' || raw.includes('4')) return 'l4';
  return 'l7';
}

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

function formatRange(offset, length) {
  const start = Math.max(0, Number(offset) || 0);
  const len = Math.max(0, Number(length) || 0);
  if (len <= 0) return `Byte ${start}`;
  if (len === 1) return `Byte ${start} · 1 B`;
  return `Byte ${start}–${start + len - 1} · ${len} B`;
}

function extractBytes(detail) {
  if (!detail) return new Uint8Array(0);
  if (detail.bytes instanceof Uint8Array) return detail.bytes;
  if (Array.isArray(detail.bytes)) return Uint8Array.from(detail.bytes);
  if (Array.isArray(detail.hex)) {
    const out = new Uint8Array(detail.hex.length);
    for (let i = 0; i < detail.hex.length; i++) {
      out[i] = parseInt(detail.hex[i], 16) & 0xff;
    }
    return out;
  }
  return new Uint8Array(0);
}

function byteToHex(b) {
  return (b & 0xff).toString(16).padStart(2, '0');
}

function byteToAscii(b) {
  return b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '.';
}

function formatOffset(n) {
  return (n >>> 0).toString(16).padStart(4, '0');
}

function formatTimeMs(ms) {
  const v = Number(ms);
  if (!Number.isFinite(v)) return '0 ms';
  return `${Math.round(v * 10) / 10} ms`;
}

/**
 * Löst im Browser einen sauberen Download für binäre libpcap-Daten aus.
 * @param {Uint8Array} uint8Array
 * @param {string} [filename]
 */
export function downloadPcapBytes(uint8Array, filename = 'netzwerk-labor-capture.pcap') {
  const bytes = uint8Array instanceof Uint8Array ? uint8Array : new Uint8Array(uint8Array || 0);
  const safeName = String(filename || 'capture.pcap').endsWith('.pcap')
    ? String(filename || 'capture.pcap')
    : `${String(filename)}.pcap`;
  const blob = new Blob([bytes], { type: 'application/vnd.tcpdump.pcap' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = safeName;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}

/**
 * Erstellt den interaktiven Paket- & Entscheidungs-Inspektor.
 * @param {HTMLElement} containerEl
 * @param {{ onSelectDevice?: (deviceId: string) => void, onDownloadPcap?: (detail: any) => void, onClose?: () => void }} [callbacks]
 */
export function createPacketInspector(containerEl, { onSelectDevice, onDownloadPcap, onClose } = {}) {
  let currentDetail = null;
  let currentBytes = new Uint8Array(0);
  let lockedRange = null; // { start, end, label, layerIdx, fieldIdx }
  let hoverRange = null;

  function renderEmpty() {
    containerEl.innerHTML = `
      <div class="sim-pi">
        <div class="sim-empty">
          Klicke auf ein Paket auf der Bühne oder einen Eintrag im <b>Protokoll</b>, um OSI-/TCP-IP-Schichten, Hex-/ASCII-Dump und den Entscheidungspfad zu untersuchen.
        </div>
      </div>
    `;
  }

  function findOwnerForByte(byteIdx) {
    if (!currentDetail || !Array.isArray(currentDetail.layers)) return null;
    let bestField = null;
    let bestLayer = null;

    currentDetail.layers.forEach((layer, layerIdx) => {
      const lStart = Number(layer.offset) || 0;
      const lLen = Number(layer.length) || 0;
      const lEnd = lStart + lLen;
      if (lLen > 0 && byteIdx >= lStart && byteIdx < lEnd) {
        if (!bestLayer || lLen <= bestLayer.len) {
          bestLayer = {
            layerIdx,
            fieldIdx: -1,
            start: lStart,
            end: lEnd,
            len: lLen,
            label: `${layer.name} (${formatRange(lStart, lLen)})`,
          };
        }
      }
      if (Array.isArray(layer.fields)) {
        layer.fields.forEach((field, fieldIdx) => {
          if (typeof field.offset !== 'number' || typeof field.length !== 'number' || field.length <= 0) {
            return;
          }
          const fStart = field.offset;
          const fEnd = fStart + field.length;
          if (byteIdx >= fStart && byteIdx < fEnd) {
            if (!bestField || field.length <= bestField.len) {
              bestField = {
                layerIdx,
                fieldIdx,
                start: fStart,
                end: fEnd,
                len: field.length,
                label: `${layer.name} · ${field.name} (${formatRange(fStart, field.length)})`,
              };
            }
          }
        });
      }
    });

    return bestField || bestLayer;
  }

  function buildByteLayerClasses(bytesLen, layers) {
    const cls = new Array(bytesLen).fill('');
    if (!Array.isArray(layers)) return cls;
    // Höhere Schichten überschreiben äußere Bereiche, damit jedes Byte seine engste Schicht zeigt
    for (const layer of layers) {
      const key = normalizeLayerKey(layer.layer);
      const start = Math.max(0, Number(layer.offset) || 0);
      const end = Math.min(bytesLen, start + Math.max(0, Number(layer.length) || 0));
      for (let i = start; i < end; i++) {
        cls[i] = `layer-${key}`;
      }
    }
    return cls;
  }

  function applyHighlight() {
    const active = hoverRange || lockedRange;
    const captionEl = containerEl.querySelector('.sim-pi-hex-caption');
    if (captionEl) {
      captionEl.textContent = active
        ? active.label
        : 'Klicke ein Feld oder Byte an, um den Bereich hervorzuheben.';
    }

    const byteEls = containerEl.querySelectorAll('.sim-pi-byte');
    for (const el of byteEls) {
      const idx = Number(el.dataset.idx);
      const isSel = Boolean(lockedRange && idx >= lockedRange.start && idx < lockedRange.end);
      const isHi = Boolean(hoverRange && idx >= hoverRange.start && idx < hoverRange.end);
      el.classList.toggle('sel', isSel);
      el.classList.toggle('hi', isHi);
    }

    const charEls = containerEl.querySelectorAll('.sim-pi-char');
    for (const el of charEls) {
      const idx = Number(el.dataset.idx);
      const isSel = Boolean(lockedRange && idx >= lockedRange.start && idx < lockedRange.end);
      const isHi = Boolean(hoverRange && idx >= hoverRange.start && idx < hoverRange.end);
      el.classList.toggle('sel', isSel);
      el.classList.toggle('hi', isHi);
    }

    const fieldEls = containerEl.querySelectorAll('.sim-pi-field');
    for (const el of fieldEls) {
      const li = Number(el.dataset.layerIdx);
      const fi = Number(el.dataset.fieldIdx);
      const isSel = Boolean(lockedRange && lockedRange.layerIdx === li && lockedRange.fieldIdx === fi);
      const isHi = Boolean(hoverRange && hoverRange.layerIdx === li && hoverRange.fieldIdx === fi);
      el.classList.toggle('selected', isSel);
      el.classList.toggle('hi', isHi);
    }

    const layerEls = containerEl.querySelectorAll('.sim-pi-layer');
    for (const el of layerEls) {
      const li = Number(el.dataset.layerIdx);
      const isActive = Boolean(active && active.layerIdx === li);
      el.classList.toggle('active', isActive);
    }
  }

  function scrollByteIntoView(byteIdx) {
    const target = containerEl.querySelector(`.sim-pi-byte[data-idx="${byteIdx}"]`);
    if (target && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  function scrollFieldIntoView(layerIdx, fieldIdx) {
    const layerEl = containerEl.querySelector(`.sim-pi-layer[data-layer-idx="${layerIdx}"]`);
    if (layerEl) {
      layerEl.open = true;
    }
    if (fieldIdx >= 0) {
      const fieldEl = containerEl.querySelector(
        `.sim-pi-field[data-layer-idx="${layerIdx}"][data-field-idx="${fieldIdx}"]`,
      );
      if (fieldEl && typeof fieldEl.scrollIntoView === 'function') {
        fieldEl.scrollIntoView({ block: 'nearest' });
      }
    } else if (layerEl && typeof layerEl.scrollIntoView === 'function') {
      layerEl.scrollIntoView({ block: 'nearest' });
    }
  }

  function renderDetail() {
    if (!currentDetail) {
      renderEmpty();
      return;
    }

    const d = currentDetail;
    const bytes = currentBytes;
    const layers = Array.isArray(d.layers) ? d.layers : [];
    const hops = Array.isArray(d.hops) ? d.hops : [];
    const proto = d.summary?.protocol || layers[layers.length - 1]?.name || 'ETH';
    const title = d.summary?.label || d.id || 'Paket';
    const sizeBytes = Number.isFinite(d.sizeBytes) ? d.sizeBytes : bytes.length;
    const byteLayerCls = buildByteLayerClasses(bytes.length, layers);

    // 1. OSI / TCP-IP Schichten
    const layersHtml = layers.length
      ? layers
          .map((layer, layerIdx) => {
            const lKey = normalizeLayerKey(layer.layer);
            const meta = LAYER_STYLES[lKey];
            const lStart = Number(layer.offset) || 0;
            const lLen = Number(layer.length) || 0;
            const fields = Array.isArray(layer.fields) ? layer.fields : [];
            const fieldsHtml = fields
              .map((field, fieldIdx) => {
                const fStart = typeof field.offset === 'number' ? field.offset : lStart;
                const fLen = typeof field.length === 'number' && field.length > 0 ? field.length : lLen;
                return `
                  <div class="sim-pi-field" role="button" tabindex="0"
                       data-layer-idx="${layerIdx}" data-field-idx="${fieldIdx}"
                       data-offset="${fStart}" data-length="${fLen}">
                    <div class="sim-pi-field-top">
                      <span class="sim-pi-field-name">${esc(field.name)}</span>
                      <code class="sim-pi-field-val">${esc(field.value)}</code>
                    </div>
                    ${field.desc ? `<div class="sim-pi-field-desc">${esc(field.desc)}</div>` : ''}
                  </div>
                `;
              })
              .join('');

            const safeColor =
              typeof layer.color === 'string' && /^(#[0-9a-f]{3,8}|var\(--[a-z0-9-]+\))$/i.test(layer.color.trim())
                ? layer.color.trim()
                : '';
            const styleTint = safeColor ? ` style="--pi-layer-bg:${esc(safeColor)}"` : '';
            return `
              <details class="sim-pi-layer layer-${lKey}" data-layer-idx="${layerIdx}"${styleTint} open>
                <summary class="sim-pi-layer-head" data-layer-idx="${layerIdx}" data-offset="${lStart}" data-length="${lLen}">
                  <span class="sim-pi-layer-tag">${esc(meta.tag)}</span>
                  <span class="sim-pi-layer-name">${esc(layer.name)}</span>
                  <span class="sim-pi-range">${esc(formatRange(lStart, lLen))}</span>
                  ${layer.summary ? `<div class="sim-pi-layer-sum">${esc(layer.summary)}</div>` : ''}
                </summary>
                <div class="sim-pi-fields">
                  ${fieldsHtml || '<div class="sim-pi-field-desc">Keine Detailfelder dekodiert.</div>'}
                </div>
              </details>
            `;
          })
          .join('')
      : '<div class="sim-empty">Keine dekodierten Schichten für dieses Paket vorhanden.</div>';

    // 2. Hex / ASCII Dump (16 Bytes pro Zeile)
    const rowCount = Math.ceil(bytes.length / 16);
    const hexRows = [];
    for (let r = 0; r < rowCount; r++) {
      const rowOff = r * 16;
      const hexCells = [];
      const asciiCells = [];
      for (let c = 0; c < 16; c++) {
        const idx = rowOff + c;
        const gapCls = c === 8 ? ' gap' : '';
        if (idx < bytes.length) {
          const b = bytes[idx];
          const lCls = byteLayerCls[idx] ? ` ${byteLayerCls[idx]}` : '';
          hexCells.push(
            `<span class="sim-pi-byte${lCls}${gapCls}" data-idx="${idx}" title="Byte ${idx} (0x${byteToHex(b)})">${byteToHex(b)}</span>`,
          );
          asciiCells.push(
            `<span class="sim-pi-char${gapCls}" data-idx="${idx}" title="Byte ${idx}">${esc(byteToAscii(b))}</span>`,
          );
        } else {
          hexCells.push(`<span class="sim-pi-byte pad${gapCls}" aria-hidden="true">&nbsp;&nbsp;</span>`);
          asciiCells.push(`<span class="sim-pi-char pad${gapCls}" aria-hidden="true">&nbsp;</span>`);
        }
      }
      hexRows.push(`
        <div class="sim-pi-hex-row">
          <span class="sim-pi-hex-off">${formatOffset(rowOff)}</span>
          <span class="sim-pi-hex-bytes">${hexCells.join('')}</span>
          <span class="sim-pi-hex-ascii">${asciiCells.join('')}</span>
        </div>
      `);
    }

    // 3. Entscheidungspfad (Hop-für-Hop)
    const hopsHtml = hops.length
      ? hops
          .map((hop, i) => {
            const actMeta = ACTION_META[hop.action] || {
              label: hop.action || 'Ereignis',
              cls: `act-${String(hop.action || 'forwarded').replace(/[^a-z0-9_-]/gi, '')}`,
            };
            const pCls = protoBadgeClass(hop.protocol);
            return `
              <div class="sim-pi-hop">
                <div class="sim-pi-hop-num" aria-hidden="true">${i + 1}</div>
                <div class="sim-pi-hop-body">
                  <div class="sim-pi-hop-head">
                    <button type="button" class="sim-pi-dev-pill" data-dev-id="${esc(hop.deviceId)}" title="Gerät auswählen">${esc(hop.deviceName || hop.deviceId)}</button>
                    <span class="sim-act-badge ${esc(actMeta.cls)}">${esc(actMeta.label)}</span>
                    ${hop.protocol ? `<span class="sim-proto-badge ${esc(pCls)}">${esc(hop.protocol)}</span>` : ''}
                    <span class="sim-pi-hop-time">t = ${esc(formatTimeMs(hop.timeMs))}</span>
                  </div>
                  ${hop.summary ? `<div class="sim-pi-hop-sum">${esc(hop.summary)}</div>` : ''}
                  ${hop.reason ? `<div class="sim-pi-hop-reason">${esc(hop.reason)}</div>` : ''}
                </div>
              </div>
            `;
          })
          .join('')
      : '<div class="sim-empty">Für dieses Paket liegen noch keine Hop-Entscheidungen vor.</div>';

    containerEl.innerHTML = `
      <div class="sim-pi">
        <div class="sim-pi-head">
          <div class="sim-pi-head-main">
            <div class="sim-pi-title">
              <span class="sim-proto-badge ${esc(protoBadgeClass(proto))}">${esc(proto)}</span>
              <span>${esc(title)}</span>
            </div>
            <div class="sim-pi-meta">
              <span>${esc(sizeBytes)} Bytes</span>
              <span>·</span>
              <span>t = ${esc(formatTimeMs(d.timeMs))}</span>
              ${d.summary?.vlanId ? `<span>· VLAN ${esc(d.summary.vlanId)}</span>` : ''}
            </div>
          </div>
          <div class="sim-pi-actions">
            <button type="button" class="btn sm sim-pi-pcap" title="Paket als PCAP-Datei für Wireshark herunterladen">PCAP herunterladen</button>
            <button type="button" class="btn sm sim-pi-close" title="Paket-Inspektor schließen" aria-label="Schließen">← Zurück</button>
          </div>
        </div>

        <section class="sim-pi-sec">
          <h3 class="sim-pi-sec-h">OSI / TCP-IP Schichten</h3>
          <div class="sim-pi-layers">${layersHtml}</div>
        </section>

        <section class="sim-pi-sec">
          <h3 class="sim-pi-sec-h">Hex / ASCII Dump (${esc(bytes.length)} B)</h3>
          <div class="sim-pi-hex-wrap">
            <div class="sim-pi-hex-caption">Klicke ein Feld oder Byte an, um den Bereich hervorzuheben.</div>
            ${
              hexRows.length
                ? `<div class="sim-pi-hex-grid" role="region" aria-label="Hexadezimaler Paket-Dump">${hexRows.join('')}</div>`
                : '<div class="sim-empty">Keine Rohbytes verfügbar.</div>'
            }
          </div>
        </section>

        <section class="sim-pi-sec">
          <h3 class="sim-pi-sec-h">Entscheidungspfad (Hop-für-Hop · ${esc(hops.length)})</h3>
          <div class="sim-pi-hops">${hopsHtml}</div>
        </section>
      </div>
    `;

    bindEvents();
    applyHighlight();
  }

  function makeRangeFromEl(el, isLayerHeader) {
    const start = Math.max(0, Number(el.dataset.offset) || 0);
    const len = Math.max(0, Number(el.dataset.length) || 0);
    const layerIdx = Number(el.dataset.layerIdx);
    const fieldIdx = isLayerHeader ? -1 : Number(el.dataset.fieldIdx);
    const layer = currentDetail?.layers?.[layerIdx];
    const field = !isLayerHeader ? layer?.fields?.[fieldIdx] : null;
    const label = field
      ? `${layer?.name || 'Schicht'} · ${field.name} (${formatRange(start, len)})`
      : `${layer?.name || 'Schicht'} (${formatRange(start, len)})`;
    return {
      start,
      end: start + len,
      layerIdx,
      fieldIdx,
      label,
    };
  }

  function bindEvents() {
    const pcapBtn = containerEl.querySelector('.sim-pi-pcap');
    if (pcapBtn) {
      pcapBtn.addEventListener('click', () => {
        if (typeof onDownloadPcap === 'function') {
          onDownloadPcap(currentDetail);
        }
      });
    }

    const closeBtn = containerEl.querySelector('.sim-pi-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => {
        if (typeof onClose === 'function') {
          onClose();
        }
      });
    }

    // Schicht-Header Hover & Auswahl
    containerEl.querySelectorAll('.sim-pi-layer-head').forEach((headEl) => {
      headEl.addEventListener('mouseenter', () => {
        hoverRange = makeRangeFromEl(headEl, true);
        applyHighlight();
      });
      headEl.addEventListener('mouseleave', () => {
        hoverRange = null;
        applyHighlight();
      });
      headEl.addEventListener('click', () => {
        const range = makeRangeFromEl(headEl, true);
        lockedRange = range;
        applyHighlight();
        if (range.end > range.start) scrollByteIntoView(range.start);
      });
    });

    // Feld-Zeilen Hover & Klick
    containerEl.querySelectorAll('.sim-pi-field').forEach((fieldEl) => {
      const selectField = () => {
        const range = makeRangeFromEl(fieldEl, false);
        const same =
          lockedRange &&
          lockedRange.layerIdx === range.layerIdx &&
          lockedRange.fieldIdx === range.fieldIdx;
        lockedRange = same ? null : range;
        applyHighlight();
        if (lockedRange && lockedRange.end > lockedRange.start) {
          scrollByteIntoView(lockedRange.start);
        }
      };
      fieldEl.addEventListener('mouseenter', () => {
        hoverRange = makeRangeFromEl(fieldEl, false);
        applyHighlight();
      });
      fieldEl.addEventListener('mouseleave', () => {
        hoverRange = null;
        applyHighlight();
      });
      fieldEl.addEventListener('click', selectField);
      fieldEl.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault();
          selectField();
        }
      });
    });

    // Hex / ASCII Interaktion (Event Delegation)
    const hexGrid = containerEl.querySelector('.sim-pi-hex-grid');
    if (hexGrid) {
      hexGrid.addEventListener('mouseover', (ev) => {
        const cell = ev.target.closest('.sim-pi-byte[data-idx], .sim-pi-char[data-idx]');
        if (!cell) return;
        const idx = Number(cell.dataset.idx);
        const owner = findOwnerForByte(idx);
        hoverRange = owner || {
          start: idx,
          end: idx + 1,
          layerIdx: -1,
          fieldIdx: -1,
          label: `Byte ${idx} (0x${byteToHex(currentBytes[idx] || 0)})`,
        };
        applyHighlight();
      });

      hexGrid.addEventListener('mouseleave', () => {
        hoverRange = null;
        applyHighlight();
      });

      hexGrid.addEventListener('click', (ev) => {
        const cell = ev.target.closest('.sim-pi-byte[data-idx], .sim-pi-char[data-idx]');
        if (!cell) return;
        const idx = Number(cell.dataset.idx);
        const owner = findOwnerForByte(idx);
        lockedRange = owner || {
          start: idx,
          end: idx + 1,
          layerIdx: -1,
          fieldIdx: -1,
          label: `Byte ${idx} (0x${byteToHex(currentBytes[idx] || 0)})`,
        };
        applyHighlight();
        if (owner && owner.layerIdx >= 0) {
          scrollFieldIntoView(owner.layerIdx, owner.fieldIdx);
        }
      });
    }

    // Hop-Geräte-Pills
    containerEl.querySelectorAll('.sim-pi-dev-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const devId = btn.dataset.devId;
        if (devId && typeof onSelectDevice === 'function') {
          onSelectDevice(devId);
        }
      });
    });
  }

  renderEmpty();

  return {
    showPacket(detail) {
      if (!detail) {
        currentDetail = null;
        currentBytes = new Uint8Array(0);
        lockedRange = null;
        hoverRange = null;
        renderEmpty();
        return;
      }
      currentDetail = detail;
      currentBytes = extractBytes(detail);
      lockedRange = null;
      hoverRange = null;
      renderDetail();
    },
    clear() {
      currentDetail = null;
      currentBytes = new Uint8Array(0);
      lockedRange = null;
      hoverRange = null;
      renderEmpty();
    },
    get activePacketId() {
      return currentDetail ? currentDetail.id : null;
    },
  };
}
