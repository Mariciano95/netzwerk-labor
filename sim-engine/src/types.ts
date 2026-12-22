export type DeviceType =
  | 'pc'
  | 'server'
  | 'switch'
  | 'l3switch'
  | 'router'
  | 'firewall'
  | 'ap'
  | 'hub'
  | 'cloud';

export type CliDialectId = 'standard' | 'classic-cli';

export type SwitchportMode = 'access' | 'trunk';
export type ChannelMode = 'active' | 'passive' | 'on';

// M4 Physical Port Media, Cable Types, Link Faults & Rack Metadata
export type PortMedia =
  | 'rj45-100m'
  | 'rj45-1g'
  | 'sfp-1g'
  | 'sfp-10g'
  | 'console'
  | 'serial-wan'
  | 'wifi';

export type CableType =
  | 'straight'
  | 'crossover'
  | 'fiber-sm'
  | 'fiber-mm'
  | 'console'
  | 'serial';

export interface LinkFaults {
  latencyMs?: number;
  jitterMs?: number;
  lossPct?: number;
  bandwidthMbps?: number;
  mtu?: number;
  cableCut?: boolean;
}

export interface RackPlacement {
  rackId: string;
  u: number;
  heightU: number;
}

export interface CableCompatibilityResult {
  ok: boolean;
  resolvedCable?: CableType;
  warning?: string;
  error?: string;
}

export interface ConsoleTargetInfo {
  targetDeviceId: string;
  targetName: string;
  linkId: string;
}

export interface DecodedField {
  name: string;
  value: string;
  desc: string;
  offset?: number;
  length?: number;
}

export interface DecodedLayer {
  layer: 'L2' | 'L3' | 'L4' | 'L7';
  name: string;
  color: string;
  summary: string;
  offset: number;
  length: number;
  fields: DecodedField[];
}

export interface CapturedPacketEntry {
  id: string;
  timeMs: number;
  linkId: string;
  fromDeviceId: string;
  toDeviceId: string;
  protocol: string;
  label: string;
  sizeBytes: number;
  vlanId?: number;
  dropped: boolean;
  summary: PacketSummary;
}

export interface PacketHopRecord {
  seq: number;
  timeMs: number;
  deviceId: string;
  deviceName: string;
  action: string;
  protocol: string;
  summary: string;
  reason: string;
}

export interface PacketDetail {
  id: string;
  timeMs: number;
  sizeBytes: number;
  summary: PacketSummary;
  bytes: Uint8Array;
  hex: string[];
  layers: DecodedLayer[];
  hops: PacketHopRecord[];
}

export interface SnapshotSummary {
  id: string;
  label: string;
  timeMs: number;
  eventCount: number;
  auto?: boolean;
}

export interface TimelineInfo {
  minMs: number;
  maxMs: number;
  currentMs: number;
  checkpoints: Array<{
    id: string;
    timeMs: number;
    label: string;
    eventCount: number;
  }>;
}

export type SubnetInfo =
  | {
      ok: true;
      ip: string;
      prefix: number;
      mask: string;
      wildcard: string;
      network: string;
      broadcast: string;
      firstHost: string;
      lastHost: string;
      totalAddresses: number;
      usableHosts: number;
      ipClass: string;
      isPrivate: boolean;
      /** Address range in words, e.g. "Privat (RFC 1918)", "Loopback", "CGNAT (RFC 6598)", "Öffentlich". */
      scope: string;
      /** /31 and /32 have no broadcast address (RFC 3021). */
      hasBroadcast: boolean;
      binaryIp: string;
      binaryMask: string;
      subnets?: Array<{ cidr: string; network: string; broadcast: string; range: string }>;
    }
  | { ok: false; error: string };

export interface RouteEntry {
  dst: string;
  mask: string;
  prefix?: number;
  nextHop?: string;
  iface?: string;
  ifaceId?: string;
  ifaceName?: string;
  type?: RouteSource;
  source?: RouteSource;
  ad?: number;
  metric?: number;
}

export interface RouteDiffChange {
  before: RouteEntry;
  after: RouteEntry;
  changes: string[];
}

export interface RouteDiffResult {
  added: RouteEntry[];
  removed: RouteEntry[];
  changed: RouteDiffChange[];
  unchanged: RouteEntry[];
}

export interface FailureDiagnosis {
  id: string;
  severity: 'error' | 'warn';
  category: string;
  title: string;
  deviceId?: string;
  linkId?: string;
  packetId?: string;
  explanation: string;
  suggestions: string[];
}

export interface VlanSpec {
  id: number;
  name: string;
}

export interface OspfNetworkSpec {
  network: string;
  mask: string;
  area: number;
}

export interface OspfConfig {
  enabled: boolean;
  routerId?: string;
  networks: OspfNetworkSpec[];
}

export interface OspfNeighbor {
  routerId: string;
  ip: string;
  iface: string;
  area: number;
  state: 'FULL';
  cost: number;
}

export interface DhcpPoolSpec {
  name: string;
  network: string;
  mask: string;
  rangeStart: string;
  rangeEnd: string;
  gateway?: string;
  dns?: string;
  leaseTimeSec?: number;
}

export interface DhcpLease {
  ip: string;
  mask: string;
  mac: string;
  hostname: string;
  pool: string;
  gateway?: string;
  dns?: string;
  leasedAtMs: number;
  expiresAtMs: number;
}

export type DnsRecordType = 'A' | 'AAAA' | 'CNAME';

export interface DnsRecordSpec {
  name: string;
  type: DnsRecordType;
  value: string;
  ttl?: number;
}

export interface NatConfig {
  enabled: boolean;
  insideIfaces: string[];
  outsideIface?: string;
  mode: 'pat';
}

export interface NatTranslation {
  protocol: 'ICMP' | 'TCP' | 'UDP';
  insideLocal: string;
  insideLocalPort: number;
  insideGlobal: string;
  insideGlobalPort: number;
  outsideIp: string;
  outsidePort: number;
  createdAtMs: number;
  lastUsedMs?: number;
}

export type AclAction = 'permit' | 'deny';
export type AclProtocol = 'any' | 'ip' | 'icmp' | 'tcp' | 'udp' | 'ipv6';

export interface AclRuleSpec {
  action: AclAction;
  protocol: AclProtocol;
  src: string;
  dst: string;
  dstPort?: number;
}

export interface AclSpec {
  name: string;
  rules: AclRuleSpec[];
}

export interface AclRuleWithHits extends AclRuleSpec {
  ruleNumber: number;
  hits: number;
}

export interface AclWithHits {
  name: string;
  rules: AclRuleWithHits[];
  implicitDenyHits: number;
  boundInterfaces: Array<{ ifaceId: string; direction: 'in' | 'out' }>;
}

export interface Route6Spec {
  dst: string;
  nextHop?: string;
  iface?: string;
}

export interface ResolvedRoute6 {
  dst: string;
  prefix: number;
  nextHop?: string;
  ifaceId?: string;
  ifaceName?: string;
  type: 'connected' | 'static' | 'slaac' | 'ospf';
  metric: number;
}

export interface Ipv6NeighborEntry {
  ip: string;
  mac: string;
  ifaceId: string;
  ifaceName: string;
  learnedAtMs: number;
  expiresAtMs: number;
  state: 'reachable' | 'stale';
}

export interface Ipv6ConfigPatch {
  ipv6?: string | null;
  slaac?: boolean;
  raPrefix?: string | null;
}

export interface InterfaceSpec {
  id: string;
  name: string;
  mac: string;
  ip?: string;
  mask?: string;
  up: boolean;
  switchportMode?: SwitchportMode;
  accessVlan?: number;
  nativeVlan?: number;
  allowedVlans?: number[] | 'all';
  channelGroup?: number;
  channelMode?: ChannelMode;
  // M3 Layer 3+ optional fields
  parentId?: string;
  vlanId?: number;
  isSvi?: boolean;
  dhcp?: boolean;
  ipv6?: string;
  ipv6LinkLocal?: string;
  slaac?: boolean;
  raPrefix?: string;
  aclIn?: string;
  aclOut?: string;
  // M4 physical port media & speed
  media?: PortMedia;
  speedMbps?: number;
  // Neutral-CLI extensions (description, port security, LLDP, relay, …)
  ext?: InterfaceExtConfig;
}

export interface RouteSpec {
  dst: string;
  mask: string;
  nextHop?: string;
  iface?: string;
  metric?: number;
}

export interface DeviceSpec {
  id: string;
  type: DeviceType;
  name: string;
  x: number;
  y: number;
  interfaces: InterfaceSpec[];
  routes?: RouteSpec[];
  vlans?: VlanSpec[];
  stpEnabled?: boolean;
  stpPriority?: number;
  // M3 Layer 3+ optional fields
  dnsServer?: string;
  ospf?: OspfConfig;
  dhcpPools?: DhcpPoolSpec[];
  dnsRecords?: DnsRecordSpec[];
  nat?: NatConfig;
  acls?: AclSpec[];
  routes6?: Route6Spec[];
  // M4 physical 19-inch rack placement
  rack?: RackPlacement;
  // M5 physical power & PSU metadata
  powered?: boolean;
  powerWatts?: number;
  redundantPsu?: boolean;
  // Neutral-CLI extensions (saved config, management, VRRP, …)
  ext?: DeviceExtConfig;
}

export interface LinkEndpoint {
  deviceId: string;
  ifaceId: string;
}

export interface LinkSpec {
  id: string;
  a: LinkEndpoint;
  b: LinkEndpoint;
  up: boolean;
  speedMbps?: number;
  latencyMs?: number;
  // M4 physical cable type & per-link fault injection
  cableType?: CableType;
  faults?: LinkFaults;
}

export interface TopologySettings {
  dialect?: CliDialectId;
}

export interface TopologyJSON {
  schema: 'netzwerk-labor-topo';
  version: 1;
  name: string;
  devices: DeviceSpec[];
  links: LinkSpec[];
  settings?: TopologySettings;
}

export type PacketProtocol =
  | 'ETH'
  | 'ARP'
  | 'ICMP'
  | 'IPv4'
  | 'STP'
  | 'LACP'
  | '802.1Q'
  | 'OSPF'
  | 'DHCP'
  | 'DNS'
  | 'TCP'
  | 'UDP'
  | 'IPv6'
  | 'ICMPv6'
  | 'NDP'
  | 'NAT'
  | 'ACL';

export interface PacketSummary {
  id: string;
  ethType: 'ARP' | 'IPv4' | 'IPv6';
  protocol: PacketProtocol;
  srcMac: string;
  dstMac: string;
  srcIp?: string;
  dstIp?: string;
  ttl?: number;
  icmpType?: number;
  icmpCode?: number;
  icmpId?: number;
  icmpSeq?: number;
  arpOp?: 'request' | 'reply';
  vlanId?: number;
  tagged?: boolean;
  srcPort?: number;
  dstPort?: number;
  natTranslated?: string;
  label: string;
}

export type DecisionAction =
  | 'forwarded'
  | 'flooded'
  | 'dropped'
  | 'delivered'
  | 'arp-request'
  | 'arp-reply'
  | 'ttl-exceeded'
  | 'unreachable'
  | 'stp-blocked'
  | 'vlan-dropped'
  | 'acl-denied'
  | 'nat-translated'
  | 'dhcp-assigned'
  | 'dns-resolved'
  | 'slaac-configured'
  | 'fault-dropped'
  | 'mtu-dropped';

export type SimEvent =
  | {
      seq: number;
      timeMs: number;
      kind: 'packet:tx';
      linkId: string;
      fromDeviceId: string;
      toDeviceId: string;
      packet: PacketSummary;
      durationMs: number;
    }
  | {
      seq: number;
      timeMs: number;
      kind: 'packet:rx';
      deviceId: string;
      ifaceId: string;
      packet: PacketSummary;
    }
  | {
      seq: number;
      timeMs: number;
      kind: 'decision';
      deviceId: string;
      action: DecisionAction;
      protocol: PacketProtocol;
      summary: string;
      reason: string;
      packet: PacketSummary;
    }
  | {
      seq: number;
      timeMs: number;
      kind: 'cli:output';
      deviceId: string;
      lines: string[];
    }
  | {
      seq: number;
      timeMs: number;
      kind: 'state:change';
      reason: string;
    }
  | {
      seq: number;
      timeMs: number;
      kind: 'stp:converge';
      rootDeviceId: string;
      rootBridgeId: string;
    }
  | {
      seq: number;
      timeMs: number;
      kind: 'ospf:converge';
      routerCount: number;
    };

export interface ArpEntry {
  ip: string;
  mac: string;
  ifaceId: string;
  ifaceName: string;
  learnedAtMs: number;
  expiresAtMs: number;
  state: 'reachable' | 'stale';
}

export interface MacEntry {
  vlan: number;
  mac: string;
  iface: string;
  ifaceId: string;
  ifaceName: string;
  learnedAtMs: number;
  expiresAtMs: number;
}

export interface OpResult {
  ok: boolean;
  error?: string;
}

export interface SwitchportPatch {
  switchportMode?: SwitchportMode;
  accessVlan?: number;
  nativeVlan?: number;
  allowedVlans?: number[] | 'all';
  channelGroup?: number | null;
  channelMode?: ChannelMode;
}

export interface StpConfigPatch {
  enabled?: boolean;
  priority?: number;
}

export type StpPortRole = 'RP' | 'DP' | 'BLK' | 'DIS';
export type StpPortState = 'forwarding' | 'blocking' | 'disabled';

export interface StpPortInfo {
  portId: string;
  role: StpPortRole;
  state: StpPortState;
  cost: number;
  logicalPort: string;
}

export interface StpState {
  enabled: boolean;
  bridgeId: string;
  priority: number;
  isRoot: boolean;
  rootBridgeId: string;
  rootDeviceId: string;
  rootCost: number;
  rootPort?: string;
  ports: Record<string, StpPortInfo>;
}

export type LagStatus = 'up' | 'down' | 'mismatch';

export interface LagGroupInfo {
  group: number;
  name: string;
  mode: ChannelMode;
  members: string[];
  activeMembers: string[];
  status: LagStatus;
  speedMbps: number;
  peerDeviceId?: string;
  /** Up members excluded from the bundle because speed or switchport settings differ. */
  suspendedMembers?: string[];
}

export type RouteSource = 'connected' | 'static' | 'ospf';

export interface ResolvedRoute {
  dst: string;
  mask: string;
  prefix: number;
  nextHop?: string;
  ifaceId?: string;
  ifaceName?: string;
  type: RouteSource;
  source?: RouteSource;
  ad?: number;
  metric: number;
}

export interface DialectInfo {
  id: CliDialectId;
  label: string;
  description: string;
}

export interface CliResult {
  ok: boolean;
  lines: string[];
  prompt: string;
  clear?: boolean;
  async?: boolean;
  dialect: CliDialectId;
}

export interface PingOptions {
  count?: number;
  intervalMs?: number;
  ttl?: number;
  timeoutMs?: number;
}

export interface TracerouteOptions {
  maxHops?: number;
  timeoutMs?: number;
}

export interface ProbeStartResult {
  ok: boolean;
  error?: string;
  sessionId?: string;
}

export interface StarterTopology {
  id: string;
  title: string;
  subtitle: string;
  desc: string;
  topology: TopologyJSON;
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

// M5 Guided FISI Lab Runner Types
export type LabCheckKind =
  | 'ping-ok'
  | 'ping-fail'
  | 'tcp-ok'
  | 'tcp-fail'
  | 'dns-resolves'
  | 'dhcp-bound'
  | 'nat-active'
  | 'ospf-neighbors'
  | 'vlan-config'
  | 'route-exists'
  | 'acl-blocks'
  | 'device-powered'
  | 'link-healthy'
  | 'iface-up'
  | 'console-connected'
  | 'stp-root'
  | 'lag-up'
  | 'ipv6-slaac'
  | 'route6-exists'
  | 'svi-ip'
  | 'port-security'
  | 'ssh-setup';

export type LabDifficulty = 'Einstieg' | 'Mittel' | 'Prüfungsnah';

export type LabTopicId = 'switching' | 'vlan' | 'routing' | 'ipv6' | 'dienste' | 'sicherheit';

export interface LabTopic {
  id: LabTopicId;
  title: string;
  /** Lesson ids that prepare for the labs of this topic. */
  lessons: string[];
}

export interface LabCheckSpec {
  id: string;
  label: string;
  points: number;
  kind: LabCheckKind;
  params: Record<string, unknown>;
}

export interface LabDefinition {
  id: string;
  topic: LabTopicId;
  title: string;
  subtitle: string;
  difficulty: LabDifficulty;
  durationMin: number;
  initialView?: 'logical' | 'rack';
  relatedLessons: string[];
  scenario: string;
  tasks: string[];
  hints: string[];
  maxPoints: number;
  startTopology: TopologyJSON;
  checks: LabCheckSpec[];
}

export interface LabCheckResult {
  id: string;
  label: string;
  points: number;
  passed: boolean;
  detail: string;
}

export interface LabEvaluationResult {
  labId: string;
  passed: boolean;
  score: number;
  maxPoints: number;
  passedCount: number;
  totalCount: number;
  checks: LabCheckResult[];
}

export interface Simulation {
  getTime(): number;
  getPendingCount(): number;
  getTopology(): TopologyJSON;
  loadTopology(topo: TopologyJSON): void;
  addDevice(spec: DeviceSpec): DeviceSpec;
  moveDevice(deviceId: string, x: number, y: number): boolean;
  updateDevice(
    deviceId: string,
    patch: Partial<Pick<DeviceSpec, 'name' | 'x' | 'y' | 'type'>>
  ): DeviceSpec | null;
  removeDevice(deviceId: string): boolean;
  addLink(
    specOrA: LinkSpec | LinkEndpoint | string,
    bOrAIf?: LinkEndpoint | string,
    optsOrBDev?:
      | {
          id?: string;
          up?: boolean;
          speedMbps?: number;
          latencyMs?: number;
          cableType?: CableType | 'auto';
          faults?: LinkFaults;
        }
      | string,
    bIf?: string,
    opts?: {
      id?: string;
      up?: boolean;
      speedMbps?: number;
      latencyMs?: number;
      cableType?: CableType | 'auto';
      faults?: LinkFaults;
    }
  ): LinkSpec | null;
  setLinkUp(linkId: string, up: boolean): boolean;
  removeLink(linkId: string): boolean;
  // M4 Rack Placement, Console Link, Fault Injection, Packet Capture, Timeline & Diagnostics
  setDeviceRack(deviceId: string, rack: RackPlacement | null): OpResult;
  // M5 Device Power & PSU Simulation
  setDevicePower(deviceId: string, powered: boolean): OpResult;
  getConsoleTarget(deviceId: string): ConsoleTargetInfo | null;
  setLinkFaults(linkId: string, faults: LinkFaults): OpResult;
  getCapturedPackets(filter?: { linkId?: string; deviceId?: string }): CapturedPacketEntry[];
  getPacketDetail(packetId: string): PacketDetail | null;
  exportPcap(linkId?: string): Uint8Array;
  createSnapshot(label?: string): SnapshotSummary;
  getSnapshots(): SnapshotSummary[];
  restoreSnapshot(snapshotId: string): OpResult;
  deleteSnapshot(snapshotId: string): void;
  getTimelineInfo(): TimelineInfo;
  rewindToTime(targetMs: number): { ok: boolean; timeMs: number };
  diagnoseFailures(): FailureDiagnosis[];
  configureInterface(
    deviceId: string,
    ifaceId: string,
    patch: Partial<Pick<InterfaceSpec, 'ip' | 'mask' | 'up' | 'mac' | 'name' | 'dhcp'>>
  ): InterfaceSpec | null;
  addRoute(deviceId: string, route: RouteSpec): RouteSpec | null;
  removeRoute(deviceId: string, dst: string, mask?: string): boolean;
  getArpTable(deviceId: string): ArpEntry[];
  getMacTable(deviceId: string): MacEntry[];
  clearMacTable(deviceId: string): void;
  getVlans(deviceId: string): VlanSpec[];
  setVlan(deviceId: string, id: number, name: string): OpResult;
  deleteVlan(deviceId: string, id: number): OpResult;
  configureSwitchport(deviceId: string, ifaceId: string, patch: SwitchportPatch): OpResult;
  setStpConfig(deviceId: string, patch: StpConfigPatch): OpResult;
  getStpState(deviceId: string): StpState | null;
  getLagGroups(deviceId: string): LagGroupInfo[];
  getRoutes(deviceId: string): ResolvedRoute[];
  // M3 Inter-VLAN Routing (ROAS + SVI)
  addSubinterface(deviceId: string, parentId: string, vlanId: number, ip: string, mask: string): OpResult;
  addSvi(deviceId: string, vlanId: number, ip: string, mask: string): OpResult;
  removeLogicalInterface(deviceId: string, ifaceId: string): OpResult;
  // M3 OSPF
  configureOspf(deviceId: string, config: OspfConfig | null): OpResult;
  getOspfNeighbors(deviceId: string): OspfNeighbor[];
  // M3 DHCP
  setDhcpPool(deviceId: string, pool: DhcpPoolSpec): OpResult;
  removeDhcpPool(deviceId: string, name: string): OpResult;
  getDhcpLeases(deviceId: string): DhcpLease[];
  requestDhcp(deviceId: string, ifaceId?: string): ProbeStartResult;
  // M3 DNS
  setDnsServer(deviceId: string, dnsIp: string | null): OpResult;
  setDnsRecord(deviceId: string, record: DnsRecordSpec): OpResult;
  removeDnsRecord(deviceId: string, name: string, type?: DnsRecordType): OpResult;
  dnsLookup(fromDeviceId: string, hostname: string, type?: DnsRecordType): ProbeStartResult;
  // M3 NAT / PAT
  configureNat(deviceId: string, config: NatConfig | null): OpResult;
  getNatTranslations(deviceId: string): NatTranslation[];
  // M3 ACL / Firewall
  setAcl(deviceId: string, name: string, rules: AclRuleSpec[]): OpResult;
  removeAcl(deviceId: string, name: string): OpResult;
  bindAcl(deviceId: string, ifaceId: string, direction: 'in' | 'out', aclName: string | null): OpResult;
  getAclsWithHits(deviceId: string): AclWithHits[];
  // M3 IPv6
  configureIpv6(deviceId: string, ifaceId: string, patch: Ipv6ConfigPatch): OpResult;
  addRoute6(deviceId: string, route: Route6Spec): OpResult;
  removeRoute6(deviceId: string, indexOrDst: number | string): OpResult;
  getIpv6Routes(deviceId: string): ResolvedRoute6[];
  getIpv6Neighbors(deviceId: string): Ipv6NeighborEntry[];
  triggerSlaac(deviceId: string, ifaceId?: string): ProbeStartResult;
  // M3 TCP/HTTP Probe
  testTcp(fromDeviceId: string, targetHostOrIp: string, port: number): ProbeStartResult;
  // Runtime & CLI
  getEventLog(): SimEvent[];
  clearEventLog(): void;
  on(listener: (event: SimEvent) => void): () => void;
  step(): SimEvent[];
  stepUntilMs(targetMs: number, maxEvents?: number): SimEvent[];
  tick(deltaMs: number): SimEvent[];
  runToIdle(maxSteps?: number): SimEvent[];
  resetRuntime(): void;
  ping(fromDeviceId: string, dstIp: string, opts?: PingOptions): ProbeStartResult;
  traceroute(fromDeviceId: string, dstIp: string, opts?: TracerouteOptions): ProbeStartResult;
  execCli(deviceId: string, command: string, dialect?: CliDialectId): CliResult;
  getCliPrompt(deviceId: string, dialect?: CliDialectId): string;
  getCliCompletions(deviceId: string, partial: string, dialect?: CliDialectId): string[];
  getDialects(): DialectInfo[];
}

/* ---------------- Neutral-CLI extensions ---------------- */

export type PortSecurityViolation = 'shutdown' | 'restrict' | 'protect';

export interface PortSecurityConfig {
  enabled: boolean;
  max: number;
  sticky: boolean;
  violation: PortSecurityViolation;
  /** Secure MAC addresses (sticky ones survive a reload). */
  macs: string[];
  violations?: number;
}

export interface InterfaceExtConfig {
  description?: string;
  /** Configured speed: 'auto' or a fixed value in Mbit/s. */
  speed?: 'auto' | number;
  duplex?: 'auto' | 'full' | 'half';
  stpEdge?: boolean;
  bpduGuard?: boolean;
  /** Port locked by a protection feature until "set interface … up". */
  blocked?: 'bpdu-guard' | 'port-security';
  portSecurity?: PortSecurityConfig;
  lldpTx?: boolean;
  lldpRx?: boolean;
  dhcpRelay?: string;
  ospfPassive?: boolean;
  dhcpSnoopingTrust?: boolean;
  dhcpSnoopingRate?: number;
  arpInspectionTrust?: boolean;
  arpInspectionRate?: number;
}

export interface VrrpGroupConfig {
  group: number;
  iface: string;
  vip: string;
  priority: number;
  preempt: boolean;
}

export interface VrrpGroupStatus extends VrrpGroupConfig {
  state: 'master' | 'backup' | 'init';
  masterDeviceId?: string;
  masterName?: string;
  masterIp?: string;
  virtualMac: string;
}

export interface LldpNeighbor {
  localIface: string;
  neighborName: string;
  neighborPort: string;
  capabilities: string;
  ttlSec: number;
  managementIp?: string;
}

/** One entry of the local syslog buffer (severity 0 to 7). */
export interface DeviceLogEntry {
  timeMs: number;
  level: number;
  facility: string;
  text: string;
}

export interface SnoopBinding {
  mac: string;
  ip: string;
  vlan: number;
  ifaceId: string;
  expiresAtMs: number;
}

export interface NtpSource {
  ip: string;
  reachable: boolean;
  /** Stratum of the server; undefined = no usable time there. */
  stratum?: number;
}

export interface PortErrorCounters {
  crc: number;
  lateCollisions: number;
}

export interface DeviceExtConfig {
  savedConfig?: string[];
  /** Device as it was at the last "save config": loaded again after a power cycle. */
  startup?: DeviceSpec;
  domain?: string;
  users?: Array<{ name: string; hash: string }>;
  sshKeyBits?: number;
  sshVersion?: number;
  management?: {
    telnet: boolean;
    /** undefined = simulator default: SSH answers without an explicit setup. */
    ssh?: boolean;
    https?: boolean;
    loginLocal: boolean;
    idleTimeoutMin?: number;
    allow?: string[];
  };
  syslog?: {
    servers: Array<{ ip: string; level: number }>;
    bufferSize?: number;
    bufferLevel?: number;
    consoleLevel?: number;
    timestamp?: string;
  };
  ntpServers?: string[];
  lldpEnabled?: boolean;
  lagHash?: string;
  ospfRefBwMbps?: number;
  timezone?: string;
  vrrp?: VrrpGroupConfig[];
  ipv6Forwarding?: boolean;
  natStatic?: Array<{ inside: string; outside: string }>;
  /** Source networks for PAT (masquerade); empty = every inside host. */
  natSources?: string[];
  dhcpExcluded?: string[];
  dhcpSnooping?: { enabled: boolean; vlans: number[] };
  arpInspection?: { vlans: number[]; static: Array<{ ip: string; mac: string; vlan?: number }> };
}
