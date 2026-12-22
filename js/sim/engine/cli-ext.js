/* ==========================================================================
 * Standard-CLI extensions
 *
 * Commands taught in the course that go beyond the original simulator core:
 * interface ranges, LAG interfaces, port details, saved configuration,
 * STP edge / BPDU Guard, port security, LLDP, VRRP, DHCP relay and pools,
 * NAT masquerade / static, OSPF passive, IPv6 forwarding, management,
 * syslog, NTP, DHCP snooping and ARP inspection.
 *
 * Configuration lives in DeviceSpec.ext / InterfaceSpec.ext, is saved with
 * the topology and is applied by the engine (simulation.ts).
 * ========================================================================== */
import { formatCidr, intToIp, ipToInt, isInSubnet, isValidIpv4, maskToPrefix, parseCidr, usableHostRange } from './ip.js';
import { isValidIpv6 } from './ipv6.js';
import { negotiateLink } from './link-config.js';
const EXT_BOOT_DATE = Date.UTC(2026, 0, 12, 8, 0, 0);
function out(ok, lines, prompt) {
    return { ok, lines, prompt, dialect: 'standard' };
}
function findIface(device, token) {
    const lower = token.toLowerCase();
    return (device.interfaces.find((i) => i.name === token) ??
        device.interfaces.find((i) => i.name.toLowerCase() === lower) ??
        device.interfaces.find((i) => i.id.toLowerCase() === lower));
}
function ifaceList(device) {
    return device.interfaces
        .filter((i) => i.media !== 'console')
        .map((i) => i.name)
        .join(', ');
}
function notFound(device, name, prompt) {
    return out(false, [`Schnittstelle "${name}" nicht gefunden. Vorhanden: ${ifaceList(device)}.`], prompt);
}
function dext(device) {
    if (!device.ext)
        device.ext = {};
    return device.ext;
}
function isVlanId(token) {
    return /^\d{1,4}$/.test(token) && Number(token) >= 1 && Number(token) <= 4094;
}
function iext(iface) {
    if (!iface.ext)
        iface.ext = {};
    return iface.ext;
}
function unquote(tokens) {
    return tokens.join(' ').trim().replace(/^"(.*)"$/, '$1').replace(/^'(.*)'$/, '$1');
}
/** Small stable hash so passwords never appear in clear text in the configuration. */
function passwordHash(pw) {
    let h1 = 0x811c9dc5;
    let h2 = 0x01000193;
    for (let i = 0; i < pw.length; i++) {
        h1 = Math.imul(h1 ^ pw.charCodeAt(i), 0x01000193) >>> 0;
        h2 = Math.imul(h2 + pw.charCodeAt(i), 0x5bd1e995) >>> 0;
    }
    return `$6$${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}
function linkOf(ctx, device, iface) {
    return ctx.getLinksForDevice(device.id).find((l) => l.localIfaceId === (iface.parentId ?? iface.id));
}
function linkState(ctx, device, iface) {
    if (iface.isSvi)
        return iface.up ? 'up' : 'down';
    const l = linkOf(ctx, device, iface);
    if (!l || !l.link.up || l.link.faults?.cableCut || !iface.up || device.powered === false)
        return 'down';
    if (!negotiatedAt(ctx, device, iface).up)
        return 'down';
    const peerIf = l.peerDevice?.interfaces.find((i) => i.id === l.peerIfaceId);
    return peerIf && peerIf.up && l.peerDevice?.powered !== false ? 'up' : 'down';
}
/** What this end and its peer really run at. */
function negotiatedAt(ctx, device, iface) {
    const l = linkOf(ctx, device, iface);
    const peer = l?.peerDevice?.interfaces.find((i) => i.id === l.peerIfaceId);
    const n = negotiateLink(iface, peer, l?.link.speedMbps ?? iface.speedMbps ?? 1000);
    return { ...n, cabled: Boolean(l && peer), mismatch: Boolean(l && peer && n.up && n.duplexA !== n.duplexB) };
}
function speedLabel(ctx, device, iface, linkUp) {
    const set = iface.ext?.speed;
    if (typeof set === 'number')
        return String(set);
    return linkUp ? `${negotiatedAt(ctx, device, iface).speedMbps} (auto)` : 'auto';
}
function duplexLabel(ctx, device, iface, linkUp) {
    const set = iface.ext?.duplex;
    if (set && set !== 'auto')
        return set;
    return linkUp ? `${negotiatedAt(ctx, device, iface).duplexA} (auto)` : 'auto';
}
function statusWord(ctx, device, iface) {
    if (iface.ext?.blocked)
        return 'gesperrt';
    if (!iface.up)
        return 'aus';
    return linkState(ctx, device, iface) === 'up' ? 'up' : 'down';
}
/* ----------------------------- show helpers ----------------------------- */
function showInterfacesBrief(ctx, device) {
    const lines = ['Port     Admin  Link  VLAN   Duplex  Speed  Beschreibung'];
    for (const iface of device.interfaces) {
        if (iface.media === 'console')
            continue;
        const link = linkState(ctx, device, iface);
        const admin = iface.ext?.blocked ? 'gesp.' : iface.up ? 'up' : 'down';
        const vlan = iface.isSvi
            ? 'SVI'
            : (iface.switchportMode ?? 'access') === 'trunk' && device.type !== 'router'
                ? 'trunk'
                : device.type === 'switch' || device.type === 'l3switch'
                    ? String(iface.accessVlan ?? 1)
                    : iface.ip
                        ? 'L3'
                        : '–';
        const d = duplexLabel(ctx, device, iface, link === 'up').replace(' (auto)', '');
        const sp = speedLabel(ctx, device, iface, link === 'up').replace(' (auto)', '');
        lines.push(`${iface.name.padEnd(7)}  ${admin.padEnd(5)}  ${link.padEnd(4)}  ${vlan.padEnd(5)}  ${d.padEnd(6)}  ${sp.padEnd(5)}  ${iface.ext?.description ?? ''}`.trimEnd());
    }
    return lines;
}
function showInterfaceDetail(ctx, device, iface) {
    const link = linkState(ctx, device, iface);
    const e = iface.ext ?? {};
    const l = linkOf(ctx, device, iface);
    const lines = [
        `${iface.name}: Admin ${iface.up ? 'up' : 'down'}, Link ${link}${e.blocked ? `, gesperrt (${e.blocked === 'bpdu-guard' ? 'BPDU Guard' : 'Port Security'})` : ''}`,
        `  Beschreibung: ${e.description ?? '–'}`,
        `  MAC ${iface.mac}${iface.ip && iface.mask ? ` · IP ${formatCidr(iface.ip, iface.mask)}` : ''}`,
        `  Speed ${speedLabel(ctx, device, iface, link === 'up')} · Duplex ${duplexLabel(ctx, device, iface, link === 'up')}`,
    ];
    if (device.type === 'switch' || device.type === 'l3switch') {
        const mode = iface.switchportMode ?? 'access';
        lines.push(mode === 'trunk'
            ? `  Modus trunk · native ${iface.nativeVlan ?? 1} · erlaubt ${iface.allowedVlans === undefined || iface.allowedVlans === 'all' ? 'alle' : iface.allowedVlans.join(',')}`
            : `  Modus access · VLAN ${iface.accessVlan ?? 1}`);
        if (iface.channelGroup !== undefined)
            lines.push(`  Mitglied von lag${iface.channelGroup} (${iface.channelMode ?? 'on'})`);
    }
    if (l?.peerDevice) {
        const peerIf = l.peerDevice.interfaces.find((i) => i.id === l.peerIfaceId);
        lines.push(`  Gegenstelle ${l.peerDevice.name}:${peerIf?.name ?? l.peerIfaceId}`);
    }
    const nego = negotiatedAt(ctx, device, iface);
    if (nego.cabled && !nego.up)
        lines.push('  Kein Link: Beide Seiten sind fest auf unterschiedliche Geschwindigkeiten eingestellt.');
    const errors = ctx.getPortErrors(device.id, iface.id);
    lines.push(`  Zähler: CRC-Fehler ${errors.crc} · Late Collisions ${errors.lateCollisions}${link === 'up' && nego.mismatch ? ' (Duplex-Mismatch: Die Zähler steigen mit jedem Frame)' : ''}`);
    return lines;
}
function runningConfig(ctx, device) {
    const lines = [`set hostname ${device.name}`];
    const e = device.ext ?? {};
    if (e.domain)
        lines.push(`set domain ${e.domain}`);
    for (const v of device.vlans ?? [])
        if (v.id !== 1)
            lines.push(`set vlan ${v.id} name ${v.name}`);
    for (const iface of device.interfaces) {
        if (iface.media === 'console')
            continue;
        const x = iface.ext ?? {};
        const n = iface.name;
        if (x.description)
            lines.push(`set interface ${n} description "${x.description}"`);
        if (iface.ip && iface.mask)
            lines.push(`set interface ${n} ip ${formatCidr(iface.ip, iface.mask)}`);
        if (iface.ipv6)
            lines.push(`set interface ${n} ipv6 ${iface.ipv6}`);
        if (iface.raPrefix)
            lines.push(`set interface ${n} ra-prefix ${iface.raPrefix}`);
        if (typeof x.speed === 'number')
            lines.push(`set interface ${n} speed ${x.speed}`);
        if (x.duplex && x.duplex !== 'auto')
            lines.push(`set interface ${n} duplex ${x.duplex}`);
        if (device.type === 'switch' || device.type === 'l3switch') {
            if (!iface.isSvi && !iface.parentId) {
                if (iface.switchportMode === 'trunk') {
                    lines.push(`set interface ${n} mode trunk`);
                    if (iface.nativeVlan !== undefined && iface.nativeVlan !== 1)
                        lines.push(`set interface ${n} trunk native ${iface.nativeVlan}`);
                    if (Array.isArray(iface.allowedVlans))
                        lines.push(`set interface ${n} trunk allowed ${iface.allowedVlans.join(',')}`);
                }
                else if (iface.accessVlan !== undefined && iface.accessVlan !== 1) {
                    lines.push(`set interface ${n} vlan ${iface.accessVlan}`);
                }
            }
            if (iface.channelGroup !== undefined)
                lines.push(`set interface ${n} lag ${iface.channelGroup} mode ${iface.channelMode ?? 'on'}`);
        }
        if (x.stpEdge)
            lines.push(`set interface ${n} stp edge`);
        if (x.bpduGuard)
            lines.push(`set interface ${n} stp bpdu-guard`);
        if (x.portSecurity?.enabled) {
            const ps = x.portSecurity;
            lines.push(`set interface ${n} port-security enable`);
            if (ps.max !== 1)
                lines.push(`set interface ${n} port-security max ${ps.max}`);
            if (ps.violation !== 'shutdown')
                lines.push(`set interface ${n} port-security violation ${ps.violation}`);
            if (ps.sticky)
                lines.push(`set interface ${n} port-security sticky`);
            for (const m of ps.macs)
                lines.push(`set interface ${n} port-security mac ${m}`);
        }
        if (x.lldpTx === false && x.lldpRx === false)
            lines.push(`set interface ${n} lldp disabled`);
        if (x.dhcpRelay)
            lines.push(`set interface ${n} dhcp-relay ${x.dhcpRelay}`);
        if (x.dhcpSnoopingTrust)
            lines.push(`set interface ${n} dhcp-snooping trust`);
        if (x.dhcpSnoopingRate)
            lines.push(`set interface ${n} dhcp-snooping rate-limit ${x.dhcpSnoopingRate}`);
        if (x.arpInspectionTrust)
            lines.push(`set interface ${n} arp-inspection trust`);
        if (x.arpInspectionRate)
            lines.push(`set interface ${n} arp-inspection rate-limit ${x.arpInspectionRate}`);
        if (iface.aclIn)
            lines.push(`set interface ${n} acl-in ${iface.aclIn}`);
        if (iface.aclOut)
            lines.push(`set interface ${n} acl-out ${iface.aclOut}`);
        if (!iface.up && !x.blocked)
            lines.push(`set interface ${n} down`);
    }
    if (device.stpPriority !== undefined)
        lines.push(`set stp priority ${device.stpPriority}`);
    if (device.stpEnabled === false)
        lines.push('set stp disable');
    for (const r of device.routes ?? []) {
        if (!r.nextHop)
            continue;
        const cidr = r.mask === '0.0.0.0' ? 'default' : `${r.dst}/${maskToPrefix(r.mask)}`;
        lines.push(`set route ${cidr} via ${r.nextHop}`);
    }
    for (const r of device.routes6 ?? []) {
        lines.push(`set route6 ${r.dst === '::/0' ? 'default' : r.dst}${r.nextHop ? ` via ${r.nextHop}` : ''}${r.iface ? ` dev ${r.iface}` : ''}`);
    }
    if (e.ipv6Forwarding === false)
        lines.push('set ipv6 forwarding disable');
    if (device.ospf?.enabled) {
        lines.push('set ospf enable');
        if (device.ospf.routerId)
            lines.push(`set ospf router-id ${device.ospf.routerId}`);
        for (const net of device.ospf.networks)
            lines.push(`set ospf network ${net.network}/${maskToPrefix(net.mask)} area ${net.area}`);
        for (const iface of device.interfaces)
            if (iface.ext?.ospfPassive)
                lines.push(`set ospf passive ${iface.name}`);
    }
    for (const p of device.dhcpPools ?? []) {
        lines.push(`set dhcp pool ${p.name} network ${p.network}/${maskToPrefix(p.mask)}`);
        lines.push(`set dhcp pool ${p.name} range ${p.rangeStart} ${p.rangeEnd}`);
        if (p.gateway)
            lines.push(`set dhcp pool ${p.name} gateway ${p.gateway}`);
        if (p.dns)
            lines.push(`set dhcp pool ${p.name} dns ${p.dns}`);
    }
    for (const ex of e.dhcpExcluded ?? [])
        lines.push(`set dhcp exclude ${ex}`);
    if (device.nat?.enabled) {
        for (const i of device.nat.insideIfaces)
            lines.push(`set nat inside ${i}`);
        if (device.nat.outsideIface)
            lines.push(`set nat outside ${device.nat.outsideIface}`);
        for (const src of e.natSources ?? [])
            lines.push(`set nat source ${src} masquerade`);
        for (const m of e.natStatic ?? [])
            lines.push(`set nat static ${m.inside} ${m.outside}`);
        lines.push('set nat enable');
    }
    for (const acl of device.acls ?? []) {
        for (const r of acl.rules) {
            lines.push(`set acl ${acl.name} ${r.action} ${r.protocol} ${r.src} ${r.dst}${r.dstPort !== undefined ? ` port ${r.dstPort}` : ''}`);
        }
    }
    for (const g of e.vrrp ?? []) {
        lines.push(`set vrrp ${g.group} interface ${g.iface} ip ${g.vip}`);
        if (g.priority !== 100)
            lines.push(`set vrrp ${g.group} priority ${g.priority}`);
        if (!g.preempt)
            lines.push(`set vrrp ${g.group} preempt disable`);
    }
    if (e.lldpEnabled === false)
        lines.push('set lldp disable');
    if (e.lagHash)
        lines.push(`set lag hash ${e.lagHash}`);
    if (e.ospfRefBwMbps)
        lines.push(`set ospf reference-bandwidth ${e.ospfRefBwMbps}`);
    if (e.timezone)
        lines.push(`set timezone ${e.timezone}`);
    for (const u of e.users ?? [])
        lines.push(`set user ${u.name} password-hash ${u.hash}`);
    if (e.sshKeyBits)
        lines.push(`set ssh key rsa ${e.sshKeyBits}`);
    if (e.sshVersion)
        lines.push(`set ssh version ${e.sshVersion}`);
    if (e.management) {
        const m = e.management;
        if (!m.telnet)
            lines.push('set management telnet disable');
        if (m.ssh !== undefined)
            lines.push(`set management ssh ${m.ssh ? 'enable' : 'disable'}`);
        if (m.https)
            lines.push('set management https enable');
        if (m.loginLocal)
            lines.push('set management login local-users');
        if (m.idleTimeoutMin)
            lines.push(`set management idle-timeout ${m.idleTimeoutMin}`);
        for (const a of m.allow ?? [])
            lines.push(`set management allow ${a}`);
    }
    for (const s of e.syslog?.servers ?? [])
        lines.push(`set syslog server ${s.ip} level ${s.level}`);
    if (e.syslog?.bufferSize)
        lines.push(`set syslog buffer size ${e.syslog.bufferSize} level ${e.syslog.bufferLevel ?? 7}`);
    if (e.syslog?.consoleLevel !== undefined)
        lines.push(`set syslog console level ${e.syslog.consoleLevel}`);
    if (e.syslog?.timestamp)
        lines.push(`set syslog timestamp ${e.syslog.timestamp}`);
    for (const s of e.ntpServers ?? [])
        lines.push(`set ntp server ${s}`);
    if (e.dhcpSnooping?.enabled) {
        lines.push('set dhcp-snooping enable');
        for (const v of e.dhcpSnooping.vlans)
            lines.push(`set dhcp-snooping vlan ${v}`);
    }
    for (const v of e.arpInspection?.vlans ?? [])
        lines.push(`set arp-inspection vlan ${v}`);
    for (const s of e.arpInspection?.static ?? [])
        lines.push(`set arp-inspection static ${s.ip} mac ${s.mac}${s.vlan ? ` vlan ${s.vlan}` : ''}`);
    return lines;
}
/** Best usable NTP source (lowest stratum), or undefined while the clock runs free. */
function ntpSynced(ctx, device) {
    return ctx
        .getNtpSources(device.id)
        .filter((s) => s.stratum !== undefined)
        .reduce((best, s) => (!best || s.stratum < best.stratum ? s : best), undefined);
}
function clockString(ctx, device) {
    const synced = ntpSynced(ctx, device);
    const base = synced ? EXT_BOOT_DATE : 0;
    const d = new Date(base + ctx.getTime());
    const days = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
    const pad = (n) => String(n).padStart(2, '0');
    const tz = device.ext?.timezone;
    return `${days[d.getUTCDay()]} ${pad(d.getUTCDate())}.${pad(d.getUTCMonth() + 1)}.${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC${tz ? ` (Anzeige-Zeitzone ${tz})` : ''}${synced ? '' : ' (nicht synchron)'}`;
}
const LOG_LEVEL_NAMES = ['emergency', 'alert', 'critical', 'error', 'warning', 'notice', 'info', 'debug'];
function showLog(ctx, device) {
    const base = ntpSynced(ctx, device) ? EXT_BOOT_DATE : 0;
    const sys = device.ext?.syslog;
    const size = sys?.bufferSize ?? 4096;
    const level = sys?.bufferLevel ?? 7;
    const lines = ctx
        .getDeviceLog(device.id)
        .filter((e) => e.level <= level)
        .map((e) => `${new Date(base + e.timeMs).toISOString().replace('T', ' ').slice(0, 19)} ${e.facility} ${LOG_LEVEL_NAMES[e.level]}: ${e.text}`);
    // The buffer is a ring: when it is full, the oldest messages go first
    let used = lines.reduce((sum, l) => sum + l.length + 1, 0);
    while (lines.length && used > size)
        used -= lines.shift().length + 1;
    return [
        `Puffer: ${size} Byte, Stufe 0 bis ${level} · Konsole: ${sys?.consoleLevel === undefined ? 'aus' : `Stufe 0 bis ${sys.consoleLevel}`}`,
        `Server: ${(sys?.servers ?? []).map((s) => `${s.ip} (0 bis ${s.level})`).join(', ') || 'keiner'}${sys?.servers.length ? ' · Versand per UDP 514 wird nicht simuliert' : ''}`,
        '',
        ...(lines.length ? lines : ['(keine Meldungen)']),
    ];
}
function natHints(nat) {
    return [
        ...(nat.insideIfaces.length ? [] : ['Noch fehlt die Innenseite: set nat inside <if>']),
        ...(nat.outsideIface ? [] : ['Noch fehlt die Außenseite: set nat outside <if>']),
    ];
}
function showStpPort(ctx, device, iface) {
    const stp = ctx.getStpState(device.id);
    const p = stp?.ports[iface.id];
    const e = iface.ext ?? {};
    return [
        `${iface.name}: Rolle ${p?.role ?? '–'} · Zustand ${e.blocked ? 'gesperrt' : p?.state ?? '–'} · Kosten ${p?.cost ?? '–'}`,
        `  Edge-Port: ${e.stpEdge ? 'ja (sofort forwarding)' : 'nein'} · BPDU Guard: ${e.bpduGuard ? 'an' : 'aus'}`,
        `  Linktyp: ${linkOf(ctx, device, iface)?.peerDevice ? 'point-to-point' : '–'}`,
    ];
}
/** port1 = first physical switch port, whatever the device calls it (eth0 …). */
function resolvePortAlias(device, tokens) {
    if (device.type !== 'switch' && device.type !== 'l3switch')
        return null;
    const ports = device.interfaces.filter((i) => i.media !== 'console' && !i.isSvi && !i.parentId);
    const first = /^(\D+)(\d+)$/.exec(ports[0]?.name ?? '');
    if (!first || first[1].toLowerCase() === 'port')
        return null;
    const shift = (n) => Number(n) - 1 + Number(first[2]);
    // Free text and ACL values stay untouched
    const last = tokens[3]?.toLowerCase() === 'description' ? 3 : tokens.length;
    let note = '';
    const mapped = tokens.map((t, i) => {
        const m = i < last ? /^port([1-9]\d{0,3})(?:-([1-9]\d{0,3}))?$/i.exec(t) : null;
        if (!m || findIface(device, t))
            return t;
        const name = `${first[1]}${shift(m[1])}${m[2] ? `-${shift(m[2])}` : ''}`;
        note = `${t} ist hier ${name}`;
        return name;
    });
    return note ? { line: mapped.join(' '), note } : null;
}
/* ------------------------------ main entry ------------------------------ */
export function execStandardExt(ctx, device, tokens, prompt, core, full) {
    const cmd = (tokens[0] ?? '').toLowerCase();
    const lower = tokens.map((t) => t.toLowerCase());
    // The lessons count switch ports from 1 (port1, port2 …). Accept that numbering here too.
    const alias = resolvePortAlias(device, tokens);
    if (alias) {
        const r = full(alias.line);
        return r.ok ? { ...r, lines: [...r.lines, `(${alias.note})`] } : r;
    }
    // Output filter: <command> | include <text>
    const pipe = tokens.indexOf('|');
    if (pipe > 0) {
        const filter = lower[pipe + 1];
        const needle = tokens.slice(pipe + 2).join(' ').toLowerCase();
        if ((filter !== 'include' && filter !== 'grep' && filter !== 'exclude') || !needle) {
            return out(false, ['Verwendung: <befehl> | include <text>  oder  | exclude <text>'], prompt);
        }
        const r = full(tokens.slice(0, pipe).join(' '));
        const keep = (l) => l.toLowerCase().includes(needle) !== (filter === 'exclude');
        return { ...r, lines: r.lines.filter(keep) };
    }
    /* --------------------------- save / show ---------------------------- */
    if (cmd === 'save' && lower[1] === 'config') {
        if (tokens[2]) {
            return out(true, [`Konfiguration (${runningConfig(ctx, device).length} Zeilen) nach ${tokens[2]} gesichert.`], prompt);
        }
        dext(device).savedConfig = runningConfig(ctx, device);
        ctx.saveStartupConfig(device.id);
        ctx.commitChange(device.id, 'Konfiguration gespeichert');
        return out(true, ['Konfiguration gespeichert. Sie gilt auch nach einem Neustart.'], prompt);
    }
    if (cmd === 'show') {
        const rest = lower.slice(1);
        const target = rest.join(' ');
        if (target === 'config' || target === 'configuration') {
            return out(true, runningConfig(ctx, device), prompt);
        }
        if (target === 'config saved') {
            const saved = device.ext?.savedConfig;
            return out(true, saved ? saved.slice() : ['Noch keine gespeicherte Konfiguration. Speichern mit "save config".'], prompt);
        }
        if (target === 'interfaces brief' || target === 'interface brief') {
            return out(true, showInterfacesBrief(ctx, device), prompt);
        }
        if ((rest[0] === 'interface' || rest[0] === 'interfaces') && rest.length === 2) {
            const lagNo = /^lag(\d+)$/i.exec(tokens[2]);
            const lag = lagNo && ctx.getLagGroups(device.id).find((g) => g.group === Number(lagNo[1]));
            if (lag) {
                const nameOf = (id) => device.interfaces.find((i) => i.id === id)?.name ?? id;
                return out(true, [
                    `${lag.name}: ${lag.status === 'up' ? 'up' : lag.status === 'mismatch' ? 'down (Einstellungen passen nicht zusammen)' : 'down'} · ${lag.speedMbps} Mbit/s · Modus ${lag.mode}`,
                    `  Mitglieder: ${lag.members.map((m) => `${nameOf(m)}${lag.activeMembers.includes(m) ? ' (aktiv)' : lag.suspendedMembers?.includes(m) ? ' (abweichende Einstellung)' : ' (inaktiv)'}`).join(', ')}`,
                    `  Verteilung: ${device.ext?.lagHash ?? 'src-dst-mac'}`,
                ], prompt);
            }
            const iface = findIface(device, tokens[2]);
            if (!iface)
                return notFound(device, tokens[2], prompt);
            return out(true, showInterfaceDetail(ctx, device, iface), prompt);
        }
        if (target === 'stp' || target === 'spanning-tree') {
            const base = core('show stp');
            const edges = device.interfaces.filter((i) => i.ext?.stpEdge || i.ext?.bpduGuard || i.ext?.blocked === 'bpdu-guard');
            if (!base.ok || edges.length === 0)
                return base;
            return out(true, base.lines.concat(['', `Edge-Ports: ${edges.map((i) => `${i.name}${i.ext?.bpduGuard ? ' (BPDU Guard)' : ''}${i.ext?.blocked === 'bpdu-guard' ? ' gesperrt' : ''}`).join(', ')}`]), prompt);
        }
        if (rest[0] === 'stp' && rest.length === 2) {
            const iface = findIface(device, tokens[2]);
            if (!iface)
                return notFound(device, tokens[2], prompt);
            return out(true, showStpPort(ctx, device, iface), prompt);
        }
        if (rest[0] === 'lldp') {
            if (rest.length === 1) {
                const on = device.ext?.lldpEnabled !== false;
                return out(true, [`LLDP: ${on ? 'an' : 'aus'}${on ? ' · senden alle 30 s · TTL 120 s' : ''}`], prompt);
            }
            if (rest[1] === 'interface' && tokens[3]) {
                const iface = findIface(device, tokens[3]);
                if (!iface)
                    return notFound(device, tokens[3], prompt);
                const tx = iface.ext?.lldpTx !== false && device.ext?.lldpEnabled !== false;
                const rx = iface.ext?.lldpRx !== false && device.ext?.lldpEnabled !== false;
                return out(true, [`${iface.name}: senden ${tx ? 'an' : 'aus'}, empfangen ${rx ? 'an' : 'aus'}`], prompt);
            }
            if (rest[1] === 'neighbors' || rest[1] === 'neighbor') {
                const nbs = ctx.getLldpNeighbors(device.id);
                if (device.ext?.lldpEnabled === false)
                    return out(true, ['LLDP ist ausgeschaltet.'], prompt);
                if (nbs.length === 0)
                    return out(true, ['Keine LLDP-Nachbarn.'], prompt);
                if (rest[2] === 'detail') {
                    const lines = [];
                    for (const n of nbs) {
                        lines.push(`Lokaler Port ${n.localIface}`, `  System Name: ${n.neighborName}`, `  Port ID: ${n.neighborPort}`, `  Capabilities: ${n.capabilities}`, `  Management-IP: ${n.managementIp ?? '–'}`, `  TTL: ${n.ttlSec} s`);
                    }
                    return out(true, lines, prompt);
                }
                const lines = ['Lokal   Nachbar   Port   Fähigkeit       TTL'];
                for (const n of nbs) {
                    lines.push(`${n.localIface.padEnd(6)}  ${n.neighborName.padEnd(8)}  ${n.neighborPort.padEnd(5)}  ${n.capabilities.padEnd(14)}  ${n.ttlSec}`);
                }
                return out(true, lines, prompt);
            }
        }
        if (rest[0] === 'vrrp') {
            const st = ctx.getVrrpStatus(device.id);
            if (st.length === 0)
                return out(true, ['Keine VRRP-Gruppen konfiguriert.'], prompt);
            if (rest[1] === 'detail') {
                const lines = [];
                for (const g of st) {
                    lines.push(`Gruppe ${g.group} auf ${g.iface}: ${g.state === 'master' ? 'Master' : g.state === 'backup' ? 'Backup' : 'Init'}`, `  Virtuelle IP ${g.vip} · virtuelle MAC ${g.virtualMac}`, `  Priorität ${g.priority} · Preemption ${g.preempt ? 'an' : 'aus'} · Advertisement 1 s`, `  Master: ${g.masterName ? `${g.masterName} (${g.masterIp ?? '?'})` : '–'}`);
                }
                return out(true, lines, prompt);
            }
            const lines = ['Gr.  Port  Zustand  Prio  Virt. IP'];
            for (const g of st) {
                const state = g.state === 'master' ? 'Master' : g.state === 'backup' ? 'Backup' : 'Init';
                lines.push(`${String(g.group).padEnd(3)}  ${g.iface.padEnd(4)}  ${state.padEnd(7)}  ${String(g.priority).padEnd(4)}  ${g.vip}`);
            }
            return out(true, lines, prompt);
        }
        if (target === 'ntp' || target === 'ntp status' || target === 'ntp associations') {
            const sources = ctx.getNtpSources(device.id);
            if (sources.length === 0)
                return out(true, ['Kein NTP-Server konfiguriert. Uhr läuft frei (nicht synchron).'], prompt);
            const synced = ntpSynced(ctx, device);
            const lines = [
                synced ? `Synchron: ja · Stratum ${synced.stratum + 1} · Quelle ${synced.ip}` : 'Synchron: nein (keine nutzbare Zeitquelle)',
                '',
                '  Server           Stratum  Zustand',
            ];
            for (const s of sources) {
                const state = s === synced || s.ip === synced?.ip ? 'aktuelle Quelle' : !s.reachable ? 'nicht erreichbar' : s.stratum === undefined ? 'selbst nicht synchron' : 'Reserve';
                lines.push(`${s.ip === synced?.ip ? '*' : ' '} ${s.ip.padEnd(15)}  ${String(s.stratum ?? 16).padEnd(7)}  ${state}`);
            }
            lines.push('  * = aktuell genutzte Quelle · Stratum 16 = nicht synchron');
            return out(true, lines, prompt);
        }
        if (target === 'clock')
            return out(true, [clockString(ctx, device)], prompt);
        if (target === 'log' || target === 'logging' || target === 'syslog')
            return out(true, showLog(ctx, device), prompt);
        if (target === 'ssh') {
            const e = device.ext ?? {};
            const m = e.management;
            if (!e.sshKeyBits) {
                return out(true, [m?.ssh === false
                        ? 'SSH: aus.'
                        : 'SSH: an (Voreinstellung im Simulator), noch ohne eigenen Host-Schlüssel. Erzeugen mit "set ssh key rsa 2048".'], prompt);
            }
            return out(true, [`SSH ${m?.ssh === false ? 'aus' : 'an'} · v${e.sshVersion ?? 2} · Host-Schlüssel RSA ${e.sshKeyBits} Bit · Timeout 120 s · 3 Versuche`, `Benutzer: ${(e.users ?? []).map((u) => u.name).join(', ') || 'keine'}`], prompt);
        }
        if (target === 'management') {
            const m = device.ext?.management ?? { telnet: true, loginLocal: false };
            return out(true, [
                `Telnet ${m.telnet ? 'an' : 'aus'} · SSH ${m.ssh !== false ? `v${device.ext?.sshVersion ?? 2} an` : 'aus'} · HTTPS ${m.https ? 'an' : 'aus'}`,
                `Anmeldung: ${m.loginLocal ? 'lokale Benutzer' : 'nur Passwort'} · Leerlauf: ${m.idleTimeoutMin ?? 10} min`,
                `Erlaubt von: ${(m.allow ?? []).join(', ') || 'überall'}`,
            ], prompt);
        }
        if (target === 'users') {
            const users = device.ext?.users ?? [];
            return out(true, users.length ? users.map((u) => `${u.name}  ${u.hash}`) : ['Keine lokalen Benutzer.'], prompt);
        }
        if (target === 'dhcp pools' || target === 'dhcp pool') {
            const pools = device.dhcpPools ?? [];
            if (pools.length === 0)
                return out(true, ['Keine DHCP-Pools konfiguriert.'], prompt);
            return out(true, pools.map((p) => `${p.name}: ${p.network}/${maskToPrefix(p.mask)} · ${p.rangeStart}–${p.rangeEnd}${p.gateway ? ` · GW ${p.gateway}` : ''}${p.dns ? ` · DNS ${p.dns}` : ''}`).concat((device.ext?.dhcpExcluded ?? []).length ? [`Ausgenommen: ${(device.ext?.dhcpExcluded ?? []).join(', ')}`] : []), prompt);
        }
        if (target === 'dhcp-snooping bindings') {
            const ds = device.ext?.dhcpSnooping;
            if (!ds?.enabled)
                return out(true, ['DHCP Snooping ist aus: keine Binding-Tabelle.'], prompt);
            const rows = ctx.getSnoopBindings(device.id).map((b) => `${b.mac}  ${b.ip.padEnd(15)}  ${String(Math.round((b.expiresAtMs - ctx.getTime()) / 1000)).padEnd(6)}  ${String(b.vlan).padEnd(4)}  ${device.interfaces.find((i) => i.id === b.ifaceId)?.name ?? b.ifaceId}`);
            return out(true, ['MAC                IP               Rest-s  VLAN  Port', ...(rows.length ? rows : ['(noch keine Einträge: Clients holen sich erst eine Adresse per DHCP)'])], prompt);
        }
        if (target === 'dhcp-snooping') {
            const ds = device.ext?.dhcpSnooping;
            const trusted = device.interfaces.filter((i) => i.ext?.dhcpSnoopingTrust).map((i) => i.name);
            return out(true, [`DHCP Snooping: ${ds?.enabled ? 'an' : 'aus'} · VLANs ${ds?.vlans.join(',') || '–'}`, `Trusted: ${trusted.join(', ') || 'keine'}`], prompt);
        }
        if (target === 'arp-inspection') {
            const ai = device.ext?.arpInspection;
            return out(true, [
                `ARP Inspection: VLANs ${ai?.vlans.join(',') || '–'}`,
                `Prüfquelle: DHCP-Snooping-Tabelle${ai?.static.length ? ` + ${ai.static.length} statische Einträge` : ''}`,
                ...(ai?.static ?? []).map((s) => `  ${s.ip}  ${s.mac}${s.vlan ? `  VLAN ${s.vlan}` : ''}`),
            ], prompt);
        }
        if (target === 'arp-inspection interfaces') {
            const lines = ['Port    Vertrauen  Limit (Pakete/s)'];
            for (const i of device.interfaces) {
                if (i.media === 'console' || i.isSvi)
                    continue;
                lines.push(`${i.name.padEnd(6)}  ${(i.ext?.arpInspectionTrust ? 'trusted' : 'untrusted').padEnd(9)}  ${i.ext?.arpInspectionTrust ? '–' : i.ext?.arpInspectionRate ?? 15}`);
            }
            return out(true, lines, prompt);
        }
        if (rest[0] === 'port-security') {
            const list = rest[1] === 'interface' && tokens[3] ? [findIface(device, tokens[3])] : device.interfaces.filter((i) => i.ext?.portSecurity?.enabled);
            if (list.some((i) => !i))
                return notFound(device, tokens[3] ?? '', prompt);
            if (list.length === 0)
                return out(true, ['Port Security ist auf keinem Port aktiv.'], prompt);
            const lines = [];
            for (const i of list) {
                const ps = i.ext?.portSecurity;
                const dyn = ctx.getPortSecurityDynamic(device.id, i.id);
                lines.push(`${i.name}: ${ps?.enabled ? 'an' : 'aus'} · Status ${i.ext?.blocked === 'port-security' ? 'gesperrt' : statusWord(ctx, device, i)}`, `  max ${ps?.max ?? 1} · Reaktion ${ps?.violation ?? 'shutdown'} · sticky ${ps?.sticky ? 'ja' : 'nein'} · Verstöße ${ps?.violations ?? 0}`, `  Sichere MACs: ${[...(ps?.macs ?? []), ...dyn].join(', ') || 'noch keine'}`);
            }
            return out(true, lines, prompt);
        }
        return null;
    }
    if (cmd !== 'set' && cmd !== 'delete' && cmd !== 'del')
        return null;
    const sub = lower[1] ?? '';
    /* -------------------- interfaces: ranges, LAG, props -------------------- */
    if ((sub === 'interface' || sub === 'if') && tokens[2]) {
        const name = tokens[2];
        const existing = findIface(device, name);
        const range = /^([a-z]+[a-z/]*?)(\d+)-(\d+)$/i.exec(name);
        if (!existing && range) {
            const [, prefix, a, b] = range;
            const from = Number(a);
            const to = Number(b);
            if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to < from || to - from > 64)
                return out(false, [`Ungültiger Bereich "${name}".`], prompt);
            const names = [];
            for (let n = from; n <= to; n++) {
                const f = findIface(device, `${prefix}${n}`);
                if (f)
                    names.push(f.name);
            }
            if (names.length === 0)
                return notFound(device, name, prompt);
            const lines = [];
            let ok = true;
            for (const n of names) {
                const r = full([tokens[0], tokens[1], n, ...tokens.slice(3)].join(' '));
                ok = ok && r.ok;
                lines.push(...r.lines);
            }
            const missing = to - from + 1 - names.length;
            if (missing > 0)
                lines.push(`Hinweis: ${missing} Ports aus dem Bereich gibt es auf ${device.name} nicht.`);
            return out(ok, lines, prompt);
        }
        const lagMatch = /^lag(\d+)$/i.exec(name);
        if (!existing && lagMatch && cmd === 'set') {
            const grp = Number(lagMatch[1]);
            const members = device.interfaces.filter((i) => i.channelGroup === grp);
            if (members.length === 0) {
                return out(false, [`lag${grp} hat noch keine Mitglieder. Zuerst: set interface <port> lag ${grp} mode active`], prompt);
            }
            if (lower[3] === 'ip' || (lower[3] === 'mode' && lower[4] === 'routed')) {
                return out(false, [`Layer-3-LAG: Diese Simulation bündelt nur auf Layer 2. Die IP gehört dann an eine SVI (z. B. set interface vlan10 ip …).`], prompt);
            }
            const lines = [];
            let ok = true;
            for (const m of members) {
                const r = full([tokens[0], tokens[1], m.name, ...tokens.slice(3)].join(' '));
                ok = ok && r.ok;
                lines.push(...r.lines);
            }
            lines.push(`lag${grp}: Einstellung auf alle ${members.length} Mitglieder übertragen.`);
            return out(ok, lines, prompt);
        }
        if (cmd !== 'set')
            return existing && lower[3] === 'port-security' ? execDelete(ctx, device, tokens, prompt) : null;
        if (!existing) {
            // Let the core handle auto-created subinterfaces and SVIs; otherwise list real ports
            if (lower[3] === 'ip' && (/\.\d+$/.test(name) || /^vlan\d+$/i.test(name)))
                return null;
            return notFound(device, name, prompt);
        }
        const iface = existing;
        const prop = lower[3] ?? '';
        const val = lower[4];
        const isSwitch = device.type === 'switch' || device.type === 'l3switch';
        const switchOnly = () => out(false, [`"${prop}" gibt es nur auf Switch-Ports.`], prompt);
        if (prop === 'up' && iface.ext?.blocked) {
            const r = core(tokens.join(' '));
            const locked = iface.ext?.blocked;
            if (!r.ok || !locked)
                return r;
            return out(false, [
                `${iface.name} bleibt gesperrt: Die Ursache besteht noch.`,
                locked === 'bpdu-guard' ? 'BPDU Guard hat sofort wieder eine BPDU gehört. Erst den Switch am Port abziehen, dann freigeben.' : 'Port Security hat den Port sofort wieder gesperrt.',
            ], prompt);
        }
        if (prop === 'description') {
            const text = unquote(tokens.slice(4));
            if (!text || text.toLowerCase() === 'none')
                delete iext(iface).description;
            else
                iext(iface).description = text;
            ctx.commitChange(device.id, `Beschreibung ${iface.name}`);
            return out(true, [`${iface.name}: Beschreibung ${text && text !== 'none' ? `"${text}"` : 'entfernt'}.`], prompt);
        }
        if (prop === 'speed') {
            const max = linkOf(ctx, device, iface)?.link.speedMbps ?? iface.speedMbps ?? 1000;
            if (val === 'auto')
                delete iext(iface).speed;
            else if (val && /^(10|100|1000|2500|10000)$/.test(val) && Number(val) > max)
                return out(false, [`${iface.name} schafft hier höchstens ${max} Mbit/s.`], prompt);
            else if (val && /^(10|100|1000|2500|10000)$/.test(val))
                iext(iface).speed = Number(val);
            else
                return out(false, ['Verwendung: set interface <if> speed auto|10|100|1000|10000'], prompt);
            ctx.commitChange(device.id, `Speed ${iface.name}`, true);
            const n = negotiatedAt(ctx, device, iface);
            const warn = n.cabled && !n.up ? ['Kein Link mehr: Die Gegenstelle ist fest auf eine andere Geschwindigkeit eingestellt.'] : [];
            return out(true, [`${iface.name}: Speed ${val === 'auto' ? 'automatisch' : `${val} Mbit/s fest`}.`, ...warn], prompt);
        }
        if (prop === 'duplex') {
            if (val !== 'auto' && val !== 'full' && val !== 'half')
                return out(false, ['Verwendung: set interface <if> duplex auto|full|half'], prompt);
            if (val === 'auto')
                delete iext(iface).duplex;
            else
                iext(iface).duplex = val;
            ctx.commitChange(device.id, `Duplex ${iface.name}`);
            const warn = negotiatedAt(ctx, device, iface).mismatch ? ['Achtung: Die Gegenstelle arbeitet anders. Duplex-Mismatch, siehe Zähler in "show interface".'] : [];
            return out(true, [`${iface.name}: Duplex ${val === 'auto' ? 'automatisch' : val}.`, ...warn], prompt);
        }
        if (prop === 'stp') {
            if (!isSwitch)
                return switchOnly();
            const off = lower[5] === 'disable' || lower[5] === 'off';
            if (val === 'edge') {
                if (off)
                    delete iext(iface).stpEdge;
                else
                    iext(iface).stpEdge = true;
                ctx.commitChange(device.id, `Edge-Port ${iface.name}`, true);
                return out(true, [`${iface.name}: Edge-Port ${off ? 'aus' : 'an'}.`, ...(off ? [] : ['Hinweis: Edge nur für einzelne Endgeräte.'])], prompt);
            }
            if (val === 'bpdu-guard') {
                if (off)
                    delete iext(iface).bpduGuard;
                else
                    iext(iface).bpduGuard = true;
                ctx.commitChange(device.id, `BPDU Guard ${iface.name}`, true);
                const locked = iface.ext?.blocked === 'bpdu-guard';
                return out(true, [`${iface.name}: BPDU Guard ${off ? 'aus' : 'an'}.`, ...(locked ? [`${iface.name} wurde sofort gesperrt: Dort hängt ein Switch.`] : [])], prompt);
            }
            return out(false, ['Verwendung: set interface <if> stp edge|bpdu-guard [disable]'], prompt);
        }
        if (prop === 'port-security') {
            if (!isSwitch)
                return switchOnly();
            const ps = iext(iface).portSecurity ?? { enabled: false, max: 1, sticky: false, violation: 'shutdown', macs: [] };
            iext(iface).portSecurity = ps;
            let msg;
            if (val === 'enable' || val === 'on') {
                if ((iface.switchportMode ?? 'access') !== 'access')
                    return out(false, [`${iface.name} ist ein Trunk. Port Security gibt es nur auf Access-Ports.`], prompt);
                ps.enabled = true;
                msg = `${iface.name}: Port Security an (max ${ps.max}, Reaktion ${ps.violation}).`;
            }
            else if (val === 'disable' || val === 'off') {
                ps.enabled = false;
                msg = `${iface.name}: Port Security aus.`;
            }
            else if (val === 'max' && tokens[5] && /^\d{1,9}$/.test(tokens[5])) {
                ps.max = Math.max(1, Math.min(64, Number(tokens[5])));
                msg = `${iface.name}: höchstens ${ps.max} MAC-Adressen.`;
            }
            else if (val === 'sticky') {
                ps.sticky = true;
                msg = `${iface.name}: gelernte MACs werden sticky in die Konfiguration übernommen.`;
            }
            else if (val === 'violation' && (lower[5] === 'shutdown' || lower[5] === 'restrict' || lower[5] === 'protect')) {
                ps.violation = lower[5];
                msg = `${iface.name}: Reaktion bei Verstoß: ${ps.violation}.`;
            }
            else if (val === 'mac' && tokens[5]) {
                const mac = tokens[5].toLowerCase();
                if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac))
                    return out(false, [`Ungültige MAC "${tokens[5]}" (z. B. 00:aa:bb:cc:dd:ee).`], prompt);
                if (!ps.macs.includes(mac))
                    ps.macs.push(mac);
                msg = `${iface.name}: ${mac} als sichere Adresse eingetragen.`;
            }
            else {
                return out(false, ['Verwendung: set interface <if> port-security enable|disable|max <n>|sticky|violation shutdown|restrict|protect|mac <mac>'], prompt);
            }
            ctx.commitChange(device.id, `Port Security ${iface.name}`);
            return out(true, [msg], prompt);
        }
        if (prop === 'lldp') {
            const x = iext(iface);
            if (val === 'disable' || val === 'disabled' || val === 'off') {
                x.lldpTx = false;
                x.lldpRx = false;
            }
            else if (val === 'enable' || val === 'on') {
                delete x.lldpTx;
                delete x.lldpRx;
            }
            else if (val === 'tx-only') {
                delete x.lldpTx;
                x.lldpRx = false;
            }
            else if (val === 'rx-only') {
                x.lldpTx = false;
                delete x.lldpRx;
            }
            else {
                return out(false, ['Verwendung: set interface <if> lldp enable|disabled|tx-only|rx-only'], prompt);
            }
            ctx.commitChange(device.id, `LLDP ${iface.name}`);
            return out(true, [`${iface.name}: LLDP senden ${x.lldpTx === false ? 'aus' : 'an'}, empfangen ${x.lldpRx === false ? 'aus' : 'an'}.`], prompt);
        }
        if (prop === 'dhcp-relay') {
            if (!val)
                return out(false, ['Verwendung: set interface <if> dhcp-relay <Server-IP|none>'], prompt);
            if (val === 'none')
                delete iext(iface).dhcpRelay;
            else if (isValidIpv4(val)) {
                if (!iface.ip)
                    return out(false, [`${iface.name} braucht zuerst eine IP-Adresse: Sie wird als giaddr eingetragen.`], prompt);
                iext(iface).dhcpRelay = val;
            }
            else
                return out(false, [`Ungültige Server-Adresse "${tokens[4]}".`], prompt);
            ctx.commitChange(device.id, `DHCP-Relay ${iface.name}`);
            return out(true, [val === 'none' ? `${iface.name}: DHCP-Relay aus.` : `${iface.name}: DHCP-Anfragen gehen per Unicast an ${val} (giaddr ${iface.ip}).`], prompt);
        }
        if (prop === 'dhcp-snooping' || prop === 'arp-inspection') {
            if (!isSwitch)
                return switchOnly();
            const x = iext(iface);
            const isDs = prop === 'dhcp-snooping';
            if (val === 'trust' || val === 'untrust') {
                if (isDs)
                    x.dhcpSnoopingTrust = val === 'trust' || undefined;
                else
                    x.arpInspectionTrust = val === 'trust' || undefined;
                if (!x.dhcpSnoopingTrust)
                    delete x.dhcpSnoopingTrust;
                if (!x.arpInspectionTrust)
                    delete x.arpInspectionTrust;
            }
            else if (val === 'rate-limit' && tokens[5] && /^\d{1,9}$/.test(tokens[5])) {
                if (isDs)
                    x.dhcpSnoopingRate = Number(tokens[5]);
                else
                    x.arpInspectionRate = Number(tokens[5]);
            }
            else {
                return out(false, [`Verwendung: set interface <if> ${prop} trust|untrust|rate-limit <n>`], prompt);
            }
            ctx.commitChange(device.id, `${prop} ${iface.name}`);
            return out(true, [`${iface.name}: ${isDs ? 'DHCP Snooping' : 'ARP Inspection'} ${val === 'rate-limit' ? `höchstens ${tokens[5]} Pakete/s (gespeichert, das Limit wird nicht simuliert)` : val === 'trust' ? 'vertraut (trusted)' : 'nicht vertraut'}.`], prompt);
        }
        if (prop === 'ipv6' && lower[5] === 'link-local') {
            const addr = tokens[4];
            if (!addr || !isValidIpv6(addr) || !/^fe[89ab]/i.test(addr)) {
                return out(false, [`Ungültige Link-Local-Adresse "${addr ?? ''}" (muss in fe80::/10 liegen, z. B. fe80::1).`], prompt);
            }
            iface.ipv6LinkLocal = addr.toLowerCase();
            ctx.commitChange(device.id, `Link-Local ${iface.name}`, true);
            return out(true, [`${iface.name}: Link-Local-Adresse ${addr} gesetzt.`], prompt);
        }
        return null;
    }
    if (cmd !== 'set')
        return execDelete(ctx, device, tokens, prompt);
    /* ---------------------------- device level ---------------------------- */
    if (sub === 'ospf' && lower[2] === 'reference-bandwidth') {
        const v = Number(tokens[3]);
        if (!Number.isInteger(v) || v < 1 || v > 4294967)
            return out(false, ['Verwendung: set ospf reference-bandwidth <Mbit/s>, z. B. 100000 für 100 Gbit/s'], prompt);
        dext(device).ospfRefBwMbps = v;
        ctx.commitChange(device.id, 'OSPF-Referenzbandbreite');
        return out(true, [`OSPF-Kosten = ${v} / Linkspeed (Mbit/s). 1 Gbit/s kostet jetzt ${Math.max(1, Math.floor(v / 1000))}, 10 Gbit/s ${Math.max(1, Math.floor(v / 10000))}. Auf allen Routern gleich einstellen.`], prompt);
    }
    if (sub === 'timezone' && tokens[2]) {
        dext(device).timezone = tokens[2];
        ctx.commitChange(device.id, 'Zeitzone');
        return out(true, [`Zeitzone ${tokens[2]}. Intern und im Log bleibt UTC, die Anzeige rechnet um.`], prompt);
    }
    if (sub === 'ospf' && lower[2] === 'passive') {
        const iface = tokens[3] ? findIface(device, tokens[3]) : undefined;
        if (!iface)
            return tokens[3] ? notFound(device, tokens[3], prompt) : out(false, ['Verwendung: set ospf passive <if> [disable]'], prompt);
        const off = lower[4] === 'disable' || lower[4] === 'off';
        if (off)
            delete iext(iface).ospfPassive;
        else
            iext(iface).ospfPassive = true;
        ctx.commitChange(device.id, `OSPF passive ${iface.name}`);
        return out(true, [`${iface.name}: OSPF ${off ? 'aktiv (Hellos)' : 'passiv: Netz wird angekündigt, aber keine Hellos und keine Nachbarn'}.`], prompt);
    }
    if (sub === 'nat' && (lower[2] === 'source' || lower[2] === 'static')) {
        const e = dext(device);
        const nat = device.nat ?? { enabled: false, insideIfaces: [], mode: 'pat' };
        if (lower[2] === 'source') {
            const parsed = tokens[3] ? parseCidr(tokens[3]) : null;
            if (!parsed || (lower[4] !== 'masquerade' && lower[4] !== 'overload')) {
                return out(false, ['Verwendung: set nat source <cidr> masquerade'], prompt);
            }
            const cidr = `${parsed.network}/${parsed.prefix}`;
            e.natSources = Array.from(new Set([...(e.natSources ?? []), cidr]));
            const r = ctx.configureNat(device.id, { ...nat, insideIfaces: nat.insideIfaces.slice(), enabled: true });
            if (!r.ok)
                return out(false, [r.error ?? 'Fehler.'], prompt);
            ctx.commitChange(device.id, 'NAT masquerade');
            const hint = natHints(nat);
            return out(true, [`PAT (masquerade) für ${cidr}: Absender werden zur Adresse der Außenschnittstelle.`, ...hint], prompt);
        }
        const inside = tokens[3];
        const outside = tokens[4];
        if (!inside || !outside || !isValidIpv4(inside) || !isValidIpv4(outside)) {
            return out(false, ['Verwendung: set nat static <innen-IP> <außen-IP>'], prompt);
        }
        e.natStatic = (e.natStatic ?? []).filter((m) => m.inside !== inside && m.outside !== outside);
        e.natStatic.push({ inside, outside });
        const r = ctx.configureNat(device.id, { ...nat, insideIfaces: nat.insideIfaces.slice(), enabled: true });
        if (!r.ok)
            return out(false, [r.error ?? 'Fehler.'], prompt);
        ctx.commitChange(device.id, 'statisches NAT');
        return out(true, [`Statisches NAT: ${inside} ↔ ${outside} (1:1, von außen erreichbar).`, ...natHints(nat)], prompt);
    }
    if (sub === 'dhcp') {
        if (lower[2] === 'exclude' && tokens[3]) {
            const [a, b] = tokens[3].split('-');
            if (!isValidIpv4(a) || (b && !isValidIpv4(b)))
                return out(false, ['Verwendung: set dhcp exclude <ip>[-<ip>]'], prompt);
            const e = dext(device);
            const list = new Set(e.dhcpExcluded ?? []);
            const start = ipToInt(a);
            const end = b ? ipToInt(b) : start;
            if (end < start || end - start > 1024)
                return out(false, ['Ungültiger Bereich.'], prompt);
            for (let n = start; n <= end; n++)
                list.add([24, 16, 8, 0].map((s) => (n >>> s) & 0xff).join('.'));
            e.dhcpExcluded = Array.from(list);
            ctx.commitChange(device.id, 'DHCP exclude');
            return out(true, [`DHCP vergibt ${tokens[3]} nicht.`], prompt);
        }
        if (lower[2] === 'pool' && tokens[3]) {
            const name = tokens[3];
            if (lower[4] === 'exclude' && tokens[5])
                return full(`set dhcp exclude ${tokens[5]}`);
            const usage = 'Verwendung: set dhcp pool <name> network <cidr> | range <von> <bis> | gateway <ip> | dns <ip> | lease <sekunden> (auch hintereinander)';
            const existing = (device.dhcpPools ?? []).find((p) => p.name === name);
            let draft = existing ? { ...existing } : undefined;
            const done = [];
            if (tokens.length < 5)
                return out(false, [usage], prompt);
            // Read every option of the line; nothing is stored until all of them are valid
            for (let i = 4; i < tokens.length;) {
                const key = lower[i];
                const val = tokens[i + 1] ?? '';
                if (key === 'network') {
                    const parsed = parseCidr(val);
                    if (!parsed)
                        return out(false, ['Verwendung: set dhcp pool <name> network <cidr>'], prompt);
                    const { first, last } = usableHostRange(parsed.network, parsed.mask);
                    draft = { ...(draft ?? {}), name, network: parsed.network, mask: parsed.mask, rangeStart: intToIp(first), rangeEnd: intToIp(last) };
                    done.push(`${parsed.network}/${parsed.prefix}`);
                    i += 2;
                    continue;
                }
                if (!draft)
                    return out(false, [`Pool "${name}" gibt es noch nicht. Zuerst: set dhcp pool ${name} network <cidr>`], prompt);
                if (key === 'range') {
                    const dashed = val.includes('-');
                    const [from, to] = dashed ? val.split('-') : [val, tokens[i + 2] ?? ''];
                    if (!isValidIpv4(from) || !isValidIpv4(to))
                        return out(false, [usage], prompt);
                    draft.rangeStart = from;
                    draft.rangeEnd = to;
                    i += dashed ? 2 : 3;
                    continue;
                }
                if ((key === 'gateway' || key === 'router' || key === 'default-router') && isValidIpv4(val)) {
                    draft.gateway = val;
                    done.push(`Gateway ${val}`);
                }
                else if (key === 'dns' && isValidIpv4(val)) {
                    draft.dns = val;
                    done.push(`DNS ${val}`);
                }
                else if (key === 'lease' && /^\d{1,9}$/.test(val) && Number(val) > 0) {
                    draft.leaseTimeSec = Number(val);
                    done.push(`Lease ${val} s`);
                }
                else {
                    return out(false, [`"${tokens.slice(i).join(' ')}" passt hier nicht.`, usage], prompt);
                }
                i += 2;
            }
            const res = ctx.setDhcpPool(device.id, draft);
            if (!res.ok)
                return out(false, [res.error ?? 'DHCP-Pool ungültig.'], prompt);
            return out(true, [`DHCP-Pool ${name}: ${[...done, `vergibt ${draft.rangeStart} bis ${draft.rangeEnd}`].join(', ')}.`], prompt);
        }
        return out(false, ['Verwendung: set dhcp pool <name> … | set dhcp exclude <ip>[-<ip>]'], prompt);
    }
    if (sub === 'ipv6' && lower[2] === 'forwarding') {
        if (lower[3] !== 'enable' && lower[3] !== 'disable')
            return out(false, ['Verwendung: set ipv6 forwarding enable|disable'], prompt);
        if (device.type !== 'router' && device.type !== 'l3switch')
            return out(false, ['IPv6-Forwarding gibt es nur auf Routern und L3-Switches.'], prompt);
        dext(device).ipv6Forwarding = lower[3] === 'enable';
        ctx.commitChange(device.id, 'IPv6-Forwarding', true);
        return out(true, [lower[3] === 'enable' ? 'IPv6-Forwarding an: Das Gerät routet IPv6 und kündigt das /64-Netz jeder IPv6-Schnittstelle per Router Advertisement an.' : 'IPv6-Forwarding aus: kein IPv6-Routing, keine Router Advertisements.'], prompt);
    }
    if (sub === 'lag' && lower[2] === 'hash') {
        const modes = ['src-mac', 'dst-mac', 'src-dst-mac', 'src-ip', 'dst-ip', 'src-dst-ip'];
        if (!modes.includes(lower[3] ?? ''))
            return out(false, [`Verwendung: set lag hash ${modes.join('|')}`], prompt);
        dext(device).lagHash = lower[3];
        ctx.commitChange(device.id, 'LAG-Hash');
        return out(true, [`LAG verteilt Flüsse nach ${lower[3]}.`], prompt);
    }
    if (sub === 'lldp') {
        if (lower[2] !== 'enable' && lower[2] !== 'disable')
            return out(false, ['Verwendung: set lldp enable|disable'], prompt);
        dext(device).lldpEnabled = lower[2] === 'enable';
        ctx.commitChange(device.id, 'LLDP');
        return out(true, [`LLDP ${lower[2] === 'enable' ? 'an: senden alle 30 s, TTL 120 s' : 'aus'}.`], prompt);
    }
    if (sub === 'vrrp') {
        if (device.type !== 'router' && device.type !== 'l3switch')
            return out(false, ['VRRP gibt es nur auf Routern und L3-Switches.'], prompt);
        const grp = Number(tokens[2]);
        if (!Number.isInteger(grp) || grp < 1 || grp > 255)
            return out(false, ['Verwendung: set vrrp <1-255> interface <if> ip <virtuelle-IP> | priority <1-254> | preempt enable|disable'], prompt);
        const e = dext(device);
        const list = e.vrrp ?? (e.vrrp = []);
        let g = list.find((x) => x.group === grp);
        if (lower[3] === 'interface') {
            const iface = tokens[4] ? findIface(device, tokens[4]) : undefined;
            if (!iface)
                return tokens[4] ? notFound(device, tokens[4], prompt) : out(false, ['Verwendung: set vrrp <grp> interface <if> ip <ip>'], prompt);
            const vip = lower[5] === 'ip' ? tokens[6] : undefined;
            if (!vip || !isValidIpv4(vip))
                return out(false, ['Verwendung: set vrrp <grp> interface <if> ip <virtuelle-IP>'], prompt);
            if (!iface.ip || !iface.mask || !isInSubnet(vip, iface.ip, iface.mask)) {
                return out(false, [`Die virtuelle IP ${vip} muss im Netz von ${iface.name} liegen${iface.ip ? ` (${formatCidr(iface.ip, iface.mask)})` : ''}.`], prompt);
            }
            if (!g) {
                g = { group: grp, iface: iface.name, vip, priority: 100, preempt: true };
                list.push(g);
            }
            else {
                g.iface = iface.name;
                g.vip = vip;
            }
            ctx.commitChange(device.id, `VRRP ${grp}`);
            const st = ctx.getVrrpStatus(device.id).find((x) => x.group === grp);
            return out(true, [`VRRP-Gruppe ${grp} auf ${iface.name}: virtuelle IP ${vip}, virtuelle MAC ${st?.virtualMac ?? ''}.${st ? ` Zustand: ${st.state === 'master' ? 'Master' : st.state === 'backup' ? 'Backup' : 'Init'}.` : ''}`], prompt);
        }
        if (!g)
            return out(false, [`Gruppe ${grp} gibt es noch nicht. Zuerst: set vrrp ${grp} interface <if> ip <virtuelle-IP>`], prompt);
        if (lower[3] === 'priority' && tokens[4] && /^\d{1,9}$/.test(tokens[4])) {
            const p = Number(tokens[4]);
            if (p < 1 || p > 254)
                return out(false, ['Priorität 1 bis 254. 255 bekommt automatisch der Besitzer der virtuellen IP.'], prompt);
            g.priority = p;
        }
        else if (lower[3] === 'preempt' && (lower[4] === 'enable' || lower[4] === 'disable')) {
            g.preempt = lower[4] === 'enable';
        }
        else {
            return out(false, ['Verwendung: set vrrp <grp> priority <1-254> | preempt enable|disable'], prompt);
        }
        ctx.commitChange(device.id, `VRRP ${grp}`);
        const st = ctx.getVrrpStatus(device.id).find((x) => x.group === grp);
        return out(true, [`VRRP-Gruppe ${grp}: Priorität ${g.priority}, Preemption ${g.preempt ? 'an' : 'aus'}. Zustand: ${st?.state === 'master' ? 'Master' : st?.state === 'backup' ? 'Backup' : 'Init'}.`], prompt);
    }
    if (sub === 'domain' && tokens[2]) {
        dext(device).domain = tokens[2];
        ctx.commitChange(device.id, 'Domain');
        return out(true, [`Domain ${tokens[2]} gesetzt.`], prompt);
    }
    if (sub === 'ssh') {
        const e = dext(device);
        if (lower[2] === 'key' && lower[3] === 'rsa' && tokens[4] && /^\d{1,9}$/.test(tokens[4])) {
            const bits = Number(tokens[4]);
            if (bits < 2048)
                return out(false, [`${bits} Bit sind zu schwach. Mindestens 2048 Bit.`], prompt);
            e.sshKeyBits = bits;
            ctx.commitChange(device.id, 'SSH-Schlüssel');
            return out(true, [`RSA-Schlüssel ${device.name}${e.domain ? `.${e.domain}` : ''}, ${bits} Bit: ok`], prompt);
        }
        if (lower[2] === 'version' && tokens[3] === '2') {
            e.sshVersion = 2;
            ctx.commitChange(device.id, 'SSH-Version');
            return out(true, ['Nur SSH Version 2 erlaubt.'], prompt);
        }
        return out(false, ['Verwendung: set ssh key rsa <bits> | set ssh version 2'], prompt);
    }
    if (sub === 'user' && tokens[2]) {
        const name = tokens[2];
        const kw = lower[3];
        const pw = tokens.slice(4).join(' ');
        if ((kw !== 'password' && kw !== 'password-hash') || !pw)
            return out(false, ['Verwendung: set user <name> password <passwort>'], prompt);
        if (kw === 'password' && pw.length < 8)
            return out(false, ['Passwort zu kurz: mindestens 8 Zeichen.'], prompt);
        const e = dext(device);
        const hash = kw === 'password' ? passwordHash(pw) : pw;
        e.users = (e.users ?? []).filter((u) => u.name !== name).concat({ name, hash });
        ctx.commitChange(device.id, `Benutzer ${name}`);
        return out(true, [`Benutzer ${name} angelegt. Gespeichert wird nur der Hash: ${hash}`], prompt);
    }
    if (sub === 'management') {
        const e = dext(device);
        const m = e.management ?? (e.management = { telnet: true, loginLocal: false });
        const what = lower[2];
        const v = lower[3];
        let msg;
        if ((what === 'telnet' || what === 'ssh' || what === 'https') && (v === 'enable' || v === 'disable')) {
            if (what === 'ssh' && v === 'enable' && !e.sshKeyBits)
                return out(false, ['Für SSH fehlt der Host-Schlüssel: set ssh key rsa 2048'], prompt);
            m[what] = v === 'enable';
            msg = `${what === 'https' ? 'HTTPS' : what === 'ssh' ? 'SSH' : 'Telnet'} ${v === 'enable' ? 'an' : 'aus'}.`;
        }
        else if (what === 'login' && v === 'local-users') {
            if (!(e.users ?? []).length)
                return out(false, ['Es gibt noch keinen lokalen Benutzer: set user <name> password <passwort>'], prompt);
            m.loginLocal = true;
            msg = 'Anmeldung nur mit lokalem Benutzer und Passwort.';
        }
        else if (what === 'idle-timeout' && tokens[3] && /^\d{1,9}$/.test(tokens[3])) {
            m.idleTimeoutMin = Number(tokens[3]);
            msg = `Abmeldung nach ${m.idleTimeoutMin} min ohne Eingabe.`;
        }
        else if (what === 'allow' && tokens[3] && parseCidr(tokens[3])) {
            m.allow = Array.from(new Set([...(m.allow ?? []), tokens[3]]));
            msg = `Verwaltung nur noch von ${m.allow.join(', ')}.`;
        }
        else {
            return out(false, ['Verwendung: set management telnet|ssh|https enable|disable | login local-users | idle-timeout <min> | allow <cidr>'], prompt);
        }
        ctx.commitChange(device.id, 'Management');
        return out(true, [msg], prompt);
    }
    if (sub === 'syslog') {
        const e = dext(device);
        const sl = e.syslog ?? (e.syslog = { servers: [] });
        const lvlIdx = lower.indexOf('level');
        const level = lvlIdx !== -1 && tokens[lvlIdx + 1] ? Number(tokens[lvlIdx + 1]) : undefined;
        if (level !== undefined && (!Number.isInteger(level) || level < 0 || level > 7))
            return out(false, ['Stufe 0 (Notfall) bis 7 (Debug).'], prompt);
        let msg;
        if (lower[2] === 'server' && tokens[3] && isValidIpv4(tokens[3])) {
            sl.servers = sl.servers.filter((s) => s.ip !== tokens[3]).concat({ ip: tokens[3], level: level ?? 6 });
            msg = `Syslog an ${tokens[3]} (UDP 514), Stufe 0 bis ${level ?? 6}.`;
        }
        else if (lower[2] === 'buffer' && lower[3] === 'size' && tokens[4] && /^\d{1,9}$/.test(tokens[4])) {
            sl.bufferSize = Number(tokens[4]);
            if (level !== undefined)
                sl.bufferLevel = level;
            msg = `Lokaler Puffer ${sl.bufferSize} Byte, Stufe 0 bis ${sl.bufferLevel ?? 7}.`;
        }
        else if (lower[2] === 'console' && level !== undefined) {
            sl.consoleLevel = level;
            msg = `Konsole zeigt Stufe 0 bis ${level}.`;
        }
        else if (lower[2] === 'timestamp' && tokens[3]) {
            sl.timestamp = tokens[3];
            msg = `Zeitstempel: ${tokens[3]}.`;
        }
        else {
            return out(false, ['Verwendung: set syslog server <ip> [level <0-7>] | buffer size <byte> [level <n>] | console level <n> | timestamp <format>'], prompt);
        }
        ctx.commitChange(device.id, 'Syslog');
        return out(true, [msg], prompt);
    }
    if (sub === 'ntp' && !(lower[2] === 'server' && tokens[3] && isValidIpv4(tokens[3]))) {
        return out(false, ['Verwendung: set ntp server <IPv4>'], prompt);
    }
    if (sub === 'ntp' && lower[2] === 'server' && tokens[3] && isValidIpv4(tokens[3])) {
        const e = dext(device);
        e.ntpServers = Array.from(new Set([...(e.ntpServers ?? []), tokens[3]]));
        ctx.commitChange(device.id, 'NTP');
        const source = ctx.getNtpSources(device.id).find((s) => s.ip === tokens[3]);
        return out(true, [`NTP-Server ${tokens[3]} eingetragen.${source?.stratum !== undefined ? '' : source?.reachable ? ' Das Gerät dort ist selbst nicht synchron.' : ' Noch nicht erreichbar: Die Uhr bleibt unsynchron.'}`], prompt);
    }
    if (sub === 'dhcp-snooping') {
        const e = dext(device);
        const ds = e.dhcpSnooping ?? (e.dhcpSnooping = { enabled: false, vlans: [] });
        if (lower[2] === 'enable' || lower[2] === 'disable')
            ds.enabled = lower[2] === 'enable';
        else if (lower[2] === 'vlan' && tokens[3] && isVlanId(tokens[3]))
            ds.vlans = Array.from(new Set([...ds.vlans, Number(tokens[3])])).sort((a, b) => a - b);
        else
            return out(false, ['Verwendung: set dhcp-snooping enable|disable | vlan <id>'], prompt);
        ctx.commitChange(device.id, 'DHCP Snooping');
        return out(true, [`DHCP Snooping ${ds.enabled ? 'an' : 'aus'} · VLANs ${ds.vlans.join(',') || '–'}.`, ...(ds.enabled && !ds.vlans.length ? ['Noch ohne Wirkung: set dhcp-snooping vlan <id>'] : [])], prompt);
    }
    if (sub === 'arp-inspection') {
        const e = dext(device);
        const ai = e.arpInspection ?? (e.arpInspection = { vlans: [], static: [] });
        if (lower[2] === 'vlan' && tokens[3] && isVlanId(tokens[3])) {
            ai.vlans = Array.from(new Set([...ai.vlans, Number(tokens[3])])).sort((a, b) => a - b);
            ctx.commitChange(device.id, 'ARP Inspection');
            return out(true, [`ARP Inspection in VLAN ${tokens[3]}: ARP-Pakete werden gegen die Snooping-Tabelle geprüft.`], prompt);
        }
        if (lower[2] === 'static' && tokens[3] && isValidIpv4(tokens[3]) && lower[4] === 'mac' && tokens[5]) {
            const mac = tokens[5].toLowerCase();
            if (!/^([0-9a-f]{2}:){5}[0-9a-f]{2}$/.test(mac))
                return out(false, [`Ungültige MAC "${tokens[5]}".`], prompt);
            const vlan = lower[6] === 'vlan' && tokens[7] ? Number(tokens[7]) : undefined;
            if (vlan !== undefined && !isVlanId(tokens[7]))
                return out(false, [`Ungültige VLAN-ID "${tokens[7]}" (1 bis 4094).`], prompt);
            ai.static = ai.static.filter((s) => s.ip !== tokens[3]).concat({ ip: tokens[3], mac, ...(vlan ? { vlan } : {}) });
            ctx.commitChange(device.id, 'ARP Inspection');
            return out(true, [`Statischer Eintrag: ${tokens[3]} gehört zu ${mac}${vlan ? ` (VLAN ${vlan})` : ''}.`], prompt);
        }
        return out(false, ['Verwendung: set arp-inspection vlan <id> | static <ip> mac <mac> [vlan <id>]'], prompt);
    }
    return null;
}
/** delete … for everything the extensions can set as a list entry; null = the core handles it. */
function execDelete(ctx, device, tokens, prompt) {
    const [, area = '', kind = '', ...rest] = tokens.map((t) => t.toLowerCase());
    const e = device.ext ?? {};
    const finish = (label, found) => {
        if (!found)
            return out(false, [`${label}: kein solcher Eintrag.`], prompt);
        ctx.commitChange(device.id, `${label} entfernt`);
        return out(true, [`${label} entfernt.`], prompt);
    };
    /** Remove matching entries from an array in place. */
    const drop = (list, match) => {
        const before = list?.length ?? 0;
        for (let i = before - 1; i >= 0; i--)
            if (match(list[i]))
                list.splice(i, 1);
        return (list?.length ?? 0) < before;
    };
    const sameNet = (a, b) => {
        const x = parseCidr(a);
        const y = parseCidr(b ?? '');
        return Boolean(x && y && x.network === y.network && x.prefix === y.prefix);
    };
    if (area === 'interface' || area === 'if') {
        const iface = findIface(device, tokens[2]);
        if (!iface || rest[1] !== 'mac' || !rest[2])
            return out(false, ['Verwendung: delete interface <if> port-security mac <mac>'], prompt);
        return finish(`${iface.name}: sichere MAC ${rest[2]}`, drop(iface.ext?.portSecurity?.macs, (m) => m.toLowerCase() === rest[2]));
    }
    if (area === 'vrrp')
        return finish(`VRRP-Gruppe ${kind}`, drop(e.vrrp, (g) => String(g.group) === kind));
    if (area === 'nat' && kind === 'static')
        return finish(`Statisches NAT ${rest[0] ?? ''}`, drop(e.natStatic, (m) => m.inside === rest[0] && (!rest[1] || m.outside === rest[1])));
    if (area === 'nat' && kind === 'source') {
        const found = drop(e.natSources, (n) => sameNet(n, rest[0]));
        // An empty source list would mean "every inside host": switch PAT off instead
        if (found && !e.natSources.length && !e.natStatic?.length && device.nat) {
            ctx.configureNat(device.id, { ...device.nat, insideIfaces: device.nat.insideIfaces.slice(), enabled: false });
        }
        const r = finish(`PAT-Quelle ${rest[0] ?? ''}`, found);
        if (found && !e.natSources.length && device.nat?.enabled)
            r.lines.push('Ohne Quellnetz gilt PAT jetzt für alle Hosts hinter "nat inside".');
        return r;
    }
    if (area === 'ntp' && kind === 'server')
        return finish(`NTP-Server ${rest[0] ?? ''}`, drop(e.ntpServers, (s) => s === rest[0]));
    if (area === 'syslog' && kind === 'server')
        return finish(`Syslog-Server ${rest[0] ?? ''}`, drop(e.syslog?.servers, (s) => s.ip === rest[0]));
    if (area === 'user')
        return finish(`Benutzer ${tokens[2] ?? ''}`, drop(e.users, (u) => u.name === tokens[2]));
    if (area === 'management' && kind === 'allow')
        return finish(`Verwaltung von ${rest[0] ?? ''}`, drop(e.management?.allow, (n) => sameNet(n, rest[0])));
    if (area === 'dhcp' && kind === 'exclude')
        return finish(`DHCP-Ausnahme ${rest[0] ?? ''}`, drop(e.dhcpExcluded, (ip) => ip === rest[0]));
    if (area === 'dhcp' && kind === 'pool') {
        const r = ctx.removeDhcpPool(device.id, tokens[3] ?? '');
        return out(r.ok, [r.ok ? `DHCP-Pool ${tokens[3]} entfernt.` : r.error ?? 'Fehler.'], prompt);
    }
    if (area === 'dhcp-snooping' && kind === 'vlan')
        return finish(`DHCP Snooping in VLAN ${rest[0] ?? ''}`, drop(e.dhcpSnooping?.vlans, (v) => String(v) === rest[0]));
    if (area === 'arp-inspection' && kind === 'vlan')
        return finish(`ARP Inspection in VLAN ${rest[0] ?? ''}`, drop(e.arpInspection?.vlans, (v) => String(v) === rest[0]));
    if (area === 'arp-inspection' && kind === 'static')
        return finish(`Statischer ARP-Eintrag ${rest[0] ?? ''}`, drop(e.arpInspection?.static, (s) => s.ip === rest[0]));
    return null;
}
export const EXT_HELP_LINES = [
    '',
    'Weitere Befehle:',
    '  show interfaces brief | show interface <if>   Kurzübersicht / Details mit Speed, Duplex, Zählern',
    '  show config | show config saved | save config Laufende / gespeicherte Konfiguration, speichern',
    '  set interface <if|eth0-3|lag1> ...           Bereiche und LAG-Interfaces',
    '  set interface <if> description|speed|duplex   Beschreibung, Speed, Duplex',
    '  set interface <if> stp edge|bpdu-guard        Edge-Port, BPDU Guard (show stp <if>)',
    '  set interface <if> port-security ...          enable|max <n>|sticky|violation <r>|mac <mac>',
    '  set interface <if> lldp enable|disabled       LLDP pro Port · set lldp enable|disable',
    '  show lldp neighbors [detail]                  Nachbarn aus LLDP',
    '  set vrrp <grp> interface <if> ip <ip>         VRRP · priority <n> · preempt enable|disable',
    '  show vrrp [detail]                            VRRP-Zustand',
    '  set interface <if> dhcp-relay <server>        DHCP-Relay · set dhcp pool <name> network|range|gateway|dns',
    '  set nat source <cidr> masquerade              PAT · set nat static <innen> <außen>',
    '  set ospf passive <if>                         Netz ankündigen, keine Nachbarn',
    '  set ipv6 forwarding enable|disable            IPv6-Routing und Router Advertisements',
    '  set interface <if> ipv6 <fe80::x> link-local  Link-Local-Adresse festlegen',
    '  set domain|ssh key rsa <n>|user <n> password  SSH vorbereiten · show ssh',
    '  set management telnet|ssh disable|enable ...  Zugang absichern · show management',
    '  set syslog server <ip> level <n> · set ntp server <ip>  · show log|ntp|clock',
    '  set dhcp-snooping … · set arp-inspection …    Schutz vor fremden DHCP-Servern und ARP-Spoofing',
    '  delete vrrp <grp> | nat static|source … | ntp server <ip> | syslog server <ip> | user <name>',
    '  delete dhcp pool|exclude … | dhcp-snooping vlan <id> | arp-inspection vlan|static … | management allow <cidr>',
    '',
    'Switch-Ports heißen im Simulator eth0, eth1 … port1 aus den Lektionen ist der erste Port (eth0).',
];
