// Regression tests for the findings of the full project review (Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LABS,
  STARTER_TOPOLOGIES,
  cloneTopology,
  createSimulation,
  evaluateLab,
} from '../../js/sim/engine/index.js';

const preset = (id) => cloneTopology(STARTER_TOPOLOGIES.find((s) => s.id === id).topology);
const lines = (evs, dev) =>
  evs.filter((e) => e.kind === 'cli:output' && e.deviceId === dev).flatMap((e) => e.lines);
const pingOk = (sim, from, to) => {
  sim.clearEventLog();
  sim.ping(from, to, { count: 1, timeoutMs: 400 });
  return lines(sim.runToIdle(), from).some((l) => l.includes('64 Bytes von '));
};

test('DHCP lab: a static client address does not pass the DHCP check', () => {
  const lab = LABS.find((l) => l.id === 'lab-dhcp-nat');
  const topo = cloneTopology(lab.startTopology);
  const pc = topo.devices.find((d) => d.id === 'pc-1');
  const r1 = topo.devices.find((d) => d.id === 'r-1');
  // Static address in the right subnet, gateway and DNS set by hand
  pc.interfaces[0].dhcp = false;
  pc.interfaces[0].ip = '192.168.50.150';
  pc.interfaces[0].mask = '255.255.255.0';
  pc.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.50.1' }];
  pc.dnsServer = '8.8.8.8';
  // Pool exists, but without DNS
  r1.dhcpPools = [
    { name: 'LAN', network: '192.168.50.0', mask: '255.255.255.0', rangeStart: '192.168.50.100', rangeEnd: '192.168.50.200', gateway: '192.168.50.1' },
  ];
  const sim = createSimulation(topo);
  const res = evaluateLab(sim, lab.id);
  const dhcpCheck = res.checks.find((c) => c.id === 'pc1-dhcp');
  assert.equal(dhcpCheck.passed, false, dhcpCheck.detail);

  // Same static leftovers, but client on DHCP: the pool without DNS must still fail
  pc.interfaces[0].dhcp = true;
  const sim2 = createSimulation(topo);
  const res2 = evaluateLab(sim2, lab.id);
  assert.equal(res2.checks.find((c) => c.id === 'pc1-dhcp').passed, false);
});

test('TCP: closed port answers RST, open port completes the 3-way handshake', () => {
  const sim = createSimulation(preset('dhcp-dns-nat'));
  sim.clearEventLog();
  sim.testTcp('pc-2', '192.168.10.1', 65535);
  const closed = lines(sim.runToIdle(), 'pc-2');
  assert.ok(closed.some((l) => l.includes('RST')), closed.join('\n'));
  assert.ok(!closed.some((l) => l.includes('erfolgreich')));

  // A PC runs no web server
  const sim2 = createSimulation(preset('ospf-acl-ipv6'));
  sim2.clearEventLog();
  sim2.testTcp('srv-1', '10.0.1.10', 443);
  assert.ok(!lines(sim2.runToIdle(), 'srv-1').some((l) => l.includes('200 OK')));

  // Server on port 80: SYN, SYN-ACK and the final ACK are on the wire
  sim2.clearEventLog();
  sim2.testTcp('pc-1', '10.0.3.20', 80);
  const evs = sim2.runToIdle();
  assert.ok(lines(evs, 'pc-1').some((l) => l.includes('erfolgreich')));
  const tcpLabels = evs.filter((e) => e.kind === 'packet:tx' && e.packet.protocol === 'TCP').map((e) => e.packet.label);
  assert.ok(tcpLabels.some((l) => /\bACK\b/.test(l) && !/SYN/.test(l)), tcpLabels.join(', '));
});

test('PCAP: TCP sequence numbers stay the same on every hop', () => {
  const sim = createSimulation(preset('ospf-acl-ipv6'));
  sim.testTcp('pc-1', '10.0.3.20', 80);
  sim.runToIdle();
  const seqOf = (p) => {
    const hex = sim.getPacketDetail(p.id).hex;
    const bytes = Array.isArray(hex) ? hex : hex.match(/../g).map((h) => parseInt(h, 16));
    const ipStart = 14;
    const ihl = (bytes[ipStart] & 0x0f) * 4;
    const t = ipStart + ihl;
    return ((bytes[t + 4] << 24) | (bytes[t + 5] << 16) | (bytes[t + 6] << 8) | bytes[t + 7]) >>> 0;
  };
  const syns = sim.getCapturedPackets().filter((p) => p.protocol === 'TCP' && /SYN/.test(p.label) && !/ACK/.test(p.label));
  assert.ok(syns.length >= 2, 'SYN must cross several links');
  const seqs = new Set(syns.map(seqOf));
  assert.equal(seqs.size, 1, `SYN SEQ changed between hops: ${[...seqs].join(', ')}`);
});

test('VLAN: deleted VLAN stops forwarding, assigning an access VLAN creates it', () => {
  const sim = createSimulation(preset('vlan-trunk'));
  assert.equal(pingOk(sim, 'pc-1', '10.10.0.20'), true);
  assert.equal(sim.deleteVlan('sw-1', 10).ok, true);
  sim.resetRuntime();
  assert.equal(pingOk(sim, 'pc-1', '10.10.0.20'), false, 'VLAN 10 was deleted on SW1');

  assert.equal(sim.configureSwitchport('sw-1', 'eth3', { mode: 'access', accessVlan: 30 }).ok, true);
  assert.ok(sim.getVlans('sw-1').some((v) => v.id === 30));
});

test('Routing: a route over a down link is not used', () => {
  const sim = createSimulation(preset('three-routers'));
  sim.setLinkUp('link-2', false);
  assert.ok(!sim.getRoutes('r-1').some((r) => r.type === 'connected' && r.dst === '10.0.12.0'));
});

test('MTU limits the IP packet, not the Ethernet frame', () => {
  const sim = createSimulation(preset('ospf-acl-ipv6'));
  sim.setLinkFaults('link-1', { mtu: 92 });
  sim.clearEventLog();
  sim.ping('pc-1', '10.0.1.1', { count: 1, timeoutMs: 300 });
  assert.equal(sim.runToIdle().filter((e) => e.kind === 'decision' && e.action === 'mtu-dropped').length, 0);
});

test('ACL: an inbound deny for UDP 67 blocks DHCP and counts the hit', () => {
  const sim = createSimulation(preset('dhcp-dns-nat'));
  assert.equal(
    sim.setAcl('r-1', 'NO-DHCP', [
      { action: 'deny', protocol: 'udp', src: 'any', dst: 'any', dstPort: 67 },
      { action: 'permit', protocol: 'ip', src: 'any', dst: 'any' },
    ]).ok,
    true
  );
  assert.equal(sim.bindAcl('r-1', 'eth0', 'in', 'NO-DHCP').ok, true);
  sim.requestDhcp('pc-1', 'eth0');
  const evs = sim.runToIdle();
  assert.ok(!evs.some((e) => e.kind === 'decision' && e.action === 'dhcp-assigned'));
  assert.ok(evs.some((e) => e.kind === 'decision' && e.action === 'acl-denied' && e.deviceId === 'r-1'));
});

test('OSPF: duplicate router IDs do not form an adjacency', () => {
  const topo = preset('ospf-acl-ipv6');
  topo.devices.find((d) => d.id === 'r-2').ospf.routerId = '1.1.1.1';
  const sim = createSimulation(topo);
  assert.ok(!sim.getOspfNeighbors('r-1').some((n) => n.ip === '10.0.12.2'));
  assert.ok(sim.getOspfNeighbors('r-1').some((n) => n.routerId === '3.3.3.3'));
});

test('DHCP: parallel clients get different offers, an expired lease leaves the client', () => {
  const topo = preset('dhcp-dns-nat');
  const pc2 = topo.devices.find((d) => d.id === 'pc-2');
  delete pc2.interfaces[0].ip;
  delete pc2.interfaces[0].mask;
  topo.devices.find((d) => d.id === 'r-1').dhcpPools[0].leaseTimeSec = 2;
  const sim = createSimulation(topo);
  sim.requestDhcp('pc-1', 'eth0');
  sim.requestDhcp('pc-2', 'eth0');
  sim.runToIdle();
  const ips = sim.getTopology().devices.filter((d) => d.type === 'pc').map((d) => d.interfaces[0].ip);
  assert.ok(ips[0] && ips[1] && ips[0] !== ips[1], `got ${ips.join(' / ')}`);

  sim.tick(2500);
  const pc1 = sim.getTopology().devices.find((d) => d.id === 'pc-1');
  assert.equal(pc1.interfaces[0].ip, undefined, 'IP must be removed after the lease expired');
  assert.equal(pc1.dnsServer, undefined);
});

test('stepUntilMs does not skip pending events when the event limit is hit', () => {
  const sim = createSimulation(preset('ospf-acl-ipv6'));
  sim.ping('pc-1', '10.0.3.20', { count: 1, timeoutMs: 400 });
  sim.stepUntilMs(9000, 1);
  assert.ok(sim.getTime() < 9000);
});

test('Snapshot restore keeps the ping that waits for its DNS answer', () => {
  const sim = createSimulation(preset('dhcp-dns-nat'));
  sim.setDnsServer('pc-2', '8.8.8.8');
  sim.ping('pc-2', 'web.schule.local', { count: 1, timeoutMs: 600 });
  const snap = sim.createSnapshot('dns');
  sim.runToIdle();
  assert.equal(sim.restoreSnapshot(snap.id).ok, true);
  const out = lines(sim.runToIdle(), 'pc-2');
  assert.ok(out.some((l) => l.includes('64 Bytes von ')), out.join('\n'));
});

test('DNS: existing name without AAAA answers NOERROR, not NXDOMAIN', () => {
  const sim = createSimulation(preset('dhcp-dns-nat'));
  sim.setDnsServer('pc-2', '8.8.8.8');
  sim.dnsLookup('pc-2', 'web.schule.local', 'AAAA');
  const out = lines(sim.runToIdle(), 'pc-2');
  assert.ok(!out.some((l) => l.includes('NXDOMAIN')), out.join('\n'));
  assert.ok(out.some((l) => l.includes('No answer')));
});

test('ICMP errors quote the original datagram; DHCP REQUEST uses option 50', () => {
  const sim = createSimulation(preset('ospf-acl-ipv6'));
  sim.setLinkFaults('link-2', { mtu: 80 });
  sim.setLinkFaults('link-3', { mtu: 80 });
  sim.ping('pc-1', '10.0.3.20', { count: 1, timeoutMs: 300 });
  sim.runToIdle();
  const err = sim.getCapturedPackets().find((p) => p.protocol === 'ICMP' && /Unreach/i.test(p.label));
  assert.ok(err, 'an ICMP error must be captured');
  const detail = sim.getPacketDetail(err.id);
  const icmp = detail.layers.find((l) => l.name.startsWith('ICMP'));
  assert.ok(icmp.fields.some((f) => f.name === 'Next-Hop-MTU' && f.value.startsWith('80')));
  assert.ok(icmp.fields.some((f) => f.name === 'Original-IP-Header' && f.value.includes('10.0.1.10 → 10.0.3.20')));

  const d = createSimulation(preset('dhcp-dns-nat'));
  d.requestDhcp('pc-1', 'eth0');
  d.runToIdle();
  const req = d.getCapturedPackets().find((p) => p.protocol === 'DHCP' && /Request/.test(p.label));
  const dl = d.getPacketDetail(req.id).layers.find((l) => l.name.startsWith('DHCP'));
  assert.ok(dl.fields.some((f) => f.name.startsWith('Option 50')));
});

test('Rack: a device may not reach past HE 48; NAT entries expire', () => {
  const sim = createSimulation(preset('dhcp-dns-nat'));
  assert.equal(sim.setDeviceRack('srv-1', { rackId: 'rack-9', u: 48, heightU: 4 }).ok, false);
  assert.equal(sim.setDeviceRack('srv-1', { rackId: 'rack-9', u: 45, heightU: 4 }).ok, true);

  sim.ping('pc-2', '8.8.8.8', { count: 1, timeoutMs: 400 });
  sim.runToIdle();
  assert.ok(sim.getNatTranslations('r-1').some((t) => t.protocol === 'ICMP'), 'ICMP translation expected');
  sim.tick(61_000);
  assert.ok(!sim.getNatTranslations('r-1').some((t) => t.protocol === 'ICMP'), 'ICMP translation must expire after 60 s');
});
