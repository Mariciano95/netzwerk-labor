import { createCliSession, execCliForDevice, getCompletionsForDevice, getDialects, getPromptForDevice, } from './cli.js';
import { BROADCAST_MAC, intToIp, ipToInt, isInSubnet, isLoopbackIp, isValidIpv4, isValidMac, isValidMask, maskToPrefix, networkAddress, normalizeMac, parseCidr, usableHostRange, } from './ip.js';
import { compressIpv6, ipv6CombinePrefixEui64, ipv6InPrefix, isIpv6LinkLocal, isIpv6Loopback, isValidIpv6, macToLinkLocal, parseIpv6Cidr, } from './ipv6.js';
import { EventQueue } from './queue.js';
import { bytesToHexArray, decodePacketLayers, encodePcapFile, encodeSummaryToWireBytes, encodeWireFrame, } from './pcap.js';
import { cloneTopology, defaultSpeedForMedia, validateCableCompatibility, validateTopologyJSON, } from './topology.js';
import { buildFailureDiagnoses } from './tools.js';
import { negotiateLink } from './link-config.js';
const DEFAULT_LINK_LATENCY_MS = 12;
const ARP_TTL_MS = 120_000;
const ARP_TIMEOUT_MS = 1_000;
const NDP_TTL_MS = 120_000;
const NDP_TIMEOUT_MS = 1_000;
const MAC_TTL_MS = 300_000;
const MAX_EVENT_LOG = 2_000;
const MAX_CAPTURED_PACKETS = 500;
const MAX_AUTO_CHECKPOINTS = 40;
const MAX_MANUAL_SNAPSHOTS = 20;
/** Syslog severities 0 to 7 (RFC 5424). */
const SYSLOG_LEVELS = ['emergency', 'alert', 'critical', 'error', 'warning', 'notice', 'info', 'debug'];
function emptyTopology() {
    return {
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'Neue Topologie',
        devices: [],
        links: [],
        settings: { dialect: 'standard' },
    };
}
function summarizeFrame(frame) {
    const vlanFields = {
        ...(frame.vlanId !== undefined ? { vlanId: frame.vlanId } : {}),
        ...(frame.tagged !== undefined ? { tagged: frame.tagged } : {}),
    };
    if (frame.ethType === 'ARP' && frame.arp) {
        const op = frame.arp.op;
        const label = op === 'request'
            ? `ARP? ${frame.arp.targetIp}`
            : `ARP! ${frame.arp.senderIp}`;
        return {
            id: frame.id,
            ethType: 'ARP',
            protocol: 'ARP',
            srcMac: frame.srcMac,
            dstMac: frame.dstMac,
            srcIp: frame.arp.senderIp,
            dstIp: frame.arp.targetIp,
            arpOp: op,
            ...vlanFields,
            label,
        };
    }
    if (frame.ethType === 'IPv6' && frame.ipv6) {
        const ip6 = frame.ipv6;
        let label = `IPv6 ${ip6.dstIp}`;
        if (ip6.icmpv6) {
            switch (ip6.icmpv6.type) {
                case 'echo-request':
                    label = `ICMPv6 Echo #${ip6.icmpv6.seq ?? 1}`;
                    break;
                case 'echo-reply':
                    label = `ICMPv6 Reply #${ip6.icmpv6.seq ?? 1}`;
                    break;
                case 'ns':
                    label = `NDP NS ${ip6.icmpv6.targetIp ?? ''}`;
                    break;
                case 'na':
                    label = `NDP NA ${ip6.icmpv6.targetIp ?? ''}`;
                    break;
                case 'rs':
                    label = 'ICMPv6 RS (SLAAC)';
                    break;
                case 'ra':
                    label = `ICMPv6 RA ${ip6.icmpv6.raPrefix ?? ''}`;
                    break;
                case 'time-exceeded':
                    label = 'ICMPv6 Hop=0';
                    break;
                case 'unreachable':
                    label = 'ICMPv6 Unreach';
                    break;
                case 'packet-too-big':
                    label = `ICMPv6 Too Big (MTU ${ip6.icmpv6.mtu ?? 1280})`;
                    break;
            }
        }
        else if (ip6.tcp) {
            label = `TCP ${ip6.tcp.flags} :${ip6.dstPort ?? 0}`;
        }
        else if (ip6.dns) {
            label =
                ip6.dns.op === 'query'
                    ? `DNS? ${ip6.dns.qname} (${ip6.dns.qtype})`
                    : `DNS! ${ip6.dns.resolvedIp ?? ip6.dns.status ?? 'NXDOMAIN'}`;
        }
        return {
            id: frame.id,
            ethType: 'IPv6',
            protocol: ip6.protocol,
            srcMac: frame.srcMac,
            dstMac: frame.dstMac,
            srcIp: ip6.srcIp,
            dstIp: ip6.dstIp,
            ttl: ip6.hopLimit,
            ...(ip6.srcPort !== undefined ? { srcPort: ip6.srcPort } : {}),
            ...(ip6.dstPort !== undefined ? { dstPort: ip6.dstPort } : {}),
            ...vlanFields,
            label,
        };
    }
    const ip = frame.ipv4;
    let label = `IPv4 ${ip.dstIp}`;
    if (ip.protocol === 'ICMP' && ip.icmp) {
        if (ip.icmp.type === 8)
            label = `ICMP Echo #${ip.icmp.seq}`;
        else if (ip.icmp.type === 0)
            label = `ICMP Reply #${ip.icmp.seq}`;
        else if (ip.icmp.type === 11)
            label = 'ICMP TTL=0';
        else if (ip.icmp.type === 3)
            label = 'ICMP Unreach';
        else
            label = `ICMP T${ip.icmp.type}`;
    }
    else if (ip.protocol === 'DHCP' && ip.dhcp) {
        if (ip.dhcp.msgType === 'discover')
            label = 'DHCP Discover';
        else if (ip.dhcp.msgType === 'offer')
            label = `DHCP Offer ${ip.dhcp.offeredIp ?? ''}`;
        else if (ip.dhcp.msgType === 'request')
            label = `DHCP Request ${ip.dhcp.offeredIp ?? ''}`;
        else
            label = `DHCP Ack ${ip.dhcp.offeredIp ?? ''}`;
    }
    else if (ip.protocol === 'DNS' && ip.dns) {
        label =
            ip.dns.op === 'query'
                ? `DNS? ${ip.dns.qname} (${ip.dns.qtype})`
                : `DNS! ${ip.dns.resolvedIp ?? ip.dns.status ?? 'NXDOMAIN'}`;
    }
    else if (ip.protocol === 'TCP' && ip.tcp) {
        label = `TCP ${ip.tcp.flags} :${ip.dstPort ?? 0}`;
    }
    return {
        id: frame.id,
        ethType: 'IPv4',
        protocol: ip.protocol,
        srcMac: frame.srcMac,
        dstMac: frame.dstMac,
        srcIp: ip.srcIp,
        dstIp: ip.dstIp,
        ttl: ip.ttl,
        ...(ip.srcPort !== undefined ? { srcPort: ip.srcPort } : {}),
        ...(ip.dstPort !== undefined ? { dstPort: ip.dstPort } : {}),
        ...(ip.natTranslated ? { natTranslated: ip.natTranslated } : {}),
        ...(ip.icmp
            ? {
                icmpType: ip.icmp.type,
                icmpCode: ip.icmp.code,
                icmpId: ip.icmp.id,
                icmpSeq: ip.icmp.seq,
            }
            : {}),
        ...vlanFields,
        label,
    };
}
function isDevicePowered(dev) {
    return Boolean(dev && dev.powered !== false);
}
function isLinkSpec(x) {
    return typeof x === 'object' && x !== null && 'a' in x && 'b' in x;
}
function isDataLinkFlagsUp(link) {
    return link.up && !link.faults?.cableCut && link.cableType !== 'console';
}
function deterministicHash32(input) {
    let h = 2166136261;
    for (let i = 0; i < input.length; i++) {
        h ^= input.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h >>> 0;
}
function isDropDecisionAction(action) {
    return (action === 'dropped' ||
        action === 'acl-denied' ||
        action === 'vlan-dropped' ||
        action === 'stp-blocked' ||
        action === 'unreachable' ||
        action === 'ttl-exceeded' ||
        action === 'fault-dropped' ||
        action === 'mtu-dropped');
}
function isSwitchDevice(dev) {
    return dev.type === 'switch' || dev.type === 'l3switch';
}
function isValidVlanId(n) {
    return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 4094;
}
function isValidStpPriority(n) {
    return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 61440 && n % 4096 === 0;
}
function isValidChannelGroup(n) {
    return typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 64;
}
function isCompatibleLagModes(a, b) {
    if (a === 'on' && b === 'on')
        return true;
    if (a === 'active' && (b === 'active' || b === 'passive'))
        return true;
    if (a === 'passive' && b === 'active')
        return true;
    return false;
}
function comparePortId(a, b) {
    const ma = /^([a-zA-Z-]+)(\d+)$/.exec(a);
    const mb = /^([a-zA-Z-]+)(\d+)$/.exec(b);
    if (ma && mb) {
        const pCmp = ma[1].localeCompare(mb[1]);
        if (pCmp !== 0)
            return pCmp;
        return Number(ma[2]) - Number(mb[2]);
    }
    return a.localeCompare(b);
}
function stpPathCost(speedMbps, activeMemberCount = 1) {
    let base;
    if (speedMbps >= 10_000)
        base = 2;
    else if (speedMbps >= 1_000)
        base = 4;
    else if (speedMbps >= 100)
        base = 19;
    else
        base = 100;
    if (activeMemberCount > 1) {
        if (speedMbps >= 10_000)
            return 1;
        if (speedMbps >= 2_000)
            return 3;
        if (speedMbps >= 1_000)
            return 4;
        if (speedMbps >= 200)
            return Math.max(5, Math.floor(19 / activeMemberCount));
        return Math.max(20, Math.floor(100 / activeMemberCount));
    }
    return base;
}
/** Pick the bundle member for a flow; the hash input follows "set lag hash" (default: both MACs). */
function selectLagMember(activeMembers, frame, hashMode = 'src-dst-mac') {
    if (activeMembers.length <= 1)
        return activeMembers[0];
    const ip = frame.ipv4 ?? frame.ipv6;
    const byIp = hashMode.endsWith('ip') && ip !== undefined;
    const src = byIp ? ip.srcIp : frame.srcMac;
    const dst = byIp ? ip.dstIp : frame.dstMac;
    const key = hashMode.startsWith('src-dst') ? `${src}|${dst}` : hashMode.startsWith('dst') ? dst : src;
    let h = 2166136261;
    for (let i = 0; i < key.length; i++) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return activeMembers[(h >>> 0) % activeMembers.length];
}
function getSwitchportMode(iface) {
    return iface.switchportMode ?? 'access';
}
function getAccessVlan(iface) {
    return iface.accessVlan ?? 1;
}
function getNativeVlan(iface) {
    return iface.nativeVlan ?? 1;
}
function isVlanAllowedOnPort(iface, vlanId) {
    const allowed = iface.allowedVlans ?? 'all';
    if (allowed === 'all')
        return true;
    return allowed.includes(vlanId);
}
function isLogicalInterface(iface) {
    return Boolean(iface.parentId || iface.isSvi);
}
function isL3RouterDevice(dev) {
    return dev.type === 'router' || dev.type === 'l3switch' || dev.type === 'firewall';
}
function isBroadcastOrMulticastMac(mac) {
    return mac === BROADCAST_MAC || mac.startsWith('33:33:');
}
function generateSviMac(dev, vlanId) {
    const base = getLowestDeviceMac(dev).split(':').map((b) => parseInt(b, 16));
    const b4 = ((base[4] ^ 0x80) + ((vlanId >> 8) & 0x0f)) & 0xff;
    const b5 = (base[5] ^ (vlanId & 0xff) ^ 0x5a) & 0xff;
    const hex = (v) => v.toString(16).padStart(2, '0');
    return `02:${hex(base[1])}:${hex(base[2])}:${hex(base[3])}:${hex(b4)}:${hex(b5)}`;
}
function getLowestDeviceMac(dev) {
    const physical = dev.interfaces.filter((i) => !isLogicalInterface(i));
    const list = physical.length > 0 ? physical : dev.interfaces;
    if (list.length === 0)
        return '02:00:00:00:00:00';
    let best = normalizeMac(list[0].mac);
    for (let i = 1; i < list.length; i++) {
        const m = normalizeMac(list[i].mac);
        if (m < best)
            best = m;
    }
    return best;
}
function formatBridgeId(priority, lowestMac) {
    return `${String(priority).padStart(5, '0')}.${lowestMac}`;
}
function cloneInterfaceSpec(iface) {
    return {
        id: iface.id,
        name: iface.name,
        mac: iface.mac,
        ...(iface.ip ? { ip: iface.ip } : {}),
        ...(iface.mask ? { mask: iface.mask } : {}),
        up: iface.up,
        ...(iface.switchportMode !== undefined ? { switchportMode: iface.switchportMode } : {}),
        ...(iface.accessVlan !== undefined ? { accessVlan: iface.accessVlan } : {}),
        ...(iface.nativeVlan !== undefined ? { nativeVlan: iface.nativeVlan } : {}),
        ...(iface.allowedVlans !== undefined
            ? {
                allowedVlans: iface.allowedVlans === 'all' ? 'all' : iface.allowedVlans.slice(),
            }
            : {}),
        ...(iface.channelGroup !== undefined ? { channelGroup: iface.channelGroup } : {}),
        ...(iface.channelMode !== undefined ? { channelMode: iface.channelMode } : {}),
        ...(iface.parentId !== undefined ? { parentId: iface.parentId } : {}),
        ...(iface.vlanId !== undefined ? { vlanId: iface.vlanId } : {}),
        ...(iface.isSvi !== undefined ? { isSvi: iface.isSvi } : {}),
        ...(iface.dhcp !== undefined ? { dhcp: iface.dhcp } : {}),
        ...(iface.ipv6 !== undefined ? { ipv6: iface.ipv6 } : {}),
        ...(iface.ipv6LinkLocal !== undefined ? { ipv6LinkLocal: iface.ipv6LinkLocal } : {}),
        ...(iface.slaac !== undefined ? { slaac: iface.slaac } : {}),
        ...(iface.raPrefix !== undefined ? { raPrefix: iface.raPrefix } : {}),
        ...(iface.aclIn !== undefined ? { aclIn: iface.aclIn } : {}),
        ...(iface.aclOut !== undefined ? { aclOut: iface.aclOut } : {}),
        ...(iface.media !== undefined ? { media: iface.media } : {}),
        ...(iface.speedMbps !== undefined ? { speedMbps: iface.speedMbps } : {}),
        ...(iface.ext !== undefined ? { ext: JSON.parse(JSON.stringify(iface.ext)) } : {}),
    };
}
function cloneDeviceSpec(dev) {
    return {
        id: dev.id,
        type: dev.type,
        name: dev.name,
        x: dev.x,
        y: dev.y,
        interfaces: dev.interfaces.map(cloneInterfaceSpec),
        routes: (dev.routes ?? []).map((r) => ({ ...r })),
        ...(dev.vlans !== undefined
            ? { vlans: dev.vlans.map((v) => ({ id: v.id, name: v.name })) }
            : {}),
        ...(dev.stpEnabled !== undefined ? { stpEnabled: dev.stpEnabled } : {}),
        ...(dev.stpPriority !== undefined ? { stpPriority: dev.stpPriority } : {}),
        ...(dev.dnsServer !== undefined ? { dnsServer: dev.dnsServer } : {}),
        ...(dev.ospf !== undefined
            ? {
                ospf: {
                    enabled: dev.ospf.enabled,
                    ...(dev.ospf.routerId !== undefined ? { routerId: dev.ospf.routerId } : {}),
                    networks: dev.ospf.networks.map((n) => ({ ...n })),
                },
            }
            : {}),
        ...(dev.dhcpPools !== undefined
            ? { dhcpPools: dev.dhcpPools.map((p) => ({ ...p })) }
            : {}),
        ...(dev.dnsRecords !== undefined
            ? { dnsRecords: dev.dnsRecords.map((r) => ({ ...r })) }
            : {}),
        ...(dev.nat !== undefined
            ? {
                nat: {
                    enabled: dev.nat.enabled,
                    insideIfaces: dev.nat.insideIfaces.slice(),
                    ...(dev.nat.outsideIface !== undefined ? { outsideIface: dev.nat.outsideIface } : {}),
                    mode: dev.nat.mode,
                },
            }
            : {}),
        ...(dev.acls !== undefined
            ? {
                acls: dev.acls.map((a) => ({
                    name: a.name,
                    rules: a.rules.map((r) => ({ ...r })),
                })),
            }
            : {}),
        ...(dev.routes6 !== undefined
            ? { routes6: dev.routes6.map((r) => ({ ...r })) }
            : {}),
        ...(dev.rack !== undefined ? { rack: { ...dev.rack } } : {}),
        ...(dev.powered !== undefined ? { powered: dev.powered } : {}),
        ...(dev.powerWatts !== undefined ? { powerWatts: dev.powerWatts } : {}),
        ...(dev.redundantPsu !== undefined ? { redundantPsu: dev.redundantPsu } : {}),
        ...(dev.ext !== undefined ? { ext: JSON.parse(JSON.stringify(dev.ext)) } : {}),
    };
}
export function createSimulation(initial) {
    let topology = initial ? cloneTopology(initial) : emptyTopology();
    let timeMs = 0;
    let queueSeq = 0;
    let eventSeq = 0;
    let packetCounter = 0;
    let sessionCounter = 0;
    let icmpIdCounter = 1000;
    let linkCounter = 100;
    let dhcpXidCounter = 2000;
    let dnsTxCounter = 3000;
    let ephemeralPortCounter = 49152;
    let natPortCounter = 10000;
    let ipIdentCounter = 0;
    // VRRP roles per member "<deviceId>|<ifaceId>|<group>"
    const vrrpMasters = new Set();
    const vrrpBackups = new Set();
    // Backups that lost their master: when the Master Down Interval ends
    const vrrpDownAt = new Map();
    // Port security: dynamically learned (non-sticky) secure MACs per "<deviceId>|<ifaceId>"
    const portSecurityDynamic = new Map();
    // DHCP snooping: bindings per switch and MAC, plus the port a client asked on
    const snoopBindings = new Map();
    const snoopPending = new Map();
    // Local syslog buffer, last known link state and duplex error counters per port
    const deviceLogs = new Map();
    const linkStates = new Map();
    const portErrors = new Map();
    const queue = new EventQueue();
    const eventLog = [];
    const listeners = new Set();
    // Runtime per-device tables
    const arpTables = new Map();
    const ipv6Neighbors = new Map();
    const macTables = new Map();
    const stpStates = new Map();
    const lagGroupMap = new Map();
    const pendingArp = new Map();
    const arpInFlight = new Map();
    const pendingNdp = new Map();
    const ndpInFlight = new Map();
    const cliSessions = new Map();
    const pingSessions = new Map();
    const traceSessions = new Map();
    const dnsSessions = new Map();
    const tcpSessions = new Map();
    const dhcpClientPending = new Map();
    const dhcpLeasesMap = new Map();
    // Client side: what each DHCP client holds, so the lease can expire on the client too
    const dhcpClientLeases = new Map();
    // Server side: offered addresses held briefly so parallel clients get different offers
    const dhcpOfferHolds = new Map();
    const DHCP_OFFER_HOLD_MS = 5000;
    const natTables = new Map();
    const aclHitCounters = new Map();
    const ospfNeighborsMap = new Map();
    const ospfRoutesMap = new Map();
    const ospfRoutes6Map = new Map();
    let lastOspfSnapshot = '';
    const capturedPackets = [];
    const capturedById = new Map();
    const packetDecisionsById = new Map();
    const packetSummaryById = new Map();
    const autoCheckpoints = [];
    const manualSnapshots = [];
    let snapshotCounter = 0;
    let lastAutoCheckpointTimeMs = -1;
    let lastAutoCheckpointSeq = -1;
    let currentStepCollector = null;
    function recordPacketDecision(ev) {
        const pktId = ev.packet.id;
        const hop = {
            seq: ev.seq,
            timeMs: ev.timeMs,
            deviceId: ev.deviceId,
            deviceName: getDeviceRef(ev.deviceId)?.name ?? ev.deviceId,
            action: ev.action,
            protocol: ev.protocol,
            summary: ev.summary,
            reason: ev.reason,
        };
        let list = packetDecisionsById.get(pktId);
        if (!list) {
            list = [];
            packetDecisionsById.set(pktId, list);
            if (packetDecisionsById.size > MAX_CAPTURED_PACKETS * 2) {
                const oldestKey = packetDecisionsById.keys().next().value;
                if (oldestKey !== undefined) {
                    packetDecisionsById.delete(oldestKey);
                    packetSummaryById.delete(oldestKey);
                }
            }
        }
        if (!list.some((h) => h.seq === hop.seq)) {
            list.push(hop);
        }
        packetSummaryById.set(pktId, { ...ev.packet });
        const cap = capturedById.get(pktId);
        if (cap) {
            if (!cap.hops.some((h) => h.seq === hop.seq)) {
                cap.hops.push(hop);
            }
            if (isDropDecisionAction(ev.action)) {
                cap.dropped = true;
            }
        }
    }
    function recordCapturedPacket(frame, linkId, fromDeviceId, toDeviceId, bytes, dropped) {
        const summary = summarizeFrame(frame);
        const existingHops = (packetDecisionsById.get(frame.id) ?? []).map((h) => ({ ...h }));
        const entry = {
            id: frame.id,
            timeMs,
            linkId,
            fromDeviceId,
            toDeviceId,
            summary,
            bytes: bytes.slice(),
            dropped: dropped || existingHops.some((h) => isDropDecisionAction(h.action)),
            hops: existingHops,
        };
        const prev = capturedById.get(frame.id);
        if (prev) {
            const idx = capturedPackets.indexOf(prev);
            if (idx !== -1)
                capturedPackets.splice(idx, 1);
        }
        capturedPackets.push(entry);
        capturedById.set(frame.id, entry);
        if (capturedPackets.length > MAX_CAPTURED_PACKETS) {
            const evicted = capturedPackets.splice(0, capturedPackets.length - MAX_CAPTURED_PACKETS);
            for (const e of evicted) {
                capturedById.delete(e.id);
            }
        }
    }
    function cloneJson(val) {
        return JSON.parse(JSON.stringify(val));
    }
    function captureStateSnapshot(id, label, auto) {
        return {
            id,
            label,
            timeMs,
            eventCount: eventLog.length,
            auto,
            topology: cloneTopology(topology),
            counters: {
                timeMs,
                queueSeq,
                eventSeq,
                packetCounter,
                sessionCounter,
                icmpIdCounter,
                linkCounter,
                dhcpXidCounter,
                dnsTxCounter,
                ephemeralPortCounter,
                natPortCounter,
                lastOspfSnapshot,
            },
            protection: cloneJson({
                ipIdentCounter,
                vrrpMasters: [...vrrpMasters],
                vrrpBackups: [...vrrpBackups],
                vrrpDownAt: [...vrrpDownAt],
                portSecurityDynamic: [...portSecurityDynamic].map(([k, set]) => [k, [...set]]),
                snoopBindings: [...snoopBindings].map(([k, m]) => [k, [...m]]),
                snoopPending: [...snoopPending],
                deviceLogs: [...deviceLogs],
                linkStates: [...linkStates],
                portErrors: [...portErrors],
            }),
            queueItems: cloneJson(queue.toArray()),
            eventLog: cloneJson(eventLog),
            arpTables: Array.from(arpTables.entries()).map(([k, m]) => [
                k,
                Array.from(m.entries()).map(([ip, e]) => [ip, { ...e }]),
            ]),
            ipv6Neighbors: Array.from(ipv6Neighbors.entries()).map(([k, m]) => [
                k,
                Array.from(m.entries()).map(([ip, e]) => [ip, { ...e }]),
            ]),
            macTables: Array.from(macTables.entries()).map(([k, m]) => [
                k,
                Array.from(m.entries()).map(([mk, e]) => [mk, { ...e }]),
            ]),
            pendingArp: Array.from(pendingArp.entries()).map(([k, m]) => [
                k,
                Array.from(m.entries()).map(([ip, arr]) => [ip, cloneJson(arr)]),
            ]),
            arpInFlight: Array.from(arpInFlight.entries()).map(([k, s]) => [k, Array.from(s)]),
            pendingNdp: Array.from(pendingNdp.entries()).map(([k, m]) => [
                k,
                Array.from(m.entries()).map(([ip, arr]) => [ip, cloneJson(arr)]),
            ]),
            ndpInFlight: Array.from(ndpInFlight.entries()).map(([k, s]) => [k, Array.from(s)]),
            pingSessions: Array.from(pingSessions.entries()).map(([k, s]) => [
                k,
                {
                    id: s.id,
                    deviceId: s.deviceId,
                    dstIp: s.dstIp,
                    isIpv6: s.isIpv6,
                    icmpId: s.icmpId,
                    count: s.count,
                    intervalMs: s.intervalMs,
                    ttl: s.ttl,
                    timeoutMs: s.timeoutMs,
                    sent: s.sent,
                    received: s.received,
                    completed: s.completed,
                    rtts: s.rtts.slice(),
                    sentTimes: Array.from(s.sentTimes.entries()),
                    answeredSeqs: Array.from(s.answeredSeqs.values()),
                    finished: s.finished,
                },
            ]),
            traceSessions: Array.from(traceSessions.entries()).map(([k, s]) => [
                k,
                {
                    id: s.id,
                    deviceId: s.deviceId,
                    dstIp: s.dstIp,
                    icmpId: s.icmpId,
                    maxHops: s.maxHops,
                    timeoutMs: s.timeoutMs,
                    currentHop: s.currentHop,
                    consecutiveTimeouts: s.consecutiveTimeouts,
                    sentTimes: Array.from(s.sentTimes.entries()),
                    answeredHops: Array.from(s.answeredHops.values()),
                    finished: s.finished,
                },
            ]),
            dnsSessions: Array.from(dnsSessions.entries()).map(([k, s]) => [
                k,
                {
                    id: s.id,
                    txId: s.txId,
                    deviceId: s.deviceId,
                    serverIp: s.serverIp,
                    qname: s.qname,
                    qtype: s.qtype,
                    sentAtMs: s.sentAtMs,
                    finished: s.finished,
                    ...(s.followUp ? { followUp: JSON.parse(JSON.stringify(s.followUp)) } : {}),
                },
            ]),
            tcpSessions: Array.from(tcpSessions.entries()).map(([k, s]) => [k, { ...s }]),
            dhcpClientPending: Array.from(dhcpClientPending.entries()).map(([k, v]) => [k, { ...v }]),
            dhcpLeasesMap: Array.from(dhcpLeasesMap.entries()).map(([k, arr]) => [
                k,
                arr.map((l) => ({ ...l })),
            ]),
            dhcpClientLeases: Array.from(dhcpClientLeases.entries()).map(([k, v]) => [k, { ...v }]),
            dhcpOfferHolds: Array.from(dhcpOfferHolds.entries()).map(([k, v]) => [k, v.map((h) => ({ ...h }))]),
            natTables: Array.from(natTables.entries()).map(([k, arr]) => [
                k,
                arr.map((t) => ({ ...t })),
            ]),
            aclHitCounters: Array.from(aclHitCounters.entries()).map(([k, m]) => [
                k,
                Array.from(m.entries()).map(([name, c]) => [
                    name,
                    { ruleHits: c.ruleHits.slice(), implicitDenyHits: c.implicitDenyHits },
                ]),
            ]),
            capturedPackets: capturedPackets.map((p) => ({
                ...p,
                summary: { ...p.summary },
                bytes: p.bytes.slice(),
                hops: p.hops.map((h) => ({ ...h })),
            })),
            packetDecisionsById: Array.from(packetDecisionsById.entries()).map(([k, list]) => [
                k,
                list.map((h) => ({ ...h })),
            ]),
            packetSummaryById: Array.from(packetSummaryById.entries()).map(([k, s]) => [k, { ...s }]),
        };
    }
    function applyStateSnapshot(snap) {
        topology = cloneTopology(snap.topology);
        timeMs = snap.counters.timeMs;
        queueSeq = snap.counters.queueSeq;
        eventSeq = snap.counters.eventSeq;
        packetCounter = snap.counters.packetCounter;
        sessionCounter = snap.counters.sessionCounter;
        icmpIdCounter = snap.counters.icmpIdCounter;
        linkCounter = snap.counters.linkCounter;
        dhcpXidCounter = snap.counters.dhcpXidCounter;
        dnsTxCounter = snap.counters.dnsTxCounter;
        ephemeralPortCounter = snap.counters.ephemeralPortCounter;
        natPortCounter = snap.counters.natPortCounter;
        lastOspfSnapshot = snap.counters.lastOspfSnapshot;
        queue.loadArray(cloneJson(snap.queueItems));
        eventLog.length = 0;
        for (const ev of cloneJson(snap.eventLog)) {
            eventLog.push(ev);
        }
        clearProtectionState();
        const prot = cloneJson(snap.protection);
        ipIdentCounter = prot.ipIdentCounter;
        for (const k of prot.vrrpMasters)
            vrrpMasters.add(k);
        for (const k of prot.vrrpBackups)
            vrrpBackups.add(k);
        for (const [k, v] of prot.vrrpDownAt)
            vrrpDownAt.set(k, v);
        for (const [k, v] of prot.portSecurityDynamic)
            portSecurityDynamic.set(k, new Set(v));
        for (const [k, v] of prot.snoopBindings)
            snoopBindings.set(k, new Map(v));
        for (const [k, v] of prot.snoopPending)
            snoopPending.set(k, v);
        for (const [k, v] of prot.deviceLogs)
            deviceLogs.set(k, v);
        for (const [k, v] of prot.linkStates)
            linkStates.set(k, v);
        for (const [k, v] of prot.portErrors)
            portErrors.set(k, v);
        arpTables.clear();
        for (const [k, entries] of snap.arpTables) {
            arpTables.set(k, new Map(entries.map(([ip, e]) => [ip, { ...e }])));
        }
        ipv6Neighbors.clear();
        for (const [k, entries] of snap.ipv6Neighbors) {
            ipv6Neighbors.set(k, new Map(entries.map(([ip, e]) => [ip, { ...e }])));
        }
        macTables.clear();
        for (const [k, entries] of snap.macTables) {
            macTables.set(k, new Map(entries.map(([mk, e]) => [mk, { ...e }])));
        }
        pendingArp.clear();
        for (const [k, entries] of snap.pendingArp) {
            pendingArp.set(k, new Map(entries.map(([ip, arr]) => [ip, cloneJson(arr)])));
        }
        arpInFlight.clear();
        for (const [k, list] of snap.arpInFlight) {
            arpInFlight.set(k, new Set(list));
        }
        pendingNdp.clear();
        for (const [k, entries] of snap.pendingNdp) {
            pendingNdp.set(k, new Map(entries.map(([ip, arr]) => [ip, cloneJson(arr)])));
        }
        ndpInFlight.clear();
        for (const [k, list] of snap.ndpInFlight) {
            ndpInFlight.set(k, new Set(list));
        }
        pingSessions.clear();
        for (const [k, s] of snap.pingSessions) {
            pingSessions.set(k, {
                ...s,
                rtts: s.rtts.slice(),
                sentTimes: new Map(s.sentTimes),
                answeredSeqs: new Set(s.answeredSeqs),
            });
        }
        traceSessions.clear();
        for (const [k, s] of snap.traceSessions) {
            traceSessions.set(k, {
                ...s,
                sentTimes: new Map(s.sentTimes),
                answeredHops: new Set(s.answeredHops),
            });
        }
        dnsSessions.clear();
        for (const [k, s] of snap.dnsSessions) {
            dnsSessions.set(k, { ...s });
        }
        tcpSessions.clear();
        for (const [k, s] of snap.tcpSessions) {
            tcpSessions.set(k, { ...s });
        }
        dhcpClientPending.clear();
        for (const [k, v] of snap.dhcpClientPending) {
            dhcpClientPending.set(k, { ...v });
        }
        dhcpLeasesMap.clear();
        for (const [k, arr] of snap.dhcpLeasesMap) {
            dhcpLeasesMap.set(k, arr.map((l) => ({ ...l })));
        }
        dhcpClientLeases.clear();
        for (const [k, v] of snap.dhcpClientLeases ?? [])
            dhcpClientLeases.set(k, { ...v });
        dhcpOfferHolds.clear();
        for (const [k, v] of snap.dhcpOfferHolds ?? [])
            dhcpOfferHolds.set(k, v.map((h) => ({ ...h })));
        natTables.clear();
        for (const [k, arr] of snap.natTables) {
            natTables.set(k, arr.map((t) => ({ ...t })));
        }
        aclHitCounters.clear();
        for (const [k, entries] of snap.aclHitCounters) {
            aclHitCounters.set(k, new Map(entries.map(([name, c]) => [
                name,
                { ruleHits: c.ruleHits.slice(), implicitDenyHits: c.implicitDenyHits },
            ])));
        }
        capturedPackets.length = 0;
        capturedById.clear();
        for (const p of snap.capturedPackets) {
            const copy = {
                ...p,
                summary: { ...p.summary },
                bytes: p.bytes.slice(),
                hops: p.hops.map((h) => ({ ...h })),
            };
            capturedPackets.push(copy);
            capturedById.set(copy.id, copy);
        }
        packetDecisionsById.clear();
        for (const [k, list] of snap.packetDecisionsById) {
            packetDecisionsById.set(k, list.map((h) => ({ ...h })));
        }
        packetSummaryById.clear();
        for (const [k, s] of snap.packetSummaryById) {
            packetSummaryById.set(k, { ...s });
        }
        // Recompute L2/STP/LAG/OSPF derived tables without mutating eventLog or timeMs
        const nextLags = computeAllLagGroups();
        lagGroupMap.clear();
        for (const [k, v] of nextLags.entries())
            lagGroupMap.set(k, v);
        const nextStp = computeAllStpStates(nextLags);
        stpStates.clear();
        for (const [k, v] of nextStp.entries())
            stpStates.set(k, v);
        recomputeOspf(false);
        lastAutoCheckpointTimeMs = timeMs;
        lastAutoCheckpointSeq = eventSeq;
        // Notify listeners so UI refreshes without altering the restored eventLog
        const notifyEv = {
            seq: eventSeq,
            timeMs,
            kind: 'state:change',
            reason: `Zustand "${snap.label}" (t=${timeMs} ms) wiederhergestellt`,
        };
        for (const fn of listeners) {
            fn(notifyEv);
        }
    }
    function recordAutoCheckpoint(label, force = false) {
        if (!force && timeMs === lastAutoCheckpointTimeMs && eventSeq === lastAutoCheckpointSeq) {
            return;
        }
        // Prune abandoned future or duplicate-timestamp auto-checkpoints when branching after a rewind
        const preserveStartIdx = timeMs > 0 && autoCheckpoints.length > 0 ? 1 : 0;
        for (let i = autoCheckpoints.length - 1; i >= preserveStartIdx; i--) {
            if (autoCheckpoints[i].timeMs >= timeMs) {
                autoCheckpoints.splice(i, 1);
            }
        }
        snapshotCounter += 1;
        const id = `cp-${snapshotCounter}`;
        const cpLabel = label ?? `t = ${timeMs} ms`;
        const snap = captureStateSnapshot(id, cpLabel, true);
        autoCheckpoints.push(snap);
        lastAutoCheckpointTimeMs = timeMs;
        lastAutoCheckpointSeq = eventSeq;
        if (autoCheckpoints.length > MAX_AUTO_CHECKPOINTS) {
            // Keep initial checkpoint at index 0, drop oldest intermediate checkpoint
            autoCheckpoints.splice(1, 1);
        }
    }
    function nextPacketId() {
        packetCounter += 1;
        return `pkt-${packetCounter}`;
    }
    function scheduleItem(item) {
        queueSeq += 1;
        queue.push({ ...item, seq: queueSeq });
    }
    function emit(eventBody) {
        eventSeq += 1;
        const ev = { ...eventBody, seq: eventSeq, timeMs };
        eventLog.push(ev);
        if (eventLog.length > MAX_EVENT_LOG) {
            eventLog.splice(0, eventLog.length - MAX_EVENT_LOG);
        }
        if (ev.kind === 'decision') {
            recordPacketDecision(ev);
        }
        if (currentStepCollector) {
            currentStepCollector.push(ev);
        }
        for (const fn of listeners) {
            fn(ev);
        }
        return ev;
    }
    function emitDecision(deviceId, action, protocol, summary, reason, packet) {
        emit({
            kind: 'decision',
            deviceId,
            action,
            protocol,
            summary,
            reason,
            packet,
        });
    }
    function emitCliOutput(deviceId, lines) {
        if (lines.length === 0)
            return;
        emit({
            kind: 'cli:output',
            deviceId,
            lines,
        });
    }
    function getDeviceRef(deviceId) {
        return topology.devices.find((d) => d.id === deviceId);
    }
    function isDataLinkUp(link) {
        if (!isDataLinkFlagsUp(link))
            return false;
        return (isDevicePowered(getDeviceRef(link.a.deviceId)) &&
            isDevicePowered(getDeviceRef(link.b.deviceId)) &&
            negotiated(link).up);
    }
    function negotiated(link) {
        const devA = getDeviceRef(link.a.deviceId);
        const devB = getDeviceRef(link.b.deviceId);
        return negotiateLink(devA && getInterfaceRef(devA, link.a.ifaceId), devB && getInterfaceRef(devB, link.b.ifaceId), link.speedMbps);
    }
    function getInterfaceRef(device, ifaceId) {
        return device.interfaces.find((i) => i.id === ifaceId) ?? device.interfaces.find((i) => i.name === ifaceId);
    }
    function getLinkForPort(deviceId, ifaceId) {
        for (const link of topology.links) {
            if (link.a.deviceId === deviceId && link.a.ifaceId === ifaceId) {
                return { link, peerDeviceId: link.b.deviceId, peerIfaceId: link.b.ifaceId };
            }
            if (link.b.deviceId === deviceId && link.b.ifaceId === ifaceId) {
                return { link, peerDeviceId: link.a.deviceId, peerIfaceId: link.a.ifaceId };
            }
        }
        return undefined;
    }
    function getLinksForDevice(deviceId) {
        const out = [];
        for (const link of topology.links) {
            if (link.a.deviceId === deviceId) {
                out.push({
                    link,
                    localIfaceId: link.a.ifaceId,
                    peerDevice: getDeviceRef(link.b.deviceId),
                    peerIfaceId: link.b.ifaceId,
                });
            }
            else if (link.b.deviceId === deviceId) {
                out.push({
                    link,
                    localIfaceId: link.b.ifaceId,
                    peerDevice: getDeviceRef(link.a.deviceId),
                    peerIfaceId: link.a.ifaceId,
                });
            }
        }
        return out;
    }
    function getOrCreateArpMap(deviceId) {
        let map = arpTables.get(deviceId);
        if (!map) {
            map = new Map();
            arpTables.set(deviceId, map);
        }
        return map;
    }
    function pruneArpMap(deviceId) {
        const map = getOrCreateArpMap(deviceId);
        for (const [ip, entry] of map.entries()) {
            if (timeMs >= entry.expiresAtMs) {
                map.delete(ip);
            }
        }
        return map;
    }
    function getOrCreateMacMap(deviceId) {
        let map = macTables.get(deviceId);
        if (!map) {
            map = new Map();
            macTables.set(deviceId, map);
        }
        return map;
    }
    function pruneMacMap(deviceId) {
        const map = getOrCreateMacMap(deviceId);
        for (const [mac, entry] of map.entries()) {
            if (timeMs >= entry.expiresAtMs) {
                map.delete(mac);
            }
        }
        return map;
    }
    function getOrCreateCliSession(deviceId) {
        let s = cliSessions.get(deviceId);
        if (!s) {
            s = createCliSession();
            cliSessions.set(deviceId, s);
        }
        return s;
    }
    function getOrCreateIpv6NeighborMap(deviceId) {
        let map = ipv6Neighbors.get(deviceId);
        if (!map) {
            map = new Map();
            ipv6Neighbors.set(deviceId, map);
        }
        return map;
    }
    function pruneIpv6NeighborMap(deviceId) {
        const map = getOrCreateIpv6NeighborMap(deviceId);
        for (const [ip, entry] of map.entries()) {
            if (timeMs >= entry.expiresAtMs) {
                map.delete(ip);
            }
        }
        return map;
    }
    function getInterfaceLinkLocal(dev, iface) {
        if (iface.media === 'console')
            return undefined;
        if (iface.ipv6LinkLocal)
            return iface.ipv6LinkLocal;
        if (dev.type === 'hub' || dev.type === 'switch' || dev.type === 'ap' || dev.type === 'cloud') {
            return undefined;
        }
        if (dev.type === 'l3switch' && !iface.isSvi && !iface.ip && !iface.ipv6 && !iface.raPrefix) {
            return undefined;
        }
        if (!iface.up || !isValidMac(iface.mac))
            return undefined;
        return macToLinkLocal(iface.mac);
    }
    function ensureIpv6LinkLocals() {
        // Link-local addresses are derived deterministically on demand via getInterfaceLinkLocal()
        // so loading a TopologyJSON never mutates its serialized fields unexpectedly.
    }
    function clearProtectionState() {
        ipIdentCounter = 0;
        vrrpMasters.clear();
        vrrpBackups.clear();
        vrrpDownAt.clear();
        portSecurityDynamic.clear();
        snoopBindings.clear();
        snoopPending.clear();
        deviceLogs.clear();
        linkStates.clear();
        portErrors.clear();
    }
    function clearRuntimeState() {
        timeMs = 0;
        queue.clear();
        clearProtectionState();
        arpTables.clear();
        ipv6Neighbors.clear();
        macTables.clear();
        pendingArp.clear();
        arpInFlight.clear();
        pendingNdp.clear();
        ndpInFlight.clear();
        pingSessions.clear();
        traceSessions.clear();
        dnsSessions.clear();
        tcpSessions.clear();
        dhcpClientPending.clear();
        dhcpLeasesMap.clear();
        dhcpClientLeases.clear();
        dhcpOfferHolds.clear();
        natTables.clear();
        aclHitCounters.clear();
        eventLog.length = 0;
        capturedPackets.length = 0;
        capturedById.clear();
        packetDecisionsById.clear();
        packetSummaryById.clear();
        autoCheckpoints.length = 0;
        lastAutoCheckpointTimeMs = -1;
        lastAutoCheckpointSeq = -1;
    }
    /* ------------------------------------------------------------------------
     * Layer 2: VLAN DB, Link Aggregation (LAG/LACP), and Spanning Tree (STP)
     * ------------------------------------------------------------------------ */
    function getDeviceVlans(dev) {
        if (!isSwitchDevice(dev))
            return [];
        const list = dev.vlans && dev.vlans.length > 0 ? dev.vlans : [{ id: 1, name: 'default' }];
        return list.map((v) => ({ id: v.id, name: v.name })).sort((a, b) => a.id - b.id);
    }
    function isStpEnabled(dev) {
        if (!isSwitchDevice(dev))
            return false;
        return dev.stpEnabled !== false;
    }
    function getStpPriority(dev) {
        return dev.stpPriority ?? 32768;
    }
    function collectLocalLags(dev) {
        const byGroup = new Map();
        for (const iface of dev.interfaces) {
            if (isLogicalInterface(iface))
                continue;
            if (iface.channelGroup !== undefined) {
                let arr = byGroup.get(iface.channelGroup);
                if (!arr) {
                    arr = [];
                    byGroup.set(iface.channelGroup, arr);
                }
                arr.push(iface);
            }
        }
        const result = new Map();
        for (const [group, members] of byGroup.entries()) {
            const modes = members.map((m) => m.channelMode ?? 'active');
            const firstMode = modes[0];
            const localModeConsistent = modes.every((m) => m === firstMode);
            const upMembers = [];
            for (const m of members) {
                if (!m.up)
                    continue;
                const conn = getLinkForPort(dev.id, m.id);
                if (!conn || !isDataLinkUp(conn.link))
                    continue;
                const peerDevice = getDeviceRef(conn.peerDeviceId);
                const peerIface = peerDevice ? getInterfaceRef(peerDevice, conn.peerIfaceId) : undefined;
                if (!peerDevice || !peerIface || !peerIface.up)
                    continue;
                upMembers.push({ iface: m, link: conn.link, peerDevice, peerIface });
            }
            // Members must match in speed and switchport settings; deviating ports are suspended.
            const signature = (u) => [
                negotiated(u.link).speedMbps,
                u.iface.switchportMode ?? 'access',
                u.iface.accessVlan ?? 1,
                u.iface.nativeVlan ?? 1,
                Array.isArray(u.iface.allowedVlans) ? u.iface.allowedVlans.join(',') : 'all',
            ].join('|');
            const counts = new Map();
            for (const u of upMembers)
                counts.set(signature(u), (counts.get(signature(u)) ?? 0) + 1);
            const refSig = upMembers.length
                ? [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] === signature(upMembers[0]) ? -1 : 1))[0][0]
                : '';
            const compatible = upMembers.filter((u) => signature(u) === refSig);
            const suspended = upMembers.filter((u) => signature(u) !== refSig).map((u) => u.iface.id);
            result.set(group, {
                group,
                name: `lag${group}`,
                members,
                mode: firstMode,
                localModeConsistent,
                upMembers: compatible,
                suspended,
            });
        }
        return result;
    }
    function computeAllLagGroups() {
        const rawByDev = new Map();
        for (const dev of topology.devices) {
            if (!isSwitchDevice(dev))
                continue;
            rawByDev.set(dev.id, collectLocalLags(dev));
        }
        // A cable carries traffic only if neither end has suspended it, so both sides agree on the bundle
        const suspendedPorts = new Set();
        for (const [devId, groups] of rawByDev) {
            for (const raw of groups.values())
                for (const id of raw.suspended)
                    suspendedPorts.add(`${devId}|${id}`);
        }
        for (const groups of rawByDev.values()) {
            for (const raw of groups.values()) {
                const lost = raw.upMembers.filter((u) => suspendedPorts.has(`${u.peerDevice.id}|${u.peerIface.id}`));
                if (lost.length === raw.upMembers.length)
                    continue;
                raw.upMembers = raw.upMembers.filter((u) => !lost.includes(u));
                raw.suspended.push(...lost.map((u) => u.iface.id));
            }
        }
        const out = new Map();
        for (const dev of topology.devices) {
            if (!isSwitchDevice(dev))
                continue;
            const localMap = rawByDev.get(dev.id);
            const groups = [];
            for (const raw of Array.from(localMap.values()).sort((a, b) => a.group - b.group)) {
                const memberIds = raw.members.map((m) => m.id);
                if (raw.upMembers.length === 0) {
                    groups.push({
                        group: raw.group,
                        name: raw.name,
                        mode: raw.mode,
                        members: memberIds,
                        activeMembers: [],
                        status: 'down',
                        speedMbps: 0,
                    });
                    continue;
                }
                // Check peer device consistency across up members
                const peerDevIds = new Set(raw.upMembers.map((u) => u.peerDevice.id));
                const singlePeerId = peerDevIds.size === 1 ? raw.upMembers[0].peerDevice.id : undefined;
                let ok = raw.localModeConsistent && peerDevIds.size === 1;
                let peerGroupId;
                let peerRaw;
                if (ok) {
                    const peerDev = raw.upMembers[0].peerDevice;
                    if (!isSwitchDevice(peerDev)) {
                        ok = false;
                    }
                    else {
                        const peerGroups = new Set(raw.upMembers.map((u) => u.peerIface.channelGroup));
                        if (peerGroups.size !== 1 || raw.upMembers[0].peerIface.channelGroup === undefined) {
                            ok = false;
                        }
                        else {
                            peerGroupId = raw.upMembers[0].peerIface.channelGroup;
                            peerRaw = rawByDev.get(peerDev.id)?.get(peerGroupId);
                            if (!peerRaw || !peerRaw.localModeConsistent) {
                                ok = false;
                            }
                            else if (!isCompatibleLagModes(raw.mode, peerRaw.mode)) {
                                ok = false;
                            }
                            else {
                                // Verify peer's up members also all connect back to this device and group
                                const peerAllPointBack = peerRaw.upMembers.length > 0 &&
                                    peerRaw.upMembers.every((pu) => pu.peerDevice?.id === dev.id && pu.peerIface?.channelGroup === raw.group);
                                if (!peerAllPointBack) {
                                    ok = false;
                                }
                            }
                        }
                    }
                }
                if (ok) {
                    const activeMembers = raw.upMembers.map((u) => u.iface.id);
                    const speedMbps = raw.upMembers.reduce((sum, u) => sum + (negotiated(u.link).speedMbps), 0);
                    groups.push({
                        group: raw.group,
                        name: raw.name,
                        mode: raw.mode,
                        members: memberIds,
                        activeMembers,
                        status: 'up',
                        speedMbps,
                        ...(singlePeerId ? { peerDeviceId: singlePeerId } : {}),
                        ...(raw.suspended.length ? { suspendedMembers: raw.suspended } : {}),
                    });
                }
                else {
                    groups.push({
                        group: raw.group,
                        name: raw.name,
                        mode: raw.mode,
                        members: memberIds,
                        activeMembers: [],
                        status: 'mismatch',
                        speedMbps: 0,
                        ...(singlePeerId ? { peerDeviceId: singlePeerId } : {}),
                    });
                }
            }
            out.set(dev.id, groups);
        }
        return out;
    }
    function findLagForIface(deviceId, iface) {
        if (iface.channelGroup === undefined)
            return undefined;
        const groups = lagGroupMap.get(deviceId);
        if (!groups)
            return undefined;
        return groups.find((g) => g.group === iface.channelGroup);
    }
    function getLogicalPortId(deviceId, iface) {
        if (iface.channelGroup !== undefined) {
            return `lag${iface.channelGroup}`;
        }
        return iface.id;
    }
    function computeAllStpStates(lags) {
        const switches = topology.devices.filter(isSwitchDevice);
        const workByDev = new Map();
        // Step 1: Initialize Bridge IDs and active logical ports per switch
        for (const dev of switches) {
            const powered = isDevicePowered(dev);
            const enabled = powered && isStpEnabled(dev);
            const priority = getStpPriority(dev);
            const bridgeId = formatBridgeId(priority, getLowestDeviceMac(dev));
            const devLags = lags.get(dev.id) ?? [];
            const logicalPorts = new Map();
            if (powered) {
                // Active LAG logical ports
                for (const lag of devLags) {
                    if (lag.status === 'up' && lag.activeMembers.length > 0) {
                        logicalPorts.set(lag.name, {
                            deviceId: dev.id,
                            logicalPort: lag.name,
                            cost: stpPathCost(lag.speedMbps, lag.activeMembers.length),
                            isLag: true,
                            lagGroup: lag,
                        });
                    }
                }
                // Active standalone physical ports
                for (const iface of dev.interfaces) {
                    if (isLogicalInterface(iface))
                        continue;
                    if (iface.channelGroup !== undefined)
                        continue;
                    if (!iface.up)
                        continue;
                    const conn = getLinkForPort(dev.id, iface.id);
                    if (!conn || !isDataLinkUp(conn.link))
                        continue;
                    logicalPorts.set(iface.id, {
                        deviceId: dev.id,
                        logicalPort: iface.id,
                        cost: stpPathCost(negotiated(conn.link).speedMbps, 1),
                        isLag: false,
                        physIf: iface,
                    });
                }
            }
            workByDev.set(dev.id, {
                dev,
                enabled,
                priority,
                bridgeId,
                rootBridgeId: bridgeId,
                rootDeviceId: dev.id,
                rootCost: 0,
                senderBridgeId: bridgeId,
                senderPortId: '',
                rootPort: undefined,
                logicalPorts,
            });
        }
        const segments = new Map();
        const endpointToSegment = new Map();
        const epKey = (devId, logPort) => `${devId}::${logPort}`;
        function addSegment(segId, eps) {
            if (!segments.has(segId)) {
                segments.set(segId, eps);
            }
            for (const ep of eps) {
                endpointToSegment.set(epKey(ep.deviceId, ep.logicalPort), segId);
            }
        }
        for (const sw of workByDev.values()) {
            if (!sw.enabled)
                continue;
            for (const lp of sw.logicalPorts.values()) {
                const myKey = epKey(sw.dev.id, lp.logicalPort);
                if (endpointToSegment.has(myKey))
                    continue;
                if (lp.isLag && lp.lagGroup && lp.lagGroup.peerDeviceId) {
                    const peerDevId = lp.lagGroup.peerDeviceId;
                    const peerWork = workByDev.get(peerDevId);
                    // Find peer LAG group via first active member link
                    const firstPhysId = lp.lagGroup.activeMembers[0];
                    const conn = firstPhysId ? getLinkForPort(sw.dev.id, firstPhysId) : undefined;
                    const peerDev = conn ? getDeviceRef(conn.peerDeviceId) : undefined;
                    const peerIf = peerDev && conn ? getInterfaceRef(peerDev, conn.peerIfaceId) : undefined;
                    const peerLogPort = peerIf && peerIf.channelGroup !== undefined ? `lag${peerIf.channelGroup}` : undefined;
                    if (peerWork && peerWork.enabled && peerLogPort && peerWork.logicalPorts.has(peerLogPort)) {
                        const peerLp = peerWork.logicalPorts.get(peerLogPort);
                        const pair = [myKey, epKey(peerDevId, peerLogPort)].sort();
                        addSegment(`lag::${pair[0]}::${pair[1]}`, [
                            { deviceId: sw.dev.id, logicalPort: lp.logicalPort, cost: lp.cost },
                            { deviceId: peerDevId, logicalPort: peerLogPort, cost: peerLp.cost },
                        ]);
                    }
                    else {
                        addSegment(`edge::${myKey}`, [
                            { deviceId: sw.dev.id, logicalPort: lp.logicalPort, cost: lp.cost },
                        ]);
                    }
                    continue;
                }
                // Standalone physical port
                const conn = getLinkForPort(sw.dev.id, lp.logicalPort);
                if (!conn || !isDataLinkUp(conn.link)) {
                    addSegment(`edge::${myKey}`, [
                        { deviceId: sw.dev.id, logicalPort: lp.logicalPort, cost: lp.cost },
                    ]);
                    continue;
                }
                const peerDev = getDeviceRef(conn.peerDeviceId);
                const peerIf = peerDev ? getInterfaceRef(peerDev, conn.peerIfaceId) : undefined;
                if (peerDev && peerIf && peerIf.up && isSwitchDevice(peerDev)) {
                    const peerWork = workByDev.get(peerDev.id);
                    if (peerWork &&
                        peerWork.enabled &&
                        peerIf.channelGroup === undefined &&
                        peerWork.logicalPorts.has(peerIf.id)) {
                        const peerLp = peerWork.logicalPorts.get(peerIf.id);
                        addSegment(`link::${conn.link.id}`, [
                            { deviceId: sw.dev.id, logicalPort: lp.logicalPort, cost: lp.cost },
                            { deviceId: peerDev.id, logicalPort: peerIf.id, cost: peerLp.cost },
                        ]);
                        continue;
                    }
                }
                if (peerDev && peerIf && peerIf.up && peerDev.type === 'hub') {
                    // BFS through connected hubs to discover all active STP switch ports on this segment
                    const visitedHubs = new Set([peerDev.id]);
                    const hubQueue = [peerDev];
                    const foundEps = new Map();
                    foundEps.set(myKey, { deviceId: sw.dev.id, logicalPort: lp.logicalPort, cost: lp.cost });
                    while (hubQueue.length > 0) {
                        const h = hubQueue.shift();
                        for (const hIf of h.interfaces) {
                            if (!hIf.up)
                                continue;
                            const hConn = getLinkForPort(h.id, hIf.id);
                            if (!hConn || !isDataLinkUp(hConn.link))
                                continue;
                            const nDev = getDeviceRef(hConn.peerDeviceId);
                            const nIf = nDev ? getInterfaceRef(nDev, hConn.peerIfaceId) : undefined;
                            if (!nDev || !nIf || !nIf.up)
                                continue;
                            if (nDev.type === 'hub' && !visitedHubs.has(nDev.id)) {
                                visitedHubs.add(nDev.id);
                                hubQueue.push(nDev);
                            }
                            else if (isSwitchDevice(nDev) && nIf.channelGroup === undefined) {
                                const nWork = workByDev.get(nDev.id);
                                if (nWork && nWork.enabled && nWork.logicalPorts.has(nIf.id)) {
                                    const nLp = nWork.logicalPorts.get(nIf.id);
                                    const nk = epKey(nDev.id, nIf.id);
                                    if (!foundEps.has(nk)) {
                                        foundEps.set(nk, { deviceId: nDev.id, logicalPort: nIf.id, cost: nLp.cost });
                                    }
                                }
                            }
                        }
                    }
                    const hubSegId = `hub::${Array.from(visitedHubs).sort().join(',')}`;
                    addSegment(hubSegId, Array.from(foundEps.values()));
                    continue;
                }
                // Host/Router/AP/Firewall/Cloud or downed peer interface -> edge port
                addSegment(`edge::${myKey}`, [
                    { deviceId: sw.dev.id, logicalPort: lp.logicalPort, cost: lp.cost },
                ]);
            }
        }
        // Step 3: IEEE 802.1D deterministic BPDU fixed-point convergence
        const enabledSwitches = Array.from(workByDev.values()).filter((w) => w.enabled);
        function compareRootCandidates(a, b) {
            if (a.rootBridgeId !== b.rootBridgeId) {
                return a.rootBridgeId < b.rootBridgeId ? -1 : 1;
            }
            if (a.rootCost !== b.rootCost)
                return a.rootCost - b.rootCost;
            if (a.senderBridgeId !== b.senderBridgeId) {
                return a.senderBridgeId < b.senderBridgeId ? -1 : 1;
            }
            const spCmp = comparePortId(a.senderPortId, b.senderPortId);
            if (spCmp !== 0)
                return spCmp;
            return comparePortId(a.localPortId, b.localPortId);
        }
        const maxRounds = Math.max(1, enabledSwitches.length + 2);
        for (let round = 0; round < maxRounds; round++) {
            let changed = false;
            const nextVectors = new Map();
            for (const sw of enabledSwitches) {
                let best = {
                    rootBridgeId: sw.bridgeId,
                    rootDeviceId: sw.dev.id,
                    rootCost: 0,
                    senderBridgeId: sw.bridgeId,
                    senderPortId: '',
                    localPortId: '',
                };
                for (const lp of sw.logicalPorts.values()) {
                    const segId = endpointToSegment.get(epKey(sw.dev.id, lp.logicalPort));
                    if (!segId)
                        continue;
                    const eps = segments.get(segId) ?? [];
                    for (const peerEp of eps) {
                        if (peerEp.deviceId === sw.dev.id && peerEp.logicalPort === lp.logicalPort)
                            continue;
                        const peerSw = workByDev.get(peerEp.deviceId);
                        if (!peerSw || !peerSw.enabled)
                            continue;
                        const cand = {
                            rootBridgeId: peerSw.rootBridgeId,
                            rootDeviceId: peerSw.rootDeviceId,
                            rootCost: peerSw.rootCost + lp.cost,
                            senderBridgeId: peerSw.bridgeId,
                            senderPortId: peerEp.logicalPort,
                            localPortId: lp.logicalPort,
                        };
                        if (compareRootCandidates(cand, best) < 0) {
                            best = cand;
                        }
                    }
                }
                nextVectors.set(sw.dev.id, best);
            }
            for (const sw of enabledSwitches) {
                const best = nextVectors.get(sw.dev.id);
                const nextRootPort = best.rootDeviceId === sw.dev.id ? undefined : best.localPortId;
                if (sw.rootBridgeId !== best.rootBridgeId ||
                    sw.rootDeviceId !== best.rootDeviceId ||
                    sw.rootCost !== best.rootCost ||
                    sw.senderBridgeId !== best.senderBridgeId ||
                    sw.senderPortId !== best.senderPortId ||
                    sw.rootPort !== nextRootPort) {
                    sw.rootBridgeId = best.rootBridgeId;
                    sw.rootDeviceId = best.rootDeviceId;
                    sw.rootCost = best.rootCost;
                    sw.senderBridgeId = best.senderBridgeId;
                    sw.senderPortId = best.senderPortId;
                    sw.rootPort = nextRootPort;
                    changed = true;
                }
            }
            if (!changed)
                break;
        }
        // Step 4: Elect Designated Port per segment
        const designatedBySegment = new Map();
        for (const [segId, eps] of segments.entries()) {
            if (eps.length === 0)
                continue;
            let winner = eps[0];
            let winSw = workByDev.get(winner.deviceId);
            for (let i = 1; i < eps.length; i++) {
                const cand = eps[i];
                const candSw = workByDev.get(cand.deviceId);
                let cmp = 0;
                if (candSw.rootBridgeId !== winSw.rootBridgeId) {
                    cmp = candSw.rootBridgeId < winSw.rootBridgeId ? -1 : 1;
                }
                else if (candSw.rootCost !== winSw.rootCost) {
                    cmp = candSw.rootCost - winSw.rootCost;
                }
                else if (candSw.bridgeId !== winSw.bridgeId) {
                    cmp = candSw.bridgeId < winSw.bridgeId ? -1 : 1;
                }
                else {
                    cmp = comparePortId(cand.logicalPort, winner.logicalPort);
                }
                if (cmp < 0) {
                    winner = cand;
                    winSw = candSw;
                }
            }
            designatedBySegment.set(segId, epKey(winner.deviceId, winner.logicalPort));
        }
        // Step 5: Build final StpState per switch (mapping logical roles to every physical interface)
        const finalStates = new Map();
        for (const sw of workByDev.values()) {
            const devLags = lags.get(sw.dev.id) ?? [];
            const isRoot = sw.enabled && sw.rootDeviceId === sw.dev.id;
            // Compute role/state per active logical port
            const logicalRoleMap = new Map();
            for (const lp of sw.logicalPorts.values()) {
                if (!sw.enabled) {
                    logicalRoleMap.set(lp.logicalPort, { role: 'DP', state: 'forwarding', cost: lp.cost });
                    continue;
                }
                if (!isRoot && sw.rootPort === lp.logicalPort) {
                    logicalRoleMap.set(lp.logicalPort, { role: 'RP', state: 'forwarding', cost: lp.cost });
                }
                else {
                    const k = epKey(sw.dev.id, lp.logicalPort);
                    const segId = endpointToSegment.get(k);
                    if (segId && designatedBySegment.get(segId) === k) {
                        logicalRoleMap.set(lp.logicalPort, { role: 'DP', state: 'forwarding', cost: lp.cost });
                    }
                    else {
                        logicalRoleMap.set(lp.logicalPort, { role: 'BLK', state: 'blocking', cost: lp.cost });
                    }
                }
            }
            const ports = {};
            for (const iface of sw.dev.interfaces) {
                if (isLogicalInterface(iface))
                    continue;
                const conn = getLinkForPort(sw.dev.id, iface.id);
                const fallbackCost = stpPathCost(conn ? negotiated(conn.link).speedMbps : 1000, 1);
                if (iface.channelGroup !== undefined) {
                    const logName = `lag${iface.channelGroup}`;
                    const lag = devLags.find((g) => g.group === iface.channelGroup);
                    const lr = logicalRoleMap.get(logName);
                    if (lag && lag.status === 'up' && lag.activeMembers.includes(iface.id) && lr) {
                        ports[iface.id] = {
                            portId: iface.id,
                            role: lr.role,
                            state: lr.state,
                            cost: lr.cost,
                            logicalPort: logName,
                        };
                    }
                    else {
                        ports[iface.id] = {
                            portId: iface.id,
                            role: 'DIS',
                            state: 'disabled',
                            cost: fallbackCost,
                            logicalPort: logName,
                        };
                    }
                }
                else {
                    const lr = logicalRoleMap.get(iface.id);
                    if (lr) {
                        ports[iface.id] = {
                            portId: iface.id,
                            role: lr.role,
                            state: lr.state,
                            cost: lr.cost,
                            logicalPort: iface.id,
                        };
                    }
                    else {
                        ports[iface.id] = {
                            portId: iface.id,
                            role: 'DIS',
                            state: 'disabled',
                            cost: fallbackCost,
                            logicalPort: iface.id,
                        };
                    }
                }
            }
            finalStates.set(sw.dev.id, {
                enabled: sw.enabled,
                bridgeId: sw.bridgeId,
                priority: sw.priority,
                isRoot,
                rootBridgeId: sw.enabled ? sw.rootBridgeId : sw.bridgeId,
                rootDeviceId: sw.enabled ? sw.rootDeviceId : sw.dev.id,
                rootCost: sw.enabled ? sw.rootCost : 0,
                ...(sw.enabled && sw.rootPort ? { rootPort: sw.rootPort } : {}),
                ports,
            });
        }
        return finalStates;
    }
    function stpStatesEqual(a, b) {
        if (!a || !b)
            return a === b;
        if (a.enabled !== b.enabled ||
            a.bridgeId !== b.bridgeId ||
            a.priority !== b.priority ||
            a.isRoot !== b.isRoot ||
            a.rootBridgeId !== b.rootBridgeId ||
            a.rootDeviceId !== b.rootDeviceId ||
            a.rootCost !== b.rootCost ||
            a.rootPort !== b.rootPort) {
            return false;
        }
        const aKeys = Object.keys(a.ports);
        const bKeys = Object.keys(b.ports);
        if (aKeys.length !== bKeys.length)
            return false;
        for (const k of aKeys) {
            const pa = a.ports[k];
            const pb = b.ports[k];
            if (!pb || pa.role !== pb.role || pa.state !== pb.state || pa.cost !== pb.cost || pa.logicalPort !== pb.logicalPort) {
                return false;
            }
        }
        return true;
    }
    function cloneStpState(s) {
        const ports = {};
        for (const [k, v] of Object.entries(s.ports)) {
            ports[k] = { ...v };
        }
        return {
            enabled: s.enabled,
            bridgeId: s.bridgeId,
            priority: s.priority,
            isRoot: s.isRoot,
            rootBridgeId: s.rootBridgeId,
            rootDeviceId: s.rootDeviceId,
            rootCost: s.rootCost,
            ...(s.rootPort !== undefined ? { rootPort: s.rootPort } : {}),
            ports,
        };
    }
    /* ------------------------------------------------------------------------
     * Neutral-CLI features: VRRP, LLDP, BPDU Guard, Port Security
     * ------------------------------------------------------------------------ */
    function vrrpVirtualMac(group) {
        return `00:00:5e:00:01:${(group & 0xff).toString(16).padStart(2, '0')}`;
    }
    /** Active routers per group, split by broadcast domain: only routers that hear each other elect one master. */
    function vrrpSegments() {
        const byNet = new Map();
        for (const dev of topology.devices) {
            if (!isL3RouterDevice(dev) || !isDevicePowered(dev))
                continue;
            for (const cfg of dev.ext?.vrrp ?? []) {
                const iface = dev.interfaces.find((i) => i.name === cfg.iface || i.id === cfg.iface);
                if (!iface?.ip || !iface.mask || !isInterfaceOperational(dev, iface))
                    continue;
                if (!isInSubnet(cfg.vip, iface.ip, iface.mask))
                    continue;
                const net = `${cfg.group}|${networkAddress(iface.ip, iface.mask)}/${iface.mask}`;
                const list = byNet.get(net) ?? [];
                list.push({
                    key: `${dev.id}|${iface.id}|${cfg.group}`,
                    dev,
                    iface,
                    cfg,
                    priority: iface.ip === cfg.vip ? 255 : cfg.priority,
                });
                byNet.set(net, list);
            }
        }
        const segments = [];
        for (const list of byNet.values()) {
            const open = new Set(list);
            for (const first of list) {
                if (!open.delete(first))
                    continue;
                const segment = [first];
                for (const c of segment) {
                    const heard = new Set(discoverL2Neighbors(c.dev, c.iface).map((n) => `${n.device.id}|${n.iface.id}`));
                    for (const other of Array.from(open)) {
                        if (!heard.has(`${other.dev.id}|${other.iface.id}`))
                            continue;
                        open.delete(other);
                        segment.push(other);
                    }
                }
                segments.push(segment);
            }
        }
        return segments;
    }
    function vrrpBest(list) {
        return list.reduce((best, c) => c.priority > best.priority || (c.priority === best.priority && ipToInt(c.iface.ip) > ipToInt(best.iface.ip)) ? c : best);
    }
    /** Backups wait this long without Advertisements: 3 × 1 s plus Skew Time (RFC 9568 §6.1). */
    function vrrpMasterDownMs(priority) {
        return 3000 + Math.round(((256 - priority) / 256) * 1000);
    }
    /** Re-run the VRRP election; a new master announces itself with a gratuitous ARP. */
    function recomputeVrrp(emitEvents) {
        const segments = vrrpSegments();
        const active = new Set(segments.flat().map((c) => c.key));
        for (const store of [vrrpMasters, vrrpBackups, vrrpDownAt]) {
            for (const key of Array.from(store.keys()))
                if (!active.has(key))
                    store.delete(key);
        }
        for (const segment of segments) {
            const masters = segment.filter((c) => vrrpMasters.has(c.key));
            let next;
            if (masters.length > 0) {
                // A running master keeps its role on a tie; only a higher priority with preemption replaces it
                const current = vrrpBest(masters);
                const challengers = segment.filter((c) => c.priority > current.priority && (c.cfg.preempt || c.priority === 255));
                next = challengers.length ? vrrpBest(challengers) : current;
            }
            else if (segment.some((c) => vrrpBackups.has(c.key))) {
                const due = segment.filter((c) => (vrrpDownAt.get(c.key) ?? Infinity) <= timeMs);
                if (due.length)
                    next = vrrpBest(due);
            }
            else {
                next = vrrpBest(segment);
            }
            if (!next) {
                // Master gone: every backup waits for its Master Down Interval first
                for (const c of segment) {
                    vrrpBackups.add(c.key);
                    if (vrrpDownAt.has(c.key))
                        continue;
                    const dueMs = timeMs + vrrpMasterDownMs(c.priority);
                    vrrpDownAt.set(c.key, dueMs);
                    scheduleItem({ timeMs: dueMs, kind: 'vrrp-timer' });
                }
                continue;
            }
            const isNew = !vrrpMasters.has(next.key);
            for (const c of segment) {
                vrrpDownAt.delete(c.key);
                if (c === next) {
                    vrrpMasters.add(c.key);
                    vrrpBackups.delete(c.key);
                }
                else {
                    vrrpMasters.delete(c.key);
                    vrrpBackups.add(c.key);
                }
            }
            if (!isNew || !emitEvents)
                continue;
            logDevice(next.dev, 5, 'VRRP', `Gruppe ${next.cfg.group}: Master für ${next.cfg.vip}`);
            const vmac = vrrpVirtualMac(next.cfg.group);
            const garp = {
                id: nextPacketId(),
                ethType: 'ARP',
                srcMac: vmac,
                dstMac: BROADCAST_MAC,
                arp: { op: 'request', senderMac: vmac, senderIp: next.cfg.vip, targetMac: '00:00:00:00:00:00', targetIp: next.cfg.vip },
            };
            emitDecision(next.dev.id, 'forwarded', 'ARP', `VRRP: ${next.dev.name} wird Master`, `${next.dev.name} übernimmt VRRP-Gruppe ${next.cfg.group} (virtuelle IP ${next.cfg.vip}, Priorität ${next.priority}) und meldet die virtuelle MAC ${vmac} per Gratuitous ARP`, summarizeFrame(garp));
            transmitFrame(next.dev, next.iface, garp);
        }
    }
    /** VRRP groups this device currently serves as master (optionally only on one interface). */
    function vrrpMasteredOn(device, iface) {
        const out = [];
        for (const cfg of device.ext?.vrrp ?? []) {
            const ifc = device.interfaces.find((i) => i.name === cfg.iface || i.id === cfg.iface);
            if (!ifc || (iface && ifc.id !== iface.id))
                continue;
            if (vrrpMasters.has(`${device.id}|${ifc.id}|${cfg.group}`))
                out.push({ ...cfg, virtualMac: vrrpVirtualMac(cfg.group) });
        }
        return out;
    }
    function getVrrpStatus(deviceId) {
        const dev = getDeviceRef(deviceId);
        if (!dev)
            return [];
        const segments = vrrpSegments();
        return (dev.ext?.vrrp ?? []).map((cfg) => {
            const segment = segments.find((seg) => seg.some((c) => c.dev.id === dev.id && c.cfg.group === cfg.group));
            const own = segment?.find((c) => c.dev.id === dev.id);
            const master = segment?.find((c) => vrrpMasters.has(c.key));
            return {
                ...cfg,
                state: !own ? 'init' : master === own ? 'master' : 'backup',
                ...(master ? { masterDeviceId: master.dev.id, masterName: master.dev.name, masterIp: master.iface.ip } : {}),
                virtualMac: vrrpVirtualMac(cfg.group),
            };
        });
    }
    /* ---- Local syslog buffer ---- */
    function logDevice(dev, level, facility, text) {
        const list = deviceLogs.get(dev.id) ?? [];
        list.push({ timeMs, level, facility, text });
        if (list.length > 200)
            list.shift();
        deviceLogs.set(dev.id, list);
        const consoleLevel = dev.ext?.syslog?.consoleLevel;
        if (consoleLevel !== undefined && level <= consoleLevel) {
            emitCliOutput(dev.id, [`${facility} ${SYSLOG_LEVELS[level]}: ${text}`]);
        }
    }
    /** Compare every port with its last known state and log real up/down changes. */
    function logLinkChanges() {
        const seen = new Set();
        for (const dev of topology.devices) {
            if (!isDevicePowered(dev))
                continue;
            for (const iface of dev.interfaces) {
                if (isLogicalInterface(iface) || iface.media === 'console')
                    continue;
                const key = `${dev.id}|${iface.id}`;
                seen.add(key);
                const up = isInterfaceOperational(dev, iface);
                const before = linkStates.get(key);
                linkStates.set(key, up);
                if (up && !before)
                    logDevice(dev, 5, 'LINK', `${iface.name} up`);
                else if (!up && before)
                    logDevice(dev, 3, 'LINK', `${iface.name} down`);
            }
        }
        for (const key of Array.from(linkStates.keys()))
            if (!seen.has(key))
                linkStates.delete(key);
    }
    /* ---- NTP: a server counts only when it exists and a path leads there ---- */
    function pathEndsAt(from, ip) {
        let dev = from;
        for (let hop = 0; hop < 32; hop++) {
            if (dev.interfaces.some((i) => i.ip === ip && isInterfaceOperational(dev, i)))
                return dev;
            if (dev !== from && !isL3RouterDevice(dev))
                return null;
            const route = lookupRoute(dev, ip);
            const next = route && discoverL2Neighbors(dev, route.outIface).find((n) => n.iface.ip === route.nextHopIp);
            if (!next)
                return null;
            dev = next.device;
        }
        return null;
    }
    /** Stratum a device offers to others; undefined = it serves no time. */
    function ntpStratum(dev, visited = []) {
        if (dev.type === 'server' || dev.type === 'cloud')
            return 1;
        if (visited.includes(dev.id))
            return undefined;
        const levels = ntpSources(dev, [...visited, dev.id]).flatMap((s) => (s.stratum !== undefined ? [s.stratum] : []));
        return levels.length ? Math.min(...levels) + 1 : undefined;
    }
    function ntpSources(dev, visited = [dev.id]) {
        return (dev.ext?.ntpServers ?? []).map((ip) => {
            const server = pathEndsAt(dev, ip);
            const stratum = server && server !== dev ? ntpStratum(server, visited) : undefined;
            return { ip, reachable: server !== null, ...(stratum !== undefined ? { stratum } : {}) };
        });
    }
    /* ---- DHCP snooping and ARP inspection on switch ingress ---- */
    /** VLAN of a frame arriving on a switch port, or null if the port would drop it anyway. */
    function ingressVlan(iface, frame) {
        if (getSwitchportMode(iface) === 'access')
            return frame.tagged === true ? null : getAccessVlan(iface);
        const vlan = frame.tagged === true && frame.vlanId !== undefined ? frame.vlanId : getNativeVlan(iface);
        return isVlanAllowedOnPort(iface, vlan) ? vlan : null;
    }
    function getSnoopBindings(deviceId) {
        const map = snoopBindings.get(deviceId);
        if (!map)
            return [];
        for (const [mac, b] of map)
            if (timeMs >= b.expiresAtMs)
                map.delete(mac);
        return Array.from(map.values());
    }
    /** Port security, DHCP snooping and ARP inspection: true = the switch may process the frame. */
    function passesPortProtection(dev, iface, frame) {
        if (!isSwitchDevice(dev) || iface.ip || iface.ipv6 || iface.raPrefix)
            return true;
        const summary = summarizeFrame(frame);
        if (!checkPortSecurity(dev, iface, frame, summary))
            return false;
        const vlan = ingressVlan(iface, frame);
        if (vlan === null)
            return true;
        const dhcp = frame.ipv4?.dhcp;
        const snooping = dev.ext?.dhcpSnooping;
        if (dhcp && snooping?.enabled && snooping.vlans.includes(vlan)) {
            const mac = dhcp.clientMac.toLowerCase();
            const pendingKey = `${dev.id}|${mac}`;
            const fromServer = dhcp.msgType === 'offer' || dhcp.msgType === 'ack';
            if (!iface.ext?.dhcpSnoopingTrust) {
                if (fromServer) {
                    logDevice(dev, 4, 'SNOOPING', `DHCP ${dhcp.msgType} an ${iface.name} verworfen (nicht trusted)`);
                    emitDecision(dev.id, 'dropped', 'DHCP', `DHCP Snooping: ${dhcp.msgType} verworfen`, `${dev.name}:${iface.name} ist nicht vertraut (untrusted). Antworten eines DHCP-Servers sind dort in VLAN ${vlan} nicht erlaubt — Frame verworfen`, summary);
                    return false;
                }
                snoopPending.set(pendingKey, iface.id);
            }
            else if (dhcp.msgType === 'ack' && dhcp.offeredIp && snoopPending.has(pendingKey)) {
                const map = snoopBindings.get(dev.id) ?? new Map();
                map.set(mac, {
                    mac,
                    ip: dhcp.offeredIp,
                    vlan,
                    ifaceId: snoopPending.get(pendingKey),
                    expiresAtMs: timeMs + (dhcp.leaseTimeSec ?? 3600) * 1000,
                });
                snoopBindings.set(dev.id, map);
                snoopPending.delete(pendingKey);
            }
        }
        const inspection = dev.ext?.arpInspection;
        if (frame.arp && inspection?.vlans.includes(vlan) && !iface.ext?.arpInspectionTrust) {
            const { senderIp } = frame.arp;
            const senderMac = frame.arp.senderMac.toLowerCase();
            const known = inspection.static.some((e) => e.ip === senderIp && e.mac.toLowerCase() === senderMac && (e.vlan ?? vlan) === vlan) ||
                getSnoopBindings(dev.id).some((b) => b.ip === senderIp && b.mac === senderMac && b.vlan === vlan && b.ifaceId === iface.id);
            if (!known) {
                logDevice(dev, 4, 'ARP', `ARP an ${iface.name} verworfen: ${senderIp} gehört nicht zu ${senderMac}`);
                emitDecision(dev.id, 'dropped', 'ARP', `ARP Inspection: ${senderIp} verworfen`, `${dev.name}:${iface.name} meldet per ARP ${senderIp} = ${senderMac}. Dieses Paar steht für VLAN ${vlan} weder in der Snooping-Tabelle noch als statischer Eintrag — Frame verworfen`, summary);
                return false;
            }
        }
        return true;
    }
    function lldpCapable(dev) {
        return dev.type === 'switch' || dev.type === 'l3switch' || dev.type === 'router' || dev.type === 'ap';
    }
    function lldpCapabilities(dev) {
        if (dev.type === 'switch')
            return 'Bridge';
        if (dev.type === 'l3switch')
            return 'Bridge, Router';
        if (dev.type === 'ap')
            return 'WLAN-AP';
        return 'Router';
    }
    /** LLDP neighbor table: built from what the peers announce (TTL 120 s). */
    function getLldpNeighbors(deviceId) {
        const dev = getDeviceRef(deviceId);
        if (!dev || !lldpCapable(dev) || !isDevicePowered(dev) || dev.ext?.lldpEnabled === false)
            return [];
        const out = [];
        for (const iface of dev.interfaces) {
            if (isLogicalInterface(iface) || !iface.up || iface.ext?.lldpRx === false)
                continue;
            const conn = getLinkForPort(dev.id, iface.id);
            if (!conn || !isDataLinkUp(conn.link))
                continue;
            const peer = getDeviceRef(conn.peerDeviceId);
            const peerIf = peer ? getInterfaceRef(peer, conn.peerIfaceId) : undefined;
            if (!peer || !peerIf || !peerIf.up || !isDevicePowered(peer) || !lldpCapable(peer))
                continue;
            if (peer.ext?.lldpEnabled === false || peerIf.ext?.lldpTx === false)
                continue;
            const mgmt = peer.interfaces.find((i) => i.ip && i.up)?.ip;
            out.push({
                localIface: iface.name,
                neighborName: peer.name,
                neighborPort: peerIf.name,
                capabilities: lldpCapabilities(peer),
                ttlSec: 120,
                ...(mgmt ? { managementIp: mgmt } : {}),
            });
        }
        return out;
    }
    /** Lock a port like a protection feature would ("gesperrt" until set … up). */
    function lockPort(dev, iface, reason, detail) {
        iface.up = false;
        iface.ext = { ...(iface.ext ?? {}), blocked: reason };
        emitDecision(dev.id, 'dropped', reason === 'bpdu-guard' ? 'STP' : 'ETH', `${iface.name} gesperrt (${reason === 'bpdu-guard' ? 'BPDU Guard' : 'Port Security'})`, detail, {
            id: nextPacketId(),
            ethType: 'ARP',
            protocol: reason === 'bpdu-guard' ? 'STP' : 'ETH',
            srcMac: iface.mac,
            dstMac: reason === 'bpdu-guard' ? '01:80:c2:00:00:00' : iface.mac,
            label: `${iface.name} gesperrt`,
        });
        logDevice(dev, 3, reason === 'bpdu-guard' ? 'STP' : 'SECURITY', `${iface.name} gesperrt`);
        emitCliOutput(dev.id, [`%${reason === 'bpdu-guard' ? 'BPDU-GUARD' : 'PORT-SECURITY'}: ${iface.name} gesperrt. Freigabe mit "set interface ${iface.name} up".`]);
    }
    /** BPDU Guard: a guarded port that hears another STP switch is locked. */
    function applyBpduGuard() {
        let changed = false;
        for (const dev of topology.devices) {
            if (!isSwitchDevice(dev) || !isDevicePowered(dev))
                continue;
            for (const iface of dev.interfaces) {
                if (!iface.ext?.bpduGuard || !iface.up || isLogicalInterface(iface))
                    continue;
                const conn = getLinkForPort(dev.id, iface.id);
                if (!conn || !isDataLinkUp(conn.link))
                    continue;
                const peer = getDeviceRef(conn.peerDeviceId);
                const peerIf = peer ? getInterfaceRef(peer, conn.peerIfaceId) : undefined;
                if (!peer || !peerIf || !peerIf.up || !isDevicePowered(peer) || !isStpEnabled(peer))
                    continue;
                lockPort(dev, iface, 'bpdu-guard', `BPDU Guard auf ${dev.name}:${iface.name}: Dort sollte nur ein Endgerät hängen, es kam aber eine BPDU von ${peer.name}. Port gesperrt.`);
                changed = true;
            }
        }
        return changed;
    }
    /** Port security on switch ingress: true = frame may pass. */
    function checkPortSecurity(dev, iface, frame, summary) {
        const ps = iface.ext?.portSecurity;
        if (!ps?.enabled)
            return true;
        const mac = frame.srcMac.toLowerCase();
        const key = `${dev.id}|${iface.id}`;
        const dyn = portSecurityDynamic.get(key) ?? new Set();
        portSecurityDynamic.set(key, dyn);
        if (ps.macs.includes(mac) || dyn.has(mac))
            return true;
        if (ps.macs.length + dyn.size < ps.max) {
            if (ps.sticky)
                ps.macs.push(mac);
            else
                dyn.add(mac);
            emitDecision(dev.id, 'forwarded', 'ETH', `Port Security: ${mac} gelernt`, `${dev.name}:${iface.name} lernt ${mac} als sichere Adresse${ps.sticky ? ' (sticky, bleibt in der Konfiguration)' : ''}`, summary);
            return true;
        }
        ps.violations = (ps.violations ?? 0) + 1;
        if (ps.violation === 'restrict')
            logDevice(dev, 4, 'SECURITY', `${iface.name}: ${mac} verworfen (Port Security)`);
        if (ps.violation === 'shutdown') {
            lockPort(dev, iface, 'port-security', `Port Security auf ${dev.name}:${iface.name}: unbekannte MAC ${mac}, erlaubt sind ${ps.max}. Port gesperrt.`);
            recomputeL2Topology(true);
            emit({ kind: 'state:change', reason: `Port Security sperrt ${dev.name}:${iface.name}` });
        }
        else {
            emitDecision(dev.id, 'dropped', 'ETH', `Port Security: ${mac} verworfen`, ps.violation === 'restrict'
                ? `Port Security (restrict) auf ${dev.name}:${iface.name}: Frame von ${mac} verworfen, Verstoß gezählt (${ps.violations}) und gemeldet`
                : `Port Security (protect) auf ${dev.name}:${iface.name}: Frame von ${mac} still verworfen`, summary);
        }
        return false;
    }
    function recomputeL2Topology(emitEvents, forceEmitOnLoad = false) {
        applyBpduGuard();
        const prevStp = new Map();
        for (const [k, v] of stpStates.entries()) {
            prevStp.set(k, v);
        }
        const nextLags = computeAllLagGroups();
        lagGroupMap.clear();
        for (const [k, v] of nextLags.entries()) {
            lagGroupMap.set(k, v);
        }
        const nextStp = computeAllStpStates(nextLags);
        stpStates.clear();
        for (const [k, v] of nextStp.entries()) {
            stpStates.set(k, v);
        }
        const changedSwitchIds = new Set();
        const affectedRoots = new Map(); // rootDeviceId -> rootBridgeId
        for (const [devId, nextState] of nextStp.entries()) {
            const prevState = prevStp.get(devId);
            if (!stpStatesEqual(prevState, nextState)) {
                changedSwitchIds.add(devId);
                if (nextState.enabled) {
                    affectedRoots.set(nextState.rootDeviceId, nextState.rootBridgeId);
                }
            }
            else if (forceEmitOnLoad && nextState.enabled) {
                affectedRoots.set(nextState.rootDeviceId, nextState.rootBridgeId);
            }
        }
        // Flush MAC tables on switches in affected STP domains (TCN behavior)
        if (changedSwitchIds.size > 0) {
            for (const [devId, st] of nextStp.entries()) {
                if (changedSwitchIds.has(devId) || affectedRoots.has(st.rootDeviceId)) {
                    macTables.get(devId)?.clear();
                }
            }
        }
        if (emitEvents && affectedRoots.size > 0) {
            const sortedRoots = Array.from(affectedRoots.entries()).sort((a, b) => a[0].localeCompare(b[0]));
            for (const [rootDeviceId, rootBridgeId] of sortedRoots) {
                emit({
                    kind: 'stp:converge',
                    rootDeviceId,
                    rootBridgeId,
                });
            }
        }
        ensureIpv6LinkLocals();
        logLinkChanges();
        recomputeOspf(emitEvents, forceEmitOnLoad);
        recomputeVrrp(emitEvents);
    }
    function isSwitchPortForwarding(dev, iface) {
        if (!iface.up || isLogicalInterface(iface))
            return false;
        const conn = getLinkForPort(dev.id, iface.id);
        if (!conn || !isDataLinkUp(conn.link))
            return false;
        if (isSwitchDevice(dev)) {
            if (iface.channelGroup !== undefined) {
                const lag = findLagForIface(dev.id, iface);
                if (!lag || lag.status !== 'up' || !lag.activeMembers.includes(iface.id)) {
                    return false;
                }
            }
            const stp = stpStates.get(dev.id);
            if (stp && stp.enabled) {
                const sp = stp.ports[iface.id];
                if (!sp || sp.state !== 'forwarding')
                    return false;
            }
        }
        return true;
    }
    function discoverL2Neighbors(startDev, startIface) {
        const visited = new Set();
        const results = new Map();
        const bfs = [];
        const pushLinkHop = (fromDevId, physIf, vlanId, tagged, curMinSpeed) => {
            if (!physIf.up)
                return;
            const conn = getLinkForPort(fromDevId, physIf.id);
            if (!conn || !isDataLinkUp(conn.link))
                return;
            const peerDev = getDeviceRef(conn.peerDeviceId);
            const peerIf = peerDev ? getInterfaceRef(peerDev, conn.peerIfaceId) : undefined;
            if (!peerDev || !peerIf || !peerIf.up)
                return;
            const speed = Math.min(curMinSpeed, negotiated(conn.link).speedMbps);
            const key = `${peerDev.id}|${peerIf.id}|${tagged ? vlanId ?? 0 : -1}`;
            if (visited.has(key))
                return;
            visited.add(key);
            bfs.push({
                deviceId: peerDev.id,
                ifaceId: peerIf.id,
                vlanId,
                tagged,
                minSpeedMbps: speed,
            });
        };
        if (!startIface.up)
            return [];
        if (startIface.parentId) {
            const parentIf = getInterfaceRef(startDev, startIface.parentId);
            if (!parentIf || !parentIf.up)
                return [];
            pushLinkHop(startDev.id, parentIf, startIface.vlanId, true, Infinity);
        }
        else if (startIface.isSvi && startIface.vlanId !== undefined) {
            // Inject into switchports carrying this SVI's VLAN
            for (const swIf of startDev.interfaces) {
                if (isLogicalInterface(swIf) || swIf.ip || swIf.ipv6 || swIf.raPrefix)
                    continue;
                if (!isSwitchPortForwarding(startDev, swIf))
                    continue;
                const mode = getSwitchportMode(swIf);
                if (mode === 'access') {
                    if (getAccessVlan(swIf) !== startIface.vlanId)
                        continue;
                    pushLinkHop(startDev.id, swIf, undefined, false, Infinity);
                }
                else {
                    if (!isVlanAllowedOnPort(swIf, startIface.vlanId))
                        continue;
                    const isTagged = startIface.vlanId !== getNativeVlan(swIf);
                    pushLinkHop(startDev.id, swIf, startIface.vlanId, isTagged, Infinity);
                }
            }
        }
        else {
            pushLinkHop(startDev.id, startIface, undefined, false, Infinity);
        }
        while (bfs.length > 0) {
            const node = bfs.shift();
            const dev = getDeviceRef(node.deviceId);
            const inIf = dev ? getInterfaceRef(dev, node.ifaceId) : undefined;
            if (!dev || !inIf || !inIf.up)
                continue;
            if (dev.type === 'hub') {
                for (const outIf of dev.interfaces) {
                    if (outIf.id === inIf.id || !outIf.up)
                        continue;
                    pushLinkHop(dev.id, outIf, node.vlanId, node.tagged, node.minSpeedMbps);
                }
                continue;
            }
            if (dev.type === 'switch' || dev.type === 'ap' || (dev.type === 'l3switch' && !inIf.ip && !inIf.ipv6 && !inIf.raPrefix)) {
                const managed = isSwitchDevice(dev);
                if (managed && !isSwitchPortForwarding(dev, inIf))
                    continue;
                let frameVlan = 1;
                if (managed) {
                    const inMode = getSwitchportMode(inIf);
                    if (inMode === 'access') {
                        if (node.tagged)
                            continue;
                        frameVlan = getAccessVlan(inIf);
                    }
                    else {
                        if (node.tagged && node.vlanId !== undefined) {
                            if (!isVlanAllowedOnPort(inIf, node.vlanId))
                                continue;
                            frameVlan = node.vlanId;
                        }
                        else {
                            const natVlan = getNativeVlan(inIf);
                            if (!isVlanAllowedOnPort(inIf, natVlan))
                                continue;
                            frameVlan = natVlan;
                        }
                    }
                }
                // If an (L3 or managed L2) switch has an UP SVI for frameVlan, record it as a reachable L3 neighbor!
                if (dev.type === 'l3switch' || dev.type === 'switch') {
                    const svi = dev.interfaces.find((i) => i.isSvi && i.up && i.vlanId === frameVlan);
                    if (svi && !(dev.id === startDev.id && svi.id === startIface.id)) {
                        const rk = `${dev.id}|${svi.id}`;
                        const prev = results.get(rk);
                        const effSpeed = Number.isFinite(node.minSpeedMbps) ? node.minSpeedMbps : 1000;
                        if (!prev || effSpeed > prev.minSpeedMbps) {
                            results.set(rk, { device: dev, iface: svi, minSpeedMbps: effSpeed });
                        }
                    }
                }
                const inLogical = managed ? getLogicalPortId(dev.id, inIf) : inIf.id;
                for (const outIf of dev.interfaces) {
                    if (isLogicalInterface(outIf))
                        continue;
                    if (dev.type === 'l3switch' && (outIf.ip || outIf.ipv6 || outIf.raPrefix))
                        continue;
                    const outLogical = managed ? getLogicalPortId(dev.id, outIf) : outIf.id;
                    if (outLogical === inLogical)
                        continue;
                    if (managed && !isSwitchPortForwarding(dev, outIf))
                        continue;
                    if (!managed && !outIf.up)
                        continue;
                    if (managed) {
                        const outMode = getSwitchportMode(outIf);
                        if (outMode === 'access') {
                            if (getAccessVlan(outIf) !== frameVlan)
                                continue;
                            pushLinkHop(dev.id, outIf, undefined, false, node.minSpeedMbps);
                        }
                        else {
                            if (!isVlanAllowedOnPort(outIf, frameVlan))
                                continue;
                            const outTagged = frameVlan !== getNativeVlan(outIf);
                            pushLinkHop(dev.id, outIf, frameVlan, outTagged, node.minSpeedMbps);
                        }
                    }
                    else {
                        pushLinkHop(dev.id, outIf, node.vlanId, node.tagged, node.minSpeedMbps);
                    }
                }
                continue;
            }
            // L3 endpoint (router, firewall, pc, server, routed port on l3switch)
            let targetIf = inIf;
            if (node.tagged && node.vlanId !== undefined) {
                targetIf = dev.interfaces.find((i) => i.parentId === inIf.id && i.vlanId === node.vlanId && i.up);
            }
            if (!targetIf || !targetIf.up)
                continue;
            if (dev.id === startDev.id && targetIf.id === startIface.id)
                continue;
            const rk = `${dev.id}|${targetIf.id}`;
            const prev = results.get(rk);
            const effSpeed = Number.isFinite(node.minSpeedMbps) ? node.minSpeedMbps : 1000;
            if (!prev || effSpeed > prev.minSpeedMbps) {
                results.set(rk, { device: dev, iface: targetIf, minSpeedMbps: effSpeed });
            }
        }
        return Array.from(results.values());
    }
    function getOspfRouterId(dev) {
        if (dev.ospf?.routerId && isValidIpv4(dev.ospf.routerId)) {
            return dev.ospf.routerId;
        }
        let bestIp = '';
        let bestInt = -1;
        for (const iface of dev.interfaces) {
            if (iface.up && iface.ip && isValidIpv4(iface.ip)) {
                const v = ipToInt(iface.ip);
                if (v > bestInt) {
                    bestInt = v;
                    bestIp = iface.ip;
                }
            }
        }
        return bestIp || '0.0.0.1';
    }
    function getOspfInterfaceArea(dev, iface) {
        if (!dev.ospf || !dev.ospf.enabled)
            return null;
        if (!iface.up || !iface.ip || !iface.mask)
            return null;
        if (!isValidIpv4(iface.ip) || !isValidMask(iface.mask))
            return null;
        if (!isInterfaceOperational(dev, iface))
            return null;
        for (const net of dev.ospf.networks) {
            if (isInSubnet(iface.ip, net.network, net.mask)) {
                return net.area;
            }
        }
        return null;
    }
    function ospfLinkCost(speedMbps, refMbps = 1000) {
        return Math.max(1, Math.floor(refMbps / Math.max(1, speedMbps)));
    }
    function getInterfaceSpeedMbps(dev, iface) {
        if (iface.parentId) {
            const conn = getLinkForPort(dev.id, iface.parentId);
            return conn ? negotiated(conn.link).speedMbps : 1000;
        }
        if (iface.isSvi)
            return 1000;
        const conn = getLinkForPort(dev.id, iface.id);
        return conn ? negotiated(conn.link).speedMbps : 1000;
    }
    function recomputeOspf(emitEvents, forceEmitOnLoad = false) {
        const ospfDevs = topology.devices.filter((d) => isL3RouterDevice(d) && isDevicePowered(d) && d.ospf?.enabled === true);
        const nextNeighbors = new Map();
        const nextRoutes = new Map();
        const nextRoutes6 = new Map();
        if (ospfDevs.length === 0) {
            const changed = lastOspfSnapshot !== '';
            ospfNeighborsMap.clear();
            ospfRoutesMap.clear();
            ospfRoutes6Map.clear();
            lastOspfSnapshot = '';
            if (emitEvents && changed) {
                emit({ kind: 'ospf:converge', routerCount: 0 });
            }
            return;
        }
        const routerIdByDev = new Map();
        for (const dev of ospfDevs) {
            routerIdByDev.set(dev.id, getOspfRouterId(dev));
        }
        const adj = new Map();
        const dupRidNotes = [];
        for (const dev of ospfDevs) {
            const edges = [];
            const neighList = [];
            const seenKey = new Set();
            for (const iface of dev.interfaces) {
                const areaA = getOspfInterfaceArea(dev, iface);
                if (areaA === null || !iface.ip || !iface.mask)
                    continue;
                const netA = networkAddress(iface.ip, iface.mask);
                // Passive interface: the network is still advertised, but no Hellos and no neighbors
                if (iface.ext?.ospfPassive)
                    continue;
                const l2Peers = discoverL2Neighbors(dev, iface);
                for (const peer of l2Peers) {
                    if (!isL3RouterDevice(peer.device) || !peer.device.ospf?.enabled)
                        continue;
                    if (peer.iface.ext?.ospfPassive)
                        continue;
                    const areaB = getOspfInterfaceArea(peer.device, peer.iface);
                    if (areaB === null || areaB !== areaA)
                        continue;
                    if (!peer.iface.ip || !peer.iface.mask)
                        continue;
                    if (peer.iface.mask !== iface.mask ||
                        networkAddress(peer.iface.ip, peer.iface.mask) !== netA) {
                        continue;
                    }
                    const key = `${peer.device.id}|${iface.id}|${peer.iface.ip}`;
                    if (seenKey.has(key))
                        continue;
                    seenKey.add(key);
                    const cost = ospfLinkCost(peer.minSpeedMbps, dev.ext?.ospfRefBwMbps);
                    const peerRid = routerIdByDev.get(peer.device.id) ?? getOspfRouterId(peer.device);
                    if (peerRid === routerIdByDev.get(dev.id)) {
                        // Duplicate router ID: real OSPF refuses the adjacency
                        dupRidNotes.push(`OSPF: ${dev.name} und ${peer.device.name} haben dieselbe Router-ID ${peerRid} — keine Nachbarschaft auf ${iface.name}`);
                        continue;
                    }
                    const peerIp6Parsed = peer.iface.ipv6 ? parseIpv6Cidr(peer.iface.ipv6) : null;
                    const peerIp6 = peerIp6Parsed?.ip ?? getInterfaceLinkLocal(peer.device, peer.iface);
                    edges.push({
                        toDeviceId: peer.device.id,
                        toRouterId: peerRid,
                        toIp: peer.iface.ip,
                        ...(peerIp6 ? { toIp6: peerIp6 } : {}),
                        outIfaceId: iface.id,
                        outIfaceName: iface.name,
                        area: areaA,
                        cost,
                    });
                    neighList.push({
                        routerId: peerRid,
                        ip: peer.iface.ip,
                        iface: iface.name,
                        area: areaA,
                        state: 'FULL',
                        cost,
                    });
                }
            }
            neighList.sort((a, b) => a.routerId.localeCompare(b.routerId) || a.ip.localeCompare(b.ip));
            edges.sort((a, b) => a.cost - b.cost ||
                a.toRouterId.localeCompare(b.toRouterId) ||
                a.toDeviceId.localeCompare(b.toDeviceId));
            adj.set(dev.id, edges);
            nextNeighbors.set(dev.id, neighList);
        }
        // Collect advertised IPv4 & IPv6 stub subnets per OSPF router
        const advertisedV4 = new Map();
        const advertisedV6 = new Map();
        for (const dev of ospfDevs) {
            const v4List = [];
            const v6List = [];
            for (const iface of dev.interfaces) {
                const area = getOspfInterfaceArea(dev, iface);
                if (area === null || !iface.ip || !iface.mask)
                    continue;
                const stubCost = ospfLinkCost(getInterfaceSpeedMbps(dev, iface), dev.ext?.ospfRefBwMbps);
                v4List.push({
                    dst: networkAddress(iface.ip, iface.mask),
                    mask: iface.mask,
                    prefix: maskToPrefix(iface.mask),
                    stubCost,
                    area,
                });
                if (iface.ipv6) {
                    const p6 = parseIpv6Cidr(iface.ipv6);
                    if (p6 && p6.prefix > 0) {
                        v6List.push({
                            dst: `${p6.network}/${p6.prefix}`,
                            prefix: p6.prefix,
                            stubCost,
                            area,
                        });
                    }
                }
            }
            advertisedV4.set(dev.id, v4List);
            advertisedV6.set(dev.id, v6List);
        }
        const areasOf = (dev) => {
            const areas = new Set();
            for (const iface of dev.interfaces) {
                const area = getOspfInterfaceArea(dev, iface);
                if (area !== null)
                    areas.add(area);
            }
            return areas;
        };
        const areasByDev = new Map(ospfDevs.map((d) => [d.id, areasOf(d)]));
        // Deterministic Dijkstra SPF from each OSPF router. Areas meet only in the backbone:
        // a path may leave its own area into area 0 and area 0 into the target area, nothing else.
        // Node key: "<device>|<area>|<stage>", stage 0 = own area, 1 = backbone via an ABR, 2 = target area.
        for (const root of ospfDevs) {
            const best = new Map();
            const settled = new Set();
            const relax = (st) => {
                const key = `${st.devId}|${st.area}|${st.stage}`;
                if (settled.has(key))
                    return;
                const prev = best.get(key);
                if (!prev || st.dist < prev.dist || (st.dist === prev.dist && st.firstHopIp < prev.firstHopIp))
                    best.set(key, st);
            };
            const rootAreas = areasByDev.get(root.id);
            for (const area of rootAreas) {
                relax({ devId: root.id, area, stage: 0, dist: 0, firstHopIp: '', outIfaceId: '', outIfaceName: '' });
            }
            while (true) {
                let pickKey = null;
                let pickDist = Infinity;
                for (const [key, st] of best.entries()) {
                    if (settled.has(key))
                        continue;
                    if (st.dist < pickDist || (st.dist === pickDist && pickKey !== null && key < pickKey)) {
                        pickKey = key;
                        pickDist = st.dist;
                    }
                }
                if (pickKey === null)
                    break;
                settled.add(pickKey);
                const cur = best.get(pickKey);
                for (const edge of adj.get(cur.devId) ?? []) {
                    if (edge.area !== cur.area)
                        continue;
                    const first = cur.devId === root.id;
                    relax({
                        devId: edge.toDeviceId,
                        area: cur.area,
                        stage: cur.stage,
                        dist: cur.dist + edge.cost,
                        firstHopIp: first ? edge.toIp : cur.firstHopIp,
                        firstHopIp6: first ? edge.toIp6 : cur.firstHopIp6,
                        outIfaceId: first ? edge.outIfaceId : cur.outIfaceId,
                        outIfaceName: first ? edge.outIfaceName : cur.outIfaceName,
                    });
                }
                if (cur.devId === root.id)
                    continue;
                const here = areasByDev.get(cur.devId);
                // Area border router into the backbone (a router with its own area-0 link uses that one)
                if (cur.stage === 0 && cur.area !== 0 && here.has(0) && !rootAreas.has(0))
                    relax({ ...cur, area: 0, stage: 1 });
                // Area border router out of the backbone
                if (cur.area === 0)
                    for (const area of here)
                        if (area !== 0)
                            relax({ ...cur, area, stage: 2 });
            }
            // Connected subnets on root (do not install OSPF routes for own connected subnets)
            const rootConnectedV4 = new Set();
            const rootConnectedV6 = new Set();
            for (const iface of root.interfaces) {
                if (iface.up && iface.ip && iface.mask && isValidIpv4(iface.ip) && isValidMask(iface.mask)) {
                    rootConnectedV4.add(`${networkAddress(iface.ip, iface.mask)}/${maskToPrefix(iface.mask)}`);
                }
                if (iface.up && iface.ipv6) {
                    const p6 = parseIpv6Cidr(iface.ipv6);
                    if (p6)
                        rootConnectedV6.add(`${p6.network}/${p6.prefix}`);
                }
            }
            const bestV4ByPrefix = new Map();
            const bestV6ByPrefix = new Map();
            // Intra-area routes beat inter-area routes, whatever the cost
            const interV4 = new Map();
            const interV6 = new Map();
            const betterThan = (inter, cost, hop, oldInter, old) => inter !== oldInter ? !inter : cost < old.metric || (cost === old.metric && hop < (old.nextHop ?? ''));
            for (const spf of best.values()) {
                const devId = spf.devId;
                const inter = spf.stage !== 0;
                if (devId === root.id || !spf.firstHopIp)
                    continue;
                for (const sub of advertisedV4.get(devId) ?? []) {
                    if (sub.area !== spf.area)
                        continue;
                    const key = `${sub.dst}/${sub.prefix}`;
                    if (rootConnectedV4.has(key))
                        continue;
                    const totalCost = spf.dist + sub.stubCost;
                    const existing = bestV4ByPrefix.get(key);
                    if (!existing || betterThan(inter, totalCost, spf.firstHopIp, interV4.get(key), existing)) {
                        interV4.set(key, inter);
                        bestV4ByPrefix.set(key, {
                            dst: sub.dst,
                            mask: sub.mask,
                            prefix: sub.prefix,
                            nextHop: spf.firstHopIp,
                            ifaceId: spf.outIfaceId,
                            ifaceName: spf.outIfaceName,
                            type: 'ospf',
                            source: 'ospf',
                            ad: 110,
                            metric: totalCost,
                        });
                    }
                }
                if (spf.firstHopIp6) {
                    for (const sub6 of advertisedV6.get(devId) ?? []) {
                        if (sub6.area !== spf.area)
                            continue;
                        if (rootConnectedV6.has(sub6.dst))
                            continue;
                        const totalCost = spf.dist + sub6.stubCost;
                        const existing = bestV6ByPrefix.get(sub6.dst);
                        if (!existing || betterThan(inter, totalCost, spf.firstHopIp6, interV6.get(sub6.dst), existing)) {
                            interV6.set(sub6.dst, inter);
                            bestV6ByPrefix.set(sub6.dst, {
                                dst: sub6.dst,
                                prefix: sub6.prefix,
                                nextHop: spf.firstHopIp6,
                                ifaceId: spf.outIfaceId,
                                ifaceName: spf.outIfaceName,
                                type: 'ospf',
                                metric: totalCost,
                            });
                        }
                    }
                }
            }
            nextRoutes.set(root.id, Array.from(bestV4ByPrefix.values()));
            nextRoutes6.set(root.id, Array.from(bestV6ByPrefix.values()));
        }
        // Build deterministic snapshot to detect changes
        const snapParts = [];
        for (const dev of ospfDevs.slice().sort((a, b) => a.id.localeCompare(b.id))) {
            const ns = (nextNeighbors.get(dev.id) ?? []).map((n) => `${n.routerId}@${n.ip}:${n.cost}`).join(',');
            const rs = (nextRoutes.get(dev.id) ?? [])
                .map((r) => `${r.dst}/${r.prefix}>${r.nextHop}:${r.metric}`)
                .sort()
                .join(',');
            snapParts.push(`${dev.id}[${ns}][${rs}]`);
        }
        const nextSnapshot = snapParts.join('|');
        const changed = nextSnapshot !== lastOspfSnapshot;
        lastOspfSnapshot = nextSnapshot;
        for (const dev of ospfDevs) {
            const before = new Set((ospfNeighborsMap.get(dev.id) ?? []).map((n) => `${n.routerId} auf ${n.iface}`));
            const after = new Set((nextNeighbors.get(dev.id) ?? []).map((n) => `${n.routerId} auf ${n.iface}`));
            for (const n of after)
                if (!before.has(n))
                    logDevice(dev, 5, 'OSPF', `Nachbar ${n}: FULL`);
            for (const n of before)
                if (!after.has(n))
                    logDevice(dev, 5, 'OSPF', `Nachbar ${n}: Down`);
        }
        ospfNeighborsMap.clear();
        for (const [k, v] of nextNeighbors.entries())
            ospfNeighborsMap.set(k, v);
        ospfRoutesMap.clear();
        for (const [k, v] of nextRoutes.entries())
            ospfRoutesMap.set(k, v);
        ospfRoutes6Map.clear();
        for (const [k, v] of nextRoutes6.entries())
            ospfRoutes6Map.set(k, v);
        if (emitEvents && (changed || forceEmitOnLoad)) {
            for (const reason of dupRidNotes)
                emit({ kind: 'state:change', reason });
            emit({ kind: 'ospf:converge', routerCount: ospfDevs.length });
        }
    }
    /* ------------------------------------------------------------------------
     * Routing Tables (IPv4 + IPv6) & Longest Prefix Match
     * ------------------------------------------------------------------------ */
    function computeRoutes(device) {
        const routes = [];
        // Connected routes only from operational interfaces (admin up AND link up)
        for (const iface of device.interfaces) {
            if (!iface.ip || !iface.mask || !isInterfaceOperational(device, iface))
                continue;
            if (!isValidIpv4(iface.ip) || !isValidMask(iface.mask))
                continue;
            const prefix = maskToPrefix(iface.mask);
            routes.push({
                dst: networkAddress(iface.ip, iface.mask),
                mask: iface.mask,
                prefix,
                ifaceId: iface.id,
                ifaceName: iface.name,
                type: 'connected',
                source: 'connected',
                ad: 0,
                metric: 0,
            });
        }
        // Static routes
        for (const r of device.routes ?? []) {
            if (!isValidIpv4(r.dst) || !isValidMask(r.mask))
                continue;
            const prefix = maskToPrefix(r.mask);
            let ifaceId;
            let ifaceName;
            // A static route leaves the table while its exit interface (or the connected
            // network of its next hop) is down, as on real routers
            if (r.iface) {
                const found = getInterfaceRef(device, r.iface);
                if (found) {
                    if (!isInterfaceOperational(device, found))
                        continue;
                    ifaceId = found.id;
                    ifaceName = found.name;
                }
            }
            else if (r.nextHop) {
                // Resolve outgoing interface from connected subnets containing nextHop
                const candidates = device.interfaces.filter((iface) => iface.ip && iface.mask && isInSubnet(r.nextHop, iface.ip, iface.mask));
                const live = candidates.find((iface) => isInterfaceOperational(device, iface));
                if (candidates.length && !live)
                    continue;
                if (live) {
                    ifaceId = live.id;
                    ifaceName = live.name;
                }
            }
            routes.push({
                dst: networkAddress(r.dst, r.mask),
                mask: r.mask,
                prefix,
                ...(r.nextHop ? { nextHop: r.nextHop } : {}),
                ...(ifaceId ? { ifaceId } : {}),
                ...(ifaceName ? { ifaceName } : {}),
                type: 'static',
                source: 'static',
                ad: 1,
                metric: r.metric ?? 1,
            });
        }
        // OSPF-learned routes (AD 110)
        for (const oRoute of ospfRoutesMap.get(device.id) ?? []) {
            routes.push({ ...oRoute });
        }
        // Sort: longest prefix first, then lowest AD (connected 0 < static 1 < ospf 110), then metric ascending, then dst
        routes.sort((a, b) => {
            if (b.prefix !== a.prefix)
                return b.prefix - a.prefix;
            const adA = a.ad ?? (a.type === 'connected' ? 0 : a.type === 'static' ? 1 : 110);
            const adB = b.ad ?? (b.type === 'connected' ? 0 : b.type === 'static' ? 1 : 110);
            if (adA !== adB)
                return adA - adB;
            if (a.metric !== b.metric)
                return a.metric - b.metric;
            return a.dst.localeCompare(b.dst);
        });
        return routes;
    }
    function lookupRoute(device, dstIp, depth = 0) {
        if (depth > 4)
            return null;
        const routes = computeRoutes(device);
        for (const route of routes) {
            if (!isInSubnet(dstIp, route.dst, route.mask))
                continue;
            if (route.type === 'connected' && route.ifaceId) {
                const outIface = getInterfaceRef(device, route.ifaceId);
                if (outIface && isInterfaceOperational(device, outIface)) {
                    return { route, outIface, nextHopIp: dstIp };
                }
                continue;
            }
            // Static or OSPF route
            if (route.ifaceId) {
                const outIface = getInterfaceRef(device, route.ifaceId);
                if (outIface && isInterfaceOperational(device, outIface)) {
                    return { route, outIface, nextHopIp: route.nextHop ?? dstIp };
                }
            }
            if (route.nextHop) {
                // Recursive lookup for nextHop
                const resolved = lookupRoute(device, route.nextHop, depth + 1);
                if (resolved) {
                    return {
                        route,
                        outIface: resolved.outIface,
                        nextHopIp: resolved.nextHopIp,
                    };
                }
            }
        }
        return null;
    }
    function computeRoutes6(device) {
        const routes = [];
        for (const iface of device.interfaces) {
            if (!iface.ipv6 || !isInterfaceOperational(device, iface))
                continue;
            const parsed = parseIpv6Cidr(iface.ipv6);
            if (!parsed)
                continue;
            routes.push({
                dst: `${parsed.network}/${parsed.prefix}`,
                prefix: parsed.prefix,
                ifaceId: iface.id,
                ifaceName: iface.name,
                type: 'connected',
                metric: 0,
            });
        }
        for (const r of device.routes6 ?? []) {
            const parsed = parseIpv6Cidr(r.dst);
            if (!parsed)
                continue;
            let ifaceId;
            let ifaceName;
            if (r.iface) {
                const found = getInterfaceRef(device, r.iface);
                if (found) {
                    if (!isInterfaceOperational(device, found))
                        continue;
                    ifaceId = found.id;
                    ifaceName = found.name;
                }
            }
            else if (r.nextHop) {
                if (isIpv6LinkLocal(r.nextHop)) {
                    const firstUp = device.interfaces.find((i) => isInterfaceOperational(device, i) && (i.ipv6 || getInterfaceLinkLocal(device, i)));
                    if (firstUp) {
                        ifaceId = firstUp.id;
                        ifaceName = firstUp.name;
                    }
                }
                else {
                    const candidates = device.interfaces.filter((iface) => iface.ipv6 && ipv6InPrefix(r.nextHop, iface.ipv6));
                    const live = candidates.find((iface) => isInterfaceOperational(device, iface));
                    if (candidates.length && !live)
                        continue;
                    if (live) {
                        ifaceId = live.id;
                        ifaceName = live.name;
                    }
                }
            }
            routes.push({
                dst: `${parsed.network}/${parsed.prefix}`,
                prefix: parsed.prefix,
                ...(r.nextHop ? { nextHop: compressIpv6(r.nextHop) ?? r.nextHop } : {}),
                ...(ifaceId ? { ifaceId } : {}),
                ...(ifaceName ? { ifaceName } : {}),
                type: 'static',
                metric: 1,
            });
        }
        for (const o6 of ospfRoutes6Map.get(device.id) ?? []) {
            routes.push({ ...o6 });
        }
        const typeRank = (t) => t === 'connected' ? 0 : t === 'static' ? 1 : t === 'slaac' ? 2 : 3;
        routes.sort((a, b) => {
            if (b.prefix !== a.prefix)
                return b.prefix - a.prefix;
            const ra = typeRank(a.type);
            const rb = typeRank(b.type);
            if (ra !== rb)
                return ra - rb;
            if (a.metric !== b.metric)
                return a.metric - b.metric;
            return a.dst.localeCompare(b.dst);
        });
        return routes;
    }
    function lookupRoute6(device, dstIp6, depth = 0) {
        if (depth > 4)
            return null;
        const canonicalDst = compressIpv6(dstIp6);
        if (!canonicalDst)
            return null;
        if (isIpv6LinkLocal(canonicalDst)) {
            const outIface = device.interfaces.find((i) => i.up && isInterfaceOperational(device, i) && (i.ipv6 || getInterfaceLinkLocal(device, i)));
            if (outIface) {
                return {
                    route: { dst: 'fe80::/10', prefix: 10, ifaceId: outIface.id, ifaceName: outIface.name, type: 'connected', metric: 0 },
                    outIface,
                    nextHopIp6: canonicalDst,
                };
            }
            return null;
        }
        const routes = computeRoutes6(device);
        for (const route of routes) {
            if (!ipv6InPrefix(canonicalDst, route.dst))
                continue;
            if (route.type === 'connected' && route.ifaceId) {
                const outIface = getInterfaceRef(device, route.ifaceId);
                if (outIface && outIface.up) {
                    return { route, outIface, nextHopIp6: canonicalDst };
                }
                continue;
            }
            if (route.ifaceId) {
                const outIface = getInterfaceRef(device, route.ifaceId);
                if (outIface && outIface.up) {
                    return { route, outIface, nextHopIp6: route.nextHop ?? canonicalDst };
                }
            }
            if (route.nextHop) {
                const resolved = lookupRoute6(device, route.nextHop, depth + 1);
                if (resolved) {
                    return { route, outIface: resolved.outIface, nextHopIp6: resolved.nextHopIp6 };
                }
            }
        }
        return null;
    }
    /* ------------------------------------------------------------------------
     * ACL Evaluation & NAT/PAT Helpers
     * ------------------------------------------------------------------------ */
    function getOrCreateAclCounter(deviceId, aclName, ruleCount) {
        let devMap = aclHitCounters.get(deviceId);
        if (!devMap) {
            devMap = new Map();
            aclHitCounters.set(deviceId, devMap);
        }
        let counter = devMap.get(aclName);
        if (!counter || counter.ruleHits.length !== ruleCount) {
            counter = { ruleHits: new Array(ruleCount).fill(0), implicitDenyHits: 0 };
            devMap.set(aclName, counter);
        }
        return counter;
    }
    function matchAclAddress(pattern, ip, isIpv6) {
        const p = pattern.trim().toLowerCase();
        if (p === 'any')
            return true;
        if (isIpv6) {
            if (p.includes('/'))
                return ipv6InPrefix(ip, p);
            if (isValidIpv6(p))
                return compressIpv6(ip) === compressIpv6(p);
            return false;
        }
        if (p.includes('/')) {
            const cidr = parseCidr(p);
            return cidr ? isInSubnet(ip, cidr.network, cidr.mask) : false;
        }
        if (isValidIpv4(p))
            return ip === p;
        return false;
    }
    function evaluateAcl(device, iface, direction, pkt, summary) {
        const aclName = direction === 'in' ? iface.aclIn : iface.aclOut;
        if (!aclName)
            return true;
        const acl = device.acls?.find((a) => a.name === aclName);
        if (!acl || acl.rules.length === 0)
            return true;
        const counter = getOrCreateAclCounter(device.id, acl.name, acl.rules.length);
        for (let i = 0; i < acl.rules.length; i++) {
            const rule = acl.rules[i];
            // Protocol match
            let protoMatch = false;
            if (rule.protocol === 'any')
                protoMatch = true;
            else if (rule.protocol === 'ip')
                protoMatch = !pkt.isIpv6;
            else if (rule.protocol === 'ipv6')
                protoMatch = pkt.isIpv6;
            else if (rule.protocol === 'icmp')
                protoMatch = !pkt.isIpv6 && pkt.protocol === 'icmp';
            else if (rule.protocol === 'tcp')
                protoMatch = pkt.protocol === 'tcp';
            else if (rule.protocol === 'udp')
                protoMatch = pkt.protocol === 'udp';
            if (!protoMatch)
                continue;
            if (!matchAclAddress(rule.src, pkt.srcIp, pkt.isIpv6))
                continue;
            if (!matchAclAddress(rule.dst, pkt.dstIp, pkt.isIpv6))
                continue;
            if (rule.dstPort !== undefined) {
                if ((pkt.protocol !== 'tcp' && pkt.protocol !== 'udp') || pkt.dstPort !== rule.dstPort) {
                    continue;
                }
            }
            // Rule matched!
            counter.ruleHits[i] += 1;
            if (rule.action === 'permit') {
                return true;
            }
            emitDecision(device.id, 'acl-denied', 'ACL', `ACL ${acl.name} #${i + 1}: DENY`, `ACL "${acl.name}" (${direction.toUpperCase()} an ${iface.name}), Regel #${i + 1} (${rule.action} ${rule.protocol} ${rule.src} → ${rule.dst}${rule.dstPort ? `:${rule.dstPort}` : ''}): Paket ${pkt.srcIp} → ${pkt.dstIp} verworfen`, summary);
            return false;
        }
        // Implicit deny any any at end of non-empty ACL
        counter.implicitDenyHits += 1;
        emitDecision(device.id, 'acl-denied', 'ACL', `ACL ${acl.name}: Implicit Deny`, `ACL "${acl.name}" (${direction.toUpperCase()} an ${iface.name}): Keine Regel passte — implizites "deny any any" verwirft Paket ${pkt.srcIp} → ${pkt.dstIp}`, summary);
        return false;
    }
    function getNatProtoAndPorts(ipv4) {
        if (ipv4.protocol === 'ICMP' && ipv4.icmp) {
            const id = ipv4.icmp.type === 3 || ipv4.icmp.type === 11
                ? ipv4.icmp.origId ?? ipv4.icmp.id
                : ipv4.icmp.id;
            return { proto: 'ICMP', srcPort: id, dstPort: 0 };
        }
        if (ipv4.protocol === 'TCP') {
            return { proto: 'TCP', srcPort: ipv4.srcPort ?? 0, dstPort: ipv4.dstPort ?? 0 };
        }
        if (ipv4.protocol === 'UDP' || ipv4.protocol === 'DNS') {
            return { proto: 'UDP', srcPort: ipv4.srcPort ?? 0, dstPort: ipv4.dstPort ?? 0 };
        }
        return null;
    }
    // Typical translation timeouts: ICMP 60 s, UDP 5 min, TCP 24 h
    const NAT_TIMEOUT_MS = {
        ICMP: 60_000,
        UDP: 300_000,
        TCP: 86_400_000,
    };
    function pruneNatTable(device) {
        const outIf = device.nat?.outsideIface ? getInterfaceRef(device, device.nat.outsideIface) : undefined;
        const table = (natTables.get(device.id) ?? []).filter((e) => timeMs - (e.lastUsedMs ?? e.createdAtMs) <= NAT_TIMEOUT_MS[e.protocol] &&
            outIf?.ip !== undefined &&
            e.insideGlobal === outIf.ip);
        natTables.set(device.id, table);
        return table;
    }
    function applyNatOutbound(device, ingressIf, outIface, ipv4, summary) {
        const nat = device.nat;
        if (!nat || !nat.enabled || !nat.outsideIface || !outIface.ip)
            return ipv4;
        const isInside = nat.insideIfaces.some((name) => name === ingressIf.id || name === ingressIf.name);
        const isOutside = nat.outsideIface === outIface.id || nat.outsideIface === outIface.name;
        if (!isInside || !isOutside)
            return ipv4;
        // Static 1:1 NAT wins over PAT: the inside host always appears as the same outside address
        const staticMap = (device.ext?.natStatic ?? []).find((m) => m.inside === ipv4.srcIp);
        if (staticMap) {
            const label = `${staticMap.inside} → ${staticMap.outside} (statisch)`;
            emitDecision(device.id, 'nat-translated', 'NAT', `Statisches NAT ${staticMap.inside} → ${staticMap.outside}`, `Statisches NAT (${ingressIf.name} → ${outIface.name}): Quelladresse ${staticMap.inside} wird 1:1 zu ${staticMap.outside}, Ports bleiben gleich`, { ...summary, srcIp: staticMap.outside, natTranslated: label });
            return { ...ipv4, srcIp: staticMap.outside, natTranslated: label };
        }
        // PAT only for the configured source networks (masquerade); none configured = all inside hosts
        const sources = device.ext?.natSources ?? [];
        if (sources.length > 0 &&
            !sources.some((cidr) => {
                const parsed = parseCidr(cidr);
                return Boolean(parsed && isInSubnet(ipv4.srcIp, parsed.network, parsed.mask));
            })) {
            return ipv4;
        }
        const info = getNatProtoAndPorts(ipv4);
        if (!info)
            return ipv4;
        const table = pruneNatTable(device);
        let entry = table.find((e) => e.protocol === info.proto &&
            e.insideLocal === ipv4.srcIp &&
            e.insideLocalPort === info.srcPort &&
            e.outsideIp === ipv4.dstIp &&
            e.outsidePort === info.dstPort);
        if (!entry) {
            natPortCounter += 1;
            entry = {
                protocol: info.proto,
                insideLocal: ipv4.srcIp,
                insideLocalPort: info.srcPort,
                insideGlobal: outIface.ip,
                insideGlobalPort: natPortCounter,
                outsideIp: ipv4.dstIp,
                outsidePort: info.dstPort,
                createdAtMs: timeMs,
            };
            table.push(entry);
        }
        entry.lastUsedMs = timeMs;
        const label = `${entry.insideLocal}:${entry.insideLocalPort} → ${entry.insideGlobal}:${entry.insideGlobalPort}`;
        const translated = {
            ...ipv4,
            srcIp: entry.insideGlobal,
            natTranslated: label,
            ...(info.proto === 'ICMP' && ipv4.icmp
                ? { icmp: { ...ipv4.icmp, id: entry.insideGlobalPort } }
                : { srcPort: entry.insideGlobalPort }),
        };
        emitDecision(device.id, 'nat-translated', 'NAT', `PAT ${entry.insideLocal} → ${entry.insideGlobal}:${entry.insideGlobalPort}`, `NAT/PAT-Überlastung (${ingressIf.name} → ${outIface.name}): Quelladresse ${entry.insideLocal}:${entry.insideLocalPort} übersetzt in ${entry.insideGlobal}:${entry.insideGlobalPort}`, { ...summary, srcIp: entry.insideGlobal, natTranslated: label });
        return translated;
    }
    function applyNatInbound(device, ingressIf, ipv4, summary) {
        const nat = device.nat;
        if (!nat || !nat.enabled || !nat.outsideIface || !ingressIf.ip) {
            return { ipv4, translated: false };
        }
        const isOutside = nat.outsideIface === ingressIf.id || nat.outsideIface === ingressIf.name;
        const staticIn = isOutside
            ? (device.ext?.natStatic ?? []).find((m) => m.outside === ipv4.dstIp)
            : undefined;
        const insideRoute = staticIn ? lookupRoute(device, staticIn.inside) : null;
        const viaInside = Boolean(insideRoute && nat.insideIfaces.some((n) => n === insideRoute.outIface.id || n === insideRoute.outIface.name));
        if (staticIn && !viaInside) {
            emitDecision(device.id, 'forwarded', 'NAT', `Statisches NAT ohne Innenseite`, `Für ${staticIn.outside} gibt es einen statischen Eintrag, aber ${staticIn.inside} liegt nicht hinter einer Schnittstelle mit "nat inside" — keine Übersetzung`, summary);
            return { ipv4, translated: false };
        }
        if (staticIn) {
            const label = `${staticIn.outside} → ${staticIn.inside} (statisch)`;
            emitDecision(device.id, 'nat-translated', 'NAT', `Statisches NAT → ${staticIn.inside}`, `Statisches NAT an ${ingressIf.name}: Ziel ${staticIn.outside} wird 1:1 zu ${staticIn.inside}`, { ...summary, dstIp: staticIn.inside, natTranslated: label });
            return { ipv4: { ...ipv4, dstIp: staticIn.inside, natTranslated: label }, translated: true };
        }
        if (!isOutside || ipv4.dstIp !== ingressIf.ip) {
            return { ipv4, translated: false };
        }
        const info = getNatProtoAndPorts(ipv4);
        if (!info)
            return { ipv4, translated: false };
        const table = pruneNatTable(device);
        if (table.length === 0)
            return { ipv4, translated: false };
        const lookupPort = info.proto === 'ICMP' ? info.srcPort : info.dstPort;
        const entry = table.find((e) => e.protocol === info.proto &&
            e.insideGlobal === ipv4.dstIp &&
            e.insideGlobalPort === lookupPort);
        if (!entry)
            return { ipv4, translated: false };
        entry.lastUsedMs = timeMs;
        const label = `${entry.insideGlobal}:${entry.insideGlobalPort} → ${entry.insideLocal}:${entry.insideLocalPort}`;
        let nextIcmp = ipv4.icmp;
        if (info.proto === 'ICMP' && ipv4.icmp) {
            if (ipv4.icmp.type === 3 || ipv4.icmp.type === 11) {
                nextIcmp = { ...ipv4.icmp, id: entry.insideLocalPort, origId: entry.insideLocalPort };
            }
            else {
                nextIcmp = { ...ipv4.icmp, id: entry.insideLocalPort };
            }
        }
        const translatedPkt = {
            ...ipv4,
            dstIp: entry.insideLocal,
            natTranslated: label,
            ...(info.proto === 'ICMP' ? { icmp: nextIcmp } : { dstPort: entry.insideLocalPort }),
        };
        emitDecision(device.id, 'nat-translated', 'NAT', `PAT Rückübersetzung → ${entry.insideLocal}`, `NAT/PAT-Rückübersetzung an ${ingressIf.name}: Ziel ${entry.insideGlobal}:${entry.insideGlobalPort} zurückübersetzt auf ${entry.insideLocal}:${entry.insideLocalPort}`, { ...summary, dstIp: entry.insideLocal, natTranslated: label });
        return { ipv4: translatedPkt, translated: true };
    }
    /* ------------------------------------------------------------------------
     * Frame Transmission (Physical, ROAS Subinterface, L3 Switch SVI) & ARP/NDP
     * ------------------------------------------------------------------------ */
    function isInterfaceOperational(device, iface) {
        if (!isDevicePowered(device))
            return false;
        if (!iface.up || iface.media === 'console')
            return false;
        if (iface.parentId) {
            const parent = getInterfaceRef(device, iface.parentId);
            if (!parent || !parent.up)
                return false;
            const conn = getLinkForPort(device.id, parent.id);
            return Boolean(conn && isLinkPeerUp(conn));
        }
        if (iface.isSvi) {
            // An SVI is up only while its VLAN exists and at least one forwarding port carries it
            const vlanId = iface.vlanId;
            if (vlanId === undefined || !(device.vlans ?? [{ id: 1 }]).some((v) => v.id === vlanId))
                return false;
            return device.interfaces.some((port) => {
                if (isLogicalInterface(port) || !port.up || port.media === 'console')
                    return false;
                const carries = (port.switchportMode ?? 'access') === 'trunk'
                    ? port.allowedVlans === undefined || port.allowedVlans === 'all' || port.allowedVlans.includes(vlanId)
                    : (port.accessVlan ?? 1) === vlanId;
                if (!carries)
                    return false;
                const conn = getLinkForPort(device.id, port.id);
                return Boolean(conn && isLinkPeerUp(conn));
            });
        }
        const conn = getLinkForPort(device.id, iface.id);
        return Boolean(conn && isLinkPeerUp(conn));
    }
    /** Link usable for data and the far-end port administratively up. */
    function isLinkPeerUp(conn) {
        if (!isDataLinkUp(conn.link))
            return false;
        const peerDev = getDeviceRef(conn.peerDeviceId);
        const peerIf = peerDev ? getInterfaceRef(peerDev, conn.peerIfaceId) : undefined;
        return Boolean(peerIf && peerIf.up);
    }
    function transmitPhysicalFrame(device, physIface, frame) {
        if (!isDevicePowered(device))
            return false;
        if (!physIface.up || physIface.media === 'console')
            return false;
        const conn = getLinkForPort(device.id, physIface.id);
        if (!conn || !isDataLinkUp(conn.link))
            return false;
        const link = conn.link;
        const faults = link.faults;
        const wireBytes = encodeWireFrame(frame);
        const summary = summarizeFrame(frame);
        // 1. Per-Link MTU Check — MTU limits the L3 packet, not the Ethernet frame
        const l2Overhead = 14 + (frame.tagged === true ? 4 : 0);
        const l3Bytes = Math.max(0, wireBytes.length - l2Overhead);
        if (faults?.mtu !== undefined && (frame.ethType === 'IPv4' || frame.ethType === 'IPv6') && l3Bytes > faults.mtu) {
            recordCapturedPacket(frame, link.id, device.id, conn.peerDeviceId, wireBytes, true);
            const proto = frame.ethType === 'IPv6' ? 'IPv6' : frame.ethType === 'IPv4' ? 'IPv4' : 'ETH';
            emitDecision(device.id, 'mtu-dropped', proto, `MTU überschritten (${l3Bytes} B > ${faults.mtu} B)`, `IP-Paketgröße (${l3Bytes} B) überschreitet Link-MTU (${faults.mtu} B)`, summary);
            if (frame.ethType === 'IPv4' && frame.ipv4) {
                const isLocalOrigin = device.interfaces.some((i) => i.ip === frame.ipv4.srcIp);
                if (!isLocalOrigin) {
                    sendIcmpError(device, physIface, frame.ipv4, 3, 4, faults.mtu);
                }
            }
            else if (frame.ethType === 'IPv6' && frame.ipv6) {
                const srcCanonical = compressIpv6(frame.ipv6.srcIp) ?? frame.ipv6.srcIp;
                const isLocalOrigin = device.interfaces.some((i) => {
                    const parsed = i.ipv6 ? parseIpv6Cidr(i.ipv6) : null;
                    return parsed?.ip === srcCanonical || getInterfaceLinkLocal(device, i) === srcCanonical;
                });
                if (!isLocalOrigin) {
                    sendIcmpv6Error(device, physIface, frame.ipv6, 'packet-too-big', faults.mtu);
                }
            }
            return false;
        }
        // 2. Deterministic Packet Loss Fault Injection
        if (faults?.lossPct !== undefined && faults.lossPct > 0) {
            const h = deterministicHash32(`${frame.id}|${link.id}|${eventSeq}`);
            const bucket = (h / 0x100000000) * 100;
            if (faults.lossPct >= 100 || bucket < faults.lossPct) {
                recordCapturedPacket(frame, link.id, device.id, conn.peerDeviceId, wireBytes, true);
                emitDecision(device.id, 'fault-dropped', summary.protocol, `Fehlerinjektion: Paketverlust (${faults.lossPct} %)`, `Fehlerinjektion: Paketverlust (${faults.lossPct} %) auf Link ${link.id}`, summary);
                return false;
            }
        }
        // 3. Deterministic Delivery Delay (Base/Fault Latency + Jitter + Bandwidth Serialization)
        const baseLatency = faults?.latencyMs ?? link.latencyMs ?? DEFAULT_LINK_LATENCY_MS;
        const jitterMs = faults?.jitterMs ?? 0;
        let jitterOffset = 0;
        if (jitterMs > 0) {
            const span = Math.round(jitterMs * 2);
            if (span > 0) {
                const jh = deterministicHash32(`${frame.id}|${link.id}|jitter`);
                jitterOffset = (jh % (span + 1)) - Math.round(jitterMs);
            }
        }
        let serializationMs = 0;
        if (faults?.bandwidthMbps !== undefined && faults.bandwidthMbps > 0) {
            serializationMs = (wireBytes.length * 8) / (faults.bandwidthMbps * 1000);
        }
        const deliveryMs = Math.max(1, Math.round(baseLatency + jitterOffset + serializationMs));
        recordCapturedPacket(frame, link.id, device.id, conn.peerDeviceId, wireBytes, false);
        // Duplex mismatch: the half-duplex end sees late collisions, the full-duplex end broken frames
        const nego = negotiated(link);
        if (nego.duplexA !== nego.duplexB) {
            for (const [ep, duplex] of [[link.a, nego.duplexA], [link.b, nego.duplexB]]) {
                const key = `${ep.deviceId}|${ep.ifaceId}`;
                const c = portErrors.get(key) ?? { crc: 0, lateCollisions: 0 };
                if (duplex === 'half')
                    c.lateCollisions += 1;
                else
                    c.crc += 1;
                portErrors.set(key, c);
            }
        }
        emit({
            kind: 'packet:tx',
            linkId: link.id,
            fromDeviceId: device.id,
            toDeviceId: conn.peerDeviceId,
            packet: summary,
            durationMs: deliveryMs,
        });
        scheduleItem({
            timeMs: timeMs + deliveryMs,
            kind: 'frame-deliver',
            linkId: link.id,
            toDeviceId: conn.peerDeviceId,
            toIfaceId: conn.peerIfaceId,
            frame,
        });
        return true;
    }
    function transmitFromSvi(device, svi, frame) {
        const vlanId = svi.vlanId;
        if (vlanId === undefined)
            return false;
        const stp = stpStates.get(device.id);
        const devLags = lagGroupMap.get(device.id) ?? [];
        const targets = new Map();
        for (const lag of devLags) {
            if (lag.status !== 'up' || lag.activeMembers.length === 0)
                continue;
            const firstIf = getInterfaceRef(device, lag.activeMembers[0]);
            if (!firstIf || firstIf.ip || firstIf.ipv6 || firstIf.raPrefix)
                continue;
            if (stp && stp.enabled) {
                const sp = stp.ports[firstIf.id];
                if (!sp || sp.state !== 'forwarding')
                    continue;
            }
            const mode = getSwitchportMode(firstIf);
            if (mode === 'access' && getAccessVlan(firstIf) !== vlanId)
                continue;
            if (mode === 'trunk' && !isVlanAllowedOnPort(firstIf, vlanId))
                continue;
            targets.set(lag.name, {
                logicalPort: lag.name,
                configIf: firstIf,
                activePhysIds: lag.activeMembers.slice(),
            });
        }
        for (const iface of device.interfaces) {
            if (isLogicalInterface(iface) || iface.channelGroup !== undefined)
                continue;
            if (iface.ip || iface.ipv6 || iface.raPrefix || !iface.up)
                continue;
            const conn = getLinkForPort(device.id, iface.id);
            if (!conn || !isDataLinkUp(conn.link))
                continue;
            if (stp && stp.enabled) {
                const sp = stp.ports[iface.id];
                if (!sp || sp.state !== 'forwarding')
                    continue;
            }
            const mode = getSwitchportMode(iface);
            if (mode === 'access' && getAccessVlan(iface) !== vlanId)
                continue;
            if (mode === 'trunk' && !isVlanAllowedOnPort(iface, vlanId))
                continue;
            targets.set(iface.id, {
                logicalPort: iface.id,
                configIf: iface,
                activePhysIds: [iface.id],
            });
        }
        const sendToTarget = (target) => {
            const physId = selectLagMember(target.activePhysIds, frame, device.ext?.lagHash);
            const outIf = getInterfaceRef(device, physId);
            if (!outIf)
                return false;
            const mode = getSwitchportMode(target.configIf);
            let outFrame;
            if (mode === 'trunk') {
                const isTagged = vlanId !== getNativeVlan(target.configIf);
                outFrame = { ...frame, id: nextPacketId(), vlanId, tagged: isTagged };
            }
            else {
                outFrame = { ...frame, id: nextPacketId(), vlanId: undefined, tagged: false };
            }
            return transmitPhysicalFrame(device, outIf, outFrame);
        };
        if (!isBroadcastOrMulticastMac(frame.dstMac)) {
            const macMap = pruneMacMap(device.id);
            const hit = macMap.get(`${vlanId}|${frame.dstMac}`);
            if (hit) {
                const target = targets.get(hit.iface);
                if (target) {
                    return sendToTarget(target);
                }
            }
        }
        let sent = 0;
        for (const target of targets.values()) {
            if (sendToTarget(target))
                sent += 1;
        }
        return sent > 0;
    }
    function transmitFrame(device, outIface, frame) {
        if (!outIface.up)
            return false;
        if (frame.ipv4 && frame.ipv4.ident === undefined) {
            ipIdentCounter = (ipIdentCounter % 0xffff) + 1;
            frame = { ...frame, ipv4: { ...frame.ipv4, ident: ipIdentCounter } };
        }
        // A VRRP master sends packets from the virtual IP with the virtual MAC
        if (frame.ipv4 && frame.srcMac === outIface.mac && device.ext?.vrrp?.length) {
            const g = vrrpMasteredOn(device, outIface).find((x) => x.vip === frame.ipv4.srcIp);
            if (g)
                frame = { ...frame, srcMac: g.virtualMac };
        }
        // ROAS subinterface: tag with 802.1Q VLAN and send out parent physical port
        if (outIface.parentId) {
            const parentIf = getInterfaceRef(device, outIface.parentId);
            if (!parentIf || !parentIf.up)
                return false;
            const taggedFrame = {
                ...frame,
                vlanId: outIface.vlanId,
                tagged: true,
            };
            return transmitPhysicalFrame(device, parentIf, taggedFrame);
        }
        // L3 Switch SVI: egress via internal L2 switch fabric in VLAN
        if (outIface.isSvi) {
            return transmitFromSvi(device, outIface, frame);
        }
        return transmitPhysicalFrame(device, outIface, frame);
    }
    function learnArp(device, iface, ip, mac) {
        const map = pruneArpMap(device.id);
        map.set(ip, {
            ip,
            mac: normalizeMac(mac),
            ifaceId: iface.id,
            ifaceName: iface.name,
            learnedAtMs: timeMs,
            expiresAtMs: timeMs + ARP_TTL_MS,
            state: 'reachable',
        });
        arpInFlight.get(device.id)?.delete(ip);
        flushPendingArp(device, ip, normalizeMac(mac));
    }
    function flushPendingArp(device, targetIp, resolvedMac) {
        const devPending = pendingArp.get(device.id);
        if (!devPending)
            return;
        const items = devPending.get(targetIp);
        if (!items || items.length === 0)
            return;
        devPending.delete(targetIp);
        for (const item of items) {
            const outIf = getInterfaceRef(device, item.outIfaceId);
            if (!outIf || !outIf.up)
                continue;
            const frame = {
                id: nextPacketId(),
                ethType: 'IPv4',
                srcMac: outIf.mac,
                dstMac: resolvedMac,
                ipv4: item.ipv4,
            };
            transmitFrame(device, outIf, frame);
        }
    }
    function sendIpv4ViaInterface(device, outIface, nextHopIp, ipv4) {
        if (!outIface.up) {
            const dummyFrame = {
                id: nextPacketId(),
                ethType: 'IPv4',
                srcMac: outIface.mac,
                dstMac: BROADCAST_MAC,
                ipv4,
            };
            emitDecision(device.id, 'dropped', ipv4.protocol, `Port ${outIface.name} inaktiv`, `Ausgangsschnittstelle ${outIface.name} ist administrativ DOWN — Paket verworfen`, summarizeFrame(dummyFrame));
            return false;
        }
        if (!isInterfaceOperational(device, outIface)) {
            const dummyFrame = {
                id: nextPacketId(),
                ethType: 'IPv4',
                srcMac: outIface.mac,
                dstMac: BROADCAST_MAC,
                ipv4,
            };
            emitDecision(device.id, 'dropped', ipv4.protocol, `Link an ${outIface.name} inaktiv`, `Kein aktiver Link an Schnittstelle ${outIface.name} — Paket verworfen`, summarizeFrame(dummyFrame));
            return false;
        }
        const arpMap = pruneArpMap(device.id);
        const arpHit = arpMap.get(nextHopIp);
        if (arpHit) {
            const frame = {
                id: nextPacketId(),
                ethType: 'IPv4',
                srcMac: outIface.mac,
                dstMac: arpHit.mac,
                ipv4,
            };
            return transmitFrame(device, outIface, frame);
        }
        // Buffer packet and initiate ARP request if not already in flight
        let devPending = pendingArp.get(device.id);
        if (!devPending) {
            devPending = new Map();
            pendingArp.set(device.id, devPending);
        }
        let list = devPending.get(nextHopIp);
        if (!list) {
            list = [];
            devPending.set(nextHopIp, list);
        }
        list.push({ ipv4, outIfaceId: outIface.id, createdAtMs: timeMs });
        let inFlight = arpInFlight.get(device.id);
        if (!inFlight) {
            inFlight = new Set();
            arpInFlight.set(device.id, inFlight);
        }
        if (!inFlight.has(nextHopIp)) {
            inFlight.add(nextHopIp);
            const arpFrame = {
                id: nextPacketId(),
                ethType: 'ARP',
                srcMac: outIface.mac,
                dstMac: BROADCAST_MAC,
                arp: {
                    op: 'request',
                    senderMac: outIface.mac,
                    senderIp: outIface.ip ?? ipv4.srcIp,
                    targetMac: '00:00:00:00:00:00',
                    targetIp: nextHopIp,
                },
            };
            emitDecision(device.id, 'arp-request', 'ARP', `ARP-Request für ${nextHopIp}`, `Kein ARP-Eintrag für ${nextHopIp} — sende ARP-Request (Broadcast) über ${outIface.name}`, summarizeFrame(arpFrame));
            transmitFrame(device, outIface, arpFrame);
            scheduleItem({
                timeMs: timeMs + ARP_TIMEOUT_MS,
                kind: 'arp-timeout',
                deviceId: device.id,
                targetIp: nextHopIp,
            });
        }
        return true;
    }
    function originateIpv4(device, dstIp, ipv4) {
        const resolved = lookupRoute(device, dstIp);
        if (!resolved) {
            const dummyFrame = {
                id: nextPacketId(),
                ethType: 'IPv4',
                srcMac: device.interfaces[0]?.mac ?? '02:00:00:00:00:00',
                dstMac: BROADCAST_MAC,
                ipv4,
            };
            emitDecision(device.id, 'unreachable', ipv4.protocol, `Keine Route zu ${dstIp}`, `Keine Route zu ${dstIp} in der Routing-Tabelle von ${device.name}`, summarizeFrame(dummyFrame));
            return false;
        }
        const srcIp = ipv4.srcIp || resolved.outIface.ip || '0.0.0.0';
        const packet = { ...ipv4, srcIp };
        return sendIpv4ViaInterface(device, resolved.outIface, resolved.nextHopIp, packet);
    }
    function sendIcmpError(device, ingressIf, origIpv4, type, code, nextHopMtu) {
        // Never send ICMP errors in response to ICMP errors
        if (origIpv4.protocol === 'ICMP' && origIpv4.icmp && (origIpv4.icmp.type === 3 || origIpv4.icmp.type === 11)) {
            return;
        }
        const srcIp = ingressIf.ip ?? device.interfaces.find((i) => i.up && i.ip)?.ip;
        if (!srcIp)
            return;
        const errPayload = {
            srcIp,
            dstIp: origIpv4.srcIp,
            ttl: 64,
            protocol: 'ICMP',
            icmp: {
                type,
                code,
                id: origIpv4.icmp?.id ?? 0,
                seq: origIpv4.icmp?.seq ?? 0,
                origId: origIpv4.icmp?.id,
                origSeq: origIpv4.icmp?.seq,
                orig: {
                    srcIp: origIpv4.srcIp,
                    dstIp: origIpv4.dstIp,
                    ttl: origIpv4.ttl,
                    proto: origIpv4.protocol === 'ICMP' ? 1 : origIpv4.protocol === 'TCP' ? 6 : 17,
                    ...(origIpv4.srcPort !== undefined ? { srcPort: origIpv4.srcPort } : {}),
                    ...(origIpv4.dstPort !== undefined ? { dstPort: origIpv4.dstPort } : {}),
                },
                ...(nextHopMtu !== undefined ? { nextHopMtu } : {}),
            },
        };
        originateIpv4(device, origIpv4.srcIp, errPayload);
    }
    /* ------------------------------------------------------------------------
     * IPv6 NDP Resolution & Origination
     * ------------------------------------------------------------------------ */
    function learnIpv6Neighbor(device, iface, ip6, mac) {
        const canonical = compressIpv6(ip6);
        if (!canonical)
            return;
        const map = pruneIpv6NeighborMap(device.id);
        map.set(canonical, {
            ip: canonical,
            mac: normalizeMac(mac),
            ifaceId: iface.id,
            ifaceName: iface.name,
            learnedAtMs: timeMs,
            expiresAtMs: timeMs + NDP_TTL_MS,
            state: 'reachable',
        });
        ndpInFlight.get(device.id)?.delete(canonical);
        flushPendingNdp(device, canonical, normalizeMac(mac));
    }
    function flushPendingNdp(device, targetIp6, resolvedMac) {
        const devPending = pendingNdp.get(device.id);
        if (!devPending)
            return;
        const items = devPending.get(targetIp6);
        if (!items || items.length === 0)
            return;
        devPending.delete(targetIp6);
        for (const item of items) {
            const outIf = getInterfaceRef(device, item.outIfaceId);
            if (!outIf || !outIf.up)
                continue;
            const frame = {
                id: nextPacketId(),
                ethType: 'IPv6',
                srcMac: outIf.mac,
                dstMac: resolvedMac,
                ipv6: item.ipv6,
            };
            transmitFrame(device, outIf, frame);
        }
    }
    function sendIpv6ViaInterface(device, outIface, nextHopIp6, ipv6) {
        const canonicalNh = compressIpv6(nextHopIp6) ?? nextHopIp6;
        if (!outIface.up || !isInterfaceOperational(device, outIface)) {
            const dummyFrame = {
                id: nextPacketId(),
                ethType: 'IPv6',
                srcMac: outIface.mac,
                dstMac: '33:33:00:00:00:01',
                ipv6,
            };
            emitDecision(device.id, 'dropped', ipv6.protocol, `Port/Link ${outIface.name} inaktiv`, `Schnittstelle oder Link ${outIface.name} ist inaktiv — IPv6-Paket verworfen`, summarizeFrame(dummyFrame));
            return false;
        }
        const neighMap = pruneIpv6NeighborMap(device.id);
        const hit = neighMap.get(canonicalNh);
        if (hit) {
            const frame = {
                id: nextPacketId(),
                ethType: 'IPv6',
                srcMac: outIface.mac,
                dstMac: hit.mac,
                ipv6,
            };
            return transmitFrame(device, outIface, frame);
        }
        let devPending = pendingNdp.get(device.id);
        if (!devPending) {
            devPending = new Map();
            pendingNdp.set(device.id, devPending);
        }
        let list = devPending.get(canonicalNh);
        if (!list) {
            list = [];
            devPending.set(canonicalNh, list);
        }
        list.push({ ipv6, outIfaceId: outIface.id, createdAtMs: timeMs });
        let inFlight = ndpInFlight.get(device.id);
        if (!inFlight) {
            inFlight = new Set();
            ndpInFlight.set(device.id, inFlight);
        }
        if (!inFlight.has(canonicalNh)) {
            inFlight.add(canonicalNh);
            const srcLL = outIface.ipv6LinkLocal ?? macToLinkLocal(outIface.mac);
            const nsFrame = {
                id: nextPacketId(),
                ethType: 'IPv6',
                srcMac: outIface.mac,
                dstMac: '33:33:ff:00:00:01',
                ipv6: {
                    srcIp: srcLL,
                    dstIp: 'ff02::1:ff00:1',
                    hopLimit: 255,
                    protocol: 'NDP',
                    icmpv6: {
                        type: 'ns',
                        targetIp: canonicalNh,
                        targetMac: outIface.mac,
                    },
                },
            };
            emitDecision(device.id, 'arp-request', 'NDP', `NDP NS für ${canonicalNh}`, `Kein NDP-Nachbareintrag für ${canonicalNh} — sende Neighbor Solicitation (Multicast) über ${outIface.name}`, summarizeFrame(nsFrame));
            transmitFrame(device, outIface, nsFrame);
            scheduleItem({
                timeMs: timeMs + NDP_TIMEOUT_MS,
                kind: 'ndp-timeout',
                deviceId: device.id,
                targetIp: canonicalNh,
            });
        }
        return true;
    }
    function originateIpv6(device, dstIp6, ipv6) {
        const resolved = lookupRoute6(device, dstIp6);
        if (!resolved) {
            const dummyFrame = {
                id: nextPacketId(),
                ethType: 'IPv6',
                srcMac: device.interfaces[0]?.mac ?? '02:00:00:00:00:00',
                dstMac: '33:33:00:00:00:01',
                ipv6,
            };
            emitDecision(device.id, 'unreachable', ipv6.protocol, `Keine IPv6-Route zu ${dstIp6}`, `Keine IPv6-Route zu ${dstIp6} in der Routing-Tabelle von ${device.name}`, summarizeFrame(dummyFrame));
            return false;
        }
        let srcIp = ipv6.srcIp;
        if (!srcIp) {
            if (isIpv6LinkLocal(dstIp6)) {
                srcIp = resolved.outIface.ipv6LinkLocal ?? macToLinkLocal(resolved.outIface.mac);
            }
            else {
                const parsed = resolved.outIface.ipv6 ? parseIpv6Cidr(resolved.outIface.ipv6) : null;
                srcIp = parsed?.ip ?? resolved.outIface.ipv6LinkLocal ?? macToLinkLocal(resolved.outIface.mac);
            }
        }
        const packet = { ...ipv6, srcIp };
        return sendIpv6ViaInterface(device, resolved.outIface, resolved.nextHopIp6, packet);
    }
    function sendIcmpv6Error(device, ingressIf, origIpv6, type, mtu) {
        if (origIpv6.protocol === 'ICMPv6' &&
            origIpv6.icmpv6 &&
            (origIpv6.icmpv6.type === 'time-exceeded' ||
                origIpv6.icmpv6.type === 'unreachable' ||
                origIpv6.icmpv6.type === 'packet-too-big')) {
            return;
        }
        const parsed = ingressIf.ipv6 ? parseIpv6Cidr(ingressIf.ipv6) : null;
        const srcIp = parsed?.ip ?? ingressIf.ipv6LinkLocal ?? macToLinkLocal(ingressIf.mac);
        originateIpv6(device, origIpv6.srcIp, {
            srcIp,
            dstIp: origIpv6.srcIp,
            hopLimit: 64,
            protocol: 'ICMPv6',
            icmpv6: {
                type,
                id: origIpv6.icmpv6?.id,
                seq: origIpv6.icmpv6?.seq,
                ...(mtu !== undefined ? { mtu } : {}),
            },
        });
    }
    /* ------------------------------------------------------------------------
     * Local M3 Service Handlers: DHCP (DORA), DNS (UDP/53), TCP/HTTP, ICMPv6
     * ------------------------------------------------------------------------ */
    function handleLocalDhcp(device, ingressIf, ipv4) {
        const dhcp = ipv4.dhcp;
        if (!dhcp)
            return;
        // Relay agent (RFC 2131 §4.1): a client broadcast on an interface with a relay target
        // is forwarded as unicast to the server, with giaddr set to the receiving interface.
        const relayTarget = ingressIf.ext?.dhcpRelay;
        if ((dhcp.msgType === 'discover' || dhcp.msgType === 'request') &&
            !dhcp.giaddr &&
            relayTarget &&
            ingressIf.ip &&
            isL3RouterDevice(device)) {
            const relayed = {
                srcIp: ingressIf.ip,
                dstIp: relayTarget,
                ttl: 64,
                protocol: 'DHCP',
                srcPort: 67,
                dstPort: 67,
                dhcp: { ...dhcp, giaddr: ingressIf.ip },
            };
            emitDecision(device.id, 'forwarded', 'DHCP', `DHCP-Relay an ${relayTarget}`, `${device.name} ist DHCP-Relay auf ${ingressIf.name}: ${dhcp.msgType} von ${dhcp.clientMac} geht per Unicast an ${relayTarget}, giaddr ${ingressIf.ip}`, summarizeFrame({ id: nextPacketId(), ethType: 'IPv4', srcMac: ingressIf.mac, dstMac: ingressIf.mac, ipv4: relayed }));
            originateIpv4(device, relayTarget, relayed);
            return;
        }
        // Relay agent: the server's answer to our giaddr goes back onto the client segment
        if ((dhcp.msgType === 'offer' || dhcp.msgType === 'ack') && dhcp.giaddr && ipv4.dstIp === dhcp.giaddr) {
            const clientIf = device.interfaces.find((i) => i.ip === dhcp.giaddr && i.up);
            if (!clientIf)
                return;
            const back = {
                id: nextPacketId(),
                ethType: 'IPv4',
                srcMac: clientIf.mac,
                dstMac: dhcp.clientMac,
                ipv4: {
                    srcIp: clientIf.ip,
                    dstIp: dhcp.offeredIp ?? '255.255.255.255',
                    ttl: 64,
                    protocol: 'DHCP',
                    srcPort: 67,
                    dstPort: 68,
                    dhcp,
                },
            };
            emitDecision(device.id, 'forwarded', 'DHCP', `DHCP-Relay zurück: ${dhcp.msgType}`, `${device.name} gibt die Antwort des DHCP-Servers (${dhcp.msgType} ${dhcp.offeredIp ?? ''}) auf ${clientIf.name} an ${dhcp.clientMac} weiter`, summarizeFrame(back));
            transmitFrame(device, clientIf, back);
            return;
        }
        // Server replies go straight back on the segment, or via the relay agent (giaddr)
        const sendDhcpReply = (frame) => {
            if (dhcp.giaddr && frame.ipv4) {
                originateIpv4(device, dhcp.giaddr, {
                    ...frame.ipv4,
                    dstIp: dhcp.giaddr,
                    dstPort: 67,
                    dhcp: { ...frame.ipv4.dhcp, giaddr: dhcp.giaddr },
                });
            }
            else {
                transmitFrame(device, ingressIf, frame);
            }
        };
        // Server handling Discover or Request
        if ((dhcp.msgType === 'discover' || dhcp.msgType === 'request') &&
            device.dhcpPools &&
            device.dhcpPools.length > 0 &&
            ingressIf.ip &&
            ingressIf.mask) {
            // Behind a relay the pool is chosen by giaddr (the client's network), not by our interface
            const poolSelector = dhcp.giaddr ?? ingressIf.ip;
            const pool = device.dhcpPools.find((p) => isInSubnet(poolSelector, p.network, p.mask));
            if (!pool)
                return;
            let leases = dhcpLeasesMap.get(device.id);
            if (!leases) {
                leases = [];
                dhcpLeasesMap.set(device.id, leases);
            }
            // Prune expired leases
            leases = leases.filter((l) => timeMs < l.expiresAtMs);
            dhcpLeasesMap.set(device.id, leases);
            const usedIps = new Set(device.interfaces.map((i) => i.ip).filter(Boolean));
            for (const ex of device.ext?.dhcpExcluded ?? [])
                usedIps.add(ex);
            if (pool.gateway)
                usedIps.add(pool.gateway);
            if (dhcp.giaddr)
                usedIps.add(dhcp.giaddr);
            // Real servers probe an address before offering it. Leases do not survive a
            // reload, so skip every address another device already uses.
            for (const other of topology.devices) {
                for (const i of other.interfaces)
                    if (i.ip && i.mac !== dhcp.clientMac)
                        usedIps.add(i.ip);
            }
            for (const l of leases) {
                if (l.mac !== dhcp.clientMac)
                    usedIps.add(l.ip);
            }
            const holds = (dhcpOfferHolds.get(device.id) ?? []).filter((h) => timeMs < h.expiresAtMs);
            dhcpOfferHolds.set(device.id, holds);
            for (const h of holds) {
                if (h.mac !== dhcp.clientMac)
                    usedIps.add(h.ip);
            }
            if (dhcp.msgType === 'discover') {
                let offerIp = leases.find((l) => l.mac === dhcp.clientMac && l.pool === pool.name)?.ip;
                if (!offerIp) {
                    const { first, last } = usableHostRange(pool.network, pool.mask);
                    const start = Math.max(ipToInt(pool.rangeStart), first);
                    const end = Math.min(ipToInt(pool.rangeEnd), last);
                    for (let cur = start; cur <= end; cur++) {
                        const cand = intToIp(cur);
                        if (!usedIps.has(cand)) {
                            offerIp = cand;
                            break;
                        }
                    }
                }
                if (!offerIp)
                    return;
                const heldIp = offerIp;
                const otherHolds = holds.filter((h) => h.mac !== dhcp.clientMac);
                otherHolds.push({ ip: heldIp, mac: dhcp.clientMac, expiresAtMs: timeMs + DHCP_OFFER_HOLD_MS });
                dhcpOfferHolds.set(device.id, otherHolds);
                const offerFrame = {
                    id: nextPacketId(),
                    ethType: 'IPv4',
                    srcMac: ingressIf.mac,
                    dstMac: dhcp.clientMac,
                    ipv4: {
                        srcIp: ingressIf.ip,
                        dstIp: offerIp,
                        ttl: 64,
                        protocol: 'DHCP',
                        srcPort: 67,
                        dstPort: 68,
                        dhcp: {
                            msgType: 'offer',
                            xid: dhcp.xid,
                            clientMac: dhcp.clientMac,
                            clientHostname: dhcp.clientHostname,
                            offeredIp: offerIp,
                            mask: pool.mask,
                            gateway: pool.gateway ?? dhcp.giaddr ?? ingressIf.ip,
                            dns: pool.dns,
                            serverIp: ingressIf.ip,
                            poolName: pool.name,
                            leaseTimeSec: pool.leaseTimeSec ?? 3600,
                        },
                    },
                };
                emitDecision(device.id, 'forwarded', 'DHCP', `DHCP Offer ${offerIp}`, `DHCP-Server ${device.name} (Pool "${pool.name}") bietet ${offerIp}/${maskToPrefix(pool.mask)} für ${dhcp.clientHostname} (${dhcp.clientMac}) an`, summarizeFrame(offerFrame));
                sendDhcpReply(offerFrame);
                return;
            }
            if (dhcp.msgType === 'request' && dhcp.offeredIp) {
                if (dhcp.serverIp && dhcp.serverIp !== ingressIf.ip)
                    return;
                const reqIp = dhcp.offeredIp;
                if (!isInSubnet(reqIp, pool.network, pool.mask))
                    return;
                if (usedIps.has(reqIp))
                    return;
                const leaseSec = pool.leaseTimeSec ?? 3600;
                const existingIdx = leases.findIndex((l) => l.mac === dhcp.clientMac);
                const lease = {
                    ip: reqIp,
                    mask: pool.mask,
                    mac: dhcp.clientMac,
                    hostname: dhcp.clientHostname,
                    pool: pool.name,
                    ...(pool.gateway ?? dhcp.giaddr ?? ingressIf.ip ? { gateway: pool.gateway ?? dhcp.giaddr ?? ingressIf.ip } : {}),
                    ...(pool.dns ? { dns: pool.dns } : {}),
                    leasedAtMs: timeMs,
                    expiresAtMs: timeMs + leaseSec * 1000,
                };
                if (existingIdx !== -1)
                    leases[existingIdx] = lease;
                else
                    leases.push(lease);
                dhcpOfferHolds.set(device.id, holds.filter((h) => h.mac !== dhcp.clientMac));
                const ackFrame = {
                    id: nextPacketId(),
                    ethType: 'IPv4',
                    srcMac: ingressIf.mac,
                    dstMac: dhcp.clientMac,
                    ipv4: {
                        srcIp: ingressIf.ip,
                        dstIp: reqIp,
                        ttl: 64,
                        protocol: 'DHCP',
                        srcPort: 67,
                        dstPort: 68,
                        dhcp: {
                            msgType: 'ack',
                            xid: dhcp.xid,
                            clientMac: dhcp.clientMac,
                            clientHostname: dhcp.clientHostname,
                            offeredIp: reqIp,
                            mask: pool.mask,
                            gateway: lease.gateway,
                            dns: lease.dns,
                            serverIp: ingressIf.ip,
                            poolName: pool.name,
                            leaseTimeSec: leaseSec,
                        },
                    },
                };
                emitDecision(device.id, 'delivered', 'DHCP', `DHCP Ack ${reqIp}`, `DHCP-Server ${device.name} bestätigt Lease ${reqIp}/${maskToPrefix(pool.mask)} für ${dhcp.clientHostname} (${dhcp.clientMac})`, summarizeFrame(ackFrame));
                sendDhcpReply(ackFrame);
                return;
            }
            return;
        }
        // Client handling Offer or Ack
        const pending = dhcpClientPending.get(device.id);
        if (!pending || pending.xid !== dhcp.xid || dhcp.clientMac !== ingressIf.mac)
            return;
        if (dhcp.msgType === 'offer' && pending.state === 'discovering' && dhcp.offeredIp && dhcp.mask) {
            pending.state = 'requesting';
            const reqFrame = {
                id: nextPacketId(),
                ethType: 'IPv4',
                srcMac: ingressIf.mac,
                dstMac: BROADCAST_MAC,
                ipv4: {
                    srcIp: '0.0.0.0',
                    dstIp: '255.255.255.255',
                    ttl: 64,
                    protocol: 'DHCP',
                    srcPort: 68,
                    dstPort: 67,
                    dhcp: {
                        msgType: 'request',
                        xid: dhcp.xid,
                        clientMac: ingressIf.mac,
                        clientHostname: device.name,
                        offeredIp: dhcp.offeredIp,
                        mask: dhcp.mask,
                        gateway: dhcp.gateway,
                        dns: dhcp.dns,
                        serverIp: dhcp.serverIp,
                        poolName: dhcp.poolName,
                    },
                },
            };
            emitDecision(device.id, 'forwarded', 'DHCP', `DHCP Request ${dhcp.offeredIp}`, `${device.name} akzeptiert Angebot ${dhcp.offeredIp} von ${dhcp.serverIp ?? 'DHCP-Server'} und sendet DHCP Request`, summarizeFrame(reqFrame));
            transmitFrame(device, ingressIf, reqFrame);
            return;
        }
        if (dhcp.msgType === 'ack' && dhcp.offeredIp && dhcp.mask) {
            dhcpClientPending.delete(device.id);
            dhcpClientLeases.set(`${device.id}|${ingressIf.id}`, {
                deviceId: device.id,
                ifaceId: ingressIf.id,
                ip: dhcp.offeredIp,
                ...(dhcp.gateway ? { gateway: dhcp.gateway } : {}),
                ...(dhcp.dns ? { dns: dhcp.dns } : {}),
                expiresAtMs: timeMs + (dhcp.leaseTimeSec ?? 3600) * 1000,
            });
            ingressIf.ip = dhcp.offeredIp;
            ingressIf.mask = dhcp.mask;
            if (dhcp.gateway && isValidIpv4(dhcp.gateway)) {
                if (!device.routes)
                    device.routes = [];
                const defIdx = device.routes.findIndex((r) => r.dst === '0.0.0.0' && r.mask === '0.0.0.0');
                const defRoute = {
                    dst: '0.0.0.0',
                    mask: '0.0.0.0',
                    nextHop: dhcp.gateway,
                    iface: ingressIf.id,
                };
                if (defIdx !== -1)
                    device.routes[defIdx] = defRoute;
                else
                    device.routes.push(defRoute);
            }
            if (dhcp.dns && isValidIpv4(dhcp.dns)) {
                device.dnsServer = dhcp.dns;
            }
            const prefix = maskToPrefix(dhcp.mask);
            const summary = summarizeFrame({
                id: nextPacketId(),
                ethType: 'IPv4',
                srcMac: ingressIf.mac,
                dstMac: ingressIf.mac,
                ipv4,
            });
            emitDecision(device.id, 'dhcp-assigned', 'DHCP', `DHCP: ${dhcp.offeredIp}/${prefix}`, `DHCP Ack empfangen: ${ingressIf.name} konfiguriert mit ${dhcp.offeredIp}/${prefix}${dhcp.gateway ? `, Gateway ${dhcp.gateway}` : ''}${dhcp.dns ? `, DNS ${dhcp.dns}` : ''}`, summary);
            emitCliOutput(device.id, [
                `DHCP Ack erhalten auf ${ingressIf.name}: ${dhcp.offeredIp}/${prefix}${dhcp.gateway ? ` · Gateway ${dhcp.gateway}` : ''}${dhcp.dns ? ` · DNS ${dhcp.dns}` : ''}`,
            ]);
            if (isL3RouterDevice(device)) {
                recomputeOspf(true);
            }
            emit({
                kind: 'state:change',
                reason: `DHCP-Lease ${dhcp.offeredIp}/${prefix} auf ${device.name}:${ingressIf.name} zugewiesen`,
            });
        }
    }
    function resolveDnsRecordsOnServer(device, qname, qtype) {
        const records = device.dnsRecords ?? [];
        const norm = (s) => s.trim().toLowerCase().replace(/\.$/, '');
        let current = norm(qname);
        const answers = [];
        const visited = new Set();
        for (let hop = 0; hop <= 4; hop++) {
            if (visited.has(current))
                break;
            visited.add(current);
            const direct = records.filter((r) => norm(r.name) === current && r.type === qtype);
            if (direct.length > 0) {
                for (const r of direct) {
                    answers.push({ name: r.name, type: r.type, value: r.value, ttl: r.ttl ?? 300 });
                }
                return {
                    status: 'NOERROR',
                    answers,
                    resolvedIp: qtype === 'A' || qtype === 'AAAA' ? direct[0].value : undefined,
                };
            }
            if (qtype !== 'CNAME') {
                const cname = records.find((r) => norm(r.name) === current && r.type === 'CNAME');
                if (cname) {
                    answers.push({ name: cname.name, type: 'CNAME', value: cname.value, ttl: cname.ttl ?? 300 });
                    current = norm(cname.value);
                    continue;
                }
            }
            break;
        }
        // The name exists, just not with this record type: NOERROR with no address (RFC 2308 NODATA)
        if ([...visited].some((n) => records.some((r) => norm(r.name) === n))) {
            return { status: 'NOERROR', answers };
        }
        return { status: 'NXDOMAIN', answers: [] };
    }
    function handleLocalDns(device, ipv4) {
        const dns = ipv4.dns;
        if (!dns)
            return;
        if (dns.op === 'query') {
            const res = resolveDnsRecordsOnServer(device, dns.qname, dns.qtype);
            const respPayload = {
                srcIp: ipv4.dstIp,
                dstIp: ipv4.srcIp,
                ttl: 64,
                protocol: 'DNS',
                srcPort: 53,
                dstPort: ipv4.srcPort ?? 53000,
                dns: {
                    op: 'response',
                    txId: dns.txId,
                    qname: dns.qname,
                    qtype: dns.qtype,
                    status: res.status,
                    answers: res.answers,
                    resolvedIp: res.resolvedIp,
                },
            };
            originateIpv4(device, ipv4.srcIp, respPayload);
            return;
        }
        if (dns.op === 'response') {
            let matchedSession;
            for (const s of dnsSessions.values()) {
                if (!s.finished && s.deviceId === device.id && s.txId === dns.txId) {
                    matchedSession = s;
                    break;
                }
            }
            if (!matchedSession)
                return;
            matchedSession.finished = true;
            const rtt = Math.max(0.1, timeMs - matchedSession.sentAtMs);
            const summary = summarizeFrame({
                id: nextPacketId(),
                ethType: 'IPv4',
                srcMac: device.interfaces[0]?.mac ?? '02:00:00:00:00:00',
                dstMac: device.interfaces[0]?.mac ?? '02:00:00:00:00:00',
                ipv4,
            });
            const hasAddress = Boolean(dns.resolvedIp) || (dns.answers ?? []).some((a) => a.type === dns.qtype);
            if (dns.status === 'NOERROR' && !hasAddress) {
                emitDecision(device.id, 'dns-resolved', 'DNS', `DNS: ${dns.qname} (kein ${dns.qtype})`, `DNS-Server ${ipv4.srcIp} kennt "${dns.qname}", hat aber keinen ${dns.qtype}-Eintrag (NOERROR, leere Antwort)`, summary);
                emitCliOutput(device.id, [
                    `Server:    ${ipv4.srcIp}`,
                    `Address:   ${ipv4.srcIp}#53`,
                    '',
                    `*** Can't find ${dns.qname}: No answer (kein ${dns.qtype}-Eintrag)`,
                ]);
                finishDnsSession(matchedSession, null);
                return;
            }
            if (dns.status === 'NOERROR' && dns.answers && dns.answers.length > 0) {
                const answerSummary = dns.answers.map((a) => `${a.type} ${a.value}`).join(' → ');
                emitDecision(device.id, 'dns-resolved', 'DNS', `DNS: ${dns.qname} → ${dns.resolvedIp ?? dns.answers[dns.answers.length - 1].value}`, `DNS-Antwort von ${ipv4.srcIp} (${rtt.toFixed(1)} ms): ${dns.qname} = ${answerSummary}`, summary);
                const lines = [
                    `Server:    ${ipv4.srcIp}`,
                    `Address:   ${ipv4.srcIp}#53  (${rtt.toFixed(1)} ms)`,
                    '',
                    ...dns.answers.map((a) => `${a.name.padEnd(24)} ${String(a.ttl).padEnd(6)} IN  ${a.type.padEnd(6)} ${a.value}`),
                ];
                emitCliOutput(device.id, lines);
                finishDnsSession(matchedSession, dns.resolvedIp ?? null);
            }
            else {
                // NOERROR without answers = the name exists, only not with this record type (NODATA)
                const noData = dns.status === 'NOERROR';
                const code = noData ? 'NODATA' : 'NXDOMAIN';
                emitDecision(device.id, 'dns-resolved', 'DNS', `DNS: ${dns.qname} (${code})`, noData
                    ? `DNS-Server ${ipv4.srcIp}: "${dns.qname}" existiert, hat aber keinen ${dns.qtype}-Eintrag (NOERROR ohne Antwort)`
                    : `DNS-Server ${ipv4.srcIp} kennt den Namen "${dns.qname}" nicht (NXDOMAIN)`, summary);
                emitCliOutput(device.id, [
                    `Server:    ${ipv4.srcIp}`,
                    `Address:   ${ipv4.srcIp}#53`,
                    '',
                    noData ? `*** ${dns.qname}: kein ${dns.qtype}-Eintrag (NODATA)` : `** server can't find ${dns.qname}: NXDOMAIN`,
                ]);
                finishDnsSession(matchedSession, null, code);
            }
        }
    }
    // Which TCP ports a device listens on: defaults by role, narrowed by "set management".
    const TCP_LISTEN_BY_TYPE = {
        server: [21, 22, 25, 53, 80, 110, 143, 443, 8080],
        cloud: [80, 443],
        router: [22, 23],
        l3switch: [22, 23],
        switch: [22, 23],
        firewall: [22, 443],
        ap: [22, 80, 443],
    };
    function listensOnTcp(device, port, srcIp) {
        const m = device.ext?.management;
        if (m && device.type !== 'server' && (port === 22 || port === 23 || port === 443)) {
            if (port === 22 && m.ssh === false)
                return false;
            if (port === 23 && !m.telnet)
                return false;
            if (port === 443 && m.https === false)
                return false;
            if (m.allow?.length) {
                const allowed = m.allow.some((net) => {
                    const parsed = parseCidr(net);
                    return parsed !== null && isValidIpv4(srcIp) && isInSubnet(srcIp, parsed.network, parsed.mask);
                });
                if (!allowed)
                    return false;
            }
            if (port === 443 && m.https)
                return true;
        }
        return (TCP_LISTEN_BY_TYPE[device.type] ?? []).includes(port);
    }
    function replyTcp(device, srcIp, dstIp, srcPort, dstPort, flags, sessionId, isIpv6) {
        if (isIpv6) {
            originateIpv6(device, srcIp, {
                srcIp: dstIp,
                dstIp: srcIp,
                hopLimit: 64,
                protocol: 'TCP',
                srcPort: dstPort,
                dstPort: srcPort,
                tcp: { flags, sessionId },
            });
        }
        else {
            originateIpv4(device, srcIp, {
                srcIp: dstIp,
                dstIp: srcIp,
                ttl: 64,
                protocol: 'TCP',
                srcPort: dstPort,
                dstPort: srcPort,
                tcp: { flags, sessionId },
            });
        }
    }
    function handleLocalTcp(device, srcIp, dstIp, srcPort, dstPort, tcp, isIpv6) {
        if (tcp.flags === 'SYN') {
            if (listensOnTcp(device, dstPort, srcIp)) {
                replyTcp(device, srcIp, dstIp, srcPort, dstPort, 'SYN-ACK', tcp.sessionId, isIpv6);
            }
            else {
                replyTcp(device, srcIp, dstIp, srcPort, dstPort, 'RST', tcp.sessionId, isIpv6);
            }
            return;
        }
        if (tcp.flags === 'SYN-ACK' || tcp.flags === 'RST') {
            const session = tcpSessions.get(tcp.sessionId);
            if (!session || session.finished || session.deviceId !== device.id)
                return;
            if (srcIp !== session.targetIp || srcPort !== session.dstPort) {
                emitDecision(device.id, 'dropped', 'TCP', `TCP-Antwort von ${srcIp} passt nicht`, `${device.name} hat ${session.targetIp}:${session.dstPort} angesprochen, die Antwort kommt aber von ${srcIp}:${srcPort} (NAT-Rückweg nicht übersetzt?) — Segment verworfen`, {
                    id: nextPacketId(),
                    ethType: isIpv6 ? 'IPv6' : 'IPv4',
                    protocol: 'TCP',
                    srcMac: BROADCAST_MAC,
                    dstMac: BROADCAST_MAC,
                    srcIp,
                    dstIp,
                    srcPort,
                    dstPort,
                    label: `TCP ${tcp.flags}`,
                });
                return;
            }
            session.finished = true;
            const rtt = Math.max(0.1, timeMs - session.sentAtMs);
            if (tcp.flags === 'RST') {
                emitCliOutput(device.id, [
                    `TCP-Verbindung zu ${session.targetIp}:${session.dstPort} abgelehnt (RST, RTT=${rtt.toFixed(1)} ms) — Port geschlossen, dort läuft kein Dienst.`,
                ]);
                return;
            }
            // Third step of the handshake.
            replyTcp(device, srcIp, dstIp, srcPort, dstPort, 'ACK', tcp.sessionId, isIpv6);
            const isHttp = session.dstPort === 80 || session.dstPort === 443 || session.dstPort === 8080;
            const msg = `TCP-Verbindung zu ${session.targetIp}:${session.dstPort} erfolgreich (SYN → SYN-ACK → ACK, RTT=${rtt.toFixed(1)} ms)${isHttp ? ' — Web-Port offen. Der Simulator modelliert nur den TCP-Aufbau, keine HTTP-Anfrage.' : ''}`;
            emitCliOutput(device.id, [msg]);
        }
    }
    /** Prefix a router announces: "ra-prefix", or the /64 of the port once IPv6 forwarding was switched on. */
    function advertisedPrefix(device, iface) {
        if (device.ext?.ipv6Forwarding === false)
            return undefined;
        if (iface.raPrefix)
            return iface.raPrefix;
        const own = device.ext?.ipv6Forwarding && iface.ipv6 ? parseIpv6Cidr(iface.ipv6) : null;
        return own?.prefix === 64 ? `${own.network}/64` : undefined;
    }
    function handleLocalIcmpv6(device, ingressIf, ipv6) {
        const ic = ipv6.icmpv6;
        if (!ic)
            return;
        if (ic.type === 'echo-request') {
            originateIpv6(device, ipv6.srcIp, {
                srcIp: ipv6.dstIp,
                dstIp: ipv6.srcIp,
                hopLimit: 64,
                protocol: 'ICMPv6',
                icmpv6: {
                    type: 'echo-reply',
                    id: ic.id,
                    seq: ic.seq,
                },
            });
            return;
        }
        if (ic.type === 'echo-reply') {
            for (const session of pingSessions.values()) {
                if (!session.finished &&
                    session.isIpv6 &&
                    session.deviceId === device.id &&
                    session.icmpId === ic.id &&
                    ic.seq !== undefined &&
                    !session.answeredSeqs.has(ic.seq)) {
                    const sentAt = session.sentTimes.get(ic.seq);
                    if (sentAt !== undefined) {
                        const rtt = Math.max(0.1, timeMs - sentAt);
                        session.answeredSeqs.add(ic.seq);
                        session.received += 1;
                        session.completed += 1;
                        session.rtts.push(rtt);
                        emitCliOutput(device.id, [
                            `64 Bytes von ${ipv6.srcIp}: icmp_seq=${ic.seq} hlim=${ipv6.hopLimit} Zeit=${rtt.toFixed(1)} ms`,
                        ]);
                        maybeFinishPing(session);
                        return;
                    }
                }
            }
            return;
        }
        if (ic.type === 'unreachable' || ic.type === 'time-exceeded' || ic.type === 'packet-too-big') {
            for (const session of pingSessions.values()) {
                if (!session.finished &&
                    session.isIpv6 &&
                    session.deviceId === device.id &&
                    session.icmpId === ic.id &&
                    ic.seq !== undefined &&
                    !session.answeredSeqs.has(ic.seq)) {
                    session.answeredSeqs.add(ic.seq);
                    session.completed += 1;
                    emitCliOutput(device.id, [
                        `Von ${ipv6.srcIp} icmp_seq=${ic.seq}: ${ic.type === 'time-exceeded'
                            ? 'Hop-Limit überschritten'
                            : ic.type === 'packet-too-big'
                                ? `Paket zu groß (MTU ${ic.mtu ?? 1280}). IPv6-Router fragmentieren nicht, der Absender muss kleinere Pakete senden.`
                                : 'Ziel nicht erreichbar'}`,
                    ]);
                    maybeFinishPing(session);
                    return;
                }
            }
            return;
        }
        // Router Solicitation (RS) -> router with raPrefix responds with RA
        if (ic.type === 'rs') {
            // Only a forwarding router sends Router Advertisements
            const raPrefix = advertisedPrefix(device, ingressIf);
            if (!raPrefix)
                return;
            const routerLL = ingressIf.ipv6LinkLocal ?? macToLinkLocal(ingressIf.mac);
            if (ic.targetMac && isValidIpv6(ipv6.srcIp)) {
                learnIpv6Neighbor(device, ingressIf, ipv6.srcIp, ic.targetMac);
            }
            const raFrame = {
                id: nextPacketId(),
                ethType: 'IPv6',
                srcMac: ingressIf.mac,
                // Solicited RA to all nodes: ff02::1 maps to the Ethernet multicast 33:33:00:00:00:01 (RFC 2464 §7)
                dstMac: '33:33:00:00:00:01',
                ipv6: {
                    srcIp: routerLL,
                    dstIp: 'ff02::1',
                    hopLimit: 255,
                    protocol: 'NDP',
                    icmpv6: {
                        type: 'ra',
                        raPrefix,
                        routerLinkLocal: routerLL,
                        targetMac: ingressIf.mac,
                    },
                },
            };
            emitDecision(device.id, 'forwarded', 'NDP', `ICMPv6 RA ${raPrefix}`, `Router ${device.name} beantwortet Router Solicitation an ${ingressIf.name} mit Router Advertisement (${raPrefix})`, summarizeFrame(raFrame));
            transmitFrame(device, ingressIf, raFrame);
            return;
        }
        // Router Advertisement (RA) -> host configures SLAAC address & default IPv6 route
        if (ic.type === 'ra' && ic.raPrefix) {
            const addr6 = ipv6CombinePrefixEui64(ic.raPrefix, ingressIf.mac);
            if (!addr6)
                return;
            ingressIf.ipv6 = addr6;
            const routerLL = ic.routerLinkLocal ?? ipv6.srcIp;
            if (ic.targetMac) {
                learnIpv6Neighbor(device, ingressIf, routerLL, ic.targetMac);
            }
            if (!device.routes6)
                device.routes6 = [];
            const defIdx = device.routes6.findIndex((r) => {
                const p = parseIpv6Cidr(r.dst);
                return p && p.prefix === 0;
            });
            const defRoute6 = { dst: '::/0', nextHop: routerLL, iface: ingressIf.id };
            if (defIdx !== -1)
                device.routes6[defIdx] = defRoute6;
            else
                device.routes6.push(defRoute6);
            const summary = summarizeFrame({
                id: nextPacketId(),
                ethType: 'IPv6',
                srcMac: ingressIf.mac,
                dstMac: ingressIf.mac,
                ipv6,
            });
            emitDecision(device.id, 'slaac-configured', 'NDP', `SLAAC: ${addr6}`, `Router Advertisement (${ic.raPrefix}) empfangen — ${device.name}:${ingressIf.name} per EUI-64 konfiguriert: ${addr6}, Default-Gateway ${routerLL}`, summary);
            emitCliOutput(device.id, [
                `SLAAC konfiguriert auf ${ingressIf.name}: ${addr6} (Default-Gateway ${routerLL})`,
            ]);
            emit({
                kind: 'state:change',
                reason: `SLAAC-Adresse ${addr6} auf ${device.name}:${ingressIf.name} konfiguriert`,
            });
        }
    }
    /* ------------------------------------------------------------------------
     * Frame Processing per Device Role
     * ------------------------------------------------------------------------ */
    function handleHubReceive(device, ingressIf, frame) {
        let sentCount = 0;
        for (const iface of device.interfaces) {
            if (iface.id === ingressIf.id || !iface.up)
                continue;
            const conn = getLinkForPort(device.id, iface.id);
            if (!conn || !isDataLinkUp(conn.link))
                continue;
            const copy = {
                ...frame,
                id: nextPacketId(),
            };
            if (transmitFrame(device, iface, copy))
                sentCount++;
        }
        emitDecision(device.id, 'flooded', 'ETH', `Hub flutet an ${sentCount} Port${sentCount === 1 ? '' : 's'}`, `Layer-1-Hub empfängt Frame an ${ingressIf.name} und flutet ohne MAC-Prüfung an alle ${sentCount} anderen aktiven Ports`, summarizeFrame(frame));
    }
    function handleSwitchReceive(device, ingressIf, frame, onlyNonIpPorts = false) {
        const summary = summarizeFrame(frame);
        const managedSwitch = isSwitchDevice(device);
        // 1. LAG status check on ingress (mismatched/down LAG member ports do not forward)
        if (managedSwitch && ingressIf.channelGroup !== undefined) {
            const lag = findLagForIface(device.id, ingressIf);
            if (!lag || lag.status !== 'up' || !lag.activeMembers.includes(ingressIf.id)) {
                const lagName = lag?.name ?? `lag${ingressIf.channelGroup}`;
                const stLabel = lag?.status ?? 'down';
                emitDecision(device.id, 'dropped', 'LACP', `LAG ${lagName} (${stLabel})`, `Port ${ingressIf.name} gehört zu Kanal ${lagName} mit Status "${stLabel}" (LACP/LAG-Konflikt oder inaktiv) — Frame verworfen`, summary);
                return;
            }
        }
        // 2. STP ingress check (blocking/disabled ports drop data frames)
        const stp = managedSwitch ? stpStates.get(device.id) : undefined;
        if (managedSwitch && stp && stp.enabled) {
            const stpPort = stp.ports[ingressIf.id];
            if (stpPort && stpPort.state === 'blocking') {
                emitDecision(device.id, 'stp-blocked', 'STP', `STP blockiert (${ingressIf.name})`, `Port ${ingressIf.name} (${stpPort.logicalPort}) ist durch Spanning Tree im Zustand BLOCKING (${stpPort.role}) — Frame zur Schleifenvermeidung verworfen`, summary);
                return;
            }
            if (stpPort && stpPort.state === 'disabled') {
                emitDecision(device.id, 'dropped', 'STP', `STP deaktiviert (${ingressIf.name})`, `Port ${ingressIf.name} (${stpPort.logicalPort}) ist im STP-Zustand DISABLED — Frame verworfen`, summary);
                return;
            }
        }
        // 3. 802.1Q VLAN ingress classification & filtering
        let frameVlan = 1;
        if (managedSwitch) {
            const inMode = getSwitchportMode(ingressIf);
            if (inMode === 'access') {
                if (frame.tagged === true) {
                    emitDecision(device.id, 'vlan-dropped', '802.1Q', `802.1Q-Tag an Access-Port ${ingressIf.name}`, `Access-Port ${ingressIf.name} akzeptiert keine 802.1Q-getaggten Frames (VLAN ${frame.vlanId ?? '?'}) — Frame verworfen`, summary);
                    return;
                }
                frameVlan = getAccessVlan(ingressIf);
            }
            else {
                // Trunk port
                if (frame.tagged === true && frame.vlanId !== undefined) {
                    if (!isVlanAllowedOnPort(ingressIf, frame.vlanId)) {
                        emitDecision(device.id, 'vlan-dropped', '802.1Q', `VLAN ${frame.vlanId} auf Trunk ${ingressIf.name} gesperrt`, `802.1Q-Frame für VLAN ${frame.vlanId} an Trunk-Port ${ingressIf.name} nicht in Allowed-VLANs enthalten — Frame verworfen`, summary);
                        return;
                    }
                    frameVlan = frame.vlanId;
                }
                else {
                    const nativeVlan = getNativeVlan(ingressIf);
                    if (!isVlanAllowedOnPort(ingressIf, nativeVlan)) {
                        emitDecision(device.id, 'vlan-dropped', '802.1Q', `Native VLAN ${nativeVlan} nicht erlaubt`, `Ungetaggtes Frame an Trunk-Port ${ingressIf.name} (Native VLAN ${nativeVlan}) ist nicht in Allowed-VLANs enthalten — Frame verworfen`, summary);
                        return;
                    }
                    frameVlan = nativeVlan;
                }
            }
        }
        // VLAN must exist in the switch's VLAN database (deleted VLAN = port inactive)
        if (managedSwitch && device.vlans && frameVlan !== 1 && !device.vlans.some((v) => v.id === frameVlan)) {
            emitDecision(device.id, 'vlan-dropped', '802.1Q', `VLAN ${frameVlan} existiert nicht`, `VLAN ${frameVlan} fehlt in der VLAN-Datenbank von ${device.name} — Frame an ${ingressIf.name} verworfen (Port inaktiv)`, summary);
            return;
        }
        // 4. Per-VLAN MAC learning on logical ingress port
        const inLogical = managedSwitch ? getLogicalPortId(device.id, ingressIf) : ingressIf.id;
        const macMap = pruneMacMap(device.id);
        if (frame.srcMac !== BROADCAST_MAC) {
            macMap.set(`${frameVlan}|${frame.srcMac}`, {
                vlan: frameVlan,
                mac: frame.srcMac,
                iface: inLogical,
                ifaceId: inLogical,
                ifaceName: inLogical,
                learnedAtMs: timeMs,
                expiresAtMs: timeMs + MAC_TTL_MS,
            });
        }
        const logicalEgress = new Map();
        if (managedSwitch) {
            const devLags = lagGroupMap.get(device.id) ?? [];
            // Active LAG ports
            for (const lag of devLags) {
                if (lag.name === inLogical)
                    continue;
                if (lag.status !== 'up' || lag.activeMembers.length === 0)
                    continue;
                const firstIf = getInterfaceRef(device, lag.activeMembers[0]);
                if (!firstIf)
                    continue;
                if (onlyNonIpPorts && (firstIf.ip || firstIf.ipv6 || firstIf.raPrefix))
                    continue;
                if (stp && stp.enabled) {
                    const stpPort = stp.ports[firstIf.id];
                    if (!stpPort || stpPort.state !== 'forwarding')
                        continue;
                }
                const outMode = getSwitchportMode(firstIf);
                if (outMode === 'access' && getAccessVlan(firstIf) !== frameVlan)
                    continue;
                if (outMode === 'trunk' && !isVlanAllowedOnPort(firstIf, frameVlan))
                    continue;
                logicalEgress.set(lag.name, {
                    logicalPort: lag.name,
                    configIf: firstIf,
                    activePhysIds: lag.activeMembers.slice(),
                });
            }
            // Standalone ports
            for (const iface of device.interfaces) {
                if (isLogicalInterface(iface))
                    continue;
                if (iface.channelGroup !== undefined)
                    continue;
                if (iface.id === inLogical || !iface.up)
                    continue;
                if (onlyNonIpPorts && (iface.ip || iface.ipv6 || iface.raPrefix))
                    continue;
                const conn = getLinkForPort(device.id, iface.id);
                if (!conn || !isDataLinkUp(conn.link))
                    continue;
                if (stp && stp.enabled) {
                    const stpPort = stp.ports[iface.id];
                    if (!stpPort || stpPort.state !== 'forwarding')
                        continue;
                }
                const outMode = getSwitchportMode(iface);
                if (outMode === 'access' && getAccessVlan(iface) !== frameVlan)
                    continue;
                if (outMode === 'trunk' && !isVlanAllowedOnPort(iface, frameVlan))
                    continue;
                logicalEgress.set(iface.id, {
                    logicalPort: iface.id,
                    configIf: iface,
                    activePhysIds: [iface.id],
                });
            }
        }
        else {
            // Unmanaged L2 bridge (e.g. AP)
            for (const iface of device.interfaces) {
                if (iface.id === ingressIf.id || !iface.up)
                    continue;
                if (onlyNonIpPorts && iface.ip)
                    continue;
                const conn = getLinkForPort(device.id, iface.id);
                if (!conn || !isDataLinkUp(conn.link))
                    continue;
                logicalEgress.set(iface.id, {
                    logicalPort: iface.id,
                    configIf: iface,
                    activePhysIds: [iface.id],
                });
            }
        }
        function transmitOutLogical(target) {
            const physId = selectLagMember(target.activePhysIds, frame, device.ext?.lagHash);
            const outIf = getInterfaceRef(device, physId);
            if (!outIf)
                return null;
            let outFrame;
            if (managedSwitch) {
                const outMode = getSwitchportMode(target.configIf);
                if (outMode === 'trunk') {
                    const nativeVlan = getNativeVlan(target.configIf);
                    const isTagged = frameVlan !== nativeVlan;
                    outFrame = {
                        ...frame,
                        id: nextPacketId(),
                        vlanId: frameVlan,
                        tagged: isTagged,
                    };
                }
                else {
                    // Access port strips 802.1Q tag
                    outFrame = {
                        ...frame,
                        id: nextPacketId(),
                        vlanId: undefined,
                        tagged: false,
                    };
                }
            }
            else {
                outFrame = { ...frame, id: nextPacketId() };
            }
            return transmitFrame(device, outIf, outFrame) ? outIf : null;
        }
        const eligibleList = Array.from(logicalEgress.values());
        const vlanLabel = managedSwitch ? ` (VLAN ${frameVlan})` : '';
        // 6a. Broadcast or IPv6 Multicast frame -> flood within VLAN
        if (isBroadcastOrMulticastMac(frame.dstMac)) {
            for (const target of eligibleList) {
                transmitOutLogical(target);
            }
            const isMcast = frame.dstMac !== BROADCAST_MAC;
            emitDecision(device.id, 'flooded', frame.ethType === 'ARP' ? 'ARP' : frame.ethType === 'IPv6' ? 'NDP' : 'ETH', `${isMcast ? 'Multicast' : 'Broadcast'} geflutet (${eligibleList.length} Ports)${vlanLabel}`, `${isMcast ? 'Multicast' : 'Broadcast'}-Ziel-MAC ${frame.dstMac} in VLAN ${frameVlan} — Quell-MAC ${frame.srcMac} an ${inLogical} gelernt, Frame an ${eligibleList.length} aktive VLAN-Ports geflutet`, { ...summary, vlanId: managedSwitch ? frameVlan : summary.vlanId });
            return;
        }
        // 6b. Per-VLAN MAC lookup
        const entry = macMap.get(`${frameVlan}|${frame.dstMac}`);
        if (!entry) {
            for (const target of eligibleList) {
                transmitOutLogical(target);
            }
            emitDecision(device.id, 'flooded', 'ETH', `Unknown-Unicast geflutet (${eligibleList.length} Ports)${vlanLabel}`, `Ziel-MAC ${frame.dstMac} in VLAN ${frameVlan} nicht in MAC-Tabelle — Quell-MAC ${frame.srcMac} an ${inLogical} gelernt, Unknown-Unicast-Flooding`, { ...summary, vlanId: managedSwitch ? frameVlan : summary.vlanId });
            return;
        }
        if (entry.iface === inLogical) {
            emitDecision(device.id, 'dropped', 'ETH', `Gefiltert (Port ${inLogical})`, `Ziel-MAC ${frame.dstMac} (VLAN ${frameVlan}) liegt am selben logischen Port ${inLogical} — Frame wird lokal gefiltert (verworfen)`, { ...summary, vlanId: managedSwitch ? frameVlan : summary.vlanId });
            return;
        }
        const outTarget = logicalEgress.get(entry.iface);
        if (!outTarget) {
            // Determine specific reason why destination port (physical or LAG logical port) is unavailable
            const destLag = managedSwitch
                ? (lagGroupMap.get(device.id) ?? []).find((g) => g.name === entry.iface)
                : undefined;
            if (destLag && destLag.status === 'mismatch') {
                emitDecision(device.id, 'dropped', 'LACP', `Ziel-LAG ${destLag.name} (mismatch)`, `Ziel-LAG ${destLag.name} für MAC ${frame.dstMac} hat Status "mismatch" (LACP/LAG-Konflikt) — Frame verworfen`, summary);
                return;
            }
            const destIf = destLag && destLag.status === 'up' && destLag.activeMembers.length > 0
                ? getInterfaceRef(device, destLag.activeMembers[0])
                : getInterfaceRef(device, entry.iface);
            const destStp = destIf && stp && stp.enabled ? stp.ports[destIf.id] : undefined;
            if (destStp && destStp.state === 'blocking') {
                emitDecision(device.id, 'stp-blocked', 'STP', `Zielport ${entry.iface} STP-blockiert`, `Zielport ${entry.iface} für MAC ${frame.dstMac} ist durch Spanning Tree blockiert (${destStp.role}) — Frame verworfen`, summary);
            }
            else if (managedSwitch &&
                destIf &&
                ((getSwitchportMode(destIf) === 'access' && getAccessVlan(destIf) !== frameVlan) ||
                    (getSwitchportMode(destIf) === 'trunk' && !isVlanAllowedOnPort(destIf, frameVlan)))) {
                emitDecision(device.id, 'vlan-dropped', '802.1Q', `Zielport ${entry.iface} sperrt VLAN ${frameVlan}`, `Zielport ${entry.iface} erlaubt VLAN ${frameVlan} nicht — Frame verworfen`, summary);
            }
            else {
                emitDecision(device.id, 'dropped', 'ETH', `Zielport ${entry.iface} inaktiv`, `Zielport ${entry.iface} für MAC ${frame.dstMac} (VLAN ${frameVlan}) ist nicht aktiv — Frame verworfen`, summary);
            }
            return;
        }
        const usedPhys = transmitOutLogical(outTarget);
        const viaSuffix = usedPhys && usedPhys.id !== outTarget.logicalPort
            ? ` über ${usedPhys.name}`
            : '';
        emitDecision(device.id, 'forwarded', 'ETH', `Unicast → ${outTarget.logicalPort}${vlanLabel}`, `MAC-Eintrag gefunden: ${frame.dstMac} (VLAN ${frameVlan}) liegt an ${outTarget.logicalPort}${viaSuffix} — gezieltes Unicast-Forwarding`, { ...summary, vlanId: managedSwitch ? frameVlan : summary.vlanId });
    }
    function handleLocalIcmp(device, ipv4) {
        const icmp = ipv4.icmp;
        if (!icmp)
            return;
        // Echo Request (Type 8) -> send Echo Reply (Type 0)
        if (icmp.type === 8 && icmp.code === 0) {
            const reply = {
                srcIp: ipv4.dstIp,
                dstIp: ipv4.srcIp,
                ttl: 64,
                protocol: 'ICMP',
                icmp: {
                    type: 0,
                    code: 0,
                    id: icmp.id,
                    seq: icmp.seq,
                },
            };
            originateIpv4(device, ipv4.srcIp, reply);
            return;
        }
        // Echo Reply (Type 0) -> check Ping & Traceroute sessions
        if (icmp.type === 0 && icmp.code === 0) {
            for (const session of pingSessions.values()) {
                if (!session.finished &&
                    session.deviceId === device.id &&
                    session.icmpId === icmp.id &&
                    !session.answeredSeqs.has(icmp.seq)) {
                    const sentAt = session.sentTimes.get(icmp.seq);
                    if (sentAt !== undefined) {
                        const rtt = Math.max(0.1, timeMs - sentAt);
                        session.answeredSeqs.add(icmp.seq);
                        session.received += 1;
                        session.completed += 1;
                        session.rtts.push(rtt);
                        emitCliOutput(device.id, [
                            `64 Bytes von ${ipv4.srcIp}: icmp_seq=${icmp.seq} ttl=${ipv4.ttl} Zeit=${rtt.toFixed(1)} ms`,
                        ]);
                        maybeFinishPing(session);
                        return;
                    }
                }
            }
            for (const trace of traceSessions.values()) {
                if (!trace.finished &&
                    trace.deviceId === device.id &&
                    trace.icmpId === icmp.id &&
                    !trace.answeredHops.has(icmp.seq)) {
                    const sentAt = trace.sentTimes.get(icmp.seq);
                    if (sentAt !== undefined) {
                        const rtt = Math.max(0.1, timeMs - sentAt);
                        trace.answeredHops.add(icmp.seq);
                        trace.finished = true;
                        emitCliOutput(device.id, [
                            `${String(icmp.seq).padStart(2)}  ${ipv4.srcIp.padEnd(15)}  ${rtt.toFixed(1)} ms  [Ziel erreicht]`,
                        ]);
                        return;
                    }
                }
            }
            return;
        }
        // Time Exceeded (Type 11) -> Traceroute hop discovered
        if (icmp.type === 11 && icmp.code === 0) {
            const origId = icmp.origId ?? icmp.id;
            const origSeq = icmp.origSeq ?? icmp.seq;
            for (const trace of traceSessions.values()) {
                if (!trace.finished &&
                    trace.deviceId === device.id &&
                    trace.icmpId === origId &&
                    !trace.answeredHops.has(origSeq)) {
                    const sentAt = trace.sentTimes.get(origSeq);
                    if (sentAt !== undefined) {
                        const rtt = Math.max(0.1, timeMs - sentAt);
                        trace.answeredHops.add(origSeq);
                        trace.consecutiveTimeouts = 0;
                        emitCliOutput(device.id, [
                            `${String(origSeq).padStart(2)}  ${ipv4.srcIp.padEnd(15)}  ${rtt.toFixed(1)} ms`,
                        ]);
                        if (origSeq < trace.maxHops) {
                            trace.currentHop = origSeq + 1;
                            scheduleItem({
                                timeMs: timeMs + 20,
                                kind: 'trace-probe',
                                sessionId: trace.id,
                                hop: trace.currentHop,
                            });
                        }
                        else {
                            trace.finished = true;
                            emitCliOutput(device.id, [`Maximale Hop-Anzahl (${trace.maxHops}) erreicht.`]);
                        }
                        return;
                    }
                }
            }
            return;
        }
        // Destination Unreachable (Type 3)
        if (icmp.type === 3) {
            const origId = icmp.origId ?? icmp.id;
            const origSeq = icmp.origSeq ?? icmp.seq;
            for (const session of pingSessions.values()) {
                if (!session.finished &&
                    session.deviceId === device.id &&
                    session.icmpId === origId &&
                    !session.answeredSeqs.has(origSeq)) {
                    session.answeredSeqs.add(origSeq);
                    session.completed += 1;
                    emitCliOutput(device.id, [
                        `Von ${ipv4.srcIp} icmp_seq=${origSeq}: Ziel nicht erreichbar (ICMP Type 3 Code ${icmp.code})`,
                    ]);
                    maybeFinishPing(session);
                    return;
                }
            }
            for (const trace of traceSessions.values()) {
                if (!trace.finished &&
                    trace.deviceId === device.id &&
                    trace.icmpId === origId &&
                    !trace.answeredHops.has(origSeq)) {
                    trace.answeredHops.add(origSeq);
                    trace.finished = true;
                    emitCliOutput(device.id, [
                        `${String(origSeq).padStart(2)}  ${ipv4.srcIp.padEnd(15)}  !N (Ziel nicht erreichbar)`,
                    ]);
                    return;
                }
            }
        }
    }
    function handleL3Receive(device, rawIngressIf, frame) {
        const summary = summarizeFrame(frame);
        let ingressIf = rawIngressIf;
        // 802.1Q tagged frame dispatch to ROAS subinterface (parentId + vlanId)
        if (frame.tagged === true) {
            const subIf = frame.vlanId !== undefined
                ? device.interfaces.find((i) => i.parentId === rawIngressIf.id && i.vlanId === frame.vlanId && i.up)
                : undefined;
            if (!subIf) {
                emitDecision(device.id, 'vlan-dropped', '802.1Q', `802.1Q-Tag verworfen (${rawIngressIf.name})`, `Schnittstelle ${rawIngressIf.name} auf ${device.name} besitzt kein aktives Subinterface für VLAN ${frame.vlanId ?? '?'} — Frame verworfen`, summary);
                return;
            }
            ingressIf = subIf;
        }
        // L2 MAC destination filter (accept unicast to ingressIf, broadcast, and IPv6 multicast)
        if (!isBroadcastOrMulticastMac(frame.dstMac) &&
            frame.dstMac !== ingressIf.mac &&
            !vrrpMasteredOn(device, ingressIf).some((g) => g.virtualMac === frame.dstMac)) {
            emitDecision(device.id, 'dropped', 'ETH', 'Fremde Ziel-MAC', `Ziel-MAC ${frame.dstMac} stimmt nicht mit Schnittstelle ${ingressIf.name} (${ingressIf.mac}) überein — Frame verworfen`, summary);
            return;
        }
        // ARP processing
        if (frame.ethType === 'ARP' && frame.arp) {
            const arp = frame.arp;
            if (arp.op === 'request') {
                // Addresses this interface answers for: its own IP, a VRRP virtual IP while master,
                // and static NAT outside addresses on the NAT outside interface.
                const vrrpOwned = vrrpMasteredOn(device, ingressIf).find((g) => g.vip === arp.targetIp);
                const natOutside = device.nat?.enabled &&
                    (device.nat.outsideIface === ingressIf.id || device.nat.outsideIface === ingressIf.name) &&
                    (device.ext?.natStatic ?? []).some((m) => m.outside === arp.targetIp);
                const answerIp = ingressIf.ip && arp.targetIp === ingressIf.ip
                    ? ingressIf.ip
                    : vrrpOwned || natOutside
                        ? arp.targetIp
                        : undefined;
                const answerMac = vrrpOwned ? vrrpOwned.virtualMac : ingressIf.mac;
                if (answerIp) {
                    learnArp(device, ingressIf, arp.senderIp, arp.senderMac);
                    const replyFrame = {
                        id: nextPacketId(),
                        ethType: 'ARP',
                        srcMac: answerMac,
                        dstMac: arp.senderMac,
                        arp: {
                            op: 'reply',
                            senderMac: answerMac,
                            senderIp: answerIp,
                            targetMac: arp.senderMac,
                            targetIp: arp.senderIp,
                        },
                    };
                    emitDecision(device.id, 'arp-reply', 'ARP', `ARP-Reply für ${answerIp}`, vrrpOwned
                        ? `ARP-Request für die virtuelle IP ${answerIp} (VRRP-Gruppe ${vrrpOwned.group}): ${device.name} ist Master und antwortet mit der virtuellen MAC ${answerMac}`
                        : answerIp === ingressIf.ip
                            ? `ARP-Request für eigene Adresse ${answerIp} von ${arp.senderIp}: sende Unicast-ARP-Reply (${answerMac})`
                            : `ARP-Request für die statische NAT-Adresse ${answerIp}: ${device.name} antwortet stellvertretend (${answerMac})`, summarizeFrame(replyFrame));
                    transmitFrame(device, ingressIf, replyFrame);
                }
                else {
                    // Refresh existing ARP cache entry if sender is known
                    const map = pruneArpMap(device.id);
                    if (map.has(arp.senderIp)) {
                        learnArp(device, ingressIf, arp.senderIp, arp.senderMac);
                    }
                }
                return;
            }
            if (arp.op === 'reply') {
                learnArp(device, ingressIf, arp.senderIp, arp.senderMac);
                emitDecision(device.id, 'delivered', 'ARP', `ARP gelernt: ${arp.senderIp}`, `ARP-Reply empfangen: ${arp.senderIp} → ${arp.senderMac} über ${ingressIf.name} im ARP-Cache gespeichert`, summary);
                return;
            }
            return;
        }
        // IPv6 processing
        if (frame.ethType === 'IPv6' && frame.ipv6) {
            const ipv6 = frame.ipv6;
            const ic = ipv6.icmpv6;
            // NDP Neighbor Solicitation (NS)
            if (ipv6.protocol === 'NDP' && ic && ic.type === 'ns' && ic.targetIp) {
                const canonicalTarget = compressIpv6(ic.targetIp) ?? ic.targetIp;
                const ifGlobal = ingressIf.ipv6 ? parseIpv6Cidr(ingressIf.ipv6)?.ip : undefined;
                const ifLL = ingressIf.ipv6LinkLocal ?? macToLinkLocal(ingressIf.mac);
                if (canonicalTarget === ifGlobal || canonicalTarget === ifLL) {
                    if (ic.targetMac && isValidIpv6(ipv6.srcIp)) {
                        learnIpv6Neighbor(device, ingressIf, ipv6.srcIp, ic.targetMac);
                    }
                    const naFrame = {
                        id: nextPacketId(),
                        ethType: 'IPv6',
                        srcMac: ingressIf.mac,
                        dstMac: frame.srcMac,
                        ipv6: {
                            srcIp: canonicalTarget,
                            dstIp: ipv6.srcIp,
                            hopLimit: 255,
                            protocol: 'NDP',
                            icmpv6: {
                                type: 'na',
                                targetIp: canonicalTarget,
                                targetMac: ingressIf.mac,
                            },
                        },
                    };
                    emitDecision(device.id, 'arp-reply', 'NDP', `NDP NA für ${canonicalTarget}`, `NDP Neighbor Solicitation für eigene IPv6-Adresse ${canonicalTarget} — sende Neighbor Advertisement (${ingressIf.mac})`, summarizeFrame(naFrame));
                    transmitFrame(device, ingressIf, naFrame);
                }
                return;
            }
            // NDP Neighbor Advertisement (NA)
            if (ipv6.protocol === 'NDP' && ic && ic.type === 'na' && ic.targetIp && ic.targetMac) {
                learnIpv6Neighbor(device, ingressIf, ic.targetIp, ic.targetMac);
                emitDecision(device.id, 'delivered', 'NDP', `NDP gelernt: ${ic.targetIp}`, `NDP Neighbor Advertisement empfangen: ${ic.targetIp} → ${ic.targetMac} über ${ingressIf.name} gespeichert`, summary);
                return;
            }
            // SLAAC RS / RA (link-local multicast, never forwarded)
            if (ipv6.protocol === 'NDP' && ic && (ic.type === 'rs' || ic.type === 'ra')) {
                handleLocalIcmpv6(device, ingressIf, ipv6);
                return;
            }
            // Opportunistically learn NDP neighbor for direct same-prefix or link-local senders
            if (isValidIpv6(ipv6.srcIp) &&
                (isIpv6LinkLocal(ipv6.srcIp) ||
                    (ingressIf.ipv6 && ipv6InPrefix(ipv6.srcIp, ingressIf.ipv6)))) {
                learnIpv6Neighbor(device, ingressIf, ipv6.srcIp, frame.srcMac);
            }
            // Ingress ACL check for IPv6
            const aclProto6 = ipv6.protocol === 'TCP'
                ? 'tcp'
                : ipv6.protocol === 'UDP' || ipv6.protocol === 'DNS'
                    ? 'udp'
                    : 'ipv6';
            if (!evaluateAcl(device, ingressIf, 'in', {
                isIpv6: true,
                protocol: aclProto6,
                srcIp: ipv6.srcIp,
                dstIp: ipv6.dstIp,
                dstPort: ipv6.dstPort,
            }, summary)) {
                return;
            }
            const canonicalDst6 = compressIpv6(ipv6.dstIp) ?? ipv6.dstIp;
            const isLocal6 = isIpv6Loopback(canonicalDst6) ||
                device.interfaces.some((i) => {
                    if (!i.up)
                        return false;
                    const g = i.ipv6 ? parseIpv6Cidr(i.ipv6)?.ip : undefined;
                    const ll = getInterfaceLinkLocal(device, i);
                    return canonicalDst6 === g || canonicalDst6 === ll;
                });
            if (isLocal6) {
                emitDecision(device.id, 'delivered', ipv6.protocol, `Zugestellt: ${summary.label}`, `IPv6-Ziel ${canonicalDst6} ist lokale Adresse auf ${device.name} — Paket erfolgreich zugestellt`, summary);
                if (ipv6.protocol === 'ICMPv6') {
                    handleLocalIcmpv6(device, ingressIf, ipv6);
                }
                else if (ipv6.protocol === 'TCP' && ipv6.tcp) {
                    handleLocalTcp(device, ipv6.srcIp, ipv6.dstIp, ipv6.srcPort ?? 0, ipv6.dstPort ?? 0, ipv6.tcp, true);
                }
                return;
            }
            if (device.type === 'pc' || device.type === 'server' || device.type === 'switch') {
                emitDecision(device.id, 'dropped', 'IPv6', 'Kein IPv6-Forwarding', `${device.type === 'switch' ? 'Layer-2-Switch' : 'Endgerät'} ${device.name} führt kein IPv6-Forwarding durch — Paket an ${canonicalDst6} verworfen`, summary);
                return;
            }
            if (device.ext?.ipv6Forwarding === false) {
                emitDecision(device.id, 'dropped', 'IPv6', 'IPv6-Forwarding aus', `${device.name} hat IPv6-Forwarding ausgeschaltet (set ipv6 forwarding disable): Paket an ${canonicalDst6} wird nicht geroutet`, summary);
                return;
            }
            const nextHopLimit = ipv6.hopLimit - 1;
            if (nextHopLimit <= 0) {
                emitDecision(device.id, 'ttl-exceeded', 'ICMPv6', 'Hop-Limit auf 0 gefallen', `IPv6 Hop-Limit auf 0 gefallen — sende ICMPv6 Time Exceeded an ${ipv6.srcIp}`, summary);
                sendIcmpv6Error(device, ingressIf, ipv6, 'time-exceeded');
                return;
            }
            const resolved6 = lookupRoute6(device, canonicalDst6);
            if (!resolved6) {
                emitDecision(device.id, 'unreachable', 'ICMPv6', `Keine IPv6-Route zu ${canonicalDst6}`, `Keine passende IPv6-Route zu ${canonicalDst6} gefunden — sende ICMPv6 Destination Unreachable an ${ipv6.srcIp}`, summary);
                sendIcmpv6Error(device, ingressIf, ipv6, 'unreachable');
                return;
            }
            const { route: route6, outIface: outIf6, nextHopIp6 } = resolved6;
            if (!isInterfaceOperational(device, outIf6)) {
                emitDecision(device.id, 'dropped', 'IPv6', `Ausgangslink ${outIf6.name} inaktiv`, `IPv6-Route über ${outIf6.name} gefunden, aber Schnittstelle oder Link ist inaktiv — Paket verworfen`, summary);
                sendIcmpv6Error(device, ingressIf, ipv6, 'unreachable');
                return;
            }
            // Egress ACL check for IPv6
            if (!evaluateAcl(device, outIf6, 'out', {
                isIpv6: true,
                protocol: aclProto6,
                srcIp: ipv6.srcIp,
                dstIp: ipv6.dstIp,
                dstPort: ipv6.dstPort,
            }, summary)) {
                return;
            }
            const fwd6 = { ...ipv6, hopLimit: nextHopLimit };
            const routeKindLabel = route6.type === 'ospf'
                ? 'OSPF-IPv6-Route'
                : route6.type === 'static'
                    ? 'Statische IPv6-Route'
                    : 'Direkt verbundenes IPv6-Präfix';
            emitDecision(device.id, 'forwarded', ipv6.protocol, `Weitergeleitet → ${outIf6.name}`, `${routeKindLabel} ${route6.dst} über ${route6.nextHop ?? outIf6.name} gefunden (Hop-Limit→${nextHopLimit})`, { ...summary, ttl: nextHopLimit });
            sendIpv6ViaInterface(device, outIf6, nextHopIp6, fwd6);
            return;
        }
        // IPv4 processing
        if (frame.ethType === 'IPv4' && frame.ipv4) {
            let ipv4 = frame.ipv4;
            // Opportunistically learn/refresh ARP for direct same-subnet senders
            if (ingressIf.ip && ingressIf.mask && isInSubnet(ipv4.srcIp, ingressIf.ip, ingressIf.mask)) {
                learnArp(device, ingressIf, ipv4.srcIp, frame.srcMac);
            }
            // Ingress ACL check (IPv4)
            const aclProto4 = ipv4.protocol === 'ICMP'
                ? 'icmp'
                : ipv4.protocol === 'TCP'
                    ? 'tcp'
                    : ipv4.protocol === 'UDP' || ipv4.protocol === 'DNS' || ipv4.protocol === 'DHCP'
                        ? 'udp'
                        : 'ip';
            if (!evaluateAcl(device, ingressIf, 'in', {
                isIpv6: false,
                protocol: aclProto4,
                srcIp: ipv4.srcIp,
                dstIp: ipv4.dstIp,
                dstPort: ipv4.dstPort,
            }, summary)) {
                return;
            }
            // DHCP is ordinary UDP 67/68: the ingress ACL above applies, then local handling
            // Relayed (unicast) DHCP for another router is ordinary transit traffic
            if (ipv4.protocol === 'DHCP' &&
                ipv4.dhcp &&
                (!isL3RouterDevice(device) ||
                    ipv4.dstIp === '255.255.255.255' ||
                    device.interfaces.some((i) => i.ip === ipv4.dstIp))) {
                handleLocalDhcp(device, ingressIf, ipv4);
                return;
            }
            // Inbound NAT/PAT translation BEFORE local delivery check
            const natIn = applyNatInbound(device, ingressIf, ipv4, summary);
            ipv4 = natIn.ipv4;
            // Check local delivery (any UP interface on this device owns dstIp)
            const isLocal = !natIn.translated &&
                (isLoopbackIp(ipv4.dstIp) ||
                    device.interfaces.some((i) => i.up && i.ip === ipv4.dstIp) ||
                    vrrpMasteredOn(device).some((g) => g.vip === ipv4.dstIp));
            if (isLocal) {
                emitDecision(device.id, 'delivered', ipv4.protocol, `Zugestellt: ${summary.label}`, `Ziel-IP ${ipv4.dstIp} ist lokale Adresse auf ${device.name} — Paket erfolgreich zugestellt`, summary);
                if (ipv4.protocol === 'ICMP') {
                    handleLocalIcmp(device, ipv4);
                }
                else if (ipv4.protocol === 'DNS') {
                    handleLocalDns(device, ipv4);
                }
                else if (ipv4.protocol === 'TCP' && ipv4.tcp) {
                    handleLocalTcp(device, ipv4.srcIp, ipv4.dstIp, ipv4.srcPort ?? 0, ipv4.dstPort ?? 0, ipv4.tcp, false);
                }
                return;
            }
            // Transit packet: hosts do not route
            if (device.type === 'pc' || device.type === 'server' || device.type === 'switch') {
                emitDecision(device.id, 'dropped', 'IPv4', 'Kein IP-Forwarding', `${device.type === 'switch' ? 'Layer-2-Switch' : 'Endgerät'} ${device.name} führt kein IP-Forwarding durch — Paket an ${ipv4.dstIp} verworfen`, summary);
                return;
            }
            // Decrement TTL
            const nextTtl = ipv4.ttl - 1;
            if (nextTtl <= 0) {
                emitDecision(device.id, 'ttl-exceeded', 'ICMP', 'TTL auf 0 gefallen', `TTL auf 0 gefallen — sende ICMP Time Exceeded (Type 11) an ${ipv4.srcIp}`, summary);
                sendIcmpError(device, ingressIf, ipv4, 11, 0);
                return;
            }
            // Longest Prefix Match routing lookup
            const resolved = lookupRoute(device, ipv4.dstIp);
            if (!resolved) {
                emitDecision(device.id, 'unreachable', 'ICMP', `Keine Route zu ${ipv4.dstIp}`, `Keine passende Route zu ${ipv4.dstIp} gefunden — sende ICMP Destination Unreachable (Type 3) an ${ipv4.srcIp}`, summary);
                sendIcmpError(device, ingressIf, ipv4, 3, 0);
                return;
            }
            const { route, outIface, nextHopIp } = resolved;
            if (!isInterfaceOperational(device, outIface)) {
                emitDecision(device.id, 'dropped', 'IPv4', `Ausgangslink ${outIface.name} inaktiv`, `Route über ${outIface.name} gefunden, aber Schnittstelle oder Link ist inaktiv — Paket verworfen`, summary);
                sendIcmpError(device, ingressIf, ipv4, 3, 1);
                return;
            }
            // Outbound NAT/PAT translation
            let forwardedIpv4 = { ...ipv4, ttl: nextTtl };
            forwardedIpv4 = applyNatOutbound(device, ingressIf, outIface, forwardedIpv4, summary);
            // Egress ACL check (IPv4)
            if (!evaluateAcl(device, outIface, 'out', {
                isIpv6: false,
                protocol: aclProto4,
                srcIp: forwardedIpv4.srcIp,
                dstIp: forwardedIpv4.dstIp,
                dstPort: forwardedIpv4.dstPort,
            }, { ...summary, srcIp: forwardedIpv4.srcIp, dstIp: forwardedIpv4.dstIp, ttl: nextTtl })) {
                return;
            }
            const reason = route.type === 'ospf'
                ? `OSPF-Route ${route.dst}/${route.prefix} (Kosten ${route.metric}, AD 110) über ${route.nextHop ?? outIface.name} gefunden (TTL→${nextTtl})`
                : route.type === 'static'
                    ? `Statische Route ${route.dst}/${route.prefix} über ${route.nextHop ?? outIface.name} gefunden (Longest Prefix Match, TTL→${nextTtl})`
                    : `Direkt verbundenes Netz ${route.dst}/${route.prefix} an ${outIface.name} gefunden (Longest Prefix Match, TTL→${nextTtl})`;
            emitDecision(device.id, 'forwarded', forwardedIpv4.protocol, `Weitergeleitet → ${outIface.name}`, reason, {
                ...summary,
                srcIp: forwardedIpv4.srcIp,
                dstIp: forwardedIpv4.dstIp,
                ttl: nextTtl,
                ...(forwardedIpv4.natTranslated ? { natTranslated: forwardedIpv4.natTranslated } : {}),
            });
            sendIpv4ViaInterface(device, outIface, nextHopIp, forwardedIpv4);
        }
    }
    function handleFrameDeliver(item) {
        const device = getDeviceRef(item.toDeviceId);
        if (!device)
            return;
        const link = topology.links.find((l) => l.id === item.linkId);
        const ingressIf = getInterfaceRef(device, item.toIfaceId);
        if (!ingressIf)
            return;
        const summary = summarizeFrame(item.frame);
        emit({
            kind: 'packet:rx',
            deviceId: device.id,
            ifaceId: ingressIf.id,
            packet: summary,
        });
        if (!isDevicePowered(device)) {
            emitDecision(device.id, 'dropped', 'ETH', 'Gerät stromlos', `Gerät ${device.name} ist ausgeschaltet (stromlos) — Frame verworfen`, summary);
            return;
        }
        if (!link || !isDataLinkUp(link)) {
            emitDecision(device.id, 'dropped', 'ETH', 'Link unterbrochen', `Link ${item.linkId} wurde während der Übertragung getrennt — Frame verworfen`, summary);
            return;
        }
        if (!ingressIf.up) {
            emitDecision(device.id, 'dropped', 'ETH', `Port ${ingressIf.name} inaktiv`, `Eingangsschnittstelle ${ingressIf.name} auf ${device.name} ist administrativ DOWN — Frame verworfen`, summary);
            return;
        }
        if (device.type === 'hub') {
            handleHubReceive(device, ingressIf, item.frame);
            return;
        }
        if (!passesPortProtection(device, ingressIf, item.frame))
            return;
        const hasMgmtSvi = device.type === 'switch' && device.interfaces.some((i) => i.isSvi && i.up);
        if ((device.type === 'switch' && !hasMgmtSvi) || device.type === 'ap') {
            handleSwitchReceive(device, ingressIf, item.frame, false);
            return;
        }
        // An L2 switch with a management SVI takes the same path as an L3 switch; it never
        // routes (isL3RouterDevice is false), it only answers traffic for its own address.
        if (device.type === 'l3switch' || hasMgmtSvi) {
            // Routed physical port on L3 switch
            if (ingressIf.ip || ingressIf.ipv6 || ingressIf.raPrefix) {
                handleL3Receive(device, ingressIf, item.frame);
                return;
            }
            // Switchport on L3 switch: check LAG/STP/VLAN and see if an SVI should handle this frame
            const hasSvis = device.interfaces.some((i) => i.isSvi && i.up);
            if (hasSvis) {
                if (!isSwitchPortForwarding(device, ingressIf)) {
                    handleSwitchReceive(device, ingressIf, item.frame, true);
                    return;
                }
                const frameVlan = ingressVlan(ingressIf, item.frame);
                if (frameVlan !== null) {
                    // A deleted VLAN takes its SVI down: no delivery, no MAC learning
                    const svi = device.interfaces.find((i) => i.isSvi && i.vlanId === frameVlan && isInterfaceOperational(device, i));
                    if (svi) {
                        // Learn source MAC on ingress logical port in frameVlan
                        const inLogical = getLogicalPortId(device.id, ingressIf);
                        const macMap = pruneMacMap(device.id);
                        if (!isBroadcastOrMulticastMac(item.frame.srcMac)) {
                            macMap.set(`${frameVlan}|${item.frame.srcMac}`, {
                                vlan: frameVlan,
                                mac: item.frame.srcMac,
                                iface: inLogical,
                                ifaceId: inLogical,
                                ifaceName: inLogical,
                                learnedAtMs: timeMs,
                                expiresAtMs: timeMs + MAC_TTL_MS,
                            });
                        }
                        const untaggedForSvi = {
                            ...item.frame,
                            vlanId: frameVlan,
                            tagged: false,
                        };
                        // Unicast specifically to the SVI's MAC -> terminate on SVI (do not L2 switch)
                        if (item.frame.dstMac === svi.mac ||
                            vrrpMasteredOn(device, svi).some((g) => g.virtualMac === item.frame.dstMac)) {
                            handleL3Receive(device, svi, untaggedForSvi);
                            return;
                        }
                        // Broadcast / Multicast -> L2 flood within VLAN AND deliver copy to SVI
                        if (isBroadcastOrMulticastMac(item.frame.dstMac)) {
                            handleSwitchReceive(device, ingressIf, item.frame, true);
                            handleL3Receive(device, svi, untaggedForSvi);
                            return;
                        }
                    }
                }
                handleSwitchReceive(device, ingressIf, item.frame, true);
                return;
            }
            const liveIf = (i) => i.up && (!i.isSvi || isInterfaceOperational(device, i));
            const ownMac = device.interfaces.some((i) => liveIf(i) && i.mac === item.frame.dstMac);
            const isArpForSelf = item.frame.ethType === 'ARP' &&
                item.frame.arp?.op === 'request' &&
                device.interfaces.some((i) => liveIf(i) && i.ip === item.frame.arp?.targetIp);
            if (!ingressIf.ip && !ownMac && !isArpForSelf) {
                handleSwitchReceive(device, ingressIf, item.frame, true);
                return;
            }
        }
        handleL3Receive(device, ingressIf, item.frame);
    }
    /* ------------------------------------------------------------------------
     * Ping & Traceroute Execution Handlers
     * ------------------------------------------------------------------------ */
    function maybeFinishPing(session) {
        if (session.finished || session.completed < session.count)
            return;
        session.finished = true;
        const lossPct = Math.round(((session.sent - session.received) / Math.max(1, session.sent)) * 100);
        const lines = [
            `--- ${session.dstIp} Ping-Statistik ---`,
            `${session.sent} Pakete gesendet, ${session.received} empfangen, ${lossPct}% Paketverlust`,
        ];
        if (session.rtts.length > 0) {
            const min = Math.min(...session.rtts).toFixed(1);
            const max = Math.max(...session.rtts).toFixed(1);
            const avg = (session.rtts.reduce((a, b) => a + b, 0) / session.rtts.length).toFixed(1);
            lines.push(`RTT min/avg/max = ${min}/${avg}/${max} ms`);
        }
        emitCliOutput(session.deviceId, lines);
    }
    function handlePingProbe(item) {
        const session = pingSessions.get(item.sessionId);
        if (!session || session.finished)
            return;
        const device = getDeviceRef(session.deviceId);
        if (!device) {
            session.finished = true;
            return;
        }
        session.sent += 1;
        session.sentTimes.set(item.probeSeq, timeMs);
        if (session.isIpv6) {
            const canonicalDst = compressIpv6(session.dstIp) ?? session.dstIp;
            const isSelf6 = isIpv6Loopback(canonicalDst) ||
                device.interfaces.some((i) => {
                    if (!i.up)
                        return false;
                    const g = i.ipv6 ? parseIpv6Cidr(i.ipv6)?.ip : undefined;
                    return canonicalDst === g || canonicalDst === getInterfaceLinkLocal(device, i);
                });
            if (isSelf6) {
                const selfFrame = {
                    id: nextPacketId(),
                    ethType: 'IPv6',
                    srcMac: device.interfaces[0]?.mac ?? '02:00:00:00:00:00',
                    dstMac: device.interfaces[0]?.mac ?? '02:00:00:00:00:00',
                    ipv6: {
                        srcIp: canonicalDst,
                        dstIp: canonicalDst,
                        hopLimit: 64,
                        protocol: 'ICMPv6',
                        icmpv6: { type: 'echo-reply', id: session.icmpId, seq: item.probeSeq },
                    },
                };
                emitDecision(device.id, 'delivered', 'ICMPv6', `IPv6 Loopback-Reply #${item.probeSeq}`, `IPv6-Ziel ${canonicalDst} ist lokal auf ${device.name} — sofortige Loopback-Antwort`, summarizeFrame(selfFrame));
                session.answeredSeqs.add(item.probeSeq);
                session.received += 1;
                session.completed += 1;
                session.rtts.push(0.1);
                emitCliOutput(device.id, [
                    `64 Bytes von ${canonicalDst}: icmp_seq=${item.probeSeq} hlim=64 Zeit=0.1 ms`,
                ]);
                maybeFinishPing(session);
            }
            else {
                const ok = originateIpv6(device, canonicalDst, {
                    srcIp: '',
                    dstIp: canonicalDst,
                    hopLimit: session.ttl,
                    protocol: 'ICMPv6',
                    icmpv6: {
                        type: 'echo-request',
                        id: session.icmpId,
                        seq: item.probeSeq,
                    },
                });
                if (!ok) {
                    session.answeredSeqs.add(item.probeSeq);
                    session.completed += 1;
                    emitCliOutput(device.id, [
                        `icmp_seq=${item.probeSeq}: IPv6-Netzwerk/Ziel nicht erreichbar (${canonicalDst})`,
                    ]);
                    maybeFinishPing(session);
                }
                else {
                    scheduleItem({
                        timeMs: timeMs + session.timeoutMs,
                        kind: 'ping-timeout',
                        sessionId: session.id,
                        probeSeq: item.probeSeq,
                    });
                }
            }
        }
        else {
            // Localhost / self-IP ping
            const isSelf = isLoopbackIp(session.dstIp) ||
                device.interfaces.some((i) => i.up && i.ip === session.dstIp);
            if (isSelf) {
                const selfFrame = {
                    id: nextPacketId(),
                    ethType: 'IPv4',
                    srcMac: device.interfaces[0]?.mac ?? '02:00:00:00:00:00',
                    dstMac: device.interfaces[0]?.mac ?? '02:00:00:00:00:00',
                    ipv4: {
                        srcIp: session.dstIp,
                        dstIp: session.dstIp,
                        ttl: 64,
                        protocol: 'ICMP',
                        icmp: { type: 0, code: 0, id: session.icmpId, seq: item.probeSeq },
                    },
                };
                emitDecision(device.id, 'delivered', 'ICMP', `Loopback-Reply #${item.probeSeq}`, `Ziel ${session.dstIp} ist lokal auf ${device.name} — sofortige Loopback-Antwort`, summarizeFrame(selfFrame));
                session.answeredSeqs.add(item.probeSeq);
                session.received += 1;
                session.completed += 1;
                session.rtts.push(0.1);
                emitCliOutput(device.id, [
                    `64 Bytes von ${session.dstIp}: icmp_seq=${item.probeSeq} ttl=64 Zeit=0.1 ms`,
                ]);
                maybeFinishPing(session);
            }
            else {
                const ok = originateIpv4(device, session.dstIp, {
                    srcIp: '',
                    dstIp: session.dstIp,
                    ttl: session.ttl,
                    protocol: 'ICMP',
                    icmp: {
                        type: 8,
                        code: 0,
                        id: session.icmpId,
                        seq: item.probeSeq,
                    },
                });
                if (!ok) {
                    session.answeredSeqs.add(item.probeSeq);
                    session.completed += 1;
                    emitCliOutput(device.id, [
                        `icmp_seq=${item.probeSeq}: Netzwerk/Ziel nicht erreichbar (${session.dstIp})`,
                    ]);
                    maybeFinishPing(session);
                }
                else {
                    scheduleItem({
                        timeMs: timeMs + session.timeoutMs,
                        kind: 'ping-timeout',
                        sessionId: session.id,
                        probeSeq: item.probeSeq,
                    });
                }
            }
        }
        if (!session.finished && item.probeSeq < session.count) {
            scheduleItem({
                timeMs: timeMs + session.intervalMs,
                kind: 'ping-probe',
                sessionId: session.id,
                probeSeq: item.probeSeq + 1,
            });
        }
    }
    function handlePingTimeout(item) {
        const session = pingSessions.get(item.sessionId);
        if (!session || session.finished)
            return;
        if (session.answeredSeqs.has(item.probeSeq))
            return;
        session.answeredSeqs.add(item.probeSeq);
        session.completed += 1;
        emitCliOutput(session.deviceId, [
            `Zeitüberschreitung für icmp_seq=${item.probeSeq} (Ziel ${session.dstIp})`,
        ]);
        maybeFinishPing(session);
    }
    function handleTraceProbe(item) {
        const trace = traceSessions.get(item.sessionId);
        if (!trace || trace.finished)
            return;
        const device = getDeviceRef(trace.deviceId);
        if (!device) {
            trace.finished = true;
            return;
        }
        trace.sentTimes.set(item.hop, timeMs);
        const isSelf = isLoopbackIp(trace.dstIp) ||
            device.interfaces.some((i) => i.up && i.ip === trace.dstIp);
        if (isSelf) {
            trace.answeredHops.add(item.hop);
            trace.finished = true;
            emitCliOutput(device.id, [
                `${String(item.hop).padStart(2)}  ${trace.dstIp.padEnd(15)}  0.1 ms  [lokales Ziel]`,
            ]);
            return;
        }
        const ok = originateIpv4(device, trace.dstIp, {
            srcIp: '',
            dstIp: trace.dstIp,
            ttl: item.hop,
            protocol: 'ICMP',
            icmp: {
                type: 8,
                code: 0,
                id: trace.icmpId,
                seq: item.hop,
            },
        });
        if (!ok) {
            trace.finished = true;
            emitCliOutput(device.id, [
                `${String(item.hop).padStart(2)}  *  Keine Route zu ${trace.dstIp}`,
            ]);
            return;
        }
        scheduleItem({
            timeMs: timeMs + trace.timeoutMs,
            kind: 'trace-timeout',
            sessionId: trace.id,
            hop: item.hop,
        });
    }
    function handleTraceTimeout(item) {
        const trace = traceSessions.get(item.sessionId);
        if (!trace || trace.finished)
            return;
        if (trace.answeredHops.has(item.hop))
            return;
        trace.answeredHops.add(item.hop);
        trace.consecutiveTimeouts += 1;
        emitCliOutput(trace.deviceId, [
            `${String(item.hop).padStart(2)}  *               Zeitüberschreitung`,
        ]);
        if (trace.consecutiveTimeouts >= 3) {
            trace.finished = true;
            emitCliOutput(trace.deviceId, ['Traceroute abgebrochen (3 aufeinanderfolgende Zeitüberschreitungen).']);
            return;
        }
        if (item.hop < trace.maxHops) {
            trace.currentHop = item.hop + 1;
            scheduleItem({
                timeMs: timeMs + 20,
                kind: 'trace-probe',
                sessionId: trace.id,
                hop: trace.currentHop,
            });
        }
        else {
            trace.finished = true;
            emitCliOutput(trace.deviceId, [`Maximale Hop-Anzahl (${trace.maxHops}) erreicht.`]);
        }
    }
    function handleArpTimeout(item) {
        arpInFlight.get(item.deviceId)?.delete(item.targetIp);
        const devPending = pendingArp.get(item.deviceId);
        const buffered = devPending?.get(item.targetIp);
        if (!buffered || buffered.length === 0)
            return;
        devPending.delete(item.targetIp);
        const device = getDeviceRef(item.deviceId);
        const sample = buffered[0];
        const iface = device ? getInterfaceRef(device, sample.outIfaceId) : undefined;
        const dummyFrame = {
            id: nextPacketId(),
            ethType: 'IPv4',
            srcMac: iface?.mac ?? '02:00:00:00:00:00',
            dstMac: BROADCAST_MAC,
            ipv4: sample.ipv4,
        };
        emitDecision(item.deviceId, 'dropped', 'ARP', `ARP-Timeout für ${item.targetIp}`, `ARP-Zeitüberschreitung für ${item.targetIp} — ${buffered.length} gepufferte(s) Paket(e) verworfen`, summarizeFrame(dummyFrame));
    }
    function handleNdpTimeout(item) {
        ndpInFlight.get(item.deviceId)?.delete(item.targetIp);
        const devPending = pendingNdp.get(item.deviceId);
        const buffered = devPending?.get(item.targetIp);
        if (!buffered || buffered.length === 0)
            return;
        devPending.delete(item.targetIp);
        const device = getDeviceRef(item.deviceId);
        const sample = buffered[0];
        const iface = device ? getInterfaceRef(device, sample.outIfaceId) : undefined;
        const dummyFrame = {
            id: nextPacketId(),
            ethType: 'IPv6',
            srcMac: iface?.mac ?? '02:00:00:00:00:00',
            dstMac: '33:33:ff:00:00:01',
            ipv6: sample.ipv6,
        };
        emitDecision(item.deviceId, 'dropped', 'NDP', `NDP-Timeout für ${item.targetIp}`, `NDP-Zeitüberschreitung für ${item.targetIp} — ${buffered.length} gepufferte(s) IPv6-Paket(e) verworfen`, summarizeFrame(dummyFrame));
    }
    function handleDnsTimeout(item) {
        const session = dnsSessions.get(item.sessionId);
        if (!session || session.finished)
            return;
        session.finished = true;
        emitCliOutput(session.deviceId, [
            `DNS-Zeitüberschreitung: keine Antwort von ${session.serverIp} für "${session.qname}" (${session.qtype}).`,
        ]);
        finishDnsSession(session, null, 'TIMEOUT');
    }
    function finishDnsSession(session, resolvedIp, failure = 'NXDOMAIN') {
        if (session.onResolved) {
            session.onResolved(resolvedIp);
            return;
        }
        const f = session.followUp;
        const dev = getDeviceRef(session.deviceId);
        if (!f || !dev)
            return;
        const ok = Boolean(resolvedIp && isValidIpv4(resolvedIp));
        if (f.kind === 'ping') {
            if (ok)
                startPingResolved(dev, resolvedIp, false, f.opts);
            else
                emitCliOutput(dev.id, [
                    failure === 'NODATA'
                        ? `Ping abgebrochen: "${f.target}" hat keinen A-Eintrag (nur andere Einträge, z. B. AAAA). Versuche ping6.`
                        : failure === 'TIMEOUT'
                            ? `Ping abgebrochen: DNS-Server antwortet nicht.`
                            : `Ping abgebrochen: Hostname "${f.target}" nicht gefunden (NXDOMAIN).`,
                ]);
        }
        else {
            if (ok)
                startTcpResolved(dev, resolvedIp, false, f.port);
            else
                emitCliOutput(dev.id, [`TCP-Test abgebrochen: Hostname "${f.target}" konnte nicht aufgelöst werden.`]);
        }
    }
    function handleTcpTimeout(item) {
        const session = tcpSessions.get(item.sessionId);
        if (!session || session.finished)
            return;
        session.finished = true;
        emitCliOutput(session.deviceId, [
            `TCP-Verbindung zu ${session.targetIp}:${session.dstPort} fehlgeschlagen (Zeitüberschreitung oder durch ACL blockiert).`,
        ]);
    }
    /** Remove what a DHCP lease configured on the client. Returns the device if anything changed. */
    function releaseDhcpClientLease(key) {
        const lease = dhcpClientLeases.get(key);
        if (!lease)
            return null;
        dhcpClientLeases.delete(key);
        const dev = getDeviceRef(lease.deviceId);
        const iface = dev ? getInterfaceRef(dev, lease.ifaceId) : undefined;
        if (!dev || !iface || iface.ip !== lease.ip)
            return null;
        delete iface.ip;
        delete iface.mask;
        if (lease.gateway && dev.routes) {
            dev.routes = dev.routes.filter((r) => !(r.dst === '0.0.0.0' && r.mask === '0.0.0.0' && r.nextHop === lease.gateway));
        }
        if (lease.dns && dev.dnsServer === lease.dns)
            delete dev.dnsServer;
        return { dev, iface, ip: lease.ip };
    }
    function expireDhcpClientLeases() {
        for (const [key, lease] of dhcpClientLeases) {
            if (timeMs < lease.expiresAtMs)
                continue;
            const released = releaseDhcpClientLease(key);
            if (!released)
                continue;
            const { dev, iface } = released;
            emitCliOutput(dev.id, [
                `DHCP-Lease für ${lease.ip} auf ${iface.name} abgelaufen — Adresse, Gateway und DNS entfernt. Neu anfordern mit dhclient.`,
            ]);
            emit({ kind: 'state:change', reason: `DHCP-Lease ${lease.ip} auf ${dev.name} abgelaufen` });
        }
    }
    function processScheduledItem(item) {
        timeMs = Math.max(timeMs, item.timeMs);
        if (dhcpClientLeases.size > 0)
            expireDhcpClientLeases();
        switch (item.kind) {
            case 'frame-deliver':
                handleFrameDeliver(item);
                break;
            case 'arp-timeout':
                handleArpTimeout(item);
                break;
            case 'ndp-timeout':
                handleNdpTimeout(item);
                break;
            case 'dns-timeout':
                handleDnsTimeout(item);
                break;
            case 'tcp-timeout':
                handleTcpTimeout(item);
                break;
            case 'ping-probe':
                handlePingProbe(item);
                break;
            case 'ping-timeout':
                handlePingTimeout(item);
                break;
            case 'trace-probe':
                handleTraceProbe(item);
                break;
            case 'trace-timeout':
                handleTraceTimeout(item);
                break;
            case 'vrrp-timer':
                if (vrrpDownAt.size > 0) {
                    recomputeVrrp(true);
                    emit({ kind: 'state:change', reason: 'VRRP: Master Down Interval abgelaufen' });
                }
                break;
        }
    }
    /* ------------------------------------------------------------------------
     * Internal Probe Starters (Ping, DNS, TCP)
     * ------------------------------------------------------------------------ */
    function startPingResolved(dev, dstIp, isIpv6, opts) {
        sessionCounter += 1;
        icmpIdCounter += 1;
        const sessionId = `ping-${sessionCounter}`;
        const count = Math.max(1, Math.min(20, opts?.count ?? 4));
        const intervalMs = Math.max(10, opts?.intervalMs ?? 250);
        const ttl = Math.max(1, Math.min(255, opts?.ttl ?? 64));
        const timeoutMs = Math.max(100, opts?.timeoutMs ?? 1200);
        const normalizedDst = isIpv6 ? (compressIpv6(dstIp) ?? dstIp.trim()) : dstIp.trim();
        const session = {
            id: sessionId,
            deviceId: dev.id,
            dstIp: normalizedDst,
            isIpv6,
            icmpId: icmpIdCounter,
            count,
            intervalMs,
            ttl,
            timeoutMs,
            sent: 0,
            received: 0,
            completed: 0,
            rtts: [],
            sentTimes: new Map(),
            answeredSeqs: new Set(),
            finished: false,
        };
        pingSessions.set(sessionId, session);
        emitCliOutput(dev.id, [`PING ${session.dstIp} (${session.dstIp}): 56 Datenbytes`]);
        scheduleItem({
            timeMs,
            kind: 'ping-probe',
            sessionId,
            probeSeq: 1,
        });
        return { ok: true, sessionId };
    }
    function startDnsLookupInternal(fromDeviceId, hostname, type = 'A', onResolved, followUp) {
        const dev = getDeviceRef(fromDeviceId);
        if (!dev)
            return { ok: false, error: `Gerät "${fromDeviceId}" nicht gefunden.` };
        if (dev.type === 'hub') {
            return { ok: false, error: 'Ein passiver Hub kann keine DNS-Abfrage senden.' };
        }
        if (!dev.dnsServer || !isValidIpv4(dev.dnsServer)) {
            return { ok: false, error: 'Kein gültiger IPv4-DNS-Server auf diesem Gerät konfiguriert.' };
        }
        const cleanName = hostname.trim();
        if (!cleanName) {
            return { ok: false, error: 'Hostname für DNS-Abfrage fehlt.' };
        }
        sessionCounter += 1;
        dnsTxCounter += 1;
        ephemeralPortCounter += 1;
        const sessionId = `dns-${sessionCounter}`;
        const srcPort = 49152 + ((ephemeralPortCounter - 49152) % 16000);
        const session = {
            id: sessionId,
            txId: dnsTxCounter,
            deviceId: dev.id,
            serverIp: dev.dnsServer,
            qname: cleanName,
            qtype: type,
            sentAtMs: timeMs,
            finished: false,
            onResolved,
            ...(followUp ? { followUp } : {}),
        };
        dnsSessions.set(sessionId, session);
        const ok = originateIpv4(dev, dev.dnsServer, {
            srcIp: '',
            dstIp: dev.dnsServer,
            ttl: 64,
            protocol: 'DNS',
            srcPort,
            dstPort: 53,
            dns: {
                op: 'query',
                txId: session.txId,
                qname: cleanName,
                qtype: type,
            },
        });
        if (!ok) {
            session.finished = true;
            emitCliOutput(dev.id, [`DNS-Server ${dev.dnsServer} nicht erreichbar (keine Route).`]);
            finishDnsSession(session, null);
            return { ok: false, error: `Keine Route zum DNS-Server ${dev.dnsServer}.` };
        }
        scheduleItem({
            timeMs: timeMs + 1500,
            kind: 'dns-timeout',
            sessionId,
        });
        return { ok: true, sessionId };
    }
    function startTcpResolved(dev, targetIp, isIpv6, port) {
        sessionCounter += 1;
        ephemeralPortCounter += 1;
        const sessionId = `tcp-${sessionCounter}`;
        const srcPort = 49152 + ((ephemeralPortCounter - 49152) % 16000);
        const normTarget = isIpv6 ? (compressIpv6(targetIp) ?? targetIp.trim()) : targetIp.trim();
        const session = {
            id: sessionId,
            deviceId: dev.id,
            targetIp: normTarget,
            isIpv6,
            srcPort,
            dstPort: port,
            sentAtMs: timeMs,
            finished: false,
        };
        tcpSessions.set(sessionId, session);
        emitCliOutput(dev.id, [`Verbinde per TCP mit ${normTarget}:${port} (SYN)...`]);
        const ok = isIpv6
            ? originateIpv6(dev, normTarget, {
                srcIp: '',
                dstIp: normTarget,
                hopLimit: 64,
                protocol: 'TCP',
                srcPort,
                dstPort: port,
                tcp: { flags: 'SYN', sessionId },
            })
            : originateIpv4(dev, normTarget, {
                srcIp: '',
                dstIp: normTarget,
                ttl: 64,
                protocol: 'TCP',
                srcPort,
                dstPort: port,
                tcp: { flags: 'SYN', sessionId },
            });
        if (!ok) {
            session.finished = true;
            emitCliOutput(dev.id, [`TCP-Verbindung zu ${normTarget}:${port} fehlgeschlagen (keine Route).`]);
            return { ok: false, error: `Keine Route zu ${normTarget}.` };
        }
        scheduleItem({
            timeMs: timeMs + 1500,
            kind: 'tcp-timeout',
            sessionId,
        });
        return { ok: true, sessionId };
    }
    /* ------------------------------------------------------------------------
     * Public Simulation Methods
     * ------------------------------------------------------------------------ */
    /** "save config": what the device starts with after a power cycle. */
    function saveStartupConfig(dev) {
        const { startup: _old, ...ext } = dev.ext ?? {};
        const copy = cloneDeviceSpec({ ...dev, ext });
        for (const iface of copy.interfaces) {
            // A protection lock is a runtime state, not configuration
            if (!iface.ext?.blocked)
                continue;
            delete iface.ext.blocked;
            iface.up = true;
        }
        dev.ext = { ...ext, startup: copy };
    }
    function bootWithSavedConfig(dev) {
        const saved = dev.ext?.startup;
        if (!saved) {
            if (isL3RouterDevice(dev) || isSwitchDevice(dev)) {
                emitCliOutput(dev.id, [
                    'Hinweis: Hier wurde noch nie "save config" ausgeführt. Ein echtes Gerät startet jetzt ohne diese Einstellungen, der Simulator behält sie.',
                ]);
            }
            return;
        }
        // Hardware (ports, place, power) comes from the device, everything else from the saved copy.
        // The copy may stem from an imported file, so the result has to pass the normal validation.
        const candidate = cloneTopology(topology);
        const idx = topology.devices.indexOf(dev);
        const savedIfaces = Array.isArray(saved.interfaces) ? saved.interfaces : [];
        const ports = dev.interfaces.filter((i) => !isLogicalInterface(i));
        candidate.devices[idx] = JSON.parse(JSON.stringify({
            ...saved,
            id: dev.id,
            type: dev.type,
            x: dev.x,
            y: dev.y,
            rack: dev.rack,
            powered: true,
            powerWatts: dev.powerWatts,
            redundantPsu: dev.redundantPsu,
            interfaces: [
                ...ports.map((port) => {
                    const old = savedIfaces.find((i) => i?.id === port.id);
                    return old ? { ...old, mac: port.mac, media: port.media, speedMbps: port.speedMbps } : port;
                }),
                ...savedIfaces.filter((i) => i && isLogicalInterface(i)),
            ],
            ext: { ...saved.ext, startup: saved },
        }));
        const checked = validateTopologyJSON(candidate);
        if (!checked.ok) {
            emitCliOutput(dev.id, [`Gespeicherte Konfiguration ist beschädigt und wird ignoriert: ${checked.error}`]);
            return;
        }
        topology.devices[idx] = cloneDeviceSpec(checked.data.devices[idx]);
        emitCliOutput(dev.id, ['Gestartet mit der gespeicherten Konfiguration. Nicht gespeicherte Änderungen sind weg.']);
    }
    const sim = {
        getTime() {
            return timeMs;
        },
        getPendingCount() {
            return queue.size;
        },
        getTopology() {
            return cloneTopology(topology);
        },
        loadTopology(topo) {
            const checked = validateTopologyJSON(topo);
            if (!checked.ok) {
                throw new Error(checked.error);
            }
            topology = cloneTopology(checked.data);
            clearRuntimeState();
            manualSnapshots.length = 0;
            cliSessions.clear();
            lastOspfSnapshot = '';
            recomputeL2Topology(true, true);
            emit({ kind: 'state:change', reason: `Topologie "${topology.name}" geladen` });
            recordAutoCheckpoint('Startzustand', true);
        },
        addDevice(spec) {
            if (topology.devices.some((d) => d.id === spec.id)) {
                throw new Error(`Gerät mit ID "${spec.id}" existiert bereits.`);
            }
            const copy = cloneDeviceSpec({
                ...spec,
                x: Math.round(spec.x),
                y: Math.round(spec.y),
                interfaces: spec.interfaces.map((i) => ({ ...i, mac: normalizeMac(i.mac) })),
            });
            topology.devices.push(copy);
            recomputeL2Topology(true);
            emit({ kind: 'state:change', reason: `Gerät ${copy.name} hinzugefügt` });
            return cloneDeviceSpec(copy);
        },
        moveDevice(deviceId, x, y) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return false;
            dev.x = Math.round(x);
            dev.y = Math.round(y);
            emit({ kind: 'state:change', reason: `Position von ${dev.name} aktualisiert` });
            return true;
        },
        updateDevice(deviceId, patch) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return null;
            const prevType = dev.type;
            if (patch.name !== undefined && patch.name.trim())
                dev.name = patch.name.trim();
            if (patch.x !== undefined && Number.isFinite(patch.x))
                dev.x = Math.round(patch.x);
            if (patch.y !== undefined && Number.isFinite(patch.y))
                dev.y = Math.round(patch.y);
            if (patch.type !== undefined)
                dev.type = patch.type;
            if (dev.type !== prevType) {
                recomputeL2Topology(true);
            }
            emit({ kind: 'state:change', reason: `Gerät ${dev.name} aktualisiert` });
            return cloneDeviceSpec(dev);
        },
        removeDevice(deviceId) {
            const idx = topology.devices.findIndex((d) => d.id === deviceId);
            if (idx === -1)
                return false;
            const [removed] = topology.devices.splice(idx, 1);
            topology.links = topology.links.filter((l) => l.a.deviceId !== deviceId && l.b.deviceId !== deviceId);
            arpTables.delete(deviceId);
            ipv6Neighbors.delete(deviceId);
            macTables.delete(deviceId);
            stpStates.delete(deviceId);
            lagGroupMap.delete(deviceId);
            pendingArp.delete(deviceId);
            arpInFlight.delete(deviceId);
            pendingNdp.delete(deviceId);
            ndpInFlight.delete(deviceId);
            dhcpClientPending.delete(deviceId);
            dhcpLeasesMap.delete(deviceId);
            natTables.delete(deviceId);
            aclHitCounters.delete(deviceId);
            ospfNeighborsMap.delete(deviceId);
            ospfRoutesMap.delete(deviceId);
            ospfRoutes6Map.delete(deviceId);
            cliSessions.delete(deviceId);
            recomputeL2Topology(true);
            emit({ kind: 'state:change', reason: `Gerät ${removed.name} entfernt` });
            return true;
        },
        addLink(specOrA, bOrAIf, optsOrBDev, bIf, opts) {
            let aEp;
            let bEp;
            let id;
            let up = true;
            let explicitSpeedMbps;
            let explicitLatencyMs;
            let requestedCable = 'auto';
            let faults;
            if (typeof specOrA === 'string') {
                if (typeof bOrAIf !== 'string' || typeof optsOrBDev !== 'string' || typeof bIf !== 'string') {
                    return null;
                }
                aEp = { deviceId: specOrA, ifaceId: bOrAIf };
                bEp = { deviceId: optsOrBDev, ifaceId: bIf };
                linkCounter += 1;
                id = opts?.id ?? `link-${linkCounter}`;
                up = opts?.up ?? true;
                explicitSpeedMbps = opts?.speedMbps;
                explicitLatencyMs = opts?.latencyMs;
                requestedCable = opts?.cableType ?? 'auto';
                if (opts?.faults)
                    faults = { ...opts.faults };
            }
            else if (isLinkSpec(specOrA)) {
                aEp = { deviceId: specOrA.a.deviceId, ifaceId: specOrA.a.ifaceId };
                bEp = { deviceId: specOrA.b.deviceId, ifaceId: specOrA.b.ifaceId };
                id = specOrA.id;
                up = specOrA.up;
                explicitSpeedMbps = specOrA.speedMbps;
                explicitLatencyMs = specOrA.latencyMs;
                requestedCable = specOrA.cableType ?? 'auto';
                if (specOrA.faults)
                    faults = { ...specOrA.faults };
            }
            else {
                if (!bOrAIf || typeof bOrAIf === 'string')
                    return null;
                const optObj = typeof optsOrBDev === 'object' && optsOrBDev !== null ? optsOrBDev : undefined;
                aEp = { deviceId: specOrA.deviceId, ifaceId: specOrA.ifaceId };
                bEp = { deviceId: bOrAIf.deviceId, ifaceId: bOrAIf.ifaceId };
                linkCounter += 1;
                id = optObj?.id ?? `link-${linkCounter}`;
                up = optObj?.up ?? true;
                explicitSpeedMbps = optObj?.speedMbps;
                explicitLatencyMs = optObj?.latencyMs;
                requestedCable = optObj?.cableType ?? 'auto';
                if (optObj?.faults)
                    faults = { ...optObj.faults };
            }
            const devA = getDeviceRef(aEp.deviceId);
            const devB = getDeviceRef(bEp.deviceId);
            if (!devA || !devB)
                return null;
            const ifA = getInterfaceRef(devA, aEp.ifaceId);
            const ifB = getInterfaceRef(devB, bEp.ifaceId);
            if (!ifA || !ifB)
                return null;
            if (isLogicalInterface(ifA) || isLogicalInterface(ifB))
                return null;
            if (aEp.deviceId === bEp.deviceId && aEp.ifaceId === bEp.ifaceId)
                return null;
            if (getLinkForPort(aEp.deviceId, aEp.ifaceId) || getLinkForPort(bEp.deviceId, bEp.ifaceId)) {
                return null;
            }
            const compat = validateCableCompatibility(devA.type, ifA, devB.type, ifB, requestedCable);
            if (!compat.ok || !compat.resolvedCable) {
                return null;
            }
            const resolvedCable = compat.resolvedCable;
            const speedA = ifA.speedMbps ?? defaultSpeedForMedia(ifA.media);
            const speedB = ifB.speedMbps ?? defaultSpeedForMedia(ifB.media);
            const speedMbps = explicitSpeedMbps ?? Math.min(speedA, speedB);
            const latencyMs = explicitLatencyMs ??
                (resolvedCable === 'console'
                    ? 1
                    : resolvedCable === 'fiber-sm' || resolvedCable === 'fiber-mm'
                        ? 6
                        : resolvedCable === 'serial'
                            ? 24
                            : DEFAULT_LINK_LATENCY_MS);
            while (topology.links.some((l) => l.id === id)) {
                linkCounter += 1;
                id = `link-${linkCounter}`;
            }
            const link = {
                id,
                a: aEp,
                b: bEp,
                up,
                speedMbps,
                latencyMs,
                cableType: resolvedCable,
                ...(faults && Object.keys(faults).length > 0 ? { faults } : {}),
            };
            topology.links.push(link);
            recomputeL2Topology(true);
            emit({
                kind: 'state:change',
                reason: `Link ${devA.name}:${aEp.ifaceId} ↔ ${devB.name}:${bEp.ifaceId} (${resolvedCable}) erstellt`,
            });
            return {
                ...link,
                a: { ...link.a },
                b: { ...link.b },
                ...(link.faults ? { faults: { ...link.faults } } : {}),
            };
        },
        setLinkUp(linkId, up) {
            const link = topology.links.find((l) => l.id === linkId);
            if (!link)
                return false;
            link.up = Boolean(up);
            recomputeL2Topology(true);
            emit({
                kind: 'state:change',
                reason: `Link ${link.id} auf ${link.up ? 'UP' : 'DOWN'} gesetzt`,
            });
            return true;
        },
        removeLink(linkId) {
            const idx = topology.links.findIndex((l) => l.id === linkId);
            if (idx === -1)
                return false;
            topology.links.splice(idx, 1);
            recomputeL2Topology(true);
            emit({ kind: 'state:change', reason: `Link ${linkId} entfernt` });
            return true;
        },
        /* ----------------------------------------------------------------------
         * M4 Public Methods: Rack, Console, Fault Injection, PCAP, Timeline, Diagnostics
         * ---------------------------------------------------------------------- */
        setDeviceRack(deviceId, rack) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (rack === null) {
                delete dev.rack;
                emit({ kind: 'state:change', reason: `${dev.name} aus dem 19"-Rack entfernt` });
                return { ok: true };
            }
            if (typeof rack.rackId !== 'string' || !rack.rackId.trim()) {
                return { ok: false, error: 'Rack-ID darf nicht leer sein.' };
            }
            if (!Number.isInteger(rack.u) || rack.u < 1 || rack.u > 48) {
                return { ok: false, error: 'Höheneinheit (u) muss eine Ganzzahl zwischen 1 und 48 sein.' };
            }
            if (!Number.isInteger(rack.heightU) || rack.heightU < 1 || rack.heightU > 4) {
                return { ok: false, error: 'Bauhöhe (heightU) muss eine Ganzzahl zwischen 1 und 4 HE sein.' };
            }
            const rackId = rack.rackId.trim();
            const startU = rack.u;
            const endU = rack.u + rack.heightU - 1;
            if (endU > 48) {
                return { ok: false, error: `${dev.name} (${rack.heightU} HE) passt ab HE ${startU} nicht mehr ins Rack (max. HE 48).` };
            }
            for (const other of topology.devices) {
                if (other.id === dev.id || !other.rack)
                    continue;
                if (other.rack.rackId !== rackId)
                    continue;
                const oStart = other.rack.u;
                const oEnd = other.rack.u + other.rack.heightU - 1;
                if (startU <= oEnd && oStart <= endU) {
                    return {
                        ok: false,
                        error: `HE-Konflikt im Rack "${rackId}": Bereich HE ${startU}–${endU} überschneidet sich mit ${other.name} (HE ${oStart}–${oEnd}).`,
                    };
                }
            }
            dev.rack = { rackId, u: startU, heightU: rack.heightU };
            emit({
                kind: 'state:change',
                reason: `${dev.name} in Rack "${rackId}" auf HE ${startU} (${rack.heightU} HE) platziert`,
            });
            return { ok: true };
        },
        setDevicePower(deviceId, powered) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (typeof powered !== 'boolean') {
                return { ok: false, error: 'Parameter "powered" muss ein Wahrheitswert sein.' };
            }
            const wasPowered = isDevicePowered(dev);
            dev.powered = powered;
            if (!powered && wasPowered) {
                arpTables.get(deviceId)?.clear();
                macTables.get(deviceId)?.clear();
                ipv6Neighbors.get(deviceId)?.clear();
                natTables.delete(deviceId);
                dhcpLeasesMap.delete(deviceId);
                dhcpClientPending.delete(deviceId);
            }
            if (!powered && wasPowered) {
                snoopBindings.delete(deviceId);
                deviceLogs.delete(deviceId);
            }
            if (powered && !wasPowered)
                bootWithSavedConfig(dev);
            if (wasPowered !== powered) {
                recomputeL2Topology(true);
            }
            emit({
                kind: 'state:change',
                reason: powered
                    ? `${dev.name} eingeschaltet (Stromversorgung aktiv)`
                    : `${dev.name} ausgeschaltet (stromlos)`,
            });
            return { ok: true };
        },
        getConsoleTarget(deviceId) {
            const dev = getDeviceRef(deviceId);
            if (!dev || !isDevicePowered(dev))
                return null;
            for (const link of topology.links) {
                if (link.cableType !== 'console')
                    continue;
                if (!link.up || link.faults?.cableCut)
                    continue;
                let localIfId = null;
                let peerDevId = null;
                let peerIfId = null;
                if (link.a.deviceId === deviceId) {
                    localIfId = link.a.ifaceId;
                    peerDevId = link.b.deviceId;
                    peerIfId = link.b.ifaceId;
                }
                else if (link.b.deviceId === deviceId) {
                    localIfId = link.b.ifaceId;
                    peerDevId = link.a.deviceId;
                    peerIfId = link.a.ifaceId;
                }
                if (!localIfId || !peerDevId || !peerIfId)
                    continue;
                const localIf = getInterfaceRef(dev, localIfId);
                const peerDev = getDeviceRef(peerDevId);
                const peerIf = peerDev ? getInterfaceRef(peerDev, peerIfId) : undefined;
                if (!localIf || !localIf.up || !peerDev || !isDevicePowered(peerDev) || !peerIf || !peerIf.up)
                    continue;
                return {
                    targetDeviceId: peerDev.id,
                    targetName: peerDev.name,
                    linkId: link.id,
                };
            }
            return null;
        },
        setLinkFaults(linkId, faults) {
            const link = topology.links.find((l) => l.id === linkId);
            if (!link)
                return { ok: false, error: `Link "${linkId}" nicht gefunden.` };
            // Atomic validation BEFORE mutation
            const cleaned = {};
            if (faults.latencyMs !== undefined) {
                if (typeof faults.latencyMs !== 'number' || !Number.isFinite(faults.latencyMs) || faults.latencyMs < 0) {
                    return { ok: false, error: 'Latenz (latencyMs) muss eine Zahl >= 0 sein.' };
                }
                cleaned.latencyMs = faults.latencyMs;
            }
            if (faults.jitterMs !== undefined) {
                if (typeof faults.jitterMs !== 'number' || !Number.isFinite(faults.jitterMs) || faults.jitterMs < 0) {
                    return { ok: false, error: 'Jitter (jitterMs) muss eine Zahl >= 0 sein.' };
                }
                cleaned.jitterMs = faults.jitterMs;
            }
            if (faults.lossPct !== undefined) {
                if (typeof faults.lossPct !== 'number' || !Number.isFinite(faults.lossPct) || faults.lossPct < 0 || faults.lossPct > 100) {
                    return { ok: false, error: 'Paketverlust (lossPct) muss zwischen 0 und 100 % liegen.' };
                }
                cleaned.lossPct = faults.lossPct;
            }
            if (faults.bandwidthMbps !== undefined) {
                if (typeof faults.bandwidthMbps !== 'number' || !Number.isFinite(faults.bandwidthMbps) || faults.bandwidthMbps <= 0) {
                    return { ok: false, error: 'Bandbreite (bandwidthMbps) muss größer als 0 sein.' };
                }
                cleaned.bandwidthMbps = faults.bandwidthMbps;
            }
            if (faults.mtu !== undefined) {
                if (typeof faults.mtu !== 'number' || !Number.isInteger(faults.mtu) || faults.mtu < 68 || faults.mtu > 9000) {
                    return { ok: false, error: 'MTU muss eine Ganzzahl zwischen 68 und 9000 Bytes sein.' };
                }
                cleaned.mtu = faults.mtu;
            }
            if (faults.cableCut !== undefined) {
                if (typeof faults.cableCut !== 'boolean') {
                    return { ok: false, error: 'Kabelbruch (cableCut) muss ein Wahrheitswert sein.' };
                }
                if (faults.cableCut) {
                    cleaned.cableCut = true;
                }
            }
            const wasCut = Boolean(link.faults?.cableCut);
            const nowCut = Boolean(cleaned.cableCut);
            if (Object.keys(cleaned).length > 0) {
                link.faults = cleaned;
            }
            else {
                delete link.faults;
            }
            if (wasCut !== nowCut) {
                recomputeL2Topology(true);
            }
            emit({
                kind: 'state:change',
                reason: Object.keys(cleaned).length > 0
                    ? `Fehlerinjektion auf Link ${link.id} aktualisiert`
                    : `Fehlerinjektion auf Link ${link.id} zurückgesetzt`,
            });
            return { ok: true };
        },
        getCapturedPackets(filter) {
            const out = [];
            for (const p of capturedPackets) {
                if (filter?.linkId && p.linkId !== filter.linkId)
                    continue;
                if (filter?.deviceId &&
                    p.fromDeviceId !== filter.deviceId &&
                    p.toDeviceId !== filter.deviceId) {
                    continue;
                }
                out.push({
                    id: p.id,
                    timeMs: p.timeMs,
                    linkId: p.linkId,
                    fromDeviceId: p.fromDeviceId,
                    toDeviceId: p.toDeviceId,
                    protocol: p.summary.protocol,
                    label: p.summary.label,
                    sizeBytes: p.bytes.length,
                    ...(p.summary.vlanId !== undefined ? { vlanId: p.summary.vlanId } : {}),
                    dropped: p.dropped,
                    summary: { ...p.summary },
                });
            }
            return out;
        },
        getPacketDetail(packetId) {
            const cap = capturedById.get(packetId);
            if (cap) {
                const mergedHops = new Map();
                for (const h of cap.hops)
                    mergedHops.set(h.seq, { ...h });
                for (const h of packetDecisionsById.get(packetId) ?? []) {
                    mergedHops.set(h.seq, { ...h });
                }
                const hops = Array.from(mergedHops.values()).sort((a, b) => a.seq - b.seq);
                const bytesCopy = cap.bytes.slice();
                return {
                    id: cap.id,
                    timeMs: cap.timeMs,
                    sizeBytes: bytesCopy.length,
                    summary: { ...cap.summary },
                    bytes: bytesCopy,
                    hex: bytesToHexArray(bytesCopy),
                    layers: decodePacketLayers(bytesCopy),
                    hops,
                };
            }
            const fallbackSummary = packetSummaryById.get(packetId);
            if (fallbackSummary) {
                const hops = (packetDecisionsById.get(packetId) ?? [])
                    .map((h) => ({ ...h }))
                    .sort((a, b) => a.seq - b.seq);
                const bytes = encodeSummaryToWireBytes(fallbackSummary);
                return {
                    id: packetId,
                    timeMs: hops[0]?.timeMs ?? timeMs,
                    sizeBytes: bytes.length,
                    summary: { ...fallbackSummary },
                    bytes,
                    hex: bytesToHexArray(bytes),
                    layers: decodePacketLayers(bytes),
                    hops,
                };
            }
            return null;
        },
        exportPcap(linkId) {
            const frames = capturedPackets
                .filter((p) => !linkId || p.linkId === linkId)
                .map((p) => ({ timeMs: p.timeMs, bytes: p.bytes }));
            return encodePcapFile(frames);
        },
        createSnapshot(label) {
            snapshotCounter += 1;
            const id = `snap-${snapshotCounter}`;
            const cleanLabel = label && label.trim().length > 0
                ? label.trim()
                : `Snapshot #${manualSnapshots.length + 1} (${timeMs} ms)`;
            const snap = captureStateSnapshot(id, cleanLabel, false);
            manualSnapshots.push(snap);
            if (manualSnapshots.length > MAX_MANUAL_SNAPSHOTS) {
                manualSnapshots.shift();
            }
            return {
                id: snap.id,
                label: snap.label,
                timeMs: snap.timeMs,
                eventCount: snap.eventCount,
            };
        },
        getSnapshots() {
            return manualSnapshots.map((s) => ({
                id: s.id,
                label: s.label,
                timeMs: s.timeMs,
                eventCount: s.eventCount,
                auto: false,
            }));
        },
        restoreSnapshot(snapshotId) {
            const target = manualSnapshots.find((s) => s.id === snapshotId) ??
                autoCheckpoints.find((s) => s.id === snapshotId);
            if (!target) {
                return { ok: false, error: `Snapshot "${snapshotId}" nicht gefunden.` };
            }
            applyStateSnapshot(target);
            return { ok: true };
        },
        deleteSnapshot(snapshotId) {
            const idx = manualSnapshots.findIndex((s) => s.id === snapshotId);
            if (idx !== -1) {
                manualSnapshots.splice(idx, 1);
            }
        },
        getTimelineInfo() {
            const merged = [...autoCheckpoints, ...manualSnapshots].sort((a, b) => a.timeMs - b.timeMs || a.eventCount - b.eventCount);
            const checkpoints = merged.map((c) => ({
                id: c.id,
                timeMs: c.timeMs,
                label: c.label,
                eventCount: c.eventCount,
            }));
            const minMs = checkpoints.length > 0 ? checkpoints[0].timeMs : 0;
            const maxMs = Math.max(timeMs, checkpoints.length > 0 ? checkpoints[checkpoints.length - 1].timeMs : 0);
            return {
                minMs,
                maxMs,
                currentMs: timeMs,
                checkpoints,
            };
        },
        rewindToTime(targetMs) {
            const merged = [...autoCheckpoints, ...manualSnapshots].sort((a, b) => a.timeMs - b.timeMs || a.eventCount - b.eventCount);
            if (merged.length === 0) {
                return { ok: false, timeMs };
            }
            let best = merged[0];
            for (const cp of merged) {
                if (cp.timeMs <= targetMs) {
                    best = cp;
                }
            }
            applyStateSnapshot(best);
            return { ok: true, timeMs };
        },
        diagnoseFailures() {
            return buildFailureDiagnoses(topology, eventLog, lagGroupMap);
        },
        configureInterface(deviceId, ifaceId, patch) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return null;
            const iface = getInterfaceRef(dev, ifaceId);
            if (!iface)
                return null;
            let nextIp = iface.ip;
            let nextMask = iface.mask;
            let nextUp = iface.up;
            let nextMac = iface.mac;
            let nextName = iface.name;
            if ('ip' in patch) {
                if (!patch.ip) {
                    nextIp = undefined;
                    if (!('mask' in patch))
                        nextMask = undefined;
                }
                else if (isValidIpv4(patch.ip)) {
                    nextIp = patch.ip.trim();
                }
                else {
                    return null;
                }
            }
            if ('mask' in patch) {
                if (!patch.mask) {
                    nextMask = undefined;
                }
                else if (isValidMask(patch.mask)) {
                    nextMask = patch.mask.trim();
                }
                else {
                    return null;
                }
            }
            if ('up' in patch) {
                if (typeof patch.up !== 'boolean')
                    return null;
                nextUp = patch.up;
            }
            if ('mac' in patch) {
                if (!patch.mac || !isValidMac(patch.mac))
                    return null;
                nextMac = normalizeMac(patch.mac);
            }
            if ('name' in patch) {
                if (!patch.name || !patch.name.trim())
                    return null;
                nextName = patch.name.trim();
                // A name that is another interface's id or name would make references ambiguous
                const clash = dev.interfaces.some((other) => other !== iface &&
                    [other.id, other.name].some((n) => n.toLowerCase() === nextName.toLowerCase()));
                if (clash)
                    return null;
            }
            let nextDhcp = iface.dhcp;
            if ('dhcp' in patch) {
                if (patch.dhcp !== undefined && typeof patch.dhcp !== 'boolean')
                    return null;
                nextDhcp = patch.dhcp;
            }
            // Enforce atomic IP/Mask invariant before mutating state
            if (Boolean(nextIp) !== Boolean(nextMask)) {
                return null;
            }
            const l2Affected = nextUp !== iface.up || nextMac !== iface.mac;
            const l3Affected = nextIp !== iface.ip || nextMask !== iface.mask || nextUp !== iface.up;
            // A manual address (or switching DHCP off) ends the DHCP binding, so the old
            // lease timer can no longer remove the new static address
            if ('ip' in patch || nextDhcp === false)
                dhcpClientLeases.delete(`${dev.id}|${iface.id}`);
            if (nextIp && nextMask) {
                iface.ip = nextIp;
                iface.mask = nextMask;
            }
            else {
                delete iface.ip;
                delete iface.mask;
            }
            iface.up = nextUp;
            // Re-enabling clears a protection lock (BPDU Guard / Port Security)
            if (patch.up === true && iface.ext?.blocked) {
                delete iface.ext.blocked;
                portSecurityDynamic.delete(`${dev.id}|${iface.id}`);
            }
            if (nextMac !== iface.mac) {
                iface.mac = nextMac;
                if (iface.ipv6LinkLocal)
                    iface.ipv6LinkLocal = macToLinkLocal(nextMac);
            }
            iface.name = nextName;
            if (nextDhcp !== undefined)
                iface.dhcp = nextDhcp;
            else
                delete iface.dhcp;
            if (l2Affected) {
                recomputeL2Topology(true);
            }
            else if (l3Affected) {
                ensureIpv6LinkLocals();
                recomputeOspf(true);
                recomputeVrrp(true);
            }
            emit({
                kind: 'state:change',
                reason: `Schnittstelle ${dev.name}:${iface.name} aktualisiert`,
            });
            return cloneInterfaceSpec(iface);
        },
        addRoute(deviceId, route) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return null;
            if (!isValidIpv4(route.dst) || !isValidMask(route.mask))
                return null;
            if (route.nextHop && !isValidIpv4(route.nextHop))
                return null;
            const normalizedDst = networkAddress(route.dst, route.mask);
            const entry = {
                dst: normalizedDst,
                mask: route.mask.trim(),
                ...(route.nextHop ? { nextHop: route.nextHop.trim() } : {}),
                ...(route.iface ? { iface: route.iface.trim() } : {}),
                ...(route.metric !== undefined ? { metric: route.metric } : {}),
            };
            if (!dev.routes)
                dev.routes = [];
            const existingIdx = dev.routes.findIndex((r) => networkAddress(r.dst, r.mask) === normalizedDst && r.mask === entry.mask);
            if (existingIdx !== -1) {
                dev.routes[existingIdx] = entry;
            }
            else {
                dev.routes.push(entry);
            }
            emit({
                kind: 'state:change',
                reason: `Route ${normalizedDst}/${maskToPrefix(entry.mask)} auf ${dev.name} gesetzt`,
            });
            return { ...entry };
        },
        removeRoute(deviceId, dst, mask) {
            const dev = getDeviceRef(deviceId);
            if (!dev || !dev.routes || dev.routes.length === 0)
                return false;
            let targetDst = dst;
            let targetMask = mask;
            if (!targetMask) {
                const parsed = parseCidr(dst);
                if (parsed) {
                    targetDst = parsed.network;
                    targetMask = parsed.mask;
                }
            }
            const before = dev.routes.length;
            dev.routes = dev.routes.filter((r) => {
                if (targetMask) {
                    const normR = networkAddress(r.dst, r.mask);
                    const normT = isValidIpv4(targetDst) ? networkAddress(targetDst, targetMask) : targetDst;
                    return !(normR === normT && r.mask === targetMask);
                }
                return r.dst !== targetDst;
            });
            const removed = dev.routes.length < before;
            if (removed) {
                emit({ kind: 'state:change', reason: `Route ${dst} auf ${dev.name} entfernt` });
            }
            return removed;
        },
        getArpTable(deviceId) {
            const map = pruneArpMap(deviceId);
            return Array.from(map.values()).map((e) => ({ ...e }));
        },
        getMacTable(deviceId) {
            const map = pruneMacMap(deviceId);
            return Array.from(map.values())
                .map((e) => ({ ...e }))
                .sort((a, b) => a.vlan - b.vlan || a.mac.localeCompare(b.mac));
        },
        clearMacTable(deviceId) {
            const dev = getDeviceRef(deviceId);
            macTables.get(deviceId)?.clear();
            if (dev) {
                emit({ kind: 'state:change', reason: `MAC-Tabelle von ${dev.name} geleert` });
            }
        },
        getVlans(deviceId) {
            const dev = getDeviceRef(deviceId);
            if (!dev || !isSwitchDevice(dev))
                return [];
            return getDeviceVlans(dev);
        },
        setVlan(deviceId, id, name) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!isSwitchDevice(dev)) {
                return { ok: false, error: `Gerät "${dev.name}" unterstützt keine VLAN-Datenbank.` };
            }
            if (!isValidVlanId(id)) {
                return { ok: false, error: 'VLAN-ID muss eine Ganzzahl zwischen 1 und 4094 sein.' };
            }
            if (typeof name !== 'string' || name.trim().length === 0) {
                return { ok: false, error: 'VLAN-Name darf nicht leer sein.' };
            }
            if (!dev.vlans || dev.vlans.length === 0) {
                dev.vlans = [{ id: 1, name: 'default' }];
            }
            const trimmed = name.trim();
            const existing = dev.vlans.find((v) => v.id === id);
            if (existing) {
                existing.name = trimmed;
            }
            else {
                dev.vlans.push({ id, name: trimmed });
                dev.vlans.sort((a, b) => a.id - b.id);
            }
            emit({ kind: 'state:change', reason: `VLAN ${id} (${trimmed}) auf ${dev.name} gesetzt` });
            return { ok: true };
        },
        deleteVlan(deviceId, id) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!isSwitchDevice(dev)) {
                return { ok: false, error: `Gerät "${dev.name}" unterstützt keine VLAN-Datenbank.` };
            }
            if (id === 1) {
                return { ok: false, error: 'Standard-VLAN 1 darf nicht gelöscht werden.' };
            }
            if (!isValidVlanId(id)) {
                return { ok: false, error: 'Ungültige VLAN-ID (erwartet 1–4094).' };
            }
            if (!dev.vlans || !dev.vlans.some((v) => v.id === id)) {
                return { ok: false, error: `VLAN ${id} existiert auf ${dev.name} nicht.` };
            }
            dev.vlans = dev.vlans.filter((v) => v.id !== id);
            const macMap = macTables.get(deviceId);
            if (macMap) {
                for (const [key, entry] of macMap.entries()) {
                    if (entry.vlan === id)
                        macMap.delete(key);
                }
            }
            emit({ kind: 'state:change', reason: `VLAN ${id} auf ${dev.name} entfernt` });
            return { ok: true };
        },
        configureSwitchport(deviceId, ifaceId, patch) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!isSwitchDevice(dev)) {
                return { ok: false, error: `Gerät "${dev.name}" unterstützt keine Switchport-Konfiguration.` };
            }
            const iface = getInterfaceRef(dev, ifaceId);
            if (!iface) {
                return { ok: false, error: `Schnittstelle "${ifaceId}" auf ${dev.name} nicht gefunden.` };
            }
            // Atomic validation BEFORE any mutation
            let nextMode = iface.switchportMode;
            let nextAccessVlan = iface.accessVlan;
            let nextNativeVlan = iface.nativeVlan;
            let nextAllowedVlans = iface.allowedVlans === 'all'
                ? 'all'
                : iface.allowedVlans
                    ? iface.allowedVlans.slice()
                    : undefined;
            let nextChannelGroup = iface.channelGroup;
            let nextChannelMode = iface.channelMode;
            if (patch.switchportMode !== undefined) {
                if (patch.switchportMode !== 'access' && patch.switchportMode !== 'trunk') {
                    return {
                        ok: false,
                        error: `Ungültiger Switchport-Modus "${String(patch.switchportMode)}" (erwartet "access" oder "trunk").`,
                    };
                }
                nextMode = patch.switchportMode;
            }
            if (patch.accessVlan !== undefined) {
                if (!isValidVlanId(patch.accessVlan)) {
                    return { ok: false, error: 'Access-VLAN muss eine Ganzzahl zwischen 1 und 4094 sein.' };
                }
                nextAccessVlan = patch.accessVlan;
            }
            if (patch.nativeVlan !== undefined) {
                if (!isValidVlanId(patch.nativeVlan)) {
                    return { ok: false, error: 'Native-VLAN muss eine Ganzzahl zwischen 1 und 4094 sein.' };
                }
                nextNativeVlan = patch.nativeVlan;
            }
            if (patch.allowedVlans !== undefined) {
                if (patch.allowedVlans === 'all') {
                    nextAllowedVlans = 'all';
                }
                else if (Array.isArray(patch.allowedVlans)) {
                    const seen = new Set();
                    const cleaned = [];
                    for (const v of patch.allowedVlans) {
                        if (!isValidVlanId(v)) {
                            return {
                                ok: false,
                                error: `Ungültige Allowed-VLAN-ID "${String(v)}" (erwartet 1–4094).`,
                            };
                        }
                        if (!seen.has(v)) {
                            seen.add(v);
                            cleaned.push(v);
                        }
                    }
                    cleaned.sort((a, b) => a - b);
                    nextAllowedVlans = cleaned;
                }
                else {
                    return {
                        ok: false,
                        error: 'Allowed-VLANs müssen "all" oder eine Liste gültiger VLAN-IDs sein.',
                    };
                }
            }
            if (patch.channelGroup !== undefined) {
                if (patch.channelGroup === null) {
                    nextChannelGroup = undefined;
                    nextChannelMode = undefined;
                }
                else if (!isValidChannelGroup(patch.channelGroup)) {
                    return { ok: false, error: 'Kanalgruppe muss eine Ganzzahl zwischen 1 und 64 sein.' };
                }
                else {
                    nextChannelGroup = patch.channelGroup;
                }
            }
            if (patch.channelMode !== undefined) {
                if (patch.channelMode !== 'active' &&
                    patch.channelMode !== 'passive' &&
                    patch.channelMode !== 'on') {
                    return {
                        ok: false,
                        error: `Ungültiger LAG-Modus "${String(patch.channelMode)}" (erwartet active, passive oder on).`,
                    };
                }
                if (nextChannelGroup !== undefined) {
                    nextChannelMode = patch.channelMode;
                }
                else if (patch.channelGroup !== null) {
                    return {
                        ok: false,
                        error: 'LAG-Modus kann nur zusammen mit einer Kanalgruppe gesetzt werden.',
                    };
                }
            }
            else if (nextChannelGroup !== undefined && nextChannelMode === undefined) {
                nextChannelMode = 'active';
            }
            // Commit validated changes
            // Like real switches: assigning a missing access VLAN creates it (only once everything validated).
            if (patch.accessVlan !== undefined) {
                if (!dev.vlans)
                    dev.vlans = [{ id: 1, name: 'default' }];
                if (!dev.vlans.some((v) => v.id === patch.accessVlan)) {
                    dev.vlans.push({ id: patch.accessVlan, name: `VLAN${String(patch.accessVlan).padStart(4, '0')}` });
                    dev.vlans.sort((a, b) => a.id - b.id);
                }
            }
            if (nextMode !== undefined)
                iface.switchportMode = nextMode;
            if (nextAccessVlan !== undefined)
                iface.accessVlan = nextAccessVlan;
            if (nextNativeVlan !== undefined)
                iface.nativeVlan = nextNativeVlan;
            if (nextAllowedVlans !== undefined)
                iface.allowedVlans = nextAllowedVlans;
            if (nextChannelGroup !== undefined) {
                iface.channelGroup = nextChannelGroup;
                iface.channelMode = nextChannelMode ?? 'active';
            }
            else {
                delete iface.channelGroup;
                delete iface.channelMode;
            }
            recomputeL2Topology(true);
            emit({
                kind: 'state:change',
                reason: `Switchport ${dev.name}:${iface.name} konfiguriert`,
            });
            return { ok: true };
        },
        setStpConfig(deviceId, patch) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!isSwitchDevice(dev)) {
                return { ok: false, error: `Gerät "${dev.name}" unterstützt kein Spanning Tree Protocol.` };
            }
            // Atomic validation BEFORE mutation
            if (patch.enabled !== undefined && typeof patch.enabled !== 'boolean') {
                return { ok: false, error: 'STP-Status (enabled) muss ein Wahrheitswert sein.' };
            }
            if (patch.priority !== undefined && !isValidStpPriority(patch.priority)) {
                return {
                    ok: false,
                    error: 'STP-Priorität muss ein Vielfaches von 4096 zwischen 0 und 61440 sein.',
                };
            }
            if (patch.enabled !== undefined)
                dev.stpEnabled = patch.enabled;
            if (patch.priority !== undefined)
                dev.stpPriority = patch.priority;
            recomputeL2Topology(true);
            emit({
                kind: 'state:change',
                reason: `STP-Konfiguration auf ${dev.name} aktualisiert`,
            });
            return { ok: true };
        },
        getStpState(deviceId) {
            const state = stpStates.get(deviceId);
            return state ? cloneStpState(state) : null;
        },
        getLagGroups(deviceId) {
            const groups = lagGroupMap.get(deviceId);
            if (!groups)
                return [];
            return groups.map((g) => ({
                ...g,
                members: g.members.slice(),
                activeMembers: g.activeMembers.slice(),
            }));
        },
        getRoutes(deviceId) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return [];
            return computeRoutes(dev);
        },
        /* ----------------------------------------------------------------------
         * M3 Public Methods: ROAS/SVI, OSPF, DHCP, DNS, NAT, ACL, IPv6, TCP
         * ---------------------------------------------------------------------- */
        addSubinterface(deviceId, parentId, vlanId, ip, mask) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (dev.type !== 'router' && dev.type !== 'firewall') {
                return {
                    ok: false,
                    error: `Subinterfaces (ROAS) werden nur auf Routern und Firewalls unterstützt.`,
                };
            }
            const parent = getInterfaceRef(dev, parentId);
            if (!parent || isLogicalInterface(parent)) {
                return {
                    ok: false,
                    error: `Physische Parent-Schnittstelle "${parentId}" auf ${dev.name} nicht gefunden.`,
                };
            }
            if (!isValidVlanId(vlanId)) {
                return { ok: false, error: 'VLAN-ID muss eine Ganzzahl zwischen 1 und 4094 sein.' };
            }
            if (!isValidIpv4(ip)) {
                return { ok: false, error: `Ungültige IPv4-Adresse "${ip}".` };
            }
            if (!isValidMask(mask)) {
                return { ok: false, error: `Ungültige Subnetzmaske "${mask}".` };
            }
            const subId = `${parent.id}.${vlanId}`;
            const existing = dev.interfaces.find((i) => i.id === subId);
            if (existing) {
                existing.ip = ip.trim();
                existing.mask = mask.trim();
                existing.up = true;
            }
            else {
                dev.interfaces.push({
                    id: subId,
                    name: `${parent.name}.${vlanId}`,
                    mac: parent.mac,
                    ip: ip.trim(),
                    mask: mask.trim(),
                    up: true,
                    parentId: parent.id,
                    vlanId,
                    ipv6LinkLocal: macToLinkLocal(parent.mac),
                });
            }
            recomputeOspf(true);
            emit({
                kind: 'state:change',
                reason: `Subinterface ${dev.name}:${subId} (VLAN ${vlanId}, ${ip.trim()}/${maskToPrefix(mask)}) konfiguriert`,
            });
            return { ok: true };
        },
        addSvi(deviceId, vlanId, ip, mask) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (dev.type !== 'l3switch' && dev.type !== 'switch') {
                return {
                    ok: false,
                    error: `SVI-Schnittstellen gibt es nur auf Switches.`,
                };
            }
            if (!isValidVlanId(vlanId)) {
                return { ok: false, error: 'VLAN-ID muss eine Ganzzahl zwischen 1 und 4094 sein.' };
            }
            if (!isValidIpv4(ip)) {
                return { ok: false, error: `Ungültige IPv4-Adresse "${ip}".` };
            }
            if (!isValidMask(mask)) {
                return { ok: false, error: `Ungültige Subnetzmaske "${mask}".` };
            }
            if (dev.type === 'switch') {
                // Ein Layer-2-Switch hat genau eine Management-Adresse: eine neue ersetzt die alte
                // (erst nach erfolgreicher Prüfung, damit eine Fehleingabe nichts löscht)
                const other = dev.interfaces.find((i) => i.isSvi && i.vlanId !== vlanId);
                if (other)
                    dev.interfaces = dev.interfaces.filter((i) => i !== other);
            }
            if (!dev.vlans || dev.vlans.length === 0) {
                dev.vlans = [{ id: 1, name: 'default' }];
            }
            if (!dev.vlans.some((v) => v.id === vlanId)) {
                dev.vlans.push({ id: vlanId, name: `VLAN${String(vlanId).padStart(4, '0')}` });
                dev.vlans.sort((a, b) => a.id - b.id);
            }
            const sviId = `vlan${vlanId}`;
            const existing = dev.interfaces.find((i) => i.id === sviId);
            if (existing) {
                existing.ip = ip.trim();
                existing.mask = mask.trim();
                existing.up = true;
            }
            else {
                const sviMac = generateSviMac(dev, vlanId);
                dev.interfaces.push({
                    id: sviId,
                    name: sviId,
                    mac: sviMac,
                    ip: ip.trim(),
                    mask: mask.trim(),
                    up: true,
                    isSvi: true,
                    vlanId,
                    ipv6LinkLocal: macToLinkLocal(sviMac),
                });
            }
            recomputeOspf(true);
            emit({
                kind: 'state:change',
                reason: `SVI ${dev.name}:${sviId} (${ip.trim()}/${maskToPrefix(mask)}) konfiguriert`,
            });
            return { ok: true };
        },
        removeLogicalInterface(deviceId, ifaceId) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            const idx = dev.interfaces.findIndex((i) => i.id === ifaceId || i.name === ifaceId);
            if (idx === -1) {
                return { ok: false, error: `Schnittstelle "${ifaceId}" auf ${dev.name} nicht gefunden.` };
            }
            const target = dev.interfaces[idx];
            if (!isLogicalInterface(target)) {
                return {
                    ok: false,
                    error: `Physische Schnittstelle "${target.name}" kann nicht gelöscht werden (nur Subinterfaces/SVIs).`,
                };
            }
            dev.interfaces.splice(idx, 1);
            if (dev.nat) {
                dev.nat.insideIfaces = dev.nat.insideIfaces.filter((name) => name !== target.id && name !== target.name);
                if (dev.nat.outsideIface === target.id || dev.nat.outsideIface === target.name) {
                    delete dev.nat.outsideIface;
                }
            }
            recomputeOspf(true);
            emit({
                kind: 'state:change',
                reason: `Logische Schnittstelle ${dev.name}:${target.name} entfernt`,
            });
            return { ok: true };
        },
        configureOspf(deviceId, config) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!isL3RouterDevice(dev)) {
                return {
                    ok: false,
                    error: `Gerät "${dev.name}" unterstützt kein OSPF-Routing.`,
                };
            }
            if (config === null) {
                delete dev.ospf;
                recomputeOspf(true);
                emit({ kind: 'state:change', reason: `OSPF auf ${dev.name} deaktiviert` });
                return { ok: true };
            }
            if (typeof config.enabled !== 'boolean') {
                return { ok: false, error: 'OSPF-Feld "enabled" muss ein Wahrheitswert sein.' };
            }
            if (config.routerId !== undefined && config.routerId !== '' && !isValidIpv4(config.routerId)) {
                return { ok: false, error: `Ungültige OSPF Router-ID "${config.routerId}".` };
            }
            if (!Array.isArray(config.networks)) {
                return { ok: false, error: 'OSPF-Feld "networks" muss ein Array sein.' };
            }
            const cleanedNets = [];
            for (const n of config.networks) {
                if (!isValidIpv4(n.network)) {
                    return { ok: false, error: `Ungültiges OSPF-Netzwerk "${String(n.network)}".` };
                }
                if (!isValidMask(n.mask)) {
                    return { ok: false, error: `Ungültige OSPF-Subnetzmaske "${String(n.mask)}".` };
                }
                if (typeof n.area !== 'number' || !Number.isInteger(n.area) || n.area < 0) {
                    return { ok: false, error: `Ungültige OSPF-Area "${String(n.area)}".` };
                }
                cleanedNets.push({
                    network: networkAddress(n.network, n.mask),
                    mask: n.mask.trim(),
                    area: n.area,
                });
            }
            dev.ospf = {
                enabled: config.enabled,
                ...(config.routerId && config.routerId.trim() ? { routerId: config.routerId.trim() } : {}),
                networks: cleanedNets,
            };
            recomputeOspf(true);
            emit({ kind: 'state:change', reason: `OSPF-Konfiguration auf ${dev.name} aktualisiert` });
            return { ok: true };
        },
        getOspfNeighbors(deviceId) {
            return (ospfNeighborsMap.get(deviceId) ?? []).map((n) => ({ ...n }));
        },
        setDhcpPool(deviceId, pool) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (dev.type === 'hub' || dev.type === 'switch') {
                return { ok: false, error: `Gerät "${dev.name}" unterstützt keinen DHCP-Server.` };
            }
            if (!pool.name || !pool.name.trim()) {
                return { ok: false, error: 'DHCP-Pool benötigt einen Namen.' };
            }
            if (!isValidIpv4(pool.network) || !isValidMask(pool.mask)) {
                return { ok: false, error: 'Ungültiges Netzwerk oder Subnetzmaske im DHCP-Pool.' };
            }
            if (!isValidIpv4(pool.rangeStart) ||
                !isValidIpv4(pool.rangeEnd) ||
                !isInSubnet(pool.rangeStart, pool.network, pool.mask) ||
                !isInSubnet(pool.rangeEnd, pool.network, pool.mask)) {
                return { ok: false, error: 'DHCP-Bereich (Start/Ende) muss im Pool-Subnetz liegen.' };
            }
            if (ipToInt(pool.rangeStart) > ipToInt(pool.rangeEnd)) {
                return { ok: false, error: 'DHCP-Start-IP darf nicht größer als die End-IP sein.' };
            }
            {
                const { first, last } = usableHostRange(pool.network, pool.mask);
                if (ipToInt(pool.rangeStart) < first || ipToInt(pool.rangeEnd) > last) {
                    return {
                        ok: false,
                        error: `Netzadresse und Broadcast-Adresse sind keine Host-Adressen. Der Bereich muss zwischen ${intToIp(first)} und ${intToIp(last)} liegen.`,
                    };
                }
            }
            if (pool.gateway && !isValidIpv4(pool.gateway)) {
                return { ok: false, error: `Ungültige Gateway-IP "${pool.gateway}".` };
            }
            if (pool.dns && !isValidIpv4(pool.dns)) {
                return { ok: false, error: `Ungültige DNS-IP "${pool.dns}".` };
            }
            const cleaned = {
                name: pool.name.trim(),
                network: networkAddress(pool.network, pool.mask),
                mask: pool.mask.trim(),
                rangeStart: pool.rangeStart.trim(),
                rangeEnd: pool.rangeEnd.trim(),
                ...(pool.gateway ? { gateway: pool.gateway.trim() } : {}),
                ...(pool.dns ? { dns: pool.dns.trim() } : {}),
                ...(pool.leaseTimeSec && pool.leaseTimeSec > 0 ? { leaseTimeSec: pool.leaseTimeSec } : {}),
            };
            if (!dev.dhcpPools)
                dev.dhcpPools = [];
            const idx = dev.dhcpPools.findIndex((p) => p.name === cleaned.name);
            if (idx !== -1)
                dev.dhcpPools[idx] = cleaned;
            else
                dev.dhcpPools.push(cleaned);
            emit({ kind: 'state:change', reason: `DHCP-Pool "${cleaned.name}" auf ${dev.name} gespeichert` });
            return { ok: true };
        },
        removeDhcpPool(deviceId, name) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!dev.dhcpPools || !dev.dhcpPools.some((p) => p.name === name)) {
                return { ok: false, error: `DHCP-Pool "${name}" existiert auf ${dev.name} nicht.` };
            }
            dev.dhcpPools = dev.dhcpPools.filter((p) => p.name !== name);
            emit({ kind: 'state:change', reason: `DHCP-Pool "${name}" auf ${dev.name} entfernt` });
            return { ok: true };
        },
        getDhcpLeases(deviceId) {
            const list = dhcpLeasesMap.get(deviceId) ?? [];
            return list.filter((l) => timeMs < l.expiresAtMs).map((l) => ({ ...l }));
        },
        requestDhcp(deviceId, ifaceId) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!isDevicePowered(dev)) {
                return { ok: false, error: `Gerät "${dev.name}" ist ausgeschaltet (stromlos).` };
            }
            if (dev.type === 'hub' || dev.type === 'switch') {
                return { ok: false, error: `Gerät "${dev.name}" unterstützt keinen DHCP-Client.` };
            }
            const targetIf = ifaceId
                ? getInterfaceRef(dev, ifaceId)
                : (dev.interfaces.find((i) => i.up && i.dhcp && i.media !== 'console') ??
                    dev.interfaces.find((i) => i.up && !isLogicalInterface(i) && i.media !== 'console'));
            if (!targetIf) {
                return { ok: false, error: `Keine aktive Schnittstelle auf ${dev.name} gefunden.` };
            }
            if (!isInterfaceOperational(dev, targetIf)) {
                return { ok: false, error: `Schnittstelle ${targetIf.name} oder Link ist inaktiv.` };
            }
            dhcpXidCounter += 1;
            const xid = dhcpXidCounter;
            dhcpClientPending.set(dev.id, { xid, ifaceId: targetIf.id, state: 'discovering' });
            const discFrame = {
                id: nextPacketId(),
                ethType: 'IPv4',
                srcMac: targetIf.mac,
                dstMac: BROADCAST_MAC,
                ipv4: {
                    srcIp: '0.0.0.0',
                    dstIp: '255.255.255.255',
                    ttl: 64,
                    protocol: 'DHCP',
                    srcPort: 68,
                    dstPort: 67,
                    dhcp: {
                        msgType: 'discover',
                        xid,
                        clientMac: targetIf.mac,
                        clientHostname: dev.name,
                    },
                },
            };
            emitDecision(dev.id, 'forwarded', 'DHCP', 'DHCP Discover', `${dev.name}:${targetIf.name} sendet DHCP Discover (Broadcast) zur Adressanforderung`, summarizeFrame(discFrame));
            emitCliOutput(dev.id, [`DHCP Discover auf ${targetIf.name} gesendet (xid=${xid})...`]);
            transmitFrame(dev, targetIf, discFrame);
            return { ok: true, sessionId: `dhcp-${xid}` };
        },
        setDnsServer(deviceId, dnsIp) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!dnsIp || !dnsIp.trim()) {
                delete dev.dnsServer;
                emit({ kind: 'state:change', reason: `DNS-Server auf ${dev.name} entfernt` });
                return { ok: true };
            }
            const trimmed = dnsIp.trim();
            if (!isValidIpv4(trimmed) && !isValidIpv6(trimmed)) {
                return { ok: false, error: `Ungültige DNS-Server-IP "${trimmed}".` };
            }
            dev.dnsServer = isValidIpv4(trimmed) ? trimmed : (compressIpv6(trimmed) ?? trimmed);
            emit({ kind: 'state:change', reason: `DNS-Server ${dev.dnsServer} auf ${dev.name} gesetzt` });
            return { ok: true };
        },
        setDnsRecord(deviceId, record) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!record.name || !record.name.trim()) {
                return { ok: false, error: 'DNS-Eintrag benötigt einen Hostnamen.' };
            }
            if (record.type !== 'A' && record.type !== 'AAAA' && record.type !== 'CNAME') {
                return { ok: false, error: `Ungültiger DNS-Typ "${String(record.type)}" (A, AAAA oder CNAME).` };
            }
            if (!record.value || !record.value.trim()) {
                return { ok: false, error: 'DNS-Eintrag benötigt einen Zielwert.' };
            }
            if (record.type === 'A' && !isValidIpv4(record.value)) {
                return { ok: false, error: `Ungültige IPv4-Adresse "${record.value}" für A-Record.` };
            }
            if (record.type === 'AAAA' && !isValidIpv6(record.value)) {
                return { ok: false, error: `Ungültige IPv6-Adresse "${record.value}" für AAAA-Record.` };
            }
            const cleaned = {
                name: record.name.trim(),
                type: record.type,
                value: record.type === 'AAAA'
                    ? (compressIpv6(record.value) ?? record.value.trim())
                    : record.value.trim(),
                ttl: record.ttl && record.ttl > 0 ? record.ttl : 300,
            };
            if (!dev.dnsRecords)
                dev.dnsRecords = [];
            const idx = dev.dnsRecords.findIndex((r) => r.name.toLowerCase() === cleaned.name.toLowerCase() && r.type === cleaned.type);
            if (idx !== -1)
                dev.dnsRecords[idx] = cleaned;
            else
                dev.dnsRecords.push(cleaned);
            emit({
                kind: 'state:change',
                reason: `DNS-Record ${cleaned.name} (${cleaned.type} → ${cleaned.value}) auf ${dev.name} gesetzt`,
            });
            return { ok: true };
        },
        removeDnsRecord(deviceId, name, type) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!dev.dnsRecords || dev.dnsRecords.length === 0) {
                return { ok: false, error: `Kein DNS-Eintrag "${name}" vorhanden.` };
            }
            const target = name.trim().toLowerCase();
            const before = dev.dnsRecords.length;
            dev.dnsRecords = dev.dnsRecords.filter((r) => {
                if (r.name.toLowerCase() !== target)
                    return true;
                if (type && r.type !== type)
                    return true;
                return false;
            });
            if (dev.dnsRecords.length === before) {
                return { ok: false, error: `DNS-Eintrag "${name}" nicht gefunden.` };
            }
            emit({ kind: 'state:change', reason: `DNS-Record "${name}" auf ${dev.name} entfernt` });
            return { ok: true };
        },
        dnsLookup(fromDeviceId, hostname, type = 'A') {
            const dev = getDeviceRef(fromDeviceId);
            if (dev && !isDevicePowered(dev)) {
                return { ok: false, error: `Gerät "${dev.name}" ist ausgeschaltet (stromlos).` };
            }
            return startDnsLookupInternal(fromDeviceId, hostname, type);
        },
        configureNat(deviceId, config) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!isL3RouterDevice(dev)) {
                return { ok: false, error: `Gerät "${dev.name}" unterstützt kein NAT/PAT.` };
            }
            if (config === null) {
                delete dev.nat;
                natTables.delete(deviceId);
                emit({ kind: 'state:change', reason: `NAT/PAT auf ${dev.name} deaktiviert` });
                return { ok: true };
            }
            if (typeof config.enabled !== 'boolean') {
                return { ok: false, error: 'NAT-Feld "enabled" muss boolean sein.' };
            }
            if (config.mode !== 'pat') {
                return { ok: false, error: 'Nur NAT/PAT-Modus ("pat") wird unterstützt.' };
            }
            if (!Array.isArray(config.insideIfaces)) {
                return { ok: false, error: 'NAT-Feld "insideIfaces" muss ein Array sein.' };
            }
            for (const inIf of config.insideIfaces) {
                if (!getInterfaceRef(dev, inIf)) {
                    return { ok: false, error: `Unbekannte NAT-Inside-Schnittstelle "${inIf}".` };
                }
            }
            if (config.outsideIface && !getInterfaceRef(dev, config.outsideIface)) {
                return { ok: false, error: `Unbekannte NAT-Outside-Schnittstelle "${config.outsideIface}".` };
            }
            if (config.outsideIface && config.insideIfaces.includes(config.outsideIface)) {
                return {
                    ok: false,
                    error: `Schnittstelle "${config.outsideIface}" kann nicht gleichzeitig Inside und Outside sein.`,
                };
            }
            dev.nat = {
                enabled: config.enabled,
                insideIfaces: Array.from(new Set(config.insideIfaces)),
                ...(config.outsideIface ? { outsideIface: config.outsideIface } : {}),
                mode: 'pat',
            };
            emit({ kind: 'state:change', reason: `NAT/PAT auf ${dev.name} aktualisiert` });
            return { ok: true };
        },
        getNatTranslations(deviceId) {
            const dev = getDeviceRef(deviceId);
            if (dev)
                pruneNatTable(dev);
            return (natTables.get(deviceId) ?? []).map((e) => ({ ...e }));
        },
        setAcl(deviceId, name, rules) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            const aclName = name.trim();
            if (!aclName)
                return { ok: false, error: 'ACL-Name darf nicht leer sein.' };
            if (!Array.isArray(rules))
                return { ok: false, error: 'ACL-Regeln müssen ein Array sein.' };
            const cleanedRules = [];
            for (let i = 0; i < rules.length; i++) {
                const r = rules[i];
                if (r.action !== 'permit' && r.action !== 'deny') {
                    return { ok: false, error: `Regel #${i + 1}: Ungültige Aktion "${String(r.action)}".` };
                }
                if (!['any', 'ip', 'icmp', 'tcp', 'udp', 'ipv6'].includes(r.protocol)) {
                    return { ok: false, error: `Regel #${i + 1}: Ungültiges Protokoll "${String(r.protocol)}".` };
                }
                const validAddr = (s) => {
                    const t = s.trim().toLowerCase();
                    return (t === 'any' ||
                        isValidIpv4(t) ||
                        parseCidr(t) !== null ||
                        isValidIpv6(t) ||
                        parseIpv6Cidr(t) !== null);
                };
                if (typeof r.src !== 'string' || !validAddr(r.src)) {
                    return { ok: false, error: `Regel #${i + 1}: Ungültige Quelladresse "${String(r.src)}".` };
                }
                if (typeof r.dst !== 'string' || !validAddr(r.dst)) {
                    return { ok: false, error: `Regel #${i + 1}: Ungültige Zieladresse "${String(r.dst)}".` };
                }
                if (r.dstPort !== undefined &&
                    (!Number.isInteger(r.dstPort) || r.dstPort < 1 || r.dstPort > 65535)) {
                    return { ok: false, error: `Regel #${i + 1}: Zielport muss zwischen 1 und 65535 liegen.` };
                }
                cleanedRules.push({
                    action: r.action,
                    protocol: r.protocol,
                    src: r.src.trim(),
                    dst: r.dst.trim(),
                    ...(r.dstPort !== undefined ? { dstPort: r.dstPort } : {}),
                });
            }
            if (!dev.acls)
                dev.acls = [];
            const idx = dev.acls.findIndex((a) => a.name === aclName);
            if (idx !== -1)
                dev.acls[idx] = { name: aclName, rules: cleanedRules };
            else
                dev.acls.push({ name: aclName, rules: cleanedRules });
            // Reset hit counters for this ACL
            aclHitCounters.get(deviceId)?.delete(aclName);
            emit({ kind: 'state:change', reason: `ACL "${aclName}" auf ${dev.name} aktualisiert` });
            return { ok: true };
        },
        removeAcl(deviceId, name) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!dev.acls || !dev.acls.some((a) => a.name === name)) {
                return { ok: false, error: `ACL "${name}" existiert auf ${dev.name} nicht.` };
            }
            dev.acls = dev.acls.filter((a) => a.name !== name);
            for (const iface of dev.interfaces) {
                if (iface.aclIn === name)
                    delete iface.aclIn;
                if (iface.aclOut === name)
                    delete iface.aclOut;
            }
            aclHitCounters.get(deviceId)?.delete(name);
            emit({ kind: 'state:change', reason: `ACL "${name}" auf ${dev.name} entfernt` });
            return { ok: true };
        },
        bindAcl(deviceId, ifaceId, direction, aclName) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            const iface = getInterfaceRef(dev, ifaceId);
            if (!iface) {
                return { ok: false, error: `Schnittstelle "${ifaceId}" auf ${dev.name} nicht gefunden.` };
            }
            if (direction !== 'in' && direction !== 'out') {
                return { ok: false, error: 'ACL-Richtung muss "in" oder "out" sein.' };
            }
            if (aclName !== null && aclName !== '') {
                if (!dev.acls?.some((a) => a.name === aclName)) {
                    return { ok: false, error: `ACL "${aclName}" existiert auf ${dev.name} nicht.` };
                }
                if (direction === 'in')
                    iface.aclIn = aclName;
                else
                    iface.aclOut = aclName;
            }
            else {
                if (direction === 'in')
                    delete iface.aclIn;
                else
                    delete iface.aclOut;
            }
            emit({
                kind: 'state:change',
                reason: `ACL-${direction.toUpperCase()} an ${dev.name}:${iface.name} ${aclName ? `auf "${aclName}" gesetzt` : 'entfernt'}`,
            });
            return { ok: true };
        },
        getAclsWithHits(deviceId) {
            const dev = getDeviceRef(deviceId);
            if (!dev || !dev.acls)
                return [];
            const devCounters = aclHitCounters.get(deviceId);
            return dev.acls.map((acl) => {
                const counter = devCounters?.get(acl.name);
                const boundInterfaces = [];
                for (const iface of dev.interfaces) {
                    if (iface.aclIn === acl.name) {
                        boundInterfaces.push({ ifaceId: iface.id, direction: 'in' });
                    }
                    if (iface.aclOut === acl.name) {
                        boundInterfaces.push({ ifaceId: iface.id, direction: 'out' });
                    }
                }
                return {
                    name: acl.name,
                    rules: acl.rules.map((r, idx) => ({
                        ...r,
                        ruleNumber: idx + 1,
                        hits: counter?.ruleHits[idx] ?? 0,
                    })),
                    implicitDenyHits: counter?.implicitDenyHits ?? 0,
                    boundInterfaces,
                };
            });
        },
        configureIpv6(deviceId, ifaceId, patch) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            const iface = getInterfaceRef(dev, ifaceId);
            if (!iface) {
                return { ok: false, error: `Schnittstelle "${ifaceId}" auf ${dev.name} nicht gefunden.` };
            }
            // Atomic validation before mutation
            let nextIpv6 = iface.ipv6;
            let nextSlaac = iface.slaac;
            let nextRaPrefix = iface.raPrefix;
            if ('ipv6' in patch) {
                if (patch.ipv6 === null || patch.ipv6 === '') {
                    nextIpv6 = undefined;
                }
                else if (typeof patch.ipv6 === 'string') {
                    const parsed = parseIpv6Cidr(patch.ipv6);
                    if (!parsed) {
                        return {
                            ok: false,
                            error: `Ungültige IPv6-CIDR-Adresse "${patch.ipv6}" (z. B. 2001:db8:1::1/64).`,
                        };
                    }
                    nextIpv6 = `${parsed.ip}/${parsed.prefix}`;
                }
                else {
                    return { ok: false, error: 'Ungültige IPv6-Angabe.' };
                }
            }
            if ('slaac' in patch) {
                if (patch.slaac !== undefined && typeof patch.slaac !== 'boolean') {
                    return { ok: false, error: 'SLAAC-Flag muss ein Wahrheitswert sein.' };
                }
                nextSlaac = patch.slaac;
            }
            if ('raPrefix' in patch) {
                if (patch.raPrefix === null || patch.raPrefix === '') {
                    nextRaPrefix = undefined;
                }
                else if (typeof patch.raPrefix === 'string') {
                    const parsedRa = parseIpv6Cidr(patch.raPrefix);
                    if (!parsedRa || parsedRa.prefix !== 64) {
                        return {
                            ok: false,
                            error: `RA-Präfix muss ein gültiges /64-IPv6-Präfix sein (z. B. 2001:db8:1::/64).`,
                        };
                    }
                    nextRaPrefix = `${parsedRa.network}/64`;
                }
                else {
                    return { ok: false, error: 'Ungültiges RA-Präfix.' };
                }
            }
            if (nextIpv6 !== undefined)
                iface.ipv6 = nextIpv6;
            else
                delete iface.ipv6;
            if (nextSlaac !== undefined)
                iface.slaac = nextSlaac;
            else
                delete iface.slaac;
            if (nextRaPrefix !== undefined)
                iface.raPrefix = nextRaPrefix;
            else
                delete iface.raPrefix;
            ensureIpv6LinkLocals();
            recomputeOspf(true);
            emit({
                kind: 'state:change',
                reason: `IPv6-Konfiguration an ${dev.name}:${iface.name} aktualisiert`,
            });
            return { ok: true };
        },
        addRoute6(deviceId, route) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            const parsed = parseIpv6Cidr(route.dst);
            if (!parsed) {
                return { ok: false, error: `Ungültiges IPv6-Zielpräfix "${route.dst}".` };
            }
            if (route.nextHop && !isValidIpv6(route.nextHop)) {
                return { ok: false, error: `Ungültiger IPv6-Next-Hop "${route.nextHop}".` };
            }
            if (route.iface && !getInterfaceRef(dev, route.iface)) {
                return { ok: false, error: `Unbekannte Schnittstelle "${route.iface}".` };
            }
            const normalizedDst = `${parsed.network}/${parsed.prefix}`;
            const entry = {
                dst: normalizedDst,
                ...(route.nextHop ? { nextHop: compressIpv6(route.nextHop) ?? route.nextHop.trim() } : {}),
                ...(route.iface ? { iface: route.iface.trim() } : {}),
            };
            if (!dev.routes6)
                dev.routes6 = [];
            const idx = dev.routes6.findIndex((r) => r.dst === normalizedDst);
            if (idx !== -1)
                dev.routes6[idx] = entry;
            else
                dev.routes6.push(entry);
            emit({ kind: 'state:change', reason: `IPv6-Route ${normalizedDst} auf ${dev.name} gesetzt` });
            return { ok: true };
        },
        removeRoute6(deviceId, indexOrDst) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!dev.routes6 || dev.routes6.length === 0) {
                return { ok: false, error: 'Keine statischen IPv6-Routen vorhanden.' };
            }
            if (typeof indexOrDst === 'number') {
                if (!Number.isInteger(indexOrDst) || indexOrDst < 0 || indexOrDst >= dev.routes6.length) {
                    return { ok: false, error: `Ungültiger IPv6-Routenindex ${indexOrDst}.` };
                }
                const [removed] = dev.routes6.splice(indexOrDst, 1);
                emit({ kind: 'state:change', reason: `IPv6-Route ${removed.dst} auf ${dev.name} entfernt` });
                return { ok: true };
            }
            const parsed = parseIpv6Cidr(indexOrDst);
            const targetDst = parsed ? `${parsed.network}/${parsed.prefix}` : indexOrDst.trim();
            const before = dev.routes6.length;
            dev.routes6 = dev.routes6.filter((r) => r.dst !== targetDst);
            if (dev.routes6.length === before) {
                return { ok: false, error: `IPv6-Route "${indexOrDst}" nicht gefunden.` };
            }
            emit({ kind: 'state:change', reason: `IPv6-Route ${targetDst} auf ${dev.name} entfernt` });
            return { ok: true };
        },
        getIpv6Routes(deviceId) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return [];
            return computeRoutes6(dev);
        },
        getIpv6Neighbors(deviceId) {
            const map = pruneIpv6NeighborMap(deviceId);
            return Array.from(map.values()).map((e) => ({ ...e }));
        },
        triggerSlaac(deviceId, ifaceId) {
            const dev = getDeviceRef(deviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${deviceId}" nicht gefunden.` };
            if (!isDevicePowered(dev)) {
                return { ok: false, error: `Gerät "${dev.name}" ist ausgeschaltet (stromlos).` };
            }
            if (dev.type === 'hub' || dev.type === 'switch') {
                return { ok: false, error: `Gerät "${dev.name}" unterstützt kein IPv6-SLAAC.` };
            }
            const targetIf = ifaceId
                ? getInterfaceRef(dev, ifaceId)
                : (dev.interfaces.find((i) => i.up && i.slaac && i.media !== 'console') ??
                    dev.interfaces.find((i) => i.up && !isLogicalInterface(i) && i.media !== 'console'));
            if (!targetIf) {
                return { ok: false, error: `Keine aktive Schnittstelle auf ${dev.name} gefunden.` };
            }
            if (!isInterfaceOperational(dev, targetIf)) {
                return { ok: false, error: `Schnittstelle ${targetIf.name} oder Link ist inaktiv.` };
            }
            if (!targetIf.ipv6LinkLocal) {
                targetIf.ipv6LinkLocal = macToLinkLocal(targetIf.mac);
            }
            sessionCounter += 1;
            const rsFrame = {
                id: nextPacketId(),
                ethType: 'IPv6',
                srcMac: targetIf.mac,
                dstMac: '33:33:00:00:00:02',
                ipv6: {
                    srcIp: targetIf.ipv6LinkLocal,
                    dstIp: 'ff02::2',
                    hopLimit: 255,
                    protocol: 'NDP',
                    icmpv6: {
                        type: 'rs',
                        targetMac: targetIf.mac,
                    },
                },
            };
            emitDecision(dev.id, 'forwarded', 'NDP', 'ICMPv6 RS (SLAAC)', `${dev.name}:${targetIf.name} sendet Router Solicitation (ff02::2) für SLAAC-Präfix-Erkennung`, summarizeFrame(rsFrame));
            emitCliOutput(dev.id, [`ICMPv6 Router Solicitation (SLAAC) auf ${targetIf.name} gesendet...`]);
            transmitFrame(dev, targetIf, rsFrame);
            return { ok: true, sessionId: `slaac-${sessionCounter}` };
        },
        testTcp(fromDeviceId, targetHostOrIp, port) {
            const dev = getDeviceRef(fromDeviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${fromDeviceId}" nicht gefunden.` };
            if (!isDevicePowered(dev)) {
                return { ok: false, error: `Gerät "${dev.name}" ist ausgeschaltet (stromlos).` };
            }
            if (dev.type === 'hub') {
                return { ok: false, error: 'Ein passiver Hub kann keinen TCP-Test senden.' };
            }
            if (!Number.isInteger(port) || port < 1 || port > 65535) {
                return { ok: false, error: `Ungültiger TCP-Port "${port}" (erwartet 1–65535).` };
            }
            const target = targetHostOrIp.trim();
            if (!target)
                return { ok: false, error: 'Zieladresse fehlt.' };
            if (isValidIpv4(target)) {
                return startTcpResolved(dev, target, false, port);
            }
            if (isValidIpv6(target)) {
                return startTcpResolved(dev, target, true, port);
            }
            if (dev.dnsServer) {
                return startDnsLookupInternal(dev.id, target, 'A', undefined, { kind: 'tcp', target, port });
            }
            return {
                ok: false,
                error: `Ziel "${target}" ist keine gültige IP-Adresse und kein DNS-Server ist konfiguriert.`,
            };
        },
        getEventLog() {
            return eventLog.slice();
        },
        clearEventLog() {
            eventLog.length = 0;
        },
        on(listener) {
            listeners.add(listener);
            return () => {
                listeners.delete(listener);
            };
        },
        step() {
            const next = queue.pop();
            if (!next)
                return [];
            const collected = [];
            const prev = currentStepCollector;
            currentStepCollector = collected;
            try {
                processScheduledItem(next);
            }
            finally {
                currentStepCollector = prev;
            }
            if (timeMs - lastAutoCheckpointTimeMs >= 10 || collected.length > 0) {
                recordAutoCheckpoint();
            }
            return collected;
        },
        stepUntilMs(targetMs, maxEvents = 1000) {
            const collected = [];
            const prev = currentStepCollector;
            currentStepCollector = collected;
            let count = 0;
            try {
                while (count < maxEvents) {
                    const head = queue.peek();
                    if (!head || head.timeMs > targetMs)
                        break;
                    queue.pop();
                    processScheduledItem(head);
                    count += 1;
                    if (timeMs - lastAutoCheckpointTimeMs >= 50) {
                        recordAutoCheckpoint();
                    }
                }
                const next = queue.peek();
                const limitReached = count >= maxEvents && next !== undefined && next.timeMs <= targetMs;
                // Only jump to the target when no earlier event is still waiting
                if (!limitReached && targetMs > timeMs) {
                    timeMs = targetMs;
                }
                if (dhcpClientLeases.size > 0)
                    expireDhcpClientLeases();
            }
            finally {
                currentStepCollector = prev;
            }
            if (count > 0 && (timeMs > lastAutoCheckpointTimeMs || eventSeq !== lastAutoCheckpointSeq)) {
                recordAutoCheckpoint();
            }
            return collected;
        },
        tick(deltaMs) {
            const safeDelta = Math.max(0, deltaMs);
            return sim.stepUntilMs(timeMs + safeDelta);
        },
        runToIdle(maxSteps = 2000) {
            const collected = [];
            const prev = currentStepCollector;
            currentStepCollector = collected;
            let steps = 0;
            try {
                while (steps < maxSteps) {
                    const head = queue.pop();
                    if (!head)
                        break;
                    processScheduledItem(head);
                    steps += 1;
                    if (timeMs - lastAutoCheckpointTimeMs >= 100) {
                        recordAutoCheckpoint();
                    }
                }
            }
            finally {
                currentStepCollector = prev;
            }
            if (steps > 0) {
                recordAutoCheckpoint();
            }
            return collected;
        },
        resetRuntime() {
            // Leases vanish with the server state, so clients give their DHCP addresses back
            // (otherwise two clients could end up with the same address after the reset)
            for (const key of Array.from(dhcpClientLeases.keys()))
                releaseDhcpClientLease(key);
            clearRuntimeState();
            lastOspfSnapshot = '';
            recomputeL2Topology(false);
            emit({ kind: 'state:change', reason: 'Simulationslaufzeit zurückgesetzt' });
            recordAutoCheckpoint('Zurückgesetzt', true);
        },
        ping(fromDeviceId, dstIp, opts) {
            const dev = getDeviceRef(fromDeviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${fromDeviceId}" nicht gefunden.` };
            if (!isDevicePowered(dev)) {
                return { ok: false, error: `Gerät "${dev.name}" ist ausgeschaltet (stromlos).` };
            }
            if (dev.type === 'hub') {
                return { ok: false, error: 'Ein passiver Hub kann keinen Ping senden.' };
            }
            const target = dstIp.trim();
            if (!target) {
                return { ok: false, error: 'Zieladresse fehlt.' };
            }
            if (isValidIpv4(target)) {
                return startPingResolved(dev, target, false, opts);
            }
            if (isValidIpv6(target)) {
                return startPingResolved(dev, target, true, opts);
            }
            if (target.toLowerCase() === 'localhost') {
                return startPingResolved(dev, '127.0.0.1', false, opts);
            }
            // Hostname -> resolve via real UDP/53 DNS query if dnsServer is configured
            if (dev.dnsServer) {
                return startDnsLookupInternal(dev.id, target, 'A', undefined, {
                    kind: 'ping',
                    target,
                    ...(opts ? { opts: JSON.parse(JSON.stringify(opts)) } : {}),
                });
            }
            return { ok: false, error: `Ungültige Ziel-IP-Adresse: "${dstIp}".` };
        },
        traceroute(fromDeviceId, dstIp, opts) {
            const dev = getDeviceRef(fromDeviceId);
            if (!dev)
                return { ok: false, error: `Gerät "${fromDeviceId}" nicht gefunden.` };
            if (!isDevicePowered(dev)) {
                return { ok: false, error: `Gerät "${dev.name}" ist ausgeschaltet (stromlos).` };
            }
            if (!isValidIpv4(dstIp)) {
                return { ok: false, error: `Ungültige Ziel-IP-Adresse: "${dstIp}".` };
            }
            if (dev.type === 'hub') {
                return { ok: false, error: 'Ein passiver Hub kann kein Traceroute senden.' };
            }
            sessionCounter += 1;
            icmpIdCounter += 1;
            const sessionId = `trace-${sessionCounter}`;
            const maxHops = Math.max(1, Math.min(30, opts?.maxHops ?? 15));
            const timeoutMs = Math.max(100, opts?.timeoutMs ?? 800);
            const trace = {
                id: sessionId,
                deviceId: dev.id,
                dstIp: dstIp.trim(),
                icmpId: icmpIdCounter,
                maxHops,
                timeoutMs,
                currentHop: 1,
                consecutiveTimeouts: 0,
                sentTimes: new Map(),
                answeredHops: new Set(),
                finished: false,
            };
            traceSessions.set(sessionId, trace);
            emitCliOutput(dev.id, [`Traceroute zu ${trace.dstIp}, max. ${maxHops} Hops:`]);
            scheduleItem({
                timeMs,
                kind: 'trace-probe',
                sessionId,
                hop: 1,
            });
            return { ok: true, sessionId };
        },
        execCli(deviceId, command, dialect) {
            const dev = getDeviceRef(deviceId);
            const effectiveDialect = dialect ?? topology.settings?.dialect ?? 'standard';
            if (!dev) {
                return {
                    ok: false,
                    lines: [`Gerät "${deviceId}" nicht gefunden.`],
                    prompt: '> ',
                    dialect: effectiveDialect,
                };
            }
            const session = getOrCreateCliSession(dev.id);
            const cliCtx = {
                getDevice: getDeviceRef,
                getAllDevices: () => topology.devices,
                getLinksForDevice,
                getArpTable: (id) => sim.getArpTable(id),
                getMacTable: (id) => sim.getMacTable(id),
                clearMacTable: (id) => sim.clearMacTable(id),
                getVlans: (id) => sim.getVlans(id),
                setVlan: (id, vlanId, name) => sim.setVlan(id, vlanId, name),
                deleteVlan: (id, vlanId) => sim.deleteVlan(id, vlanId),
                configureSwitchport: (id, ifId, patch) => sim.configureSwitchport(id, ifId, patch),
                setStpConfig: (id, patch) => sim.setStpConfig(id, patch),
                getStpState: (id) => sim.getStpState(id),
                getLagGroups: (id) => sim.getLagGroups(id),
                getRoutes: (id) => sim.getRoutes(id),
                configureInterface: (id, ifId, patch) => sim.configureInterface(id, ifId, patch),
                updateDevice: (id, patch) => sim.updateDevice(id, patch),
                addRoute: (id, route) => sim.addRoute(id, route),
                removeRoute: (id, dst, mask) => sim.removeRoute(id, dst, mask),
                ping: (id, ip, o) => sim.ping(id, ip, o),
                traceroute: (id, ip, o) => sim.traceroute(id, ip, o),
                getTime: () => timeMs,
                // M3 CLI hooks
                addSubinterface: (id, pId, vId, ip, m) => sim.addSubinterface(id, pId, vId, ip, m),
                addSvi: (id, vId, ip, m) => sim.addSvi(id, vId, ip, m),
                removeLogicalInterface: (id, ifId) => sim.removeLogicalInterface(id, ifId),
                configureOspf: (id, cfg) => sim.configureOspf(id, cfg),
                getOspfNeighbors: (id) => sim.getOspfNeighbors(id),
                getDhcpLeases: (id) => sim.getDhcpLeases(id),
                requestDhcp: (id, ifId) => sim.requestDhcp(id, ifId),
                setDnsServer: (id, dnsIp) => sim.setDnsServer(id, dnsIp),
                dnsLookup: (id, host, t) => sim.dnsLookup(id, host, t),
                configureNat: (id, cfg) => sim.configureNat(id, cfg),
                getNatTranslations: (id) => sim.getNatTranslations(id),
                setAcl: (id, name, rules) => sim.setAcl(id, name, rules),
                removeAcl: (id, name) => sim.removeAcl(id, name),
                bindAcl: (id, ifId, dir, name) => sim.bindAcl(id, ifId, dir, name),
                getAclsWithHits: (id) => sim.getAclsWithHits(id),
                configureIpv6: (id, ifId, patch) => sim.configureIpv6(id, ifId, patch),
                addRoute6: (id, r) => sim.addRoute6(id, r),
                removeRoute6: (id, idxOrDst) => sim.removeRoute6(id, idxOrDst),
                getIpv6Routes: (id) => sim.getIpv6Routes(id),
                getIpv6Neighbors: (id) => sim.getIpv6Neighbors(id),
                triggerSlaac: (id, ifId) => sim.triggerSlaac(id, ifId),
                testTcp: (id, target, port) => sim.testTcp(id, target, port),
                setDhcpPool: (id, pool) => sim.setDhcpPool(id, pool),
                commitChange: (id, reason, l2) => {
                    if (l2)
                        recomputeL2Topology(true);
                    else {
                        recomputeOspf(true);
                        recomputeVrrp(true);
                    }
                    const d = getDeviceRef(id);
                    emit({ kind: 'state:change', reason: `${d?.name ?? id}: ${reason}` });
                },
                getVrrpStatus: (id) => getVrrpStatus(id),
                getLldpNeighbors: (id) => getLldpNeighbors(id),
                saveStartupConfig: (id) => {
                    const d = getDeviceRef(id);
                    if (d)
                        saveStartupConfig(d);
                },
                removeDhcpPool: (id, name) => sim.removeDhcpPool(id, name),
                getDeviceLog: (id) => deviceLogs.get(id) ?? [],
                getNtpSources: (id) => {
                    const d = getDeviceRef(id);
                    return d ? ntpSources(d) : [];
                },
                getSnoopBindings,
                getPortErrors: (id, ifId) => portErrors.get(`${id}|${ifId}`) ?? { crc: 0, lateCollisions: 0 },
                getPortSecurityDynamic: (id, ifId) => Array.from(portSecurityDynamic.get(`${id}|${ifId}`) ?? []),
            };
            return execCliForDevice(cliCtx, dev, command, effectiveDialect, session);
        },
        getCliPrompt(deviceId, dialect) {
            const dev = getDeviceRef(deviceId);
            const effectiveDialect = dialect ?? topology.settings?.dialect ?? 'standard';
            if (!dev)
                return '> ';
            return getPromptForDevice(dev, effectiveDialect, getOrCreateCliSession(dev.id));
        },
        getCliCompletions(deviceId, partial, dialect) {
            const dev = getDeviceRef(deviceId);
            const effectiveDialect = dialect ?? topology.settings?.dialect ?? 'standard';
            if (!dev)
                return [];
            return getCompletionsForDevice(dev, partial, effectiveDialect, getOrCreateCliSession(dev.id));
        },
        getDialects() {
            return getDialects();
        },
    };
    recomputeL2Topology(false);
    recordAutoCheckpoint('Startzustand', true);
    return sim;
}
