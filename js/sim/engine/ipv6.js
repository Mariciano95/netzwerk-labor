import { isValidMac, normalizeMac } from './ip.js';
const MAX_IPV6 = (1n << 128n) - 1n;
function parseIpv6ToGroups(raw) {
    if (typeof raw !== 'string')
        return null;
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed || trimmed.length > 45)
        return null;
    if (trimmed.includes(':::'))
        return null;
    const doubleColonParts = trimmed.split('::');
    if (doubleColonParts.length > 2)
        return null;
    const parseSegment = (seg) => {
        if (!seg)
            return [];
        const parts = seg.split(':');
        const out = [];
        for (const p of parts) {
            if (!/^[0-9a-f]{1,4}$/.test(p))
                return null;
            out.push(parseInt(p, 16));
        }
        return out;
    };
    if (doubleColonParts.length === 1) {
        const groups = parseSegment(doubleColonParts[0]);
        if (!groups || groups.length !== 8)
            return null;
        return groups;
    }
    const left = parseSegment(doubleColonParts[0]);
    const right = parseSegment(doubleColonParts[1]);
    if (!left || !right)
        return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1)
        return null;
    return [...left, ...new Array(missing).fill(0), ...right];
}
export function isValidIpv6(addr) {
    return parseIpv6ToGroups(addr) !== null;
}
export function expandIpv6(addr) {
    const groups = parseIpv6ToGroups(addr);
    if (!groups)
        return null;
    return groups.map((g) => g.toString(16).padStart(4, '0')).join(':');
}
/**
 * RFC 5952 canonical IPv6 compression:
 * - lowercase hexadecimal
 * - leading zeros stripped in each 16-bit group
 * - longest run of >= 2 consecutive zero groups compressed to "::"
 * - leftmost run wins ties
 */
export function compressIpv6(addr) {
    const groups = parseIpv6ToGroups(addr);
    if (!groups)
        return null;
    let bestStart = -1;
    let bestLen = 0;
    let curStart = -1;
    let curLen = 0;
    for (let i = 0; i < 8; i++) {
        if (groups[i] === 0) {
            if (curStart === -1) {
                curStart = i;
                curLen = 1;
            }
            else {
                curLen += 1;
            }
            if (curLen > bestLen) {
                bestStart = curStart;
                bestLen = curLen;
            }
        }
        else {
            curStart = -1;
            curLen = 0;
        }
    }
    const hex = groups.map((g) => g.toString(16));
    if (bestLen < 2) {
        return hex.join(':');
    }
    const left = hex.slice(0, bestStart).join(':');
    const right = hex.slice(bestStart + bestLen).join(':');
    return `${left}::${right}`;
}
export function ipv6ToBigInt(addr) {
    const groups = parseIpv6ToGroups(addr);
    if (!groups)
        return null;
    let acc = 0n;
    for (const g of groups) {
        acc = (acc << 16n) | BigInt(g);
    }
    return acc;
}
export function bigIntToIpv6(val) {
    const clamped = val & MAX_IPV6;
    const groups = [];
    for (let i = 7; i >= 0; i--) {
        const part = Number((clamped >> BigInt(i * 16)) & 0xffffn);
        groups.push(part.toString(16));
    }
    return compressIpv6(groups.join(':')) ?? '::';
}
export function ipv6PrefixMask(prefix) {
    if (prefix <= 0)
        return 0n;
    if (prefix >= 128)
        return MAX_IPV6;
    return (MAX_IPV6 << BigInt(128 - prefix)) & MAX_IPV6;
}
export function parseIpv6Cidr(cidr) {
    if (typeof cidr !== 'string')
        return null;
    const trimmed = cidr.trim();
    if (trimmed === 'default') {
        return { ip: '::', prefix: 0, network: '::' };
    }
    const slash = trimmed.indexOf('/');
    if (slash === -1)
        return null;
    const addrPart = trimmed.slice(0, slash).trim();
    const prefixPart = trimmed.slice(slash + 1).trim();
    if (!/^\d{1,3}$/.test(prefixPart))
        return null;
    const prefix = Number(prefixPart);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 128)
        return null;
    const canonical = compressIpv6(addrPart);
    const val = ipv6ToBigInt(addrPart);
    if (!canonical || val === null)
        return null;
    const netVal = val & ipv6PrefixMask(prefix);
    return {
        ip: canonical,
        prefix,
        network: bigIntToIpv6(netVal),
    };
}
export function ipv6PrefixLen(cidr) {
    const parsed = parseIpv6Cidr(cidr);
    return parsed ? parsed.prefix : -1;
}
export function ipv6InPrefix(ip, prefixOrNetwork, explicitPrefixLen) {
    const ipVal = ipv6ToBigInt(ip);
    if (ipVal === null)
        return false;
    let netVal;
    let prefix;
    if (explicitPrefixLen !== undefined) {
        if (!Number.isInteger(explicitPrefixLen) || explicitPrefixLen < 0 || explicitPrefixLen > 128) {
            return false;
        }
        netVal = ipv6ToBigInt(prefixOrNetwork);
        prefix = explicitPrefixLen;
    }
    else {
        const parsed = parseIpv6Cidr(prefixOrNetwork);
        if (!parsed)
            return false;
        netVal = ipv6ToBigInt(parsed.network);
        prefix = parsed.prefix;
    }
    if (netVal === null)
        return false;
    const mask = ipv6PrefixMask(prefix);
    return (ipVal & mask) === (netVal & mask);
}
/**
 * Derive RFC 4291 Modified EUI-64 interface identifier (4 hextets) from a 48-bit MAC address.
 */
export function macToEui64(mac) {
    if (!isValidMac(mac)) {
        throw new Error(`Ungültige MAC-Adresse für EUI-64: "${mac}"`);
    }
    const bytes = normalizeMac(mac)
        .split(':')
        .map((b) => parseInt(b, 16));
    const b0 = bytes[0] ^ 0x02; // Flip universal/local bit
    const h0 = ((b0 << 8) | bytes[1]).toString(16);
    const h1 = ((bytes[2] << 8) | 0xff).toString(16);
    const h2 = ((0xfe << 8) | bytes[3]).toString(16);
    const h3 = ((bytes[4] << 8) | bytes[5]).toString(16);
    return `${h0}:${h1}:${h2}:${h3}`;
}
export function macToLinkLocal(mac) {
    const eui = macToEui64(mac);
    return compressIpv6(`fe80:0:0:0:${eui}`) ?? `fe80::${eui}`;
}
export function ipv6CombinePrefixEui64(raPrefixCidr, mac) {
    const parsed = parseIpv6Cidr(raPrefixCidr);
    if (!parsed || parsed.prefix !== 64 || !isValidMac(mac))
        return null;
    const netVal = ipv6ToBigInt(parsed.network);
    const llVal = ipv6ToBigInt(macToLinkLocal(mac));
    if (netVal === null || llVal === null)
        return null;
    const hostMask = (1n << 64n) - 1n;
    const combined = (netVal & ~hostMask) | (llVal & hostMask);
    return `${bigIntToIpv6(combined)}/64`;
}
export function isIpv6LinkLocal(addr) {
    return ipv6InPrefix(addr, 'fe80::/10');
}
export function isIpv6Loopback(addr) {
    return compressIpv6(addr) === '::1';
}
export function isIpv6Multicast(addr) {
    return ipv6InPrefix(addr, 'ff00::/8');
}
