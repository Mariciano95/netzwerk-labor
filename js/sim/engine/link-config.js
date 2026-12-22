const fixedSpeed = (i) => (typeof i?.ext?.speed === 'number' ? i.ext.speed : undefined);
const fixedDuplex = (i) => {
    const d = i?.ext?.duplex;
    return d === 'full' || d === 'half' ? d : undefined;
};
export function negotiateLink(a, b, linkMbps = 1000) {
    const sa = fixedSpeed(a);
    const sb = fixedSpeed(b);
    const speedMbps = Math.min(linkMbps, sa ?? Infinity, sb ?? Infinity);
    // An automatic end next to a fixed one can sense the speed but not the duplex:
    // at 10/100 Mbit/s it falls back to half duplex.
    const effective = (own, other) => fixedDuplex(own) ?? (fixedDuplex(other) && speedMbps <= 100 ? 'half' : 'full');
    return {
        up: sa === undefined || sb === undefined || sa === sb,
        speedMbps,
        duplexA: effective(a, b),
        duplexB: effective(b, a),
    };
}
