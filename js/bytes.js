/* =========================================================================
   Netzwerk Labor · Bytes eines Pakets
   Baut aus den Header-Bausteinen (enc) echte Bytes und merkt sich für jedes
   Byte, zu welchem Layer und Feld es gehört. Reine Funktionen, kein DOM.
   ========================================================================= */

export const mac = (s) => s.split(':').map((h) => parseInt(h, 16));
export const ip4 = (s) => s.split('.').map(Number);
export function ip6(s) {
  const [head, tail = ''] = s.includes('::') ? s.split('::') : [s, null];
  const hs = head ? head.split(':') : [], ts = tail ? tail.split(':') : [];
  const groups = tail === null ? hs : [...hs, ...Array(8 - hs.length - ts.length).fill('0'), ...ts];
  return groups.flatMap((g) => { const n = parseInt(g || '0', 16); return [n >> 8, n & 255]; });
}
export const u16 = (n) => [(n >> 8) & 255, n & 255];
export const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const num = (v, d = 0) => { const n = typeof v === 'number' ? v : parseInt(String(v), String(v).startsWith('0x') ? 16 : 10); return Number.isFinite(n) ? n : d; };
const hexType = (t) => parseInt(String(t).slice(2, 6), 16);

/** Internet-Prüfsumme (Einerkomplement über 16-Bit-Wörter), wie im IPv4-Header. */
export function checksum(bytes) {
  let sum = 0;
  for (let i = 0; i < bytes.length; i += 2) sum += (bytes[i] << 8) + (bytes[i + 1] || 0);
  while (sum > 0xffff) sum = (sum & 0xffff) + (sum >>> 16);
  return ~sum & 0xffff;
}
const TCPF = { FIN: 1, SYN: 2, RST: 4, PSH: 8, ACK: 16, URG: 32 };

/* Jede Funktion liefert [[feldIndex | Name des unbenannten Felds, bytes[]], ...] */
const SUM = 'Prüfsumme';
const ENC = {
  parts: (e) => e.parts,
  eth: (e) => [[0, mac(e.dst)], [1, mac(e.src)], [2, u16(hexType(e.type))]],
  macs: (e) => [[0, mac(e.dst)], [1, mac(e.src)]],
  vlan: (e) => [[0, [0x81, 0x00]], [1, u16(e.vid & 0xfff)]],
  etype: (e) => [[0, u16(hexType(e.type))]],
  ip4: (e, ctx) => {
    const h = [0x45, 0, ...u16(ctx.rest), ...u16(e.id), e.df ? 0x40 : 0, 0, e.ttl, e.proto, 0, 0, ...ip4(e.src), ...ip4(e.dst)];
    const cs = u16(checksum(h)); // echte Header-Prüfsumme
    return [[0, [h[0]]], ['DSCP / ECN', [0]], [1, h.slice(2, 4)], ['Identifikation', h.slice(4, 6)], [2, h.slice(6, 8)],
      [3, [h[8]]], [4, [h[9]]], ['Header-Prüfsumme (echt berechnet)', cs], [5, h.slice(12, 16)], [6, h.slice(16, 20)]];
  },
  ip6: (e, ctx) => [[0, [0x60, 0, 0, 0]], ['Payload-Länge', u16(ctx.rest - 40)], [1, [num(e.next)]], [2, [e.hop]], [3, ip6(e.src)], [4, ip6(e.dst)]],
  udp: (e, ctx) => [[0, u16(e.sp)], [1, u16(e.dp)], [2, u16(ctx.rest)], [SUM, [0, 0]]],
  tcp: (e) => {
    const flags = String(e.flags).split(/[ ,]+/).reduce((n, f) => n | (TCPF[f] || 0), 0);
    return [[0, u16(e.sp)], [1, u16(e.dp)], [2, u32(e.isn + num(e.seq))], [3, u32(flags & TCPF.ACK ? e.peerIsn + num(e.ack) : 0)], [4, [0x50, flags]], [5, u16(num(e.win))],
      [SUM, [0, 0]], ['Urgent Pointer', [0, 0]]];
  },
  icmp: (e) => [[0, [e.type]], [1, [e.code]], [SUM, [0, 0]],
    ...(e.type === 8 || e.type === 0 ? [[2, [...u16(num(e.id)), ...u16(e.seq)]]] : [['Rest des Headers', [0, 0, 0, 0]]])],
  app: (e, ctx, layer) => {
    const f = layer.f;
    if (layer.n === 'ARP') { // ARP lässt sich vollständig kodieren
      const op = num(f[0][1]);
      return [['Hardware-Typ: Ethernet', [0, 1]], ['Protokoll-Typ: IPv4', [8, 0]], ['Längen: MAC 6, IP 4', [6, 4]], [0, u16(op)],
        [1, mac(f[1][1])], [2, ip4(f[2][1])], [3, mac(f[3][1])], [4, ip4(f[4][1])]];
    }
    return [['nicht im Detail gezeigt (Binärdaten oder verschlüsselt)', null, layer.b]];
  },
};

/**
 * Bekannte Bytes und Lücken in Drahtreihenfolge, jeweils mit absolutem Offset.
 * f = Index des Felds in layer.f oder -1 für Bytes ohne eigene Zeile (dann steht der Name in name).
 */
export function packetBytes(packet) {
  const cells = [];
  let offset = 0, sumAt;
  packet.layers.forEach((layer, l) => {
    const rest = packet.layers.slice(l).reduce((s, x) => s + x.b, 0);
    const encode = ENC[layer.enc?.t];
    const parts = encode ? encode(layer.enc, { rest }, layer) : [['Inhalt unbekannt', null, layer.b]];
    for (const [key, bytes, extra] of parts) {
      if (key === SUM) sumAt = cells.length;
      const f = typeof key === 'number' ? key : key === SUM ? (layer.sumField ?? -1) : -1;
      const name = typeof key === 'string' ? key : undefined;
      if (bytes === null) { cells.push({ gap: extra, l, f, name, offset }); offset += extra; continue; }
      for (const v of bytes) cells.push({ v, l, f, name, offset: offset++, ch: extra === true && v >= 32 && v < 127 ? String.fromCharCode(v) : undefined });
    }
  });
  if (sumAt != null) {
    const cell = cells[sumAt], transport = packet.layers[cell.l].enc.t;
    const segment = cells.filter((c) => c.l >= cell.l);
    if (segment.some((c) => c.gap != null)) {
      cells.splice(sumAt, 2, { ...cell, v: undefined, gap: 2, name: 'Prüfsumme unbekannt (Nutzdaten unvollständig)' });
    } else {
      const ip = packet.layers.find((l) => ['ip4', 'ip6'].includes(l.enc?.t))?.enc;
      const pseudo = transport === 'icmp' ? [] : ip.t === 'ip4'
        ? [...ip4(ip.src), ...ip4(ip.dst), 0, ip.proto, ...u16(segment.length)]
        : [...ip6(ip.src), ...ip6(ip.dst), ...u32(segment.length), 0, 0, 0, num(ip.next)];
      const value = checksum([...pseudo, ...segment.map((c) => c.v)]);
      const bytes = u16(transport === 'udp' && value === 0 ? 0xffff : value);
      bytes.forEach((v, i) => { cells[sumAt + i].v = v; });
    }
  }
  return cells;
}

export const hex2 = (v) => v.toString(16).padStart(2, '0');
