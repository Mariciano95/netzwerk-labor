import { formatCidr, intToIp, ipToInt, isValidIpv4, isValidMask, maskToPrefix, networkAddress, parseCidr, } from './ip.js';
import { isValidIpv6, macToLinkLocal } from './ipv6.js';
import { execStandardExt, EXT_HELP_LINES } from './cli-ext.js';
export function createCliSession() {
    return { classicMode: 'user' };
}
export function isHostDevice(device) {
    return device.type === 'pc' || device.type === 'server';
}
function tokenize(input) {
    return input.trim().split(/\s+/).filter(Boolean);
}
function findInterface(device, token) {
    const lower = token.toLowerCase();
    // The displayed name wins; the internal id is only a fallback (renames cannot clash)
    return (device.interfaces.find((i) => i.name.toLowerCase() === lower) ??
        device.interfaces.find((i) => i.id.toLowerCase() === lower));
}
function resolveHostOrIp(ctx, target) {
    if (isValidIpv4(target))
        return { ip: target };
    if (target.toLowerCase() === 'localhost')
        return { ip: '127.0.0.1', resolvedName: 'localhost' };
    const lower = target.toLowerCase().replace(/\.local$|\.lan$/, '');
    for (const dev of ctx.getAllDevices()) {
        if (dev.name.toLowerCase() === lower || dev.id.toLowerCase() === lower) {
            const firstIp = dev.interfaces.find((i) => i.ip)?.ip;
            if (firstIp)
                return { ip: firstIp, resolvedName: dev.name };
        }
    }
    return { ip: null };
}
function formatInterfacesTable(ctx, device) {
    const links = ctx.getLinksForDevice(device.id);
    const lines = [
        'Interface  Status  Link   IP-Adresse          MAC-Adresse        Gegenstelle / Info',
        '---------  ------  -----  ------------------  -----------------  ------------------',
    ];
    for (const iface of device.interfaces) {
        const linkInfo = links.find((l) => l.localIfaceId === (iface.parentId ?? iface.id));
        const admin = iface.up ? 'up' : 'down';
        const linkState = iface.isSvi
            ? 'svi'
            : linkInfo
                ? linkInfo.link.up
                    ? 'up'
                    : 'down'
                : '—';
        const ipStr = iface.ip && iface.mask ? formatCidr(iface.ip, iface.mask) : '—';
        const peer = iface.isSvi
            ? `SVI VLAN ${iface.vlanId ?? '?'}`
            : iface.parentId
                ? `ROAS VLAN ${iface.vlanId ?? '?'} (${iface.parentId})`
                : linkInfo?.peerDevice
                    ? `${linkInfo.peerDevice.name}:${linkInfo.peerIfaceId}`
                    : 'nicht verbunden';
        lines.push(`${iface.name.padEnd(9)}  ${admin.padEnd(6)}  ${linkState.padEnd(5)}  ${ipStr.padEnd(18)}  ${iface.mac}  ${peer}`);
    }
    return lines;
}
function formatRoutesTable(ctx, device) {
    const routes = ctx.getRoutes(device.id);
    if (routes.length === 0) {
        return ['Routing-Tabelle ist leer.'];
    }
    const lines = [
        'Typ  Zielnetz            Next-Hop         Interface  AD   Metrik',
        '---  ------------------  ---------------  ---------  ---  ------',
    ];
    for (const r of routes) {
        const code = r.type === 'connected' ? 'C' : r.type === 'ospf' ? 'O' : 'S';
        const ad = r.ad ?? (r.type === 'connected' ? 0 : r.type === 'ospf' ? 110 : 1);
        const cidr = `${r.dst}/${r.prefix}`;
        const nh = r.nextHop ?? 'direkt verbunden';
        const iface = r.ifaceName ?? r.ifaceId ?? '—';
        lines.push(`${code.padEnd(3)}  ${cidr.padEnd(18)}  ${nh.padEnd(15)}  ${iface.padEnd(9)}  ${String(ad).padEnd(3)}  ${r.metric}`);
    }
    return lines;
}
function formatOspfNeighborsTable(ctx, device) {
    if (!device.ospf?.enabled) {
        return ['OSPF ist auf diesem Gerät nicht aktiviert.'];
    }
    const neighbors = ctx.getOspfNeighbors(device.id);
    if (neighbors.length === 0) {
        return ['Keine OSPF-Nachbarn gefunden (Area 0).'];
    }
    const lines = [
        'Router-ID        Nachbar-IP       Interface  Area  Status  Kosten',
        '---------------  ---------------  ---------  ----  ------  ------',
    ];
    for (const n of neighbors) {
        lines.push(`${n.routerId.padEnd(15)}  ${n.ip.padEnd(15)}  ${n.iface.padEnd(9)}  ${String(n.area).padEnd(4)}  ${n.state.padEnd(6)}  ${n.cost}`);
    }
    return lines;
}
function formatDhcpLeasesTable(ctx, device) {
    const leases = ctx.getDhcpLeases(device.id);
    if (leases.length === 0) {
        return ['Keine aktiven DHCP-Leases auf diesem Gerät.'];
    }
    const lines = [
        'IP-Adresse       MAC-Adresse        Hostname        Pool',
        '---------------  -----------------  --------------  ------------',
    ];
    for (const l of leases) {
        lines.push(`${l.ip.padEnd(15)}  ${l.mac}  ${l.hostname.padEnd(14)}  ${l.pool}`);
    }
    return lines;
}
function formatDnsRecordsTable(device) {
    const recs = device.dnsRecords ?? [];
    if (recs.length === 0) {
        return ['Keine DNS-Einträge auf diesem Gerät konfiguriert.'];
    }
    const lines = [
        'Name                      Typ    TTL    Wert',
        '------------------------  -----  -----  -------------------------',
    ];
    for (const r of recs) {
        lines.push(`${r.name.padEnd(24)}  ${r.type.padEnd(5)}  ${String(r.ttl ?? 300).padEnd(5)}  ${r.value}`);
    }
    return lines;
}
function formatNatTable(ctx, device) {
    const entries = ctx.getNatTranslations(device.id);
    if (entries.length === 0) {
        return ['Keine aktiven NAT/PAT-Übersetzungen vorhanden.'];
    }
    const lines = [
        'Proto  Inside Local           Inside Global          Outside',
        '-----  ---------------------  ---------------------  ---------------------',
    ];
    for (const e of entries) {
        const il = `${e.insideLocal}:${e.insideLocalPort}`;
        const ig = `${e.insideGlobal}:${e.insideGlobalPort}`;
        const out = e.outsidePort ? `${e.outsideIp}:${e.outsidePort}` : e.outsideIp;
        lines.push(`${e.protocol.padEnd(5)}  ${il.padEnd(21)}  ${ig.padEnd(21)}  ${out}`);
    }
    return lines;
}
function formatAclsTable(ctx, device) {
    const acls = ctx.getAclsWithHits(device.id);
    if (acls.length === 0) {
        return ['Keine Access Control Lists (ACLs) konfiguriert.'];
    }
    const lines = [];
    for (const acl of acls) {
        const bindings = acl.boundInterfaces.length > 0
            ? ` [gebunden: ${acl.boundInterfaces.map((b) => `${b.ifaceId} ${b.direction}`).join(', ')}]`
            : '';
        lines.push(`ACL ${acl.name}${bindings}`);
        for (const r of acl.rules) {
            const portStr = r.dstPort !== undefined ? ` eq ${r.dstPort}` : '';
            lines.push(`  ${String(r.ruleNumber).padStart(2)} ${r.action.padEnd(6)} ${r.protocol.padEnd(4)} ${r.src} → ${r.dst}${portStr}  (${r.hits} Treffer)`);
        }
        lines.push(`  -- deny   any  any → any  (${acl.implicitDenyHits} Treffer, implizit)`);
    }
    return lines;
}
function formatIpv6InterfacesTable(device) {
    const lines = [
        'Interface  Status  Global IPv6                      Link-Local                    RA-Prefix',
        '---------  ------  -------------------------------  ----------------------------  ------------------',
    ];
    for (const iface of device.interfaces) {
        const st = iface.up ? 'up' : 'down';
        const g6 = iface.ipv6 ?? '—';
        const ll = iface.ipv6LinkLocal ?? (iface.up ? macToLinkLocal(iface.mac) : '—');
        const ra = iface.raPrefix ?? '—';
        lines.push(`${iface.name.padEnd(9)}  ${st.padEnd(6)}  ${g6.padEnd(31)}  ${ll.padEnd(28)}  ${ra}`);
    }
    return lines;
}
function formatIpv6RoutesTable(ctx, device) {
    const routes = ctx.getIpv6Routes(device.id);
    if (routes.length === 0) {
        return ['IPv6-Routing-Tabelle ist leer.'];
    }
    const lines = [
        'Typ  Präfix                         Next-Hop                      Interface  Metrik',
        '---  -----------------------------  ----------------------------  ---------  ------',
    ];
    for (const r of routes) {
        const code = r.type === 'connected' ? 'C' : r.type === 'ospf' ? 'O' : 'S';
        const nh = r.nextHop ?? 'direkt verbunden';
        const iface = r.ifaceName ?? r.ifaceId ?? '—';
        lines.push(`${code.padEnd(3)}  ${r.dst.padEnd(29)}  ${nh.padEnd(28)}  ${iface.padEnd(9)}  ${r.metric}`);
    }
    return lines;
}
function formatIpv6NeighborsTable(ctx, device) {
    const entries = ctx.getIpv6Neighbors(device.id);
    if (entries.length === 0) {
        return ['IPv6-Nachbartabelle (NDP) ist leer.'];
    }
    const lines = [
        'IPv6-Adresse                    MAC-Adresse        Interface  Status',
        '------------------------------  -----------------  ---------  ---------',
    ];
    for (const e of entries) {
        lines.push(`${e.ip.padEnd(30)}  ${e.mac}  ${e.ifaceName.padEnd(9)}  ${e.state}`);
    }
    return lines;
}
function parseMaskOrWildcard(token) {
    if (!isValidIpv4(token))
        return null;
    if (isValidMask(token))
        return token.trim();
    const inv = (~ipToInt(token)) >>> 0;
    const candidate = intToIp(inv);
    return isValidMask(candidate) ? candidate : null;
}
function parseCurlTarget(raw) {
    let s = raw.trim();
    if (!s)
        return null;
    let defaultPort = 80;
    if (/^https:\/\//i.test(s)) {
        defaultPort = 443;
        s = s.replace(/^https:\/\//i, '');
    }
    else if (/^http:\/\//i.test(s)) {
        defaultPort = 80;
        s = s.replace(/^http:\/\//i, '');
    }
    s = s.split('/')[0];
    if (!s)
        return null;
    // Bracketed IPv6: [2001:db8::1]:8080
    const v6Match = /^\[([^\]]+)\](?::(\d+))?$/.exec(s);
    if (v6Match) {
        const port = v6Match[2] ? Number(v6Match[2]) : defaultPort;
        return Number.isInteger(port) && port >= 1 && port <= 65535
            ? { host: v6Match[1], port }
            : null;
    }
    if (isValidIpv6(s)) {
        return { host: s, port: defaultPort };
    }
    const colonIdx = s.lastIndexOf(':');
    if (colonIdx !== -1 && /^\d+$/.test(s.slice(colonIdx + 1))) {
        const host = s.slice(0, colonIdx);
        const port = Number(s.slice(colonIdx + 1));
        return host && Number.isInteger(port) && port >= 1 && port <= 65535
            ? { host, port }
            : null;
    }
    return { host: s, port: defaultPort };
}
function formatArpTable(ctx, device) {
    const entries = ctx.getArpTable(device.id);
    if (entries.length === 0) {
        return ['ARP-Cache ist leer.'];
    }
    const now = ctx.getTime();
    const lines = [
        'IP-Adresse       MAC-Adresse        Interface  Alter    Status',
        '---------------  -----------------  ---------  -------  ---------',
    ];
    for (const e of entries) {
        const ageSec = Math.max(0, Math.round((now - e.learnedAtMs) / 1000));
        lines.push(`${e.ip.padEnd(15)}  ${e.mac}  ${e.ifaceName.padEnd(9)}  ${(`${ageSec}s`).padEnd(7)}  ${e.state}`);
    }
    return lines;
}
function formatMacTable(ctx, device, filterVlan) {
    let entries = ctx.getMacTable(device.id);
    if (filterVlan !== undefined) {
        entries = entries.filter((e) => e.vlan === filterVlan);
    }
    if (entries.length === 0) {
        return [
            filterVlan !== undefined
                ? `MAC-Adresstabelle ist für VLAN ${filterVlan} leer.`
                : 'MAC-Adresstabelle ist leer.',
        ];
    }
    const now = ctx.getTime();
    const lines = [
        'VLAN  MAC-Adresse        Port       Typ      Alter',
        '----  -----------------  ---------  -------  -----',
    ];
    for (const e of entries) {
        const ageSec = Math.max(0, Math.round((now - e.learnedAtMs) / 1000));
        lines.push(`${String(e.vlan).padEnd(4)}  ${e.mac}  ${e.iface.padEnd(9)}  dynam.   ${ageSec}s`);
    }
    return lines;
}
function parseAllowedVlansToken(raw) {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed)
        return null;
    if (trimmed === 'all')
        return 'all';
    const parts = trimmed.split(',');
    const out = new Set();
    for (const part of parts) {
        const p = part.trim();
        if (!p)
            return null;
        if (/^\d+-\d+$/.test(p)) {
            const [startStr, endStr] = p.split('-');
            const start = Number(startStr);
            const end = Number(endStr);
            if (!Number.isInteger(start) ||
                !Number.isInteger(end) ||
                start < 1 ||
                end > 4094 ||
                start > end ||
                end - start > 512) {
                return null;
            }
            for (let v = start; v <= end; v++)
                out.add(v);
        }
        else if (/^\d+$/.test(p)) {
            const v = Number(p);
            if (!Number.isInteger(v) || v < 1 || v > 4094)
                return null;
            out.add(v);
        }
        else {
            return null;
        }
    }
    return Array.from(out).sort((a, b) => a - b);
}
function formatVlansTable(ctx, device) {
    const vlans = ctx.getVlans(device.id);
    if (vlans.length === 0) {
        return ['Dieses Gerät besitzt keine VLAN-Datenbank.'];
    }
    const lines = [
        'VLAN  Name                Status  Ports',
        '----  ------------------  ------  -------------------------',
    ];
    for (const v of vlans) {
        const ports = device.interfaces
            .filter((iface) => (iface.switchportMode ?? 'access') === 'access' && (iface.accessVlan ?? 1) === v.id)
            .map((iface) => iface.name);
        lines.push(`${String(v.id).padEnd(4)}  ${v.name.padEnd(18)}  active  ${ports.length > 0 ? ports.join(', ') : '—'}`);
    }
    return lines;
}
function formatTrunksTable(ctx, device) {
    if (device.type !== 'switch' && device.type !== 'l3switch') {
        return ['Dieses Gerät unterstützt keine 802.1Q-Trunks.'];
    }
    const trunks = device.interfaces.filter((i) => i.switchportMode === 'trunk');
    if (trunks.length === 0) {
        return ['Keine 802.1Q-Trunk-Ports konfiguriert.'];
    }
    const links = ctx.getLinksForDevice(device.id);
    const lines = [
        'Port       Modus   Kapselung  Status    Native  Erlaubte VLANs',
        '---------  ------  ---------  --------  ------  ------------------',
    ];
    for (const iface of trunks) {
        const linkInfo = links.find((l) => l.localIfaceId === iface.id);
        const active = iface.up && Boolean(linkInfo && linkInfo.link.up);
        const nativeVlan = iface.nativeVlan ?? 1;
        const allowed = iface.allowedVlans === undefined || iface.allowedVlans === 'all'
            ? 'all (1-4094)'
            : iface.allowedVlans.join(',');
        lines.push(`${iface.name.padEnd(9)}  on      802.1q     ${(active ? 'trunking' : 'down').padEnd(8)}  ${String(nativeVlan).padEnd(6)}  ${allowed}`);
    }
    return lines;
}
function formatStpTable(ctx, device) {
    const stp = ctx.getStpState(device.id);
    if (!stp) {
        return ['Dieses Gerät unterstützt kein Spanning Tree Protocol (STP).'];
    }
    const rootDev = ctx.getDevice(stp.rootDeviceId);
    const rootLabel = rootDev ? `${rootDev.name} (${stp.rootBridgeId})` : stp.rootBridgeId;
    const lines = [
        `STP-Status:   ${stp.enabled ? 'aktiv' : 'deaktiviert'}`,
        `Bridge-ID:    ${stp.bridgeId} (Priorität ${stp.priority})`,
        `Root Bridge:  ${stp.isRoot ? 'Dieses Gerät ist Root Bridge' : rootLabel}`,
        `Root-Kosten:  ${stp.rootCost}${stp.rootPort ? `  (Root-Port: ${stp.rootPort})` : ''}`,
        '',
        'Port       Logisch    Rolle  Zustand     Kosten',
        '---------  ---------  -----  ----------  ------',
    ];
    for (const iface of device.interfaces) {
        const p = stp.ports[iface.id];
        if (!p)
            continue;
        lines.push(`${p.portId.padEnd(9)}  ${p.logicalPort.padEnd(9)}  ${p.role.padEnd(5)}  ${p.state.padEnd(10)}  ${p.cost}`);
    }
    return lines;
}
function formatLagTable(ctx, device) {
    const groups = ctx.getLagGroups(device.id);
    if (groups.length === 0) {
        return ['Keine Link-Aggregation-Gruppen (LAG) konfiguriert.'];
    }
    const lines = [
        'Kanal  Modus    Status    Bandbreite  Mitglieder (aktiv)         Gegenstelle',
        '-----  -------  --------  ----------  -------------------------  -----------',
    ];
    for (const g of groups) {
        const peer = g.peerDeviceId ? ctx.getDevice(g.peerDeviceId)?.name ?? g.peerDeviceId : '—';
        const memberStr = g.members
            .map((m) => (g.activeMembers.includes(m) ? `${m}(P)` : g.suspendedMembers?.includes(m) ? `${m}(s)` : `${m}(D)`))
            .join(', ');
        lines.push(`${g.name.padEnd(5)}  ${g.mode.padEnd(7)}  ${g.status.padEnd(8)}  ${(`${g.speedMbps} Mbps`).padEnd(10)}  ${memberStr.padEnd(25)}  ${peer}`);
    }
    lines.push('', 'P = gebündelt, D = down/nicht ausgehandelt, s = ausgesetzt (Geschwindigkeit oder VLAN weicht ab)');
    return lines;
}
function parsePingCommand(tokens) {
    let count = 4;
    let target;
    for (let i = 1; i < tokens.length; i++) {
        const t = tokens[i];
        if (t === '-c') {
            const next = tokens[i + 1];
            if (!next || !/^\d+$/.test(next)) {
                return { count, error: 'Ungültiger Wert für -c (erwartet positive Ganzzahl).' };
            }
            count = Math.min(20, Math.max(1, Number(next)));
            i++;
        }
        else if (!t.startsWith('-')) {
            target = t;
        }
    }
    if (!target) {
        return { count, error: 'Verwendung: ping [-c Anzahl] <Ziel-IP|Hostname>' };
    }
    return { target, count };
}
function parseTracerouteCommand(tokens) {
    let maxHops = 15;
    let target;
    for (let i = 1; i < tokens.length; i++) {
        const t = tokens[i];
        if (t === '-m') {
            const next = tokens[i + 1];
            if (!next || !/^\d+$/.test(next)) {
                return { maxHops, error: 'Ungültiger Wert für -m (erwartet Ganzzahl).' };
            }
            maxHops = Math.min(30, Math.max(1, Number(next)));
            i++;
        }
        else if (!t.startsWith('-')) {
            target = t;
        }
    }
    if (!target) {
        return { maxHops, error: 'Verwendung: traceroute <Ziel-IP|Hostname>' };
    }
    return { target, maxHops };
}
function runPingCli(ctx, device, tokens, prompt, dialect) {
    const parsed = parsePingCommand(tokens);
    if (parsed.error || !parsed.target) {
        return { ok: false, lines: [parsed.error ?? 'Ziel fehlt.'], prompt, dialect };
    }
    const rawTarget = parsed.target.trim();
    let targetForPing = rawTarget;
    if (!isValidIpv4(rawTarget) && !isValidIpv6(rawTarget)) {
        if (device.dnsServer) {
            // Let simulation engine perform real UDP/53 DNS resolution before pinging
            targetForPing = rawTarget;
        }
        else {
            const resolved = resolveHostOrIp(ctx, rawTarget);
            if (!resolved.ip) {
                return {
                    ok: false,
                    lines: [`Ziel "${rawTarget}" konnte nicht aufgelöst werden.`],
                    prompt,
                    dialect,
                };
            }
            targetForPing = resolved.ip;
        }
    }
    const res = ctx.ping(device.id, targetForPing, { count: parsed.count });
    if (!res.ok) {
        return { ok: false, lines: [res.error ?? 'Ping fehlgeschlagen.'], prompt, dialect };
    }
    return { ok: true, lines: [], prompt, async: true, dialect };
}
function runTracerouteCli(ctx, device, tokens, prompt, dialect) {
    const parsed = parseTracerouteCommand(tokens);
    if (parsed.error || !parsed.target) {
        return { ok: false, lines: [parsed.error ?? 'Ziel fehlt.'], prompt, dialect };
    }
    const resolved = resolveHostOrIp(ctx, parsed.target);
    if (!resolved.ip) {
        return {
            ok: false,
            lines: [`Ziel "${parsed.target}" konnte nicht aufgelöst werden.`],
            prompt,
            dialect,
        };
    }
    const res = ctx.traceroute(device.id, resolved.ip, { maxHops: parsed.maxHops });
    if (!res.ok) {
        return { ok: false, lines: [res.error ?? 'Traceroute fehlgeschlagen.'], prompt, dialect };
    }
    return { ok: true, lines: [], prompt, async: true, dialect };
}
/* ==========================================================================
 * Linux Host Shell (pc, server)
 * ========================================================================== */
function getLinuxPrompt(device) {
    return `user@${device.name.toLowerCase()}:~$ `;
}
const LINUX_COMMANDS = [
    'ip addr',
    'ip addr add',
    'ip addr del',
    'ip -6 addr',
    'ip -6 route',
    'ip -6 neigh',
    'ip link',
    'ip link set',
    'ip route',
    'ip route add',
    'ip route del',
    'ip neigh',
    'arp -a',
    'dhclient',
    'slaac',
    'curl',
    'ping',
    'ping6',
    'traceroute',
    'ss',
    'nslookup',
    'dig',
    'hostname',
    'clear',
    'help',
];
function getLinuxCompletions(device, partial) {
    const trimmed = partial.trimStart();
    const lower = trimmed.toLowerCase();
    if (!lower)
        return LINUX_COMMANDS.slice();
    const matches = new Set();
    for (const cmd of LINUX_COMMANDS) {
        if (cmd.startsWith(lower))
            matches.add(cmd);
    }
    // Complete interface names after "dev ", "ip link set ", "dhclient ", or "slaac "
    if (/(?:dev|ip link set|dhclient|slaac)\s+\S*$/i.test(trimmed)) {
        const prefix = trimmed.replace(/\S*$/, '');
        const last = trimmed.slice(prefix.length).toLowerCase();
        for (const iface of device.interfaces) {
            if (iface.name.toLowerCase().startsWith(last)) {
                matches.add(`${prefix}${iface.name}`);
            }
        }
    }
    return Array.from(matches).sort();
}
function execLinuxShell(ctx, device, rawInput, dialect) {
    const prompt = getLinuxPrompt(device);
    const tokens = tokenize(rawInput);
    if (tokens.length === 0) {
        return { ok: true, lines: [], prompt, dialect };
    }
    const cmd = tokens[0].toLowerCase();
    if (cmd === 'clear') {
        return { ok: true, lines: [], prompt, clear: true, dialect };
    }
    if (cmd === 'help' || cmd === '?') {
        return {
            ok: true,
            prompt,
            dialect,
            lines: [
                'Linux-Host-Shell — verfügbare Befehle:',
                '  ip addr | ip a | ip -6 addr         IPv4-/IPv6-Adressen anzeigen',
                '  ip addr add <ip/prefix> dev <if>    IPv4-Adresse hinzufügen',
                '  ip -6 addr add <cidr> dev <if>      IPv6-Adresse hinzufügen',
                '  ip link | ip link set <if> up|down  Link-Status anzeigen/ändern',
                '  ip route | ip r | ip -6 route       IPv4-/IPv6-Routing-Tabelle anzeigen',
                '  ip route add <cidr|default> via <gw> Statische IPv4-Route hinzufügen',
                '  ip -6 route add <cidr|default> via <gw> Statische IPv6-Route hinzufügen',
                '  ip neigh | arp -a | ip -6 neigh     ARP- bzw. IPv6-NDP-Nachbartabelle',
                '  dhclient [if]                       DHCP-Lease (DORA) anfordern',
                '  slaac [if]                          IPv6-SLAAC (RS/RA) anstoßen',
                '  nslookup <name> [typ] | dig <name>  DNS-Abfrage (UDP/53 oder lokal)',
                '  curl <host[:port]|url>              TCP/HTTP-Verbindungstest starten',
                '  ping [-c N] <ip|ipv6|host>          ICMP / ICMPv6 Echo-Anfragen senden',
                '  ping6 [-c N] <ipv6>                 ICMPv6 Echo-Anfragen senden',
                '  traceroute <ip|host>                Pfad (Hops) zum Ziel ermitteln',
                '  ss                                  Aktive Sockets anzeigen',
                '  hostname [name]                     Hostname anzeigen oder ändern',
                '  clear | help | ?                    Konsole leeren / Hilfe',
            ],
        };
    }
    if (cmd === 'hostname') {
        if (tokens.length === 1) {
            return { ok: true, lines: [device.name], prompt, dialect };
        }
        const newName = tokens[1].trim();
        if (!newName) {
            return { ok: false, lines: ['Ungültiger Hostname.'], prompt, dialect };
        }
        ctx.updateDevice(device.id, { name: newName });
        const updated = ctx.getDevice(device.id) ?? device;
        return {
            ok: true,
            lines: [`Hostname auf "${updated.name}" gesetzt.`],
            prompt: getLinuxPrompt(updated),
            dialect,
        };
    }
    if (cmd === 'ping' || cmd === 'ping6') {
        return runPingCli(ctx, device, tokens, prompt, dialect);
    }
    if (cmd === 'traceroute') {
        return runTracerouteCli(ctx, device, tokens, prompt, dialect);
    }
    if (cmd === 'dhclient') {
        const ifName = tokens[1] && !tokens[1].startsWith('-') ? tokens[1] : undefined;
        const res = ctx.requestDhcp(device.id, ifName);
        if (!res.ok) {
            return { ok: false, lines: [res.error ?? 'DHCP-Anforderung fehlgeschlagen.'], prompt, dialect };
        }
        return { ok: true, lines: [], prompt, async: true, dialect };
    }
    if (cmd === 'slaac') {
        const ifName = tokens[1] && !tokens[1].startsWith('-') ? tokens[1] : undefined;
        const res = ctx.triggerSlaac(device.id, ifName);
        if (!res.ok) {
            return { ok: false, lines: [res.error ?? 'SLAAC fehlgeschlagen.'], prompt, dialect };
        }
        return { ok: true, lines: [], prompt, async: true, dialect };
    }
    if (cmd === 'curl') {
        const targetRaw = tokens.slice(1).find((t) => !t.startsWith('-'));
        if (!targetRaw) {
            return {
                ok: false,
                lines: ['Verwendung: curl <host[:port]|http://host[:port]>'],
                prompt,
                dialect,
            };
        }
        const parsed = parseCurlTarget(targetRaw);
        if (!parsed) {
            return { ok: false, lines: [`Ungültiges Ziel für curl: "${targetRaw}".`], prompt, dialect };
        }
        const res = ctx.testTcp(device.id, parsed.host, parsed.port);
        if (!res.ok) {
            return { ok: false, lines: [res.error ?? 'TCP/HTTP-Test fehlgeschlagen.'], prompt, dialect };
        }
        return { ok: true, lines: [], prompt, async: true, dialect };
    }
    if (cmd === 'arp') {
        const entries = ctx.getArpTable(device.id);
        if (entries.length === 0) {
            return { ok: true, lines: ['Keine Einträge im ARP-Cache.'], prompt, dialect };
        }
        const lines = entries.map((e) => `? (${e.ip}) at ${e.mac} [ether] on ${e.ifaceName}`);
        return { ok: true, lines, prompt, dialect };
    }
    if (cmd === 'ss') {
        const lines = ['Netid  State   Local Address:Port   Peer Address:Port'];
        if (device.type === 'server') {
            const ip = device.interfaces.find((i) => i.ip)?.ip ?? '0.0.0.0';
            lines.push(`tcp    LISTEN  ${ip}:22`.padEnd(36) + '0.0.0.0:*');
            lines.push(`tcp    LISTEN  ${ip}:80`.padEnd(36) + '0.0.0.0:*');
            lines.push(`tcp    LISTEN  ${ip}:443`.padEnd(36) + '0.0.0.0:*');
            lines.push(`udp    UNCONN  ${ip}:53`.padEnd(36) + '0.0.0.0:*');
        }
        else {
            lines.push('(keine lauschenden Server-Sockets auf diesem Endgerät)');
        }
        return { ok: true, lines, prompt, dialect };
    }
    if (cmd === 'nslookup' || cmd === 'dig') {
        const target = tokens[1];
        if (!target) {
            return { ok: false, lines: [`Verwendung: ${cmd} <Hostname> [A|AAAA|CNAME]`], prompt, dialect };
        }
        const typeTok = tokens[2]?.toUpperCase();
        const qtype = typeTok === 'AAAA' || typeTok === 'CNAME' ? typeTok : 'A';
        // Use real UDP/53 DNS query when a DNS server is configured on this host
        if (device.dnsServer) {
            const res = ctx.dnsLookup(device.id, target, qtype);
            if (!res.ok) {
                return { ok: false, lines: [res.error ?? 'DNS-Abfrage fehlgeschlagen.'], prompt, dialect };
            }
            return { ok: true, lines: [], prompt, async: true, dialect };
        }
        const resolved = resolveHostOrIp(ctx, target);
        if (cmd === 'nslookup') {
            if (!resolved.ip) {
                return {
                    ok: false,
                    lines: [
                        'Server:    127.0.0.53',
                        'Address:   127.0.0.53#53',
                        '',
                        `** server can't find ${target}: NXDOMAIN`,
                    ],
                    prompt,
                    dialect,
                };
            }
            return {
                ok: true,
                lines: [
                    'Server:    127.0.0.53',
                    'Address:   127.0.0.53#53',
                    '',
                    `Name:      ${resolved.resolvedName ?? target}`,
                    `Address:   ${resolved.ip}`,
                ],
                prompt,
                dialect,
            };
        }
        else {
            if (!resolved.ip) {
                return {
                    ok: false,
                    lines: [
                        `;; ->>HEADER<<- opcode: QUERY, status: NXDOMAIN`,
                        `;; QUESTION SECTION:`,
                        `;${target}.                    IN      A`,
                    ],
                    prompt,
                    dialect,
                };
            }
            return {
                ok: true,
                lines: [
                    `;; ->>HEADER<<- opcode: QUERY, status: NOERROR`,
                    `;; ANSWER SECTION:`,
                    `${(resolved.resolvedName ?? target).padEnd(24)} 300     IN      A       ${resolved.ip}`,
                ],
                prompt,
                dialect,
            };
        }
    }
    if (cmd === 'ip') {
        const isV6Flag = tokens[1] === '-6';
        const subIdx = isV6Flag ? 2 : 1;
        const sub = (tokens[subIdx] ?? '').toLowerCase();
        if (isV6Flag) {
            if (sub === 'a' || sub === 'addr' || sub === 'address') {
                const action = (tokens[subIdx + 1] ?? 'show').toLowerCase();
                if (action === 'show') {
                    const lines = [
                        '1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 state UNKNOWN',
                        '    inet6 ::1/128 scope host',
                    ];
                    device.interfaces.forEach((iface, idx) => {
                        lines.push(`${idx + 2}: ${iface.name}: <${iface.up ? 'UP' : 'DOWN'}> mtu 1500`);
                        if (iface.ipv6) {
                            lines.push(`    inet6 ${iface.ipv6} scope global`);
                        }
                        const ll = iface.ipv6LinkLocal ?? (iface.up ? macToLinkLocal(iface.mac) : undefined);
                        if (ll) {
                            lines.push(`    inet6 ${ll}/64 scope link`);
                        }
                    });
                    return { ok: true, lines, prompt, dialect };
                }
                if (action === 'add' || action === 'del' || action === 'delete') {
                    const cidrStr = tokens[subIdx + 2];
                    const devIdx = tokens.indexOf('dev');
                    const ifName = devIdx !== -1 ? tokens[devIdx + 1] : undefined;
                    if (!cidrStr || !ifName) {
                        return {
                            ok: false,
                            lines: [`Verwendung: ip -6 addr ${action} <ipv6/prefix> dev <interface>`],
                            prompt,
                            dialect,
                        };
                    }
                    const iface = findInterface(device, ifName);
                    if (!iface) {
                        return { ok: false, lines: [`Schnittstelle "${ifName}" nicht gefunden.`], prompt, dialect };
                    }
                    const res = action === 'add'
                        ? ctx.configureIpv6(device.id, iface.id, { ipv6: cidrStr })
                        : ctx.configureIpv6(device.id, iface.id, { ipv6: null });
                    return {
                        ok: res.ok,
                        lines: [
                            res.ok
                                ? action === 'add'
                                    ? `IPv6-Adresse ${cidrStr} auf ${iface.name} gesetzt.`
                                    : `IPv6-Adresse auf ${iface.name} entfernt.`
                                : res.error ?? 'Fehler.',
                        ],
                        prompt,
                        dialect,
                    };
                }
            }
            if (sub === 'r' || sub === 'route') {
                const action = (tokens[subIdx + 1] ?? 'show').toLowerCase();
                if (action === 'show') {
                    const routes6 = ctx.getIpv6Routes(device.id);
                    if (routes6.length === 0) {
                        return { ok: true, lines: ['(keine IPv6-Routen)'], prompt, dialect };
                    }
                    const lines = routes6.map((r) => {
                        const dest = r.prefix === 0 ? 'default' : r.dst;
                        const via = r.nextHop ? ` via ${r.nextHop}` : '';
                        const dev = r.ifaceName ? ` dev ${r.ifaceName}` : '';
                        return `${dest}${via}${dev} proto ${r.type}`;
                    });
                    return { ok: true, lines, prompt, dialect };
                }
                if (action === 'add') {
                    const dstTok = tokens[subIdx + 2];
                    const viaIdx = tokens.indexOf('via');
                    const devIdx = tokens.indexOf('dev');
                    const gw = viaIdx !== -1 ? tokens[viaIdx + 1] : undefined;
                    const devName = devIdx !== -1 ? tokens[devIdx + 1] : undefined;
                    if (!dstTok || (!gw && !devName)) {
                        return {
                            ok: false,
                            lines: ['Verwendung: ip -6 route add <cidr|default> via <gw> [dev <if>]'],
                            prompt,
                            dialect,
                        };
                    }
                    const dst = dstTok === 'default' ? '::/0' : dstTok;
                    const res = ctx.addRoute6(device.id, {
                        dst,
                        ...(gw ? { nextHop: gw } : {}),
                        ...(devName ? { iface: devName } : {}),
                    });
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `IPv6-Route ${dst} hinzugefügt.` : res.error ?? 'Fehler.'],
                        prompt,
                        dialect,
                    };
                }
                if (action === 'del' || action === 'delete') {
                    const dstTok = tokens[subIdx + 2];
                    if (!dstTok) {
                        return { ok: false, lines: ['Verwendung: ip -6 route del <cidr|default>'], prompt, dialect };
                    }
                    const dst = dstTok === 'default' ? '::/0' : dstTok;
                    const res = ctx.removeRoute6(device.id, dst);
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `IPv6-Route ${dst} entfernt.` : res.error ?? 'Fehler.'],
                        prompt,
                        dialect,
                    };
                }
            }
            if (sub === 'n' || sub === 'neigh' || sub === 'neighbor') {
                const entries = ctx.getIpv6Neighbors(device.id);
                if (entries.length === 0) {
                    return { ok: true, lines: ['(keine IPv6-NDP-Nachbarn)'], prompt, dialect };
                }
                const lines = entries.map((e) => `${e.ip} dev ${e.ifaceName} lladdr ${e.mac} ${e.state.toUpperCase()}`);
                return { ok: true, lines, prompt, dialect };
            }
            return {
                ok: false,
                lines: ['Verwendung: ip -6 [addr|route|neigh] ...'],
                prompt,
                dialect,
            };
        }
        // ip addr / ip a
        if (sub === 'a' || sub === 'addr' || sub === 'address') {
            const action = (tokens[2] ?? 'show').toLowerCase();
            if (action === 'show') {
                const links = ctx.getLinksForDevice(device.id);
                const lines = [
                    '1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 state UNKNOWN',
                    '    inet 127.0.0.1/8 scope host lo',
                    '    inet6 ::1/128 scope host',
                ];
                device.interfaces.forEach((iface, idx) => {
                    const linkInfo = links.find((l) => l.localIfaceId === iface.id);
                    const linkUp = Boolean(linkInfo && linkInfo.link.up);
                    const flags = iface.up
                        ? linkUp
                            ? 'BROADCAST,MULTICAST,UP,LOWER_UP'
                            : 'NO-CARRIER,BROADCAST,MULTICAST,UP'
                        : 'BROADCAST,MULTICAST';
                    const state = iface.up ? (linkUp ? 'UP' : 'DOWN') : 'DOWN';
                    lines.push(`${idx + 2}: ${iface.name}: <${flags}> mtu 1500 state ${state}`);
                    lines.push(`    link/ether ${iface.mac} brd ff:ff:ff:ff:ff:ff`);
                    if (iface.ip && iface.mask) {
                        lines.push(`    inet ${formatCidr(iface.ip, iface.mask)} scope global ${iface.name}`);
                    }
                    if (iface.ipv6) {
                        lines.push(`    inet6 ${iface.ipv6} scope global`);
                    }
                    const ll = iface.ipv6LinkLocal ?? (iface.up ? macToLinkLocal(iface.mac) : undefined);
                    if (ll) {
                        lines.push(`    inet6 ${ll}/64 scope link`);
                    }
                });
                return { ok: true, lines, prompt, dialect };
            }
            if (action === 'add' || action === 'del' || action === 'delete') {
                const cidrStr = tokens[3];
                const devIdx = tokens.indexOf('dev');
                const ifName = devIdx !== -1 ? tokens[devIdx + 1] : undefined;
                if (!cidrStr || !ifName) {
                    return {
                        ok: false,
                        lines: [`Verwendung: ip addr ${action} <ip/prefix> dev <interface>`],
                        prompt,
                        dialect,
                    };
                }
                const parsed = parseCidr(cidrStr);
                if (!parsed) {
                    return {
                        ok: false,
                        lines: [`Ungültige CIDR-Angabe: "${cidrStr}" (z. B. 192.168.1.10/24).`],
                        prompt,
                        dialect,
                    };
                }
                const iface = findInterface(device, ifName);
                if (!iface) {
                    return { ok: false, lines: [`Schnittstelle "${ifName}" nicht gefunden.`], prompt, dialect };
                }
                if (action === 'add') {
                    ctx.configureInterface(device.id, iface.id, { ip: parsed.ip, mask: parsed.mask });
                    return {
                        ok: true,
                        lines: [`Adresse ${parsed.ip}/${parsed.prefix} auf ${iface.name} gesetzt.`],
                        prompt,
                        dialect,
                    };
                }
                else {
                    ctx.configureInterface(device.id, iface.id, { ip: undefined, mask: undefined });
                    return {
                        ok: true,
                        lines: [`IP-Adresse auf ${iface.name} entfernt.`],
                        prompt,
                        dialect,
                    };
                }
            }
            return { ok: false, lines: [`Unbekannte Aktion: ip addr ${action}`], prompt, dialect };
        }
        // ip link
        if (sub === 'l' || sub === 'link') {
            const action = (tokens[2] ?? 'show').toLowerCase();
            if (action === 'show') {
                const links = ctx.getLinksForDevice(device.id);
                const lines = [
                    '1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 state UNKNOWN',
                ];
                device.interfaces.forEach((iface, idx) => {
                    const linkInfo = links.find((l) => l.localIfaceId === iface.id);
                    const linkUp = Boolean(linkInfo && linkInfo.link.up);
                    const state = iface.up && linkUp ? 'UP' : 'DOWN';
                    lines.push(`${idx + 2}: ${iface.name}: <${iface.up ? 'UP' : 'DOWN'}> mtu 1500 state ${state} link/ether ${iface.mac}`);
                });
                return { ok: true, lines, prompt, dialect };
            }
            if (action === 'set') {
                let idx = 3;
                if (tokens[idx]?.toLowerCase() === 'dev')
                    idx++;
                const ifName = tokens[idx];
                const stateTok = tokens[idx + 1]?.toLowerCase();
                if (!ifName || (stateTok !== 'up' && stateTok !== 'down')) {
                    return {
                        ok: false,
                        lines: ['Verwendung: ip link set <interface> up|down'],
                        prompt,
                        dialect,
                    };
                }
                const iface = findInterface(device, ifName);
                if (!iface) {
                    return { ok: false, lines: [`Schnittstelle "${ifName}" nicht gefunden.`], prompt, dialect };
                }
                ctx.configureInterface(device.id, iface.id, { up: stateTok === 'up' });
                return {
                    ok: true,
                    lines: [`Schnittstelle ${iface.name} ist jetzt ${stateTok.toUpperCase()}.`],
                    prompt,
                    dialect,
                };
            }
            return { ok: false, lines: [`Unbekannte Aktion: ip link ${action}`], prompt, dialect };
        }
        // ip route / ip r
        if (sub === 'r' || sub === 'route') {
            const action = (tokens[2] ?? 'show').toLowerCase();
            if (action === 'show') {
                const routes = ctx.getRoutes(device.id);
                if (routes.length === 0) {
                    return { ok: true, lines: ['(keine Routen)'], prompt, dialect };
                }
                const lines = routes.map((r) => {
                    const dest = r.prefix === 0 ? 'default' : `${r.dst}/${r.prefix}`;
                    const via = r.nextHop ? ` via ${r.nextHop}` : '';
                    const dev = r.ifaceName ? ` dev ${r.ifaceName}` : '';
                    const proto = r.type === 'connected' ? ' proto kernel scope link' : ' proto static';
                    return `${dest}${via}${dev}${proto}`;
                });
                return { ok: true, lines, prompt, dialect };
            }
            if (action === 'add') {
                const targetStr = tokens[3];
                const parsed = targetStr ? parseCidr(targetStr) : null;
                const viaIdx = tokens.indexOf('via');
                const devIdx = tokens.indexOf('dev');
                const gw = viaIdx !== -1 ? tokens[viaIdx + 1] : undefined;
                const devName = devIdx !== -1 ? tokens[devIdx + 1] : undefined;
                if (!parsed || (!gw && !devName)) {
                    return {
                        ok: false,
                        lines: ['Verwendung: ip route add <cidr|default> via <gateway> [dev <if>]'],
                        prompt,
                        dialect,
                    };
                }
                if (gw && !isValidIpv4(gw)) {
                    return { ok: false, lines: [`Ungültige Gateway-IP: "${gw}".`], prompt, dialect };
                }
                const added = ctx.addRoute(device.id, {
                    dst: parsed.network,
                    mask: parsed.mask,
                    ...(gw ? { nextHop: gw } : {}),
                    ...(devName ? { iface: devName } : {}),
                });
                if (!added) {
                    return { ok: false, lines: ['Route konnte nicht hinzugefügt werden.'], prompt, dialect };
                }
                return {
                    ok: true,
                    lines: [
                        `Route ${parsed.prefix === 0 ? 'default' : `${parsed.network}/${parsed.prefix}`}${gw ? ` via ${gw}` : ''} hinzugefügt.`,
                    ],
                    prompt,
                    dialect,
                };
            }
            if (action === 'del' || action === 'delete') {
                const targetStr = tokens[3];
                const parsed = targetStr ? parseCidr(targetStr) : null;
                if (!parsed) {
                    return {
                        ok: false,
                        lines: ['Verwendung: ip route del <cidr|default>'],
                        prompt,
                        dialect,
                    };
                }
                const ok = ctx.removeRoute(device.id, parsed.network, parsed.mask);
                return {
                    ok,
                    lines: [ok ? `Route ${targetStr} entfernt.` : `Keine passende Route "${targetStr}" gefunden.`],
                    prompt,
                    dialect,
                };
            }
            return { ok: false, lines: [`Unbekannte Aktion: ip route ${action}`], prompt, dialect };
        }
        // ip neigh / ip n
        if (sub === 'n' || sub === 'neigh' || sub === 'neighbor') {
            const entries = ctx.getArpTable(device.id);
            if (entries.length === 0) {
                return { ok: true, lines: ['(keine Nachbar-Einträge)'], prompt, dialect };
            }
            const lines = entries.map((e) => `${e.ip} dev ${e.ifaceName} lladdr ${e.mac} ${e.state.toUpperCase()}`);
            return { ok: true, lines, prompt, dialect };
        }
        return {
            ok: false,
            lines: ['Verwendung: ip [addr|link|route|neigh] ... (tippe "help" für Beispiele)'],
            prompt,
            dialect,
        };
    }
    return {
        ok: false,
        lines: [`Befehl nicht gefunden: "${tokens[0]}". Tippe "help" für verfügbare Befehle.`],
        prompt,
        dialect,
    };
}
/* ==========================================================================
 * Standard Vendor-Neutral Network CLI Dialect ('standard')
 * ========================================================================== */
const STANDARD_COMMANDS = [
    'show interfaces',
    'show ip route',
    'show ospf neighbors',
    'show ip ospf neighbor',
    'show interfaces brief',
    'show config',
    'show config saved',
    'save config',
    'show lldp',
    'show lldp neighbors',
    'show lldp neighbors detail',
    'show vrrp',
    'show vrrp detail',
    'show ntp',
    'show clock',
    'show log',
    'show ssh',
    'show management',
    'show port-security',
    'show dhcp-snooping',
    'show dhcp-snooping bindings',
    'show arp-inspection',
    'show arp-inspection interfaces',
    'set lldp enable',
    'set lldp disable',
    'set ipv6 forwarding enable',
    'set ipv6 forwarding disable',
    'set ssh key rsa 2048',
    'set ssh version 2',
    'set management telnet disable',
    'set management ssh enable',
    'set management login local-users',
    'show arp',
    'show mac-table',
    'show vlans',
    'show stp',
    'show lag',
    'show dhcp leases',
    'show dns records',
    'show nat translations',
    'show access-lists',
    'show ipv6 interface',
    'show ipv6 route',
    'show ipv6 neighbors',
    'set interface',
    'set vlan',
    'delete vlan',
    'delete interface',
    'set stp enable',
    'set stp disable',
    'set stp priority',
    'set ospf enable',
    'set ospf disable',
    'set ospf router-id',
    'set ospf network',
    'set nat enable',
    'set nat disable',
    'set nat inside',
    'set nat outside',
    'set acl',
    'delete acl',
    'set route',
    'delete route',
    'set route6',
    'delete route6',
    'set hostname',
    'set vrrp',
    'set syslog server',
    'set ntp server',
    'set domain',
    'set user',
    'set nat source',
    'set nat static',
    'set dhcp pool',
    'set dhcp exclude',
    'set ospf passive',
    'set ospf reference-bandwidth',
    'set dhcp-snooping',
    'set arp-inspection',
    'set lag hash',
    'set timezone',
    'clear mac-table',
    'ping',
    'traceroute',
    'clear',
    'help',
];
let bypassStandardExt = false;
const standardDialect = {
    id: 'standard',
    label: 'Standard (Neutral)',
    description: 'Herstellerneutrale, klare Netzwerk-CLI (show / set / delete)',
    getPrompt(device) {
        return `${device.name}# `;
    },
    getCompletions(device, partial) {
        const trimmed = partial.trimStart();
        const lower = trimmed.toLowerCase();
        if (!lower)
            return STANDARD_COMMANDS.slice();
        const out = new Set();
        for (const c of STANDARD_COMMANDS) {
            if (c.startsWith(lower))
                out.add(c);
        }
        if (/^(?:set|delete)\s+interface\s+\S*$/i.test(trimmed)) {
            const prefix = trimmed.replace(/\S*$/, '');
            const last = trimmed.slice(prefix.length).toLowerCase();
            for (const iface of device.interfaces) {
                if (iface.name.toLowerCase().startsWith(last)) {
                    out.add(`${prefix}${iface.name}`);
                }
            }
        }
        else if (/^set\s+interface\s+\S+\s+\S*$/i.test(trimmed)) {
            const prefix = trimmed.replace(/\S*$/, '');
            const last = trimmed.slice(prefix.length).toLowerCase();
            for (const opt of [
                'ip',
                'ipv6',
                'ra-prefix',
                'acl-in',
                'acl-out',
                'up',
                'down',
                'mode',
                'vlan',
                'trunk',
                'lag',
                'description',
                'speed',
                'duplex',
                'stp',
                'port-security',
                'lldp',
                'dhcp-relay',
                'dhcp-snooping',
                'arp-inspection',
            ]) {
                if (opt.startsWith(last))
                    out.add(`${prefix}${opt}`);
            }
        }
        else if (/^set\s+interface\s+\S+\s+mode\s+\S*$/i.test(trimmed)) {
            const prefix = trimmed.replace(/\S*$/, '');
            const last = trimmed.slice(prefix.length).toLowerCase();
            for (const opt of ['access', 'trunk']) {
                if (opt.startsWith(last))
                    out.add(`${prefix}${opt}`);
            }
        }
        else if (/^set\s+interface\s+\S+\s+trunk\s+\S*$/i.test(trimmed)) {
            const prefix = trimmed.replace(/\S*$/, '');
            const last = trimmed.slice(prefix.length).toLowerCase();
            for (const opt of ['native', 'allowed']) {
                if (opt.startsWith(last))
                    out.add(`${prefix}${opt}`);
            }
        }
        else if (/^delete\s+interface\s+\S+\s+\S*$/i.test(trimmed)) {
            const prefix = trimmed.replace(/\S*$/, '');
            const last = trimmed.slice(prefix.length).toLowerCase();
            if ('lag'.startsWith(last))
                out.add(`${prefix}lag`);
        }
        return Array.from(out).sort();
    },
    exec(ctx, device, rawInput, session) {
        const prompt = this.getPrompt(device, { classicMode: 'priv' });
        const tokens = tokenize(rawInput);
        if (tokens.length === 0) {
            return { ok: true, lines: [], prompt, dialect: 'standard' };
        }
        const cmd = tokens[0].toLowerCase();
        if (!bypassStandardExt) {
            const ext = execStandardExt(ctx, device, tokens, prompt, (line) => {
                bypassStandardExt = true;
                try {
                    return standardDialect.exec(ctx, device, line, session);
                }
                finally {
                    bypassStandardExt = false;
                }
            }, (line) => standardDialect.exec(ctx, device, line, session));
            if (ext)
                return ext;
        }
        if (cmd === 'clear') {
            const sub = tokens.slice(1).join(' ').toLowerCase();
            if (!sub) {
                return { ok: true, lines: [], prompt, clear: true, dialect: 'standard' };
            }
            if (sub === 'mac-table' || sub === 'mac' || sub === 'mac table') {
                ctx.clearMacTable(device.id);
                return { ok: true, lines: ['MAC-Adresstabelle geleert.'], prompt, dialect: 'standard' };
            }
            return {
                ok: false,
                lines: [`Unbekannter clear-Befehl: "${sub}". Verfügbar: clear, clear mac-table.`],
                prompt,
                dialect: 'standard',
            };
        }
        if (cmd === 'help' || cmd === '?') {
            return {
                ok: true,
                prompt,
                dialect: 'standard',
                lines: [
                    'Standard-CLI (herstellerneutral) — Befehle:',
                    '  show interfaces                               Schnittstellen, IP, MAC und Link-Status',
                    '  show ip route | show ipv6 route               IPv4-/IPv6-Routing-Tabelle (C/S/O)',
                    '  show ospf neighbors                           OSPF-Nachbarn (Area 0)',
                    '  show dhcp leases | show dns records           DHCP-Leases / DNS-Einträge',
                    '  show nat translations | show access-lists     NAT/PAT-Tabelle / ACLs mit Treffern',
                    '  show ipv6 interface | show ipv6 neighbors     IPv6-Adressen & NDP-Nachbarn',
                    '  show arp | show mac-table [vlan <id>]         ARP- / L2-MAC-Adresstabelle',
                    '  clear mac-table                               L2-MAC-Adresstabelle leeren',
                    '  show vlans | set vlan <id> name <name>        VLAN-Datenbank anzeigen/bearbeiten',
                    '  delete vlan <id>                              VLAN löschen (außer VLAN 1)',
                    '  set interface <if> ip <cidr|none>             IPv4 setzen (erstellt auch eth0.10 / vlan10)',
                    '  set interface <if> ipv6 <cidr|none>           IPv6-Adresse setzen/entfernen',
                    '  set interface <if> ra-prefix <cidr/64|none>   IPv6-SLAAC RA-Präfix setzen',
                    '  set interface <if> acl-in|acl-out <name|none> ACL an Schnittstelle binden',
                    '  set interface <if> up|down                    Schnittstelle aktivieren/deaktivieren',
                    '  set interface <if> mode access|trunk          Switchport-Modus festlegen',
                    '  set interface <if> vlan <id>                  Access-VLAN zuweisen',
                    '  set interface <if> trunk native|allowed ...   Trunk-VLANs konfigurieren',
                    '  set interface <if> lag <grp> mode <m>         Link-Aggregation (active|passive|on)',
                    '  delete interface <subif|svi> | <if> lag       Logisches Interface oder LAG entfernen',
                    '  show stp | set stp enable|disable|priority    Spanning Tree konfigurieren',
                    '  show lag                                      Link-Aggregation-Status anzeigen',
                    '  set ospf enable|disable|router-id|network ... OSPF (Area 0) konfigurieren',
                    '  set nat enable|disable|inside|outside <if>    NAT/PAT (masquerade) konfigurieren',
                    '  set acl <name> <permit|deny> <proto> ...      ACL-Regel hinzufügen / delete acl <name>',
                    '  set route <cidr|default> via <gw>             Statische IPv4-Route / delete route',
                    '  set route6 <cidr|default> via <gw>            Statische IPv6-Route / delete route6',
                    '  set hostname <name>                           Gerätenamen ändern',
                    '  ping [-c N] <ip|ipv6|host> | traceroute <ip>  Diagnose starten',
                    '  clear | help | ?                              Konsole leeren / Hilfe',
                    ...EXT_HELP_LINES,
                ],
            };
        }
        if (device.type === 'hub' && cmd !== 'show') {
            return {
                ok: false,
                lines: ['Ein passiver Layer-1-Hub besitzt keine aktive Verwaltungs-CLI (nur "show interfaces").'],
                prompt,
                dialect: 'standard',
            };
        }
        if (cmd === 'show') {
            const target = tokens.slice(1).join(' ').toLowerCase();
            if (target === 'interfaces' || target === 'interface' || target === 'int') {
                return { ok: true, lines: formatInterfacesTable(ctx, device), prompt, dialect: 'standard' };
            }
            if (target === 'ip route' || target === 'route' || target === 'routes') {
                return { ok: true, lines: formatRoutesTable(ctx, device), prompt, dialect: 'standard' };
            }
            if (target === 'ip ospf neighbor' ||
                target === 'ip ospf neighbors' ||
                target === 'ospf neighbor' ||
                target === 'ospf neighbors' ||
                target === 'ospf') {
                return { ok: true, lines: formatOspfNeighborsTable(ctx, device), prompt, dialect: 'standard' };
            }
            if (target === 'dhcp leases' || target === 'dhcp' || target === 'ip dhcp binding') {
                return { ok: true, lines: formatDhcpLeasesTable(ctx, device), prompt, dialect: 'standard' };
            }
            if (target === 'dns records' || target === 'dns') {
                return { ok: true, lines: formatDnsRecordsTable(device), prompt, dialect: 'standard' };
            }
            if (target === 'nat translations' ||
                target === 'ip nat translations' ||
                target === 'nat') {
                return { ok: true, lines: formatNatTable(ctx, device), prompt, dialect: 'standard' };
            }
            if (target === 'access-lists' || target === 'acl' || target === 'acls') {
                return { ok: true, lines: formatAclsTable(ctx, device), prompt, dialect: 'standard' };
            }
            if (target === 'ipv6 interface' ||
                target === 'ipv6 interfaces' ||
                target === 'ipv6 interface brief') {
                return { ok: true, lines: formatIpv6InterfacesTable(device), prompt, dialect: 'standard' };
            }
            if (target === 'ipv6 route' || target === 'ipv6 routes') {
                return { ok: true, lines: formatIpv6RoutesTable(ctx, device), prompt, dialect: 'standard' };
            }
            if (target === 'ipv6 neighbors' || target === 'ipv6 neigh' || target === 'ipv6 neighbor') {
                return { ok: true, lines: formatIpv6NeighborsTable(ctx, device), prompt, dialect: 'standard' };
            }
            if (target === 'arp') {
                return { ok: true, lines: formatArpTable(ctx, device), prompt, dialect: 'standard' };
            }
            if (target === 'vlans' || target === 'vlan') {
                return { ok: true, lines: formatVlansTable(ctx, device), prompt, dialect: 'standard' };
            }
            if (target === 'stp' || target === 'spanning-tree') {
                return { ok: true, lines: formatStpTable(ctx, device), prompt, dialect: 'standard' };
            }
            if (target === 'lag' || target === 'port-channel') {
                return { ok: true, lines: formatLagTable(ctx, device), prompt, dialect: 'standard' };
            }
            if (target === 'mac-table' || target === 'mac' || target === 'mac table') {
                return { ok: true, lines: formatMacTable(ctx, device), prompt, dialect: 'standard' };
            }
            const macVlanMatch = /^(?:mac-table|mac|mac table)\s+vlan\s+(\d+)$/.exec(target);
            if (macVlanMatch) {
                const vlanId = Number(macVlanMatch[1]);
                return { ok: true, lines: formatMacTable(ctx, device, vlanId), prompt, dialect: 'standard' };
            }
            return {
                ok: false,
                lines: [
                    `Unbekannter show-Befehl: "${target}". Verfügbar: interfaces [brief], interface <if>, config [saved], ip route, ospf neighbors, arp, mac-table, vlans, stp, lag, dhcp leases, dns records, nat translations, access-lists, ipv6 interface|route|neighbors, lldp neighbors, vrrp, ntp, clock, log, ssh, management, port-security, dhcp-snooping, arp-inspection.`,
                ],
                prompt,
                dialect: 'standard',
            };
        }
        if (cmd === 'set') {
            const sub = (tokens[1] ?? '').toLowerCase();
            if (sub === 'hostname') {
                const name = tokens[2]?.trim();
                if (!name) {
                    return { ok: false, lines: ['Verwendung: set hostname <Name>'], prompt, dialect: 'standard' };
                }
                ctx.updateDevice(device.id, { name });
                const updated = ctx.getDevice(device.id) ?? device;
                return {
                    ok: true,
                    lines: [`Hostname auf "${updated.name}" geändert.`],
                    prompt: this.getPrompt(updated, { classicMode: 'priv' }),
                    dialect: 'standard',
                };
            }
            if (sub === 'vlan') {
                const idTok = tokens[2];
                if (!idTok || !/^\d+$/.test(idTok)) {
                    return {
                        ok: false,
                        lines: ['Verwendung: set vlan <id> name <Name>'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                const vlanId = Number(idTok);
                let name;
                if (tokens[3]?.toLowerCase() === 'name') {
                    name = tokens.slice(4).join(' ').trim();
                }
                else {
                    name = tokens.slice(3).join(' ').trim();
                }
                if (!name) {
                    return {
                        ok: false,
                        lines: ['Verwendung: set vlan <id> name <Name>'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                const res = ctx.setVlan(device.id, vlanId, name);
                return {
                    ok: res.ok,
                    lines: [res.ok ? `VLAN ${vlanId} (${name}) konfiguriert.` : res.error ?? 'Fehler.'],
                    prompt,
                    dialect: 'standard',
                };
            }
            if (sub === 'stp') {
                const action = (tokens[2] ?? '').toLowerCase();
                if (action === 'enable' || action === 'on') {
                    const res = ctx.setStpConfig(device.id, { enabled: true });
                    return {
                        ok: res.ok,
                        lines: [res.ok ? 'Spanning Tree Protocol (STP) aktiviert.' : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (action === 'disable' || action === 'off') {
                    const res = ctx.setStpConfig(device.id, { enabled: false });
                    return {
                        ok: res.ok,
                        lines: [res.ok ? 'Spanning Tree Protocol (STP) deaktiviert.' : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (action === 'priority') {
                    const valTok = tokens[3];
                    if (!valTok || !/^\d+$/.test(valTok)) {
                        return {
                            ok: false,
                            lines: ['Verwendung: set stp priority <0..61440 (Vielfaches von 4096)>'],
                            prompt,
                            dialect: 'standard',
                        };
                    }
                    const prio = Number(valTok);
                    const res = ctx.setStpConfig(device.id, { priority: prio });
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `STP-Priorität auf ${prio} gesetzt.` : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                return {
                    ok: false,
                    lines: ['Verwendung: set stp enable | disable | priority <Wert>'],
                    prompt,
                    dialect: 'standard',
                };
            }
            if (sub === 'interface' || sub === 'if') {
                const ifName = tokens[2];
                const prop = (tokens[3] ?? '').toLowerCase();
                if (!ifName || !prop) {
                    return {
                        ok: false,
                        lines: [
                            'Verwendung: set interface <if> ip <cidr> | ipv6 <cidr|none> | ra-prefix <cidr|none> | acl-in <name|none> | acl-out <name|none> | up | down | mode <access|trunk> | vlan <id> | trunk <native|allowed> ... | lag <grp> mode <active|passive|on>',
                        ],
                        prompt,
                        dialect: 'standard',
                    };
                }
                // Auto-create ROAS subinterface (e.g. eth0.10) or L3 Switch SVI (e.g. vlan10) when setting ip
                let iface = findInterface(device, ifName);
                if (!iface && prop === 'ip') {
                    const val = tokens[4];
                    let ip;
                    let mask;
                    const cidr = val ? parseCidr(val) : null;
                    if (cidr) {
                        ip = cidr.ip;
                        mask = cidr.mask;
                    }
                    else if (val && isValidIpv4(val) && tokens[5] && isValidMask(tokens[5])) {
                        ip = val;
                        mask = tokens[5];
                    }
                    const subMatch = /^([a-zA-Z0-9_-]+)\.(\d+)$/.exec(ifName);
                    const sviMatch = /^vlan(\d+)$/i.exec(ifName);
                    if (subMatch && ip && mask) {
                        const res = ctx.addSubinterface(device.id, subMatch[1], Number(subMatch[2]), ip, mask);
                        return {
                            ok: res.ok,
                            lines: [res.ok ? `Subinterface ${ifName} (${formatCidr(ip, mask)}) erstellt.` : res.error ?? 'Fehler.'],
                            prompt,
                            dialect: 'standard',
                        };
                    }
                    if (sviMatch && ip && mask) {
                        const res = ctx.addSvi(device.id, Number(sviMatch[1]), ip, mask);
                        return {
                            ok: res.ok,
                            lines: [res.ok ? `SVI vlan${sviMatch[1]} (${formatCidr(ip, mask)}) erstellt.` : res.error ?? 'Fehler.'],
                            prompt,
                            dialect: 'standard',
                        };
                    }
                }
                if (!iface) {
                    return { ok: false, lines: [`Schnittstelle "${ifName}" nicht gefunden.`], prompt, dialect: 'standard' };
                }
                if (prop === 'ipv6') {
                    const val = tokens[4];
                    if (!val) {
                        return { ok: false, lines: ['Verwendung: set interface <if> ipv6 <cidr|none>'], prompt, dialect: 'standard' };
                    }
                    const res = val.toLowerCase() === 'none'
                        ? ctx.configureIpv6(device.id, iface.id, { ipv6: null })
                        : ctx.configureIpv6(device.id, iface.id, { ipv6: val });
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `${iface.name}: IPv6 ${val === 'none' ? 'entfernt' : val} gesetzt.` : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (prop === 'ra-prefix') {
                    const val = tokens[4];
                    if (!val) {
                        return { ok: false, lines: ['Verwendung: set interface <if> ra-prefix <cidr/64|none>'], prompt, dialect: 'standard' };
                    }
                    const res = val.toLowerCase() === 'none'
                        ? ctx.configureIpv6(device.id, iface.id, { raPrefix: null })
                        : ctx.configureIpv6(device.id, iface.id, { raPrefix: val });
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `${iface.name}: RA-Präfix ${val === 'none' ? 'entfernt' : val} gesetzt.` : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (prop === 'acl-in' || prop === 'acl-out') {
                    const aclName = tokens[4];
                    if (!aclName) {
                        return { ok: false, lines: [`Verwendung: set interface <if> ${prop} <ACL-Name|none>`], prompt, dialect: 'standard' };
                    }
                    const dir = prop === 'acl-in' ? 'in' : 'out';
                    const res = ctx.bindAcl(device.id, iface.id, dir, aclName.toLowerCase() === 'none' ? null : aclName);
                    return {
                        ok: res.ok,
                        lines: [
                            res.ok
                                ? `${iface.name}: ACL-${dir.toUpperCase()} ${aclName.toLowerCase() === 'none' ? 'entfernt' : `auf "${aclName}" gebunden`}.`
                                : res.error ?? 'Fehler.',
                        ],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (prop === 'up' || prop === 'down') {
                    ctx.configureInterface(device.id, iface.id, { up: prop === 'up' });
                    return {
                        ok: true,
                        lines: [`Schnittstelle ${iface.name} auf ${prop.toUpperCase()} gesetzt.`],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (prop === 'mode') {
                    const modeVal = (tokens[4] ?? '').toLowerCase();
                    if (modeVal !== 'access' && modeVal !== 'trunk') {
                        return {
                            ok: false,
                            lines: ['Verwendung: set interface <if> mode access|trunk'],
                            prompt,
                            dialect: 'standard',
                        };
                    }
                    const res = ctx.configureSwitchport(device.id, iface.id, { switchportMode: modeVal });
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `${iface.name}: Switchport-Modus auf ${modeVal} gesetzt.` : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (prop === 'vlan') {
                    const idTok = tokens[4];
                    if (!idTok || !/^\d+$/.test(idTok)) {
                        return {
                            ok: false,
                            lines: ['Verwendung: set interface <if> vlan <id>'],
                            prompt,
                            dialect: 'standard',
                        };
                    }
                    const vlanId = Number(idTok);
                    const res = ctx.configureSwitchport(device.id, iface.id, { accessVlan: vlanId });
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `${iface.name}: Access-VLAN auf ${vlanId} gesetzt.` : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (prop === 'trunk') {
                    const trunkProp = (tokens[4] ?? '').toLowerCase();
                    const valTok = tokens[5];
                    if (trunkProp === 'native') {
                        if (!valTok || !/^\d+$/.test(valTok)) {
                            return {
                                ok: false,
                                lines: ['Verwendung: set interface <if> trunk native <id>'],
                                prompt,
                                dialect: 'standard',
                            };
                        }
                        const nativeVlan = Number(valTok);
                        const res = ctx.configureSwitchport(device.id, iface.id, { nativeVlan });
                        return {
                            ok: res.ok,
                            lines: [res.ok ? `${iface.name}: Native-VLAN auf ${nativeVlan} gesetzt.` : res.error ?? 'Fehler.'],
                            prompt,
                            dialect: 'standard',
                        };
                    }
                    if (trunkProp === 'allowed') {
                        if (!valTok) {
                            return {
                                ok: false,
                                lines: ['Verwendung: set interface <if> trunk allowed <csv|all>'],
                                prompt,
                                dialect: 'standard',
                            };
                        }
                        const parsedAllowed = parseAllowedVlansToken(valTok);
                        if (!parsedAllowed) {
                            return {
                                ok: false,
                                lines: [`Ungültige Allowed-VLAN-Angabe: "${valTok}" (z. B. "all" oder "1,10,20").`],
                                prompt,
                                dialect: 'standard',
                            };
                        }
                        const res = ctx.configureSwitchport(device.id, iface.id, { allowedVlans: parsedAllowed });
                        const label = parsedAllowed === 'all' ? 'all' : parsedAllowed.join(',');
                        return {
                            ok: res.ok,
                            lines: [res.ok ? `${iface.name}: Allowed-VLANs auf ${label} gesetzt.` : res.error ?? 'Fehler.'],
                            prompt,
                            dialect: 'standard',
                        };
                    }
                    return {
                        ok: false,
                        lines: ['Verwendung: set interface <if> trunk native <id> | allowed <csv|all>'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (prop === 'lag') {
                    const grpTok = tokens[4];
                    const modeKw = (tokens[5] ?? '').toLowerCase();
                    const modeVal = (tokens[6] ?? '').toLowerCase();
                    if (!grpTok ||
                        !/^\d+$/.test(grpTok) ||
                        modeKw !== 'mode' ||
                        (modeVal !== 'active' && modeVal !== 'passive' && modeVal !== 'on')) {
                        return {
                            ok: false,
                            lines: ['Verwendung: set interface <if> lag <group> mode active|passive|on'],
                            prompt,
                            dialect: 'standard',
                        };
                    }
                    const grp = Number(grpTok);
                    const res = ctx.configureSwitchport(device.id, iface.id, {
                        channelGroup: grp,
                        channelMode: modeVal,
                    });
                    return {
                        ok: res.ok,
                        lines: [
                            res.ok
                                ? `${iface.name}: LAG lag${grp} (Modus ${modeVal}) zugewiesen.`
                                : res.error ?? 'Fehler.',
                        ],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (prop === 'ip') {
                    const val = tokens[4];
                    if (!val) {
                        return {
                            ok: false,
                            lines: ['Verwendung: set interface <if> ip <ip/prefix> (oder "none")'],
                            prompt,
                            dialect: 'standard',
                        };
                    }
                    if (val.toLowerCase() === 'none') {
                        ctx.configureInterface(device.id, iface.id, { ip: undefined, mask: undefined });
                        return {
                            ok: true,
                            lines: [`IP-Konfiguration auf ${iface.name} entfernt.`],
                            prompt,
                            dialect: 'standard',
                        };
                    }
                    let ip;
                    let mask;
                    const cidr = parseCidr(val);
                    if (cidr) {
                        ip = cidr.ip;
                        mask = cidr.mask;
                    }
                    else if (isValidIpv4(val) && tokens[5] && isValidMask(tokens[5])) {
                        ip = val;
                        mask = tokens[5];
                    }
                    if (!ip || !mask) {
                        return {
                            ok: false,
                            lines: [`Ungültige IP/Präfix-Angabe: "${val}" (z. B. 192.168.1.1/24).`],
                            prompt,
                            dialect: 'standard',
                        };
                    }
                    ctx.configureInterface(device.id, iface.id, { ip, mask });
                    return {
                        ok: true,
                        lines: [`${iface.name}: IP ${formatCidr(ip, mask)} konfiguriert.`],
                        prompt,
                        dialect: 'standard',
                    };
                }
                return {
                    ok: false,
                    lines: [
                        `Unbekannte Eigenschaft "${prop}". Erwartet: ip, ipv6, ra-prefix, acl-in, acl-out, up, down, mode, vlan, trunk, lag.`,
                    ],
                    prompt,
                    dialect: 'standard',
                };
            }
            if (sub === 'route') {
                const cidrStr = tokens[2];
                const parsed = cidrStr ? parseCidr(cidrStr) : null;
                const viaIdx = tokens.indexOf('via');
                const gw = viaIdx !== -1 ? tokens[viaIdx + 1] : undefined;
                if (!parsed || !gw || !isValidIpv4(gw)) {
                    return {
                        ok: false,
                        lines: ['Verwendung: set route <cidr|default> via <Next-Hop-IP>'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                ctx.addRoute(device.id, {
                    dst: parsed.network,
                    mask: parsed.mask,
                    nextHop: gw,
                });
                return {
                    ok: true,
                    lines: [`Statische Route ${parsed.network}/${parsed.prefix} via ${gw} gesetzt.`],
                    prompt,
                    dialect: 'standard',
                };
            }
            if (sub === 'route6') {
                const dstTok = tokens[2];
                const viaIdx = tokens.indexOf('via');
                const devIdx = tokens.indexOf('dev');
                const gw = viaIdx !== -1 ? tokens[viaIdx + 1] : undefined;
                const devName = devIdx !== -1 ? tokens[devIdx + 1] : undefined;
                if (!dstTok || (!gw && !devName)) {
                    return {
                        ok: false,
                        lines: ['Verwendung: set route6 <ipv6-cidr|default> via <Next-Hop-IPv6> [dev <if>]'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (gw && /^fe[89ab]/i.test(gw) && !devName) {
                    return {
                        ok: false,
                        lines: [`Fehler: Link-Local-Next-Hop ${gw} braucht ein Ausgangs-Interface, z. B. "set route6 ${dstTok} via ${gw} dev eth1". fe80:: gibt es auf jedem Link.`],
                        prompt,
                        dialect: 'standard',
                    };
                }
                const dst = dstTok === 'default' ? '::/0' : dstTok;
                const res = ctx.addRoute6(device.id, {
                    dst,
                    ...(gw ? { nextHop: gw } : {}),
                    ...(devName ? { iface: devName } : {}),
                });
                return {
                    ok: res.ok,
                    lines: [res.ok ? `Statische IPv6-Route ${dst} gesetzt.` : res.error ?? 'Fehler.'],
                    prompt,
                    dialect: 'standard',
                };
            }
            if (sub === 'ospf') {
                const action = (tokens[2] ?? '').toLowerCase();
                const cur = device.ospf
                    ? {
                        enabled: device.ospf.enabled,
                        ...(device.ospf.routerId ? { routerId: device.ospf.routerId } : {}),
                        networks: device.ospf.networks.map((n) => ({ ...n })),
                    }
                    : { enabled: false, networks: [] };
                if (action === 'enable' || action === 'on') {
                    cur.enabled = true;
                    const res = ctx.configureOspf(device.id, cur);
                    return {
                        ok: res.ok,
                        lines: [res.ok ? 'OSPF aktiviert.' : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (action === 'disable' || action === 'off') {
                    cur.enabled = false;
                    const res = ctx.configureOspf(device.id, cur);
                    return {
                        ok: res.ok,
                        lines: [res.ok ? 'OSPF deaktiviert.' : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (action === 'router-id') {
                    const rid = tokens[3];
                    if (!rid || !isValidIpv4(rid)) {
                        return { ok: false, lines: ['Verwendung: set ospf router-id <IPv4>'], prompt, dialect: 'standard' };
                    }
                    cur.routerId = rid;
                    const res = ctx.configureOspf(device.id, cur);
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `OSPF Router-ID auf ${rid} gesetzt.` : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (action === 'network') {
                    const netTok = tokens[3];
                    const parsed = netTok ? parseCidr(netTok) : null;
                    const areaIdx = tokens.indexOf('area');
                    const areaTok = areaIdx !== -1 ? tokens[areaIdx + 1] : '0';
                    if (!parsed || !/^\d+$/.test(areaTok ?? '')) {
                        return {
                            ok: false,
                            lines: ['Verwendung: set ospf network <cidr> area <0>'],
                            prompt,
                            dialect: 'standard',
                        };
                    }
                    cur.enabled = true;
                    const area = Number(areaTok);
                    if (!cur.networks.some((n) => n.network === parsed.network && n.mask === parsed.mask && n.area === area)) {
                        cur.networks.push({ network: parsed.network, mask: parsed.mask, area });
                    }
                    const res = ctx.configureOspf(device.id, cur);
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `OSPF-Netz ${parsed.network}/${parsed.prefix} (Area ${area}) hinzugefügt.` : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                return {
                    ok: false,
                    lines: ['Verwendung: set ospf enable | disable | router-id <ip> | network <cidr> area <n>'],
                    prompt,
                    dialect: 'standard',
                };
            }
            if (sub === 'nat') {
                const action = (tokens[2] ?? '').toLowerCase();
                const cur = device.nat
                    ? {
                        enabled: device.nat.enabled,
                        insideIfaces: device.nat.insideIfaces.slice(),
                        ...(device.nat.outsideIface ? { outsideIface: device.nat.outsideIface } : {}),
                        mode: 'pat',
                    }
                    : { enabled: false, insideIfaces: [], mode: 'pat' };
                if (action === 'enable' || action === 'on') {
                    cur.enabled = true;
                    const res = ctx.configureNat(device.id, cur);
                    return { ok: res.ok, lines: [res.ok ? 'NAT/PAT aktiviert.' : res.error ?? 'Fehler.'], prompt, dialect: 'standard' };
                }
                if (action === 'disable' || action === 'off') {
                    cur.enabled = false;
                    const res = ctx.configureNat(device.id, cur);
                    return { ok: res.ok, lines: [res.ok ? 'NAT/PAT deaktiviert.' : res.error ?? 'Fehler.'], prompt, dialect: 'standard' };
                }
                if (action === 'inside' || action === 'outside') {
                    const ifName = tokens[3];
                    if (!ifName) {
                        return { ok: false, lines: [`Verwendung: set nat ${action} <if>`], prompt, dialect: 'standard' };
                    }
                    if (action === 'inside') {
                        if (!cur.insideIfaces.includes(ifName))
                            cur.insideIfaces.push(ifName);
                    }
                    else {
                        cur.outsideIface = ifName;
                    }
                    cur.enabled = true;
                    const res = ctx.configureNat(device.id, cur);
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `NAT ${action}-Schnittstelle ${ifName} gesetzt.` : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                return {
                    ok: false,
                    lines: ['Verwendung: set nat enable | disable | inside <if> | outside <if>'],
                    prompt,
                    dialect: 'standard',
                };
            }
            if (sub === 'acl') {
                // set acl <name> <permit|deny> <proto> <src> <dst> [port <n>|eq <n>]
                const name = tokens[2];
                const act = (tokens[3] ?? '').toLowerCase();
                const proto = (tokens[4] ?? '').toLowerCase();
                const src = tokens[5];
                const dst = tokens[6];
                let dstPort;
                if (tokens[7] && (tokens[7].toLowerCase() === 'port' || tokens[7].toLowerCase() === 'eq') && tokens[8]) {
                    dstPort = Number(tokens[8]);
                }
                if (!name || !act || !proto || !src || !dst) {
                    return {
                        ok: false,
                        lines: ['Verwendung: set acl <name> <permit|deny> <any|ip|icmp|tcp|udp|ipv6> <src> <dst> [port <n>]'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                const existingRules = device.acls?.find((a) => a.name === name)?.rules.map((r) => ({ ...r })) ?? [];
                existingRules.push({
                    action: act,
                    protocol: proto,
                    src,
                    dst,
                    ...(dstPort !== undefined ? { dstPort } : {}),
                });
                const res = ctx.setAcl(device.id, name, existingRules);
                return {
                    ok: res.ok,
                    lines: [res.ok ? `ACL "${name}": Regel #${existingRules.length} hinzugefügt.` : res.error ?? 'Fehler.'],
                    prompt,
                    dialect: 'standard',
                };
            }
            return {
                ok: false,
                lines: [`Unbekanntes Ziel für set: "${sub}". Erwartet: interface, vlan, stp, ospf, nat, acl, route, route6, hostname.`],
                prompt,
                dialect: 'standard',
            };
        }
        if (cmd === 'delete' || cmd === 'del') {
            const sub = (tokens[1] ?? '').toLowerCase();
            if (sub === 'route') {
                const cidrStr = tokens[2];
                const parsed = cidrStr ? parseCidr(cidrStr) : null;
                if (!parsed) {
                    return { ok: false, lines: ['Verwendung: delete route <cidr|default>'], prompt, dialect: 'standard' };
                }
                const removed = ctx.removeRoute(device.id, parsed.network, parsed.mask);
                return {
                    ok: removed,
                    lines: [removed ? `Route ${cidrStr} entfernt.` : `Keine passende Route "${cidrStr}" gefunden.`],
                    prompt,
                    dialect: 'standard',
                };
            }
            if (sub === 'route6') {
                const dstTok = tokens[2];
                if (!dstTok) {
                    return { ok: false, lines: ['Verwendung: delete route6 <ipv6-cidr|default>'], prompt, dialect: 'standard' };
                }
                const res = ctx.removeRoute6(device.id, dstTok === 'default' ? '::/0' : dstTok);
                return {
                    ok: res.ok,
                    lines: [res.ok ? `IPv6-Route ${dstTok} entfernt.` : res.error ?? 'Fehler.'],
                    prompt,
                    dialect: 'standard',
                };
            }
            if (sub === 'acl') {
                const name = tokens[2];
                if (!name) {
                    return { ok: false, lines: ['Verwendung: delete acl <name>'], prompt, dialect: 'standard' };
                }
                const res = ctx.removeAcl(device.id, name);
                return {
                    ok: res.ok,
                    lines: [res.ok ? `ACL "${name}" entfernt.` : res.error ?? 'Fehler.'],
                    prompt,
                    dialect: 'standard',
                };
            }
            if (sub === 'vlan') {
                const idTok = tokens[2];
                if (!idTok || !/^\d+$/.test(idTok)) {
                    return { ok: false, lines: ['Verwendung: delete vlan <id>'], prompt, dialect: 'standard' };
                }
                const vlanId = Number(idTok);
                const res = ctx.deleteVlan(device.id, vlanId);
                return {
                    ok: res.ok,
                    lines: [res.ok ? `VLAN ${vlanId} entfernt.` : res.error ?? 'Fehler.'],
                    prompt,
                    dialect: 'standard',
                };
            }
            if (sub === 'interface' || sub === 'if') {
                const ifName = tokens[2];
                const prop = (tokens[3] ?? '').toLowerCase();
                if (!ifName) {
                    return {
                        ok: false,
                        lines: ['Verwendung: delete interface <subif|svi> | delete interface <if> lag'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (!prop) {
                    const res = ctx.removeLogicalInterface(device.id, ifName);
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `Logische Schnittstelle ${ifName} entfernt.` : res.error ?? 'Fehler.'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                if (prop !== 'lag') {
                    return {
                        ok: false,
                        lines: ['Verwendung: delete interface <if> lag'],
                        prompt,
                        dialect: 'standard',
                    };
                }
                const iface = findInterface(device, ifName);
                if (!iface) {
                    return { ok: false, lines: [`Schnittstelle "${ifName}" nicht gefunden.`], prompt, dialect: 'standard' };
                }
                const res = ctx.configureSwitchport(device.id, iface.id, { channelGroup: null });
                return {
                    ok: res.ok,
                    lines: [res.ok ? `${iface.name}: aus Link-Aggregation entfernt.` : res.error ?? 'Fehler.'],
                    prompt,
                    dialect: 'standard',
                };
            }
            return {
                ok: false,
                lines: ['Verwendung: delete route <cidr> | delete route6 <cidr> | delete vlan <id> | delete acl <name> | delete interface <if> [lag]'],
                prompt,
                dialect: 'standard',
            };
        }
        if (cmd === 'ping') {
            return runPingCli(ctx, device, tokens, prompt, 'standard');
        }
        if (cmd === 'traceroute') {
            return runTracerouteCli(ctx, device, tokens, prompt, 'standard');
        }
        return {
            ok: false,
            lines: [`Unbekannter Befehl: "${rawInput.trim()}". Tippe "help" für eine Übersicht.`],
            prompt,
            dialect: 'standard',
        };
    },
};
/* ==========================================================================
 * Classic Stateful Router/Switch CLI Dialect ('classic-cli')
 * ========================================================================== */
function execClassicShow(ctx, device, args) {
    const joined = args.join(' ').toLowerCase();
    if (joined === 'ip interface brief' ||
        joined === 'ip int brief' ||
        joined === 'ip int br' ||
        joined === 'interfaces' ||
        joined === 'int') {
        const links = ctx.getLinksForDevice(device.id);
        const lines = [
            'Interface              IP-Address      OK? Method Status                Protocol',
        ];
        for (const iface of device.interfaces) {
            const linkInfo = links.find((l) => l.localIfaceId === (iface.parentId ?? iface.id));
            const parentIf = iface.parentId ? findInterface(device, iface.parentId) : undefined;
            const status = iface.up ? 'up' : 'administratively down';
            const proto = iface.isSvi
                ? iface.up
                    ? 'up'
                    : 'down'
                : iface.parentId
                    ? iface.up && Boolean(parentIf?.up) && Boolean(linkInfo && linkInfo.link.up)
                        ? 'up'
                        : 'down'
                    : iface.up && linkInfo && linkInfo.link.up
                        ? 'up'
                        : 'down';
            const ip = iface.ip ?? 'unassigned';
            const method = iface.ip ? 'manual' : 'unset';
            lines.push(`${iface.name.padEnd(22)} ${ip.padEnd(15)} YES ${method.padEnd(6)} ${status.padEnd(21)} ${proto}`);
        }
        return { ok: true, lines };
    }
    if (joined === 'interfaces trunk' || joined === 'int trunk' || joined === 'trunk') {
        return { ok: true, lines: formatTrunksTable(ctx, device) };
    }
    if (joined === 'vlan brief' || joined === 'vlan' || joined === 'vlans') {
        return { ok: true, lines: formatVlansTable(ctx, device) };
    }
    if (joined === 'spanning-tree' || joined === 'stp' || joined === 'spanning-tree summary') {
        return { ok: true, lines: formatStpTable(ctx, device) };
    }
    if (joined === 'etherchannel summary' ||
        joined === 'etherchannel' ||
        joined === 'port-channel summary' ||
        joined === 'lag') {
        return { ok: true, lines: formatLagTable(ctx, device) };
    }
    if (joined === 'ip route' || joined === 'ip ro') {
        const routes = ctx.getRoutes(device.id);
        const lines = [
            'Codes: C - connected, S - static, O - OSPF',
            '',
        ];
        if (routes.length === 0) {
            lines.push('Keine Einträge in der Routing-Tabelle.');
        }
        else {
            for (const r of routes) {
                const code = r.type === 'connected' ? 'C' : r.type === 'ospf' ? 'O' : 'S';
                const ad = r.ad ?? (r.type === 'connected' ? 0 : r.type === 'ospf' ? 110 : 1);
                const via = r.nextHop
                    ? `[${ad}/${r.metric}] via ${r.nextHop}`
                    : `is directly connected, ${r.ifaceName ?? r.ifaceId ?? ''}`;
                lines.push(`${code}    ${r.dst}/${r.prefix} ${via}`);
            }
        }
        return { ok: true, lines };
    }
    if (joined === 'ip ospf neighbor' ||
        joined === 'ip ospf neighbors' ||
        joined === 'ospf neighbor' ||
        joined === 'ospf neighbors') {
        return { ok: true, lines: formatOspfNeighborsTable(ctx, device) };
    }
    if (joined === 'ip dhcp binding' ||
        joined === 'dhcp leases' ||
        joined === 'dhcp binding') {
        return { ok: true, lines: formatDhcpLeasesTable(ctx, device) };
    }
    if (joined === 'dns records' || joined === 'dns') {
        return { ok: true, lines: formatDnsRecordsTable(device) };
    }
    if (joined === 'ip nat translations' ||
        joined === 'nat translations' ||
        joined === 'ip nat trans') {
        return { ok: true, lines: formatNatTable(ctx, device) };
    }
    if (joined === 'access-lists' ||
        joined === 'ip access-lists' ||
        joined === 'acl') {
        return { ok: true, lines: formatAclsTable(ctx, device) };
    }
    if (joined === 'ipv6 interface' ||
        joined === 'ipv6 interfaces' ||
        joined === 'ipv6 interface brief' ||
        joined === 'ipv6 int brief') {
        return { ok: true, lines: formatIpv6InterfacesTable(device) };
    }
    if (joined === 'ipv6 route' || joined === 'ipv6 routes') {
        return { ok: true, lines: formatIpv6RoutesTable(ctx, device) };
    }
    if (joined === 'ipv6 neighbors' || joined === 'ipv6 neigh' || joined === 'ipv6 neighbor') {
        return { ok: true, lines: formatIpv6NeighborsTable(ctx, device) };
    }
    if (joined === 'arp' || joined === 'ip arp') {
        return { ok: true, lines: formatArpTable(ctx, device) };
    }
    if (joined === 'mac address-table' ||
        joined === 'mac-address-table' ||
        joined === 'mac' ||
        joined === 'mac-table') {
        return { ok: true, lines: formatMacTable(ctx, device) };
    }
    const macVlanMatch = /^(?:mac address-table|mac-address-table|mac-table|mac)\s+vlan\s+(\d+)$/.exec(joined);
    if (macVlanMatch) {
        return { ok: true, lines: formatMacTable(ctx, device, Number(macVlanMatch[1])) };
    }
    return {
        ok: false,
        lines: [
            `% Ungültiger show-Befehl: "${joined}". Verfügbar: show ip interface brief, show ip route, show ip ospf neighbor, show ip dhcp binding, show ip nat translations, show access-lists, show ipv6 interface brief, show ipv6 route, show ipv6 neighbors, show arp, show vlan brief, show interfaces trunk, show spanning-tree, show etherchannel summary, show mac address-table`,
        ],
    };
}
function getClassicPrompt(device, session) {
    switch (session.classicMode) {
        case 'user':
            return `${device.name}> `;
        case 'priv':
            return `${device.name}# `;
        case 'config':
            return `${device.name}(config)# `;
        case 'config-if':
            return `${device.name}(config-if)# `;
        case 'config-vlan':
            return `${device.name}(config-vlan)# `;
        case 'config-router':
            return `${device.name}(config-router)# `;
    }
}
const classicCliDialect = {
    id: 'classic-cli',
    label: 'Classic CLI',
    description: 'Klassischer zustandsbehafteter Router-/Switch-Modus (enable, conf t, interface)',
    getPrompt: getClassicPrompt,
    getCompletions(device, partial, session) {
        const trimmed = partial.trimStart();
        const lower = trimmed.toLowerCase();
        let base;
        switch (session.classicMode) {
            case 'user':
                base = [
                    'enable',
                    'show ip interface brief',
                    'show ip route',
                    'show ip ospf neighbor',
                    'show ip dhcp binding',
                    'show ip nat translations',
                    'show access-lists',
                    'show ipv6 interface brief',
                    'show ipv6 route',
                    'show ipv6 neighbors',
                    'show arp',
                    'show vlan brief',
                    'show interfaces trunk',
                    'show spanning-tree',
                    'show etherchannel summary',
                    'show mac address-table',
                    'ping',
                    'traceroute',
                    'clear',
                    'help',
                ];
                break;
            case 'priv':
                base = [
                    'configure terminal',
                    'disable',
                    'show ip interface brief',
                    'show ip route',
                    'show ip ospf neighbor',
                    'show ip dhcp binding',
                    'show ip nat translations',
                    'show access-lists',
                    'show ipv6 interface brief',
                    'show ipv6 route',
                    'show ipv6 neighbors',
                    'show arp',
                    'show vlan brief',
                    'show interfaces trunk',
                    'show spanning-tree',
                    'show etherchannel summary',
                    'show mac address-table',
                    'clear mac address-table',
                    'ping',
                    'traceroute',
                    'clear',
                    'help',
                ];
                break;
            case 'config':
                base = [
                    'interface',
                    'no interface',
                    'vlan',
                    'no vlan',
                    'router ospf 1',
                    'no router ospf',
                    'spanning-tree priority',
                    'spanning-tree enable',
                    'no spanning-tree',
                    'ip route',
                    'no ip route',
                    'ip default-gateway',
                    'no ip default-gateway',
                    'ipv6 route',
                    'no ipv6 route',
                    'ip access-list',
                    'no ip access-list',
                    'hostname',
                    'do show ip interface brief',
                    'do show ip route',
                    'do show ip ospf neighbor',
                    'do show ip nat translations',
                    'do show access-lists',
                    'do show ipv6 route',
                    'do show arp',
                    'do show vlan brief',
                    'do show interfaces trunk',
                    'do show spanning-tree',
                    'do show etherchannel summary',
                    'do show mac address-table',
                    'exit',
                    'end',
                    'help',
                ];
                break;
            case 'config-if':
                base = [
                    'ip address',
                    'no ip address',
                    'ipv6 address',
                    'no ipv6 address',
                    'ipv6 nd prefix',
                    'ip nat inside',
                    'ip nat outside',
                    'ip access-group',
                    'no ip access-group',
                    'encapsulation dot1q',
                    'no shutdown',
                    'shutdown',
                    'switchport mode access',
                    'switchport mode trunk',
                    'switchport access vlan',
                    'switchport trunk native vlan',
                    'switchport trunk allowed vlan',
                    'channel-group',
                    'no channel-group',
                    'interface',
                    'do show ip interface brief',
                    'do show interfaces trunk',
                    'do show spanning-tree',
                    'do show etherchannel summary',
                    'exit',
                    'end',
                    'help',
                ];
                break;
            case 'config-vlan':
                base = [
                    'name',
                    'vlan',
                    'do show vlan brief',
                    'exit',
                    'end',
                    'help',
                ];
                break;
            case 'config-router':
                base = [
                    'router-id',
                    'network',
                    'do show ip ospf neighbor',
                    'do show ip route',
                    'exit',
                    'end',
                    'help',
                ];
                break;
        }
        const out = new Set();
        for (const c of base) {
            if (!lower || c.startsWith(lower))
                out.add(c);
        }
        if ((session.classicMode === 'config' || session.classicMode === 'config-if') && /^(?:interface|int)\s+\S*$/i.test(trimmed)) {
            const prefix = trimmed.replace(/\S*$/, '');
            const last = trimmed.slice(prefix.length).toLowerCase();
            for (const iface of device.interfaces) {
                if (iface.name.toLowerCase().startsWith(last)) {
                    out.add(`${prefix}${iface.name}`);
                }
            }
        }
        return Array.from(out).sort();
    },
    exec(ctx, device, rawInput, session) {
        const tokens = tokenize(rawInput);
        const makePrompt = () => getClassicPrompt(ctx.getDevice(device.id) ?? device, session);
        if (tokens.length === 0) {
            return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
        }
        const cmd = tokens[0].toLowerCase();
        if (cmd === 'clear') {
            const sub = tokens.slice(1).join(' ').toLowerCase();
            if (!sub) {
                return { ok: true, lines: [], prompt: makePrompt(), clear: true, dialect: 'classic-cli' };
            }
            if (sub === 'mac address-table' ||
                sub === 'mac-address-table' ||
                sub === 'mac-table' ||
                sub === 'mac') {
                if (session.classicMode === 'user') {
                    return {
                        ok: false,
                        lines: ['% Privilegierter Modus erforderlich ("enable").'],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                ctx.clearMacTable(device.id);
                return {
                    ok: true,
                    lines: ['MAC-Adresstabelle geleert.'],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            return {
                ok: false,
                lines: [`% Unbekannter clear-Befehl: "${sub}".`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === '?' || cmd === 'help') {
            const helpByMode = {
                user: [
                    'Classic CLI (Benutzermodus):',
                    '  enable                        In privilegierten Modus wechseln',
                    '  show ip interface brief       Schnittstellen-Übersicht',
                    '  show ip route                 IPv4-Routing-Tabelle (C/S/O)',
                    '  show ip ospf neighbor         OSPF-Nachbarn (Area 0)',
                    '  show ip dhcp binding          DHCP-Leases',
                    '  show ip nat translations      NAT/PAT-Übersetzungen',
                    '  show access-lists             ACLs & Regel-Treffer',
                    '  show ipv6 interface brief     IPv6-Schnittstellen',
                    '  show ipv6 route | neighbors   IPv6-Routen / NDP-Nachbarn',
                    '  show arp | show vlan brief    ARP-Tabelle / VLAN-Datenbank',
                    '  show interfaces trunk         802.1Q-Trunk-Ports',
                    '  show spanning-tree            Spanning-Tree-Status',
                    '  show etherchannel summary     Link-Aggregation-Übersicht',
                    '  show mac address-table        MAC-Adresstabelle',
                    '  ping <ip|ipv6> | traceroute   Diagnose starten',
                ],
                priv: [
                    'Classic CLI (Privilegierter Modus):',
                    '  configure terminal (conf t)   Konfigurationsmodus öffnen',
                    '  disable                       Zurück in Benutzermodus',
                    '  show ip interface brief       Schnittstellen-Übersicht',
                    '  show ip route                 IPv4-Routing-Tabelle (C/S/O)',
                    '  show ip ospf neighbor         OSPF-Nachbarn (Area 0)',
                    '  show ip dhcp binding          DHCP-Leases',
                    '  show ip nat translations      NAT/PAT-Übersetzungen',
                    '  show access-lists             ACLs & Regel-Treffer',
                    '  show ipv6 interface brief     IPv6-Schnittstellen',
                    '  show ipv6 route | neighbors   IPv6-Routen / NDP-Nachbarn',
                    '  show arp | show vlan brief    ARP-Tabelle / VLAN-Datenbank',
                    '  show interfaces trunk         802.1Q-Trunk-Ports',
                    '  show spanning-tree            Spanning-Tree-Status',
                    '  show etherchannel summary     Link-Aggregation-Übersicht',
                    '  show mac address-table        MAC-Adresstabelle',
                    '  clear mac address-table       MAC-Adresstabelle leeren',
                    '  ping <ip|ipv6> | traceroute   Diagnose starten',
                ],
                config: [
                    'Classic CLI (Globaler Konfigurationsmodus):',
                    '  interface <if|eth0.10|vlan10> Schnittstelle / Subinterface / SVI',
                    '  no interface <subif|vlanID>   Logische Schnittstelle entfernen',
                    '  vlan <id> | no vlan <id>      VLAN anlegen / entfernen',
                    '  router ospf 1 | no router ospf OSPF-Konfiguration öffnen/deaktivieren',
                    '  spanning-tree enable|priority Spanning Tree konfigurieren',
                    '  ip route <net> <mask> <gw>    Statische IPv4-Route (no ip route ...)',
                    '  ip default-gateway <ip>       Default-Gateway (z. B. für die Switch-Management-Adresse)',
                    '  ipv6 route <cidr> <nextHop>   Statische IPv6-Route (no ipv6 route ...)',
                    '  ip access-list <name> ...     ACL-Regel hinzufügen (no ip access-list)',
                    '  hostname <name>               Hostname ändern',
                    '  do show ...                   Show-Befehl direkt ausführen',
                    '  exit | end                    Modus verlassen',
                ],
                'config-if': [
                    `Classic CLI (Schnittstelle ${session.activeIfaceId ?? '?'}):`,
                    '  ip address <ip> <mask>                      IPv4-Adresse setzen (no ip address)',
                    '  ipv6 address <cidr>                         IPv6-Adresse setzen (no ipv6 address)',
                    '  ipv6 nd prefix <cidr/64>                    SLAAC RA-Präfix setzen',
                    '  ip nat inside | outside                     NAT/PAT-Rolle festlegen',
                    '  ip access-group <name> in|out               ACL binden (no ip access-group)',
                    '  encapsulation dot1q <vlan>                  802.1Q-Kapselung (Subinterface)',
                    '  no shutdown | shutdown                      Port aktivieren/deaktivieren',
                    '  switchport mode access|trunk                Switchport-Modus setzen',
                    '  switchport access vlan <id>                 Access-VLAN zuweisen',
                    '  switchport trunk native|allowed vlan ...    Trunk-VLANs konfigurieren',
                    '  channel-group <id> mode active|passive|on   LAG-Gruppe zuweisen',
                    '  no channel-group                            Aus LAG-Gruppe entfernen',
                    '  do show ...                                 Show-Befehl ausführen',
                    '  exit | end                                  Zurück zu (config) bzw. #',
                ],
                'config-vlan': [
                    `Classic CLI (VLAN ${session.activeVlanId ?? '?'}):`,
                    '  name <Name>                   VLAN-Namen festlegen',
                    '  do show vlan brief            VLAN-Tabelle anzeigen',
                    '  exit | end                    Zurück zu (config) bzw. #',
                ],
                'config-router': [
                    'Classic CLI (OSPF-Routing-Konfiguration):',
                    '  router-id <IPv4>                     OSPF Router-ID festlegen',
                    '  network <Netz> <Mask|Wildcard> area 0 OSPF-Netzwerk ankündigen',
                    '  do show ip ospf neighbor             OSPF-Nachbarn anzeigen',
                    '  exit | end                           Zurück zu (config) bzw. #',
                ],
            };
            return { ok: true, lines: helpByMode[session.classicMode], prompt: makePrompt(), dialect: 'classic-cli' };
        }
        // `do <command>` inside config / config-if / config-vlan / config-router
        if (cmd === 'do' &&
            (session.classicMode === 'config' ||
                session.classicMode === 'config-if' ||
                session.classicMode === 'config-vlan' ||
                session.classicMode === 'config-router')) {
            const subTokens = tokens.slice(1);
            if (subTokens.length === 0) {
                return { ok: false, lines: ['% Unvollständiger Befehl nach "do".'], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            const subCmd = subTokens[0].toLowerCase();
            if (subCmd === 'show' || subCmd === 'sh') {
                const res = execClassicShow(ctx, device, subTokens.slice(1));
                return { ok: res.ok, lines: res.lines, prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (subCmd === 'clear') {
                const subJoined = subTokens.slice(1).join(' ').toLowerCase();
                if (subJoined === 'mac address-table' ||
                    subJoined === 'mac-address-table' ||
                    subJoined === 'mac-table') {
                    ctx.clearMacTable(device.id);
                    return { ok: true, lines: ['MAC-Adresstabelle geleert.'], prompt: makePrompt(), dialect: 'classic-cli' };
                }
            }
            if (subCmd === 'ping') {
                return runPingCli(ctx, device, subTokens, makePrompt(), 'classic-cli');
            }
            if (subCmd === 'traceroute') {
                return runTracerouteCli(ctx, device, subTokens, makePrompt(), 'classic-cli');
            }
            return {
                ok: false,
                lines: [`% Nicht unterstützter do-Befehl: "${subTokens.join(' ')}".`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        // User mode
        if (session.classicMode === 'user') {
            if (cmd === 'enable' || cmd === 'en') {
                session.classicMode = 'priv';
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (cmd === 'show' || cmd === 'sh') {
                const res = execClassicShow(ctx, device, tokens.slice(1));
                return { ok: res.ok, lines: res.lines, prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (cmd === 'ping') {
                return runPingCli(ctx, device, tokens, makePrompt(), 'classic-cli');
            }
            if (cmd === 'traceroute') {
                return runTracerouteCli(ctx, device, tokens, makePrompt(), 'classic-cli');
            }
            if (cmd === 'exit') {
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            return {
                ok: false,
                lines: [`% Unbekannter Befehl im Benutzermodus: "${rawInput.trim()}". (Tippe "enable" oder "?")`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        // Privileged mode
        if (session.classicMode === 'priv') {
            if (cmd === 'disable') {
                session.classicMode = 'user';
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if ((cmd === 'configure' || cmd === 'conf') &&
                (!tokens[1] || tokens[1].toLowerCase().startsWith('t'))) {
                session.classicMode = 'config';
                return {
                    ok: true,
                    lines: ['Konfigurationsmodus aktiv. Beenden mit "end" oder "exit".'],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (cmd === 'show' || cmd === 'sh') {
                const res = execClassicShow(ctx, device, tokens.slice(1));
                return { ok: res.ok, lines: res.lines, prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (cmd === 'ping') {
                return runPingCli(ctx, device, tokens, makePrompt(), 'classic-cli');
            }
            if (cmd === 'traceroute') {
                return runTracerouteCli(ctx, device, tokens, makePrompt(), 'classic-cli');
            }
            if (cmd === 'exit') {
                session.classicMode = 'user';
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            return {
                ok: false,
                lines: [`% Unbekannter Befehl: "${rawInput.trim()}".`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        // VLAN config mode (config-vlan)
        if (session.classicMode === 'config-vlan') {
            if (cmd === 'end') {
                session.classicMode = 'priv';
                session.activeVlanId = undefined;
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (cmd === 'exit') {
                session.classicMode = 'config';
                session.activeVlanId = undefined;
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (cmd === 'vlan') {
                const idTok = tokens[1];
                if (!idTok || !/^\d+$/.test(idTok)) {
                    return { ok: false, lines: ['% Verwendung: vlan <1-4094>'], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                const vid = Number(idTok);
                const existing = ctx.getVlans(device.id).find((v) => v.id === vid);
                const res = existing
                    ? { ok: true }
                    : ctx.setVlan(device.id, vid, `VLAN${String(vid).padStart(4, '0')}`);
                if (!res.ok) {
                    return { ok: false, lines: [`% ${res.error ?? 'Fehler.'}`], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                session.activeVlanId = vid;
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (cmd === 'name') {
                const name = tokens.slice(1).join(' ').trim();
                if (!name || session.activeVlanId === undefined) {
                    return { ok: false, lines: ['% Verwendung: name <VLAN-Name>'], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                const res = ctx.setVlan(device.id, session.activeVlanId, name);
                return {
                    ok: res.ok,
                    lines: [res.ok ? `VLAN ${session.activeVlanId} benannt als "${name}".` : `% ${res.error ?? 'Fehler.'}`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            return {
                ok: false,
                lines: [`% Unbekannter VLAN-Konfigurationsbefehl: "${rawInput.trim()}".`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        // OSPF Router config mode (config-router)
        if (session.classicMode === 'config-router') {
            if (cmd === 'end') {
                session.classicMode = 'priv';
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (cmd === 'exit') {
                session.classicMode = 'config';
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            const cur = device.ospf
                ? {
                    enabled: device.ospf.enabled,
                    ...(device.ospf.routerId ? { routerId: device.ospf.routerId } : {}),
                    networks: device.ospf.networks.map((n) => ({ ...n })),
                }
                : { enabled: true, networks: [] };
            if (cmd === 'router-id') {
                const rid = tokens[1];
                if (!rid || !isValidIpv4(rid)) {
                    return { ok: false, lines: ['% Verwendung: router-id <IPv4>'], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                cur.enabled = true;
                cur.routerId = rid;
                const res = ctx.configureOspf(device.id, cur);
                return {
                    ok: res.ok,
                    lines: [res.ok ? `OSPF Router-ID auf ${rid} gesetzt.` : `% ${res.error ?? 'Fehler.'}`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (cmd === 'network') {
                const net = tokens[1];
                const maskTok = tokens[2];
                const areaKw = (tokens[3] ?? '').toLowerCase();
                const areaTok = tokens[4];
                const mask = maskTok ? parseMaskOrWildcard(maskTok) : null;
                if (!net || !isValidIpv4(net) || !mask || areaKw !== 'area' || !areaTok || !/^\d+$/.test(areaTok)) {
                    return {
                        ok: false,
                        lines: ['% Verwendung: network <Netz-IP> <Maske|Wildcard> area <0>'],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                const area = Number(areaTok);
                const normNet = networkAddress(net, mask);
                cur.enabled = true;
                if (!cur.networks.some((n) => n.network === normNet && n.mask === mask && n.area === area)) {
                    cur.networks.push({ network: normNet, mask, area });
                }
                const res = ctx.configureOspf(device.id, cur);
                return {
                    ok: res.ok,
                    lines: [
                        res.ok
                            ? `OSPF-Netz ${normNet}/${maskToPrefix(mask)} (Area ${area}) hinzugefügt.`
                            : `% ${res.error ?? 'Fehler.'}`,
                    ],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            return {
                ok: false,
                lines: [`% Unbekannter OSPF-Befehl: "${rawInput.trim()}".`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        // Global config mode
        if (session.classicMode === 'config') {
            if (cmd === 'end' || cmd === 'exit') {
                session.classicMode = 'priv';
                session.activeIfaceId = undefined;
                session.activeVlanId = undefined;
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (cmd === 'hostname') {
                const name = tokens[1]?.trim();
                if (!name) {
                    return { ok: false, lines: ['% Verwendung: hostname <Name>'], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                ctx.updateDevice(device.id, { name });
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (cmd === 'vlan') {
                const idTok = tokens[1];
                if (!idTok || !/^\d+$/.test(idTok)) {
                    return { ok: false, lines: ['% Verwendung: vlan <1-4094>'], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                const vid = Number(idTok);
                const existing = ctx.getVlans(device.id).find((v) => v.id === vid);
                const res = existing
                    ? { ok: true }
                    : ctx.setVlan(device.id, vid, `VLAN${String(vid).padStart(4, '0')}`);
                if (!res.ok) {
                    return { ok: false, lines: [`% ${res.error ?? 'Fehler.'}`], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                session.classicMode = 'config-vlan';
                session.activeVlanId = vid;
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (cmd === 'no' && tokens[1]?.toLowerCase() === 'vlan') {
                const idTok = tokens[2];
                if (!idTok || !/^\d+$/.test(idTok)) {
                    return { ok: false, lines: ['% Verwendung: no vlan <id>'], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                const vid = Number(idTok);
                const res = ctx.deleteVlan(device.id, vid);
                return {
                    ok: res.ok,
                    lines: [res.ok ? `VLAN ${vid} entfernt.` : `% ${res.error ?? 'Fehler.'}`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (cmd === 'spanning-tree' || cmd === 'stp') {
                const sub = (tokens[1] ?? '').toLowerCase();
                if (!sub || sub === 'enable') {
                    const res = ctx.setStpConfig(device.id, { enabled: true });
                    return {
                        ok: res.ok,
                        lines: [res.ok ? 'Spanning Tree Protocol aktiviert.' : `% ${res.error ?? 'Fehler.'}`],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                if (sub === 'priority') {
                    const valTok = tokens[2];
                    if (!valTok || !/^\d+$/.test(valTok)) {
                        return {
                            ok: false,
                            lines: ['% Verwendung: spanning-tree priority <0..61440 (×4096)>'],
                            prompt: makePrompt(),
                            dialect: 'classic-cli',
                        };
                    }
                    const prio = Number(valTok);
                    const res = ctx.setStpConfig(device.id, { priority: prio });
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `STP-Priorität auf ${prio} gesetzt.` : `% ${res.error ?? 'Fehler.'}`],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                if (sub === 'vlan' && tokens[3]?.toLowerCase() === 'priority') {
                    const valTok = tokens[4];
                    if (!valTok || !/^\d+$/.test(valTok)) {
                        return {
                            ok: false,
                            lines: ['% Verwendung: spanning-tree vlan <id> priority <0..61440 (×4096)>'],
                            prompt: makePrompt(),
                            dialect: 'classic-cli',
                        };
                    }
                    const prio = Number(valTok);
                    const res = ctx.setStpConfig(device.id, { priority: prio });
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `STP-Priorität auf ${prio} gesetzt.` : `% ${res.error ?? 'Fehler.'}`],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                return {
                    ok: false,
                    lines: ['% Verwendung: spanning-tree enable | priority <Wert>'],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (cmd === 'no' && (tokens[1]?.toLowerCase() === 'spanning-tree' || tokens[1]?.toLowerCase() === 'stp')) {
                const res = ctx.setStpConfig(device.id, { enabled: false });
                return {
                    ok: res.ok,
                    lines: [res.ok ? 'Spanning Tree Protocol deaktiviert.' : `% ${res.error ?? 'Fehler.'}`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (cmd === 'router' && tokens[1]?.toLowerCase() === 'ospf') {
                const cur = device.ospf
                    ? {
                        enabled: true,
                        ...(device.ospf.routerId ? { routerId: device.ospf.routerId } : {}),
                        networks: device.ospf.networks.map((n) => ({ ...n })),
                    }
                    : { enabled: true, networks: [] };
                const res = ctx.configureOspf(device.id, cur);
                if (!res.ok) {
                    return { ok: false, lines: [`% ${res.error ?? 'Fehler.'}`], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                session.classicMode = 'config-router';
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (cmd === 'no' && tokens[1]?.toLowerCase() === 'router' && tokens[2]?.toLowerCase() === 'ospf') {
                const res = ctx.configureOspf(device.id, null);
                return {
                    ok: res.ok,
                    lines: [res.ok ? 'OSPF deaktiviert.' : `% ${res.error ?? 'Fehler.'}`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (cmd === 'no' && (tokens[1]?.toLowerCase() === 'interface' || tokens[1]?.toLowerCase() === 'int')) {
                const ifName = tokens[2];
                if (!ifName) {
                    return { ok: false, lines: ['% Verwendung: no interface <subif|vlanID>'], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                const res = ctx.removeLogicalInterface(device.id, ifName);
                return {
                    ok: res.ok,
                    lines: [res.ok ? `Schnittstelle ${ifName} entfernt.` : `% ${res.error ?? 'Fehler.'}`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (cmd === 'interface' || cmd === 'int') {
                let ifName = tokens[1];
                if (ifName && ifName.toLowerCase() === 'vlan' && tokens[2] && /^\d+$/.test(tokens[2])) {
                    ifName = `vlan${tokens[2]}`;
                }
                if (!ifName) {
                    return { ok: false, lines: ['% Verwendung: interface <Name>'], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                let iface = findInterface(device, ifName);
                if (!iface) {
                    const subMatch = /^([a-zA-Z0-9_-]+)\.(\d+)$/.exec(ifName);
                    const sviMatch = /^vlan(\d+)$/i.exec(ifName);
                    if (subMatch && (device.type === 'router' || device.type === 'firewall')) {
                        const parent = findInterface(device, subMatch[1]);
                        const vid = Number(subMatch[2]);
                        if (parent && vid >= 1 && vid <= 4094) {
                            // Create subinterface placeholder (ip can be set inside config-if)
                            const res = ctx.addSubinterface(device.id, parent.id, vid, '0.0.0.0', '255.255.255.255');
                            if (res.ok) {
                                ctx.configureInterface(device.id, `${parent.id}.${vid}`, { ip: undefined, mask: undefined });
                                const fresh = ctx.getDevice(device.id) ?? device;
                                iface = findInterface(fresh, `${parent.id}.${vid}`);
                            }
                        }
                    }
                    else if (sviMatch && (device.type === 'l3switch' || device.type === 'switch')) {
                        const vid = Number(sviMatch[1]);
                        if (vid >= 1 && vid <= 4094) {
                            const res = ctx.addSvi(device.id, vid, '0.0.0.0', '255.255.255.255');
                            if (res.ok) {
                                ctx.configureInterface(device.id, `vlan${vid}`, { ip: undefined, mask: undefined });
                                const fresh = ctx.getDevice(device.id) ?? device;
                                iface = findInterface(fresh, `vlan${vid}`);
                            }
                        }
                    }
                }
                if (!iface) {
                    return {
                        ok: false,
                        lines: [`% Schnittstelle "${ifName}" existiert nicht.`],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                session.classicMode = 'config-if';
                session.activeIfaceId = iface.id;
                return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            if (cmd === 'ip' && tokens[1]?.toLowerCase() === 'access-list') {
                // ip access-list <name> <permit|deny> <proto> <src> <dst> [eq <port>]
                const name = tokens[2];
                const act = (tokens[3] ?? '').toLowerCase();
                const proto = (tokens[4] ?? '').toLowerCase();
                const src = tokens[5];
                const dst = tokens[6];
                let dstPort;
                if (tokens[7] && (tokens[7].toLowerCase() === 'eq' || tokens[7].toLowerCase() === 'port') && tokens[8]) {
                    dstPort = Number(tokens[8]);
                }
                if (!name || !act || !proto || !src || !dst) {
                    return {
                        ok: false,
                        lines: ['% Verwendung: ip access-list <Name> <permit|deny> <proto> <src> <dst> [eq <port>]'],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                const rules = device.acls?.find((a) => a.name === name)?.rules.map((r) => ({ ...r })) ?? [];
                rules.push({
                    action: act,
                    protocol: proto,
                    src,
                    dst,
                    ...(dstPort !== undefined ? { dstPort } : {}),
                });
                const res = ctx.setAcl(device.id, name, rules);
                return {
                    ok: res.ok,
                    lines: [res.ok ? `ACL "${name}": Regel #${rules.length} hinzugefügt.` : `% ${res.error ?? 'Fehler.'}`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (cmd === 'no' && tokens[1]?.toLowerCase() === 'ip' && tokens[2]?.toLowerCase() === 'access-list') {
                const name = tokens[3];
                if (!name) {
                    return { ok: false, lines: ['% Verwendung: no ip access-list <Name>'], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                const res = ctx.removeAcl(device.id, name);
                return {
                    ok: res.ok,
                    lines: [res.ok ? `ACL "${name}" entfernt.` : `% ${res.error ?? 'Fehler.'}`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (cmd === 'ipv6' && tokens[1]?.toLowerCase() === 'route') {
                const dst = tokens[2];
                const nh = tokens[3];
                if (!dst || !nh) {
                    return { ok: false, lines: ['% Verwendung: ipv6 route <Präfix/Len> <Next-Hop-IPv6>'], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                const res = ctx.addRoute6(device.id, { dst, nextHop: nh });
                return {
                    ok: res.ok,
                    lines: [res.ok ? `Statische IPv6-Route ${dst} via ${nh} gesetzt.` : `% ${res.error ?? 'Fehler.'}`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (cmd === 'no' && tokens[1]?.toLowerCase() === 'ipv6' && tokens[2]?.toLowerCase() === 'route') {
                const dst = tokens[3];
                if (!dst) {
                    return { ok: false, lines: ['% Verwendung: no ipv6 route <Präfix/Len>'], prompt: makePrompt(), dialect: 'classic-cli' };
                }
                const res = ctx.removeRoute6(device.id, dst);
                return {
                    ok: res.ok,
                    lines: [res.ok ? `IPv6-Route ${dst} entfernt.` : `% ${res.error ?? 'Fehler.'}`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if ((cmd === 'ip' && tokens[1]?.toLowerCase() === 'default-gateway') ||
                (cmd === 'no' && tokens[1]?.toLowerCase() === 'ip' && tokens[2]?.toLowerCase() === 'default-gateway')) {
                const isNo = cmd === 'no';
                const gw = isNo ? tokens[3] : tokens[2];
                if (!isNo && (!gw || !isValidIpv4(gw))) {
                    return {
                        ok: false,
                        lines: ['% Verwendung: ip default-gateway <IP> (no ip default-gateway)'],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                ctx.removeRoute(device.id, '0.0.0.0', '0.0.0.0');
                if (!isNo)
                    ctx.addRoute(device.id, { dst: '0.0.0.0', mask: '0.0.0.0', nextHop: gw });
                return {
                    ok: true,
                    lines: [isNo ? 'Default-Gateway entfernt.' : `Default-Gateway ${gw} gesetzt (Route 0.0.0.0/0).`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (cmd === 'ip' && tokens[1]?.toLowerCase() === 'route') {
                const net = tokens[2];
                const mask = tokens[3];
                const gw = tokens[4];
                if (!net || !mask || !gw || !isValidIpv4(net) || !isValidMask(mask) || !isValidIpv4(gw)) {
                    return {
                        ok: false,
                        lines: ['% Verwendung: ip route <Netz-IP> <Subnetzmaske> <Next-Hop-IP>'],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                const normalizedDst = networkAddress(net, mask);
                ctx.addRoute(device.id, { dst: normalizedDst, mask, nextHop: gw });
                return {
                    ok: true,
                    lines: [`Statische Route ${normalizedDst}/${maskToPrefix(mask)} via ${gw} gesetzt.`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (cmd === 'no' && tokens[1]?.toLowerCase() === 'ip' && tokens[2]?.toLowerCase() === 'route') {
                const net = tokens[3];
                const mask = tokens[4];
                if (!net || !mask || !isValidIpv4(net) || !isValidMask(mask)) {
                    return {
                        ok: false,
                        lines: ['% Verwendung: no ip route <Netz-IP> <Subnetzmaske>'],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                const removed = ctx.removeRoute(device.id, networkAddress(net, mask), mask);
                return {
                    ok: removed,
                    lines: [removed ? 'Route entfernt.' : '% Keine passende statische Route gefunden.'],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            return {
                ok: false,
                lines: [`% Unbekannter Konfigurationsbefehl: "${rawInput.trim()}".`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        // Interface config mode (config-if)
        if (cmd === 'end') {
            session.classicMode = 'priv';
            session.activeIfaceId = undefined;
            return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
        }
        if (cmd === 'exit') {
            session.classicMode = 'config';
            session.activeIfaceId = undefined;
            return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
        }
        if (cmd === 'interface' || cmd === 'int') {
            let ifName = tokens[1];
            if (ifName && ifName.toLowerCase() === 'vlan' && tokens[2] && /^\d+$/.test(tokens[2])) {
                ifName = `vlan${tokens[2]}`;
            }
            if (!ifName) {
                return {
                    ok: false,
                    lines: ['% Verwendung: interface <Name>'],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            let iface = findInterface(device, ifName);
            if (!iface) {
                const subMatch = /^([a-zA-Z0-9_-]+)\.(\d+)$/.exec(ifName);
                const sviMatch = /^vlan(\d+)$/i.exec(ifName);
                if (subMatch && (device.type === 'router' || device.type === 'firewall')) {
                    const parent = findInterface(device, subMatch[1]);
                    const vid = Number(subMatch[2]);
                    if (parent && vid >= 1 && vid <= 4094) {
                        const res = ctx.addSubinterface(device.id, parent.id, vid, '0.0.0.0', '255.255.255.255');
                        if (res.ok) {
                            ctx.configureInterface(device.id, `${parent.id}.${vid}`, { ip: undefined, mask: undefined });
                            const fresh = ctx.getDevice(device.id) ?? device;
                            iface = findInterface(fresh, `${parent.id}.${vid}`);
                        }
                    }
                }
                else if (sviMatch && (device.type === 'l3switch' || device.type === 'switch')) {
                    const vid = Number(sviMatch[1]);
                    if (vid >= 1 && vid <= 4094) {
                        const res = ctx.addSvi(device.id, vid, '0.0.0.0', '255.255.255.255');
                        if (res.ok) {
                            ctx.configureInterface(device.id, `vlan${vid}`, { ip: undefined, mask: undefined });
                            const fresh = ctx.getDevice(device.id) ?? device;
                            iface = findInterface(fresh, `vlan${vid}`);
                        }
                    }
                }
            }
            if (!iface) {
                return {
                    ok: false,
                    lines: [`% Schnittstelle "${ifName}" existiert nicht.`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            session.activeIfaceId = iface.id;
            return { ok: true, lines: [], prompt: makePrompt(), dialect: 'classic-cli' };
        }
        const activeIf = session.activeIfaceId
            ? device.interfaces.find((i) => i.id === session.activeIfaceId)
            : undefined;
        if (!activeIf) {
            session.classicMode = 'config';
            return { ok: false, lines: ['% Aktive Schnittstelle nicht mehr vorhanden.'], prompt: makePrompt(), dialect: 'classic-cli' };
        }
        if (cmd === 'switchport' || cmd === 'sw') {
            const sub = (tokens[1] ?? '').toLowerCase();
            if (sub === 'mode') {
                const modeVal = (tokens[2] ?? '').toLowerCase();
                if (modeVal !== 'access' && modeVal !== 'trunk') {
                    return {
                        ok: false,
                        lines: ['% Verwendung: switchport mode access|trunk'],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                const res = ctx.configureSwitchport(device.id, activeIf.id, { switchportMode: modeVal });
                return {
                    ok: res.ok,
                    lines: [res.ok ? `${activeIf.name}: Switchport-Modus auf ${modeVal} gesetzt.` : `% ${res.error ?? 'Fehler.'}`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (sub === 'access' && tokens[2]?.toLowerCase() === 'vlan') {
                const idTok = tokens[3];
                if (!idTok || !/^\d+$/.test(idTok)) {
                    return {
                        ok: false,
                        lines: ['% Verwendung: switchport access vlan <id>'],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                const vid = Number(idTok);
                const res = ctx.configureSwitchport(device.id, activeIf.id, { accessVlan: vid });
                return {
                    ok: res.ok,
                    lines: [res.ok ? `${activeIf.name}: Access-VLAN auf ${vid} gesetzt.` : `% ${res.error ?? 'Fehler.'}`],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            if (sub === 'trunk') {
                const tSub = (tokens[2] ?? '').toLowerCase();
                if (tSub === 'native' && tokens[3]?.toLowerCase() === 'vlan') {
                    const idTok = tokens[4];
                    if (!idTok || !/^\d+$/.test(idTok)) {
                        return {
                            ok: false,
                            lines: ['% Verwendung: switchport trunk native vlan <id>'],
                            prompt: makePrompt(),
                            dialect: 'classic-cli',
                        };
                    }
                    const vid = Number(idTok);
                    const res = ctx.configureSwitchport(device.id, activeIf.id, { nativeVlan: vid });
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `${activeIf.name}: Native-VLAN auf ${vid} gesetzt.` : `% ${res.error ?? 'Fehler.'}`],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                if (tSub === 'allowed' && tokens[3]?.toLowerCase() === 'vlan') {
                    const valTok = tokens[4];
                    const parsed = valTok ? parseAllowedVlansToken(valTok) : null;
                    if (!parsed) {
                        return {
                            ok: false,
                            lines: ['% Verwendung: switchport trunk allowed vlan <csv|all>'],
                            prompt: makePrompt(),
                            dialect: 'classic-cli',
                        };
                    }
                    const res = ctx.configureSwitchport(device.id, activeIf.id, { allowedVlans: parsed });
                    const label = parsed === 'all' ? 'all' : parsed.join(',');
                    return {
                        ok: res.ok,
                        lines: [res.ok ? `${activeIf.name}: Allowed-VLANs auf ${label} gesetzt.` : `% ${res.error ?? 'Fehler.'}`],
                        prompt: makePrompt(),
                        dialect: 'classic-cli',
                    };
                }
                return {
                    ok: false,
                    lines: ['% Verwendung: switchport trunk native vlan <id> | allowed vlan <csv|all>'],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            return {
                ok: false,
                lines: ['% Verwendung: switchport mode|access|trunk ...'],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === 'channel-group') {
            const grpTok = tokens[1];
            const modeKw = (tokens[2] ?? '').toLowerCase();
            const modeVal = (tokens[3] ?? '').toLowerCase();
            if (!grpTok ||
                !/^\d+$/.test(grpTok) ||
                modeKw !== 'mode' ||
                (modeVal !== 'active' && modeVal !== 'passive' && modeVal !== 'on')) {
                return {
                    ok: false,
                    lines: ['% Verwendung: channel-group <id> mode active|passive|on'],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            const grp = Number(grpTok);
            const res = ctx.configureSwitchport(device.id, activeIf.id, {
                channelGroup: grp,
                channelMode: modeVal,
            });
            return {
                ok: res.ok,
                lines: [
                    res.ok
                        ? `${activeIf.name}: LAG lag${grp} (Modus ${modeVal}) zugewiesen.`
                        : `% ${res.error ?? 'Fehler.'}`,
                ],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === 'no' && tokens[1]?.toLowerCase() === 'channel-group') {
            const res = ctx.configureSwitchport(device.id, activeIf.id, { channelGroup: null });
            return {
                ok: res.ok,
                lines: [res.ok ? `${activeIf.name}: aus Channel-Group entfernt.` : `% ${res.error ?? 'Fehler.'}`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === 'encapsulation' && tokens[1]?.toLowerCase() === 'dot1q') {
            const vidTok = tokens[2];
            if (!vidTok || !/^\d+$/.test(vidTok)) {
                return { ok: false, lines: ['% Verwendung: encapsulation dot1q <vlan-id>'], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            return {
                ok: true,
                lines: [`${activeIf.name}: 802.1Q-Kapselung für VLAN ${vidTok} aktiv.`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === 'ipv6' && tokens[1]?.toLowerCase().startsWith('addr')) {
            const cidr = tokens[2];
            if (!cidr) {
                return { ok: false, lines: ['% Verwendung: ipv6 address <IPv6/Präfix>'], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            const res = ctx.configureIpv6(device.id, activeIf.id, { ipv6: cidr });
            return {
                ok: res.ok,
                lines: [res.ok ? `${activeIf.name}: IPv6 ${cidr} gesetzt.` : `% ${res.error ?? 'Fehler.'}`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === 'no' && tokens[1]?.toLowerCase() === 'ipv6' && tokens[2]?.toLowerCase().startsWith('addr')) {
            const res = ctx.configureIpv6(device.id, activeIf.id, { ipv6: null });
            return {
                ok: res.ok,
                lines: [res.ok ? `${activeIf.name}: IPv6-Adresse entfernt.` : `% ${res.error ?? 'Fehler.'}`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === 'ipv6' && tokens[1]?.toLowerCase() === 'nd' && tokens[2]?.toLowerCase() === 'prefix') {
            const cidr = tokens[3];
            if (!cidr) {
                return { ok: false, lines: ['% Verwendung: ipv6 nd prefix <Präfix/64>'], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            const res = ctx.configureIpv6(device.id, activeIf.id, { raPrefix: cidr });
            return {
                ok: res.ok,
                lines: [res.ok ? `${activeIf.name}: RA-Präfix ${cidr} gesetzt.` : `% ${res.error ?? 'Fehler.'}`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === 'ip' && tokens[1]?.toLowerCase() === 'nat') {
            const side = (tokens[2] ?? '').toLowerCase();
            if (side !== 'inside' && side !== 'outside') {
                return { ok: false, lines: ['% Verwendung: ip nat inside | outside'], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            const cur = device.nat
                ? {
                    enabled: true,
                    insideIfaces: device.nat.insideIfaces.slice(),
                    ...(device.nat.outsideIface ? { outsideIface: device.nat.outsideIface } : {}),
                    mode: 'pat',
                }
                : { enabled: true, insideIfaces: [], mode: 'pat' };
            if (side === 'inside') {
                cur.insideIfaces = Array.from(new Set([...cur.insideIfaces, activeIf.id]));
                if (cur.outsideIface === activeIf.id)
                    delete cur.outsideIface;
            }
            else {
                cur.insideIfaces = cur.insideIfaces.filter((x) => x !== activeIf.id);
                cur.outsideIface = activeIf.id;
            }
            const res = ctx.configureNat(device.id, cur);
            return {
                ok: res.ok,
                lines: [res.ok ? `${activeIf.name}: als NAT-${side.toUpperCase()} markiert.` : `% ${res.error ?? 'Fehler.'}`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === 'ip' && tokens[1]?.toLowerCase() === 'access-group') {
            const aclName = tokens[2];
            const dir = (tokens[3] ?? '').toLowerCase();
            if (!aclName || (dir !== 'in' && dir !== 'out')) {
                return { ok: false, lines: ['% Verwendung: ip access-group <ACL-Name> in|out'], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            const res = ctx.bindAcl(device.id, activeIf.id, dir, aclName);
            return {
                ok: res.ok,
                lines: [res.ok ? `${activeIf.name}: ACL "${aclName}" (${dir.toUpperCase()}) gebunden.` : `% ${res.error ?? 'Fehler.'}`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === 'no' && tokens[1]?.toLowerCase() === 'ip' && tokens[2]?.toLowerCase() === 'access-group') {
            const dir = (tokens[4] ?? tokens[3] ?? '').toLowerCase();
            if (dir !== 'in' && dir !== 'out') {
                return { ok: false, lines: ['% Verwendung: no ip access-group [Name] in|out'], prompt: makePrompt(), dialect: 'classic-cli' };
            }
            const res = ctx.bindAcl(device.id, activeIf.id, dir, null);
            return {
                ok: res.ok,
                lines: [res.ok ? `${activeIf.name}: ACL-${dir.toUpperCase()} gelöst.` : `% ${res.error ?? 'Fehler.'}`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === 'ip' && tokens[1]?.toLowerCase().startsWith('addr')) {
            const ip = tokens[2];
            const mask = tokens[3];
            if (!ip || !mask || !isValidIpv4(ip) || !isValidMask(mask)) {
                return {
                    ok: false,
                    lines: ['% Verwendung: ip address <IPv4> <Subnetzmaske>'],
                    prompt: makePrompt(),
                    dialect: 'classic-cli',
                };
            }
            ctx.configureInterface(device.id, activeIf.id, { ip, mask });
            return {
                ok: true,
                lines: [`${activeIf.name}: IP ${formatCidr(ip, mask)} gesetzt.`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === 'no' && tokens[1]?.toLowerCase() === 'ip' && tokens[2]?.toLowerCase().startsWith('addr')) {
            ctx.configureInterface(device.id, activeIf.id, { ip: undefined, mask: undefined });
            return { ok: true, lines: [`${activeIf.name}: IP-Adresse entfernt.`], prompt: makePrompt(), dialect: 'classic-cli' };
        }
        if (cmd === 'no' && tokens[1]?.toLowerCase().startsWith('sh')) {
            ctx.configureInterface(device.id, activeIf.id, { up: true });
            return {
                ok: true,
                lines: [`%LINK-UP: Schnittstelle ${activeIf.name} ist jetzt administrativ UP.`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        if (cmd === 'shutdown' || cmd === 'shut') {
            ctx.configureInterface(device.id, activeIf.id, { up: false });
            return {
                ok: true,
                lines: [`%LINK-DOWN: Schnittstelle ${activeIf.name} ist jetzt administrativ DOWN.`],
                prompt: makePrompt(),
                dialect: 'classic-cli',
            };
        }
        return {
            ok: false,
            lines: [`% Unbekannter Schnittstellen-Befehl: "${rawInput.trim()}".`],
            prompt: makePrompt(),
            dialect: 'classic-cli',
        };
    },
};
/* ==========================================================================
 * Dialect Registry & Public Entrypoints
 * ========================================================================== */
const DIALECT_REGISTRY = new Map([
    ['standard', standardDialect],
    ['classic-cli', classicCliDialect],
]);
export function getDialects() {
    return Array.from(DIALECT_REGISTRY.values()).map((d) => ({
        id: d.id,
        label: d.label,
        description: d.description,
    }));
}
export function getPromptForDevice(device, dialectId, session) {
    if (isHostDevice(device))
        return getLinuxPrompt(device);
    const dialect = DIALECT_REGISTRY.get(dialectId) ?? standardDialect;
    return dialect.getPrompt(device, session);
}
export function getCompletionsForDevice(device, partial, dialectId, session) {
    if (isHostDevice(device))
        return getLinuxCompletions(device, partial);
    const dialect = DIALECT_REGISTRY.get(dialectId) ?? standardDialect;
    return dialect.getCompletions(device, partial, session);
}
export function execCliForDevice(ctx, device, rawInput, dialectId, session) {
    if (isHostDevice(device)) {
        return execLinuxShell(ctx, device, rawInput, dialectId);
    }
    const dialect = DIALECT_REGISTRY.get(dialectId) ?? standardDialect;
    return dialect.exec(ctx, device, rawInput, session);
}
