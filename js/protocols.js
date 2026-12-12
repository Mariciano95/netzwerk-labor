/* =========================================================================
   Netzwerk Labor · Protokoll-Explorer: Daten
   Jedes Protokoll: Steckbrief, Netz (Geräte aus TOPO), Pakete mit Headern.
   Werte mit „BSP.“ sind Beispielwerte, in jeder echten Aufzeichnung anders.
   ========================================================================= */

import { mac, ip4, ip6, u16, u32, checksum, hex2, packetBytes } from './bytes.js';

/* ---------- Grundtopologie: ein kleines Firmennetz ---------- */
export const TOPO = {
  pc:   { kind: 'pc', pos: [-9, 1.2], label: 'Client', sub: '192.168.1.10' },
  lap:  { kind: 'pc', pos: [-9, -3.6], label: 'Laptop (WLAN)', sub: '192.168.1.23' },
  ap:   { kind: 'ap', pos: [-4.6, -3.4], label: 'Access Point', sub: 'SSID FIRMA' },
  sw:   { kind: 'switch', pos: [-4.6, 1.2], label: 'SW1', ports: 4 },
  lsrv: { kind: 'server', pos: [-8.6, 5.8], label: 'Server', sub: '192.168.1.5' },
  r:    { kind: 'router', pos: [0, 1.2], label: 'R1 (Gateway)', sub: '192.168.1.1' },
  inet: { kind: 'cloud', pos: [4.6, 1.2], label: 'Internet' },
  dns:  { kind: 'server', pos: [8.8, -2.8], label: 'DNS-Resolver', sub: '8.8.8.8' },
  web:  { kind: 'server', pos: [9.2, 2.2], label: 'Webserver', sub: '203.0.113.10' },
  mail: { kind: 'server', pos: [8.6, 6.4], label: 'Mailserver', sub: '198.51.100.25' },
};
const LINKS = [['pc', 'sw'], ['lap', 'ap', { kind: 'console' }], ['ap', 'sw'], ['lsrv', 'sw'], ['sw', 'r'], ['r', 'inet', { kind: 'fiber' }],
  ['inet', 'dns'], ['inet', 'web'], ['inet', 'mail']];

/* ---------- MAC-Adressen ---------- */
const MAC = {
  pc: '00:1a:2b:3c:4d:10', lap: '3c:22:fb:91:0a:23', ap: '00:24:6c:11:22:33', lsrv: '00:50:56:00:00:05',
  r: '00:1d:a1:00:00:01', r2: '00:1d:a1:00:02:01', sw: '00:1e:bd:44:01:00', sw2: '00:1e:bd:44:02:00', sw3: '00:1e:bd:44:03:00',
  pc2: '00:1a:2b:3c:4d:20', bc: 'ff:ff:ff:ff:ff:ff', zero: '00:00:00:00:00:00',
};

/* ---------- Header-Bausteine ----------
   Feld: [Name, Wert, Erklärung, Beispielwert?, hervorheben?] */
const macNote = (m, role) => m === MAC.bc ? 'Broadcast: Jedes Gerät im LAN nimmt den Frame an.'
  : m === MAC.r ? (role === 'dst' ? 'Der Router (Gateway): Alles außerhalb des LAN geht zuerst an ihn.' : 'Der Router schickt den Frame ins LAN.')
  : (parseInt(m.slice(0, 2), 16) & 1) ? 'Multicast: Nur Geräte, die dieses Protokoll sprechen, hören zu.'
  : role === 'dst' ? 'Die Netzwerkkarte des Empfängers im selben LAN.' : 'Die Netzwerkkarte des Senders.';
export const E = (src, dst, type = '0x0800 (IPv4)') => ({
  n: 'Ethernet II', b: 14, c: 'l2', s: `${src} → ${dst}`, enc: { t: 'eth', src, dst, type },
  f: [['Ziel-MAC', dst, macNote(dst, 'dst'), dst !== MAC.bc && !(parseInt(dst.slice(0, 2), 16) & 1)],
    ['Quell-MAC', src, macNote(src, 'src'), true],
    ['EtherType', type, 'Sagt, was im Frame steckt: 0x0800 IPv4, 0x0806 ARP, 0x86DD IPv6, 0x8100 VLAN-Tag.']],
});
const IPP = { 1: 'ICMP', 6: 'TCP', 17: 'UDP', 89: 'OSPF' };
export const IP = (src, dst, proto, { ttl = 64, id = 0x4025, df = true, note } = {}) => ({
  n: 'IPv4', b: 20, c: 'l3', s: `${src} → ${dst}`, enc: { t: 'ip4', src, dst, proto, ttl, id, df },
  f: [['Version, Headerlänge', '4, 20 Byte', 'IPv4 ohne Optionen.'],
    ['Gesamtlänge', '–', 'Dieser Header und alles, was er trägt.'],
    ['Flags', df ? 'DF (nicht fragmentieren)' : '–', df ? 'Router dürfen das Paket nicht teilen.' : 'Das Paket darf unterwegs geteilt werden.'],
    ['Time to Live', String(ttl), 'Jeder Router zieht 1 ab. Bei 0 wird das Paket verworfen. Das verhindert endlose Schleifen.', false, ttl <= 2],
    ['Protokoll', `${proto} (${IPP[proto] || '?'})`, 'Welcher Header als Nächstes kommt.'],
    ['Quell-IP', src, note?.src || 'Absender. Bleibt Ende-zu-Ende gleich (außer bei NAT).', false, !!note?.src],
    ['Ziel-IP', dst, note?.dst || 'Empfänger. Router entscheiden anhand dieser Adresse.', false, !!note?.dst]],
});
export const IP6 = (src, dst, next, { hop = 255, note } = {}) => ({
  n: 'IPv6', b: 40, c: 'l3', s: `${src} → ${dst}`, enc: { t: 'ip6', src, dst, next, hop },
  f: [['Version', '6', 'Fester 40-Byte-Header, keine Checksumme, keine Fragmentierung durch Router.'],
    ['Next Header', next, 'Wie das Protokoll-Feld bei IPv4: 58 = ICMPv6, 6 = TCP, 17 = UDP.'],
    ['Hop Limit', String(hop), 'Entspricht der TTL. NDP-Nachrichten verlangen 255, so sind sie sicher lokal.'],
    ['Quell-IP', src, note?.src || 'Absender.', false, !!note?.src],
    ['Ziel-IP', dst, note?.dst || 'Empfänger.', false, !!note?.dst]],
});
export const UDP = (sp, dp, { note } = {}) => ({
  n: 'UDP', b: 8, c: 'l4', s: `${sp} → ${dp}`, enc: { t: 'udp', sp, dp },
  f: [['Quellport', String(sp), 'Port des sendenden Endpunkts.'],
    ['Zielport', String(dp), note || 'Port des empfangenden Endpunkts.'],
    ['UDP-Länge', '–', 'UDP hat nur 8 Byte Header: kein Handshake, keine Bestätigung, keine Reihenfolge.']],
});
const clientISN = 0x7542c180, serverISN = 0x384ac310;
export const TCP = (sp, dp, flags, seq, ack, { note, win = '64240', server = false } = {}) => ({
  n: 'TCP', b: 20, c: 'l4', s: `${sp} → ${dp} [${flags}]`, enc: { t: 'tcp', sp, dp, flags, seq, ack, win, isn: server ? serverISN : clientISN, peerIsn: server ? clientISN : serverISN },
  f: [['Quellport', String(sp), 'Port des sendenden Endpunkts.'],
    ['Zielport', String(dp), 'Port des empfangenden Endpunkts.'],
    ['Sequenznummer', String(seq), 'Relative Nummer ab dem SYN. Im Header steht die Startnummer dieser Richtung zuzüglich dieses Abstands.'],
    ['Bestätigung (ACK)', String(ack), ack === '–' ? 'Noch nichts zu bestätigen.' : 'Relative Nummer des nächsten erwarteten Bytes der Gegenrichtung.'],
    ['Flags', flags, note || 'SYN = Verbindung aufbauen, ACK = Bestätigung, PSH = sofort weitergeben, FIN = Ende.', false, true],
    ['Fenster', win, 'So viele Bytes darf die Gegenseite ohne Bestätigung schicken (Flusskontrolle).', true]],
});
export const ICMP = (type, code, txt, { id = '0x1a2b', seq = 1, note } = {}) => ({
  n: 'ICMP', b: 8, c: 'l3', s: txt, enc: { t: 'icmp', type, code, id, seq },
  f: [['Typ', `${type} (${txt})`, note || 'ICMP meldet Erreichbarkeit und Fehler. 8 = Echo Request, 0 = Echo Reply, 11 = Time Exceeded, 3 = Unreachable.', false, true],
    ['Code', String(code), 'Verfeinert den Typ, z. B. bei Unreachable: 0 Netz, 1 Host, 3 Port.'],
    ...(type === 8 || type === 0 ? [['Kennung, Sequenz', `${id}, ${seq}`, 'Ordnet Antwort und Anfrage einander zu.', true]] : [])],
});
export const A = (n, b, f, s = '', c = 'l7') => ({ n, b, c: n === 'ARP' ? 'l2' : c, s, f, enc: { t: 'app' } });
const DOT = '··';
const ascii = (text) => Array.from(new TextEncoder().encode(text));
const zeros = (n) => Array(n).fill(0);
// Ein Teil verweist auf seine Feldzeile oder trägt einen eigenen Namen.
const wire = (n, c, s, f, parts) => ({
  n, c, s, f, b: parts.reduce((sum, [, bytes, gap]) => sum + (bytes?.length ?? gap), 0), enc: { t: 'parts', parts },
});
function message(n, rows, s = '', c = 'l7') {
  return wire(n, c, s, rows.map(([name, text, note]) => [name, text.trimEnd(), note, false, true]),
    rows.map(([, text], i) => [i, ascii(text), true]));
}
const line = (n, field, text, note) => message(n, [[field, text + '\r\n', note]]);
const httpRequest = message('HTTP', [
  ['Anfragezeile', 'GET / HTTP/1.1\r\n', 'Methode, Pfad und Version.'],
  ['Host', 'Host: www.example.com\r\n', 'Unter welchem Namen ist die Seite erreichbar?'],
  ['User-Agent', 'User-Agent: Lernbrowser/1.0\r\n', 'Name und Version des Clients.'],
  ['Accept', 'Accept: text/html\r\n\r\n', 'Der Client versteht HTML. Die Leerzeile beendet die Header.'],
], 'Request');
const html = '<!doctype html><title>Labor</title><p>Hallo!</p>';
const httpResponse = message('HTTP', [
  ['Statuszeile', 'HTTP/1.1 200 OK\r\n', 'Die Anfrage war erfolgreich.'],
  ['Content-Type', 'Content-Type: text/html; charset=utf-8\r\n', 'Format und Zeichensatz des Bodys.'],
  ['Content-Length', `Content-Length: ${ascii(html).length}\r\n\r\n`, 'Anzahl der Body-Bytes.'],
  ['Body', html, 'Das HTML-Dokument.'],
], 'Response');
const echoData = message('Daten', [['Nutzdaten', 'abcdefghijklmnopqrstuvwabcdefghi', 'Dieselben 32 Byte kommen im Echo Reply zurück.']], '', 'l3');
// Auf allen drei Links werden dieselben IP- und ICMP-Bytes beobachtet.
const vlanPing = () => [IP('10.10.0.11', '10.10.0.12', 1, { id: 0x4025 }), ICMP(8, 0, 'Echo Request')];
function probe(ttl, seq) {
  return [IP('192.168.1.10', '8.8.8.8', 1, { ttl, id: 0x5000 + seq }), ICMP(8, 0, 'Echo Request', { seq })];
}
function quote(seq) {
  // Der meldende Router hat die Probe auf seinem Eingangslink mit TTL 1 gesehen.
  const bytes = packetBytes({ layers: probe(1, seq) }).map((c) => c.v);
  return wire('Zitierte Probe', 'l3', 'Original', [
    ['IPv4-Header', '192.168.1.10 → 8.8.8.8', 'Die ersten 20 Byte der verworfenen Probe.'],
    ['ICMP Echo', `ID 0x1a2b, Seq ${seq}`, 'Kennung und Sequenz ordnen die Meldung der Probe zu.'],
  ], [[0, bytes.slice(0, 20)], [1, bytes.slice(20)]]);
}


/* ---------- Paket ----------
   from/to: Geräte-IDs (to darf ein Array sein = mehrere Empfänger)
   kind: Farbe in 3D (data, reply, bcast, arp, frame) */
const P = (from, to, proto, info, layers, o = {}) => ({ from, to, proto, info, layers, ...o });

function ethernetLength(src, dst, length) {
  return wire('IEEE 802.3', 'l2', `${src} → ${dst}`, [
    ['Ziel-MAC', dst, macNote(dst, 'dst')], ['Quell-MAC', src, macNote(src, 'src')], ['Länge', String(length), 'Bytes ab LLC, ohne Ethernet-Padding und FCS.'],
  ], [[0, mac(dst)], [1, mac(src)], [2, u16(length)]]);
}
function ndp(type, fields, parts, label) {
  return wire('ICMPv6', 'l3', label, [['Typ', String(type) + ' (' + label + ')', 'ICMPv6-Nachricht zur Nachbarerkennung.', false, true], ...fields],
    [[0, [type]], ['Code', [0]], ['Prüfsumme', [0, 0]], ...parts]);
}
const globalHost = '2001:db8:1::21a:2bff:fe3c:4d10';
function ns(dad) {
  const target = dad ? globalHost : 'fe80::1';
  const fields = [['Target Address', target, dad ? 'Die vorläufige Adresse wird auf Doppelvergabe geprüft.' : 'Wessen Link-Adresse wird gesucht?']];
  const parts = [['Reserviert', zeros(4)], [1, ip6(target)]];
  if (!dad) {
    fields.push(['Source Link-Layer Address', MAC.pc, 'Link-Adresse des fragenden Hosts.']);
    parts.push([2, [1, 1, ...mac(MAC.pc)]]);
  }
  return ndp(135, fields, parts, dad ? 'NS · DAD' : 'Neighbor Solicitation');
}
function ntpMessage(server) {
  const timestamp = (millis) => [...u32(2208988800 + Date.UTC(2026, 10, 26, 14, 2, 11) / 1000), ...u32(Math.floor(millis / 1000 * 2 ** 32))];
  const fields = [['Version / Modus', server ? '4 / 4 (Server)' : '4 / 3 (Client)', 'Die unteren drei Bits geben den Modus an.'],
    ['Stratum', server ? '2' : '0', server ? 'Mit dieser Quelle wird R1 zu Stratum 3.' : 'Noch unsynchronisierter Client.'],
    ['Reference ID', server ? '192.0.2.123 (c0 00 02 7b)' : '0.0.0.0', server ? 'Die IPv4-Adresse der Zeitquelle, im Beispiel zeitquelle.example.' : 'Noch keine Quelle.'],
    ['Originate Timestamp', server ? '14:02:11.420 UTC' : '0', 'Die Antwort übernimmt den Transmit Timestamp der Anfrage.'],
    ['Receive Timestamp', server ? '14:02:11.424 UTC' : '0', 'T2 beim Server.'],
    ['Transmit Timestamp', server ? '14:02:11.425 UTC' : '14:02:11.420 UTC', server ? 'Sendezeit T3 des Servers.' : 'Sendezeit T1 des Clients.']];
  return wire('NTP', 'l7', server ? 'Server' : 'Client', fields, [[0, [server ? 0x24 : 0x23]], [1, [server ? 2 : 0]],
    ['Poll / Precision', [6, 0xec]], ['Root Delay / Root Dispersion', server ? [0, 0, 0, 66, 0, 0, 0, 33] : zeros(8)],
    [2, server ? ip4('192.0.2.123') : zeros(4)], ['Reference Timestamp', server ? timestamp(100) : zeros(8)],
    [3, server ? timestamp(420) : zeros(8)], [4, server ? timestamp(424) : zeros(8)], [5, timestamp(server ? 425 : 420)]]);
}

function rstp(sender, port) {
  const root = sender === 'sw', src = MAC[sender], dst = '01:80:c2:00:00:00', cost = root ? 0 : 4;
  const bpdu = wire('RSTP-BPDU', 'l2', 'Rapid Spanning Tree', [
    ['Protokoll / Version / Typ', '0 / 2 / 0x02', 'Rapid Spanning Tree BPDU.'],
    ['Root-ID', `4097 / ${MAC.sw}`, 'Niedrigste Bridge-ID im Beispiel.', false, true],
    ['Root-Pfadkosten', String(cost), 'Kosten vom Sender bis zur Root Bridge.', false, true],
    ['Bridge-ID', `${root ? 4097 : 32769} / ${src}`, 'Bridge-ID des Senders.'],
    ['Port-ID', `0x${(0x8000 + port).toString(16)}`, 'Portpriorität und Portnummer.'],
    ['Message Age / Max Age / Hello / Forward Delay', `${root ? 0 : 1} / 20 / 2 / 15 s`, 'Einheit auf dem Draht: 1/256 s.'],
    ['Version 1 Length', '0', 'Beendet die 36 Byte lange BPDU.'],
  ], [[0, [0, 0, 2, 2]], ['Flags: Designated, Learning, Forwarding', [0x3c]], [1, [...u16(4097), ...mac(MAC.sw)]],
    [2, u32(cost)], [3, [...u16(root ? 4097 : 32769), ...mac(src)]], [4, u16(0x8000 + port)],
    [5, [root ? 0 : 1, 0, 20, 0, 2, 0, 15, 0]], [6, [0]]]);
  return [ethernetLength(src, dst, 3 + bpdu.b), wire('LLC', 'l2', 'STP', [['DSAP / SSAP / Control', '42 42 03', 'STP über LLC.']], [[0, [0x42, 0x42, 3]]]), bpdu];
}
function ospf(type, rid, rows) {
  const label = ['', 'Hello', 'DBD', 'LSR', 'LSU', 'LSAck'][type], body = rows.flatMap(([, , , bytes]) => bytes);
  const length = 24 + body.length, start = [2, type, ...u16(length), ...ip4(rid), 0, 0, 0, 0];
  const sum = checksum([...start, 0, 0, 0, 0, ...body]); // ohne die acht Authentifizierungsbytes
  return wire('OSPF', 'l3', label, [['Typ', `${type} (${label})`, 'OSPFv2 verwendet pro Paket genau einen Typ.', false, true],
    ['Router-ID', rid], ['Area', '0.0.0.0'], ...rows.map(([name, value, note]) => [name, value, note])],
  [['Version', [2]], [0, [type]], ['Paketlänge', u16(length)], [1, ip4(rid)], [2, zeros(4)],
    ['OSPF-Prüfsumme', u16(sum)], ['Auth Type / Authentication', zeros(10)], ...rows.map(([, , , bytes], i) => [i + 3, bytes])]);
}
function hello(second) {
  const rows = [['Netzmaske', '255.255.255.252', 'Das Ethernet-Segment verwendet ein /30.', [255, 255, 255, 252]],
    ['Hello-Intervall', '10 s', 'Abstand zwischen Hellos.', u16(10)], ['Options / Priority', 'E=1 / 1', 'Routerpriorität für die DR-Wahl.', [2, 1]],
    ['Dead-Intervall', '40 s', 'So lange wartet der Router auf ein neues Hello.', u32(40)],
    ['DR / BDR', '0.0.0.0 / 0.0.0.0', 'Zu Beginn ist noch kein DR oder BDR gewählt.', zeros(8)]];
  if (second) rows.push(['Nachbarn', '1.1.1.1', 'R1 erkennt seine eigene Router-ID in der Nachbarliste von R2.', ip4('1.1.1.1')]);
  return ospf(1, second ? '2.2.2.2' : '1.1.1.1', rows);
}
function routerLsa() {
  const rid = ip4('1.1.1.1'), stub = (network, mask) => [...ip4(network), ...ip4(mask), 3, 0, 0, 1];
  const links = [...stub('10.0.12.0', '255.255.255.252'), ...stub('192.168.1.0', '255.255.255.0')];
  const bytes = [0, 1, 2, 1, ...rid, ...rid, ...u32(0x80000001), 0, 0, ...u16(24 + links.length), 0, 0, 0, 2, ...links];
  // Fletcher-Prüfsumme der LSA, ohne das veränderliche LS Age.
  let c0 = 0, c1 = 0;
  for (const b of bytes.slice(2)) { c0 = (c0 + b) % 255; c1 = (c1 + c0) % 255; }
  bytes[16] = ((bytes.length - 17) * c0 - c1 + 255) % 255 || 255;
  bytes[17] = 255 - ((bytes[16] + c0) % 255);
  return bytes;
}
const lsa = routerLsa(), lsaHeader = lsa.slice(0, 20);
function cdpLayers() {
  const tlv = (type, bytes) => [...u16(type), ...u16(4 + bytes.length), ...bytes];
  const rows = [['Device ID', 'R1', 1], ['Software', 'Labor-OS 1.0', 5], ['Platform', 'Labor-Router', 6], ['Port ID', 'GigabitEthernet0/0/0', 3]];
  const fields = rows.map(([name, value]) => [name, value]);
  const records = rows.map(([, text, type], i) => [i, tlv(type, ascii(text))]);
  fields.push(['Adresse', '192.168.1.1', 'Management-IP.'], ['Capabilities', 'Router'], ['Holdtime', '180 s', 'Gültigkeitsdauer des Eintrags.']);
  records.push([4, tlv(2, [...u32(1), 1, 1, 0xcc, 0, 4, ...ip4('192.168.1.1')])], [5, tlv(4, u32(1))]);
  const covered = [2, 180, 0, 0, ...records.flatMap(([, bytes]) => bytes)];
  // CDP zählt ein einzelnes Schlussbyte im niederwertigen Teil des letzten Wortes.
  if (covered.length % 2) covered.splice(-1, 0, 0);
  const sum = checksum(covered);
  const body = wire('CDP', 'l2', 'v2', fields, [['Version', [2]], [6, [180]], ['CDP-Prüfsumme', u16(sum)], ...records]);
  const snap = wire('LLC/SNAP', 'l2', 'CDP', [['SNAP', 'aa aa 03 00 00 0c 20 00', 'OUI und Protokollkennung.']], [[0, [170, 170, 3, 0, 0, 12, 32, 0]]]);
  return [ethernetLength(MAC.r, '01:00:0c:cc:cc:cc', snap.b + body.b), snap, body];
}

function lldp() {
  const tlv = (type, value) => [...u16(type << 9 | value.length), ...value];
  return wire('LLDP', 'l2', 'TLVs', [
    ['Chassis ID', MAC.sw, 'Subtype 4: MAC-Adresse.'], ['Port ID', 'Gi0/1', 'Subtype 5: Interface-Name.'],
    ['TTL', '120 s', 'Gültigkeit des Nachbareintrags.'], ['System Name', 'SW1', 'Hostname.'], ['Capabilities', 'Bridge', 'Unterstützt und aktiviert.'],
  ], [[0, tlv(1, [4, ...mac(MAC.sw)])], [1, tlv(2, [5, ...ascii('Gi0/1')])], [2, tlv(3, u16(120))],
    [3, tlv(5, ascii('SW1'))], [4, tlv(7, [0, 4, 0, 4])], ['Ende', tlv(0, [])]]);
}
function dnsMessage(mx, reply) {
  const id = mx ? 0x9b02 : 0x6a1e, type = mx ? 15 : 1, name = mx ? 'example.com' : 'www.example.com';
  const addr = mx ? '198.51.100.25' : '203.0.113.10', qname = name.split('.').flatMap((x) => [x.length, ...ascii(x)]).concat(0);
  const fields = [['Transaktions-ID', '0x' + id.toString(16), 'Verbindet Frage und Antwort.'],
    ['Flags', reply ? 'RD, RA, NOERROR' : 'RD', reply ? 'Erfolgreich verarbeitet. Auch eine leere Antwort ist möglich.' : 'Der Client wünscht rekursive Auflösung.'],
    ['Frage', name, 'Der Name besteht aus längencodierten Labels.', false, true], ['Typ / Klasse', mx ? 'MX / IN' : 'A / IN', 'MX sucht einen Mailserver, A eine IPv4-Adresse.']];
  const answers = [], additional = [];
  const record = (offset, rrtype, data) => [...u16(0xc000 | offset), ...u16(rrtype), 0, 1, ...u32(3600), ...u16(data.length), ...data];
  if (reply) {
    fields.push(['Antwort', mx ? 'MX 10 mail.example.com' : name + ' A ' + addr, 'TTL 3600 s. Kleinere MX-Präferenzen haben Vorrang.', false, true]);
    answers.push([4, record(12, type, mx ? [0, 10, 4, ...ascii('mail'), 0xc0, 12] : ip4(addr))]);
    if (mx) {
      const mailOffset = 12 + qname.length + 4 + 12 + 2; // Header, Frage, RR-Kopf und Präferenz
      fields.push(['Zusatz', 'mail.example.com A ' + addr, 'IPv4-Adresse des Mailservers.']);
      additional.push([5, record(mailOffset, 1, ip4(addr))]);
    }
  }
  return wire('DNS', 'l7', reply ? 'Response' : 'Query', fields, [[0, u16(id)], [1, u16(reply ? 0x8180 : 0x0100)],
    ['Anzahl Fragen / Antworten / Authority / Additional', [0, 1, ...u16(answers.length), 0, 0, ...u16(additional.length)]],
    [2, qname], [3, [...u16(type), 0, 1]], ...answers, ...additional]);
}
function dhcpMessage(type) {
  const reply = type === 2 || type === 5, name = { 1: 'Discover', 2: 'Offer', 3: 'Request', 5: 'ACK' }[type];
  const addr = '192.168.1.10', server = '192.168.1.5', xid = 0x3903f326;
  const fields = [['Typ (Option 53)', `${type} ${name}`, 'DHCP-Nachrichtentyp.', false, true], ['Transaktions-ID', '0x' + xid.toString(16), 'Bleibt im DORA-Austausch gleich.'],
    ['Client-MAC', MAC.pc, 'Identifiziert den Client.'], ['Your IP (yiaddr)', reply ? addr : '0.0.0.0', 'Der Server trägt hier die angebotene Adresse ein.', false, reply]];
  const parts = [['Op / Hardware / Hops', [reply ? 2 : 1, 1, 6, 0]], [1, u32(xid)], ['Sekunden / Flags / ciaddr', zeros(8)],
    [3, reply ? ip4(addr) : zeros(4)], ['siaddr / giaddr', zeros(8)], [2, mac(MAC.pc)], ['Unbenutzte BOOTP-Felder', zeros(10 + 64 + 128)],
    ['Magic Cookie', [99, 130, 83, 99]], [0, [53, 1, type]]];
  function option(code, value, label, note, bytes) {
    const field = fields.push([`Option ${code} · ${label}`, value, note]) - 1;
    parts.push([field, [code, bytes.length, ...bytes]]);
  }
  if (type === 1) option(55, '1, 3, 6, 15', 'Parameter Request List', 'Maske, Router, DNS und Domain angefragt.', [1, 3, 6, 15]);
  if (type === 3) option(50, addr, 'Requested IP', 'Der Client wählt die angebotene Adresse.', ip4(addr));
  if (type !== 1) option(54, server, 'Server-ID', 'Identifiziert den gewählten Server.', ip4(server));
  if (reply) {
    option(1, '255.255.255.0', 'Subnet Mask', 'Maske für dieses Netz.', [255, 255, 255, 0]);
    option(3, '192.168.1.1', 'Router', 'Standard-Gateway.', [192, 168, 1, 1]);
    option(6, '8.8.8.8', 'DNS', 'Adresse des Resolvers.', [8, 8, 8, 8]);
    option(51, '86400 s', 'Lease', 'Gültigkeit der Zuweisung: ein Tag.', u32(86400));
  }
  parts.push(['End', [255]]);
  parts.push(['BOOTP-Pad', zeros(300 - parts.reduce((n, [, b]) => n + b.length, 0))]);
  return wire('DHCP', 'l7', name, fields, parts);
}

function syslog(severity, timestamp, msg) {
  const pri = 23 * 8 + severity;
  return message('Syslog', [['Priorität', `<${pri}>`, `Local7 (23) × 8 + Schweregrad ${severity} ergibt ${pri}.`],
    ['Version', '1 ', 'Syslog nach RFC 5424.'], ['Zeitstempel', timestamp + ' ', 'UTC-Zeit des Ereignisses.'],
    ['Herkunft', 'R1 system - - - ', 'Hostname, Anwendung und optionale Felder.'], ['Meldung', msg, 'Text des Ereignisses.']]);
}
// Ein Eintrag = eine TCP-Nachricht in einem Frame am angegebenen Messpunkt.
function tcpDialog(client, server, frames) {
  const seq = [1, 1], endpoints = [client, server];
  return frames.map(([direction, phase, info, layer]) => {
    const src = endpoints[direction], dst = endpoints[1 - direction];
    const header = TCP(src.port, dst.port, 'PSH, ACK', seq[direction], seq[1 - direction], { server: direction === 1 });
    seq[direction] += layer.b;
    return P(src.node, dst.node, layer.n, info, [E(src.mac, dst.mac), IP(src.ip, dst.ip, 6), header, layer],
      { phase, kind: direction ? 'reply' : 'data', note: layer.f[0][2] });
  });
}
function ftpControl() {
  const frames = [
    [1, 'Login', '220 Service ready', 'Der FTP-Server begrüßt den Client auf der Steuerverbindung.'],
    [0, 'Login', 'USER admin', 'Der Client nennt seinen Benutzernamen.'],
    [1, 'Login', '331 Password required', 'Der Server fordert das Passwort für diesen Benutzer an.'],
    [0, 'Login', 'PASS Sommer2026!', 'Das Passwort ist im Mitschnitt der Steuerverbindung lesbar.'],
    [1, 'Login', '230 Login successful', 'Der Server bestätigt die Anmeldung.'],
    [0, 'Passiv', 'PASV', 'Der Client bittet den Server, einen Datenport zu öffnen.'],
    [1, 'Passiv', '227 Entering Passive Mode (192,168,1,5,195,80)', '195 × 256 + 80 ergibt Serverport 50000 für die Datenverbindung.'],
    [0, 'Datei', 'RETR konfig.txt', 'Nach dem separaten TCP-Verbindungsaufbau zum Datenport fordert der Client die Datei an.'],
    [1, 'Datei', '150 Opening data connection', 'Die Datei folgt über die Datenverbindung.'],
  ];
  return tcpDialog({ node: 'pc', ip: '192.168.1.10', mac: MAC.pc, port: 50100 },
    { node: 'lsrv', ip: '192.168.1.5', mac: MAC.lsrv, port: 21 },
    frames.map(([direction, phase, text, note]) => [direction, phase, text, line('FTP', direction ? 'Antwort' : 'Befehl', text, note)]));
}
function submission() {
  const smtp = (value, note) => line('SMTP', 'Nachricht', value, note);
  const tls = (bytes, type, note) => A('TLS', bytes, [['Inhalt', type, note, false, true]]);
  const frames = [
    [1, 'SMTP', '220 mail.example ESMTP', smtp('220 mail.example ESMTP', 'Der Server ist bereit.')],
    [0, 'SMTP', 'EHLO client.example', smtp('EHLO client.example', 'Der Client fragt nach Erweiterungen.')],
    [1, 'SMTP', '250-… / 250 STARTTLS', message('SMTP', [['Antwort', '250-mail.example\r\n250 STARTTLS\r\n', 'Der Server bietet STARTTLS an.']])],
    [0, 'SMTP', 'STARTTLS', smtp('STARTTLS', 'Der Client fordert den Wechsel zu TLS an.')],
    [1, 'SMTP', '220 Ready to start TLS', smtp('220 Ready to start TLS', 'Jetzt beginnt der TLS-Handshake.')],
    [0, 'TLS', 'Client Hello', tls(217, 'Client Hello', 'Der Client schlägt TLS-Parameter vor.')],
    [1, 'TLS', 'Server Hello und geschützte Handshake-Daten', tls(1280, 'Serverflug', 'Der Server verwendet hier eine kurze Zertifikatskette.')],
    [0, 'TLS', 'Finished', tls(74, DOT, 'Der Client schließt den Handshake verschlüsselt ab.')],
    [0, 'Geschützt', 'Application Data', tls(64, DOT, 'Entschlüsselte Sicht: Der Client sendet erneut EHLO. Die Fähigkeiten werden neu ausgehandelt.')],
    [1, 'Geschützt', 'Application Data', tls(108, DOT, 'Entschlüsselte Sicht: Der Server beantwortet EHLO und bietet AUTH und PIPELINING an.')],
    [0, 'Geschützt', 'Application Data', tls(92, DOT, 'Entschlüsselte Sicht: Der Client meldet sich über AUTH an.')],
    [1, 'Geschützt', 'Application Data', tls(64, DOT, 'Entschlüsselte Sicht: Der Server bestätigt die Anmeldung mit 235.')],
    [0, 'Geschützt', 'Application Data', tls(128, DOT, 'Entschlüsselte Sicht: MAIL FROM, RCPT TO und DATA stehen per PIPELINING in einem Clientsegment.')],
    [1, 'Geschützt', 'Application Data', tls(128, DOT, 'Entschlüsselte Sicht: 250 für Absender und Empfänger, dann 354 als Aufforderung zum Senden der Mail.')],
    [0, 'Geschützt', 'Application Data', tls(240, DOT, 'Entschlüsselte Sicht: Header und Nachrichtentext, abgeschlossen mit einem Punkt auf einer eigenen Zeile.')],
    [1, 'Geschützt', 'Application Data', tls(72, DOT, 'Entschlüsselte Sicht: Der Server bestätigt mit 250 die Übernahme der Mail.')],
  ];
  return tcpDialog({ node: 'pc', ip: '192.168.1.10', mac: MAC.pc, port: 50211 },
    { node: 'mail', ip: '198.51.100.25', mac: MAC.r, port: 587 }, frames);
}

const le16 = (n) => [n & 255, n >> 8];
const ie = (type, bytes) => [type, bytes.length, ...bytes];
const rates = ie(1, [0x8c, 18, 0x98, 36, 0xb0, 72, 96, 108]);
const ssid = ie(0, ascii('FIRMA'));
const rsn = ie(48, [1, 0, 0, 15, 172, 4, 1, 0, 0, 15, 172, 4, 1, 0, 0, 15, 172, 2, 0, 0]);
function wifiHeader(label, subtype, flags, src, dst, addr3, seq, qos = false) {
  const parts = [[0, [subtype, flags]], ['Duration', [0, 0]], [1, mac(dst)], [2, mac(src)], [3, mac(addr3)], ['Sequence Control', le16(seq << 4)]];
  if (qos) parts.push(['QoS Control', [0, 0]]);
  return wire('IEEE 802.11', 'l2', `${src} → ${dst}`, [
    ['Frame Control', label, 'Typ, Subtyp und Flags.'], ['Adresse 1', dst, 'Empfänger auf dem Funklink.'],
    ['Adresse 2', src, 'Sender auf dem Funklink.'], ['Adresse 3', addr3, flags & 1 ? 'Ziel im Verteilnetz.' : flags & 2 ? 'Ursprünglicher Absender.' : 'BSSID der Funkzelle.'],
  ], parts);
}
function management(from, to, subtype, label, seq, fields, parts, phase = 'Verbinden') {
  const dst = phase === 'Beacon' ? MAC.bc : MAC[to];
  return P(from, to, '802.11', label, [wifiHeader(label, subtype, 0, MAC[from], dst, MAC.ap, seq),
    wire(label, 'l2', '', fields, parts)], { phase, kind: phase === 'Beacon' ? 'bcast' : 'arp', note: fields[0][2] });
}
function eapol(from, seq, body, key = false) {
  const ap = from === 'ap', dst = ap ? MAC.lap : MAC.ap;
  return [wifiHeader('Data', 8, ap ? 2 : 1, MAC[from], dst, MAC.ap, seq),
    wire('LLC/SNAP', 'l2', 'EAPOL', [['EtherType', '0x888e', 'EAPOL im WLAN-Datenframe.']],
      [['LLC / OUI', [170, 170, 3, 0, 0, 0]], [0, [0x88, 0x8e]]]),
    wire('EAPOL', 'l2', '', [['Version', '2'], ['Typ', key ? '3 (Key)' : '0 (EAP-Packet)'], ['Länge', body.b + ' Byte', 'Nur die EAPOL-Nutzdaten.']],
      [[0, [2]], [1, [key ? 3 : 0]], [2, u16(body.b)]]), body];
}
function keyFrame(m) {
  const ap = m % 2 === 1, from = ap ? 'ap' : 'lap', to = ap ? 'lap' : 'ap';
  const info = [0, 0x008a, 0x010a, 0x13ca, 0x030a][m], dataLen = [0, 0, rsn.length, 56, 0][m];
  const note = ['', 'Der AP sendet seine Zufallszahl ANonce.', 'Der Laptop sendet SNonce und bestätigt mit einem MIC den abgeleiteten Schlüssel.',
    'Der AP bestätigt den Schlüssel und liefert den Gruppenschlüssel in verschlüsselten Key Data.', 'Der Laptop bestätigt den Empfang mit einem MIC.'][m];
  const parts = [['Descriptor Type', [2]], [0, u16(info)], ['Key Length', u16(ap ? 16 : 0)],
    ['Replay Counter', [...zeros(7), m < 3 ? 1 : 2]], m === 4 ? ['Key Nonce', zeros(32)] : ['Key Nonce', null, 32],
    ['Key IV', zeros(16)], ['Key RSC', zeros(8)], ['Reserviert', zeros(8)], m === 1 ? ['Key MIC', zeros(16)] : ['Key MIC', null, 16],
    [1, u16(dataLen)]];
  if (m === 2) parts.push(['RSN-Information', rsn]);
  if (m === 3) parts.push(['Verschlüsselte Key Data', null, dataLen]);
  const body = wire('EAPOL-Key', 'l2', `Message ${m} of 4`, [
    ['Key Information', '0x' + info.toString(16).padStart(4, '0'), note, false, true], ['Key Data Length', dataLen + ' Byte', 'Länge des variablen Anhangs.'],
  ], parts);
  return P(from, to, 'EAPOL', body.s, eapol(from, 10 + m, body, true), { phase: '4-Way', kind: 'arp', note });
}
function eap(code, id, type, data = []) {
  const length = 4 + (type ? 1 : 0) + data.length, label = ['','Request','Response','Success'][code];
  const fields = [['Code', `${code} (${label})`], ['Identifier', String(id), 'Response übernimmt die Kennung der zugehörigen Anfrage.'], ['Länge', length + ' Byte']];
  const parts = [[0, [code]], [1, [id]], [2, u16(length)]];
  if (type) {
    fields.push(['Typ', type === 1 ? '1 (Identity)' : '25 (PEAP)']);
    parts.push([3, [type]]);
    if (data.length) {
      fields.push([type === 1 ? 'Identität' : 'PEAP-Flags', type === 1 ? String.fromCharCode(...data) : 'Start']);
      parts.push([4, data]);
    }
  }
  return wire('EAP', 'l2', label, fields, parts);
}
const identity = 'azubi@firma.local', identityReply = eap(2, 7, 1, ascii(identity)), peapStart = eap(1, 8, 25, [0x20]), success = eap(3, 17);
function radiusMessage(code, id, eapBody) {
  const label = { 1: 'Access-Request', 11: 'Access-Challenge', 2: 'Access-Accept' }[code];
  const fields = [['Code', `${code} (${label})`], ['Identifier', String(id)], ['Länge', ''], ['Authenticator', DOT, '16 Byte im RADIUS-Header.']];
  const attrs = [];
  function attr(type, name, value, bytes) {
    const field = fields.push([name, value, 'RADIUS-Attribut.', false, true]) - 1;
    attrs.push([field, [type, bytes.length + 2, ...bytes]]);
  }
  if (code === 1) {
    attr(1, 'User-Name', identity, ascii(identity));
    attr(4, 'NAS-IP-Address', '192.168.1.3', ip4('192.168.1.3'));
  }
  if (code === 2) {
    attr(64, 'Tunnel-Type', 'VLAN', [0, 0, 0, 13]);
    attr(65, 'Tunnel-Medium-Type', 'IEEE 802', [0, 0, 0, 6]);
    attr(81, 'Tunnel-Private-Group-ID', '30', ascii('30'));
    // Zwei geschützte Schlüsselattribute mit Herstellerkennung, Typ, Salt und Ciphertext.
    for (const t of [16, 17]) attrs.push(['Schlüsselattribut', [26, 58, 0, 0, 1, 55, t, 52]], ['Salt und geschützter Schlüssel', null, 50]);
  }
  attr(79, 'EAP-Message', [eapBody.s, eapBody.f[3]?.[1]].filter(Boolean).join(' · '), eapBody.enc.parts.flatMap(([, bytes]) => bytes));
  attrs.push(['Message-Authenticator', [80, 18]], ['Message-Authenticator (unbekannt)', null, 16]);
  const len = 20 + attrs.reduce((sum, [, bytes, gap]) => sum + (bytes?.length ?? gap), 0);
  fields[2][1] = len + ' Byte';
  return wire('RADIUS', 'l7', label, fields, [[0, [code]], [1, [id]], [2, u16(len)], [3, null, 16], ...attrs]);
}

/* ===================================================================== */
export const PROTOCOLS = [
/* ------------------------------ ARP ------------------------------ */
{ id: 'arp', name: 'ARP', full: 'Address Resolution Protocol', cat: 'Grundlagen L2/L3', lesson: 'arp',
  desc: 'ARP findet zu einer bekannten IPv4-Adresse die passende MAC-Adresse im eigenen LAN. Ohne ARP kann der PC keinen Frame bauen, weil Ethernet nur MAC-Adressen kennt.',
  facts: [['Schicht', '2,5 (zwischen 2 und 3)'], ['Transport', 'direkt in Ethernet (0x0806)'], ['Port', 'keiner'], ['Ziel Request', 'Broadcast ff:ff:ff:ff:ff:ff'], ['Cache', 'Windows ~ 2 Min., Router oft 4 Std.'], ['Standard', 'RFC 826']],
  exam: ['Profi', 'AP1', 'AP2'],
  nodes: ['pc', 'sw', 'r', 'lsrv'], lab: { lsrv: 'Drucker' },
  cmds: [['Windows', 'arp -a', 'ARP-Cache anzeigen'], ['Router-CLI', 'show ip arp', 'ARP-Tabelle des Routers'], ['Linux', 'ip neigh', 'Nachbarn (ARP/NDP)']],
  traps: ['Request = Broadcast, Reply = Unicast.', 'Für Ziele in anderen Netzen fragt der PC nach der MAC des Gateways, nicht nach der des Ziels.', 'ARP gibt es nur bei IPv4. IPv6 nutzt NDP.'],
  phases: ['Anfrage', 'Antwort', 'Nutzen'],
  packets: [
    P('pc', ['sw', 'r', 'lsrv'], 'ARP', 'Who has 192.168.1.1? Tell 192.168.1.10', [E(MAC.pc, MAC.bc, '0x0806 (ARP)'),
      A('ARP', 28, [['Opcode', '1 (Request)', 'Eine Frage an alle.', false, true], ['Sender-MAC', MAC.pc, 'Meine MAC. Alle Empfänger merken sie sich gleich.', true], ['Sender-IP', '192.168.1.10', 'Meine IP.'],
        ['Ziel-MAC', MAC.zero, 'Unbekannt: genau das wird gesucht.', false, true], ['Ziel-IP', '192.168.1.1', 'Wessen MAC ich suche: das Gateway.']], 'Request')],
      { kind: 'bcast', phase: 'Anfrage', note: '42 Byte ohne Padding/FCS: Auf Ethernet kommen 18 Byte Padding und 4 Byte FCS hinzu. Der Client braucht die MAC seines Gateways. Er fragt per Broadcast alle im LAN.' }),
    P('r', 'pc', 'ARP', '192.168.1.1 is at 00:1d:a1:00:00:01', [E(MAC.r, MAC.pc, '0x0806 (ARP)'),
      A('ARP', 28, [['Opcode', '2 (Reply)', 'Die Antwort.', false, true], ['Sender-MAC', MAC.r, 'Die gesuchte MAC.', true, true], ['Sender-IP', '192.168.1.1', 'Das bin ich.'],
        ['Ziel-MAC', MAC.pc, 'Direkt an den Fragenden, kein Broadcast.'], ['Ziel-IP', '192.168.1.10', '']], 'Reply')],
      { kind: 'reply', phase: 'Antwort', note: 'Nur der Router erkennt seine IP und antwortet per Unicast. Der Drucker ignoriert die Frage.' }),
    P('pc', 'r', 'ICMP', 'Echo (ping) request 192.168.1.10 → 8.8.8.8', [E(MAC.pc, MAC.r), IP('192.168.1.10', '8.8.8.8', 1), ICMP(8, 0, 'Echo Request'), A('Daten', 56, [['Nutzdaten', DOT, 'Füllbytes des Pings.']], '', 'l3')],
      { phase: 'Nutzen', note: 'Mit der MAC aus dem ARP-Cache baut der Client jetzt den Frame: Ziel-MAC Router, Ziel-IP 8.8.8.8.' }),
  ] },

/* ------------------------------ ICMP ------------------------------ */
{ id: 'icmp', name: 'ICMP', full: 'Internet Control Message Protocol', cat: 'Grundlagen L2/L3', lesson: 'paketreise',
  desc: 'ICMP ist das Werkzeug zur Fehlersuche: ping prüft, ob ein Ziel antwortet, traceroute zeigt die Router auf dem Weg, sofern sie mit ICMP antworten. Router melden über ICMP auch Fehler, etwa „TTL abgelaufen“.',
  facts: [['Schicht', '3 (Hilfsprotokoll von IP)'], ['IP-Protokoll', '1'], ['Port', 'keiner'], ['ping', 'Typ 8 → Typ 0'], ['traceroute', 'TTL 1, 2, 3 … → Typ 11'], ['Standard', 'RFC 792']],
  exam: ['Profi', 'AP1', 'AP2'],
  nodes: ['pc', 'sw', 'r', 'inet', 'dns'], lab: { inet: 'Provider-Router' },
  cmds: [['Windows', 'ping 8.8.8.8 · tracert 8.8.8.8', 'Erreichbarkeit, Weg'], ['Router-CLI', 'ping · traceroute', 'Vom Router aus'], ['Linux', 'ping -c 4 · traceroute', '']],
  traps: ['ICMP hat keine Ports.', 'Windows: tracert. Router-CLI und Linux: traceroute.', 'Ping fehlgeschlagen heißt nicht „Host aus“: Eine Firewall kann ICMP blocken.', 'Ping auf der Router-CLI: ! = Antwort, . = Timeout, U = unreachable.'],
  phases: ['ping', 'traceroute'],
  packets: [
    P('pc', 'dns', 'ICMP', 'Echo (ping) request id=0x1a2b, seq=1, ttl=128', [E(MAC.pc, MAC.r), IP('192.168.1.10', '8.8.8.8', 1, { ttl: 128 }), ICMP(8, 0, 'Echo Request'), echoData],
      { phase: 'ping', note: 'ping schickt einen Echo Request. Windows beginnt mit TTL 128, Linux mit 64.' }),
    P('dns', 'pc', 'ICMP', 'Echo (ping) reply id=0x1a2b, seq=1, ttl=117', [E(MAC.r, MAC.pc), IP('8.8.8.8', '192.168.1.10', 1, { ttl: 117, df: false }), ICMP(0, 0, 'Echo Reply'), echoData],
      { kind: 'reply', phase: 'ping', note: 'Das Ziel antwortet mit Echo Reply. Die Start-TTL des Antwortsenders ist hier mit 128 vorgegeben. Bis zum Client haben elf Router die TTL auf 117 gesenkt.' }),
    P('pc', 'r', 'ICMP', 'Echo request (traceroute) ttl=1', [E(MAC.pc, MAC.r), ...probe(1, 2)],
      { phase: 'traceroute', note: 'tracert schickt das erste Paket mit TTL 1. Der erste Router zieht 1 ab und erreicht 0.' }),
    P('r', 'pc', 'ICMP', 'Time-to-live exceeded (from 192.168.1.1)', [E(MAC.r, MAC.pc), IP('192.168.1.1', '192.168.1.10', 1, { df: false, note: { src: 'Der Router verrät sich: Das ist Hop 1 in der Ausgabe.' } }), ICMP(11, 0, 'Time Exceeded', { note: 'Typ 11: TTL ist auf 0 gefallen, Paket verworfen.' }), quote(2)],
      { kind: 'bcast', phase: 'traceroute', note: 'Der Router verwirft das Paket und meldet „Time Exceeded“ mit seiner eigenen IP. So kennt tracert Hop 1.' }),
    P('pc', 'inet', 'ICMP', 'Echo request (traceroute) ttl=2', [E(MAC.pc, MAC.r), ...probe(2, 3)],
      { phase: 'traceroute', note: 'Nächster Versuch mit TTL 2: Es kommt einen Router weiter.' }),
    P('inet', 'pc', 'ICMP', 'Time-to-live exceeded (from 198.51.100.1)', [E(MAC.r, MAC.pc), IP('198.51.100.1', '192.168.1.10', 1, { df: false, note: { src: 'Hop 2: der Router des Providers.' } }), ICMP(11, 0, 'Time Exceeded'), quote(3)],
      { kind: 'bcast', phase: 'traceroute', note: 'Hop 2 meldet sich. So geht es weiter, bis das Ziel mit Echo Reply antwortet.' }),
  ] },

/* ------------------------------ IPv6 NDP ------------------------------ */
{ id: 'ipv6', name: 'IPv6 · NDP', full: 'Neighbor Discovery und SLAAC', cat: 'Grundlagen L2/L3', lesson: 'ipv6',
  desc: 'IPv6 ersetzt ARP durch NDP (ICMPv6). Ein Host findet Router per Router Solicitation, bildet seine Adresse selbst aus dem Präfix (SLAAC) und prüft per DAD, ob sie frei ist.',
  facts: [['Schicht', '3'], ['Protokoll', 'ICMPv6 (Next Header 58)'], ['RS / RA', 'Typ 133 / 134'], ['NS / NA', 'Typ 135 / 136'], ['Adresse', '128 Bit, Präfix meist /64'], ['Standard', 'RFC 4861, 4862']],
  exam: ['Profi', 'AP1'],
  nodes: ['pc', 'sw', 'r'], sub: { pc: 'fe80::21a:2bff:fe3c:4d10', r: '2001:db8:1::1' },
  cmds: [['Windows', 'ipconfig · netsh interface ipv6 show neighbors', ''], ['Router-CLI', 'ipv6 unicast-routing · show ipv6 neighbors', 'Ohne unicast-routing kein RA'], ['Linux', 'ip -6 addr · ip -6 neigh', '']],
  traps: ['Kein Broadcast bei IPv6: Multicast (ff02::1 alle Knoten, ff02::2 alle Router).', 'Link-Local fe80::/10 hat jedes Interface automatisch.', 'EUI-64: MAC in der Mitte teilen, fffe einfügen, 7. Bit kippen.', 'Router brauchen ipv6 unicast-routing, sonst senden sie keine RAs.'],
  phases: ['Router finden', 'Adresse prüfen', 'Nachbar finden'],
  packets: [
    P('pc', 'r', 'ICMPv6', 'Router Solicitation from 00:1a:2b:3c:4d:10', [E(MAC.pc, '33:33:00:00:00:02', '0x86DD (IPv6)'), IP6('fe80::21a:2bff:fe3c:4d10', 'ff02::2', '58 (ICMPv6)', { note: { dst: 'ff02::2: Multicast an alle Router im Link.' } }),
      ndp(133, [['Source Link-Layer Address', MAC.pc, 'MAC-Adresse des Fragenden.']],
        [['Reserviert', zeros(4)], [1, [1, 1, ...mac(MAC.pc)]]], 'Router Solicitation')],
      { kind: 'arp', phase: 'Router finden', note: 'Der Host startet nur mit seiner Link-Local-Adresse und fragt alle Router nach dem Präfix.' }),
    P('r', 'pc', 'ICMPv6', 'Router Advertisement prefix 2001:db8:1::/64', [E(MAC.r, '33:33:00:00:00:01', '0x86DD (IPv6)'), IP6('fe80::1', 'ff02::1', '58 (ICMPv6)', { note: { dst: 'ff02::1: an alle Knoten.' } }),
      ndp(134, [['Flags M / O', '0 / 0', 'M signalisiert DHCPv6-Adressvergabe, O weitere Konfiguration über DHCPv6.'],
        ['Router Lifetime', '1800 s', 'Gültigkeitsdauer als Standardrouter.'],
        ['Präfixoption', '2001:db8:1::/64 · L=1, A=1', 'L kennzeichnet das Präfix als on-link. A erlaubt die autonome Adressbildung.', false, true]],
        [['Cur Hop Limit', [64]], [1, [0]], [2, u16(1800)], ['Reachable Time / Retrans Timer', zeros(8)],
          [3, [3, 4, 64, 0xc0, ...u32(86400), ...u32(43200), ...zeros(4), ...ip6('2001:db8:1::')]]], 'Router Advertisement')],
      { kind: 'reply', phase: 'Router finden', note: 'Das RA liefert Präfix und Gateway (die Link-Local des Routers). Der Host bildet 2001:db8:1::21a:2bff:fe3c:4d10 per EUI-64.' }),
    P('pc', ['sw', 'r'], 'ICMPv6', 'Neighbor Solicitation (DAD) for 2001:db8:1::21a:2bff:fe3c:4d10', [E(MAC.pc, '33:33:ff:3c:4d:10', '0x86DD (IPv6)'), IP6('::', 'ff02::1:ff3c:4d10', '58 (ICMPv6)', { note: { src: 'Für DAD prüft der Host die vorläufige Adresse mit der unbestimmten Quelladresse ::.', dst: 'Solicited-Node-Multicast: nur wer auf …3c:4d10 endet, hört zu.' } }),
      ns(true)],
      { kind: 'arp', phase: 'Adresse prüfen', note: 'Vor der Nutzung prüft der Host per DAD, ob die Adresse frei ist. Kommt keine Antwort, gehört sie ihm.' }),
    P('pc', 'r', 'ICMPv6', 'Neighbor Solicitation for fe80::1', [E(MAC.pc, '33:33:ff:00:00:01', '0x86DD (IPv6)'), IP6('2001:db8:1::21a:2bff:fe3c:4d10', 'ff02::1:ff00:1', '58 (ICMPv6)'),
      ns(false)],
      { kind: 'arp', phase: 'Nachbar finden', note: 'Wie ARP, nur per Multicast statt Broadcast: Der Host sucht die MAC seines Gateways.' }),
    P('r', 'pc', 'ICMPv6', 'Neighbor Advertisement fe80::1 is at 00:1d:a1:00:00:01', [E(MAC.r, MAC.pc, '0x86DD (IPv6)'), IP6('fe80::1', '2001:db8:1::21a:2bff:fe3c:4d10', '58 (ICMPv6)'),
      ndp(136, [['Flags', 'Router, Solicited, Override', 'Antwort des Routers auf eine konkrete Anfrage.'],
        ['Target Address', 'fe80::1'], ['Target Link-Layer Address', MAC.r, 'Diese MAC übernimmt der Host in den Neighbor Cache.', false, true]],
        [[1, [0xe0, 0, 0, 0]], [2, ip6('fe80::1')], [3, [2, 1, ...mac(MAC.r)]]], 'Neighbor Advertisement')],
      { kind: 'reply', phase: 'Nachbar finden', note: 'Der Router antwortet per Unicast. Der Eintrag landet im Neighbor Cache.' }),
  ] },

/* ------------------------------ 802.1Q ------------------------------ */
{ id: 'dot1q', name: '802.1Q', full: 'VLAN-Tagging auf Trunks', cat: 'Grundlagen L2/L3', lesson: 'trunks', captureOnLink: true,
  desc: 'Ein Trunk trägt mehrere VLANs über ein Kabel. Damit der andere Switch weiß, zu welchem VLAN ein Frame gehört, fügt der Switch einen 4-Byte-Tag mit der VLAN-ID ein. Die PCs an den Access-Ports in dieser Übung empfangen ungetaggte Frames. Ein VLAN-fähiges Telefon kann selbst taggen.',
  facts: [['Schicht', '2'], ['Tag', '4 Byte, TPID 0x8100'], ['VLAN-ID', '12 Bit: 1 bis 4094'], ['Native VLAN', 'ungetaggt (Standard VLAN 1)'], ['Priorität', '3 Bit PCP (QoS)'], ['Standard', 'IEEE 802.1Q']],
  exam: ['Profi', 'AP2'],
  nodes: ['pc', 'sw', 'sw2', 'pc2'],
  extra: { sw2: { kind: 'switch', pos: [1.6, 1.2], label: 'SW2', ports: 4 }, pc2: { kind: 'pc', pos: [6.4, 1.2], label: 'Verkauf 2', sub: '10.10.0.12' } },
  links: [['pc', 'sw'], ['sw', 'sw2', { kind: 'trunk', lb: 'Trunk' }], ['sw2', 'pc2']],
  lab: { pc: 'Verkauf 1' }, sub: { pc: '10.10.0.11 · VLAN 10' },
  cmds: [['Router-CLI', 'switchport mode trunk', 'Port als Trunk'], ['Router-CLI', 'switchport trunk allowed vlan 10,20', 'Nur diese VLANs'], ['Router-CLI', 'show interfaces trunk', 'Trunks prüfen']],
  traps: ['Die PC-Ports senden hier ungetaggt. Ein Voice-VLAN kann am selben Port getaggt laufen.', 'Native VLAN muss auf beiden Seiten gleich sein, sonst „native VLAN mismatch“.', 'ISL ist ein veraltetes herstellereigenes Verfahren. Heute: 802.1Q.', 'VLAN 1 und 1002 bis 1005 lassen sich nicht löschen.'],
  phases: ['Access', 'Trunk', 'Access'],
  packets: [
    P('pc', 'sw', 'Ethernet', 'Frame ohne Tag an Access-Port Fa0/1 (VLAN 10)', [E(MAC.pc, MAC.pc2), ...vlanPing()],
      { kind: 'frame', phase: 'Access', note: 'Der PC weiß nichts von VLANs. Er schickt einen normalen Frame. Der Switch ordnet ihn über den Port VLAN 10 zu.' }),
    P('sw', 'sw2', '802.1Q', 'VLAN 10 tagged frame über den Trunk', [{ n: 'Ethernet II', b: 12, c: 'l2', s: `${MAC.pc} → ${MAC.pc2}`, enc: { t: 'macs', src: MAC.pc, dst: MAC.pc2 }, f: [['Ziel-MAC', MAC.pc2, 'Unverändert.', true], ['Quell-MAC', MAC.pc, 'Unverändert.', true]] },
      { n: '802.1Q-Tag', b: 4, c: 'tag', s: 'VLAN 10', enc: { t: 'vlan', vid: 10 }, f: [['TPID', '0x8100', 'Steht dort, wo sonst der EtherType steht: „Achtung, hier kommt ein Tag“.', false, true], ['TCI', 'PCP 0 · DEI 0 · VID 10', 'Bit 15–13: Priorität (3 Bit), Bit 12: Drop Eligible (1 Bit), Bit 11–0: VLAN-ID (12 Bit).', false, true]] },
      { n: 'EtherType', b: 2, c: 'l2', s: 'IPv4', enc: { t: 'etype', type: '0x0800' }, f: [['EtherType', '0x0800 (IPv4)', 'Der ursprüngliche Typ folgt nach dem Tag.']] }, ...vlanPing()],
      { kind: 'arp', phase: 'Trunk', note: 'Auf dem Trunk fügt SW1 den Tag mit VLAN 10 ein. Ohne Padding/FCS wächst er um 4 Byte. Jeder Ausgang berechnet die FCS für seinen Frame neu.' }),
    P('sw2', 'pc2', 'Ethernet', 'Tag entfernt, Frame an Access-Port (VLAN 10)', [E(MAC.pc, MAC.pc2), ...vlanPing()],
      { kind: 'frame', phase: 'Access', note: 'SW2 liest VLAN 10, entfernt den Tag und gibt den Frame nur an Ports in VLAN 10 aus.' }),
  ] },

/* ------------------------------ STP ------------------------------ */
{ id: 'stp', name: 'STP', full: 'Spanning Tree Protocol (BPDU)', cat: 'Grundlagen L2/L3', lesson: 'stp', captureOnLink: true,
  desc: 'Redundante Switch-Verbindungen bilden Schleifen, in denen Broadcasts endlos kreisen. STP wählt eine Root Bridge und blockiert genug Ports, damit ein schleifenfreier Baum bleibt. Dazu tauschen Switches BPDUs aus.',
  facts: [['Schicht', '2'], ['Ziel-MAC', '01:80:c2:00:00:00'], ['Hello', 'alle 2 s'], ['Max Age / Forward Delay', '20 s / 15 s'], ['Root-Wahl', 'niedrigste Bridge-ID'], ['Standard', 'IEEE 802.1D, 802.1w (RSTP)']],
  exam: ['Profi', 'AP2'],
  nodes: ['sw', 'sw2', 'sw3'],
  extra: { sw2: { kind: 'switch', pos: [4.4, -2.6], label: 'SW2', ports: 3 }, sw3: { kind: 'switch', pos: [4.4, 4.4], label: 'SW3', ports: 3 } },
  links: [['sw', 'sw2'], ['sw', 'sw3'], ['sw2', 'sw3']],
  lab: { sw: 'SW1 (Root)' }, sub: { sw: 'Prio 4096', sw2: 'Prio 32768', sw3: 'Prio 32768' },
  cmds: [['Router-CLI', 'show spanning-tree', 'Root, Rollen, Kosten'], ['Router-CLI', 'spanning-tree vlan 1 root primary', 'Switch zur Root machen'], ['Router-CLI', 'spanning-tree portfast', 'Access-Port sofort aktiv']],
  traps: ['Bridge-ID = Priorität (Vielfache von 4096) + VLAN + MAC.', 'Gleiche Priorität: niedrigste MAC gewinnt.', 'Kosten: 10 Mbit 100, 100 Mbit 19, 1 Gbit 4, 10 Gbit 2.', 'Root Bridge: alle Ports Designated.'],
  phases: ['Root sendet', 'Portwahl'],
  packets: [
    ...['sw2', 'sw3'].map((to, i) => P('sw', to, 'RSTP', `Root SW1, Kosten 0, Port ${i + 1}`, rstp('sw', i + 1),
      { kind: 'arp', phase: 'Root sendet', note: 'SW1 kündigt sich auf diesem Link als Root Bridge an.' })),
    P('sw2', 'sw3', 'RSTP', 'Root SW1, Kosten 4, Sender SW2', rstp('sw2', 2),
      { phase: 'Portwahl', links: { 'sw2-sw3': 'blocked' }, note: 'SW2 und SW3 haben dieselben Root-Pfadkosten. Die kleinere Bridge-ID macht SW2 hier zum Designated Switch. SW3 hält seinen Port zu SW2 als Alternate im Zustand Discarding.' }),
  ] },

/* ------------------------------ CDP / LLDP ------------------------------ */
{ id: 'lldp', name: 'CDP · LLDP', full: 'Nachbarerkennung auf Schicht 2', cat: 'Grundlagen L2/L3', lesson: 'cdp-lldp', capture: 'SW1 ↔ R1',
  desc: 'Geräte stellen sich ihren direkten Nachbarn vor: Name, Modell, Port, IP. CDP ist herstellereigen und dort meist standardmäßig an, LLDP ist der offene Standard und muss oft erst eingeschaltet werden.',
  facts: [['Schicht', '2'], ['CDP', 'alle 60 s, Holdtime 180 s'], ['LLDP', 'alle 30 s, Holdtime 120 s'], ['CDP-MAC', '01:00:0c:cc:cc:cc'], ['LLDP-MAC', '01:80:c2:00:00:0e'], ['Standard', 'herstellereigen / IEEE 802.1AB']],
  exam: ['Profi'],
  nodes: ['sw', 'r'], lab: { sw: 'SW1 (Access)', r: 'R1 (Branch)' },
  cmds: [['Router-CLI', 'show cdp neighbors detail', 'Nachbarn mit IP'], ['Router-CLI', 'lldp run', 'LLDP global einschalten'], ['Router-CLI', 'show lldp neighbors', '']],
  traps: ['Nur direkte Nachbarn, keine Weiterleitung.', 'Sicherheit: CDP verrät Modell und Software-Version, an Ports zu Fremden abschalten (no cdp enable).', 'LLDP: lldp transmit / lldp receive pro Interface.'],
  phases: ['CDP', 'LLDP'],
  packets: [
    P('r', 'sw', 'CDP', 'Device ID: R1  Port ID: GigabitEthernet0/0/0', cdpLayers(),
      { kind: 'arp', phase: 'CDP', note: 'Der Router stellt sich per CDP vor. SW1 trägt ihn in show cdp neighbors ein.' }),
    P('sw', 'r', 'LLDP', 'System = SW1  Port = Gi0/1  TTL = 120', [E(MAC.sw, '01:80:c2:00:00:0e', '0x88cc (LLDP)'), lldp()],
      { kind: 'arp', phase: 'LLDP', note: 'Dasselbe herstellerneutral: LLDP besteht aus TLVs (Typ, Länge, Wert). Nützlich mit IP-Telefonen und Fremdgeräten.' }),
  ] },

/* ------------------------------ DHCP ------------------------------ */
{ id: 'dhcp', name: 'DHCP', full: 'Dynamic Host Configuration Protocol', cat: 'Adressen & Dienste', lesson: 'dhcp',
  desc: 'DHCP verteilt IP-Adresse, Maske, Gateway und DNS-Server automatisch. Vier Nachrichten: Discover, Offer, Request, Ack (DORA). Danach gilt die Adresse für die Lease-Zeit.',
  facts: [['Schicht', '7'], ['Transport', 'UDP'], ['Ports', 'Server 67, Client 68'], ['Ablauf', 'D-O-R-A'], ['Verlängerung', 'nach 50 % der Lease'], ['Standard', 'RFC 2131']],
  exam: ['Profi', 'AP1', 'AP2'],
  nodes: ['pc', 'sw', 'lsrv', 'r'], lab: { lsrv: 'DHCP-Server', pc: 'Neuer PC' }, sub: { pc: '0.0.0.0' },
  cmds: [['Windows', 'ipconfig /release · /renew', 'Neue Adresse holen'], ['Router-CLI', 'ip helper-address 192.168.1.5', 'DHCP-Relay über Router'], ['Router-CLI', 'show ip dhcp binding', 'Vergebene Adressen']],
  traps: ['169.254.x.x (APIPA) heißt: kein DHCP-Server erreichbar.', 'Discover geht an 255.255.255.255, Router leiten das nicht weiter: ip helper-address.', 'DHCP-Snooping schützt vor fremden DHCP-Servern.'],
  phases: ['Discover', 'Offer', 'Request', 'Ack'],
  packets: [
    P('pc', ['sw', 'lsrv', 'r'], 'DHCP', 'DHCP Discover - Transaction ID 0x3903f326', [E(MAC.pc, MAC.bc), IP('0.0.0.0', '255.255.255.255', 17, { df: false, note: { src: '0.0.0.0: Der Client hat noch keine Adresse.', dst: 'Broadcast: Er kennt den Server nicht.' } }), UDP(68, 67, { note: 'Port 67: DHCP-Server.' }),
      dhcpMessage(1)],
      { kind: 'bcast', phase: 'Discover', note: 'Der PC hat keine IP. Er ruft per Broadcast: „Gibt es hier einen DHCP-Server?“' }),
    P('lsrv', 'pc', 'DHCP', 'DHCP Offer - 192.168.1.10', [E(MAC.lsrv, MAC.pc), IP('192.168.1.5', '192.168.1.10', 17, { df: false }), UDP(67, 68, { note: 'Port 68: DHCP-Client.' }),
      dhcpMessage(2)],
      { kind: 'reply', phase: 'Offer', note: 'Der Server reserviert eine freie Adresse aus dem Pool und bietet sie an.' }),
    P('pc', ['sw', 'lsrv', 'r'], 'DHCP', 'DHCP Request - 192.168.1.10', [E(MAC.pc, MAC.bc), IP('0.0.0.0', '255.255.255.255', 17, { id: 0x4026, df: false }), UDP(68, 67),
      dhcpMessage(3)],
      { kind: 'bcast', phase: 'Request', note: 'Immer noch Broadcast: So hören alle Server, wessen Angebot angenommen wurde.' }),
    P('lsrv', 'pc', 'DHCP', 'DHCP ACK - 192.168.1.10', [E(MAC.lsrv, MAC.pc), IP('192.168.1.5', '192.168.1.10', 17, { id: 0x4026, df: false }), UDP(67, 68),
      dhcpMessage(5)],
      { kind: 'reply', phase: 'Ack', sub: { pc: '192.168.1.10' }, note: 'Fertig: Der PC hat IP, Maske, Gateway und DNS. Davor prüft er oft per ARP, ob die Adresse wirklich frei ist.' }),
  ] },

/* ------------------------------ DNS ------------------------------ */
{ id: 'dns', name: 'DNS', full: 'Domain Name System', cat: 'Adressen & Dienste', lesson: 'dns',
  desc: 'DNS übersetzt Namen wie www.example.com in IP-Adressen. Der Client fragt seinen Resolver, der fragt bei Bedarf Root-, TLD- und autoritative Server und merkt sich das Ergebnis für die TTL.',
  facts: [['Schicht', '7'], ['Transport', 'UDP (TCP für große Antworten, Zonentransfer)'], ['Port', '53'], ['Records', 'A, AAAA, CNAME, MX, NS, PTR, TXT'], ['Cache', 'je nach TTL'], ['Standard', 'RFC 1034, 1035']],
  exam: ['Profi', 'AP1', 'AP2'],
  nodes: ['pc', 'sw', 'r', 'inet', 'dns'],
  cmds: [['Windows', 'nslookup www.example.com', 'Namen auflösen'], ['Windows', 'ipconfig /displaydns · /flushdns', 'Cache zeigen, leeren'], ['Router-CLI', 'ip name-server 8.8.8.8 · ip domain-lookup', '']],
  traps: ['A = IPv4, AAAA = IPv6, MX = Mailserver, PTR = Rückwärtssuche.', 'DNS nutzt UDP 53 und TCP 53.', '„Webseite nicht erreichbar, IP geht“: typisch DNS-Problem.', 'Router-CLI: no ip domain-lookup verhindert lange Wartezeit bei Tippfehlern.'],
  phases: ['Anfrage', 'Antwort'],
  packets: [
    P('pc', 'dns', 'DNS', 'Standard query 0x6a1e A www.example.com', [E(MAC.pc, MAC.r), IP('192.168.1.10', '8.8.8.8', 17), UDP(52311, 53, { note: 'Port 53: DNS.' }),
      dnsMessage(false, false)],
      { phase: 'Anfrage', note: 'Der Browser braucht die IP von www.example.com. Der Client fragt seinen DNS-Resolver (aus DHCP).' }),
    P('dns', 'pc', 'DNS', 'Standard query response 0x6a1e A www.example.com A 203.0.113.10', [E(MAC.r, MAC.pc), IP('8.8.8.8', '192.168.1.10', 17, { ttl: 117 }), UDP(53, 52311),
      dnsMessage(false, true)],
      { kind: 'reply', phase: 'Antwort', note: 'Der Resolver antwortet (aus dem Cache oder nach eigener Suche). Jetzt kann der Browser die TCP-Verbindung zu 203.0.113.10 öffnen.' }),
    P('pc', 'dns', 'DNS', 'Standard query 0x9b02 MX example.com', [E(MAC.pc, MAC.r), IP('192.168.1.10', '8.8.8.8', 17), UDP(60122, 53),
      dnsMessage(true, false)],
      { phase: 'Anfrage', note: 'Ein Mailserver fragt so nach dem MX-Record, bevor er eine E-Mail zustellt.' }),
    P('dns', 'pc', 'DNS', 'Standard query response 0x9b02 MX 10 mail.example.com', [E(MAC.r, MAC.pc), IP('8.8.8.8', '192.168.1.10', 17, { ttl: 117 }), UDP(53, 60122),
      dnsMessage(true, true)],
      { kind: 'reply', phase: 'Antwort', note: 'MX zeigt auf einen Namen, nie direkt auf eine IP.' }),
  ] },

/* ------------------------------ NAT ------------------------------ */
{ id: 'nat', name: 'NAT · PAT', full: 'Network Address Translation', cat: 'Adressen & Dienste', lesson: 'nat',
  desc: 'Private Adressen (RFC 1918) sind im Internet nicht routbar. Der Router tauscht beim Verlassen des LAN die Quell-IP gegen seine öffentliche Adresse. Bei PAT unterscheidet er die Verbindungen am Port.',
  facts: [['Schicht', '3 (PAT auch 4)'], ['Privat', '10/8, 172.16/12, 192.168/16'], ['inside local', '192.168.1.10'], ['inside global', '203.0.113.2'], ['PAT', 'viele Hosts, eine IP (Overload)'], ['Standard', 'RFC 3022']],
  exam: ['Profi', 'AP1', 'AP2'],
  nodes: ['pc', 'sw', 'r', 'inet', 'web'], lab: { r: 'R1 (NAT)' }, sub: { r: 'außen 203.0.113.2' },
  cmds: [['Router-CLI', 'ip nat inside source list 1 interface g0/1 overload', 'PAT'], ['Router-CLI', 'ip nat inside · ip nat outside', 'Seiten festlegen'], ['Router-CLI', 'show ip nat translations', 'Tabelle prüfen']],
  traps: ['inside local = private IP des Hosts, inside global = öffentliche IP nach NAT.', 'overload = PAT.', 'Statisches NAT (1:1) für Server, die von außen erreichbar sein müssen.', 'Vergessene ip nat inside/outside sind der häufigste Fehler.'],
  phases: ['Innen', 'Übersetzt', 'Zurück'],
  packets: [
    P('pc', 'r', 'TCP', '51000 → 443 [SYN] vor NAT', [E(MAC.pc, MAC.r), IP('192.168.1.10', '203.0.113.10', 6, { note: { src: 'inside local: private Adresse.' } }), TCP(51000, 443, 'SYN', 0, '–')],
      { phase: 'Innen', note: 'Im LAN trägt das Paket die private Quell-IP des Clients.' }),
    P('r', 'web', 'TCP', '1024 → 443 [SYN] nach NAT', [E(MAC.r, '00:aa:bb:00:00:01'), IP('203.0.113.2', '203.0.113.10', 6, { ttl: 63, note: { src: 'inside global: öffentliche Adresse des Routers. Ausgetauscht!' } }), TCP(1024, 443, 'SYN', 0, '–', { note: 'PAT hat auch den Quellport getauscht (51000 → 1024), um die Verbindung zuzuordnen.' })],
      { phase: 'Übersetzt', capture: 'WAN-Anschluss von R1', note: 'R1 tauscht Quell-IP und Quellport und merkt sich die Zuordnung in der NAT-Tabelle.' }),
    P('web', 'r', 'TCP', '443 → 1024 [SYN, ACK]', [E('00:aa:bb:00:00:01', MAC.r), IP('203.0.113.10', '203.0.113.2', 6, { note: { dst: 'Der Server kennt nur die öffentliche Adresse.' } }), TCP(443, 1024, 'SYN, ACK', 0, 1, { server: true })],
      { kind: 'reply', phase: 'Zurück', capture: 'WAN-Anschluss von R1', note: 'Der Server antwortet an die öffentliche Adresse und Port 1024.' }),
    P('r', 'pc', 'TCP', '443 → 51000 [SYN, ACK] zurückübersetzt', [E(MAC.r, MAC.pc), IP('203.0.113.10', '192.168.1.10', 6, { ttl: 63, note: { dst: 'Zurückübersetzt auf die private Adresse.' } }), TCP(443, 51000, 'SYN, ACK', 0, 1, { server: true })],
      { kind: 'reply', phase: 'Zurück', note: 'R1 schlägt Port 1024 in der Tabelle nach und schickt das Paket an 192.168.1.10:51000.' }),
  ] },

/* ------------------------------ NTP ------------------------------ */
{ id: 'ntp', name: 'NTP', full: 'Network Time Protocol', cat: 'Adressen & Dienste', lesson: 'ntp-snmp', capture: 'R1 ↔ SW1',
  desc: 'NTP hält die Uhren aller Geräte synchron. Ohne gleiche Zeit passen Logs nicht zusammen, Zertifikate und Kerberos scheitern. Stratum gibt den Abstand zur Referenzuhr an.',
  facts: [['Schicht', '7'], ['Transport', 'UDP'], ['Port', '123'], ['Stratum', '0 Atomuhr/GPS, 1 direkt daran, max. 15'], ['Modi', '3 Client, 4 Server'], ['Standard', 'RFC 5905']],
  exam: ['Profi', 'AP2'],
  nodes: ['r', 'sw', 'lsrv'], lab: { lsrv: 'NTP-Server' }, sub: { lsrv: '192.168.1.5 · Stratum 2' },
  cmds: [['Router-CLI', 'ntp server 192.168.1.5', 'Zeitquelle'], ['Router-CLI', 'show ntp associations · show ntp status', ''], ['Windows', 'w32tm /query /status', '']],
  traps: ['Stratum 16 = nicht synchronisiert.', 'ntp master macht einen Router selbst zur Quelle.', 'Für Logs zusätzlich service timestamps log datetime msec.'],
  phases: ['Anfrage', 'Antwort'],
  packets: [
    P('r', 'lsrv', 'NTP', 'NTP Version 4, client', [E(MAC.r, MAC.lsrv), IP('192.168.1.1', '192.168.1.5', 17), UDP(53123, 123, { note: 'Port 123 des Zeitservers.' }),
      ntpMessage(false)],
      { phase: 'Anfrage', note: 'R1 fragt seinen NTP-Server nach der Zeit und notiert die Sendezeit.' }),
    P('lsrv', 'r', 'NTP', 'NTP Version 4, server', [E(MAC.lsrv, MAC.r), IP('192.168.1.5', '192.168.1.1', 17), UDP(123, 53123),
      ntpMessage(true)],
      { kind: 'reply', phase: 'Antwort', note: 'Aus vier Zeitstempeln rechnet R1 die Netzlaufzeit heraus und stellt seine Uhr behutsam nach.' }),
  ] },

/* ------------------------------ TCP ------------------------------ */
{ id: 'tcp', name: 'TCP', full: 'Transmission Control Protocol', cat: 'Transport & Web', lesson: 'tcp-udp',
  desc: 'TCP liefert zuverlässig: Verbindung per 3-Wege-Handshake, nummerierte Bytes, Bestätigungen, erneutes Senden und Flusskontrolle. UDP spart sich das alles und hat dafür weniger Overhead und Verzögerung.',
  facts: [['Schicht', '4'], ['Header', '20 Byte (UDP: 8)'], ['Aufbau', 'SYN, SYN-ACK, ACK'], ['Abbau', 'FIN, ACK, FIN, ACK'], ['Verbindungslos?', 'nein (UDP: ja)'], ['Standard', 'RFC 9293']],
  exam: ['Profi', 'AP1', 'AP2'],
  nodes: ['pc', 'sw', 'r', 'inet', 'web'],
  cmds: [['Windows', 'netstat -an', 'Offene Verbindungen'], ['Linux', 'ss -tan', ''], ['Windows', 'Test-NetConnection web -Port 80', 'Port erreichbar?']],
  traps: ['TCP: Web, Mail, SSH, FTP. UDP: DNS, DHCP, TFTP, SNMP, Syslog, VoIP.', 'Windowing: größeres Fenster = mehr Daten ohne ACK.', 'Ports 0 bis 1023 well-known, 49152 bis 65535 dynamisch.', 'RST = Verbindung hart abgebrochen (z. B. Port geschlossen).'],
  phases: ['Handshake', 'Daten', 'Abbau'],
  packets: [
    P('pc', 'web', 'TCP', '52344 → 80 [SYN] Seq=0', [E(MAC.pc, MAC.r), IP('192.168.1.10', '203.0.113.10', 6), TCP(52344, 80, 'SYN', 0, '–', { note: 'SYN: „Ich möchte eine Verbindung, meine Startnummer ist …“' })],
      { kind: 'arp', phase: 'Handshake', note: 'Schritt 1: Der Client schlägt eine Verbindung vor. Wireshark zeigt relative Nummern ab 0.' }),
    P('web', 'pc', 'TCP', '80 → 52344 [SYN, ACK] Seq=0 Ack=1', [E(MAC.r, MAC.pc), IP('203.0.113.10', '192.168.1.10', 6, { ttl: 52 }), TCP(80, 52344, 'SYN, ACK', 0, 1, { server: true, note: 'Der Server bestätigt den SYN und schickt seine eigene Startnummer.' })],
      { kind: 'arp', phase: 'Handshake', note: 'Schritt 2: Der Server sagt ja und schickt seinen eigenen SYN mit.' }),
    P('pc', 'web', 'TCP', '52344 → 80 [ACK] Seq=1 Ack=1', [E(MAC.pc, MAC.r), IP('192.168.1.10', '203.0.113.10', 6), TCP(52344, 80, 'ACK', 1, 1)],
      { kind: 'arp', phase: 'Handshake', note: 'Schritt 3: Der Client bestätigt. Die Verbindung steht (ESTABLISHED).' }),
    P('pc', 'web', 'TCP', '52344 → 80 [PSH, ACK] Seq=1 Ack=1 Len=420', [E(MAC.pc, MAC.r), IP('192.168.1.10', '203.0.113.10', 6), TCP(52344, 80, 'PSH, ACK', 1, 1), A('Daten', 420, [['Nutzdaten', '420 Byte', 'Zum Beispiel eine HTTP-Anfrage.']])],
      { phase: 'Daten', note: 'Jetzt fließen Daten. Die Sequenznummer zählt die Bytes.' }),
    P('web', 'pc', 'TCP', '80 → 52344 [ACK] Seq=1 Ack=421', [E(MAC.r, MAC.pc), IP('203.0.113.10', '192.168.1.10', 6, { ttl: 52 }), TCP(80, 52344, 'ACK', 1, 421, { server: true, note: 'Ack 421: alle 420 Byte angekommen, schick das 421. als Nächstes.' })],
      { kind: 'reply', phase: 'Daten', note: 'Der Server bestätigt die 420 Byte. Fehlt ein ACK, sendet der Client nach einem Timeout erneut.' }),
    P('pc', 'web', 'TCP', '52344 → 80 [FIN, ACK] Seq=421 Ack=1', [E(MAC.pc, MAC.r), IP('192.168.1.10', '203.0.113.10', 6), TCP(52344, 80, 'FIN, ACK', 421, 1)],
      { kind: 'bcast', phase: 'Abbau', note: 'Der Client ist fertig: FIN. Die Gegenseite bestätigt und schickt ihr eigenes FIN (4-Wege-Abbau).' }),
  ] },

/* ------------------------------ HTTP ------------------------------ */
{ id: 'http', name: 'HTTP', full: 'Hypertext Transfer Protocol', cat: 'Transport & Web', lesson: 'tcp-udp',
  desc: 'HTTP ist das Protokoll des Webs: Der Client fragt eine Ressource an, der Server antwortet mit Statuscode, Headern und Inhalt. HTTP/1.1 ist lesbarer Text, darum gehört es heute immer in TLS (HTTPS).',
  facts: [['Schicht', '7'], ['Transport', 'TCP'], ['Port', '80 (HTTPS 443)'], ['Methoden', 'GET, POST, PUT, DELETE, HEAD'], ['Status', '2xx ok, 3xx umgeleitet, 4xx Clientfehler, 5xx Serverfehler'], ['Standard', 'RFC 9110, 9112']],
  exam: ['Profi', 'AP1', 'AP2'],
  nodes: ['pc', 'sw', 'r', 'inet', 'web', 'dns'],
  cmds: [['Linux', 'curl -I http://www.example.com', 'Nur die Header'], ['Windows', 'Invoke-WebRequest', ''], ['Browser', 'F12 → Netzwerk', 'Alle Anfragen sehen']],
  traps: ['404 = nicht gefunden, 403 = verboten, 500 = Serverfehler, 301 = dauerhaft umgezogen.', 'HTTP ist zustandslos: Cookies merken sich die Sitzung.', 'REST-APIs (Netzwerk-Automatisierung) nutzen dieselben Methoden mit JSON.'],
  phases: ['DNS', 'TCP', 'Anfrage', 'Antwort'],
  packets: [
    P('pc', 'dns', 'DNS', 'Standard query A www.example.com', [E(MAC.pc, MAC.r), IP('192.168.1.10', '8.8.8.8', 17), UDP(52311, 53), dnsMessage(false, false)], { phase: 'DNS', note: 'Bevor HTTP beginnt, braucht der Browser die IP.' }),
    P('dns', 'pc', 'DNS', 'Standard query response A 203.0.113.10', [E(MAC.r, MAC.pc), IP('8.8.8.8', '192.168.1.10', 17), UDP(53, 52311), dnsMessage(false, true)], { kind: 'reply', phase: 'DNS', note: 'Die Antwort: 203.0.113.10.' }),
    P('pc', 'web', 'TCP', '52344 → 80 [SYN]', [E(MAC.pc, MAC.r), IP('192.168.1.10', '203.0.113.10', 6), TCP(52344, 80, 'SYN', 0, '–')],
      { phase: 'TCP', note: 'Der Client eröffnet die TCP-Verbindung zu Port 80.' }),
    P('web', 'pc', 'TCP', '80 → 52344 [SYN, ACK]', [E(MAC.r, MAC.pc), IP('203.0.113.10', '192.168.1.10', 6, { ttl: 52 }), TCP(80, 52344, 'SYN, ACK', 0, 1, { server: true })],
      { phase: 'TCP', kind: 'reply', note: 'Der Server bestätigt den ersten SYN und sendet seine Startnummer.' }),
    P('pc', 'web', 'TCP', '52344 → 80 [ACK]', [E(MAC.pc, MAC.r), IP('192.168.1.10', '203.0.113.10', 6), TCP(52344, 80, 'ACK', 1, 1)],
      { phase: 'TCP', note: 'Der Client bestätigt den SYN des Servers.' }),
    P('pc', 'web', 'HTTP', 'GET / HTTP/1.1', [E(MAC.pc, MAC.r), IP('192.168.1.10', '203.0.113.10', 6), TCP(52344, 80, 'PSH, ACK', 1, 1), httpRequest],
      { phase: 'Anfrage', note: 'Der Host-Header nennt die gewünschte Website. Die Leerzeile beendet den Request.' }),
    P('web', 'pc', 'HTTP', 'HTTP/1.1 200 OK (text/html)', [E(MAC.r, MAC.pc), IP('203.0.113.10', '192.168.1.10', 6, { ttl: 52 }), TCP(80, 52344, 'PSH, ACK', 1, 1 + httpRequest.b, { server: true }), httpResponse],
      { kind: 'reply', phase: 'Antwort', note: 'Der Server bestätigt alle Anfragebytes und liefert eine kurze HTML-Seite.' }),
  ] },

/* ------------------------------ TLS ------------------------------ */
{ id: 'tls', name: 'HTTPS · TLS', full: 'Transport Layer Security 1.3', cat: 'Transport & Web', lesson: 'sec-basics',
  desc: 'TLS verschlüsselt eine TCP-Verbindung und prüft per Zertifikat, dass der Server echt ist. Bei TLS 1.3 reicht ein Hin und Her, danach ist alles verschlüsselt, auch die HTTP-Header.',
  facts: [['Schicht', 'zwischen 4 und 7'], ['Transport', 'TCP'], ['Port', '443 (HTTPS)'], ['Handshake', '1 RTT (TLS 1.3)'], ['Schlüssel', 'ECDHE + AES-GCM / ChaCha20'], ['Standard', 'RFC 8446']],
  exam: ['Profi', 'AP1', 'AP2'],
  nodes: ['pc', 'sw', 'r', 'inet', 'web'],
  cmds: [['Linux', 'openssl s_client -connect www.example.com:443', 'Zertifikat ansehen'], ['Browser', 'Schloss-Symbol → Zertifikat', ''], ['Router-CLI', 'ip http secure-server', 'HTTPS statt HTTP für die GUI']],
  traps: ['Symmetrisch verschlüsselt (schnell), Schlüssel asymmetrisch ausgehandelt.', 'Zertifikat: öffentlicher Schlüssel, von einer CA signiert.', 'SNI im ClientHello zeigt den Servernamen (noch unverschlüsselt).', 'SSL 3.0, TLS 1.0 und 1.1 sind veraltet.'],
  phases: ['Hello', 'Server', 'Fertig', 'Daten'],
  packets: [
    P('pc', 'web', 'TLSv1.3', 'Client Hello (SNI=www.example.com)', [E(MAC.pc, MAC.r), IP('192.168.1.10', '203.0.113.10', 6), TCP(52350, 443, 'PSH, ACK', 1, 1),
      A('TLS', 517, [['Typ', 'Handshake: Client Hello', 'Der Client eröffnet.', false, true], ['Versionen', 'TLS 1.3, 1.2', 'Was der Client kann.'], ['Cipher Suites', 'TLS_AES_128_GCM_SHA256, …', 'Mögliche Verschlüsselungen.'], ['SNI', 'www.example.com', 'Welche Webseite gemeint ist. Noch lesbar.', false, true], ['Key Share', 'x25519 (32 Byte)', 'Halber Diffie-Hellman-Schlüssel, damit spart TLS 1.3 eine Runde.', true]], 'Hello')],
      { kind: 'arp', phase: 'Hello', note: 'Nach dem TCP-Handshake schickt der Client sein Hello mit Verschlüsselungsvorschlägen und seinem Schlüsselanteil.' }),
    P('web', 'pc', 'TLSv1.3', 'Server Hello und Beginn der verschlüsselten Records', [E(MAC.r, MAC.pc), IP('203.0.113.10', '192.168.1.10', 6, { ttl: 52 }), TCP(443, 52350, 'ACK', 1, 518, { server: true }),
      A('TLS', 1460, [['Server Hello', 'TLS_AES_128_GCM_SHA256', 'Der Server wählt Cipher Suite und Schlüsselanteil.'], ['Danach', DOT, 'Encrypted Extensions und der erste Teil der Zertifikatsnachricht liegen im verschlüsselten Record.']])],
      { kind: 'reply', phase: 'Server', note: 'Erster Teil der Serverantwort. Bei 1500 Byte IP-MTU bleiben ohne TCP-Optionen 1460 Byte für Daten.' }),
    P('web', 'pc', 'TLSv1.3', 'Fortsetzung der verschlüsselten Handshake-Daten', [E(MAC.r, MAC.pc), IP('203.0.113.10', '192.168.1.10', 6, { ttl: 52 }), TCP(443, 52350, 'PSH, ACK', 1461, 518, { server: true }),
      A('TLS', 1380, [['Record-Daten', DOT, 'Erst nach TCP-Reassemblierung und Entschlüsselung sieht der Client das vollständige Zertifikat für www.example.com, CertificateVerify und Finished.']])],
      { kind: 'reply', phase: 'Server', note: 'Die restlichen 1380 Byte vervollständigen den Serverflug. Das Zertifikat prüft der Client in der entschlüsselten Sicht.' }),
    P('pc', 'web', 'TLSv1.3', 'Change Cipher Spec, Finished', [E(MAC.pc, MAC.r), IP('192.168.1.10', '203.0.113.10', 6), TCP(52350, 443, 'PSH, ACK', 518, 2841), A('TLS', 80, [['Finished', DOT, 'Der Client bestätigt. Der Tunnel steht.', false, true]], 'Finished')],
      { kind: 'arp', phase: 'Fertig', note: 'Der Client hat die Identität des Servers geprüft und bestätigt den Handshake verschlüsselt.' }),
    P('pc', 'web', 'TLSv1.3', 'Application Data', [E(MAC.pc, MAC.r), IP('192.168.1.10', '203.0.113.10', 6), TCP(52350, 443, 'PSH, ACK', 598, 2841), A('TLS', 468, [['Inhalt', DOT, 'Darin steckt GET / HTTP/1.1, aber niemand auf dem Weg kann es lesen.', false, true]], 'Daten')],
      { phase: 'Daten', note: 'Die HTTP-Anfrage geht verschlüsselt raus. IPs, Ports und Record-Längen bleiben sichtbar. Der Servername war im Client Hello lesbar.' }),
  ] },

/* ------------------------------ FTP ------------------------------ */
{ id: 'ftp', name: 'FTP · TFTP', full: 'File Transfer Protocol', cat: 'Transport & Web', lesson: 'tcp-udp',
  desc: 'FTP überträgt Dateien über zwei Verbindungen: Steuerung auf Port 21, Daten über einen zweiten Port. Benutzer und Passwort gehen im Klartext. TFTP ist die abgespeckte UDP-Variante, die Router und Switches für Firmware-Images und Konfigurationen nutzen.',
  facts: [['Schicht', '7'], ['FTP', 'TCP 21 Steuerung, 20 / dynamisch Daten'], ['TFTP', 'UDP 69, ohne Login'], ['Sicher', 'SFTP (SSH, 22), FTPS (TLS)'], ['Modi', 'aktiv / passiv'], ['Standard', 'RFC 959, 1350']],
  exam: ['Profi', 'AP1'],
  nodes: ['pc', 'sw', 'lsrv'], lab: { lsrv: 'FTP-Server' },
  cmds: [['Router-CLI', 'copy running-config tftp:', 'Konfig sichern'], ['Router-CLI', 'copy ftp: flash:', 'Firmware laden'], ['Router-CLI', 'ip ftp username · ip ftp password', '']],
  traps: ['FTP: Passwort im Klartext. In der Prüfung: unsicher.', 'TFTP: UDP, kein Login, kein Verzeichnislisting.', 'Passiv: Der Server nennt den Datenport, gut für Firewalls und NAT.'],
  phases: ['Login', 'Passiv', 'Datei'],
  packets: [
    ...ftpControl(),
    P('lsrv', 'pc', 'FTP-DATA', 'FTP Data: 1460 bytes (konfig.txt)', [E(MAC.lsrv, MAC.pc), IP('192.168.1.5', '192.168.1.10', 6), TCP(50000, 50101, 'PSH, ACK', 1, 1, { server: true }), A('Daten', 1460, [['Inhalt', 'hostname R1 …', 'Die Datei über die zweite Verbindung.']])],
      { kind: 'reply', phase: 'Datei', note: 'Die Datei kommt über die separate Datenverbindung.' }),
  ] },

/* ------------------------------ Mail ------------------------------ */
{ id: 'mail', name: 'SMTP · IMAP', full: 'E-Mail senden und abrufen', cat: 'Transport & Web', lesson: null,
  desc: 'SMTP verschickt Mails vom Client zum Server und zwischen Servern. IMAP (oder das ältere POP3) holt sie ab. Heute laufen alle drei verschlüsselt.',
  facts: [['Schicht', '7'], ['SMTP', '25 (Server zu Server), 587 (Submission, STARTTLS)'], ['IMAP', '143, mit TLS 993'], ['POP3', '110, mit TLS 995'], ['Transport', 'TCP'], ['Standard', 'RFC 5321, 9051']],
  exam: ['AP1', 'AP2'],
  nodes: ['pc', 'sw', 'r', 'inet', 'mail'],
  cmds: [['Windows', 'nslookup -type=mx example.com', 'Mailserver finden'], ['Linux', 'openssl s_client -starttls smtp -connect mail:587', '']],
  traps: ['IMAP: Mails bleiben auf dem Server (mehrere Geräte). POP3: holt meist herunter und löscht.', 'MX-Record sagt, wohin Mails für eine Domain gehen.', 'SPF, DKIM, DMARC gegen gefälschte Absender.'],
  phases: ['SMTP', 'TLS', 'Geschützt', 'IMAP'],
  packets: [
    ...submission(),
    P('pc', 'mail', 'IMAP', 'Application Data (IMAP über TLS)', [E(MAC.pc, MAC.r), IP('192.168.1.10', '198.51.100.25', 6), TCP(50230, 993, 'PSH, ACK', 927, 3506), A('TLS', 68, [['Inhalt', 'a1 FETCH 42 BODY[]', 'Entschlüsselte Sicht: IMAP holt Mail Nr. 42, sie bleibt auf dem Server.', false, true]])],
      { phase: 'IMAP', note: 'Zum Lesen verbindet sich der Client per IMAP über TLS (993).' }),
  ] },

/* ------------------------------ SSH ------------------------------ */
{ id: 'ssh', name: 'SSH · Telnet', full: 'Secure Shell', cat: 'Verwaltung', lesson: 'ssh',
  desc: 'Mit SSH verwaltest du Router und Switches verschlüsselt über das Netz. Telnet macht dasselbe im Klartext: Jedes Passwort ist im Mitschnitt lesbar. In der Praxis und Prüfung gilt: SSH, Version 2.',
  facts: [['Schicht', '7'], ['Transport', 'TCP'], ['Port', 'SSH 22, Telnet 23'], ['Version', 'SSHv2'], ['Voraussetzung', 'Hostname, Domain, RSA-Schlüssel, lokaler Benutzer'], ['Standard', 'RFC 4253']],
  exam: ['Profi', 'AP1', 'AP2'],
  nodes: ['pc', 'sw', 'r'], lab: { pc: 'Admin-PC' },
  cmds: [['Router-CLI', 'ip domain-name firma.local · crypto key generate rsa modulus 2048', 'Schlüssel'], ['Router-CLI', 'line vty 0 4 · transport input ssh · login local', 'Nur SSH'], ['Router-CLI', 'ip ssh version 2', '']],
  traps: ['RSA-Schlüssel: mindestens 2048 Bit. 768 Bit ist nur die technische Untergrenze vieler Geräte.', 'login local braucht username … secret ….', 'transport input ssh sperrt Telnet aus.', 'Konsole: physisch, kein Netz nötig.'],
  phases: ['Version', 'Schlüssel', 'Verschlüsselt', 'Vergleich'],
  packets: [
    P('r', 'pc', 'SSHv2', 'Server: Protocol (SSH-2.0-Laborrouter_1.0)', [E(MAC.r, MAC.pc), IP('192.168.1.1', '192.168.1.10', 6), TCP(22, 51515, 'PSH, ACK', 1, 1, { server: true }), line('SSH', 'Banner', 'SSH-2.0-Laborrouter_1.0', 'Versionskennung vor dem Schlüsselaustausch.')],
      { kind: 'reply', phase: 'Version', note: 'Nach dem TCP-Handshake auf Port 22 nennen beide ihre SSH-Version.' }),
    P('pc', 'r', 'SSHv2', 'Client: Elliptic Curve Diffie-Hellman Key Exchange Init', [E(MAC.pc, MAC.r), IP('192.168.1.10', '192.168.1.1', 6), TCP(51515, 22, 'PSH, ACK', 1300, 900), A('SSH', 48, [['Nachricht', 'KEX ECDH Init', 'Schlüsselaustausch. Danach haben beide einen gemeinsamen Sitzungsschlüssel.', false, true]])],
      { kind: 'arp', phase: 'Schlüssel', note: 'Beide handeln einen Schlüssel aus. Der Router beweist mit seinem RSA-Schlüssel, wer er ist.' }),
    P('pc', 'r', 'SSHv2', 'Client: Encrypted packet (len=64)', [E(MAC.pc, MAC.r), IP('192.168.1.10', '192.168.1.1', 6), TCP(51515, 22, 'PSH, ACK', 1500, 1400), A('SSH', 64, [['Inhalt', DOT, 'Benutzername und Passwort, verschlüsselt. Nicht lesbar.', false, true]])],
      { phase: 'Verschlüsselt', note: 'Login und alle Befehle laufen verschlüsselt.' }),
    P('pc', 'r', 'TELNET', 'Telnet Data: geheim123', [E(MAC.pc, MAC.r), IP('192.168.1.10', '192.168.1.1', 6), TCP(51520, 23, 'PSH, ACK', 40, 80), line('Telnet', 'Eingabe', 'geheim123', 'Die Eingabe des Clients ist im Klartext lesbar.')],
      { kind: 'bcast', phase: 'Vergleich', note: 'Dasselbe mit Telnet (Port 23): Jeder Mitschnitt zeigt das Passwort. Darum transport input ssh.' }),
  ] },

/* ------------------------------ SNMP ------------------------------ */
{ id: 'snmp', name: 'SNMP', full: 'Simple Network Management Protocol', cat: 'Verwaltung', lesson: 'ntp-snmp', capture: 'R1 ↔ SW1',
  desc: 'Mit SNMP fragt ein Überwachungssystem (NMS) Werte von Geräten ab: Auslastung, Interface-Zähler, Temperatur. Geräte melden Probleme selbst per Trap. Die Werte sind in der MIB über OIDs adressiert.',
  facts: [['Schicht', '7'], ['Transport', 'UDP'], ['Ports', '161 Abfragen, 162 Traps'], ['Versionen', 'v1, v2c (Community), v3 (Benutzer + Verschlüsselung)'], ['Nachrichten', 'Get, Set, GetBulk, Trap, Inform'], ['Standard', 'RFC 3411 ff.']],
  exam: ['Profi', 'AP2'],
  nodes: ['lsrv', 'sw', 'r'], lab: { lsrv: 'NMS (Monitoring)' },
  cmds: [['Router-CLI', 'snmp-server community FIRMA ro', 'v2c, nur lesen'], ['Router-CLI', 'snmp-server host 192.168.1.5 version 2c FIRMA', 'Traps senden'], ['Linux', 'snmpget -v2c -c FIRMA 192.168.1.1 sysUpTime.0', '']],
  traps: ['Community-String in v1/v2c ist Klartext. Nur v3 verschlüsselt (authPriv).', 'Get vom Manager an Port 161, Trap vom Agent an Port 162.', 'Inform = Trap mit Bestätigung.'],
  phases: ['Abfrage', 'Antwort', 'Trap'],
  packets: [
    P('lsrv', 'r', 'SNMP', 'get-request 1.3.6.1.2.1.1.3.0', [E(MAC.lsrv, MAC.r), IP('192.168.1.5', '192.168.1.1', 17), UDP(49200, 161, { note: 'Port 161: SNMP-Agent auf dem Gerät.' }),
      A('SNMP', 43, [['Version', 'v2c', ''], ['Community', 'FIRMA', 'Wie ein Passwort, aber im Klartext.', false, true], ['PDU', 'GetRequest', 'Lies einen Wert.'], ['OID', '1.3.6.1.2.1.1.3.0 (sysUpTime)', 'Adresse des Werts in der MIB.', false, true]], 'Get')],
      { phase: 'Abfrage', note: 'Das Monitoring fragt den Router regelmäßig ab (Polling).' }),
    P('r', 'lsrv', 'SNMP', 'get-response 1.3.6.1.2.1.1.3.0 = 123456700', [E(MAC.r, MAC.lsrv), IP('192.168.1.1', '192.168.1.5', 17), UDP(161, 49200), A('SNMP', 47, [['PDU', 'GetResponse', ''], ['Wert', '123456700 TimeTicks (rund 14,29 Tage)', 'Hundertstelsekunden seit der letzten Initialisierung des Netzwerkmanagements.', false, true]], 'Response')],
      { kind: 'reply', phase: 'Antwort', note: 'Der Agent auf dem Router antwortet mit dem Wert.' }),
    P('r', 'lsrv', 'SNMP', 'snmpV2-trap linkDown ifIndex=2', [E(MAC.r, MAC.lsrv), IP('192.168.1.1', '192.168.1.5', 17), UDP(56001, 162, { note: 'Port 162: Trap-Empfänger.' }), A('SNMP', 92, [['PDU', 'SNMPv2-Trap', 'Ungefragt vom Gerät.', false, true], ['Ereignis', 'linkDown (Gi0/0/1)', 'Ein Interface ist ausgefallen.', false, true]], 'Trap')],
      { kind: 'bcast', phase: 'Trap', note: 'Fällt ein Link aus, meldet sich der Router sofort selbst, ohne auf die nächste Abfrage zu warten.' }),
  ] },

/* ------------------------------ Syslog ------------------------------ */
{ id: 'syslog', name: 'Syslog', full: 'System Logging', cat: 'Verwaltung', lesson: 'ntp-snmp', capture: 'R1 ↔ SW1',
  desc: 'Syslog schickt Log-Meldungen von Geräten an einen zentralen Server. So bleiben Logs erhalten, auch wenn ein Router neu startet. Jede Meldung hat einen Schweregrad von 0 (Notfall) bis 7 (Debug).',
  facts: [['Schicht', '7'], ['Transport', 'UDP (oder TCP/TLS)'], ['Port', '514'], ['Schweregrade', '0 bis 7'], ['Priorität', 'Facility × 8 + Severity'], ['Standard', 'RFC 5424']],
  exam: ['Profi', 'AP2'],
  nodes: ['r', 'sw', 'lsrv'], lab: { lsrv: 'Syslog-Server' },
  cmds: [['Router-CLI', 'logging host 192.168.1.5', 'Zentraler Server'], ['Router-CLI', 'logging trap warnings', 'Ab Stufe 4 senden'], ['Router-CLI', 'show logging', 'Lokaler Puffer']],
  traps: ['Merkspruch 0 bis 7: Every Awesome Computer Engineer Will Need Ice cream Daily (Emergency, Alert, Critical, Error, Warning, Notification, Informational, Debugging).', 'logging trap 4 sendet 0 bis 4.', 'terminal monitor zeigt Logs in SSH-Sitzungen.'],
  phases: ['Meldung'],
  packets: [
    P('r', 'lsrv', 'Syslog', 'LOCAL7.NOTICE: Interface Gi0/0/1 changed state to down', [E(MAC.r, MAC.lsrv), IP('192.168.1.1', '192.168.1.5', 17), UDP(56002, 514, { note: 'Port 514: Syslog.' }),
      syslog(5, '2026-11-26T14:05:01.123Z', 'Interface Gi0/0/1 changed state to down')],
      { kind: 'bcast', phase: 'Meldung', note: 'Der Router meldet: Interface down. Der Server speichert die Meldung zentral.' }),
    P('r', 'lsrv', 'Syslog', 'LOCAL7.ERR: CPU time limit exceeded', [E(MAC.r, MAC.lsrv), IP('192.168.1.1', '192.168.1.5', 17), UDP(56002, 514),
      syslog(3, '2026-11-26T14:05:08.260Z', 'CPU time limit exceeded')],
      { kind: 'bcast', phase: 'Meldung', note: 'Je kleiner die Zahl, desto ernster. Mit logging trap filterst du, was ankommt.' }),
  ] },

/* ------------------------------ OSPF ------------------------------ */
{ id: 'ospf', name: 'OSPF', full: 'Open Shortest Path First', cat: 'Routing', lesson: 'ospf', capture: 'R1 ↔ R2',
  desc: 'OSPF ist ein Link-State-Routingprotokoll: Router finden Nachbarn per Hello, tauschen ihre Link-Datenbank aus und berechnen mit Dijkstra den kürzesten Weg. Die Kosten hängen an der Bandbreite.',
  facts: [['Schicht', '3'], ['IP-Protokoll', '89 (kein TCP/UDP)'], ['Multicast', '224.0.0.5 alle, 224.0.0.6 DR/BDR'], ['Hello / Dead', '10 s / 40 s (Ethernet)'], ['Standard', 'RFC 2328']],
  exam: ['Profi'],
  nodes: ['r', 'r2'], extra: { r2: { kind: 'router', pos: [6, 1.2], label: 'R2', sub: 'RID 2.2.2.2' } },
  links: [['r', 'r2', { lb: '10.0.12.0/30 · Kosten 1' }]], lab: { r: 'R1' }, sub: { r: 'RID 1.1.1.1' },
  cmds: [['Router-CLI', 'router ospf 1 · network 10.0.12.0 0.0.0.3 area 0', 'Aktivieren'], ['Router-CLI', 'show ip ospf neighbor', 'Nachbarn: FULL?'], ['Router-CLI', 'show ip route ospf', 'O-Routen']],
  traps: ['Für Nachbarschaft müssen Area, Hello/Dead, Subnetz, Authentifizierung und MTU passen.', 'Router-ID: manuell, sonst höchste Loopback-IP, sonst höchste aktive IP.', 'Kosten = Referenzbandbreite / Bandbreite; oft voreingestellt 100 Mbit/s (anpassen!), im Simulator 1000 Mbit/s.', 'Zustände: Down, Init, 2-Way, ExStart, Exchange, Loading, Full.'],
  phases: ['Hello', 'Datenbank', 'Bestätigung'],
  packets: [
    P('r', 'r2', 'OSPF', 'Hello Packet  RID 1.1.1.1  Area 0', [E(MAC.r, '01:00:5e:00:00:05'), IP('10.0.12.1', '224.0.0.5', 89, { ttl: 1, note: { dst: '224.0.0.5: alle OSPF-Router.' } }),
      hello(false)],
      { kind: 'arp', phase: 'Hello', note: 'R1 sendet Hellos an 224.0.0.5. TTL 1: Hellos bleiben im Segment.' }),
    P('r2', 'r', 'OSPF', 'Hello Packet  RID 2.2.2.2  Neighbor 1.1.1.1', [E(MAC.r2, '01:00:5e:00:00:05'), IP('10.0.12.2', '224.0.0.5', 89, { ttl: 1 }),
      hello(true)],
      { kind: 'arp', phase: 'Hello', note: 'R2 antwortet und nennt R1 als Nachbarn: beidseitige Kommunikation.' }),
    P('r', 'r2', 'OSPF', 'Database Description (DBD)', [E(MAC.r, MAC.r2), IP('10.0.12.1', '10.0.12.2', 89, { ttl: 1 }),
      ospf(2, '1.1.1.1', [['Interface-MTU / Options / Flags', '1500 / E / 0', 'Letztes DBD von R1 als Antwort auf die Sequenznummer von R2.', [5, 220, 2, 0]],
        ['DD Sequence', '1002', 'Ordnet DBD und Antwort einander zu.', u32(1002)], ['Ankündigung', 'Router-LSA von 1.1.1.1', 'Der Header beschreibt die angebotene Version.', lsaHeader]])],
      { phase: 'Datenbank', note: 'Ausschnitt aus dem DBD-Austausch. R2 vergleicht die Zusammenfassung mit seiner LSDB.' }),
    P('r2', 'r', 'OSPF', 'Link State Request', [E(MAC.r2, MAC.r), IP('10.0.12.2', '10.0.12.1', 89, { ttl: 1 }),
      ospf(3, '2.2.2.2', [['LS-Typ / Link State ID / Advertising Router', '1 / 1.1.1.1 / 1.1.1.1', 'Kennzeichnet die angeforderte Router-LSA.',
        [...u32(1), ...ip4('1.1.1.1'), ...ip4('1.1.1.1')]]])],
      { phase: 'Datenbank', note: 'Nach Ende des DBD-Austauschs fordert R2 die letzte fehlende LSA von R1 an.' }),
    P('r', 'r2', 'OSPF', 'Link State Update', [E(MAC.r, MAC.r2), IP('10.0.12.1', '10.0.12.2', 89, { ttl: 1 }),
      ospf(4, '1.1.1.1', [['Anzahl LSAs', '1', 'Eine vollständige Ankündigung folgt.', u32(1)],
        ['Router-LSA', '10.0.12.0/30 und 192.168.1.0/24', 'R1 bewirbt in dieser Version beide Netze als Stub-Links.', lsa]])],
      { phase: 'Datenbank', kind: 'reply', note: 'R2 installiert die letzte angeforderte LSA. Seine Request-Liste ist leer: LoadingDone führt lokal zu FULL.' }),
    P('r2', 'r', 'OSPF', 'Link State Acknowledgment', [E(MAC.r2, MAC.r), IP('10.0.12.2', '10.0.12.1', 89, { ttl: 1 }),
      ospf(5, '2.2.2.2', [['Bestätigung', 'LSA-Header von 1.1.1.1', 'R1 kann diese LSA aus seiner Wiederholungsliste für R2 entfernen.', lsaHeader]])],
      { phase: 'Bestätigung', kind: 'reply', note: 'Ein LSAck bestätigt den Empfang. Solche Bestätigungen gibt es auch zwischen bereits synchronisierten Nachbarn.' }),
  ] },

/* ------------------------------ WLAN ------------------------------ */
{ id: 'wlan', name: 'WLAN · WPA2', full: 'IEEE 802.11 mit WPA2-Personal', cat: 'WLAN & Sicherheit', lesson: 'wlan', capture: 'Funklink Laptop ↔ AP',
  desc: 'Ein Laptop findet das Netz über Beacons, verbindet sich (Authentifizierung, Assoziation) und leitet im 4-Way-Handshake aus dem gemeinsamen Hauptschlüssel die Sitzungsschlüssel ab. Danach schützt CCMP die Nutzdaten der Datenframes.',
  facts: [['Schicht', '1 und 2'], ['Bänder', '2,4 GHz (Kanäle 1, 6, 11), 5 GHz, 6 GHz'], ['Zugriff', 'CSMA/CA'], ['WPA2', 'AES-CCMP, PSK oder 802.1X'], ['WPA3', 'SAE statt PSK'], ['Standard', 'IEEE 802.11ax (Wi-Fi 6)']],
  exam: ['Profi', 'AP1', 'AP2'],
  nodes: ['lap', 'ap', 'sw', 'r'],
  cmds: [['Windows', 'netsh wlan show interfaces', 'SSID, Kanal, Signal'], ['Windows', 'netsh wlan show networks mode=bssid', 'Alle Netze'], ['WLAN-Controller', 'Weboberfläche: WLANs → Security → WPA2/WPA3', '']],
  traps: ['WLAN koordiniert den Funkzugriff mit CSMA/CA. Geswitchtes Vollduplex-Ethernet arbeitet kollisionsfrei.', 'SSID = Netzname, BSSID = MAC des AP.', 'WEP und WPA (TKIP) sind gebrochen.', 'Überlappungsfrei bei 2,4 GHz: 1, 6, 11.'],
  phases: ['Beacon', 'Verbinden', '4-Way', 'Daten'],
  packets: [
    management('ap', 'lap', 0x80, 'Beacon', 1, [['SSID', 'FIRMA', 'Der AP kündigt die Funkzelle regelmäßig an.'], ['Kanal', '36'], ['Sicherheit', 'WPA2-PSK mit CCMP']],
      [['Timestamp', [0, 160, 15, 0, 0, 0, 0, 0]], ['Intervall / Capability', [100, 0, 17, 0]], [0, ssid], ['Supported Rates', rates], [1, ie(3, [36])], ['TIM', ie(5, [0, 1, 0, 0])], [2, rsn]], 'Beacon'),
    management('lap', 'ap', 0xb0, 'Authentication Request', 1, [['Algorithmus / Sequenz', 'Open System / 1', 'Der Laptop beginnt die Open-System-Authentifizierung.']], [[0, [0, 0, 1, 0]], ['Status', [0, 0]]]),
    management('ap', 'lap', 0xb0, 'Authentication Response', 2, [['Algorithmus / Sequenz', 'Open System / 2', 'Der AP bestätigt mit Status 0. Der WPA2-Schlüsselaustausch folgt später.']], [[0, [0, 0, 2, 0]], ['Status', [0, 0]]]),
    management('lap', 'ap', 0, 'Association Request', 2, [['SSID', 'FIRMA', 'Der Laptop beantragt die Aufnahme in die Funkzelle.'], ['Sicherheit', 'WPA2-PSK mit CCMP']],
      [['Capability / Listen Interval', [17, 0, 10, 0]], [0, ssid], ['Supported Rates', rates], [1, rsn]]),
    management('ap', 'lap', 0x10, 'Association Response', 3, [['Status', '0 (Erfolg)', 'Der AP nimmt den Laptop auf und vergibt die Association ID 1.']],
      [['Capability', [17, 0]], [0, [0, 0]], ['Association ID', [1, 192]], ['Supported Rates', rates]]),
    ...[1, 2, 3, 4].map(keyFrame),
    P('lap', 'ap', '802.11', 'QoS Data, CCMP-128', [wifiHeader('QoS Data · Protected', 0x88, 0x41, MAC.lap, MAC.ap, MAC.r, 18, true),
      wire('CCMP', 'tag', 'Header', [['Paketnummer', '1', 'Schutz gegen Wiederholung.']], [[0, [1, 0]], ['Reserviert / ExtIV', [0, 32]], [0, [0, 0, 0, 0]]]),
      A('Daten', 300, [['Inhalt', DOT, 'Verschlüsselte LLC/SNAP- und Netzwerkschichtdaten.']], '', 'l2'),
      wire('CCMP-MIC', 'l2', 'Integrität', [['MIC', DOT, '8 Byte bei CCMP-128.']], [[0, null, 8]])],
      { phase: 'Daten', note: 'Der AP empfängt einen geschützten Datenframe für das Gateway. Beacons werden weiterhin offen ausgesendet.' }),
  ] },

/* ------------------------------ RADIUS / 802.1X ------------------------------ */
{ id: 'radius', name: '802.1X · RADIUS', full: 'Port-basierte Anmeldung (WPA2-Enterprise)', cat: 'WLAN & Sicherheit', lesson: 'sec-basics', capture: 'Funklink Laptop ↔ AP',
  desc: 'Statt eines gemeinsamen Passworts meldet sich jeder Benutzer einzeln an. Der Laptop (Supplicant) spricht EAP mit dem AP (Authenticator), der fragt per RADIUS beim Server (Authentication Server) nach.',
  facts: [['Rollen', 'Supplicant, Authenticator, Auth-Server'], ['EAP', 'EAPOL zwischen Client und AP/Switch'], ['RADIUS', 'UDP 1812 Auth, 1813 Accounting'], ['TACACS+', 'TCP 49, trennt AAA'], ['Methoden', 'PEAP, EAP-TLS'], ['Standard', 'IEEE 802.1X, RFC 2865']],
  exam: ['Profi', 'AP2'],
  nodes: ['lap', 'ap', 'sw', 'lsrv'], lab: { lsrv: 'RADIUS-Server' }, sub: { lsrv: '192.168.1.5 (NPS)' },
  cmds: [['Router-CLI', 'aaa new-model · radius server NPS', 'AAA'], ['Router-CLI', 'dot1x system-auth-control', '802.1X am Switch'], ['Router-CLI', 'authentication port-control auto', 'Pro Port']],
  traps: ['AAA = Authentication, Authorization, Accounting.', 'Beim klassischen RADIUS sind viele Attribute offen lesbar. TACACS+ schützt üblicherweise den Body durch Verschleierung, der Header bleibt lesbar.', 'RADIUS = UDP, TACACS+ = TCP 49.', 'Bis zur Anmeldung lässt der Port nur EAPOL durch.'],
  phases: ['Identität', 'RADIUS', 'Ergebnis'],
  packets: [
    P('ap', 'lap', 'EAP', 'Request, Identity', eapol('ap', 4, eap(1, 7, 1)),
      { phase: 'Identität', kind: 'arp', note: 'Der AP fragt nach der äußeren Identität.' }),
    P('lap', 'ap', 'EAP', 'Response, Identity (azubi@firma.local)', eapol('lap', 4, identityReply),
      { phase: 'Identität', note: 'Der Laptop nennt seine Identität. Zu diesem Zeitpunkt besteht noch kein PEAP-Tunnel.' }),
    P('ap', 'lsrv', 'RADIUS', 'Access-Request id=12', [E(MAC.ap, MAC.lsrv), IP('192.168.1.3', '192.168.1.5', 17), UDP(49170, 1812), radiusMessage(1, 12, identityReply)],
      { capture: 'AP ↔ SW1 (Ethernet)', phase: 'RADIUS', note: 'Der AP reicht die EAP Response/Identity weiter. AP und Server haben das Shared Secret lokal konfiguriert und verwenden es für den Message-Authenticator.' }),
    P('lsrv', 'ap', 'RADIUS', 'Access-Challenge id=12 (PEAP Start)', [E(MAC.lsrv, MAC.ap), IP('192.168.1.5', '192.168.1.3', 17), UDP(1812, 49170), radiusMessage(11, 12, peapStart)],
      { capture: 'AP ↔ SW1 (Ethernet)', phase: 'RADIUS', kind: 'reply', note: 'Der Server fordert den Start von PEAP an.' }),
    P('ap', 'lap', 'EAP', 'Request, PEAP Start', eapol('ap', 5, peapStart),
      { phase: 'RADIUS', note: 'Der AP reicht die Methodenwahl an den Laptop weiter. Weitere EAP-Runden bauen den TLS-Tunnel auf und prüfen die innere Anmeldung. Der Mitschnitt springt dann zum Ergebnis.' }),
    P('lsrv', 'ap', 'RADIUS', 'Access-Accept id=21 (VLAN 30)', [E(MAC.lsrv, MAC.ap), IP('192.168.1.5', '192.168.1.3', 17), UDP(1812, 49170), radiusMessage(2, 21, success)],
      { capture: 'AP ↔ SW1 (Ethernet)', phase: 'Ergebnis', kind: 'reply', note: 'Antwort auf den letzten Access-Request der ausgelassenen Runden. Der Server erlaubt Zugang zu VLAN 30 und liefert Schlüsselmaterial.' }),
    P('ap', 'lap', 'EAP', 'Success', eapol('ap', 18, success),
      { phase: 'Ergebnis', kind: 'reply', note: 'EAP Success umfasst vier Byte. Mit WLAN-, LLC/SNAP- und EAPOL-Header zählt der Mitschnitt 40 Byte ohne FCS.' }),
  ] },
];

export const PCATS = ['Grundlagen L2/L3', 'Adressen & Dienste', 'Transport & Web', 'Verwaltung', 'Routing', 'WLAN & Sicherheit'];

/* ---------- Szene + Wege berechnen ---------- */
export function buildProtocol(p) {
  if (p._built) return p;
  const devs = { ...TOPO, ...(p.extra || {}) };
  const ids = p.nodes;
  const links = (p.links || LINKS.filter(([a, b]) => ids.includes(a) && ids.includes(b)));
  const adj = Object.fromEntries(ids.map((i) => [i, []]));
  for (const [a, b] of links) { adj[a].push(b); adj[b].push(a); }
  const bfs = (s, t) => {
    const prev = { [s]: null }, q = [s];
    while (q.length) { const x = q.shift(); if (x === t) break; for (const y of adj[x] || []) if (!(y in prev)) { prev[y] = x; q.push(y); } }
    if (!(t in prev)) return [s, t];
    const path = []; for (let x = t; x != null; x = prev[x]) path.unshift(x); return path;
  };
  p.facts.push(['Mitschnittgröße', 'Bytes ohne Padding/FCS (Ethernet-Padding und Frame Check Sequence ausgenommen).']);
  p.scene = { type: 'net', view: { w: 16, h: 9, target: [0, 1, 0.4] },
    devices: ids.map((id) => ({ id, ...devs[id], label: p.lab?.[id] || devs[id].label, sub: p.sub?.[id] ?? devs[id].sub })),
    links };
  const label = (id) => p.lab?.[id] || devs[id].label;
  let t = 0;
  p.packets.forEach((k, i) => {
    k.no = i + 1;
    const capture = p.captureOnLink ? label(k.from) + ' ↔ ' + label(k.to) : (k.capture || p.capture || 'PC ↔ SW1');
    k.note += ' Messpunkt: ' + capture + '.';
    k.size = k.layers.reduce((s, l) => s + l.b, 0);
    const cells = packetBytes(k);
    k.layers.forEach((l, j) => {
      const type = l.enc?.t, length = k.layers.slice(j).reduce((sum, x) => sum + x.b, 0);
      if (type === 'ip4') l.f[1][1] = length + ' Byte';
      if (type === 'udp') l.f[2][1] = length + ' Byte';
      const sum = cells.filter((c) => c.l === j && c.name?.startsWith('Prüfsumme'));
      if (sum.length) {
        const unknown = sum[0].gap != null;
        const value = unknown ? 'unbekannt' : '0x' + sum.map((c) => hex2(c.v)).join('');
        l.sumField = l.f.push(['Prüfsumme', value, unknown ? 'Für die Berechnung fehlen Bytes der Nachricht.' : 'Über die Nachrichtenbytes berechnet, bei TCP, UDP und ICMPv6 einschließlich IP-Pseudoheader.']) - 1;
      }
    });
    const tos = [k.to].flat();
    k.paths = tos.map((to) => bfs(k.from, to));
    if (k.time == null) { t += i ? 0.004 + 0.011 * (k.paths[0].length - 1) : 0; k.time = t; }
    const ip = k.layers.find((l) => ['ip4', 'ip6'].includes(l.enc?.t));
    [k.src, k.dst] = (ip || k.layers[0]).s.split(' → ');
  });
  p._built = true;
  return p;
}

/* ---------- „Probier es“: finde das richtige Paket ----------
   [Frage, Paketnummer, Erklärung] */
export const TRIES = {
  arp: [['Welches Paket geht als Broadcast an alle?', 1, 'Der Request: Ziel-MAC ff:ff:ff:ff:ff:ff.'], ['In welchem Paket erfährt der Client die MAC des Gateways?', 2, 'Im ARP-Reply, als Sender-MAC.']],
  icmp: [['An welchem Paket erkennt tracert den ersten Router?', 4, 'Time Exceeded mit der Quell-IP des Routers.'], ['Welche Antwort erreicht den Client mit Rest-TTL 117?', 2, 'Der IPv4-Header des Echo Reply enthält die verbleibende TTL.']],
  ipv6: [['Aus welchem Paket lernt der Host sein Präfix?', 2, 'Router Advertisement, Präfix 2001:db8:1::/64.'], ['Welches Paket prüft, ob die neue Adresse schon vergeben ist?', 3, 'Neighbor Solicitation als DAD, Quelle ::.']],
  dot1q: [['In welchem Frame steckt die VLAN-ID?', 2, 'Nur auf dem Trunk trägt der Frame den 802.1Q-Tag.']],
  stp: [['Welche BPDU kommt nicht von der Root Bridge?', 3, 'SW2 gibt die Root weiter, mit Kosten 4.']],
  lldp: [['Welches Paket nutzt den offenen, herstellerübergreifenden Standard für Nachbarerkennung?', 2, 'LLDP ist der offene Standard (IEEE 802.1AB); ein Gerät muss ihn aber unterstützen und eingeschaltet haben.']],
  dhcp: [['Welches Paket nennt dem Client zum ersten Mal eine IP-Adresse?', 2, 'Das Offer, Feld yiaddr.'], ['Ab welchem Paket darf der PC die Adresse benutzen?', 4, 'Erst nach dem ACK.']],
  dns: [['Wo steht die IP-Adresse von www.example.com?', 2, 'In der Antwort (A-Record).'], ['Welches Paket fragt nach dem Mailserver einer Domain?', 3, 'Typ MX.']],
  nat: [['In welchem Paket ist die Quell-IP zum ersten Mal öffentlich?', 2, 'Nach R1: 203.0.113.2 statt 192.168.1.10.']],
  ntp: [['Aus welchem Paket kann R1 seine eigene Stratum-Stufe ableiten?', 2, 'Server Stratum 2, also wird R1 Stratum 3.']],
  tcp: [['Ab welchem Paket steht die Verbindung?', 3, 'Nach dem dritten Schritt des Handshakes (ACK).'], ['Welches Paket bestätigt 420 Byte Daten?', 5, 'ACK 421: das nächste erwartete Byte.']],
  http: [['Welches Paket enthält den Host-Header?', 6, 'Die GET-Anfrage.']],
  tls: [['Wo ist der Servername noch lesbar?', 1, 'SNI im Client Hello.'], ['Welches Segment vervollständigt den Serverflug?', 3, 'Die zweite Portion endet nach insgesamt 2840 Byte.']],
  ftp: [['In welchem Paket steht das Passwort im Klartext?', 4, 'PASS Sommer2026!']],
  mail: [['Welches Paket holt eine Mail ab, statt sie zu senden?', 17, 'IMAP FETCH über TLS (993).']],
  ssh: [['Welches Paket wäre für einen Angreifer am wertvollsten?', 4, 'Telnet: Passwort lesbar.']],
  snmp: [['Welches Paket schickt der Router ungefragt?', 3, 'Der Trap an Port 162.']],
  syslog: [['Welche Meldung ist ernster?', 2, 'Schweregrad 3 (Error) ist ernster als 5 (Notification).']],
  ospf: [['Nach welchem Paket ist 2-Way erreicht?', 2, 'R2 nennt R1 in seiner Nachbarliste.'], ['Welches Paket fordert die fehlende LSA an?', 4, 'R2 sendet einen Link State Request an R1.']],
  wlan: [['In welchem Paket wird der Gruppenschlüssel verteilt?', 8, 'Nachricht 3 von 4 im 4-Way-Handshake.'], ['Welches Paket zeigt geschützte Nutzdaten zum Gateway?', 10, 'QoS Data mit CCMP.']],
  radius: [['Welches Paket geht per UDP an Port 1812?', 3, 'Access-Request vom AP an den RADIUS-Server.'], ['Wo weist der Server ein VLAN zu?', 6, 'Access-Accept mit Tunnel-Private-Group-ID.']],
};

/* ---------- Strukturierte Suchdaten: Ports und Transport ---------- */
export const META = {
  arp: { ports: [], tr: [] }, icmp: { ports: [], tr: [] }, ipv6: { ports: [], tr: [] }, dot1q: { ports: [], tr: [] },
  stp: { ports: [], tr: [] }, lldp: { ports: [], tr: [] }, nat: { ports: [], tr: ['TCP', 'UDP'] }, ospf: { ports: [], tr: [] },
  wlan: { ports: [], tr: [] }, tcp: { ports: [], tr: ['TCP'] },
  dhcp: { ports: [67, 68], tr: ['UDP'] }, dns: { ports: [53], tr: ['UDP', 'TCP'] }, ntp: { ports: [123], tr: ['UDP'] },
  http: { ports: [80], tr: ['TCP'] }, tls: { ports: [443], tr: ['TCP'] }, ftp: { ports: [20, 21, 69], tr: ['TCP', 'UDP'] },
  mail: { ports: [25, 587, 110, 995, 143, 993], tr: ['TCP'] }, ssh: { ports: [22, 23], tr: ['TCP'] },
  snmp: { ports: [161, 162], tr: ['UDP'] }, syslog: { ports: [514], tr: ['UDP'] }, radius: { ports: [1812, 1813, 49], tr: ['UDP', 'TCP'] },
};
