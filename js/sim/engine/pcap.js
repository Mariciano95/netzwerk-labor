import { intToIp, ipToInt, isValidIpv4, normalizeMac } from './ip.js';
import { bigIntToIpv6, ipv6ToBigInt } from './ipv6.js';
const LAYER_COLORS = {
    L2: '#cfe3b2',
    L3: '#d6e5f6',
    L4: '#e7ddf5',
    L7: '#fcdcbd',
};
function parseMacBytes(mac) {
    const out = new Uint8Array(6);
    const parts = normalizeMac(mac || '00:00:00:00:00:00').split(':');
    for (let i = 0; i < 6; i++) {
        out[i] = parseInt(parts[i] ?? '0', 16) & 0xff;
    }
    return out;
}
function formatMacBytes(bytes, offset) {
    const parts = [];
    for (let i = 0; i < 6; i++) {
        parts.push((bytes[offset + i] ?? 0).toString(16).padStart(2, '0'));
    }
    return parts.join(':');
}
function parseIpv4Bytes(ip) {
    const out = new Uint8Array(4);
    if (!isValidIpv4(ip))
        return out;
    const n = ipToInt(ip);
    out[0] = (n >>> 24) & 0xff;
    out[1] = (n >>> 16) & 0xff;
    out[2] = (n >>> 8) & 0xff;
    out[3] = n & 0xff;
    return out;
}
function formatIpv4Bytes(bytes, offset) {
    const n = (((bytes[offset] ?? 0) << 24) |
        ((bytes[offset + 1] ?? 0) << 16) |
        ((bytes[offset + 2] ?? 0) << 8) |
        (bytes[offset + 3] ?? 0)) >>>
        0;
    return intToIp(n);
}
function parseIpv6Bytes(ip) {
    const out = new Uint8Array(16);
    const val = ipv6ToBigInt(ip || '::');
    if (val === null)
        return out;
    for (let i = 0; i < 16; i++) {
        out[15 - i] = Number((val >> BigInt(i * 8)) & 0xffn);
    }
    return out;
}
function formatIpv6Bytes(bytes, offset) {
    let acc = 0n;
    for (let i = 0; i < 16; i++) {
        acc = (acc << 8n) | BigInt(bytes[offset + i] ?? 0);
    }
    return bigIntToIpv6(acc);
}
function writeU16(buf, offset, val) {
    buf[offset] = (val >>> 8) & 0xff;
    buf[offset + 1] = val & 0xff;
}
function readU16(buf, offset) {
    return (((buf[offset] ?? 0) << 8) | (buf[offset + 1] ?? 0)) >>> 0;
}
function writeU32(buf, offset, val) {
    buf[offset] = (val >>> 24) & 0xff;
    buf[offset + 1] = (val >>> 16) & 0xff;
    buf[offset + 2] = (val >>> 8) & 0xff;
    buf[offset + 3] = val & 0xff;
}
function readU32(buf, offset) {
    return ((((buf[offset] ?? 0) << 24) |
        ((buf[offset + 1] ?? 0) << 16) |
        ((buf[offset + 2] ?? 0) << 8) |
        (buf[offset + 3] ?? 0)) >>>
        0);
}
function hex16(val) {
    return `0x${(val & 0xffff).toString(16).padStart(4, '0')}`;
}
function hex8(val) {
    return `0x${(val & 0xff).toString(16).padStart(2, '0')}`;
}
/**
 * RFC 1071 16-bit Internet checksum (one's complement sum).
 */
export function internetChecksum(bytes, start = 0, length = bytes.length - start) {
    let sum = 0;
    const end = Math.min(bytes.length, start + length);
    for (let i = start; i < end; i += 2) {
        const hi = bytes[i];
        const lo = i + 1 < end ? bytes[i + 1] : 0;
        sum += (hi << 8) | lo;
    }
    while (sum >>> 16) {
        sum = (sum & 0xffff) + (sum >>> 16);
    }
    return (~sum) & 0xffff;
}
function ipv4PseudoChecksum(srcIp, dstIp, proto, segment) {
    const pseudo = new Uint8Array(12 + segment.length);
    pseudo.set(srcIp, 0);
    pseudo.set(dstIp, 4);
    pseudo[8] = 0;
    pseudo[9] = proto & 0xff;
    writeU16(pseudo, 10, segment.length);
    pseudo.set(segment, 12);
    return internetChecksum(pseudo);
}
function ipv6PseudoChecksum(srcIp, dstIp, nextHeader, segment) {
    const pseudo = new Uint8Array(40 + segment.length);
    pseudo.set(srcIp, 0);
    pseudo.set(dstIp, 16);
    writeU32(pseudo, 32, segment.length);
    pseudo[39] = nextHeader & 0xff;
    pseudo.set(segment, 40);
    return internetChecksum(pseudo);
}
function packetNumFromId(id) {
    const m = /(\d+)$/.exec(id);
    if (m)
        return Number(m[1]) & 0xffff;
    let h = 2166136261;
    for (let i = 0; i < id.length; i++) {
        h ^= id.charCodeAt(i);
        h = Math.imul(h, 16777619);
    }
    return h & 0xffff;
}
function encodeDnsName(name) {
    const labels = name
        .replace(/\.$/, '')
        .split('.')
        .filter((l) => l.length > 0);
    const out = [];
    for (const label of labels) {
        const len = Math.min(63, label.length);
        out.push(len);
        for (let i = 0; i < len; i++) {
            out.push(label.charCodeAt(i) & 0x7f);
        }
    }
    out.push(0);
    return new Uint8Array(out);
}
function decodeDnsName(bytes, startOffset, dnsBaseOffset) {
    const labels = [];
    let offset = startOffset;
    let jumped = false;
    let nextOffset = startOffset;
    let guard = 0;
    while (offset < bytes.length && guard < 64) {
        guard += 1;
        const len = bytes[offset];
        if (len === 0) {
            if (!jumped)
                nextOffset = offset + 1;
            break;
        }
        if ((len & 0xc0) === 0xc0 && offset + 1 < bytes.length) {
            const ptr = ((len & 0x3f) << 8) | bytes[offset + 1];
            if (!jumped)
                nextOffset = offset + 2;
            offset = dnsBaseOffset + ptr;
            jumped = true;
            continue;
        }
        offset += 1;
        let label = '';
        for (let i = 0; i < len && offset < bytes.length; i++) {
            label += String.fromCharCode(bytes[offset]);
            offset += 1;
        }
        labels.push(label);
        if (!jumped)
            nextOffset = offset;
    }
    return { name: labels.join('.') || '.', nextOffset };
}
function dnsQtypeCode(t) {
    if (t === 'A')
        return 1;
    if (t === 'CNAME')
        return 5;
    return 28; // AAAA
}
function dnsQtypeName(code) {
    if (code === 1)
        return 'A';
    if (code === 5)
        return 'CNAME';
    if (code === 28)
        return 'AAAA';
    return `TYPE${code}`;
}
function encodeDnsPayload(dns) {
    const qnameBytes = encodeDnsName(dns.qname);
    const answers = dns.op === 'response' ? (dns.answers ?? []) : [];
    const answerChunks = [];
    for (const ans of answers) {
        const aname = encodeDnsName(ans.name);
        let rdata;
        if (ans.type === 'A') {
            rdata = parseIpv4Bytes(ans.value);
        }
        else if (ans.type === 'AAAA') {
            rdata = parseIpv6Bytes(ans.value);
        }
        else {
            rdata = encodeDnsName(ans.value);
        }
        const rr = new Uint8Array(aname.length + 10 + rdata.length);
        rr.set(aname, 0);
        const p = aname.length;
        writeU16(rr, p, dnsQtypeCode(ans.type));
        writeU16(rr, p + 2, 1); // IN
        writeU32(rr, p + 4, ans.ttl ?? 300);
        writeU16(rr, p + 8, rdata.length);
        rr.set(rdata, p + 10);
        answerChunks.push(rr);
    }
    const totalAnswersLen = answerChunks.reduce((acc, c) => acc + c.length, 0);
    const buf = new Uint8Array(12 + qnameBytes.length + 4 + totalAnswersLen);
    writeU16(buf, 0, dns.txId & 0xffff);
    const flags = dns.op === 'query'
        ? 0x0100
        : dns.status === 'NXDOMAIN'
            ? 0x8183
            : 0x8180;
    writeU16(buf, 2, flags);
    writeU16(buf, 4, 1); // QDCOUNT
    writeU16(buf, 6, answerChunks.length); // ANCOUNT
    writeU16(buf, 8, 0);
    writeU16(buf, 10, 0);
    let pos = 12;
    buf.set(qnameBytes, pos);
    pos += qnameBytes.length;
    writeU16(buf, pos, dnsQtypeCode(dns.qtype));
    writeU16(buf, pos + 2, 1); // QCLASS IN
    pos += 4;
    for (const chunk of answerChunks) {
        buf.set(chunk, pos);
        pos += chunk.length;
    }
    return buf;
}
function encodeDhcpPayload(dhcp) {
    const opts = [];
    // Option 53: DHCP Message Type
    const msgCode = dhcp.msgType === 'discover'
        ? 1
        : dhcp.msgType === 'offer'
            ? 2
            : dhcp.msgType === 'request'
                ? 3
                : 5;
    opts.push(53, 1, msgCode);
    const isRequest = dhcp.msgType === 'request';
    // A REQUEST names the wanted address in option 50 (RFC 2131 4.3.2); the lease options come from the server
    if (isRequest && dhcp.offeredIp && isValidIpv4(dhcp.offeredIp)) {
        opts.push(50, 4, ...parseIpv4Bytes(dhcp.offeredIp));
    }
    if (!isRequest && dhcp.mask && isValidIpv4(dhcp.mask)) {
        opts.push(1, 4, ...parseIpv4Bytes(dhcp.mask));
    }
    if (!isRequest && dhcp.gateway && isValidIpv4(dhcp.gateway)) {
        opts.push(3, 4, ...parseIpv4Bytes(dhcp.gateway));
    }
    if (!isRequest && dhcp.dns && isValidIpv4(dhcp.dns)) {
        opts.push(6, 4, ...parseIpv4Bytes(dhcp.dns));
    }
    if (!isRequest && dhcp.leaseTimeSec) {
        const lt = Math.max(1, Math.floor(dhcp.leaseTimeSec));
        opts.push(51, 4, (lt >>> 24) & 0xff, (lt >>> 16) & 0xff, (lt >>> 8) & 0xff, lt & 0xff);
    }
    if (dhcp.serverIp && isValidIpv4(dhcp.serverIp)) {
        opts.push(54, 4, ...parseIpv4Bytes(dhcp.serverIp));
    }
    opts.push(255); // End option
    const buf = new Uint8Array(240 + opts.length);
    buf[0] = dhcp.msgType === 'discover' || dhcp.msgType === 'request' ? 1 : 2; // BOOTREQUEST / BOOTREPLY
    buf[1] = 1; // HTYPE Ethernet
    buf[2] = 6; // HLEN
    buf[3] = 0; // HOPS
    writeU32(buf, 4, dhcp.xid >>> 0);
    // Flags stay 0: the clients accept unicast answers, and OFFER / ACK go to their MAC (RFC 2131 §4.1)
    if (!isRequest && dhcp.offeredIp && isValidIpv4(dhcp.offeredIp)) {
        buf.set(parseIpv4Bytes(dhcp.offeredIp), 16); // yiaddr: only in OFFER / ACK
    }
    if (!isRequest && dhcp.serverIp && isValidIpv4(dhcp.serverIp)) {
        buf.set(parseIpv4Bytes(dhcp.serverIp), 20); // siaddr
    }
    if (dhcp.giaddr && isValidIpv4(dhcp.giaddr)) {
        buf[3] = 1; // HOPS: one relay agent
        buf.set(parseIpv4Bytes(dhcp.giaddr), 24); // giaddr
    }
    buf.set(parseMacBytes(dhcp.clientMac), 28); // chaddr
    // Magic cookie 99.130.83.99 (0x63825363)
    buf[236] = 0x63;
    buf[237] = 0x82;
    buf[238] = 0x53;
    buf[239] = 0x63;
    for (let i = 0; i < opts.length; i++) {
        buf[240 + i] = opts[i];
    }
    return buf;
}
function encodeOspfPayload(ospf) {
    const neighbors = ospf.neighbors ?? [];
    const isHello = ospf.type === 'hello';
    const bodyLen = isHello ? 20 + neighbors.length * 4 : 16;
    const totalLen = 24 + bodyLen;
    const buf = new Uint8Array(totalLen);
    buf[0] = 2; // OSPF v2
    buf[1] = isHello ? 1 : 4; // 1 = Hello, 4 = LSU
    writeU16(buf, 2, totalLen);
    buf.set(parseIpv4Bytes(ospf.routerId), 4);
    writeU32(buf, 8, ospf.area >>> 0);
    // Checksum at 12..13 filled after body
    writeU16(buf, 14, 0); // AuType Null
    if (isHello) {
        buf.set(parseIpv4Bytes(ospf.networkMask ?? '255.255.255.0'), 24);
        writeU16(buf, 28, ospf.helloInterval ?? 10);
        buf[30] = 0x02; // Options: External Routing (E)
        buf[31] = 1; // Router Priority
        writeU32(buf, 32, ospf.deadInterval ?? 40);
        for (let i = 0; i < neighbors.length; i++) {
            buf.set(parseIpv4Bytes(neighbors[i]), 44 + i * 4);
        }
    }
    else {
        writeU32(buf, 24, 1); // # LSAs
    }
    const csum = internetChecksum(buf, 0, totalLen);
    writeU16(buf, 12, csum);
    return buf;
}
function isnFor(sessionId, side) {
    let h = side === 'c' ? 0x811c9dc5 : 0x01000193;
    const key = `${sessionId}:${side}`;
    for (let i = 0; i < key.length; i++) {
        h ^= key.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
}
function encodeTcpSegment(srcPort, dstPort, tcp, seqSeed) {
    const seg = new Uint8Array(20);
    writeU16(seg, 0, srcPort & 0xffff);
    writeU16(seg, 2, dstPort & 0xffff);
    // Sequence numbers belong to the connection, not to the frame: every hop of the
    // same segment carries the same values. ISNs are derived from the session id.
    void seqSeed;
    const clientIsn = isnFor(tcp.sessionId, 'c');
    const serverIsn = isnFor(tcp.sessionId, 's');
    let seqNum = 0;
    let ackNum = 0;
    if (tcp.flags === 'SYN') {
        seqNum = clientIsn;
    }
    else if (tcp.flags === 'SYN-ACK') {
        seqNum = serverIsn;
        ackNum = (clientIsn + 1) >>> 0;
    }
    else if (tcp.flags === 'ACK') {
        seqNum = (clientIsn + 1) >>> 0;
        ackNum = (serverIsn + 1) >>> 0;
    }
    else {
        // RST+ACK answering a SYN to a closed port (RFC 9293, 3.10.7.1)
        ackNum = (clientIsn + 1) >>> 0;
    }
    writeU32(seg, 4, seqNum);
    writeU32(seg, 8, ackNum);
    seg[12] = 0x50; // Data offset = 5 (20 bytes)
    const flagByte = tcp.flags === 'SYN'
        ? 0x02
        : tcp.flags === 'SYN-ACK'
            ? 0x12
            : tcp.flags === 'ACK'
                ? 0x10
                : 0x14; // RST+ACK
    seg[13] = flagByte;
    writeU16(seg, 14, 65535); // Window
    return seg;
}
function encodeUdpDatagram(srcPort, dstPort, payload) {
    const seg = new Uint8Array(8 + payload.length);
    writeU16(seg, 0, srcPort & 0xffff);
    writeU16(seg, 2, dstPort & 0xffff);
    writeU16(seg, 4, seg.length);
    seg.set(payload, 8);
    return seg;
}
function encodeIcmpv4Payload(icmp, payloadSize) {
    const isError = icmp.type === 3 || icmp.type === 11;
    if (isError) {
        // RFC 792: 4 unused bytes (next-hop MTU for 3/4), then original IP header + first 8 data bytes
        const buf = new Uint8Array(8 + 20 + 8);
        buf[0] = icmp.type & 0xff;
        buf[1] = icmp.code & 0xff;
        if (icmp.type === 3 && icmp.code === 4 && icmp.nextHopMtu)
            writeU16(buf, 6, icmp.nextHopMtu & 0xffff);
        const o = icmp.orig;
        const ip = 8;
        buf[ip] = 0x45;
        writeU16(buf, ip + 2, o?.proto === 1 ? 84 : 40);
        buf[ip + 8] = (o?.ttl ?? 1) & 0xff;
        buf[ip + 9] = (o?.proto ?? 1) & 0xff;
        if (o) {
            buf.set(parseIpv4Bytes(o.srcIp), ip + 12);
            buf.set(parseIpv4Bytes(o.dstIp), ip + 16);
        }
        writeU16(buf, ip + 10, internetChecksum(buf, ip, 20));
        const d = ip + 20;
        if (!o || o.proto === 1) {
            buf[d] = 8; // the quoted Echo Request
            writeU16(buf, d + 4, (icmp.origId ?? icmp.id) & 0xffff);
            writeU16(buf, d + 6, (icmp.origSeq ?? icmp.seq) & 0xffff);
        }
        else {
            writeU16(buf, d, (o.srcPort ?? 0) & 0xffff);
            writeU16(buf, d + 2, (o.dstPort ?? 0) & 0xffff);
        }
        writeU16(buf, 2, internetChecksum(buf));
        return buf;
    }
    const dataLen = payloadSize ?? 64;
    const buf = new Uint8Array(8 + dataLen);
    buf[0] = icmp.type & 0xff;
    buf[1] = icmp.code & 0xff;
    writeU16(buf, 4, icmp.id & 0xffff);
    writeU16(buf, 6, icmp.seq & 0xffff);
    for (let i = 0; i < dataLen; i++) {
        buf[8 + i] = (0x61 + (i % 26)) & 0xff;
    }
    const csum = internetChecksum(buf);
    writeU16(buf, 2, csum);
    return buf;
}
function encodeIcmpv6Payload(icmpv6, payloadSize) {
    switch (icmpv6.type) {
        case 'echo-request':
        case 'echo-reply': {
            const dataLen = payloadSize ?? 64;
            const buf = new Uint8Array(8 + dataLen);
            buf[0] = icmpv6.type === 'echo-request' ? 128 : 129;
            buf[1] = 0;
            writeU16(buf, 4, (icmpv6.id ?? 1) & 0xffff);
            writeU16(buf, 6, (icmpv6.seq ?? 1) & 0xffff);
            for (let i = 0; i < dataLen; i++) {
                buf[8 + i] = (0x61 + (i % 26)) & 0xff;
            }
            return buf;
        }
        case 'ns':
        case 'na': {
            const hasOpt = Boolean(icmpv6.targetMac);
            const buf = new Uint8Array(24 + (hasOpt ? 8 : 0));
            buf[0] = icmpv6.type === 'ns' ? 135 : 136;
            buf[1] = 0;
            if (icmpv6.type === 'na') {
                buf[4] = 0x60; // Solicited + Override flags
            }
            buf.set(parseIpv6Bytes(icmpv6.targetIp ?? '::'), 8);
            if (hasOpt && icmpv6.targetMac) {
                buf[24] = icmpv6.type === 'ns' ? 1 : 2; // Source / Target Link-Layer Address option
                buf[25] = 1; // length in units of 8 octets
                buf.set(parseMacBytes(icmpv6.targetMac), 26);
            }
            return buf;
        }
        case 'rs': {
            const hasOpt = Boolean(icmpv6.targetMac);
            const buf = new Uint8Array(8 + (hasOpt ? 8 : 0));
            buf[0] = 133;
            buf[1] = 0;
            if (hasOpt && icmpv6.targetMac) {
                buf[8] = 1;
                buf[9] = 1;
                buf.set(parseMacBytes(icmpv6.targetMac), 10);
            }
            return buf;
        }
        case 'ra': {
            // 16B RA header + 32B Prefix Info Option (type=3, len=4)
            const buf = new Uint8Array(48);
            buf[0] = 134;
            buf[1] = 0;
            buf[4] = 64; // Cur Hop Limit
            buf[5] = 0x00; // Autoconf flags
            writeU16(buf, 6, 1800); // Router Lifetime
            // Prefix Information Option
            buf[16] = 3; // Type: Prefix Info
            buf[17] = 4; // Length: 32 bytes
            buf[18] = 64; // Prefix Length
            buf[19] = 0xc0; // L + A flags (On-link + Autonomous SLAAC)
            writeU32(buf, 20, 86400); // Valid Lifetime
            writeU32(buf, 24, 14400); // Preferred Lifetime
            const prefixAddr = (icmpv6.raPrefix ?? '2001:db8::/64').split('/')[0];
            buf.set(parseIpv6Bytes(prefixAddr), 32);
            return buf;
        }
        case 'packet-too-big': {
            const buf = new Uint8Array(16);
            buf[0] = 2; // Packet Too Big
            buf[1] = 0;
            writeU32(buf, 4, icmpv6.mtu ?? 1280);
            return buf;
        }
        case 'time-exceeded': {
            const buf = new Uint8Array(16);
            buf[0] = 3;
            buf[1] = 0;
            return buf;
        }
        case 'unreachable': {
            const buf = new Uint8Array(16);
            buf[0] = 1;
            buf[1] = 0;
            return buf;
        }
    }
}
/**
 * Encodes a simulated WireFrame into authentic Ethernet II wire bytes (Uint8Array)
 * with optional 802.1Q VLAN tag and real RFC 1071 checksums.
 */
export function encodeWireFrame(frame) {
    const hasVlan = Boolean(frame.tagged && frame.vlanId !== undefined);
    const l2Len = hasVlan ? 18 : 14;
    let l3Bytes;
    let etherType = 0x0800;
    if (frame.ethType === 'ARP' && frame.arp) {
        etherType = 0x0806;
        const arp = new Uint8Array(28);
        writeU16(arp, 0, 0x0001); // Ethernet
        writeU16(arp, 2, 0x0800); // IPv4
        arp[4] = 6;
        arp[5] = 4;
        writeU16(arp, 6, frame.arp.op === 'request' ? 1 : 2);
        arp.set(parseMacBytes(frame.arp.senderMac), 8);
        arp.set(parseIpv4Bytes(frame.arp.senderIp), 14);
        arp.set(parseMacBytes(frame.arp.targetMac), 18);
        arp.set(parseIpv4Bytes(frame.arp.targetIp), 24);
        l3Bytes = arp;
    }
    else if (frame.ethType === 'IPv6' && frame.ipv6) {
        etherType = 0x86dd;
        const ip6 = frame.ipv6;
        const srcBytes = parseIpv6Bytes(ip6.srcIp);
        const dstBytes = parseIpv6Bytes(ip6.dstIp);
        let nextHeader = 58;
        let payload;
        if (ip6.icmpv6) {
            nextHeader = 58;
            payload = encodeIcmpv6Payload(ip6.icmpv6, ip6.payloadSize);
            const csum = ipv6PseudoChecksum(srcBytes, dstBytes, nextHeader, payload);
            writeU16(payload, 2, csum);
        }
        else if (ip6.tcp) {
            nextHeader = 6;
            payload = encodeTcpSegment(ip6.srcPort ?? 49152, ip6.dstPort ?? 80, ip6.tcp, packetNumFromId(frame.id));
            const csum = ipv6PseudoChecksum(srcBytes, dstBytes, nextHeader, payload);
            writeU16(payload, 16, csum);
        }
        else if (ip6.dns) {
            nextHeader = 17;
            const dnsBytes = encodeDnsPayload(ip6.dns);
            payload = encodeUdpDatagram(ip6.srcPort ?? 53000, ip6.dstPort ?? 53, dnsBytes);
            const csum = ipv6PseudoChecksum(srcBytes, dstBytes, nextHeader, payload);
            writeU16(payload, 6, csum || 0xffff);
        }
        else {
            nextHeader = 17;
            payload = encodeUdpDatagram(ip6.srcPort ?? 50000, ip6.dstPort ?? 50000, new Uint8Array(8));
            const csum = ipv6PseudoChecksum(srcBytes, dstBytes, nextHeader, payload);
            writeU16(payload, 6, csum || 0xffff);
        }
        const hdr = new Uint8Array(40 + payload.length);
        hdr[0] = 0x60; // Version 6
        writeU16(hdr, 4, payload.length);
        hdr[6] = nextHeader;
        hdr[7] = ip6.hopLimit & 0xff;
        hdr.set(srcBytes, 8);
        hdr.set(dstBytes, 24);
        hdr.set(payload, 40);
        l3Bytes = hdr;
    }
    else {
        etherType = 0x0800;
        const ip = frame.ipv4 ?? {
            srcIp: '0.0.0.0',
            dstIp: '0.0.0.0',
            ttl: 64,
            protocol: 'IPv4',
        };
        const srcBytes = parseIpv4Bytes(ip.srcIp);
        const dstBytes = parseIpv4Bytes(ip.dstIp);
        let ipProto = 1;
        let payload;
        if (ip.protocol === 'OSPF' || ip.ospf) {
            ipProto = 89;
            payload = encodeOspfPayload(ip.ospf ?? { type: 'hello', routerId: ip.srcIp, area: 0 });
        }
        else if (ip.icmp) {
            ipProto = 1;
            payload = encodeIcmpv4Payload(ip.icmp, ip.payloadSize);
        }
        else if (ip.tcp) {
            ipProto = 6;
            payload = encodeTcpSegment(ip.srcPort ?? 49152, ip.dstPort ?? 80, ip.tcp, packetNumFromId(frame.id));
            const csum = ipv4PseudoChecksum(srcBytes, dstBytes, ipProto, payload);
            writeU16(payload, 16, csum);
        }
        else if (ip.dhcp) {
            ipProto = 17;
            const dhcpBytes = encodeDhcpPayload(ip.dhcp);
            payload = encodeUdpDatagram(ip.srcPort ?? 68, ip.dstPort ?? 67, dhcpBytes);
            const csum = ipv4PseudoChecksum(srcBytes, dstBytes, ipProto, payload);
            writeU16(payload, 6, csum || 0xffff);
        }
        else if (ip.dns) {
            ipProto = 17;
            const dnsBytes = encodeDnsPayload(ip.dns);
            payload = encodeUdpDatagram(ip.srcPort ?? 53000, ip.dstPort ?? 53, dnsBytes);
            const csum = ipv4PseudoChecksum(srcBytes, dstBytes, ipProto, payload);
            writeU16(payload, 6, csum || 0xffff);
        }
        else if (ip.protocol === 'UDP') {
            ipProto = 17;
            payload = encodeUdpDatagram(ip.srcPort ?? 50000, ip.dstPort ?? 50000, new Uint8Array(16));
            const csum = ipv4PseudoChecksum(srcBytes, dstBytes, ipProto, payload);
            writeU16(payload, 6, csum || 0xffff);
        }
        else {
            ipProto = 1;
            payload = encodeIcmpv4Payload({ type: 8, code: 0, id: 1, seq: 1 }, ip.payloadSize);
        }
        const totalLen = 20 + payload.length;
        const hdr = new Uint8Array(totalLen);
        hdr[0] = 0x45; // Version 4, IHL 5 (20 bytes)
        hdr[1] = 0x00; // DSCP/ECN
        writeU16(hdr, 2, totalLen);
        writeU16(hdr, 4, frame.ipv4?.ident ?? packetNumFromId(frame.id));
        writeU16(hdr, 6, 0x4000); // Don't Fragment (DF)
        hdr[8] = ip.ttl & 0xff;
        hdr[9] = ipProto;
        hdr.set(srcBytes, 12);
        hdr.set(dstBytes, 16);
        const hdrCsum = internetChecksum(hdr, 0, 20);
        writeU16(hdr, 10, hdrCsum);
        hdr.set(payload, 20);
        l3Bytes = hdr;
    }
    const out = new Uint8Array(l2Len + l3Bytes.length);
    out.set(parseMacBytes(frame.dstMac), 0);
    out.set(parseMacBytes(frame.srcMac), 6);
    if (hasVlan && frame.vlanId !== undefined) {
        writeU16(out, 12, 0x8100);
        writeU16(out, 14, frame.vlanId & 0x0fff);
        writeU16(out, 16, etherType);
    }
    else {
        writeU16(out, 12, etherType);
    }
    out.set(l3Bytes, l2Len);
    return out;
}
/**
 * Fallback wire encoder when only a PacketSummary is available (e.g. pre-TX dropped decisions).
 */
export function encodeSummaryToWireBytes(summary) {
    if (summary.ethType === 'ARP') {
        return encodeWireFrame({
            id: summary.id,
            ethType: 'ARP',
            srcMac: summary.srcMac,
            dstMac: summary.dstMac,
            vlanId: summary.vlanId,
            tagged: summary.tagged,
            arp: {
                op: summary.arpOp ?? 'request',
                senderMac: summary.srcMac,
                senderIp: summary.srcIp ?? '0.0.0.0',
                targetMac: summary.dstMac,
                targetIp: summary.dstIp ?? '0.0.0.0',
            },
        });
    }
    if (summary.ethType === 'IPv6') {
        return encodeWireFrame({
            id: summary.id,
            ethType: 'IPv6',
            srcMac: summary.srcMac,
            dstMac: summary.dstMac,
            vlanId: summary.vlanId,
            tagged: summary.tagged,
            ipv6: {
                srcIp: summary.srcIp ?? '::',
                dstIp: summary.dstIp ?? '::',
                hopLimit: summary.ttl ?? 64,
                protocol: summary.protocol === 'TCP' || summary.protocol === 'UDP' || summary.protocol === 'DNS'
                    ? summary.protocol
                    : 'ICMPv6',
                srcPort: summary.srcPort,
                dstPort: summary.dstPort,
                ...(summary.protocol === 'TCP'
                    ? { tcp: { flags: 'SYN', sessionId: summary.id } }
                    : {
                        icmpv6: {
                            type: 'echo-request',
                            id: summary.icmpId ?? 1,
                            seq: summary.icmpSeq ?? 1,
                        },
                    }),
            },
        });
    }
    return encodeWireFrame({
        id: summary.id,
        ethType: 'IPv4',
        srcMac: summary.srcMac,
        dstMac: summary.dstMac,
        vlanId: summary.vlanId,
        tagged: summary.tagged,
        ipv4: {
            srcIp: summary.srcIp ?? '0.0.0.0',
            dstIp: summary.dstIp ?? '0.0.0.0',
            ttl: summary.ttl ?? 64,
            protocol: summary.protocol === 'TCP' ||
                summary.protocol === 'UDP' ||
                summary.protocol === 'ICMP' ||
                summary.protocol === 'OSPF'
                ? summary.protocol
                : 'ICMP',
            srcPort: summary.srcPort,
            dstPort: summary.dstPort,
            ...(summary.protocol === 'TCP'
                ? { tcp: { flags: 'SYN', sessionId: summary.id } }
                : {
                    icmp: {
                        type: summary.icmpType ?? 8,
                        code: summary.icmpCode ?? 0,
                        id: summary.icmpId ?? 1,
                        seq: summary.icmpSeq ?? 1,
                    },
                }),
        },
    });
}
export function bytesToHexArray(bytes) {
    const out = new Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
        out[i] = bytes[i].toString(16).padStart(2, '0');
    }
    return out;
}
function decodeDnsLayer(bytes, offset, length) {
    const txId = readU16(bytes, offset);
    const flags = readU16(bytes, offset + 2);
    const qdCount = readU16(bytes, offset + 4);
    const anCount = readU16(bytes, offset + 6);
    const isResponse = (flags & 0x8000) !== 0;
    const rcode = flags & 0x000f;
    const fields = [
        { name: 'Transaktions-ID', value: hex16(txId), desc: 'Ordnet DNS-Anfrage und -Antwort eindeutig zu', offset, length: 2 },
        {
            name: 'Flags',
            value: `${hex16(flags)} (${isResponse ? 'Antwort' : 'Anfrage'}${rcode === 3 ? ', NXDOMAIN' : ', NOERROR'})`,
            desc: 'QR-Bit (Anfrage/Antwort) und Antwortcode (RCODE)',
            offset: offset + 2,
            length: 2,
        },
        { name: 'Fragen / Antworten', value: `QD=${qdCount}, AN=${anCount}`, desc: 'Anzahl der Frage- und Antwort-Resource-Records', offset: offset + 4, length: 4 },
    ];
    let pos = offset + 12;
    let qname = '';
    let qtypeLabel = 'A';
    if (qdCount > 0 && pos < offset + length) {
        const qStart = pos;
        const decoded = decodeDnsName(bytes, pos, offset);
        qname = decoded.name;
        pos = decoded.nextOffset;
        const qtype = pos + 2 <= offset + length ? readU16(bytes, pos) : 1;
        qtypeLabel = dnsQtypeName(qtype);
        const qLen = Math.min(offset + length - qStart, pos + 4 - qStart);
        fields.push({
            name: 'Question',
            value: `${qname} (${qtypeLabel}, IN)`,
            desc: 'Angefragter Domainname und Record-Typ',
            offset: qStart,
            length: Math.max(1, qLen),
        });
        pos += 4;
    }
    for (let i = 0; i < anCount && pos < offset + length; i++) {
        const rrStart = pos;
        const decoded = decodeDnsName(bytes, pos, offset);
        pos = decoded.nextOffset;
        if (pos + 10 > offset + length)
            break;
        const rtype = readU16(bytes, pos);
        const ttl = readU32(bytes, pos + 4);
        const rdlen = readU16(bytes, pos + 8);
        const rdataStart = pos + 10;
        let rval = `${rdlen} Bytes`;
        if (rtype === 1 && rdlen === 4 && rdataStart + 4 <= offset + length) {
            rval = formatIpv4Bytes(bytes, rdataStart);
        }
        else if (rtype === 28 && rdlen === 16 && rdataStart + 16 <= offset + length) {
            rval = formatIpv6Bytes(bytes, rdataStart);
        }
        else if (rtype === 5 && rdataStart < offset + length) {
            rval = decodeDnsName(bytes, rdataStart, offset).name;
        }
        pos = rdataStart + rdlen;
        fields.push({
            name: `Answer #${i + 1}`,
            value: `${decoded.name} ${dnsQtypeName(rtype)} → ${rval} (TTL ${ttl}s)`,
            desc: 'Aufgelöster DNS Resource Record',
            offset: rrStart,
            length: Math.max(1, pos - rrStart),
        });
    }
    return {
        layer: 'L7',
        name: 'DNS (Domain Name System)',
        color: LAYER_COLORS.L7,
        summary: isResponse
            ? `DNS-Antwort für ${qname} (${rcode === 3 ? 'NXDOMAIN' : `${anCount} Record(s)`})`
            : `DNS-Anfrage: ${qname} (${qtypeLabel})`,
        offset,
        length,
        fields,
    };
}
function decodeDhcpLayer(bytes, offset, length) {
    const op = bytes[offset] ?? 1;
    const xid = readU32(bytes, offset + 4);
    const yiaddr = formatIpv4Bytes(bytes, offset + 16);
    const siaddr = formatIpv4Bytes(bytes, offset + 20);
    const chaddr = formatMacBytes(bytes, offset + 28);
    const fields = [
        { name: 'BOOTP Op', value: op === 1 ? '1 (BOOTREQUEST)' : '2 (BOOTREPLY)', desc: 'Nachrichtenrichtung (Client → Server oder Antwort)', offset, length: 1 },
        { name: 'Transaction ID (xid)', value: `0x${xid.toString(16).padStart(8, '0')}`, desc: 'Eindeutige DORA-Transaktions-ID', offset: offset + 4, length: 4 },
        { name: 'Your IP (yiaddr)', value: yiaddr, desc: 'Vom Server angebotene/zugewiesene Client-IP', offset: offset + 16, length: 4 },
        { name: 'Server IP (siaddr)', value: siaddr, desc: 'IP-Adresse des DHCP-Servers', offset: offset + 20, length: 4 },
        { name: 'Client MAC (chaddr)', value: chaddr, desc: 'Hardware-Adresse des anfragenden Clients', offset: offset + 28, length: 6 },
    ];
    let msgTypeName = 'DHCP';
    if (length >= 240) {
        fields.push({
            name: 'Magic Cookie',
            value: '63.82.53.63 (DHCP)',
            desc: 'Markiert den Beginn der DHCP-Optionen nach RFC 2131',
            offset: offset + 236,
            length: 4,
        });
        let pos = offset + 240;
        const end = offset + length;
        while (pos < end) {
            const optCode = bytes[pos];
            if (optCode === 255) {
                fields.push({ name: 'Option 255 (End)', value: '0xff', desc: 'Ende der DHCP-Optionsliste', offset: pos, length: 1 });
                break;
            }
            if (optCode === 0) {
                pos += 1;
                continue;
            }
            if (pos + 1 >= end)
                break;
            const optLen = bytes[pos + 1];
            const valStart = pos + 2;
            if (optCode === 53 && optLen >= 1 && valStart < end) {
                const t = bytes[valStart];
                msgTypeName =
                    t === 1 ? 'Discover' : t === 2 ? 'Offer' : t === 3 ? 'Request' : t === 5 ? 'ACK' : `Typ ${t}`;
                fields.push({
                    name: 'Option 53 (Message Type)',
                    value: `${t} (${msgTypeName})`,
                    desc: 'Phase im DHCP-DORA-Verfahren',
                    offset: pos,
                    length: 2 + optLen,
                });
            }
            else if (optCode === 1 && optLen === 4 && valStart + 4 <= end) {
                fields.push({
                    name: 'Option 1 (Subnetzmaske)',
                    value: formatIpv4Bytes(bytes, valStart),
                    desc: 'Zugewiesene Subnetzmaske',
                    offset: pos,
                    length: 2 + optLen,
                });
            }
            else if (optCode === 3 && optLen === 4 && valStart + 4 <= end) {
                fields.push({
                    name: 'Option 3 (Router/Gateway)',
                    value: formatIpv4Bytes(bytes, valStart),
                    desc: 'Standard-Gateway für den Client',
                    offset: pos,
                    length: 2 + optLen,
                });
            }
            else if (optCode === 6 && optLen === 4 && valStart + 4 <= end) {
                fields.push({
                    name: 'Option 6 (DNS-Server)',
                    value: formatIpv4Bytes(bytes, valStart),
                    desc: 'Zugewiesener DNS-Resolver',
                    offset: pos,
                    length: 2 + optLen,
                });
            }
            else if (optCode === 51 && optLen === 4 && valStart + 4 <= end) {
                fields.push({
                    name: 'Option 51 (Lease-Zeit)',
                    value: `${readU32(bytes, valStart)} s`,
                    desc: 'Gültigkeitsdauer der IP-Zuweisung',
                    offset: pos,
                    length: 2 + optLen,
                });
            }
            else if ((optCode === 50 || optCode === 54) && optLen === 4 && valStart + 4 <= end) {
                fields.push({
                    name: optCode === 50 ? 'Option 50 (Gewünschte IP)' : 'Option 54 (Server-ID)',
                    value: formatIpv4Bytes(bytes, valStart),
                    desc: optCode === 50 ? 'Diese Adresse möchte der Client haben' : 'Welcher DHCP-Server antwortet bzw. gemeint ist',
                    offset: pos,
                    length: 2 + optLen,
                });
            }
            pos += 2 + optLen;
        }
    }
    return {
        layer: 'L7',
        name: 'DHCP (Dynamic Host Configuration Protocol)',
        color: LAYER_COLORS.L7,
        summary: `DHCP ${msgTypeName}${yiaddr !== '0.0.0.0' ? ` → ${yiaddr}` : ''}`,
        offset,
        length,
        fields,
    };
}
function decodeTcpFlags(flagByte) {
    const names = [];
    if (flagByte & 0x02)
        names.push('SYN');
    if (flagByte & 0x10)
        names.push('ACK');
    if (flagByte & 0x01)
        names.push('FIN');
    if (flagByte & 0x04)
        names.push('RST');
    if (flagByte & 0x08)
        names.push('PSH');
    return names.length > 0 ? names.join(', ') : 'NONE';
}
function decodeL4AndL7(bytes, proto, offset, length, layers) {
    if (length <= 0 || offset >= bytes.length)
        return;
    if (proto === 1 && length >= 8) {
        const type = bytes[offset];
        const code = bytes[offset + 1];
        const csum = readU16(bytes, offset + 2);
        const id = readU16(bytes, offset + 4);
        const seq = readU16(bytes, offset + 6);
        const typeName = type === 8
            ? 'Echo Request (Ping)'
            : type === 0
                ? 'Echo Reply (Pong)'
                : type === 3 && code === 4
                    ? 'Destination Unreachable (Fragmentation Needed / MTU)'
                    : type === 3
                        ? 'Destination Unreachable'
                        : type === 11
                            ? 'Time Exceeded (TTL=0)'
                            : `Typ ${type}`;
        layers.push({
            layer: 'L4',
            name: 'ICMP (Internet Control Message Protocol)',
            color: LAYER_COLORS.L4,
            summary: `${typeName}${type === 8 || type === 0 ? ` · Seq #${seq}` : ''}`,
            offset,
            length,
            fields: (type === 3 || type === 11) && length >= 36 ? [
                { name: 'Typ / Code', value: `${type} / ${code} (${typeName})`, desc: 'ICMP-Nachrichtentyp und Untercode', offset, length: 2 },
                { name: 'Prüfsumme', value: hex16(csum), desc: 'RFC 1071 16-Bit-Prüfsumme über Header und Nutzdaten', offset: offset + 2, length: 2 },
                type === 3 && code === 4
                    ? { name: 'Next-Hop-MTU', value: `${seq} Bytes`, desc: 'So groß darf das Paket auf dem nächsten Link höchstens sein (RFC 1191)', offset: offset + 4, length: 4 }
                    : { name: 'Ungenutzt', value: '0', desc: 'Bei diesem Typ immer null', offset: offset + 4, length: 4 },
                { name: 'Original-IP-Header', value: `${formatIpv4Bytes(bytes, offset + 20)} → ${formatIpv4Bytes(bytes, offset + 24)}, TTL ${bytes[offset + 16]}, Protokoll ${bytes[offset + 17]}`, desc: 'Kopf des Pakets, das den Fehler ausgelöst hat', offset: offset + 8, length: 20 },
                { name: 'Original-Daten (8 Bytes)', value: bytes[offset + 17] === 1 ? `Echo Request id ${readU16(bytes, offset + 32)}, seq ${readU16(bytes, offset + 34)}` : `Ports ${readU16(bytes, offset + 28)} → ${readU16(bytes, offset + 30)}`, desc: 'Erste 8 Bytes der Nutzdaten: daran erkennt der Absender die betroffene Verbindung', offset: offset + 28, length: 8 },
            ] : [
                { name: 'Typ / Code', value: `${type} / ${code} (${typeName})`, desc: 'ICMP-Nachrichtentyp und Untercode', offset, length: 2 },
                { name: 'Prüfsumme', value: hex16(csum), desc: 'RFC 1071 16-Bit-Prüfsumme über Header und Nutzdaten', offset: offset + 2, length: 2 },
                { name: 'Identifier', value: String(id), desc: 'Ordnet Ping-Antworten der Sitzung zu', offset: offset + 4, length: 2 },
                { name: 'Sequenznummer', value: String(seq), desc: 'Laufende Nummer des Echo-Pakets', offset: offset + 6, length: 2 },
                ...(length > 8
                    ? [{ name: 'Nutzdaten (Payload)', value: `${length - 8} Bytes`, desc: 'ICMP-Testdaten', offset: offset + 8, length: length - 8 }]
                    : []),
            ],
        });
        return;
    }
    if (proto === 58 && length >= 8) {
        const type = bytes[offset];
        const code = bytes[offset + 1];
        const csum = readU16(bytes, offset + 2);
        const typeName = type === 128
            ? 'Echo Request'
            : type === 129
                ? 'Echo Reply'
                : type === 133
                    ? 'Router Solicitation (RS)'
                    : type === 134
                        ? 'Router Advertisement (RA)'
                        : type === 135
                            ? 'Neighbor Solicitation (NS)'
                            : type === 136
                                ? 'Neighbor Advertisement (NA)'
                                : type === 2
                                    ? 'Packet Too Big (MTU)'
                                    : type === 3
                                        ? 'Time Exceeded (Hop Limit=0)'
                                        : type === 1
                                            ? 'Destination Unreachable'
                                            : `Typ ${type}`;
        const fields = [
            { name: 'Typ / Code', value: `${type} / ${code} (${typeName})`, desc: 'ICMPv6-/NDP-Nachrichtentyp', offset, length: 2 },
            { name: 'Prüfsumme', value: hex16(csum), desc: 'ICMPv6-Prüfsumme inkl. IPv6-Pseudo-Header', offset: offset + 2, length: 2 },
        ];
        if ((type === 128 || type === 129) && length >= 8) {
            fields.push({ name: 'Identifier', value: String(readU16(bytes, offset + 4)), desc: 'Sitzungs-ID', offset: offset + 4, length: 2 }, { name: 'Sequenznummer', value: String(readU16(bytes, offset + 6)), desc: 'Laufende Paketnummer', offset: offset + 6, length: 2 });
        }
        else if ((type === 135 || type === 136) && length >= 24) {
            fields.push({
                name: 'Zieladresse (Target)',
                value: formatIpv6Bytes(bytes, offset + 8),
                desc: 'Aufzulösende bzw. bestätigte IPv6-Nachbaradresse',
                offset: offset + 8,
                length: 16,
            });
        }
        else if (type === 134 && length >= 48) {
            fields.push({
                name: 'SLAAC-Präfix',
                value: `${formatIpv6Bytes(bytes, offset + 32)}/${bytes[offset + 18]}`,
                desc: 'Per Router Advertisement angekündigtes IPv6-Präfix',
                offset: offset + 32,
                length: 16,
            });
        }
        else if (type === 2 && length >= 8) {
            fields.push({
                name: 'Link-MTU',
                value: `${readU32(bytes, offset + 4)} Bytes`,
                desc: 'Maximal zulässige Paketgröße auf dem Pfad',
                offset: offset + 4,
                length: 4,
            });
        }
        layers.push({
            layer: 'L4',
            name: type >= 133 && type <= 136 ? 'ICMPv6 / NDP (Neighbor Discovery)' : 'ICMPv6',
            color: LAYER_COLORS.L4,
            summary: typeName,
            offset,
            length,
            fields,
        });
        return;
    }
    if (proto === 6 && length >= 20) {
        const srcPort = readU16(bytes, offset);
        const dstPort = readU16(bytes, offset + 2);
        const seq = readU32(bytes, offset + 4);
        const ack = readU32(bytes, offset + 8);
        const hdrLen = ((bytes[offset + 12] >>> 4) & 0x0f) * 4;
        const flags = bytes[offset + 13];
        const flagStr = decodeTcpFlags(flags);
        const win = readU16(bytes, offset + 14);
        const csum = readU16(bytes, offset + 16);
        layers.push({
            layer: 'L4',
            name: 'TCP (Transmission Control Protocol)',
            color: LAYER_COLORS.L4,
            summary: `Port ${srcPort} → ${dstPort} [${flagStr}]`,
            offset,
            length: Math.min(length, Math.max(20, hdrLen)),
            fields: [
                { name: 'Quellport', value: String(srcPort), desc: 'Ephemerer bzw. Dienst-Port des Senders', offset, length: 2 },
                { name: 'Zielport', value: String(dstPort), desc: 'Angesprochener Ziel-Dienstport', offset: offset + 2, length: 2 },
                { name: 'Sequenznummer', value: String(seq), desc: 'Byte-Sequenznummer des TCP-Datenstroms', offset: offset + 4, length: 4 },
                { name: 'ACK-Nummer', value: String(ack), desc: 'Nächste erwartete Sequenznummer der Gegenseite', offset: offset + 8, length: 4 },
                { name: 'Flags', value: `${hex8(flags)} (${flagStr})`, desc: 'Steuerbits für Verbindungsaufbau und -abbau', offset: offset + 13, length: 1 },
                { name: 'Window Size', value: `${win} Bytes`, desc: 'Empfangsfenster für Flusskontrolle', offset: offset + 14, length: 2 },
                { name: 'Prüfsumme', value: hex16(csum), desc: 'TCP-Prüfsumme inkl. IP-Pseudo-Header', offset: offset + 16, length: 2 },
            ],
        });
        return;
    }
    if (proto === 17 && length >= 8) {
        const srcPort = readU16(bytes, offset);
        const dstPort = readU16(bytes, offset + 2);
        const udpLen = readU16(bytes, offset + 4);
        const csum = readU16(bytes, offset + 6);
        layers.push({
            layer: 'L4',
            name: 'UDP (User Datagram Protocol)',
            color: LAYER_COLORS.L4,
            summary: `Port ${srcPort} → ${dstPort} (${udpLen} B)`,
            offset,
            length: 8,
            fields: [
                { name: 'Quellport', value: String(srcPort), desc: 'Absenderport des UDP-Datagramms', offset, length: 2 },
                { name: 'Zielport', value: String(dstPort), desc: 'Zielport des Dienstes', offset: offset + 2, length: 2 },
                { name: 'Länge', value: `${udpLen} Bytes`, desc: 'Gesamtlänge von UDP-Header (8 B) + Nutzdaten', offset: offset + 4, length: 2 },
                { name: 'Prüfsumme', value: hex16(csum), desc: 'UDP-Prüfsumme über Pseudo-Header und Datagramm', offset: offset + 6, length: 2 },
            ],
        });
        const appOffset = offset + 8;
        const appLen = Math.max(0, length - 8);
        if (appLen >= 12 && (srcPort === 53 || dstPort === 53)) {
            layers.push(decodeDnsLayer(bytes, appOffset, appLen));
        }
        else if (appLen >= 240 && (srcPort === 67 || dstPort === 67 || srcPort === 68 || dstPort === 68)) {
            layers.push(decodeDhcpLayer(bytes, appOffset, appLen));
        }
        return;
    }
    if (proto === 89 && length >= 24) {
        const ver = bytes[offset];
        const type = bytes[offset + 1];
        const routerId = formatIpv4Bytes(bytes, offset + 4);
        const areaId = readU32(bytes, offset + 8);
        const csum = readU16(bytes, offset + 12);
        const typeLabel = type === 1 ? 'Hello' : type === 4 ? 'Link State Update (LSU)' : `Typ ${type}`;
        layers.push({
            layer: 'L4',
            name: 'OSPFv2 (Protokoll 89)',
            color: LAYER_COLORS.L4,
            summary: `OSPF ${typeLabel} · Router-ID ${routerId} · Area ${areaId}`,
            offset,
            length,
            fields: [
                { name: 'Version / Typ', value: `v${ver} · ${typeLabel}`, desc: 'OSPF-Protokollversion und Pakettyp', offset, length: 2 },
                { name: 'Router-ID', value: routerId, desc: 'Eindeutige Kennung des sendenden OSPF-Routers', offset: offset + 4, length: 4 },
                { name: 'Area-ID', value: String(areaId), desc: 'OSPF-Bereich (Area 0 = Backbone)', offset: offset + 8, length: 4 },
                { name: 'Prüfsumme', value: hex16(csum), desc: 'OSPF-Header-Prüfsumme', offset: offset + 12, length: 2 },
            ],
        });
    }
}
/**
 * Decodes raw Ethernet II wire bytes (or a captured packet wrapper) into structured OSI/TCP-IP layers
 * with exact byte offsets and lengths for interactive hex-dump highlighting.
 */
export function decodePacketLayers(captured) {
    const bytes = captured instanceof Uint8Array
        ? captured
        : 'bytes' in captured
            ? captured.bytes
            : encodeWireFrame(captured.frame);
    const layers = [];
    if (bytes.length < 14)
        return layers;
    const dstMac = formatMacBytes(bytes, 0);
    const srcMac = formatMacBytes(bytes, 6);
    let ethTypeOffset = 12;
    let etherType = readU16(bytes, 12);
    const l2Fields = [
        { name: 'Ziel-MAC', value: dstMac, desc: 'Hardware-Adresse des nächsten L2-Empfängers (oder Broadcast)', offset: 0, length: 6 },
        { name: 'Quell-MAC', value: srcMac, desc: 'Hardware-Adresse der sendenden Schnittstelle', offset: 6, length: 6 },
    ];
    let vlanSuffix = '';
    if (etherType === 0x8100 && bytes.length >= 18) {
        const tci = readU16(bytes, 14);
        const vlanId = tci & 0x0fff;
        l2Fields.push({ name: '802.1Q TPID', value: '0x8100', desc: 'Kennzeichnet einen IEEE-802.1Q-VLAN-Tag', offset: 12, length: 2 }, { name: 'VLAN-ID (TCI)', value: `VLAN ${vlanId} (${hex16(tci)})`, desc: '12-Bit-VLAN-Kennung im Trunk-Frame', offset: 14, length: 2 });
        ethTypeOffset = 16;
        etherType = readU16(bytes, 16);
        vlanSuffix = ` · VLAN ${vlanId}`;
    }
    const etherTypeName = etherType === 0x0800 ? 'IPv4' : etherType === 0x0806 ? 'ARP' : etherType === 0x86dd ? 'IPv6' : 'Unbekannt';
    l2Fields.push({
        name: 'EtherType',
        value: `${hex16(etherType)} (${etherTypeName})`,
        desc: 'Bestimmt das gekapselte Layer-3-Protokoll',
        offset: ethTypeOffset,
        length: 2,
    });
    const l3Offset = ethTypeOffset + 2;
    layers.push({
        layer: 'L2',
        name: vlanSuffix ? 'Ethernet II + 802.1Q VLAN-Tag' : 'Ethernet II',
        color: LAYER_COLORS.L2,
        summary: `${srcMac} → ${dstMac}${vlanSuffix} (${etherTypeName})`,
        offset: 0,
        length: l3Offset,
        fields: l2Fields,
    });
    if (etherType === 0x0806 && bytes.length >= l3Offset + 28) {
        const oper = readU16(bytes, l3Offset + 6);
        const sha = formatMacBytes(bytes, l3Offset + 8);
        const spa = formatIpv4Bytes(bytes, l3Offset + 14);
        const tha = formatMacBytes(bytes, l3Offset + 18);
        const tpa = formatIpv4Bytes(bytes, l3Offset + 24);
        const opLabel = oper === 1 ? 'Request (Wer hat?)' : oper === 2 ? 'Reply (Ich habe)' : `Op ${oper}`;
        layers.push({
            layer: 'L3',
            name: 'ARP (Address Resolution Protocol)',
            color: LAYER_COLORS.L3,
            summary: oper === 1 ? `Wer hat ${tpa}? Sag es ${spa}` : `${spa} ist unter ${sha}`,
            offset: l3Offset,
            length: 28,
            fields: [
                { name: 'Hardware / Protokoll', value: 'Ethernet (1) / IPv4 (0x0800)', desc: 'Zuordnung von MAC- zu IPv4-Adressen', offset: l3Offset, length: 4 },
                { name: 'Operation', value: `${oper} (${opLabel})`, desc: '1 = Anfrage (Broadcast), 2 = Antwort (Unicast)', offset: l3Offset + 6, length: 2 },
                { name: 'Sender-MAC (SHA)', value: sha, desc: 'MAC-Adresse des ARP-Absenders', offset: l3Offset + 8, length: 6 },
                { name: 'Sender-IP (SPA)', value: spa, desc: 'IPv4-Adresse des ARP-Absenders', offset: l3Offset + 14, length: 4 },
                { name: 'Ziel-MAC (THA)', value: tha, desc: 'Gesuchte bzw. bekannte Ziel-MAC', offset: l3Offset + 18, length: 6 },
                { name: 'Ziel-IP (TPA)', value: tpa, desc: 'Aufzulösende IPv4-Adresse', offset: l3Offset + 24, length: 4 },
            ],
        });
        return layers;
    }
    if (etherType === 0x0800 && bytes.length >= l3Offset + 20) {
        const verIhl = bytes[l3Offset];
        const ihl = (verIhl & 0x0f) * 4;
        const totalLen = readU16(bytes, l3Offset + 2);
        const ident = readU16(bytes, l3Offset + 4);
        const ttl = bytes[l3Offset + 8];
        const proto = bytes[l3Offset + 9];
        const csum = readU16(bytes, l3Offset + 10);
        const srcIp = formatIpv4Bytes(bytes, l3Offset + 12);
        const dstIp = formatIpv4Bytes(bytes, l3Offset + 16);
        const protoName = proto === 1 ? 'ICMP' : proto === 6 ? 'TCP' : proto === 17 ? 'UDP' : proto === 89 ? 'OSPF' : `Proto ${proto}`;
        layers.push({
            layer: 'L3',
            name: 'IPv4 (Internet Protocol Version 4)',
            color: LAYER_COLORS.L3,
            summary: `${srcIp} → ${dstIp} · TTL ${ttl} · ${protoName}`,
            offset: l3Offset,
            length: ihl,
            fields: [
                { name: 'Version / IHL', value: `v${verIhl >>> 4} · ${ihl} Bytes`, desc: 'IPv4-Headerlänge (Standard: 20 Bytes)', offset: l3Offset, length: 1 },
                { name: 'Gesamtlänge', value: `${totalLen} Bytes`, desc: 'Länge des gesamten IPv4-Pakets inkl. Nutzdaten', offset: l3Offset + 2, length: 2 },
                { name: 'Identification', value: hex16(ident), desc: 'Paket-Kennung für Fragmentierung', offset: l3Offset + 4, length: 2 },
                { name: 'TTL (Time to Live)', value: String(ttl), desc: 'Wird an jedem Router um 1 verringert (Schleifenschutz)', offset: l3Offset + 8, length: 1 },
                { name: 'Protokoll', value: `${proto} (${protoName})`, desc: 'Gekapseltes Layer-4-Protokoll', offset: l3Offset + 9, length: 1 },
                { name: 'Header-Prüfsumme', value: hex16(csum), desc: 'RFC 1071 Prüfsumme über den 20-Byte-IPv4-Header', offset: l3Offset + 10, length: 2 },
                { name: 'Quell-IP', value: srcIp, desc: 'Logische Absenderadresse', offset: l3Offset + 12, length: 4 },
                { name: 'Ziel-IP', value: dstIp, desc: 'Logische Zieladresse für das Routing', offset: l3Offset + 16, length: 4 },
            ],
        });
        const l4Offset = l3Offset + ihl;
        const l4Len = Math.min(bytes.length - l4Offset, Math.max(0, totalLen - ihl));
        decodeL4AndL7(bytes, proto, l4Offset, l4Len, layers);
        return layers;
    }
    if (etherType === 0x86dd && bytes.length >= l3Offset + 40) {
        const payloadLen = readU16(bytes, l3Offset + 4);
        const nextHeader = bytes[l3Offset + 6];
        const hopLimit = bytes[l3Offset + 7];
        const srcIp = formatIpv6Bytes(bytes, l3Offset + 8);
        const dstIp = formatIpv6Bytes(bytes, l3Offset + 24);
        const nhName = nextHeader === 58 ? 'ICMPv6' : nextHeader === 6 ? 'TCP' : nextHeader === 17 ? 'UDP' : `NH ${nextHeader}`;
        layers.push({
            layer: 'L3',
            name: 'IPv6 (Internet Protocol Version 6)',
            color: LAYER_COLORS.L3,
            summary: `${srcIp} → ${dstIp} · Hop Limit ${hopLimit} · ${nhName}`,
            offset: l3Offset,
            length: 40,
            fields: [
                { name: 'Version', value: '6 (40 Bytes fester Header)', desc: 'IPv6 nutzt immer einen 40-Byte-Basisheader', offset: l3Offset, length: 4 },
                { name: 'Payload-Länge', value: `${payloadLen} Bytes`, desc: 'Länge der Nutzdaten nach dem IPv6-Header', offset: l3Offset + 4, length: 2 },
                { name: 'Next Header', value: `${nextHeader} (${nhName})`, desc: 'Nachfolgendes Protokoll (z. B. 58 = ICMPv6)', offset: l3Offset + 6, length: 1 },
                { name: 'Hop Limit', value: String(hopLimit), desc: 'Entspricht TTL in IPv4 (Schleifenschutz)', offset: l3Offset + 7, length: 1 },
                { name: 'Quell-IPv6', value: srcIp, desc: '128-Bit-Absenderadresse', offset: l3Offset + 8, length: 16 },
                { name: 'Ziel-IPv6', value: dstIp, desc: '128-Bit-Zieladresse', offset: l3Offset + 24, length: 16 },
            ],
        });
        const l4Offset = l3Offset + 40;
        const l4Len = Math.min(bytes.length - l4Offset, payloadLen);
        decodeL4AndL7(bytes, nextHeader, l4Offset, l4Len, layers);
    }
    return layers;
}
/**
 * Encodes captured raw Ethernet II frames into a standard libpcap v2.4 little-endian file
 * (Magic 0xa1b2c3d4, LinkType 1 = LINKTYPE_ETHERNET) directly readable by Wireshark & tcpdump.
 */
export function encodePcapFile(frames) {
    let totalSize = 24;
    for (const f of frames) {
        totalSize += 16 + f.bytes.length;
    }
    const buffer = new ArrayBuffer(totalSize);
    const view = new DataView(buffer);
    const out = new Uint8Array(buffer);
    // Global Header (24 bytes, little-endian)
    view.setUint32(0, 0xa1b2c3d4, true); // magic_number
    view.setUint16(4, 2, true); // version_major
    view.setUint16(6, 4, true); // version_minor
    view.setInt32(8, 0, true); // thiszone
    view.setUint32(12, 0, true); // sigfigs
    view.setUint32(16, 65535, true); // snaplen
    view.setUint32(20, 1, true); // network = LINKTYPE_ETHERNET
    let offset = 24;
    for (const frame of frames) {
        const safeMs = Math.max(0, frame.timeMs);
        const tsSec = Math.floor(safeMs / 1000);
        const tsUsec = Math.round((safeMs - tsSec * 1000) * 1000);
        const len = frame.bytes.length;
        view.setUint32(offset, tsSec >>> 0, true);
        view.setUint32(offset + 4, tsUsec >>> 0, true);
        view.setUint32(offset + 8, len >>> 0, true); // incl_len
        view.setUint32(offset + 12, len >>> 0, true); // orig_len
        out.set(frame.bytes, offset + 16);
        offset += 16 + len;
    }
    return out;
}
