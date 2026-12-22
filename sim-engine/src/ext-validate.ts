/* ==========================================================================
 * Runtime validation for DeviceSpec.ext and InterfaceSpec.ext.
 *
 * Imported files are untrusted. The engine reads these fields without further
 * checks, so a wrong shape has to be rejected before the topology is loaded.
 * ========================================================================== */

import { isValidIpv4, isValidMac, parseCidr } from './ip.js';

type Check = (v: unknown) => boolean;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const str: Check = (v) => typeof v === 'string';
const bool: Check = (v) => typeof v === 'boolean';
const ip: Check = (v) => typeof v === 'string' && isValidIpv4(v);
const mac: Check = (v) => typeof v === 'string' && isValidMac(v);
const cidr: Check = (v) => typeof v === 'string' && parseCidr(v) !== null;
const int = (min: number, max: number): Check => (v) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;
const oneOf = (...allowed: unknown[]): Check => (v) => allowed.includes(v);
const list = (item: Check): Check => (v) => Array.isArray(v) && v.every(item);
const opt = (c: Check): Check => (v) => v === undefined || c(v);
const shape = (fields: Record<string, Check>): Check => (v) => isRecord(v) && Object.entries(fields).every(([k, c]) => c(v[k]));

const count = int(0, Number.MAX_SAFE_INTEGER);
const vlan = int(1, 4094);
const level = int(0, 7);

const INTERFACE_FIELDS: Record<string, Check> = {
  description: str,
  speed: (v) => v === 'auto' || int(1, 1_000_000)(v),
  duplex: oneOf('auto', 'full', 'half'),
  stpEdge: bool,
  bpduGuard: bool,
  blocked: oneOf('bpdu-guard', 'port-security'),
  portSecurity: shape({
    enabled: bool,
    max: int(1, 64),
    sticky: bool,
    violation: oneOf('shutdown', 'restrict', 'protect'),
    macs: list(mac),
    violations: opt(count),
  }),
  lldpTx: bool,
  lldpRx: bool,
  dhcpRelay: ip,
  ospfPassive: bool,
  dhcpSnoopingTrust: bool,
  dhcpSnoopingRate: count,
  arpInspectionTrust: bool,
  arpInspectionRate: count,
};

const DEVICE_FIELDS: Record<string, Check> = {
  savedConfig: list(str),
  // Checked in full by the topology validation when the device boots with it
  startup: isRecord,
  domain: str,
  users: list(shape({ name: str, hash: str })),
  sshKeyBits: count,
  sshVersion: count,
  management: shape({ telnet: bool, ssh: opt(bool), https: opt(bool), loginLocal: bool, idleTimeoutMin: opt(count), allow: opt(list(cidr)) }),
  syslog: shape({
    servers: list(shape({ ip, level })),
    bufferSize: opt(count),
    bufferLevel: opt(level),
    consoleLevel: opt(level),
    timestamp: opt(str),
  }),
  ntpServers: list(str),
  lldpEnabled: bool,
  lagHash: str,
  ospfRefBwMbps: int(1, Number.MAX_SAFE_INTEGER),
  timezone: str,
  vrrp: list(shape({ group: int(1, 255), iface: str, vip: ip, priority: int(1, 254), preempt: bool })),
  ipv6Forwarding: bool,
  natStatic: list(shape({ inside: ip, outside: ip })),
  natSources: list(cidr),
  dhcpExcluded: list(ip),
  dhcpSnooping: shape({ enabled: bool, vlans: list(vlan) }),
  arpInspection: shape({ vlans: list(vlan), static: list(shape({ ip, mac, vlan: opt(vlan) })) }),
};

/** Name of the first invalid field, or null. Unknown fields are ignored: the engine never reads them. */
function firstInvalid(ext: unknown, fields: Record<string, Check>): string | null {
  if (ext === undefined) return null;
  if (!isRecord(ext)) return 'ext';
  for (const [key, check] of Object.entries(fields)) {
    if (ext[key] !== undefined && !check(ext[key])) return key;
  }
  return null;
}

export const invalidDeviceExt = (ext: unknown): string | null => firstInvalid(ext, DEVICE_FIELDS);
export const invalidInterfaceExt = (ext: unknown): string | null => firstInvalid(ext, INTERFACE_FIELDS);
