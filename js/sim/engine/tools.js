import { broadcastAddress, intToIp, ipToInt, isValidIpv4, isValidMask, maskToPrefix, networkAddress, parseCidr, prefixToMask, prefixToMaskInt, } from './ip.js';
function toBinaryDotted(ipInt) {
    const u = ipInt >>> 0;
    return [
        ((u >>> 24) & 255).toString(2).padStart(8, '0'),
        ((u >>> 16) & 255).toString(2).padStart(8, '0'),
        ((u >>> 8) & 255).toString(2).padStart(8, '0'),
        (u & 255).toString(2).padStart(8, '0'),
    ].join('.');
}
function classifyIpv4(firstOctet) {
    if (firstOctet < 128)
        return 'A';
    if (firstOctet < 192)
        return 'B';
    if (firstOctet < 224)
        return 'C';
    if (firstOctet < 240)
        return 'D (Multicast)';
    return 'E (Reserviert)';
}
function isPrivateIpv4(ipInt) {
    const o1 = (ipInt >>> 24) & 255;
    const o2 = (ipInt >>> 16) & 255;
    if (o1 === 10)
        return true; // 10.0.0.0/8
    if (o1 === 172 && o2 >= 16 && o2 <= 31)
        return true; // 172.16.0.0/12
    if (o1 === 192 && o2 === 168)
        return true; // 192.168.0.0/16
    return false;
}
/** Special-purpose ranges a beginner should not mistake for public addresses. */
function ipv4Scope(ipInt) {
    const o1 = (ipInt >>> 24) & 255;
    const o2 = (ipInt >>> 16) & 255;
    const o3 = (ipInt >>> 8) & 255;
    if (o1 === 0)
        return 'Dieses Netz (0.0.0.0/8)';
    if (o1 === 127)
        return 'Loopback (127.0.0.0/8)';
    if (isPrivateIpv4(ipInt))
        return 'Privat (RFC 1918)';
    if (o1 === 100 && o2 >= 64 && o2 <= 127)
        return 'CGNAT (RFC 6598)';
    if (o1 === 169 && o2 === 254)
        return 'Link-Local / APIPA (169.254.0.0/16)';
    if ((o1 === 192 && o2 === 0 && o3 === 2) || (o1 === 198 && o2 === 51 && o3 === 100) || (o1 === 203 && o2 === 0 && o3 === 113)) {
        return 'Dokumentation (RFC 5737)';
    }
    if (o1 === 198 && (o2 === 18 || o2 === 19))
        return 'Benchmarking (198.18.0.0/15)';
    if (o1 >= 224 && o1 <= 239)
        return 'Multicast (224.0.0.0/4)';
    if (o1 >= 240)
        return 'Reserviert (240.0.0.0/4)';
    return 'Öffentlich';
}
/**
 * Pure IPv4 subnet calculator for FISI troubleshooting & VLSM planning.
 * Accepts "192.168.1.10/24", ("192.168.1.10", "255.255.255.0"), ("192.168.1.10", "/24"), or ("192.168.1.10", "24").
 */
export function computeSubnetInfo(cidrOrIp, maskOpt) {
    if (typeof cidrOrIp !== 'string' || !cidrOrIp.trim()) {
        return { ok: false, error: 'Bitte eine gültige IPv4-Adresse oder CIDR-Notation angeben (z. B. 192.168.1.10/24).' };
    }
    let ip;
    let prefix;
    let mask;
    const trimmed = cidrOrIp.trim();
    if (trimmed.includes('/')) {
        const parsed = parseCidr(trimmed);
        if (!parsed) {
            return { ok: false, error: `Ungültige CIDR-Angabe "${trimmed}" (erwartet z. B. 10.0.0.1/24).` };
        }
        ip = parsed.ip;
        prefix = parsed.prefix;
        mask = parsed.mask;
    }
    else {
        if (!isValidIpv4(trimmed)) {
            return { ok: false, error: `Ungültige IPv4-Adresse "${trimmed}".` };
        }
        ip = trimmed;
        const rawMask = (maskOpt ?? '').trim();
        if (!rawMask) {
            return { ok: false, error: 'Subnetzmaske oder Präfixlänge fehlt (z. B. 255.255.255.0 oder /24).' };
        }
        if (isValidMask(rawMask)) {
            mask = rawMask;
            prefix = maskToPrefix(rawMask);
        }
        else {
            const cleaned = rawMask.startsWith('/') ? rawMask.slice(1) : rawMask;
            if (!/^\d{1,2}$/.test(cleaned)) {
                return { ok: false, error: `Ungültige Subnetzmaske "${rawMask}".` };
            }
            const p = Number(cleaned);
            if (p < 0 || p > 32) {
                return { ok: false, error: `Präfixlänge muss zwischen 0 und 32 liegen (erhalten: /${p}).` };
            }
            prefix = p;
            mask = prefixToMask(prefix);
        }
    }
    const ipInt = ipToInt(ip);
    const maskInt = prefixToMaskInt(prefix);
    const wildcardInt = (~maskInt) >>> 0;
    const netInt = (ipInt & maskInt) >>> 0;
    const bcastInt = (netInt | wildcardInt) >>> 0;
    const totalAddresses = Math.pow(2, 32 - prefix);
    let usableHosts;
    let firstHost;
    let lastHost;
    if (prefix === 32) {
        usableHosts = 1;
        firstHost = ip;
        lastHost = ip;
    }
    else if (prefix === 31) {
        usableHosts = 2;
        firstHost = intToIp(netInt);
        lastHost = intToIp(bcastInt);
    }
    else {
        usableHosts = Math.max(0, totalAddresses - 2);
        firstHost = intToIp((netInt + 1) >>> 0);
        lastHost = intToIp((bcastInt - 1) >>> 0);
    }
    // Generate up to 4 example next-level subnets if splittable
    let subnets;
    if (prefix <= 30) {
        const childPrefix = prefix <= 30 ? Math.min(32, prefix + 2) : prefix + 1;
        const count = Math.pow(2, childPrefix - prefix);
        const step = Math.pow(2, 32 - childPrefix);
        const childMask = prefixToMask(childPrefix);
        subnets = [];
        for (let i = 0; i < Math.min(4, count); i++) {
            const cNetInt = (netInt + i * step) >>> 0;
            const cBcastInt = (cNetInt + step - 1) >>> 0;
            const cNet = intToIp(cNetInt);
            const cBcast = intToIp(cBcastInt);
            const cRange = childPrefix >= 31
                ? `${cNet} – ${cBcast}`
                : `${intToIp((cNetInt + 1) >>> 0)} – ${intToIp((cBcastInt - 1) >>> 0)}`;
            subnets.push({
                cidr: `${cNet}/${childPrefix}`,
                network: networkAddress(cNet, childMask),
                broadcast: broadcastAddress(cNet, childMask),
                range: cRange,
            });
        }
    }
    else if (prefix === 31) {
        subnets = [
            { cidr: `${intToIp(netInt)}/32`, network: intToIp(netInt), broadcast: intToIp(netInt), range: intToIp(netInt) },
            { cidr: `${intToIp(bcastInt)}/32`, network: intToIp(bcastInt), broadcast: intToIp(bcastInt), range: intToIp(bcastInt) },
        ];
    }
    return {
        ok: true,
        ip,
        prefix,
        mask,
        wildcard: intToIp(wildcardInt),
        network: intToIp(netInt),
        broadcast: intToIp(bcastInt),
        firstHost,
        lastHost,
        totalAddresses,
        usableHosts,
        ipClass: classifyIpv4((ipInt >>> 24) & 255),
        isPrivate: isPrivateIpv4(ipInt),
        scope: ipv4Scope(ipInt),
        hasBroadcast: prefix <= 30,
        binaryIp: toBinaryDotted(ipInt),
        binaryMask: toBinaryDotted(maskInt),
        ...(subnets ? { subnets } : {}),
    };
}
function routeKey(r) {
    const normDst = isValidIpv4(r.dst) && isValidMask(r.mask) ? networkAddress(r.dst, r.mask) : r.dst;
    return `${normDst}/${r.mask}`;
}
function routeIface(r) {
    return r.iface ?? r.ifaceName ?? r.ifaceId ?? '';
}
function routeSource(r) {
    return r.source ?? r.type ?? '';
}
/**
 * Diffs two routing tables keyed by destination network/mask and detects added, removed,
 * changed (nextHop/iface/source/metric), and unchanged entries.
 */
export function diffRouteTables(before, after) {
    const beforeMap = new Map();
    const afterMap = new Map();
    for (const r of before)
        beforeMap.set(routeKey(r), r);
    for (const r of after)
        afterMap.set(routeKey(r), r);
    const added = [];
    const removed = [];
    const changed = [];
    const unchanged = [];
    for (const [key, b] of beforeMap.entries()) {
        const a = afterMap.get(key);
        if (!a) {
            removed.push({ ...b });
            continue;
        }
        const diffs = [];
        if ((b.nextHop ?? '') !== (a.nextHop ?? '')) {
            diffs.push(`Next-Hop: ${b.nextHop ?? 'direkt'} → ${a.nextHop ?? 'direkt'}`);
        }
        if (routeIface(b) !== routeIface(a)) {
            diffs.push(`Interface: ${routeIface(b) || '–'} → ${routeIface(a) || '–'}`);
        }
        if (routeSource(b) !== routeSource(a)) {
            diffs.push(`Quelle: ${routeSource(b) || '–'} → ${routeSource(a) || '–'}`);
        }
        if ((b.metric ?? 0) !== (a.metric ?? 0)) {
            diffs.push(`Metrik: ${b.metric ?? 0} → ${a.metric ?? 0}`);
        }
        if (diffs.length > 0) {
            changed.push({ before: { ...b }, after: { ...a }, changes: diffs });
        }
        else {
            unchanged.push({ ...a });
        }
    }
    for (const [key, a] of afterMap.entries()) {
        if (!beforeMap.has(key)) {
            added.push({ ...a });
        }
    }
    return { added, removed, changed, unchanged };
}
/**
 * Analyzes recent simulation failure events and topology health issues, returning
 * structured German FISI troubleshooting diagnoses.
 */
export function buildFailureDiagnoses(topology, eventLog, lagGroupMap) {
    const diagnoses = [];
    const seenKeys = new Set();
    const devById = new Map();
    for (const d of topology.devices)
        devById.set(d.id, d);
    const pushUnique = (dedupKey, diag) => {
        if (seenKeys.has(dedupKey))
            return;
        seenKeys.add(dedupKey);
        diagnoses.push({
            id: `diag-${diagnoses.length + 1}`,
            ...diag,
        });
    };
    // 1. Inspect recent failure decisions from newest to oldest
    const recent = eventLog.slice(-250);
    for (let i = recent.length - 1; i >= 0; i--) {
        const ev = recent[i];
        if (ev.kind !== 'decision')
            continue;
        const devName = devById.get(ev.deviceId)?.name ?? ev.deviceId;
        const pktId = ev.packet.id;
        switch (ev.action) {
            case 'acl-denied':
                pushUnique(`acl|${ev.deviceId}|${ev.packet.dstIp ?? ''}|${ev.packet.protocol}`, {
                    severity: 'error',
                    category: 'ACL / Firewall',
                    title: `ACL auf ${devName} blockiert ${ev.packet.protocol}-Verkehr`,
                    deviceId: ev.deviceId,
                    packetId: pktId,
                    explanation: `${ev.reason} (Quelle: ${ev.packet.srcIp ?? '?'} → Ziel: ${ev.packet.dstIp ?? '?'}${ev.packet.dstPort ? `:${ev.packet.dstPort}` : ''}).`,
                    suggestions: [
                        `Prüfe die ACL-Regelreihenfolge und Trefferzähler auf ${devName} (Reiter Konfig → ACL / Firewall).`,
                        'Denke an das implizite "deny any" am Ende jeder ACL und ergänze bei Bedarf eine gezielte permit-Regel.',
                    ],
                });
                break;
            case 'mtu-dropped':
                pushUnique(`mtu|${ev.deviceId}|${ev.reason}`, {
                    severity: 'error',
                    category: 'MTU / Fragmentierung',
                    title: `Paket auf ${devName} überschreitet Link-MTU`,
                    deviceId: ev.deviceId,
                    packetId: pktId,
                    explanation: ev.reason,
                    suggestions: [
                        'Erhöhe die MTU des betroffenen Links im Link-Inspektor (Standard Ethernet: 1500 Bytes) oder setze die Fehlerinjektion zurück.',
                        'Im produktiven Netz helfen Path-MTU-Discovery (ICMP Typ 3 Code 4 / ICMPv6 Packet Too Big) und TCP-MSS-Clamping.',
                    ],
                });
                break;
            case 'fault-dropped':
                pushUnique(`fault|${ev.deviceId}|${ev.reason}`, {
                    severity: 'warn',
                    category: 'Fehlerinjektion',
                    title: `Paketverlust durch Fehlerinjektion ab ${devName}`,
                    deviceId: ev.deviceId,
                    packetId: pktId,
                    explanation: ev.reason,
                    suggestions: [
                        'Wähle den betroffenen Link aus und reduziere oder entferne den simulierten Paketverlust im Konfig-Reiter.',
                    ],
                });
                break;
            case 'unreachable':
                pushUnique(`unreach|${ev.deviceId}|${ev.packet.dstIp ?? ''}`, {
                    severity: 'error',
                    category: 'Routing',
                    title: `Keine Route zu ${ev.packet.dstIp ?? 'Ziel'} auf ${devName}`,
                    deviceId: ev.deviceId,
                    packetId: pktId,
                    explanation: ev.reason,
                    suggestions: [
                        `Konfiguriere ein Standard-Gateway (0.0.0.0/0) oder eine spezifische statische Route auf ${devName}.`,
                        'Prüfe bei dynamischem Routing, ob OSPF aktiviert ist und alle relevanten Subnetze in Area 0 angekündigt sind.',
                    ],
                });
                break;
            case 'vlan-dropped':
                pushUnique(`vlan|${ev.deviceId}|${ev.packet.vlanId ?? ''}`, {
                    severity: 'error',
                    category: 'VLAN / 802.1Q',
                    title: `VLAN-Konflikt auf Switch ${devName}`,
                    deviceId: ev.deviceId,
                    packetId: pktId,
                    explanation: ev.reason,
                    suggestions: [
                        `Prüfe auf ${devName}, ob das VLAN ${ev.packet.vlanId ?? ''} in der VLAN-Datenbank angelegt und auf dem Trunk unter "Allowed VLANs" freigegeben ist.`,
                        'Stelle sicher, dass Access-Ports auf beiden Seiten bzw. Native-VLANs auf Trunks zusammenpassen.',
                    ],
                });
                break;
            case 'stp-blocked':
                pushUnique(`stp|${ev.deviceId}`, {
                    severity: 'warn',
                    category: 'Spanning Tree (STP)',
                    title: `STP blockiert Port auf ${devName}`,
                    deviceId: ev.deviceId,
                    packetId: pktId,
                    explanation: ev.reason,
                    suggestions: [
                        'Das Blockieren redundanter Pfade durch STP verhindert Layer-2-Broadcast-Stürme und ist in Dreieckstopologien gewollt.',
                        `Falls ein anderer Switch Root Bridge sein soll, senke dort die STP-Priorität (z. B. auf 4096).`,
                    ],
                });
                break;
            case 'ttl-exceeded':
                pushUnique(`ttl|${ev.deviceId}|${ev.packet.dstIp ?? ''}`, {
                    severity: 'warn',
                    category: 'Routing-Schleife / TTL',
                    title: `TTL / Hop-Limit auf ${devName} abgelaufen`,
                    deviceId: ev.deviceId,
                    packetId: pktId,
                    explanation: ev.reason,
                    suggestions: [
                        'Bei Traceroute ist TTL=0 pro Hop normal; bei einem regulären Ping deutet es auf eine Routing-Schleife hin.',
                        'Vergleiche die Next-Hop-Einträge aller beteiligten Router (z. B. mit dem Routen-Diff-Werkzeug).',
                    ],
                });
                break;
            case 'dropped': {
                const lower = ev.reason.toLowerCase();
                if (lower.includes('arp-zeitüberschreitung') || lower.includes('ndp-zeitüberschreitung')) {
                    pushUnique(`arp|${ev.deviceId}|${ev.summary}`, {
                        severity: 'error',
                        category: 'ARP / NDP',
                        title: `${ev.summary} auf ${devName}`,
                        deviceId: ev.deviceId,
                        packetId: pktId,
                        explanation: ev.reason,
                        suggestions: [
                            'Prüfe, ob das Zielgerät eingeschaltet, im gleichen Subnetz/VLAN und über einen aktiven Link erreichbar ist.',
                            'Kontrolliere Subnetzmaske und IP-Adresse des Ziel-Hosts sowie eventuelle Kabelbrüche oder Access-VLAN-Zuordnungen.',
                        ],
                    });
                }
                else if (lower.includes('inaktiv') || lower.includes('unterbrochen') || lower.includes('down')) {
                    pushUnique(`down|${ev.deviceId}|${ev.summary}`, {
                        severity: 'error',
                        category: 'Link / Port Down',
                        title: `${ev.summary} auf ${devName}`,
                        deviceId: ev.deviceId,
                        packetId: pktId,
                        explanation: ev.reason,
                        suggestions: [
                            `Aktiviere die Schnittstelle auf ${devName} ("up" / "no shutdown") oder prüfe, ob der angeschlossene Link getrennt wurde.`,
                        ],
                    });
                }
                break;
            }
            default:
                break;
        }
    }
    // 2. Live Topology & Physical Health Checks
    for (const dev of topology.devices) {
        if (dev.powered === false) {
            pushUnique(`poweroff|${dev.id}`, {
                severity: 'error',
                category: 'Stromversorgung / PSU',
                title: `Gerät ${dev.name} ist stromlos (ausgeschaltet)`,
                deviceId: dev.id,
                explanation: `${dev.name} ist ausgeschaltet (stromlos). Alle Ports und verbundenen Links sind physisch inaktiv und es werden keine Frames verarbeitet.`,
                suggestions: [
                    `Prüfe PDU und Netzteil (PSU) von ${dev.name} in der Ansicht "Physisch" (19"-Rack) und schalte das Gerät dort wieder ein.`,
                ],
            });
        }
    }
    for (const link of topology.links) {
        const devA = devById.get(link.a.deviceId)?.name ?? link.a.deviceId;
        const devB = devById.get(link.b.deviceId)?.name ?? link.b.deviceId;
        if (link.faults?.cableCut) {
            pushUnique(`cut|${link.id}`, {
                severity: 'error',
                category: 'Physischer Link',
                title: `Kabelbruch aktiv auf Link ${link.id} (${devA} ↔ ${devB})`,
                linkId: link.id,
                explanation: `Auf dem Link zwischen ${devA}:${link.a.ifaceId} und ${devB}:${link.b.ifaceId} ist ein Kabelbruch (cableCut) injiziert — es fließen keine Pakete.`,
                suggestions: [
                    'Wähle den Link aus und deaktiviere "Kabel trennen (Cut)" im Link-Inspektor, um die Verbindung wiederherzustellen.',
                ],
            });
        }
        else if (!link.up) {
            pushUnique(`linkdown|${link.id}`, {
                severity: 'warn',
                category: 'Physischer Link',
                title: `Link ${link.id} (${devA} ↔ ${devB}) ist DOWN`,
                linkId: link.id,
                explanation: `Der Link zwischen ${devA}:${link.a.ifaceId} und ${devB}:${link.b.ifaceId} ist administrativ deaktiviert.`,
                suggestions: [
                    'Schalte den Link im Konfig-Reiter wieder auf UP, falls die Trennung nicht absichtlich für einen Failover-Test erfolgte.',
                ],
            });
        }
        if (link.faults?.lossPct && link.faults.lossPct >= 50) {
            pushUnique(`highloss|${link.id}`, {
                severity: 'warn',
                category: 'Fehlerinjektion',
                title: `Hoher Paketverlust (${link.faults.lossPct} %) auf Link ${link.id}`,
                linkId: link.id,
                explanation: `Auf ${devA} ↔ ${devB} werden ${link.faults.lossPct} % aller Pakete deterministisch verworfen.`,
                suggestions: ['Setze die Fehlerinjektion im Link-Inspektor zurück, um normalen Betrieb wiederherzustellen.'],
            });
        }
        if (link.faults?.mtu !== undefined && link.faults.mtu < 1500) {
            pushUnique(`lowmtu|${link.id}`, {
                severity: 'warn',
                category: 'MTU / Fragmentierung',
                title: `Reduzierte MTU (${link.faults.mtu} B) auf Link ${link.id}`,
                linkId: link.id,
                explanation: `Link ${devA} ↔ ${devB} begrenzt Frames auf ${link.faults.mtu} Bytes. Größere Pakete werden verworfen.`,
                suggestions: ['Erhöhe die MTU auf 1500 Bytes oder entferne den MTU-Grenzwert im Link-Inspektor.'],
            });
        }
    }
    // LAG mismatches
    for (const [devId, lags] of lagGroupMap.entries()) {
        const devName = devById.get(devId)?.name ?? devId;
        for (const lag of lags) {
            if (lag.status === 'mismatch') {
                pushUnique(`lag|${devId}|${lag.group}`, {
                    severity: 'error',
                    category: 'LACP / LAG',
                    title: `LAG-Konflikt in ${lag.name} auf ${devName}`,
                    deviceId: devId,
                    explanation: `Die Kanalgruppe ${lag.name} (Modus: ${lag.mode}) konnte nicht ausgehandelt werden (z. B. passive+passive oder unterschiedliche Gegenstellen).`,
                    suggestions: [
                        'Setze mindestens eine Seite auf LACP "active" (active+active oder active+passive) oder beide Seiten statisch auf "on".',
                    ],
                });
            }
        }
    }
    // Missing default gateway on hosts when at least one router exists
    const hasRouter = topology.devices.some((d) => d.type === 'router' || d.type === 'l3switch' || d.type === 'firewall');
    if (hasRouter) {
        for (const dev of topology.devices) {
            if (dev.type !== 'pc' && dev.type !== 'server')
                continue;
            if (dev.powered === false)
                continue;
            const hasIp = dev.interfaces.some((i) => i.up && i.ip && i.mask);
            const hasDefaultRoute = (dev.routes ?? []).some((r) => r.dst === '0.0.0.0' && r.mask === '0.0.0.0');
            if (hasIp && !hasDefaultRoute) {
                pushUnique(`nogw|${dev.id}`, {
                    severity: 'warn',
                    category: 'Routing',
                    title: `Kein Standard-Gateway auf ${dev.name}`,
                    deviceId: dev.id,
                    explanation: `${dev.name} hat eine IPv4-Adresse konfiguriert, aber keine Default-Route (0.0.0.0/0). Kommunikation in fremde Subnetze schlägt fehl.`,
                    suggestions: [
                        `Trage im Konfig-Reiter von ${dev.name} die Router-IP des lokalen Subnetzes als Standard-Gateway ein.`,
                    ],
                });
            }
        }
    }
    return diagnoses;
}
