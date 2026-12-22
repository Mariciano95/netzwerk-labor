/* Speed and duplex negotiation of one cable: what "set interface … speed|duplex" really does. */
import type { InterfaceSpec } from './types.js';

export type Duplex = 'full' | 'half';

export interface NegotiatedLink {
  /** false = both ends are fixed to different speeds: no link. */
  up: boolean;
  speedMbps: number;
  duplexA: Duplex;
  duplexB: Duplex;
}

const fixedSpeed = (i?: InterfaceSpec): number | undefined => (typeof i?.ext?.speed === 'number' ? i.ext.speed : undefined);
const fixedDuplex = (i?: InterfaceSpec): Duplex | undefined => {
  const d = i?.ext?.duplex;
  return d === 'full' || d === 'half' ? d : undefined;
};

export function negotiateLink(a: InterfaceSpec | undefined, b: InterfaceSpec | undefined, linkMbps = 1000): NegotiatedLink {
  const sa = fixedSpeed(a);
  const sb = fixedSpeed(b);
  const speedMbps = Math.min(linkMbps, sa ?? Infinity, sb ?? Infinity);
  // An automatic end next to a fixed one can sense the speed but not the duplex:
  // at 10/100 Mbit/s it falls back to half duplex.
  const effective = (own?: InterfaceSpec, other?: InterfaceSpec): Duplex =>
    fixedDuplex(own) ?? (fixedDuplex(other) && speedMbps <= 100 ? 'half' : 'full');
  return {
    up: sa === undefined || sb === undefined || sa === sb,
    speedMbps,
    duplexA: effective(a, b),
    duplexB: effective(b, a),
  };
}
