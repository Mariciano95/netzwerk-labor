export const BROADCAST_MAC = 'ff:ff:ff:ff:ff:ff';

export function isValidIpv4(ip: string): boolean {
  if (typeof ip !== 'string') return false;
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return false;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    if (part.length > 1 && part.startsWith('0')) return false;
    const n = Number(part);
    if (n < 0 || n > 255) return false;
  }
  return true;
}

export function ipToInt(ip: string): number {
  const parts = ip.trim().split('.').map(Number);
  return (
    (((parts[0] & 255) << 24) |
      ((parts[1] & 255) << 16) |
      ((parts[2] & 255) << 8) |
      (parts[3] & 255)) >>>
    0
  );
}

export function intToIp(n: number): string {
  const u = n >>> 0;
  return `${(u >>> 24) & 255}.${(u >>> 16) & 255}.${(u >>> 8) & 255}.${u & 255}`;
}

export function prefixToMaskInt(prefix: number): number {
  if (prefix <= 0) return 0;
  if (prefix >= 32) return 0xffffffff >>> 0;
  return (0xffffffff << (32 - prefix)) >>> 0;
}

export function prefixToMask(prefix: number): string {
  return intToIp(prefixToMaskInt(prefix));
}

export function isValidMask(mask: string): boolean {
  if (!isValidIpv4(mask)) return false;
  const m = ipToInt(mask);
  if (m === 0) return true;
  const inv = (~m) >>> 0;
  return ((inv + 1) & inv) === 0;
}

export function maskToPrefix(mask: string): number {
  if (!isValidMask(mask)) return -1;
  let m = ipToInt(mask);
  let count = 0;
  while (m !== 0) {
    count += m & 1;
    m >>>= 1;
  }
  return count;
}

export function networkAddress(ip: string, mask: string): string {
  return intToIp((ipToInt(ip) & ipToInt(mask)) >>> 0);
}

export function broadcastAddress(ip: string, mask: string): string {
  const m = ipToInt(mask);
  return intToIp(((ipToInt(ip) & m) | (~m >>> 0)) >>> 0);
}

export function isInSubnet(ip: string, netIp: string, mask: string): boolean {
  if (!isValidIpv4(ip) || !isValidIpv4(netIp) || !isValidMask(mask)) return false;
  const m = ipToInt(mask);
  return ((ipToInt(ip) & m) >>> 0) === ((ipToInt(netIp) & m) >>> 0);
}

export function isSameSubnet(ipA: string, maskA: string, ipB: string): boolean {
  return isInSubnet(ipB, ipA, maskA);
}

export function isLoopbackIp(ip: string): boolean {
  if (!isValidIpv4(ip)) return false;
  return ((ipToInt(ip) >>> 24) & 255) === 127;
}

export function isBroadcastIp(ip: string, mask?: string): boolean {
  if (!isValidIpv4(ip)) return false;
  if (ip === '255.255.255.255') return true;
  if (mask && isValidMask(mask)) {
    const prefix = maskToPrefix(mask);
    if (prefix > 0 && prefix < 31) {
      return ip === broadcastAddress(ip, mask);
    }
  }
  return false;
}

export function parseCidr(
  cidr: string
): { ip: string; mask: string; prefix: number; network: string } | null {
  if (typeof cidr !== 'string') return null;
  const trimmed = cidr.trim();
  if (trimmed === 'default') {
    return { ip: '0.0.0.0', mask: '0.0.0.0', prefix: 0, network: '0.0.0.0' };
  }
  const slash = trimmed.indexOf('/');
  if (slash === -1) return null;
  const ip = trimmed.slice(0, slash).trim();
  const prefixStr = trimmed.slice(slash + 1).trim();
  if (!isValidIpv4(ip) || !/^\d{1,2}$/.test(prefixStr)) return null;
  const prefix = Number(prefixStr);
  if (prefix < 0 || prefix > 32) return null;
  const mask = prefixToMask(prefix);
  const network = networkAddress(ip, mask);
  return { ip, mask, prefix, network };
}

export function formatCidr(ip: string, mask: string): string {
  const prefix = maskToPrefix(mask);
  return prefix >= 0 ? `${ip}/${prefix}` : `${ip} ${mask}`;
}

export function isValidMac(mac: string): boolean {
  if (typeof mac !== 'string') return false;
  return /^[0-9a-fA-F]{2}(:[0-9a-fA-F]{2}){5}$/.test(mac.trim());
}

export function normalizeMac(mac: string): string {
  return mac.trim().toLowerCase();
}

export function generateMac(deviceSeed: number, ifaceIndex: number): string {
  const d = Math.max(1, Math.floor(deviceSeed)) & 0xffff;
  const b2 = (d >> 8) & 0xff;
  const b3 = d & 0xff;
  const b4 = 0x10 + ((Math.floor(ifaceIndex) >> 4) & 0x0f);
  const b5 = (ifaceIndex + 1) & 0xff;
  const hex = (v: number): string => v.toString(16).padStart(2, '0');
  return `02:00:${hex(b2)}:${hex(b3)}:${hex(b4)}:${hex(b5)}`;
}

/** First and last assignable host address (network/broadcast excluded, except /31 and /32). */
export function usableHostRange(network: string, mask: string): { first: number; last: number } {
  const prefix = maskToPrefix(mask);
  const net = ipToInt(networkAddress(network, mask));
  const size = 2 ** (32 - prefix);
  if (prefix >= 31) return { first: net, last: net + size - 1 };
  return { first: net + 1, last: net + size - 2 };
}
