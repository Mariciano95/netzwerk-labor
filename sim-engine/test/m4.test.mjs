import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STARTER_TOPOLOGIES,
  computeSubnetInfo,
  createDefaultDeviceSpec,
  createSimulation,
  decodePacketLayers,
  diffRouteTables,
  encodePcapFile,
  encodeWireFrame,
  internetChecksum,
  validateCableCompatibility,
  validateTopologyJSON,
} from '../../js/sim/engine/index.js';

function getStarter(id) {
  const entry = STARTER_TOPOLOGIES.find((t) => t.id === id);
  assert.ok(entry, `Starter topology "${id}" must exist`);
  return entry.topology;
}

test('M4 wire codec, RFC 1071 checksums, OSI layer decoder, and libpcap v2.4 binary export', () => {
  // 1. 802.1Q VLAN-tagged IPv4 ICMP Echo Request
  const taggedIcmp = encodeWireFrame({
    id: 'pkt-10',
    ethType: 'IPv4',
    srcMac: '02:00:00:65:10:01',
    dstMac: '02:00:01:2d:10:01',
    vlanId: 10,
    tagged: true,
    ipv4: {
      srcIp: '10.10.0.10',
      dstIp: '10.20.0.10',
      ttl: 64,
      protocol: 'ICMP',
      icmp: { type: 8, code: 0, id: 1001, seq: 1 },
    },
  });
  // 18B L2 (with 802.1Q) + 20B IPv4 + 8B ICMP + 64B payload = 110 bytes
  assert.equal(taggedIcmp.length, 110);
  // TPID 0x8100 at 12..13, VLAN 10 at 14..15, EtherType 0x0800 at 16..17
  assert.equal((taggedIcmp[12] << 8) | taggedIcmp[13], 0x8100);
  assert.equal(((taggedIcmp[14] << 8) | taggedIcmp[15]) & 0x0fff, 10);
  assert.equal((taggedIcmp[16] << 8) | taggedIcmp[17], 0x0800);
  // RFC 1071 verification: checksum over IPv4 header including checksum field must be 0
  assert.equal(internetChecksum(taggedIcmp, 18, 20), 0, 'IPv4 header checksum must verify to 0');
  // ICMP checksum over ICMP header + payload must verify to 0
  assert.equal(internetChecksum(taggedIcmp, 38, 72), 0, 'ICMP checksum must verify to 0');

  const icmpLayers = decodePacketLayers(taggedIcmp);
  assert.deepEqual(
    icmpLayers.map((l) => l.layer),
    ['L2', 'L3', 'L4']
  );
  assert.equal(icmpLayers[0].offset, 0);
  assert.equal(icmpLayers[0].length, 18);
  assert.equal(icmpLayers[1].offset, 18);
  assert.equal(icmpLayers[1].length, 20);
  assert.equal(icmpLayers[2].offset, 38);
  assert.equal(icmpLayers[2].length, 72);

  // 2. ARP Request (14B + 28B = 42B)
  const arpBytes = encodeWireFrame({
    id: 'pkt-11',
    ethType: 'ARP',
    srcMac: '02:00:00:65:10:01',
    dstMac: 'ff:ff:ff:ff:ff:ff',
    arp: {
      op: 'request',
      senderMac: '02:00:00:65:10:01',
      senderIp: '192.168.1.10',
      targetMac: '00:00:00:00:00:00',
      targetIp: '192.168.1.1',
    },
  });
  assert.equal(arpBytes.length, 42);
  const arpLayers = decodePacketLayers(arpBytes);
  assert.deepEqual(
    arpLayers.map((l) => l.layer),
    ['L2', 'L3']
  );
  assert.ok(arpLayers[1].name.includes('ARP'));

  // 3. DNS Query over UDP/53 -> L2 + L3 + L4 (UDP) + L7 (DNS)
  const dnsBytes = encodeWireFrame({
    id: 'pkt-12',
    ethType: 'IPv4',
    srcMac: '02:00:00:65:10:01',
    dstMac: '02:00:01:f5:10:01',
    ipv4: {
      srcIp: '192.168.10.20',
      dstIp: '8.8.8.8',
      ttl: 64,
      protocol: 'DNS',
      srcPort: 53123,
      dstPort: 53,
      dns: { op: 'query', txId: 0x1234, qname: 'web.schule.local', qtype: 'A' },
    },
  });
  const dnsLayers = decodePacketLayers(dnsBytes);
  assert.deepEqual(
    dnsLayers.map((l) => l.layer),
    ['L2', 'L3', 'L4', 'L7']
  );
  assert.ok(dnsLayers[3].summary.includes('web.schule.local'));

  // 4. DHCP Discover (BOOTP + Magic Cookie 63 82 53 63) -> L2 + L3 + L4 + L7
  const dhcpBytes = encodeWireFrame({
    id: 'pkt-13',
    ethType: 'IPv4',
    srcMac: '02:00:00:65:10:01',
    dstMac: 'ff:ff:ff:ff:ff:ff',
    ipv4: {
      srcIp: '0.0.0.0',
      dstIp: '255.255.255.255',
      ttl: 64,
      protocol: 'DHCP',
      srcPort: 68,
      dstPort: 67,
      dhcp: {
        msgType: 'discover',
        xid: 0xdeadbeef,
        clientMac: '02:00:00:65:10:01',
        clientHostname: 'PC1',
      },
    },
  });
  const dhcpLayers = decodePacketLayers(dhcpBytes);
  assert.deepEqual(
    dhcpLayers.map((l) => l.layer),
    ['L2', 'L3', 'L4', 'L7']
  );
  assert.ok(dhcpLayers[3].summary.includes('Discover'));

  // 5. IPv6 + ICMPv6 NDP NS & OSPF Hello
  const ndpBytes = encodeWireFrame({
    id: 'pkt-14',
    ethType: 'IPv6',
    srcMac: '02:00:00:65:10:01',
    dstMac: '33:33:ff:00:00:01',
    ipv6: {
      srcIp: '2001:db8:1::10',
      dstIp: 'ff02::1:ff00:1',
      hopLimit: 255,
      protocol: 'NDP',
      icmpv6: { type: 'ns', targetIp: '2001:db8:1::1', targetMac: '02:00:00:65:10:01' },
    },
  });
  const ndpLayers = decodePacketLayers(ndpBytes);
  assert.deepEqual(
    ndpLayers.map((l) => l.layer),
    ['L2', 'L3', 'L4']
  );
  assert.ok(ndpLayers[2].summary.includes('Neighbor Solicitation'));

  const ospfBytes = encodeWireFrame({
    id: 'pkt-15',
    ethType: 'IPv4',
    srcMac: '02:00:01:f5:10:01',
    dstMac: '01:00:5e:00:00:05',
    ipv4: {
      srcIp: '10.0.12.1',
      dstIp: '224.0.0.5',
      ttl: 1,
      protocol: 'OSPF',
      ospf: { type: 'hello', routerId: '1.1.1.1', area: 0, neighbors: ['2.2.2.2'] },
    },
  });
  const ospfLayers = decodePacketLayers(ospfBytes);
  assert.ok(ospfLayers[2].name.includes('OSPF'));

  // 6. Standard libpcap v2.4 little-endian file format verification
  const pcap = encodePcapFile([
    { timeMs: 1250, bytes: arpBytes },
    { timeMs: 2500, bytes: taggedIcmp },
  ]);
  const view = new DataView(pcap.buffer, pcap.byteOffset, pcap.byteLength);
  assert.equal(view.getUint32(0, true), 0xa1b2c3d4, 'libpcap little-endian magic');
  assert.equal(view.getUint16(4, true), 2, 'libpcap major version 2');
  assert.equal(view.getUint16(6, true), 4, 'libpcap minor version 4');
  assert.equal(view.getUint32(16, true), 65535, 'snaplen 65535');
  assert.equal(view.getUint32(20, true), 1, 'LINKTYPE_ETHERNET = 1');

  // Record 1 at offset 24
  assert.equal(view.getUint32(24, true), 1, 'rec1 ts_sec');
  assert.equal(view.getUint32(28, true), 250000, 'rec1 ts_usec');
  assert.equal(view.getUint32(32, true), arpBytes.length, 'rec1 incl_len');
  assert.equal(view.getUint32(36, true), arpBytes.length, 'rec1 orig_len');

  // Record 2 at offset 24 + 16 + arpBytes.length
  const rec2Off = 24 + 16 + arpBytes.length;
  assert.equal(view.getUint32(rec2Off, true), 2, 'rec2 ts_sec');
  assert.equal(view.getUint32(rec2Off + 4, true), 500000, 'rec2 ts_usec');
  assert.equal(view.getUint32(rec2Off + 8, true), taggedIcmp.length, 'rec2 incl_len');
  assert.equal(pcap.length, rec2Off + 16 + taggedIcmp.length);
});

test('M4 port/cable media compatibility, speed negotiation, console isolation, and getConsoleTarget', () => {
  const pc1 = createDefaultDeviceSpec('pc', 1, 100, 100);
  const pc2 = createDefaultDeviceSpec('pc', 2, 200, 100);
  const sw1 = createDefaultDeviceSpec('switch', 1, 300, 100);
  const l3sw1 = createDefaultDeviceSpec('l3switch', 1, 400, 100);
  const r1 = createDefaultDeviceSpec('router', 1, 500, 100);
  const r2 = createDefaultDeviceSpec('router', 2, 600, 100);
  const srv1 = createDefaultDeviceSpec('server', 1, 700, 100);
  const hub1 = createDefaultDeviceSpec('hub', 1, 800, 100);
  const ap1 = createDefaultDeviceSpec('ap', 1, 900, 100);

  // Auto-cable resolution rules
  assert.equal(
    validateCableCompatibility('pc', pc1.interfaces[0], 'switch', sw1.interfaces[0], 'auto').resolvedCable,
    'straight'
  );
  assert.equal(
    validateCableCompatibility('pc', pc1.interfaces[0], 'pc', pc2.interfaces[0], 'auto').resolvedCable,
    'crossover'
  );
  assert.equal(
    validateCableCompatibility('router', r1.interfaces[0], 'router', r2.interfaces[0], 'auto').resolvedCable,
    'crossover'
  );
  assert.equal(
    validateCableCompatibility(
      'l3switch',
      l3sw1.interfaces.find((i) => i.id === 'sfp0'),
      'server',
      srv1.interfaces.find((i) => i.id === 'sfp0'),
      'auto'
    ).resolvedCable,
    'fiber-sm'
  );
  assert.equal(
    validateCableCompatibility(
      'router',
      r1.interfaces.find((i) => i.id === 'ser0'),
      'router',
      r2.interfaces.find((i) => i.id === 'ser0'),
      'auto'
    ).resolvedCable,
    'serial'
  );
  assert.equal(
    validateCableCompatibility(
      'pc',
      pc1.interfaces.find((i) => i.id === 'rs232'),
      'router',
      r1.interfaces.find((i) => i.id === 'con0'),
      'auto'
    ).resolvedCable,
    'console'
  );

  // Reject incompatible media/cables with German errors
  const fiberInCopper = validateCableCompatibility('pc', pc1.interfaces[0], 'switch', sw1.interfaces[0], 'fiber-sm');
  assert.equal(fiberInCopper.ok, false);
  assert.ok(fiberInCopper.error.includes('Glasfaser'));

  const copperInFiber = validateCableCompatibility(
    'l3switch',
    l3sw1.interfaces.find((i) => i.id === 'sfp0'),
    'server',
    srv1.interfaces.find((i) => i.id === 'sfp0'),
    'straight'
  );
  assert.equal(copperInFiber.ok, false);
  assert.ok(copperInFiber.error.includes('Kupfer'));

  const ethToConsole = validateCableCompatibility(
    'pc',
    pc1.interfaces[0],
    'router',
    r1.interfaces.find((i) => i.id === 'con0'),
    'auto'
  );
  assert.equal(ethToConsole.ok, false);
  assert.ok(ethToConsole.error.includes('Konsolen'));

  const wifiCable = validateCableCompatibility(
    'ap',
    ap1.interfaces.find((i) => i.id === 'wlan0'),
    'pc',
    pc1.interfaces[0],
    'auto'
  );
  assert.equal(wifiCable.ok, false);

  // Live simulation link speed calculation + console cable behavior
  const sim = createSimulation();
  sim.addDevice(pc1);
  sim.addDevice(hub1);
  sim.addDevice(l3sw1);
  sim.addDevice(srv1);
  sim.addDevice(r1);
  sim.addDevice(r2);

  // 1G PC <-> 100M Hub caps speed to 100 Mbps
  const link100 = sim.addLink(pc1.id, 'eth0', hub1.id, 'eth0', { cableType: 'auto' });
  assert.ok(link100);
  assert.equal(link100.speedMbps, 100);
  assert.equal(link100.cableType, 'straight');

  // 10G SFP+ <-> 10G SFP+ gives 10000 Mbps fiber-mm
  const link10g = sim.addLink(l3sw1.id, 'sfp0', srv1.id, 'sfp0', { cableType: 'fiber-mm' });
  assert.ok(link10g);
  assert.equal(link10g.speedMbps, 10000);
  assert.equal(link10g.cableType, 'fiber-mm');

  // Reject fiber on copper in addLink
  assert.equal(sim.addLink(r1.id, 'eth0', r2.id, 'eth0', { cableType: 'fiber-sm' }), null);

  // Console cable PC1:rs232 <-> R1:con0
  const conLink = sim.addLink(pc1.id, 'rs232', r1.id, 'con0', { cableType: 'console' });
  assert.ok(conLink);
  assert.equal(conLink.cableType, 'console');
  assert.deepEqual(sim.getConsoleTarget(pc1.id), {
    targetDeviceId: r1.id,
    targetName: r1.name,
    linkId: conLink.id,
  });

  // Console cable carries NO L2/L3 packets even if an IP were placed on rs232/con0
  sim.configureInterface(pc1.id, 'rs232', { ip: '192.168.99.2', mask: '255.255.255.0' });
  sim.configureInterface(r1.id, 'con0', { ip: '192.168.99.1', mask: '255.255.255.0' });
  sim.ping(pc1.id, '192.168.99.1', { count: 1 });
  sim.runToIdle();
  assert.equal(sim.getCapturedPackets({ linkId: conLink.id }).length, 0, 'Console link must never transmit L2/L3 frames');

  // Cutting console cable clears getConsoleTarget
  sim.setLinkFaults(conLink.id, { cableCut: true });
  assert.equal(sim.getConsoleTarget(pc1.id), null);
});

test('M4 physical 19-inch rack placement validation and overlap rejection', () => {
  const sim = createSimulation(getStarter('two-subnets'));
  // In two-subnets: r-1 at u=3 (1U), sw-1 at u=8 (1U), sw-2 at u=9 (1U), srv-1 at u=11..12 (2U)

  // Reject placing sw-1 onto r-1's occupied slot (u=3)
  const conflict1 = sim.setDeviceRack('sw-1', { rackId: 'rack-1', u: 3, heightU: 1 });
  assert.equal(conflict1.ok, false);
  assert.ok(conflict1.error.includes('HE-Konflikt'));

  // Reject placing sw-1 overlapping 2U server at u=12
  const conflict2 = sim.setDeviceRack('sw-1', { rackId: 'rack-1', u: 12, heightU: 1 });
  assert.equal(conflict2.ok, false);

  // Valid move to free slot HE 5
  assert.equal(sim.setDeviceRack('sw-1', { rackId: 'rack-1', u: 5, heightU: 1 }).ok, true);
  // Valid move to second rack at HE 3 (no conflict with rack-1)
  assert.equal(sim.setDeviceRack('sw-2', { rackId: 'rack-2', u: 3, heightU: 1 }).ok, true);
  // Remove from rack cleanly
  assert.equal(sim.setDeviceRack('srv-1', null).ok, true);

  const topo = sim.getTopology();
  assert.deepEqual(topo.devices.find((d) => d.id === 'sw-1').rack, { rackId: 'rack-1', u: 5, heightU: 1 });
  assert.deepEqual(topo.devices.find((d) => d.id === 'sw-2').rack, { rackId: 'rack-2', u: 3, heightU: 1 });
  assert.equal(topo.devices.find((d) => d.id === 'srv-1').rack, undefined);
  assert.equal(validateTopologyJSON(topo).ok, true);
});

test('M4 per-link fault injection: cableCut failover, deterministic lossPct, MTU drop, latency/jitter', () => {
  // 1. cableCut triggers immediate STP failover on stp-lag preset
  const stpSim = createSimulation(getStarter('stp-lag'));
  assert.equal(stpSim.getStpState('sw-3').ports.eth1.role, 'BLK');
  assert.equal(stpSim.setLinkFaults('link-3', { cableCut: true }).ok, true);
  assert.equal(stpSim.getStpState('sw-3').ports.eth1.role, 'RP', 'cableCut must trigger STP failover');

  // 2. cableCut triggers OSPF failover on ospf-acl-ipv6 preset
  const ospfSim = createSimulation(getStarter('ospf-acl-ipv6'));
  const routeBefore = ospfSim.getRoutes('r-1').find((r) => r.dst === '10.0.3.0');
  assert.equal(routeBefore?.nextHop, '10.0.13.2');
  assert.equal(ospfSim.setLinkFaults('link-2', { cableCut: true }).ok, true);
  const routeAfter = ospfSim.getRoutes('r-1').find((r) => r.dst === '10.0.3.0');
  assert.equal(routeAfter?.nextHop, '10.0.12.2', 'cableCut must trigger OSPF reconvergence via R2');

  // 3. Atomic validation rejects invalid fault values
  const sim = createSimulation(getStarter('two-subnets'));
  assert.equal(sim.setLinkFaults('link-2', { lossPct: 120 }).ok, false);
  assert.equal(sim.setLinkFaults('link-2', { mtu: 30 }).ok, false);
  assert.equal(sim.setLinkFaults('link-2', { bandwidthMbps: 0 }).ok, false);
  assert.equal(sim.setLinkFaults('link-2', { latencyMs: -5 }).ok, false);

  // 4. Baseline RTT measurement on two-subnets (warm ARP first)
  sim.ping('pc-1', '192.168.2.20', { count: 1 });
  sim.runToIdle();
  sim.clearEventLog();
  sim.ping('pc-1', '192.168.2.20', { count: 1 });
  const baseEvs = sim.runToIdle();
  const baseTx = baseEvs.filter((e) => e.kind === 'packet:tx');
  const baseTotalDuration = baseTx.reduce((s, e) => s + e.durationMs, 0);

  // Inject latencyMs + jitterMs on link-2 -> deterministic higher RTT
  assert.equal(sim.setLinkFaults('link-2', { latencyMs: 80, jitterMs: 10 }).ok, true);
  sim.clearEventLog();
  sim.ping('pc-1', '192.168.2.20', { count: 1 });
  const slowEvs = sim.runToIdle();
  const slowTx = slowEvs.filter((e) => e.kind === 'packet:tx');
  const slowTotalDuration = slowTx.reduce((s, e) => s + e.durationMs, 0);
  assert.ok(slowTotalDuration > baseTotalDuration + 100, `Expected elevated RTT (${slowTotalDuration} > ${baseTotalDuration + 100})`);

  // 5. lossPct: 100 drops all frames deterministically with fault-dropped
  assert.equal(sim.setLinkFaults('link-2', { lossPct: 100 }).ok, true);
  sim.clearEventLog();
  sim.ping('pc-1', '192.168.2.20', { count: 2, intervalMs: 100, timeoutMs: 200 });
  const lossEvs = sim.runToIdle();
  const faultDrops = lossEvs.filter((e) => e.kind === 'decision' && e.action === 'fault-dropped');
  assert.ok(faultDrops.length >= 2, 'lossPct=100 must drop all probes with fault-dropped');
  assert.ok(faultDrops[0].reason.includes('100 %'));

  // 6. MTU applies to the IP packet (92 B), not the Ethernet frame (106 B)
  assert.equal(sim.setLinkFaults('link-2', { mtu: 100 }).ok, true);
  sim.clearEventLog();
  sim.ping('pc-1', '192.168.2.20', { count: 1, timeoutMs: 300 });
  assert.equal(
    sim.runToIdle().filter((e) => e.kind === 'decision' && e.action === 'mtu-dropped').length,
    0,
    'A 92-byte IP packet fits into MTU 100'
  );
  // mtu: 90 drops the 92-byte IP packet with mtu-dropped and emits ICMP Type 3 Code 4
  assert.equal(sim.setLinkFaults('link-2', { mtu: 90 }).ok, true);
  sim.clearEventLog();
  sim.ping('pc-1', '192.168.2.20', { count: 1, timeoutMs: 300 });
  const mtuEvs = sim.runToIdle();
  const mtuDrops = mtuEvs.filter((e) => e.kind === 'decision' && e.action === 'mtu-dropped');
  assert.ok(mtuDrops.length >= 1, 'MTU 90 must drop the 92-byte IP packet');
  assert.ok(mtuDrops[0].reason.includes('überschreitet Link-MTU (90 B)'));

  // Verify captured packets & PCAP export work for real simulation traffic
  const captured = sim.getCapturedPackets();
  assert.ok(captured.length > 0);
  const detail = sim.getPacketDetail(captured[0].id);
  assert.ok(detail && detail.layers.length >= 2 && detail.hex.length === detail.sizeBytes);
  const pcapBytes = sim.exportPcap('link-1');
  assert.ok(pcapBytes.length > 24);
});

test('M4 snapshots, timeline checkpoints, and deterministic rewindToTime', () => {
  const sim = createSimulation(getStarter('two-subnets'));
  const snap0 = sim.createSnapshot('Vor dem Ping');
  assert.equal(snap0.timeMs, 0);
  assert.equal(sim.getArpTable('pc-1').length, 0);

  // Run ping -> advances clock, populates ARP & MAC tables, logs events & captured packets
  sim.ping('pc-1', '192.168.2.20', { count: 2, intervalMs: 150 });
  sim.runToIdle();
  const timeAfterPing = sim.getTime();
  const arpCountAfterPing = sim.getArpTable('pc-1').length;
  const eventCountAfterPing = sim.getEventLog().length;
  assert.ok(timeAfterPing > 100);
  assert.ok(arpCountAfterPing > 0);
  assert.ok(eventCountAfterPing > 5);

  // Mutate topology after ping
  sim.setLinkUp('link-2', false);
  const snapAfter = sim.createSnapshot('Nach Link-Down');
  assert.equal(sim.getSnapshots().length, 2);

  // Restore snap0 -> exact prior clock, ARP table, link state, and event log
  assert.equal(sim.restoreSnapshot(snap0.id).ok, true);
  assert.equal(sim.getTime(), 0);
  assert.equal(sim.getArpTable('pc-1').length, 0);
  assert.equal(sim.getEventLog().length, snap0.eventCount);
  assert.equal(sim.getTopology().links.find((l) => l.id === 'link-2').up, true);

  // Restore snapAfter -> back to mutated post-ping state
  assert.equal(sim.restoreSnapshot(snapAfter.id).ok, true);
  assert.equal(sim.getTime(), timeAfterPing);
  assert.equal(sim.getTopology().links.find((l) => l.id === 'link-2').up, false);

  // Rewind to t=0 via timeline checkpoints
  const tl = sim.getTimelineInfo();
  assert.ok(tl.checkpoints.length >= 2);
  const rew = sim.rewindToTime(0);
  assert.equal(rew.ok, true);
  assert.equal(rew.timeMs, 0);
  assert.equal(sim.getTime(), 0);

  // Delete snapshot cleanly
  sim.deleteSnapshot(snapAfter.id);
  assert.equal(sim.getSnapshots().length, 1);

  // Regression: rewind -> branch (mutate) -> re-run must prune stale future auto-checkpoints
  const branchSim = createSimulation(getStarter('two-subnets'));
  branchSim.ping('pc-1', '192.168.2.20', { count: 4, intervalMs: 300 });
  branchSim.runToIdle();
  const longRunTime = branchSim.getTime();
  assert.ok(longRunTime >= 900);

  // Rewind to t=0, cut link-2, run shorter 1-probe ping
  assert.equal(branchSim.rewindToTime(0).timeMs, 0);
  branchSim.setLinkFaults('link-2', { cableCut: true });
  branchSim.ping('pc-1', '192.168.2.20', { count: 1, timeoutMs: 250 });
  branchSim.runToIdle();
  const branchedTime = branchSim.getTime();
  assert.ok(branchedTime < longRunTime);

  const tlAfterBranch = branchSim.getTimelineInfo();
  const autoTimes = tlAfterBranch.checkpoints.map((c) => c.timeMs);
  assert.equal(tlAfterBranch.maxMs, branchedTime, 'Stale future checkpoints beyond branchedTime must be pruned');
  for (let i = 1; i < autoTimes.length; i++) {
    assert.ok(autoTimes[i] > autoTimes[i - 1], `Auto-checkpoint timestamps must be strictly monotonic: ${JSON.stringify(autoTimes)}`);
  }
  // Rewinding backward from branchedTime steps cleanly back to t=0
  const prevTime = autoTimes[autoTimes.length - 2] ?? 0;
  const rewStep = branchSim.rewindToTime(prevTime);
  assert.equal(rewStep.ok, true);
  assert.ok(rewStep.timeMs < branchedTime);
  assert.equal(branchSim.rewindToTime(0).timeMs, 0);
});

test('M4 troubleshooting helpers: computeSubnetInfo, diffRouteTables, and diagnoseFailures', () => {
  // 1. Subnet Calculator
  const s24 = computeSubnetInfo('192.168.10.42/24');
  assert.equal(s24.ok, true);
  assert.equal(s24.network, '192.168.10.0');
  assert.equal(s24.broadcast, '192.168.10.255');
  assert.equal(s24.mask, '255.255.255.0');
  assert.equal(s24.wildcard, '0.0.0.255');
  assert.equal(s24.firstHost, '192.168.10.1');
  assert.equal(s24.lastHost, '192.168.10.254');
  assert.equal(s24.usableHosts, 254);
  assert.equal(s24.ipClass, 'C');
  assert.equal(s24.isPrivate, true);
  assert.equal(s24.binaryMask, '11111111.11111111.11111111.00000000');
  assert.equal(s24.subnets.length, 4);

  const s31 = computeSubnetInfo('10.0.0.0', '255.255.255.254');
  assert.equal(s31.ok, true);
  assert.equal(s31.usableHosts, 2);

  const s32 = computeSubnetInfo('8.8.8.8/32');
  assert.equal(s32.ok, true);
  assert.equal(s32.usableHosts, 1);
  assert.equal(s32.isPrivate, false);

  assert.equal(computeSubnetInfo('999.1.1.1/24').ok, false);

  // 2. Route Table Diff
  const before = [
    { dst: '10.0.1.0', mask: '255.255.255.0', ifaceName: 'eth0', type: 'connected', metric: 0 },
    { dst: '10.0.3.0', mask: '255.255.255.0', nextHop: '10.0.13.2', ifaceName: 'eth1', type: 'ospf', metric: 2 },
    { dst: '192.168.99.0', mask: '255.255.255.0', nextHop: '10.0.12.2', ifaceName: 'eth2', type: 'static', metric: 1 },
  ];
  const after = [
    { dst: '10.0.1.0', mask: '255.255.255.0', ifaceName: 'eth0', type: 'connected', metric: 0 },
    { dst: '10.0.3.0', mask: '255.255.255.0', nextHop: '10.0.12.2', ifaceName: 'eth2', type: 'ospf', metric: 21 },
    { dst: '172.16.0.0', mask: '255.255.0.0', nextHop: '10.0.12.2', ifaceName: 'eth2', type: 'static', metric: 1 },
  ];
  const diff = diffRouteTables(before, after);
  assert.equal(diff.unchanged.length, 1);
  assert.equal(diff.added.length, 1);
  assert.equal(diff.added[0].dst, '172.16.0.0');
  assert.equal(diff.removed.length, 1);
  assert.equal(diff.removed[0].dst, '192.168.99.0');
  assert.equal(diff.changed.length, 1);
  assert.equal(diff.changed[0].after.nextHop, '10.0.12.2');
  assert.ok(diff.changed[0].changes.length >= 2);

  // 3. Failure Diagnosis on ACL deny + missing route + MTU drop
  const aclSim = createSimulation(getStarter('ospf-acl-ipv6'));
  // ICMP to 10.0.3.20 is denied by WEB-ONLY ACL on R3
  aclSim.ping('pc-1', '10.0.3.20', { count: 1, timeoutMs: 300 });
  aclSim.runToIdle();
  // Missing route on PC1 after removing default route
  aclSim.removeRoute('pc-1', '0.0.0.0', '0.0.0.0');
  aclSim.ping('pc-1', '172.31.99.1', { count: 1, timeoutMs: 300 });
  aclSim.runToIdle();
  // MTU drop on link-1
  aclSim.setLinkFaults('link-1', { mtu: 90 });
  aclSim.ping('pc-1', '10.0.1.1', { count: 1, timeoutMs: 300 });
  aclSim.runToIdle();

  const diags = aclSim.diagnoseFailures();
  assert.ok(diags.some((d) => d.category === 'ACL / Firewall'), 'Must diagnose ACL denial');
  assert.ok(diags.some((d) => d.category === 'Routing'), 'Must diagnose missing route / gateway');
  assert.ok(diags.some((d) => d.category === 'MTU / Fragmentierung'), 'Must diagnose MTU exceeded');
  for (const d of diags) {
    assert.ok(d.title && d.explanation && d.suggestions.length > 0);
  }
});
