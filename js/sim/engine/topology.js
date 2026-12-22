import { generateMac, ipToInt, isInSubnet, isValidIpv4, isValidMac, isValidMask, normalizeMac, parseCidr, } from './ip.js';
import { invalidDeviceExt, invalidInterfaceExt } from './ext-validate.js';
import { compressIpv6, ipv6CombinePrefixEui64, isValidIpv6, macToLinkLocal, parseIpv6Cidr, } from './ipv6.js';
const SWITCHPORT_MODE_SET = new Set(['access', 'trunk']);
const CHANNEL_MODE_SET = new Set(['active', 'passive', 'on']);
const DNS_TYPE_SET = new Set(['A', 'AAAA', 'CNAME']);
const ACL_ACTION_SET = new Set(['permit', 'deny']);
const ACL_PROTO_SET = new Set(['any', 'ip', 'icmp', 'tcp', 'udp', 'ipv6']);
const PORT_MEDIA_SET = new Set([
    'rj45-100m',
    'rj45-1g',
    'sfp-1g',
    'sfp-10g',
    'console',
    'serial-wan',
    'wifi',
]);
const CABLE_TYPE_SET = new Set([
    'straight',
    'crossover',
    'fiber-sm',
    'fiber-mm',
    'console',
    'serial',
]);
export function defaultSpeedForMedia(media) {
    switch (media ?? 'rj45-1g') {
        case 'rj45-100m':
            return 100;
        case 'rj45-1g':
            return 1000;
        case 'sfp-1g':
            return 1000;
        case 'sfp-10g':
            return 10000;
        case 'console':
            return 0.0096;
        case 'serial-wan':
            return 2;
        case 'wifi':
            return 300;
    }
}
function isSwitchLikeDevice(type) {
    return type === 'switch' || type === 'l3switch' || type === 'hub';
}
function isFiberMedia(media) {
    return media === 'sfp-1g' || media === 'sfp-10g';
}
function isCopperMedia(media) {
    return media === 'rj45-100m' || media === 'rj45-1g';
}
export function validateCableCompatibility(aType, aIf, bType, bIf, cableType = 'auto') {
    const mediaA = aIf.media ?? 'rj45-1g';
    const mediaB = bIf.media ?? 'rj45-1g';
    if (mediaA === 'wifi' || mediaB === 'wifi') {
        return {
            ok: false,
            error: 'WLAN-Schnittstellen (Wi-Fi) können nicht mit einem physischen Kabel verbunden werden.',
        };
    }
    // Console ports
    if (mediaA === 'console' || mediaB === 'console') {
        if (mediaA !== 'console' || mediaB !== 'console') {
            return {
                ok: false,
                error: 'Konsolen-Port (RS-232/CON) kann nur mit einem anderen Konsolen-Port verbunden werden.',
            };
        }
        if (cableType !== 'auto' && cableType !== 'console') {
            return {
                ok: false,
                error: 'Zwischen Konsolen-Ports darf nur ein Konsolenkabel (RS-232) verwendet werden.',
            };
        }
        return { ok: true, resolvedCable: 'console' };
    }
    if (cableType === 'console') {
        return {
            ok: false,
            error: 'Ein Konsolenkabel erfordert auf beiden Seiten einen Konsolen-Port (RS-232/CON).',
        };
    }
    // Serial WAN ports
    if (mediaA === 'serial-wan' || mediaB === 'serial-wan') {
        if (mediaA !== 'serial-wan' || mediaB !== 'serial-wan') {
            return {
                ok: false,
                error: 'Ein serieller WAN-Port kann nur mit einem anderen seriellen WAN-Port verbunden werden.',
            };
        }
        if (cableType !== 'auto' && cableType !== 'serial') {
            return {
                ok: false,
                error: 'Zwischen seriellen WAN-Ports darf nur ein serielles WAN-Kabel verwendet werden.',
            };
        }
        return { ok: true, resolvedCable: 'serial' };
    }
    if (cableType === 'serial') {
        return {
            ok: false,
            error: 'Ein serielles WAN-Kabel erfordert auf beiden Seiten einen seriellen WAN-Port.',
        };
    }
    // SFP / Fiber ports
    if (isFiberMedia(mediaA) || isFiberMedia(mediaB)) {
        if (!isFiberMedia(mediaA) || !isFiberMedia(mediaB)) {
            return {
                ok: false,
                error: 'Inkompatible Medien: Ein Glasfaser-SFP-Port kann nicht direkt mit einem RJ-45-Kupferport verbunden werden.',
            };
        }
        if (cableType === 'straight' || cableType === 'crossover') {
            return {
                ok: false,
                error: 'Kupferkabel (Patch/Crossover) passt nicht in einen Glasfaser-SFP-Port.',
            };
        }
        const resolved = cableType === 'auto' ? 'fiber-sm' : cableType;
        const warning = mediaA !== mediaB
            ? 'Geschwindigkeitsanpassung: 10G-SFP+ wird auf 1G-SFP heruntergetaktet (1000 Mbit/s).'
            : undefined;
        return { ok: true, resolvedCable: resolved, ...(warning ? { warning } : {}) };
    }
    if (cableType === 'fiber-sm' || cableType === 'fiber-mm') {
        return {
            ok: false,
            error: 'Glasfaserkabel (Singlemode/Multimode) kann nur in SFP/SFP+-Ports gesteckt werden — nicht in RJ-45-Kupferports.',
        };
    }
    // Copper RJ-45 ports
    if (isCopperMedia(mediaA) && isCopperMedia(mediaB)) {
        const bothSwitchLike = isSwitchLikeDevice(aType) && isSwitchLikeDevice(bType);
        const bothEndpoint = !isSwitchLikeDevice(aType) && !isSwitchLikeDevice(bType);
        const needsCrossover = bothSwitchLike || bothEndpoint;
        const warnings = [];
        const speedA = aIf.speedMbps ?? defaultSpeedForMedia(mediaA);
        const speedB = bIf.speedMbps ?? defaultSpeedForMedia(mediaB);
        if (speedA !== speedB) {
            warnings.push(`Autonegotiation: Geschwindigkeit wird auf ${Math.min(speedA, speedB)} Mbit/s begrenzt.`);
        }
        if (cableType === 'auto') {
            return {
                ok: true,
                resolvedCable: needsCrossover ? 'crossover' : 'straight',
                ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}),
            };
        }
        if (cableType === 'straight' && needsCrossover) {
            warnings.push('Hinweis: Zwischen gleichartigen Geräten ist klassisch ein Crossover-Kabel üblich (Auto-MDI-X aktiv).');
        }
        else if (cableType === 'crossover' && !needsCrossover) {
            warnings.push('Hinweis: Zwischen Endgerät und Switch/Hub ist normalerweise ein Patchkabel üblich (Auto-MDI-X aktiv).');
        }
        return {
            ok: true,
            resolvedCable: cableType,
            ...(warnings.length > 0 ? { warning: warnings.join(' ') } : {}),
        };
    }
    return {
        ok: false,
        error: `Inkompatible Port-Medien (${mediaA} ↔ ${mediaB}).`,
    };
}
function isValidAclAddr(val) {
    if (typeof val !== 'string')
        return false;
    const s = val.trim().toLowerCase();
    if (s === 'any')
        return true;
    if (isValidIpv4(s) || parseCidr(s) !== null)
        return true;
    if (isValidIpv6(s) || parseIpv6Cidr(s) !== null)
        return true;
    return false;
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
const DEVICE_TYPES = [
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
const DEVICE_TYPE_SET = new Set(DEVICE_TYPES);
const DEVICE_LABELS = {
    pc: { prefix: 'PC', idPrefix: 'pc', seedOffset: 100 },
    server: { prefix: 'Server', idPrefix: 'srv', seedOffset: 200 },
    switch: { prefix: 'SW', idPrefix: 'sw', seedOffset: 300 },
    l3switch: { prefix: 'L3SW', idPrefix: 'l3sw', seedOffset: 400 },
    router: { prefix: 'R', idPrefix: 'r', seedOffset: 500 },
    firewall: { prefix: 'FW', idPrefix: 'fw', seedOffset: 600 },
    ap: { prefix: 'AP', idPrefix: 'ap', seedOffset: 700 },
    hub: { prefix: 'HUB', idPrefix: 'hub', seedOffset: 800 },
    cloud: { prefix: 'Cloud', idPrefix: 'cloud', seedOffset: 900 },
};
function defaultInterfaceSpecs(type) {
    switch (type) {
        case 'pc':
            return [
                { name: 'eth0', media: 'rj45-1g' },
                { name: 'rs232', media: 'console' },
            ];
        case 'server':
            return [
                { name: 'eth0', media: 'rj45-1g' },
                { name: 'eth1', media: 'rj45-1g' },
                { name: 'sfp0', media: 'sfp-10g' },
            ];
        case 'router':
            return [
                { name: 'eth0', media: 'rj45-1g' },
                { name: 'eth1', media: 'rj45-1g' },
                { name: 'eth2', media: 'rj45-1g' },
                { name: 'sfp0', media: 'sfp-1g' },
                { name: 'ser0', media: 'serial-wan' },
                { name: 'con0', media: 'console' },
            ];
        case 'switch':
            return [
                { name: 'eth0', media: 'rj45-1g' },
                { name: 'eth1', media: 'rj45-1g' },
                { name: 'eth2', media: 'rj45-1g' },
                { name: 'eth3', media: 'rj45-1g' },
                { name: 'eth4', media: 'rj45-1g' },
                { name: 'eth5', media: 'rj45-1g' },
                { name: 'sfp0', media: 'sfp-1g' },
                { name: 'sfp1', media: 'sfp-1g' },
                { name: 'con0', media: 'console' },
            ];
        case 'l3switch':
            return [
                { name: 'eth0', media: 'rj45-1g' },
                { name: 'eth1', media: 'rj45-1g' },
                { name: 'eth2', media: 'rj45-1g' },
                { name: 'eth3', media: 'rj45-1g' },
                { name: 'eth4', media: 'rj45-1g' },
                { name: 'eth5', media: 'rj45-1g' },
                { name: 'sfp0', media: 'sfp-10g' },
                { name: 'sfp1', media: 'sfp-10g' },
                { name: 'con0', media: 'console' },
            ];
        case 'hub':
            return [
                { name: 'eth0', media: 'rj45-100m' },
                { name: 'eth1', media: 'rj45-100m' },
                { name: 'eth2', media: 'rj45-100m' },
                { name: 'eth3', media: 'rj45-100m' },
            ];
        case 'firewall':
            return [
                { name: 'wan0', media: 'rj45-1g' },
                { name: 'lan0', media: 'rj45-1g' },
                { name: 'dmz0', media: 'rj45-1g' },
                { name: 'con0', media: 'console' },
            ];
        case 'ap':
            return [
                { name: 'eth0', media: 'rj45-1g' },
                { name: 'wlan0', media: 'wifi' },
            ];
        case 'cloud':
            return [
                { name: 'eth0', media: 'rj45-1g' },
                { name: 'sfp0', media: 'sfp-10g' },
                { name: 'ser0', media: 'serial-wan' },
            ];
    }
}
function defaultRackPlacement(type, safeIndex) {
    switch (type) {
        case 'firewall':
            return { rackId: 'rack-1', u: 2 + (safeIndex - 1), heightU: 1 };
        case 'router':
            return { rackId: 'rack-1', u: 3 + (safeIndex - 1), heightU: 1 };
        case 'l3switch':
            return { rackId: 'rack-1', u: 6 + (safeIndex - 1), heightU: 1 };
        case 'switch':
            return { rackId: 'rack-1', u: 8 + (safeIndex - 1), heightU: 1 };
        case 'server':
            return { rackId: 'rack-1', u: 11 + (safeIndex - 1) * 2, heightU: 2 };
        default:
            return undefined;
    }
}
const RACK_TIER_PRIORITY = {
    switch: 1,
    l3switch: 2,
    router: 3,
    firewall: 4,
    server: 5,
};
/**
 * Computes a clean, non-overlapping 19"-rack layout following real-life data-center best practices:
 * - Top (HE 1..): Switches & L3-Switches (shortest patch cables to the top 24-port patch panel)
 * - Upper-middle: Routers & Firewalls (1 HE)
 * - Lower-middle / Bottom (heaviest): Servers (2 HE)
 */
export function computeAutoRackLayout(topology) {
    const rackable = topology.devices.filter((d) => RACK_TIER_PRIORITY[d.type] !== undefined);
    rackable.sort((a, b) => {
        const tierDiff = (RACK_TIER_PRIORITY[a.type] ?? 99) - (RACK_TIER_PRIORITY[b.type] ?? 99);
        if (tierDiff !== 0)
            return tierDiff;
        const nameCmp = a.name.localeCompare(b.name, undefined, { numeric: true });
        if (nameCmp !== 0)
            return nameCmp;
        return a.id.localeCompare(b.id);
    });
    const MAX_RACK_U = 42;
    const result = {};
    let rackIndex = 1;
    let nextU = 1;
    for (const dev of rackable) {
        const heightU = dev.type === 'server' ? 2 : 1;
        if (nextU + heightU - 1 > MAX_RACK_U) {
            rackIndex += 1;
            nextU = 1;
        }
        result[dev.id] = {
            rackId: `rack-${rackIndex}`,
            u: nextU,
            heightU,
        };
        nextU += heightU;
    }
    return result;
}
export function createDefaultDeviceSpec(type, index, x, y) {
    const safeIndex = Math.max(1, Math.floor(index));
    const meta = DEVICE_LABELS[type];
    const seed = meta.seedOffset + safeIndex;
    const portSpecs = defaultInterfaceSpecs(type);
    const interfaces = portSpecs.map((spec, i) => ({
        id: spec.name,
        name: spec.name,
        mac: generateMac(seed, i),
        up: true,
        media: spec.media,
        speedMbps: defaultSpeedForMedia(spec.media),
    }));
    const isSwitch = type === 'switch' || type === 'l3switch';
    // A rack has 48 units; further devices start unmounted
    const slot = defaultRackPlacement(type, safeIndex);
    const rack = slot && slot.u + slot.heightU - 1 <= 48 ? slot : undefined;
    return {
        id: `${meta.idPrefix}-${safeIndex}`,
        type,
        name: `${meta.prefix}${safeIndex}`,
        x: Math.round(x),
        y: Math.round(y),
        interfaces,
        routes: [],
        ...(isSwitch
            ? {
                vlans: [{ id: 1, name: 'default' }],
                stpEnabled: true,
                stpPriority: 32768,
            }
            : {}),
        ...(rack ? { rack } : {}),
    };
}
export function cloneTopology(topo) {
    return {
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: topo.name,
        devices: topo.devices.map((d) => ({
            id: d.id,
            type: d.type,
            name: d.name,
            x: d.x,
            y: d.y,
            interfaces: d.interfaces.map((iface) => ({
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
            })),
            routes: (d.routes ?? []).map((r) => ({
                dst: r.dst,
                mask: r.mask,
                ...(r.nextHop ? { nextHop: r.nextHop } : {}),
                ...(r.iface ? { iface: r.iface } : {}),
                ...(r.metric !== undefined ? { metric: r.metric } : {}),
            })),
            ...(d.vlans !== undefined
                ? { vlans: d.vlans.map((v) => ({ id: v.id, name: v.name })) }
                : {}),
            ...(d.stpEnabled !== undefined ? { stpEnabled: d.stpEnabled } : {}),
            ...(d.stpPriority !== undefined ? { stpPriority: d.stpPriority } : {}),
            ...(d.dnsServer !== undefined ? { dnsServer: d.dnsServer } : {}),
            ...(d.ospf !== undefined
                ? {
                    ospf: {
                        enabled: d.ospf.enabled,
                        ...(d.ospf.routerId !== undefined ? { routerId: d.ospf.routerId } : {}),
                        networks: d.ospf.networks.map((n) => ({
                            network: n.network,
                            mask: n.mask,
                            area: n.area,
                        })),
                    },
                }
                : {}),
            ...(d.dhcpPools !== undefined
                ? { dhcpPools: d.dhcpPools.map((p) => ({ ...p })) }
                : {}),
            ...(d.dnsRecords !== undefined
                ? { dnsRecords: d.dnsRecords.map((r) => ({ ...r })) }
                : {}),
            ...(d.nat !== undefined
                ? {
                    nat: {
                        enabled: d.nat.enabled,
                        insideIfaces: d.nat.insideIfaces.slice(),
                        ...(d.nat.outsideIface !== undefined ? { outsideIface: d.nat.outsideIface } : {}),
                        mode: d.nat.mode,
                    },
                }
                : {}),
            ...(d.acls !== undefined
                ? {
                    acls: d.acls.map((a) => ({
                        name: a.name,
                        rules: a.rules.map((r) => ({ ...r })),
                    })),
                }
                : {}),
            ...(d.routes6 !== undefined
                ? { routes6: d.routes6.map((r) => ({ ...r })) }
                : {}),
            ...(d.rack !== undefined ? { rack: { ...d.rack } } : {}),
            ...(d.powered !== undefined ? { powered: d.powered } : {}),
            ...(d.powerWatts !== undefined ? { powerWatts: d.powerWatts } : {}),
            ...(d.redundantPsu !== undefined ? { redundantPsu: d.redundantPsu } : {}),
            ...(d.ext !== undefined ? { ext: JSON.parse(JSON.stringify(d.ext)) } : {}),
        })),
        links: topo.links.map((l) => ({
            id: l.id,
            a: { deviceId: l.a.deviceId, ifaceId: l.a.ifaceId },
            b: { deviceId: l.b.deviceId, ifaceId: l.b.ifaceId },
            up: l.up,
            ...(l.speedMbps !== undefined ? { speedMbps: l.speedMbps } : {}),
            ...(l.latencyMs !== undefined ? { latencyMs: l.latencyMs } : {}),
            ...(l.cableType !== undefined ? { cableType: l.cableType } : {}),
            ...(l.faults !== undefined ? { faults: { ...l.faults } } : {}),
        })),
        ...(topo.settings ? { settings: { ...topo.settings } } : {}),
    };
}
function isRecord(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
export function validateTopologyJSON(raw) {
    if (!isRecord(raw)) {
        return { ok: false, error: 'Topologie-JSON muss ein Objekt sein.' };
    }
    if (raw.schema !== 'netzwerk-labor-topo') {
        return {
            ok: false,
            error: `Ungültiges Schema: erwartet "netzwerk-labor-topo", erhalten "${String(raw.schema)}".`,
        };
    }
    if (raw.version !== 1) {
        return {
            ok: false,
            error: `Nicht unterstützte Topologie-Version: ${String(raw.version)} (erwartet: 1).`,
        };
    }
    if (typeof raw.name !== 'string' || raw.name.trim().length === 0) {
        return { ok: false, error: 'Topologie-Name fehlt oder ist leer.' };
    }
    if (!Array.isArray(raw.devices)) {
        return { ok: false, error: 'Feld "devices" muss ein Array sein.' };
    }
    if (!Array.isArray(raw.links)) {
        return { ok: false, error: 'Feld "links" muss ein Array sein.' };
    }
    let settings;
    if (raw.settings !== undefined) {
        if (!isRecord(raw.settings)) {
            return { ok: false, error: 'Feld "settings" muss ein Objekt sein.' };
        }
        if (raw.settings.dialect !== undefined &&
            raw.settings.dialect !== 'standard' &&
            raw.settings.dialect !== 'classic-cli') {
            return {
                ok: false,
                error: `Ungültiger CLI-Dialekt in settings: "${String(raw.settings.dialect)}".`,
            };
        }
        settings = raw.settings.dialect ? { dialect: raw.settings.dialect } : {};
    }
    const deviceIds = new Set();
    const deviceIfaceMap = new Map();
    const devices = [];
    // rackId|u -> device id, to reject two devices in the same height unit
    const rackSlots = new Map();
    for (let i = 0; i < raw.devices.length; i++) {
        const d = raw.devices[i];
        if (!isRecord(d)) {
            return { ok: false, error: `Gerät #${i} ist kein Objekt.` };
        }
        if (typeof d.id !== 'string' || d.id.trim().length === 0) {
            return { ok: false, error: `Gerät #${i} hat keine gültige ID.` };
        }
        if (deviceIds.has(d.id)) {
            return { ok: false, error: `Doppelte Geräte-ID: "${d.id}".` };
        }
        if (typeof d.type !== 'string' || !DEVICE_TYPE_SET.has(d.type)) {
            return { ok: false, error: `Gerät "${d.id}" hat ungültigen Typ "${String(d.type)}".` };
        }
        if (typeof d.name !== 'string' || d.name.trim().length === 0) {
            return { ok: false, error: `Gerät "${d.id}" hat keinen gültigen Namen.` };
        }
        if (typeof d.x !== 'number' || !Number.isFinite(d.x) || typeof d.y !== 'number' || !Number.isFinite(d.y)) {
            return { ok: false, error: `Gerät "${d.id}" hat ungültige Koordinaten (x/y).` };
        }
        if (!Array.isArray(d.interfaces)) {
            return { ok: false, error: `Gerät "${d.id}" benötigt ein "interfaces"-Array.` };
        }
        const ifaceIds = new Set();
        const interfaces = [];
        for (let j = 0; j < d.interfaces.length; j++) {
            const iface = d.interfaces[j];
            if (!isRecord(iface)) {
                return { ok: false, error: `Schnittstelle #${j} von "${d.id}" ist kein Objekt.` };
            }
            if (typeof iface.id !== 'string' || iface.id.trim().length === 0) {
                return { ok: false, error: `Schnittstelle #${j} von "${d.id}" hat keine ID.` };
            }
            if (ifaceIds.has(iface.id)) {
                return { ok: false, error: `Doppelte Schnittstellen-ID "${iface.id}" auf Gerät "${d.id}".` };
            }
            if (typeof iface.name !== 'string' || iface.name.trim().length === 0) {
                return { ok: false, error: `Schnittstelle "${iface.id}" auf "${d.id}" hat keinen Namen.` };
            }
            if (typeof iface.mac !== 'string' || !isValidMac(iface.mac)) {
                return { ok: false, error: `Ungültige MAC-Adresse auf "${d.id}:${iface.id}".` };
            }
            if (typeof iface.up !== 'boolean') {
                return { ok: false, error: `Feld "up" auf "${d.id}:${iface.id}" muss boolean sein.` };
            }
            const hasIp = iface.ip !== undefined && iface.ip !== '';
            const hasMask = iface.mask !== undefined && iface.mask !== '';
            if (hasIp && (typeof iface.ip !== 'string' || !isValidIpv4(iface.ip))) {
                return { ok: false, error: `Ungültige IPv4-Adresse "${String(iface.ip)}" auf "${d.id}:${iface.id}".` };
            }
            if (hasMask && (typeof iface.mask !== 'string' || !isValidMask(iface.mask))) {
                return { ok: false, error: `Ungültige Subnetzmaske "${String(iface.mask)}" auf "${d.id}:${iface.id}".` };
            }
            if (hasIp !== hasMask) {
                return {
                    ok: false,
                    error: `Schnittstelle "${d.id}:${iface.id}" benötigt sowohl IP als auch Subnetzmaske.`,
                };
            }
            if (iface.switchportMode !== undefined &&
                (typeof iface.switchportMode !== 'string' || !SWITCHPORT_MODE_SET.has(iface.switchportMode))) {
                return {
                    ok: false,
                    error: `Ungültiger Switchport-Modus "${String(iface.switchportMode)}" auf "${d.id}:${iface.id}".`,
                };
            }
            if (iface.accessVlan !== undefined && !isValidVlanId(iface.accessVlan)) {
                return {
                    ok: false,
                    error: `Ungültige Access-VLAN-ID "${String(iface.accessVlan)}" auf "${d.id}:${iface.id}" (erwartet 1–4094).`,
                };
            }
            if (iface.nativeVlan !== undefined && !isValidVlanId(iface.nativeVlan)) {
                return {
                    ok: false,
                    error: `Ungültige Native-VLAN-ID "${String(iface.nativeVlan)}" auf "${d.id}:${iface.id}" (erwartet 1–4094).`,
                };
            }
            let allowedVlans;
            if (iface.allowedVlans !== undefined) {
                if (iface.allowedVlans === 'all') {
                    allowedVlans = 'all';
                }
                else if (Array.isArray(iface.allowedVlans)) {
                    const seen = new Set();
                    const list = [];
                    for (const v of iface.allowedVlans) {
                        if (!isValidVlanId(v)) {
                            return {
                                ok: false,
                                error: `Ungültige Allowed-VLAN-ID "${String(v)}" auf "${d.id}:${iface.id}" (erwartet 1–4094).`,
                            };
                        }
                        if (!seen.has(v)) {
                            seen.add(v);
                            list.push(v);
                        }
                    }
                    list.sort((a, b) => a - b);
                    allowedVlans = list;
                }
                else {
                    return {
                        ok: false,
                        error: `Feld "allowedVlans" auf "${d.id}:${iface.id}" muss "all" oder ein Zahlen-Array sein.`,
                    };
                }
            }
            if (iface.channelGroup !== undefined && !isValidChannelGroup(iface.channelGroup)) {
                return {
                    ok: false,
                    error: `Ungültige Kanalgruppe "${String(iface.channelGroup)}" auf "${d.id}:${iface.id}" (erwartet 1–64).`,
                };
            }
            if (iface.channelMode !== undefined &&
                (typeof iface.channelMode !== 'string' || !CHANNEL_MODE_SET.has(iface.channelMode))) {
                return {
                    ok: false,
                    error: `Ungültiger LAG-Modus "${String(iface.channelMode)}" auf "${d.id}:${iface.id}" (erwartet active, passive oder on).`,
                };
            }
            if (iface.parentId !== undefined && (typeof iface.parentId !== 'string' || iface.parentId.trim().length === 0)) {
                return {
                    ok: false,
                    error: `Ungültige Parent-Schnittstelle "${String(iface.parentId)}" auf "${d.id}:${iface.id}".`,
                };
            }
            if (iface.vlanId !== undefined && !isValidVlanId(iface.vlanId)) {
                return {
                    ok: false,
                    error: `Ungültige VLAN-ID "${String(iface.vlanId)}" auf "${d.id}:${iface.id}" (erwartet 1–4094).`,
                };
            }
            if (iface.isSvi !== undefined && typeof iface.isSvi !== 'boolean') {
                return {
                    ok: false,
                    error: `Feld "isSvi" auf "${d.id}:${iface.id}" muss boolean sein.`,
                };
            }
            if (iface.dhcp !== undefined && typeof iface.dhcp !== 'boolean') {
                return {
                    ok: false,
                    error: `Feld "dhcp" auf "${d.id}:${iface.id}" muss boolean sein.`,
                };
            }
            let normalizedIpv6;
            if (iface.ipv6 !== undefined && iface.ipv6 !== '') {
                if (typeof iface.ipv6 !== 'string') {
                    return { ok: false, error: `Ungültige IPv6-Adresse auf "${d.id}:${iface.id}".` };
                }
                const parsed6 = parseIpv6Cidr(iface.ipv6);
                if (!parsed6) {
                    return {
                        ok: false,
                        error: `Ungültige IPv6-CIDR-Adresse "${iface.ipv6}" auf "${d.id}:${iface.id}".`,
                    };
                }
                normalizedIpv6 = `${parsed6.ip}/${parsed6.prefix}`;
            }
            let normalizedIpv6LL;
            if (iface.ipv6LinkLocal !== undefined && iface.ipv6LinkLocal !== '') {
                if (typeof iface.ipv6LinkLocal !== 'string' || !isValidIpv6(iface.ipv6LinkLocal)) {
                    return {
                        ok: false,
                        error: `Ungültige IPv6-Link-Local-Adresse "${String(iface.ipv6LinkLocal)}" auf "${d.id}:${iface.id}".`,
                    };
                }
                normalizedIpv6LL = compressIpv6(iface.ipv6LinkLocal) ?? undefined;
            }
            if (iface.slaac !== undefined && typeof iface.slaac !== 'boolean') {
                return {
                    ok: false,
                    error: `Feld "slaac" auf "${d.id}:${iface.id}" muss boolean sein.`,
                };
            }
            let normalizedRaPrefix;
            if (iface.raPrefix !== undefined && iface.raPrefix !== '') {
                if (typeof iface.raPrefix !== 'string') {
                    return { ok: false, error: `Ungültiges RA-Präfix auf "${d.id}:${iface.id}".` };
                }
                const parsedRa = parseIpv6Cidr(iface.raPrefix);
                if (!parsedRa || parsedRa.prefix !== 64) {
                    return {
                        ok: false,
                        error: `Ungültiges RA-Präfix "${iface.raPrefix}" auf "${d.id}:${iface.id}" (erwartet /64-Präfix).`,
                    };
                }
                normalizedRaPrefix = `${parsedRa.network}/64`;
            }
            if (iface.aclIn !== undefined && (typeof iface.aclIn !== 'string' || iface.aclIn.trim().length === 0)) {
                return {
                    ok: false,
                    error: `Ungültiger ACL-In-Name auf "${d.id}:${iface.id}".`,
                };
            }
            if (iface.aclOut !== undefined && (typeof iface.aclOut !== 'string' || iface.aclOut.trim().length === 0)) {
                return {
                    ok: false,
                    error: `Ungültiger ACL-Out-Name auf "${d.id}:${iface.id}".`,
                };
            }
            if (iface.media !== undefined &&
                (typeof iface.media !== 'string' || !PORT_MEDIA_SET.has(iface.media))) {
                return {
                    ok: false,
                    error: `Ungültiges Port-Medium "${String(iface.media)}" auf "${d.id}:${iface.id}".`,
                };
            }
            if (iface.speedMbps !== undefined &&
                (typeof iface.speedMbps !== 'number' || !Number.isFinite(iface.speedMbps) || iface.speedMbps <= 0)) {
                return {
                    ok: false,
                    error: `Ungültige Port-Geschwindigkeit "${String(iface.speedMbps)}" auf "${d.id}:${iface.id}".`,
                };
            }
            ifaceIds.add(iface.id);
            interfaces.push({
                id: iface.id,
                name: iface.name,
                mac: normalizeMac(iface.mac),
                ...(hasIp ? { ip: iface.ip.trim(), mask: iface.mask.trim() } : {}),
                up: iface.up,
                ...(iface.switchportMode !== undefined
                    ? { switchportMode: iface.switchportMode }
                    : {}),
                ...(iface.accessVlan !== undefined ? { accessVlan: iface.accessVlan } : {}),
                ...(iface.nativeVlan !== undefined ? { nativeVlan: iface.nativeVlan } : {}),
                ...(allowedVlans !== undefined ? { allowedVlans } : {}),
                ...(iface.channelGroup !== undefined ? { channelGroup: iface.channelGroup } : {}),
                ...(iface.channelMode !== undefined ? { channelMode: iface.channelMode } : {}),
                ...(iface.parentId !== undefined ? { parentId: iface.parentId.trim() } : {}),
                ...(iface.vlanId !== undefined ? { vlanId: iface.vlanId } : {}),
                ...(iface.isSvi !== undefined ? { isSvi: iface.isSvi } : {}),
                ...(iface.dhcp !== undefined ? { dhcp: iface.dhcp } : {}),
                ...(normalizedIpv6 !== undefined ? { ipv6: normalizedIpv6 } : {}),
                ...(normalizedIpv6LL !== undefined ? { ipv6LinkLocal: normalizedIpv6LL } : {}),
                ...(iface.slaac !== undefined ? { slaac: iface.slaac } : {}),
                ...(normalizedRaPrefix !== undefined ? { raPrefix: normalizedRaPrefix } : {}),
                ...(iface.aclIn !== undefined ? { aclIn: iface.aclIn.trim() } : {}),
                ...(iface.aclOut !== undefined ? { aclOut: iface.aclOut.trim() } : {}),
                ...(iface.media !== undefined ? { media: iface.media } : {}),
                ...(iface.speedMbps !== undefined ? { speedMbps: iface.speedMbps } : {}),
                ...(isRecord(iface.ext) ? { ext: JSON.parse(JSON.stringify(iface.ext)) } : {}),
            });
        }
        for (const iface of d.interfaces) {
            const bad = invalidInterfaceExt(iface.ext);
            if (bad)
                return { ok: false, error: `Ungültige Erweiterung "${bad}" an Schnittstelle "${String(iface.id)}" auf "${d.id}".` };
        }
        const badExt = invalidDeviceExt(d.ext);
        if (badExt)
            return { ok: false, error: `Ungültige Erweiterung "${badExt}" auf Gerät "${d.id}".` };
        // Verify subinterface parentId references exist on the same device
        for (const iface of interfaces) {
            if (iface.parentId !== undefined) {
                if (iface.parentId === iface.id || !ifaceIds.has(iface.parentId)) {
                    return {
                        ok: false,
                        error: `Subinterface "${iface.id}" auf Gerät "${d.id}" verweist auf unbekannte Parent-Schnittstelle "${iface.parentId}".`,
                    };
                }
            }
        }
        let vlans;
        if (d.vlans !== undefined) {
            if (!Array.isArray(d.vlans)) {
                return { ok: false, error: `Feld "vlans" auf Gerät "${d.id}" muss ein Array sein.` };
            }
            const vlanIds = new Set();
            vlans = [];
            for (let vIdx = 0; vIdx < d.vlans.length; vIdx++) {
                const v = d.vlans[vIdx];
                if (!isRecord(v)) {
                    return { ok: false, error: `VLAN #${vIdx} auf Gerät "${d.id}" ist kein Objekt.` };
                }
                if (!isValidVlanId(v.id)) {
                    return {
                        ok: false,
                        error: `Ungültige VLAN-ID "${String(v.id)}" auf Gerät "${d.id}" (erwartet 1–4094).`,
                    };
                }
                if (vlanIds.has(v.id)) {
                    return { ok: false, error: `Doppelte VLAN-ID ${v.id} auf Gerät "${d.id}".` };
                }
                if (typeof v.name !== 'string' || v.name.trim().length === 0) {
                    return { ok: false, error: `VLAN ${v.id} auf Gerät "${d.id}" benötigt einen Namen.` };
                }
                vlanIds.add(v.id);
                vlans.push({ id: v.id, name: v.name.trim() });
            }
            vlans.sort((a, b) => a.id - b.id);
        }
        if (d.stpEnabled !== undefined && typeof d.stpEnabled !== 'boolean') {
            return { ok: false, error: `Feld "stpEnabled" auf Gerät "${d.id}" muss boolean sein.` };
        }
        if (d.stpPriority !== undefined && !isValidStpPriority(d.stpPriority)) {
            return {
                ok: false,
                error: `Ungültige STP-Priorität "${String(d.stpPriority)}" auf Gerät "${d.id}" (erwartet 0–61440 in 4096er-Schritten).`,
            };
        }
        const routes = [];
        if (d.routes !== undefined) {
            if (!Array.isArray(d.routes)) {
                return { ok: false, error: `Feld "routes" auf Gerät "${d.id}" muss ein Array sein.` };
            }
            for (let rIdx = 0; rIdx < d.routes.length; rIdx++) {
                const r = d.routes[rIdx];
                if (!isRecord(r)) {
                    return { ok: false, error: `Route #${rIdx} auf Gerät "${d.id}" ist kein Objekt.` };
                }
                if (typeof r.dst !== 'string' || !isValidIpv4(r.dst)) {
                    return { ok: false, error: `Ungültiges Zielnetz in Route #${rIdx} auf "${d.id}".` };
                }
                if (typeof r.mask !== 'string' || !isValidMask(r.mask)) {
                    return { ok: false, error: `Ungültige Maske in Route #${rIdx} auf "${d.id}".` };
                }
                if (r.nextHop !== undefined && (typeof r.nextHop !== 'string' || !isValidIpv4(r.nextHop))) {
                    return { ok: false, error: `Ungültiger Next-Hop in Route #${rIdx} auf "${d.id}".` };
                }
                if (r.iface !== undefined && typeof r.iface !== 'string') {
                    return { ok: false, error: `Ungültige Schnittstelle in Route #${rIdx} auf "${d.id}".` };
                }
                if (r.metric !== undefined && (typeof r.metric !== 'number' || !Number.isFinite(r.metric))) {
                    return { ok: false, error: `Ungültige Metrik in Route #${rIdx} auf "${d.id}".` };
                }
                routes.push({
                    dst: r.dst.trim(),
                    mask: r.mask.trim(),
                    ...(r.nextHop ? { nextHop: r.nextHop.trim() } : {}),
                    ...(r.iface ? { iface: r.iface.trim() } : {}),
                    ...(r.metric !== undefined ? { metric: r.metric } : {}),
                });
            }
        }
        // M3 Device-level fields validation
        let dnsServer;
        if (d.dnsServer !== undefined && d.dnsServer !== '') {
            if (typeof d.dnsServer !== 'string' || (!isValidIpv4(d.dnsServer) && !isValidIpv6(d.dnsServer))) {
                return {
                    ok: false,
                    error: `Ungültige DNS-Server-Adresse "${String(d.dnsServer)}" auf Gerät "${d.id}".`,
                };
            }
            dnsServer = isValidIpv4(d.dnsServer) ? d.dnsServer.trim() : (compressIpv6(d.dnsServer) ?? d.dnsServer.trim());
        }
        let ospf;
        if (d.ospf !== undefined) {
            if (!isRecord(d.ospf)) {
                return { ok: false, error: `Feld "ospf" auf Gerät "${d.id}" muss ein Objekt sein.` };
            }
            if (typeof d.ospf.enabled !== 'boolean') {
                return { ok: false, error: `Feld "ospf.enabled" auf Gerät "${d.id}" muss boolean sein.` };
            }
            if (d.ospf.routerId !== undefined && d.ospf.routerId !== '') {
                if (typeof d.ospf.routerId !== 'string' || !isValidIpv4(d.ospf.routerId)) {
                    return {
                        ok: false,
                        error: `Ungültige OSPF Router-ID "${String(d.ospf.routerId)}" auf Gerät "${d.id}".`,
                    };
                }
            }
            if (!Array.isArray(d.ospf.networks)) {
                return { ok: false, error: `Feld "ospf.networks" auf Gerät "${d.id}" muss ein Array sein.` };
            }
            const networks = [];
            for (let nIdx = 0; nIdx < d.ospf.networks.length; nIdx++) {
                const net = d.ospf.networks[nIdx];
                if (!isRecord(net)) {
                    return { ok: false, error: `OSPF-Netz #${nIdx} auf Gerät "${d.id}" ist kein Objekt.` };
                }
                if (typeof net.network !== 'string' || !isValidIpv4(net.network)) {
                    return { ok: false, error: `Ungültiges OSPF-Netzwerk #${nIdx} auf Gerät "${d.id}".` };
                }
                if (typeof net.mask !== 'string' || !isValidMask(net.mask)) {
                    return { ok: false, error: `Ungültige OSPF-Maske #${nIdx} auf Gerät "${d.id}".` };
                }
                if (typeof net.area !== 'number' || !Number.isInteger(net.area) || net.area < 0) {
                    return { ok: false, error: `Ungültige OSPF-Area #${nIdx} auf Gerät "${d.id}".` };
                }
                networks.push({ network: net.network.trim(), mask: net.mask.trim(), area: net.area });
            }
            ospf = {
                enabled: d.ospf.enabled,
                ...(typeof d.ospf.routerId === 'string' && d.ospf.routerId.trim()
                    ? { routerId: d.ospf.routerId.trim() }
                    : {}),
                networks,
            };
        }
        let dhcpPools;
        if (d.dhcpPools !== undefined) {
            if (!Array.isArray(d.dhcpPools)) {
                return { ok: false, error: `Feld "dhcpPools" auf Gerät "${d.id}" muss ein Array sein.` };
            }
            dhcpPools = [];
            for (let pIdx = 0; pIdx < d.dhcpPools.length; pIdx++) {
                const p = d.dhcpPools[pIdx];
                if (!isRecord(p)) {
                    return { ok: false, error: `DHCP-Pool #${pIdx} auf Gerät "${d.id}" ist kein Objekt.` };
                }
                if (typeof p.name !== 'string' || p.name.trim().length === 0) {
                    return { ok: false, error: `DHCP-Pool #${pIdx} auf Gerät "${d.id}" benötigt einen Namen.` };
                }
                if (typeof p.network !== 'string' || !isValidIpv4(p.network)) {
                    return { ok: false, error: `Ungültiges Netzwerk im DHCP-Pool "${p.name}" auf "${d.id}".` };
                }
                if (typeof p.mask !== 'string' || !isValidMask(p.mask)) {
                    return { ok: false, error: `Ungültige Maske im DHCP-Pool "${p.name}" auf "${d.id}".` };
                }
                if (typeof p.rangeStart !== 'string' || !isValidIpv4(p.rangeStart) || !isInSubnet(p.rangeStart, p.network, p.mask)) {
                    return { ok: false, error: `Ungültige Start-IP im DHCP-Pool "${p.name}" auf "${d.id}".` };
                }
                if (typeof p.rangeEnd !== 'string' || !isValidIpv4(p.rangeEnd) || !isInSubnet(p.rangeEnd, p.network, p.mask)) {
                    return { ok: false, error: `Ungültige End-IP im DHCP-Pool "${p.name}" auf "${d.id}".` };
                }
                if (ipToInt(p.rangeStart) > ipToInt(p.rangeEnd)) {
                    return { ok: false, error: `DHCP-Pool "${p.name}" auf "${d.id}": Start-IP liegt hinter End-IP.` };
                }
                if (p.gateway !== undefined && p.gateway !== '' && (typeof p.gateway !== 'string' || !isValidIpv4(p.gateway))) {
                    return { ok: false, error: `Ungültiges Gateway im DHCP-Pool "${p.name}" auf "${d.id}".` };
                }
                if (p.dns !== undefined && p.dns !== '' && (typeof p.dns !== 'string' || !isValidIpv4(p.dns))) {
                    return { ok: false, error: `Ungültige DNS-IP im DHCP-Pool "${p.name}" auf "${d.id}".` };
                }
                if (p.leaseTimeSec !== undefined && (typeof p.leaseTimeSec !== 'number' || p.leaseTimeSec <= 0)) {
                    return { ok: false, error: `Ungültige Lease-Zeit im DHCP-Pool "${p.name}" auf "${d.id}".` };
                }
                dhcpPools.push({
                    name: p.name.trim(),
                    network: p.network.trim(),
                    mask: p.mask.trim(),
                    rangeStart: p.rangeStart.trim(),
                    rangeEnd: p.rangeEnd.trim(),
                    ...(typeof p.gateway === 'string' && p.gateway.trim() ? { gateway: p.gateway.trim() } : {}),
                    ...(typeof p.dns === 'string' && p.dns.trim() ? { dns: p.dns.trim() } : {}),
                    ...(p.leaseTimeSec !== undefined ? { leaseTimeSec: p.leaseTimeSec } : {}),
                });
            }
        }
        let dnsRecords;
        if (d.dnsRecords !== undefined) {
            if (!Array.isArray(d.dnsRecords)) {
                return { ok: false, error: `Feld "dnsRecords" auf Gerät "${d.id}" muss ein Array sein.` };
            }
            dnsRecords = [];
            for (let rIdx = 0; rIdx < d.dnsRecords.length; rIdx++) {
                const rec = d.dnsRecords[rIdx];
                if (!isRecord(rec)) {
                    return { ok: false, error: `DNS-Eintrag #${rIdx} auf Gerät "${d.id}" ist kein Objekt.` };
                }
                if (typeof rec.name !== 'string' || rec.name.trim().length === 0) {
                    return { ok: false, error: `DNS-Eintrag #${rIdx} auf Gerät "${d.id}" benötigt einen Namen.` };
                }
                if (typeof rec.type !== 'string' || !DNS_TYPE_SET.has(rec.type)) {
                    return { ok: false, error: `Ungültiger DNS-Typ "${String(rec.type)}" auf "${d.id}" (A, AAAA oder CNAME).` };
                }
                if (typeof rec.value !== 'string' || rec.value.trim().length === 0) {
                    return { ok: false, error: `DNS-Eintrag "${rec.name}" auf "${d.id}" benötigt einen Wert.` };
                }
                if (rec.type === 'A' && !isValidIpv4(rec.value)) {
                    return { ok: false, error: `Ungültige IPv4-Adresse "${rec.value}" im A-Record "${rec.name}" auf "${d.id}".` };
                }
                if (rec.type === 'AAAA' && !isValidIpv6(rec.value)) {
                    return { ok: false, error: `Ungültige IPv6-Adresse "${rec.value}" im AAAA-Record "${rec.name}" auf "${d.id}".` };
                }
                if (rec.ttl !== undefined && (typeof rec.ttl !== 'number' || rec.ttl <= 0)) {
                    return { ok: false, error: `Ungültige TTL im DNS-Eintrag "${rec.name}" auf "${d.id}".` };
                }
                dnsRecords.push({
                    name: rec.name.trim(),
                    type: rec.type,
                    value: rec.type === 'AAAA' ? (compressIpv6(rec.value) ?? rec.value.trim()) : rec.value.trim(),
                    ...(rec.ttl !== undefined ? { ttl: rec.ttl } : {}),
                });
            }
        }
        let nat;
        if (d.nat !== undefined) {
            if (!isRecord(d.nat)) {
                return { ok: false, error: `Feld "nat" auf Gerät "${d.id}" muss ein Objekt sein.` };
            }
            if (typeof d.nat.enabled !== 'boolean') {
                return { ok: false, error: `Feld "nat.enabled" auf Gerät "${d.id}" muss boolean sein.` };
            }
            if (!Array.isArray(d.nat.insideIfaces) || !d.nat.insideIfaces.every((x) => typeof x === 'string')) {
                return { ok: false, error: `Feld "nat.insideIfaces" auf Gerät "${d.id}" muss ein String-Array sein.` };
            }
            if (d.nat.outsideIface !== undefined && typeof d.nat.outsideIface !== 'string') {
                return { ok: false, error: `Feld "nat.outsideIface" auf Gerät "${d.id}" muss ein String sein.` };
            }
            if (d.nat.mode !== 'pat') {
                return { ok: false, error: `Ungültiger NAT-Modus "${String(d.nat.mode)}" auf "${d.id}" (erwartet "pat").` };
            }
            nat = {
                enabled: d.nat.enabled,
                insideIfaces: d.nat.insideIfaces.map((x) => x.trim()).filter(Boolean),
                ...(d.nat.outsideIface && d.nat.outsideIface.trim()
                    ? { outsideIface: d.nat.outsideIface.trim() }
                    : {}),
                mode: 'pat',
            };
        }
        let acls;
        if (d.acls !== undefined) {
            if (!Array.isArray(d.acls)) {
                return { ok: false, error: `Feld "acls" auf Gerät "${d.id}" muss ein Array sein.` };
            }
            const aclNames = new Set();
            acls = [];
            for (let aIdx = 0; aIdx < d.acls.length; aIdx++) {
                const acl = d.acls[aIdx];
                if (!isRecord(acl)) {
                    return { ok: false, error: `ACL #${aIdx} auf Gerät "${d.id}" ist kein Objekt.` };
                }
                if (typeof acl.name !== 'string' || acl.name.trim().length === 0) {
                    return { ok: false, error: `ACL #${aIdx} auf Gerät "${d.id}" benötigt einen Namen.` };
                }
                const aclName = acl.name.trim();
                if (aclNames.has(aclName)) {
                    return { ok: false, error: `Doppelter ACL-Name "${aclName}" auf Gerät "${d.id}".` };
                }
                if (!Array.isArray(acl.rules)) {
                    return { ok: false, error: `ACL "${aclName}" auf Gerät "${d.id}" benötigt ein "rules"-Array.` };
                }
                const rules = [];
                for (let rIdx = 0; rIdx < acl.rules.length; rIdx++) {
                    const rule = acl.rules[rIdx];
                    if (!isRecord(rule)) {
                        return { ok: false, error: `ACL-Regel #${rIdx} in "${aclName}" auf "${d.id}" ist kein Objekt.` };
                    }
                    if (typeof rule.action !== 'string' || !ACL_ACTION_SET.has(rule.action)) {
                        return { ok: false, error: `Ungültige ACL-Aktion "${String(rule.action)}" in "${aclName}" auf "${d.id}".` };
                    }
                    if (typeof rule.protocol !== 'string' || !ACL_PROTO_SET.has(rule.protocol)) {
                        return { ok: false, error: `Ungültiges ACL-Protokoll "${String(rule.protocol)}" in "${aclName}" auf "${d.id}".` };
                    }
                    if (!isValidAclAddr(rule.src)) {
                        return { ok: false, error: `Ungültige Quelladresse "${String(rule.src)}" in ACL "${aclName}" auf "${d.id}".` };
                    }
                    if (!isValidAclAddr(rule.dst)) {
                        return { ok: false, error: `Ungültige Zieladresse "${String(rule.dst)}" in ACL "${aclName}" auf "${d.id}".` };
                    }
                    if (rule.dstPort !== undefined &&
                        (typeof rule.dstPort !== 'number' || !Number.isInteger(rule.dstPort) || rule.dstPort < 1 || rule.dstPort > 65535)) {
                        return { ok: false, error: `Ungültiger Zielport "${String(rule.dstPort)}" in ACL "${aclName}" auf "${d.id}".` };
                    }
                    rules.push({
                        action: rule.action,
                        protocol: rule.protocol,
                        src: rule.src.trim(),
                        dst: rule.dst.trim(),
                        ...(rule.dstPort !== undefined ? { dstPort: rule.dstPort } : {}),
                    });
                }
                aclNames.add(aclName);
                acls.push({ name: aclName, rules });
            }
        }
        let routes6;
        if (d.routes6 !== undefined) {
            if (!Array.isArray(d.routes6)) {
                return { ok: false, error: `Feld "routes6" auf Gerät "${d.id}" muss ein Array sein.` };
            }
            routes6 = [];
            for (let rIdx = 0; rIdx < d.routes6.length; rIdx++) {
                const r6 = d.routes6[rIdx];
                if (!isRecord(r6)) {
                    return { ok: false, error: `IPv6-Route #${rIdx} auf Gerät "${d.id}" ist kein Objekt.` };
                }
                if (typeof r6.dst !== 'string' || !parseIpv6Cidr(r6.dst)) {
                    return { ok: false, error: `Ungültiges IPv6-Zielpräfix "${String(r6.dst)}" in Route #${rIdx} auf "${d.id}".` };
                }
                if (r6.nextHop !== undefined && r6.nextHop !== '' && (typeof r6.nextHop !== 'string' || !isValidIpv6(r6.nextHop))) {
                    return { ok: false, error: `Ungültiger IPv6-Next-Hop "${String(r6.nextHop)}" in Route #${rIdx} auf "${d.id}".` };
                }
                if (r6.iface !== undefined && typeof r6.iface !== 'string') {
                    return { ok: false, error: `Ungültige Schnittstelle in IPv6-Route #${rIdx} auf "${d.id}".` };
                }
                const parsedDst = parseIpv6Cidr(r6.dst);
                routes6.push({
                    dst: `${parsedDst.network}/${parsedDst.prefix}`,
                    ...(typeof r6.nextHop === 'string' && r6.nextHop.trim()
                        ? { nextHop: compressIpv6(r6.nextHop) ?? r6.nextHop.trim() }
                        : {}),
                    ...(r6.iface && r6.iface.trim() ? { iface: r6.iface.trim() } : {}),
                });
            }
        }
        let rack;
        if (d.rack !== undefined) {
            if (!isRecord(d.rack)) {
                return { ok: false, error: `Feld "rack" auf Gerät "${d.id}" muss ein Objekt sein.` };
            }
            if (typeof d.rack.rackId !== 'string' || d.rack.rackId.trim().length === 0) {
                return { ok: false, error: `Ungültige Rack-ID auf Gerät "${d.id}".` };
            }
            if (typeof d.rack.u !== 'number' || !Number.isInteger(d.rack.u) || d.rack.u < 1 || d.rack.u > 48) {
                return { ok: false, error: `Ungültige Höheneinheit (u) auf Gerät "${d.id}" (erwartet 1–48).` };
            }
            if (typeof d.rack.heightU !== 'number' ||
                !Number.isInteger(d.rack.heightU) ||
                d.rack.heightU < 1 ||
                d.rack.heightU > 4) {
                return { ok: false, error: `Ungültige Bauhöhe (heightU) auf Gerät "${d.id}" (erwartet 1–4 HE).` };
            }
            if (d.rack.u + d.rack.heightU - 1 > 48) {
                return { ok: false, error: `Gerät "${d.id}" ragt über HE 48 hinaus (HE ${d.rack.u} + ${d.rack.heightU} HE).` };
            }
            // Two devices in the same height unit: the later one loses its slot and shows up
            // as "not mounted" instead of being drawn on top of the other
            const slotKeys = [];
            for (let u = d.rack.u; u < d.rack.u + d.rack.heightU; u++)
                slotKeys.push(`${d.rack.rackId.trim()}|${u}`);
            const overlaps = slotKeys.some((k) => rackSlots.has(k));
            if (!overlaps)
                for (const k of slotKeys)
                    rackSlots.set(k, String(d.id));
            if (!overlaps)
                rack = {
                    rackId: d.rack.rackId.trim(),
                    u: d.rack.u,
                    heightU: d.rack.heightU,
                };
        }
        if (d.powered !== undefined && typeof d.powered !== 'boolean') {
            return { ok: false, error: `Feld "powered" auf Gerät "${d.id}" muss boolean sein.` };
        }
        if (d.powerWatts !== undefined &&
            (typeof d.powerWatts !== 'number' || !Number.isFinite(d.powerWatts) || d.powerWatts < 0)) {
            return {
                ok: false,
                error: `Ungültige Leistungsaufnahme (powerWatts) auf Gerät "${d.id}" (erwartet Zahl >= 0).`,
            };
        }
        if (d.redundantPsu !== undefined && typeof d.redundantPsu !== 'boolean') {
            return { ok: false, error: `Feld "redundantPsu" auf Gerät "${d.id}" muss boolean sein.` };
        }
        deviceIds.add(d.id);
        deviceIfaceMap.set(d.id, ifaceIds);
        devices.push({
            id: d.id,
            type: d.type,
            name: d.name.trim(),
            x: d.x,
            y: d.y,
            interfaces,
            routes,
            ...(vlans !== undefined ? { vlans } : {}),
            ...(d.stpEnabled !== undefined ? { stpEnabled: d.stpEnabled } : {}),
            ...(d.stpPriority !== undefined ? { stpPriority: d.stpPriority } : {}),
            ...(dnsServer !== undefined ? { dnsServer } : {}),
            ...(ospf !== undefined ? { ospf } : {}),
            ...(dhcpPools !== undefined ? { dhcpPools } : {}),
            ...(dnsRecords !== undefined ? { dnsRecords } : {}),
            ...(nat !== undefined ? { nat } : {}),
            ...(acls !== undefined ? { acls } : {}),
            ...(routes6 !== undefined ? { routes6 } : {}),
            ...(rack !== undefined ? { rack } : {}),
            ...(d.powered !== undefined ? { powered: d.powered } : {}),
            ...(d.powerWatts !== undefined ? { powerWatts: d.powerWatts } : {}),
            ...(d.redundantPsu !== undefined ? { redundantPsu: d.redundantPsu } : {}),
            ...(isRecord(d.ext) ? { ext: JSON.parse(JSON.stringify(d.ext)) } : {}),
        });
    }
    const linkIds = new Set();
    const usedPorts = new Set();
    const links = [];
    for (let i = 0; i < raw.links.length; i++) {
        const l = raw.links[i];
        if (!isRecord(l)) {
            return { ok: false, error: `Link #${i} ist kein Objekt.` };
        }
        if (typeof l.id !== 'string' || l.id.trim().length === 0) {
            return { ok: false, error: `Link #${i} hat keine gültige ID.` };
        }
        if (linkIds.has(l.id)) {
            return { ok: false, error: `Doppelte Link-ID: "${l.id}".` };
        }
        if (!isRecord(l.a) || !isRecord(l.b)) {
            return { ok: false, error: `Link "${l.id}" benötigt Endpunkte "a" und "b".` };
        }
        const aDev = l.a.deviceId;
        const aIf = l.a.ifaceId;
        const bDev = l.b.deviceId;
        const bIf = l.b.ifaceId;
        if (typeof aDev !== 'string' ||
            typeof aIf !== 'string' ||
            typeof bDev !== 'string' ||
            typeof bIf !== 'string') {
            return { ok: false, error: `Link "${l.id}" hat ungültige Endpunkt-Referenzen.` };
        }
        if (!deviceIfaceMap.get(aDev)?.has(aIf)) {
            return { ok: false, error: `Link "${l.id}" referenziert unbekannten Port "${aDev}:${aIf}".` };
        }
        if (!deviceIfaceMap.get(bDev)?.has(bIf)) {
            return { ok: false, error: `Link "${l.id}" referenziert unbekannten Port "${bDev}:${bIf}".` };
        }
        if (aDev === bDev && aIf === bIf) {
            return { ok: false, error: `Link "${l.id}" darf keinen Port mit sich selbst verbinden.` };
        }
        const portKeyA = `${aDev}:${aIf}`;
        const portKeyB = `${bDev}:${bIf}`;
        if (usedPorts.has(portKeyA) || usedPorts.has(portKeyB)) {
            return { ok: false, error: `Link "${l.id}" belegt einen bereits verbundenen Port.` };
        }
        if (typeof l.up !== 'boolean') {
            return { ok: false, error: `Feld "up" auf Link "${l.id}" muss boolean sein.` };
        }
        if (l.speedMbps !== undefined && (typeof l.speedMbps !== 'number' || l.speedMbps <= 0)) {
            return { ok: false, error: `Ungültige Geschwindigkeit auf Link "${l.id}".` };
        }
        if (l.latencyMs !== undefined && (typeof l.latencyMs !== 'number' || l.latencyMs < 0)) {
            return { ok: false, error: `Ungültige Latenz auf Link "${l.id}".` };
        }
        if (l.cableType !== undefined &&
            (typeof l.cableType !== 'string' || !CABLE_TYPE_SET.has(l.cableType))) {
            return { ok: false, error: `Ungültiger Kabeltyp "${String(l.cableType)}" auf Link "${l.id}".` };
        }
        // Same media rules as when a cable is drawn in the editor
        {
            const da = devices.find((d) => d.id === aDev);
            const db = devices.find((d) => d.id === bDev);
            const ia = da.interfaces.find((x) => x.id === aIf);
            const ib = db.interfaces.find((x) => x.id === bIf);
            const compat = validateCableCompatibility(da.type, ia, db.type, ib, l.cableType ?? 'auto');
            if (!compat.ok) {
                return { ok: false, error: `Link "${l.id}": ${compat.error ?? 'Kabel passt nicht zu den Ports.'}` };
            }
        }
        let faults;
        if (l.faults !== undefined) {
            if (!isRecord(l.faults)) {
                return { ok: false, error: `Feld "faults" auf Link "${l.id}" muss ein Objekt sein.` };
            }
            const f = {};
            if (l.faults.latencyMs !== undefined) {
                if (typeof l.faults.latencyMs !== 'number' || !Number.isFinite(l.faults.latencyMs) || l.faults.latencyMs < 0) {
                    return { ok: false, error: `Ungültige Fehler-Latenz auf Link "${l.id}".` };
                }
                f.latencyMs = l.faults.latencyMs;
            }
            if (l.faults.jitterMs !== undefined) {
                if (typeof l.faults.jitterMs !== 'number' || !Number.isFinite(l.faults.jitterMs) || l.faults.jitterMs < 0) {
                    return { ok: false, error: `Ungültiger Jitter auf Link "${l.id}".` };
                }
                f.jitterMs = l.faults.jitterMs;
            }
            if (l.faults.lossPct !== undefined) {
                if (typeof l.faults.lossPct !== 'number' || !Number.isFinite(l.faults.lossPct) || l.faults.lossPct < 0 || l.faults.lossPct > 100) {
                    return { ok: false, error: `Ungültiger Paketverlust auf Link "${l.id}" (erwartet 0–100 %).` };
                }
                f.lossPct = l.faults.lossPct;
            }
            if (l.faults.bandwidthMbps !== undefined) {
                if (typeof l.faults.bandwidthMbps !== 'number' || !Number.isFinite(l.faults.bandwidthMbps) || l.faults.bandwidthMbps <= 0) {
                    return { ok: false, error: `Ungültige Bandbreite auf Link "${l.id}".` };
                }
                f.bandwidthMbps = l.faults.bandwidthMbps;
            }
            if (l.faults.mtu !== undefined) {
                if (typeof l.faults.mtu !== 'number' || !Number.isInteger(l.faults.mtu) || l.faults.mtu < 68 || l.faults.mtu > 9000) {
                    return { ok: false, error: `Ungültige MTU auf Link "${l.id}" (erwartet 68–9000 Bytes).` };
                }
                f.mtu = l.faults.mtu;
            }
            if (l.faults.cableCut !== undefined) {
                if (typeof l.faults.cableCut !== 'boolean') {
                    return { ok: false, error: `Feld "cableCut" auf Link "${l.id}" muss boolean sein.` };
                }
                f.cableCut = l.faults.cableCut;
            }
            if (Object.keys(f).length > 0) {
                faults = f;
            }
        }
        linkIds.add(l.id);
        usedPorts.add(portKeyA);
        usedPorts.add(portKeyB);
        links.push({
            id: l.id,
            a: { deviceId: aDev, ifaceId: aIf },
            b: { deviceId: bDev, ifaceId: bIf },
            up: l.up,
            ...(l.speedMbps !== undefined ? { speedMbps: l.speedMbps } : {}),
            ...(l.latencyMs !== undefined ? { latencyMs: l.latencyMs } : {}),
            ...(l.cableType !== undefined ? { cableType: l.cableType } : {}),
            ...(faults !== undefined ? { faults } : {}),
        });
    }
    return {
        ok: true,
        data: {
            schema: 'netzwerk-labor-topo',
            version: 1,
            name: raw.name.trim(),
            devices,
            links,
            ...(settings ? { settings } : {}),
        },
    };
}
function buildTwoSubnetsTopology() {
    const pc1 = createDefaultDeviceSpec('pc', 1, 90, 230);
    pc1.interfaces[0].ip = '192.168.1.10';
    pc1.interfaces[0].mask = '255.255.255.0';
    pc1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.1.1' }];
    const sw1 = createDefaultDeviceSpec('switch', 1, 240, 230);
    const r1 = createDefaultDeviceSpec('router', 1, 410, 230);
    r1.interfaces[0].ip = '192.168.1.1';
    r1.interfaces[0].mask = '255.255.255.0';
    r1.interfaces[1].ip = '192.168.2.1';
    r1.interfaces[1].mask = '255.255.255.0';
    const sw2 = createDefaultDeviceSpec('switch', 2, 580, 230);
    const srv1 = createDefaultDeviceSpec('server', 1, 730, 230);
    srv1.interfaces[0].ip = '192.168.2.20';
    srv1.interfaces[0].mask = '255.255.255.0';
    srv1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.2.1' }];
    return {
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'Zwei Subnetze & Routing',
        devices: [pc1, sw1, r1, sw2, srv1],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-2',
                a: { deviceId: sw1.id, ifaceId: 'eth1' },
                b: { deviceId: r1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-3',
                a: { deviceId: r1.id, ifaceId: 'eth1' },
                b: { deviceId: sw2.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-4',
                a: { deviceId: sw2.id, ifaceId: 'eth1' },
                b: { deviceId: srv1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
        ],
        settings: { dialect: 'standard' },
    };
}
function buildThreeRoutersTopology() {
    const pc1 = createDefaultDeviceSpec('pc', 1, 80, 230);
    pc1.interfaces[0].ip = '192.168.10.10';
    pc1.interfaces[0].mask = '255.255.255.0';
    pc1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.10.1' }];
    const r1 = createDefaultDeviceSpec('router', 1, 240, 230);
    r1.interfaces[0].ip = '192.168.10.1';
    r1.interfaces[0].mask = '255.255.255.0';
    r1.interfaces[1].ip = '10.0.12.1';
    r1.interfaces[1].mask = '255.255.255.252';
    r1.routes = [
        { dst: '10.0.23.0', mask: '255.255.255.252', nextHop: '10.0.12.2' },
        { dst: '192.168.30.0', mask: '255.255.255.0', nextHop: '10.0.12.2' },
    ];
    const r2 = createDefaultDeviceSpec('router', 2, 410, 170);
    r2.interfaces[0].ip = '10.0.12.2';
    r2.interfaces[0].mask = '255.255.255.252';
    r2.interfaces[1].ip = '10.0.23.1';
    r2.interfaces[1].mask = '255.255.255.252';
    r2.routes = [
        { dst: '192.168.10.0', mask: '255.255.255.0', nextHop: '10.0.12.1' },
        { dst: '192.168.30.0', mask: '255.255.255.0', nextHop: '10.0.23.2' },
    ];
    const r3 = createDefaultDeviceSpec('router', 3, 580, 230);
    r3.interfaces[0].ip = '10.0.23.2';
    r3.interfaces[0].mask = '255.255.255.252';
    r3.interfaces[1].ip = '192.168.30.1';
    r3.interfaces[1].mask = '255.255.255.0';
    r3.routes = [
        { dst: '10.0.12.0', mask: '255.255.255.252', nextHop: '10.0.23.1' },
        { dst: '192.168.10.0', mask: '255.255.255.0', nextHop: '10.0.23.1' },
    ];
    const srv1 = createDefaultDeviceSpec('server', 1, 740, 230);
    srv1.interfaces[0].ip = '192.168.30.20';
    srv1.interfaces[0].mask = '255.255.255.0';
    srv1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.30.1' }];
    return {
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'Statisches Multi-Hop-Routing',
        devices: [pc1, r1, r2, r3, srv1],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: r1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-2',
                a: { deviceId: r1.id, ifaceId: 'eth1' },
                b: { deviceId: r2.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 100,
                latencyMs: 18,
            },
            {
                id: 'link-3',
                a: { deviceId: r2.id, ifaceId: 'eth1' },
                b: { deviceId: r3.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 100,
                latencyMs: 18,
            },
            {
                id: 'link-4',
                a: { deviceId: r3.id, ifaceId: 'eth1' },
                b: { deviceId: srv1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
        ],
        settings: { dialect: 'standard' },
    };
}
function buildLanSwitchTopology() {
    const sw1 = createDefaultDeviceSpec('switch', 1, 290, 220);
    const pc1 = createDefaultDeviceSpec('pc', 1, 120, 110);
    pc1.interfaces[0].ip = '10.0.10.11';
    pc1.interfaces[0].mask = '255.255.255.0';
    const pc2 = createDefaultDeviceSpec('pc', 2, 120, 230);
    pc2.interfaces[0].ip = '10.0.10.12';
    pc2.interfaces[0].mask = '255.255.255.0';
    const pc3 = createDefaultDeviceSpec('pc', 3, 120, 350);
    pc3.interfaces[0].ip = '10.0.10.13';
    pc3.interfaces[0].mask = '255.255.255.0';
    const hub1 = createDefaultDeviceSpec('hub', 1, 510, 220);
    const pc4 = createDefaultDeviceSpec('pc', 4, 690, 140);
    pc4.interfaces[0].ip = '10.0.10.14';
    pc4.interfaces[0].mask = '255.255.255.0';
    const pc5 = createDefaultDeviceSpec('pc', 5, 690, 300);
    pc5.interfaces[0].ip = '10.0.10.15';
    pc5.interfaces[0].mask = '255.255.255.0';
    return {
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'Einfaches LAN (ARP & Switching)',
        devices: [pc1, pc2, pc3, sw1, hub1, pc4, pc5],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-2',
                a: { deviceId: pc2.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth1' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-3',
                a: { deviceId: pc3.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth2' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-4',
                a: { deviceId: sw1.id, ifaceId: 'eth3' },
                b: { deviceId: hub1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 100,
                latencyMs: 14,
            },
            {
                id: 'link-5',
                a: { deviceId: hub1.id, ifaceId: 'eth1' },
                b: { deviceId: pc4.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 100,
                latencyMs: 14,
            },
            {
                id: 'link-6',
                a: { deviceId: hub1.id, ifaceId: 'eth2' },
                b: { deviceId: pc5.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 100,
                latencyMs: 14,
            },
        ],
        settings: { dialect: 'standard' },
    };
}
function buildVlanTrunkTopology() {
    const sw1 = createDefaultDeviceSpec('switch', 1, 280, 230);
    sw1.vlans = [
        { id: 1, name: 'default' },
        { id: 10, name: 'Technik' },
        { id: 20, name: 'Vertrieb' },
    ];
    sw1.interfaces[0].switchportMode = 'access';
    sw1.interfaces[0].accessVlan = 10;
    sw1.interfaces[1].switchportMode = 'access';
    sw1.interfaces[1].accessVlan = 20;
    sw1.interfaces[2].switchportMode = 'trunk';
    sw1.interfaces[2].nativeVlan = 1;
    sw1.interfaces[2].allowedVlans = [1, 10, 20];
    const sw2 = createDefaultDeviceSpec('switch', 2, 520, 230);
    sw2.vlans = [
        { id: 1, name: 'default' },
        { id: 10, name: 'Technik' },
        { id: 20, name: 'Vertrieb' },
    ];
    sw2.interfaces[0].switchportMode = 'access';
    sw2.interfaces[0].accessVlan = 10;
    sw2.interfaces[1].switchportMode = 'access';
    sw2.interfaces[1].accessVlan = 20;
    sw2.interfaces[2].switchportMode = 'trunk';
    sw2.interfaces[2].nativeVlan = 1;
    sw2.interfaces[2].allowedVlans = [1, 10, 20];
    const pc1 = createDefaultDeviceSpec('pc', 1, 110, 130);
    pc1.interfaces[0].ip = '10.10.0.10';
    pc1.interfaces[0].mask = '255.255.255.0';
    const pc2 = createDefaultDeviceSpec('pc', 2, 110, 330);
    pc2.interfaces[0].ip = '10.20.0.10';
    pc2.interfaces[0].mask = '255.255.255.0';
    const pc3 = createDefaultDeviceSpec('pc', 3, 690, 130);
    pc3.interfaces[0].ip = '10.10.0.20';
    pc3.interfaces[0].mask = '255.255.255.0';
    const pc4 = createDefaultDeviceSpec('pc', 4, 690, 330);
    pc4.interfaces[0].ip = '10.20.0.20';
    pc4.interfaces[0].mask = '255.255.255.0';
    return {
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'VLANs & 802.1Q-Trunk',
        devices: [pc1, pc2, sw1, sw2, pc3, pc4],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-2',
                a: { deviceId: pc2.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth1' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-3',
                a: { deviceId: sw1.id, ifaceId: 'eth2' },
                b: { deviceId: sw2.id, ifaceId: 'eth2' },
                up: true,
                speedMbps: 1000,
                latencyMs: 14,
            },
            {
                id: 'link-4',
                a: { deviceId: sw2.id, ifaceId: 'eth0' },
                b: { deviceId: pc3.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-5',
                a: { deviceId: sw2.id, ifaceId: 'eth1' },
                b: { deviceId: pc4.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
        ],
        settings: { dialect: 'standard' },
    };
}
function buildStpLagTopology() {
    const sw1 = createDefaultDeviceSpec('switch', 1, 400, 110);
    sw1.stpEnabled = true;
    sw1.stpPriority = 4096;
    sw1.interfaces[0].channelGroup = 1;
    sw1.interfaces[0].channelMode = 'active';
    sw1.interfaces[1].channelGroup = 1;
    sw1.interfaces[1].channelMode = 'active';
    const sw2 = createDefaultDeviceSpec('switch', 2, 240, 310);
    sw2.stpEnabled = true;
    sw2.stpPriority = 32768;
    sw2.interfaces[0].channelGroup = 1;
    sw2.interfaces[0].channelMode = 'active';
    sw2.interfaces[1].channelGroup = 1;
    sw2.interfaces[1].channelMode = 'active';
    const sw3 = createDefaultDeviceSpec('switch', 3, 560, 310);
    sw3.stpEnabled = true;
    sw3.stpPriority = 32768;
    const pc1 = createDefaultDeviceSpec('pc', 1, 90, 310);
    pc1.interfaces[0].ip = '10.0.50.10';
    pc1.interfaces[0].mask = '255.255.255.0';
    const srv1 = createDefaultDeviceSpec('server', 1, 710, 310);
    srv1.interfaces[0].ip = '10.0.50.20';
    srv1.interfaces[0].mask = '255.255.255.0';
    return {
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'STP-Dreieck & Link Aggregation',
        devices: [sw1, sw2, sw3, pc1, srv1],
        links: [
            {
                id: 'link-1',
                a: { deviceId: sw1.id, ifaceId: 'eth0' },
                b: { deviceId: sw2.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-2',
                a: { deviceId: sw1.id, ifaceId: 'eth1' },
                b: { deviceId: sw2.id, ifaceId: 'eth1' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-3',
                a: { deviceId: sw1.id, ifaceId: 'eth2' },
                b: { deviceId: sw3.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-4',
                a: { deviceId: sw2.id, ifaceId: 'eth2' },
                b: { deviceId: sw3.id, ifaceId: 'eth1' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-5',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: sw2.id, ifaceId: 'eth3' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-6',
                a: { deviceId: srv1.id, ifaceId: 'eth0' },
                b: { deviceId: sw3.id, ifaceId: 'eth2' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
        ],
        settings: { dialect: 'standard' },
    };
}
function buildRoasIntervlanTopology() {
    const pc1 = createDefaultDeviceSpec('pc', 1, 130, 140);
    pc1.interfaces[0].ip = '10.10.0.10';
    pc1.interfaces[0].mask = '255.255.255.0';
    pc1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.10.0.1' }];
    const pc2 = createDefaultDeviceSpec('pc', 2, 130, 320);
    pc2.interfaces[0].ip = '10.20.0.10';
    pc2.interfaces[0].mask = '255.255.255.0';
    pc2.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.20.0.1' }];
    const sw1 = createDefaultDeviceSpec('switch', 1, 370, 230);
    sw1.vlans = [
        { id: 1, name: 'default' },
        { id: 10, name: 'Technik' },
        { id: 20, name: 'Vertrieb' },
    ];
    sw1.interfaces[0].switchportMode = 'access';
    sw1.interfaces[0].accessVlan = 10;
    sw1.interfaces[1].switchportMode = 'access';
    sw1.interfaces[1].accessVlan = 20;
    sw1.interfaces[2].switchportMode = 'trunk';
    sw1.interfaces[2].nativeVlan = 1;
    sw1.interfaces[2].allowedVlans = [1, 10, 20];
    const r1 = createDefaultDeviceSpec('router', 1, 610, 230);
    const parentMac = r1.interfaces[0].mac;
    r1.interfaces.push({
        id: 'eth0.10',
        name: 'eth0.10',
        mac: parentMac,
        ip: '10.10.0.1',
        mask: '255.255.255.0',
        up: true,
        parentId: 'eth0',
        vlanId: 10,
        ipv6LinkLocal: macToLinkLocal(parentMac),
    }, {
        id: 'eth0.20',
        name: 'eth0.20',
        mac: parentMac,
        ip: '10.20.0.1',
        mask: '255.255.255.0',
        up: true,
        parentId: 'eth0',
        vlanId: 20,
        ipv6LinkLocal: macToLinkLocal(parentMac),
    });
    return {
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'Inter-VLAN-Routing (ROAS & SVI)',
        devices: [pc1, pc2, sw1, r1],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-2',
                a: { deviceId: pc2.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth1' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-3',
                a: { deviceId: sw1.id, ifaceId: 'eth2' },
                b: { deviceId: r1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
        ],
        settings: { dialect: 'standard' },
    };
}
function buildDhcpDnsNatTopology() {
    const pc1 = createDefaultDeviceSpec('pc', 1, 80, 140);
    pc1.interfaces[0].dhcp = true;
    const pc2 = createDefaultDeviceSpec('pc', 2, 80, 320);
    pc2.interfaces[0].ip = '192.168.10.20';
    pc2.interfaces[0].mask = '255.255.255.0';
    pc2.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.10.1' }];
    pc2.dnsServer = '8.8.8.8';
    const sw1 = createDefaultDeviceSpec('switch', 1, 230, 230);
    const r1 = createDefaultDeviceSpec('router', 1, 390, 230);
    r1.interfaces[0].ip = '192.168.10.1';
    r1.interfaces[0].mask = '255.255.255.0';
    r1.interfaces[1].ip = '203.0.113.2';
    r1.interfaces[1].mask = '255.255.255.252';
    r1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '203.0.113.1' }];
    r1.dhcpPools = [
        {
            name: 'LAN-Pool',
            network: '192.168.10.0',
            mask: '255.255.255.0',
            rangeStart: '192.168.10.100',
            rangeEnd: '192.168.10.200',
            gateway: '192.168.10.1',
            dns: '8.8.8.8',
            leaseTimeSec: 3600,
        },
    ];
    r1.nat = {
        enabled: true,
        insideIfaces: ['eth0'],
        outsideIface: 'eth1',
        mode: 'pat',
    };
    const isp = createDefaultDeviceSpec('router', 2, 560, 230);
    isp.name = 'ISP';
    isp.interfaces[0].ip = '203.0.113.1';
    isp.interfaces[0].mask = '255.255.255.252';
    isp.interfaces[1].ip = '8.8.8.1';
    isp.interfaces[1].mask = '255.255.255.0';
    const srv1 = createDefaultDeviceSpec('server', 1, 730, 230);
    srv1.interfaces[0].ip = '8.8.8.8';
    srv1.interfaces[0].mask = '255.255.255.0';
    srv1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '8.8.8.1' }];
    srv1.dnsRecords = [
        { name: 'web.schule.local', type: 'A', value: '8.8.8.8', ttl: 300 },
        { name: 'www.schule.local', type: 'CNAME', value: 'web.schule.local', ttl: 300 },
        { name: 'dns.schule.local', type: 'A', value: '8.8.8.8', ttl: 300 },
    ];
    return {
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'DHCP, DNS & NAT/PAT',
        devices: [pc1, pc2, sw1, r1, isp, srv1],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-2',
                a: { deviceId: pc2.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth1' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-3',
                a: { deviceId: sw1.id, ifaceId: 'eth2' },
                b: { deviceId: r1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-4',
                a: { deviceId: r1.id, ifaceId: 'eth1' },
                b: { deviceId: isp.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 100,
                latencyMs: 16,
            },
            {
                id: 'link-5',
                a: { deviceId: isp.id, ifaceId: 'eth1' },
                b: { deviceId: srv1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
        ],
        settings: { dialect: 'standard' },
    };
}
function buildOspfAclIpv6Topology() {
    const pc1 = createDefaultDeviceSpec('pc', 1, 80, 240);
    pc1.interfaces[0].ip = '10.0.1.10';
    pc1.interfaces[0].mask = '255.255.255.0';
    pc1.interfaces[0].slaac = true;
    pc1.interfaces[0].ipv6 =
        ipv6CombinePrefixEui64('2001:db8:1::/64', pc1.interfaces[0].mac) ?? '2001:db8:1::10/64';
    pc1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.0.1.1' }];
    const r1 = createDefaultDeviceSpec('router', 1, 250, 240);
    pc1.routes6 = [
        { dst: '::/0', nextHop: macToLinkLocal(r1.interfaces[0].mac), iface: 'eth0' },
    ];
    r1.interfaces[0].ip = '10.0.1.1';
    r1.interfaces[0].mask = '255.255.255.0';
    r1.interfaces[0].ipv6 = '2001:db8:1::1/64';
    r1.interfaces[0].raPrefix = '2001:db8:1::/64';
    r1.interfaces[1].ip = '10.0.13.1';
    r1.interfaces[1].mask = '255.255.255.252';
    r1.interfaces[1].ipv6 = '2001:db8:13::1/64';
    r1.interfaces[2].ip = '10.0.12.1';
    r1.interfaces[2].mask = '255.255.255.252';
    r1.interfaces[2].ipv6 = '2001:db8:12::1/64';
    r1.ospf = {
        enabled: true,
        routerId: '1.1.1.1',
        networks: [
            { network: '10.0.1.0', mask: '255.255.255.0', area: 0 },
            { network: '10.0.13.0', mask: '255.255.255.252', area: 0 },
            { network: '10.0.12.0', mask: '255.255.255.252', area: 0 },
        ],
    };
    const r2 = createDefaultDeviceSpec('router', 2, 410, 110);
    r2.interfaces[0].ip = '10.0.12.2';
    r2.interfaces[0].mask = '255.255.255.252';
    r2.interfaces[0].ipv6 = '2001:db8:12::2/64';
    r2.interfaces[1].ip = '10.0.23.1';
    r2.interfaces[1].mask = '255.255.255.252';
    r2.interfaces[1].ipv6 = '2001:db8:23::1/64';
    r2.ospf = {
        enabled: true,
        routerId: '2.2.2.2',
        networks: [
            { network: '10.0.12.0', mask: '255.255.255.252', area: 0 },
            { network: '10.0.23.0', mask: '255.255.255.252', area: 0 },
        ],
    };
    const r3 = createDefaultDeviceSpec('router', 3, 570, 240);
    r3.interfaces[0].ip = '10.0.13.2';
    r3.interfaces[0].mask = '255.255.255.252';
    r3.interfaces[0].ipv6 = '2001:db8:13::2/64';
    r3.interfaces[1].ip = '10.0.23.2';
    r3.interfaces[1].mask = '255.255.255.252';
    r3.interfaces[1].ipv6 = '2001:db8:23::2/64';
    r3.interfaces[2].ip = '10.0.3.1';
    r3.interfaces[2].mask = '255.255.255.0';
    r3.interfaces[2].ipv6 = '2001:db8:3::1/64';
    r3.interfaces[2].raPrefix = '2001:db8:3::/64';
    r3.interfaces[2].aclOut = 'WEB-ONLY';
    r3.ospf = {
        enabled: true,
        routerId: '3.3.3.3',
        networks: [
            { network: '10.0.13.0', mask: '255.255.255.252', area: 0 },
            { network: '10.0.23.0', mask: '255.255.255.252', area: 0 },
            { network: '10.0.3.0', mask: '255.255.255.0', area: 0 },
        ],
    };
    r3.acls = [
        {
            name: 'WEB-ONLY',
            rules: [
                { action: 'deny', protocol: 'icmp', src: 'any', dst: '10.0.3.20/32' },
                { action: 'permit', protocol: 'tcp', src: 'any', dst: '10.0.3.20/32', dstPort: 80 },
                { action: 'permit', protocol: 'ipv6', src: 'any', dst: 'any' },
            ],
        },
    ];
    const srv1 = createDefaultDeviceSpec('server', 1, 740, 240);
    srv1.interfaces[0].ip = '10.0.3.20';
    srv1.interfaces[0].mask = '255.255.255.0';
    srv1.interfaces[0].ipv6 = '2001:db8:3::20/64';
    srv1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.0.3.1' }];
    srv1.routes6 = [{ dst: '::/0', nextHop: '2001:db8:3::1', iface: 'eth0' }];
    return {
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'OSPF, ACL-Firewall & IPv6',
        devices: [pc1, r1, r2, r3, srv1],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: r1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
            {
                id: 'link-2',
                a: { deviceId: r1.id, ifaceId: 'eth1' },
                b: { deviceId: r3.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 14,
            },
            {
                id: 'link-3',
                a: { deviceId: r1.id, ifaceId: 'eth2' },
                b: { deviceId: r2.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 100,
                latencyMs: 18,
            },
            {
                id: 'link-4',
                a: { deviceId: r2.id, ifaceId: 'eth1' },
                b: { deviceId: r3.id, ifaceId: 'eth1' },
                up: true,
                speedMbps: 100,
                latencyMs: 18,
            },
            {
                id: 'link-5',
                a: { deviceId: r3.id, ifaceId: 'eth2' },
                b: { deviceId: srv1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
            },
        ],
        settings: { dialect: 'standard' },
    };
}
export const STARTER_TOPOLOGIES = [
    {
        id: 'two-subnets',
        title: 'Zwei Subnetze & Routing',
        subtitle: '192.168.1.0/24 ↔ R1 ↔ 192.168.2.0/24',
        desc: 'PC1 und Server1 in zwei getrennten Netzen über zwei Switches und Router R1 — direkt bereit für ping, traceroute und ARP-Beobachtung.',
        topology: buildTwoSubnetsTopology(),
    },
    {
        id: 'three-routers',
        title: 'Statisches Multi-Hop-Routing',
        subtitle: 'PC1 — R1 — R2 — R3 — Server1',
        desc: 'Drei Router mit konfigurierten statischen Routen über /30-Transfernetze: ideal für Longest-Prefix-Match, TTL-Dekrement und Traceroute über 3 Hops.',
        topology: buildThreeRoutersTopology(),
    },
    {
        id: 'lan-switch',
        title: 'Einfaches LAN (ARP & Switching)',
        subtitle: '10.0.10.0/24 · Switch vs. Hub',
        desc: 'Drei PCs am L2-Switch SW1 plus Hub-Segment (HUB1 mit PC4 & PC5) zum direkten Vergleich von MAC-Lernen, Unicast-Forwarding und Broadcast-Flooding.',
        topology: buildLanSwitchTopology(),
    },
    {
        id: 'vlan-trunk',
        title: 'VLANs & 802.1Q-Trunk',
        subtitle: 'VLAN 10 & VLAN 20 · 802.1Q-Tagging',
        desc: 'SW1 und SW2 verbunden über einen 802.1Q-Trunk (Allowed 1, 10, 20). PC1 & PC3 kommunizieren in VLAN 10, PC2 & PC4 in VLAN 20 — streng voneinander isoliert.',
        topology: buildVlanTrunkTopology(),
    },
    {
        id: 'stp-lag',
        title: 'STP-Dreieck & Link Aggregation',
        subtitle: 'SW1 (Root) · lag1 LACP · BLK-Port',
        desc: 'Redundantes Switch-Dreieck mit SW1 als Root Bridge (Priorität 4096), 2-Link-LACP-Bündel lag1 zwischen SW1–SW2 und sichtbarem BLK-Port zwischen SW2–SW3 für sofortige Failover-Tests.',
        topology: buildStpLagTopology(),
    },
    {
        id: 'roas-intervlan',
        title: 'Inter-VLAN-Routing (ROAS & SVI)',
        subtitle: 'VLAN 10 ↔ R1 (eth0.10 / eth0.20) ↔ VLAN 20',
        desc: 'Router-on-a-Stick über 802.1Q-Trunk: PC1 in VLAN 10 (10.10.0.10/24) und PC2 in VLAN 20 (10.20.0.10/24) kommunizieren über die Subinterfaces eth0.10 und eth0.20 auf R1.',
        topology: buildRoasIntervlanTopology(),
    },
    {
        id: 'dhcp-dns-nat',
        title: 'DHCP, DNS & NAT/PAT',
        subtitle: 'DORA · PAT-Overload · web.schule.local',
        desc: 'PC1 bezieht seine IP per DHCP (DORA) von R1, R1 übersetzt das private LAN per NAT/PAT auf 203.0.113.2 ins ISP-Netz, und Server1 (8.8.8.8) löst web.schule.local per DNS auf.',
        topology: buildDhcpDnsNatTopology(),
    },
    {
        id: 'ospf-acl-ipv6',
        title: 'OSPF, ACL-Firewall & IPv6',
        subtitle: 'Area 0 · WEB-ONLY ACL · Dual-Stack SLAAC',
        desc: 'Dual-Stack-OSPF-Dreieck (R1–R2–R3) mit SLAAC auf PC1 und ACL auf R3 (TCP/80 erlaubt, IPv4-ICMP blockiert, IPv6 erlaubt) — trenne R1–R3 für automatisches OSPF-Failover über R2.',
        topology: buildOspfAclIpv6Topology(),
    },
];
