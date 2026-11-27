import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultDeviceSpec,
  createSimulation,
  validateTopologyJSON,
  STARTER_TOPOLOGIES,
  isValidIpv6,
  expandIpv6,
  compressIpv6,
  parseIpv6Cidr,
  ipv6InPrefix,
  ipv6PrefixLen,
  macToEui64,
  macToLinkLocal,
} from '../../js/sim/engine/index.js';

const roasPreset = STARTER_TOPOLOGIES.find((s) => s.id === 'roas-intervlan').topology;
const dhcpDnsNatPreset = STARTER_TOPOLOGIES.find((s) => s.id === 'dhcp-dns-nat').topology;
const ospfAclIpv6Preset = STARTER_TOPOLOGIES.find((s) => s.id === 'ospf-acl-ipv6').topology;

test('IPv6 pure utilities: RFC 5952 parsing, compression, prefix matching, EUI-64 & Link-Local', () => {
  assert.equal(isValidIpv6('2001:db8::1'), true);
  assert.equal(isValidIpv6('::1'), true);
  assert.equal(isValidIpv6('::'), true);
  assert.equal(isValidIpv6('fe80::1ff:fe23:4567:890a'), true);
  assert.equal(isValidIpv6('2001:db8:::1'), false);
  assert.equal(isValidIpv6('2001:db8::1::2'), false);
  assert.equal(isValidIpv6('192.168.1.1'), false);
  assert.equal(isValidIpv6('gggg::1'), false);

  assert.equal(expandIpv6('2001:db8::1'), '2001:0db8:0000:0000:0000:0000:0000:0001');
  assert.equal(expandIpv6('::1'), '0000:0000:0000:0000:0000:0000:0000:0001');

  // RFC 5952: never shorten single 0 group; leftmost longest run wins ties
  assert.equal(compressIpv6('2001:0db8:0000:0001:0001:0001:0001:0001'), '2001:db8:0:1:1:1:1:1');
  assert.equal(compressIpv6('2001:0db8:0000:0000:0001:0000:0000:0001'), '2001:db8::1:0:0:1');
  assert.equal(compressIpv6('2001:0db8:0000:0000:0000:0000:0000:0001'), '2001:db8::1');
  assert.equal(compressIpv6('0:0:0:0:0:0:0:0'), '::');

  const cidr = parseIpv6Cidr('2001:0DB8:0001:0000::42/64');
  assert.deepEqual(cidr, {
    ip: '2001:db8:1::42',
    prefix: 64,
    network: '2001:db8:1::',
  });
  assert.equal(ipv6PrefixLen('2001:db8::/48'), 48);
  assert.equal(ipv6PrefixLen('invalid'), -1);

  assert.equal(ipv6InPrefix('2001:db8:1::99', '2001:db8:1::/64'), true);
  assert.equal(ipv6InPrefix('2001:db8:2::99', '2001:db8:1::/64'), false);
  assert.equal(ipv6InPrefix('2001:db8:2::99', '2001:db8::', 32), true);

  // Modified EUI-64 flips U/L bit (0x02) in first octet
  assert.equal(macToEui64('00:1a:2b:3c:4d:5e'), '21a:2bff:fe3c:4d5e');
  assert.equal(macToLinkLocal('00:1a:2b:3c:4d:5e'), 'fe80::21a:2bff:fe3c:4d5e');
  assert.equal(macToLinkLocal('02:00:00:65:10:01'), 'fe80::ff:fe65:1001');
});

test('Inter-VLAN Routing: Router-on-a-Stick (ROAS) routes 802.1Q tagged VLAN 10 <-> VLAN 20', () => {
  const sim = createSimulation(roasPreset);

  const pingRes = sim.ping('pc-1', '10.20.0.10', { count: 2 });
  assert.equal(pingRes.ok, true);
  const events = sim.runToIdle();

  // Verify 802.1Q tagged frames traversed the SW1 <-> R1 trunk for both VLAN 10 and VLAN 20
  const taggedTx = events.filter(
    (e) => e.kind === 'packet:tx' && e.linkId === 'link-3' && e.packet.tagged === true
  );
  assert.ok(taggedTx.some((e) => e.packet.vlanId === 10), 'Expected tagged VLAN 10 frames on trunk');
  assert.ok(taggedTx.some((e) => e.packet.vlanId === 20), 'Expected tagged VLAN 20 frames on trunk');

  // Verify PC1 received both ICMP Echo Replies from PC2
  const cliLines = events
    .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-1')
    .flatMap((e) => e.lines);
  assert.ok(cliLines.some((l) => l.includes('2 Pakete gesendet, 2 empfangen, 0% Paketverlust')));

  // Atomic addSubinterface & removeLogicalInterface + NAT reference cleanup
  assert.equal(sim.addSubinterface('r-1', 'eth0', 30, '10.30.0.1', '255.255.255.0').ok, true);
  assert.equal(sim.addSubinterface('r-1', 'eth0', 9999, '10.30.0.1', '255.255.255.0').ok, false);

  // Classic CLI show ip interface brief reports active ROAS subinterfaces as up/up
  const briefRoas = sim.execCli('r-1', 'show ip interface brief', 'classic-cli');
  assert.equal(briefRoas.ok, true);
  const eth010Line = briefRoas.lines.find((l) => l.startsWith('eth0.10'));
  assert.ok(eth010Line && /\bup\s+up$/.test(eth010Line.trim()), `Expected eth0.10 up/up, got: ${eth010Line}`);

  // Binding subinterface to NAT and then removing it must prune stale NAT references
  assert.equal(
    sim.configureNat('r-1', {
      enabled: true,
      insideIfaces: ['eth0.10', 'eth0.30'],
      outsideIface: 'eth1',
      mode: 'pat',
    }).ok,
    true
  );
  assert.equal(sim.removeLogicalInterface('r-1', 'eth0.30').ok, true);
  const r1AfterDel = sim.getTopology().devices.find((d) => d.id === 'r-1');
  assert.deepEqual(r1AfterDel.nat.insideIfaces, ['eth0.10']);
  assert.equal(sim.execCli('r-1', 'set nat inside eth0.20', 'standard').ok, true);

  // Cannot delete physical interface
  assert.equal(sim.removeLogicalInterface('r-1', 'eth0').ok, false);
});

test('Inter-VLAN Routing: L3 Switch SVI routes VLAN 10 <-> VLAN 20 via internal switch fabric', () => {
  const pc1 = createDefaultDeviceSpec('pc', 1, 100, 120);
  pc1.interfaces[0].ip = '10.10.0.10';
  pc1.interfaces[0].mask = '255.255.255.0';
  pc1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.10.0.1' }];

  const pc2 = createDefaultDeviceSpec('pc', 2, 100, 300);
  pc2.interfaces[0].ip = '10.20.0.10';
  pc2.interfaces[0].mask = '255.255.255.0';
  pc2.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.20.0.1' }];

  const l3sw = createDefaultDeviceSpec('l3switch', 1, 360, 210);
  l3sw.vlans = [
    { id: 1, name: 'default' },
    { id: 10, name: 'Technik' },
    { id: 20, name: 'Vertrieb' },
  ];
  l3sw.interfaces[0].switchportMode = 'access';
  l3sw.interfaces[0].accessVlan = 10;
  l3sw.interfaces[1].switchportMode = 'access';
  l3sw.interfaces[1].accessVlan = 20;

  const sim = createSimulation({
    schema: 'netzwerk-labor-topo',
    version: 1,
    name: 'L3SW SVI Test',
    devices: [pc1, pc2, l3sw],
    links: [
      { id: 'l1', a: { deviceId: pc1.id, ifaceId: 'eth0' }, b: { deviceId: l3sw.id, ifaceId: 'eth0' }, up: true },
      { id: 'l2', a: { deviceId: pc2.id, ifaceId: 'eth0' }, b: { deviceId: l3sw.id, ifaceId: 'eth1' }, up: true },
    ],
  });

  // Add SVIs for VLAN 10 and VLAN 20
  assert.equal(sim.addSvi('l3sw-1', 10, '10.10.0.1', '255.255.255.0').ok, true);
  assert.equal(sim.addSvi('l3sw-1', 20, '10.20.0.1', '255.255.255.0').ok, true);
  assert.equal(sim.addSvi('pc-1', 10, '10.10.0.1', '255.255.255.0').ok, false);

  const pingRes = sim.ping('pc-1', '10.20.0.10', { count: 2 });
  assert.equal(pingRes.ok, true);
  const events = sim.runToIdle();

  const cliLines = events
    .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-1')
    .flatMap((e) => e.lines);
  assert.ok(cliLines.some((l) => l.includes('2 Pakete gesendet, 2 empfangen, 0% Paketverlust')));

  // Classic CLI show ip interface brief reports active SVI as up/up
  const briefSvi = sim.execCli('l3sw-1', 'show ip interface brief', 'classic-cli');
  assert.equal(briefSvi.ok, true);
  const vlan10Line = briefSvi.lines.find((l) => l.startsWith('vlan10'));
  assert.ok(vlan10Line && /\bup\s+up$/.test(vlan10Line.trim()), `Expected vlan10 up/up, got: ${vlan10Line}`);

  // Verify SVI removal works atomically
  assert.equal(sim.removeLogicalInterface('l3sw-1', 'vlan20').ok, true);
});

test('Single-Area OSPF (Area 0): neighbor discovery, Dijkstra SPF cost, and live link-down failover', () => {
  const sim = createSimulation(ospfAclIpv6Preset);

  // R1 should have 2 FULL neighbors: R3 (cost 1, 1000M) and R2 (cost 10, 100M)
  const r1Neigh = sim.getOspfNeighbors('r-1');
  assert.equal(r1Neigh.length, 2);
  const nR3 = r1Neigh.find((n) => n.routerId === '3.3.3.3');
  const nR2 = r1Neigh.find((n) => n.routerId === '2.2.2.2');
  assert.ok(nR3 && nR3.state === 'FULL' && nR3.cost === 1 && nR3.area === 0);
  assert.ok(nR2 && nR2.state === 'FULL' && nR2.cost === 10 && nR2.area === 0);

  // R1 should route 10.0.3.0/24 via direct R1-R3 link (10.0.13.2, AD 110, cost 2)
  const r1Routes = sim.getRoutes('r-1');
  const toSrv = r1Routes.find((r) => r.dst === '10.0.3.0' && r.prefix === 24);
  assert.ok(toSrv);
  assert.equal(toSrv.source, 'ospf');
  assert.equal(toSrv.ad, 110);
  assert.equal(toSrv.nextHop, '10.0.13.2');
  assert.equal(toSrv.metric, 2);

  // Cut direct R1-R3 link -> OSPF must automatically converge & fail over via R2!
  const convergeEvents = [];
  const unsub = sim.on((ev) => {
    if (ev.kind === 'ospf:converge') convergeEvents.push(ev);
  });
  assert.equal(sim.setLinkUp('link-2', false), true);
  unsub();

  assert.ok(convergeEvents.length >= 1, 'Expected ospf:converge event on link-down');
  const r1Failover = sim.getRoutes('r-1').find((r) => r.dst === '10.0.3.0' && r.prefix === 24);
  assert.ok(r1Failover);
  assert.equal(r1Failover.nextHop, '10.0.12.2');
  assert.equal(r1Failover.metric, 21); // 10 (R1-R2) + 10 (R2-R3) + 1 (R3 LAN)

  // Restore R1-R3 link -> reverts back to optimal direct path
  sim.setLinkUp('link-2', true);
  const r1Restored = sim.getRoutes('r-1').find((r) => r.dst === '10.0.3.0' && r.prefix === 24);
  assert.equal(r1Restored.nextHop, '10.0.13.2');
});

test('DHCP (DORA) allocates deterministic lease, configures client IP/gateway/DNS, and records server lease', () => {
  const sim = createSimulation(dhcpDnsNatPreset);

  // PC1 starts without an IPv4 address
  assert.equal(sim.getTopology().devices.find((d) => d.id === 'pc-1').interfaces[0].ip, undefined);

  const res = sim.requestDhcp('pc-1', 'eth0');
  assert.equal(res.ok, true);
  const events = sim.runToIdle();

  // Verify 4-step DORA animated packet flow
  const dhcpLabels = events
    .filter((e) => e.kind === 'packet:tx' && e.packet.protocol === 'DHCP')
    .map((e) => e.packet.label);
  assert.ok(dhcpLabels.some((l) => l.includes('Discover')));
  assert.ok(dhcpLabels.some((l) => l.includes('Offer 192.168.10.100')));
  assert.ok(dhcpLabels.some((l) => l.includes('Request 192.168.10.100')));
  assert.ok(dhcpLabels.some((l) => l.includes('Ack 192.168.10.100')));

  // Verify dhcp-assigned decision and updated client config
  assert.ok(events.some((e) => e.kind === 'decision' && e.action === 'dhcp-assigned' && e.deviceId === 'pc-1'));
  const pc1After = sim.getTopology().devices.find((d) => d.id === 'pc-1');
  assert.equal(pc1After.interfaces[0].ip, '192.168.10.100');
  assert.equal(pc1After.interfaces[0].mask, '255.255.255.0');
  assert.equal(pc1After.dnsServer, '8.8.8.8');
  assert.ok(pc1After.routes.some((r) => r.dst === '0.0.0.0' && r.nextHop === '192.168.10.1'));

  // Verify lease recorded on DHCP server R1
  const leases = sim.getDhcpLeases('r-1');
  assert.equal(leases.length, 1);
  assert.equal(leases[0].ip, '192.168.10.100');
  assert.equal(leases[0].hostname, 'PC1');
  assert.equal(leases[0].pool, 'LAN-Pool');
});

test('DNS (UDP/53 A/CNAME/AAAA/NXDOMAIN), NAT/PAT Overload, Hostname Ping & TCP/HTTP Probe', () => {
  const sim = createSimulation(dhcpDnsNatPreset);

  // Add an AAAA record on Server1 as well
  assert.equal(
    sim.setDnsRecord('srv-1', { name: 'v6.schule.local', type: 'AAAA', value: '2001:db8:8::8' }).ok,
    true
  );

  // 1. DNS lookup following CNAME chain (www.schule.local -> web.schule.local -> 8.8.8.8) across NAT/PAT
  const dnsRes = sim.dnsLookup('pc-2', 'www.schule.local', 'A');
  assert.equal(dnsRes.ok, true);
  const dnsEvents = sim.runToIdle();

  assert.ok(
    dnsEvents.some((e) => e.kind === 'decision' && e.action === 'nat-translated' && e.deviceId === 'r-1'),
    'Expected NAT/PAT translation on R1'
  );
  assert.ok(
    dnsEvents.some((e) => e.kind === 'decision' && e.action === 'dns-resolved' && e.deviceId === 'pc-2'),
    'Expected dns-resolved decision on PC2'
  );
  const dnsLines = dnsEvents
    .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-2')
    .flatMap((e) => e.lines);
  assert.ok(dnsLines.some((l) => l.includes('CNAME') && l.includes('web.schule.local')));
  assert.ok(dnsLines.some((l) => l.includes('8.8.8.8')));

  // Verify NAT translation table on R1
  const natEntries = sim.getNatTranslations('r-1');
  assert.ok(natEntries.some((n) => n.protocol === 'UDP' && n.insideLocal === '192.168.10.20' && n.insideGlobal === '203.0.113.2'));

  // 2. AAAA lookup
  assert.equal(sim.dnsLookup('pc-2', 'v6.schule.local', 'AAAA').ok, true);
  const aaaaEvents = sim.runToIdle();
  const aaaaLines = aaaaEvents
    .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-2')
    .flatMap((e) => e.lines);
  assert.ok(aaaaLines.some((l) => l.includes('2001:db8:8::8')));

  // 3. NXDOMAIN lookup
  assert.equal(sim.dnsLookup('pc-2', 'nichtda.schule.local', 'A').ok, true);
  const nxEvents = sim.runToIdle();
  const nxLines = nxEvents
    .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-2')
    .flatMap((e) => e.lines);
  assert.ok(nxLines.some((l) => l.includes('NXDOMAIN')));

  // 4. Hostname Ping auto-resolves via DNS + traverses NAT/PAT end-to-end!
  assert.equal(sim.ping('pc-2', 'web.schule.local', { count: 2 }).ok, true);
  const pingEvents = sim.runToIdle();
  const pingLines = pingEvents
    .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-2')
    .flatMap((e) => e.lines);
  assert.ok(pingLines.some((l) => l.includes('2 Pakete gesendet, 2 empfangen, 0% Paketverlust')));

  // 5. TCP/HTTP Probe via hostname across NAT/PAT
  assert.equal(sim.testTcp('pc-2', 'web.schule.local', 80).ok, true);
  const tcpEvents = sim.runToIdle();
  const tcpLines = tcpEvents
    .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-2')
    .flatMap((e) => e.lines);
  assert.ok(tcpLines.some((l) => l.includes('HTTP/1.1 200 OK')));
});

test('ACLs / Firewall rules, hit counters, IPv6 routing, and OSPF failover on ospf-acl-ipv6 preset', () => {
  const sim = createSimulation(ospfAclIpv6Preset);

  // 1. IPv4 ICMP ping to 10.0.3.20 must be DENIED by WEB-ONLY rule #1 on R3:eth2
  assert.equal(sim.ping('pc-1', '10.0.3.20', { count: 2 }).ok, true);
  const icmpEvents = sim.runToIdle();
  assert.ok(
    icmpEvents.some((e) => e.kind === 'decision' && e.action === 'acl-denied' && e.deviceId === 'r-3'),
    'Expected ACL deny decision on R3'
  );
  const icmpLines = icmpEvents
    .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-1')
    .flatMap((e) => e.lines);
  assert.ok(icmpLines.some((l) => l.includes('0 empfangen, 100% Paketverlust')));

  // 2. TCP port 80 to 10.0.3.20 must be PERMITTED by WEB-ONLY rule #2
  assert.equal(sim.testTcp('pc-1', '10.0.3.20', 80).ok, true);
  const httpEvents = sim.runToIdle();
  const httpLines = httpEvents
    .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-1')
    .flatMap((e) => e.lines);
  assert.ok(httpLines.some((l) => l.includes('HTTP/1.1 200 OK')));

  // 3. TCP port 443 to 10.0.3.20 must hit IMPLICIT DENY
  assert.equal(sim.testTcp('pc-1', '10.0.3.20', 443).ok, true);
  const httpsEvents = sim.runToIdle();
  assert.ok(
    httpsEvents.some(
      (e) =>
        e.kind === 'decision' &&
        e.action === 'acl-denied' &&
        e.deviceId === 'r-3' &&
        e.summary.includes('Implicit Deny')
    )
  );

  // 4. IPv6 ping to 2001:db8:3::20 must be PERMITTED by WEB-ONLY rule #3
  assert.equal(sim.ping('pc-1', '2001:db8:3::20', { count: 2 }).ok, true);
  const v6Events = sim.runToIdle();
  const v6Lines = v6Events
    .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-1')
    .flatMap((e) => e.lines);
  assert.ok(v6Lines.some((l) => l.includes('2 Pakete gesendet, 2 empfangen, 0% Paketverlust')));

  // Verify ACL hit counts
  const acls = sim.getAclsWithHits('r-3');
  assert.equal(acls.length, 1);
  assert.equal(acls[0].name, 'WEB-ONLY');
  assert.ok(acls[0].rules[0].hits >= 2, 'Rule #1 (deny icmp) should have >= 2 hits');
  assert.ok(acls[0].rules[1].hits >= 1, 'Rule #2 (permit tcp/80) should have >= 1 hit');
  assert.ok(acls[0].rules[2].hits >= 2, 'Rule #3 (permit ipv6) should have >= 2 hits');
  assert.ok(acls[0].implicitDenyHits >= 1, 'Implicit deny should have >= 1 hit');

  // 5. Cut R1-R3 direct link -> both TCP/80 and IPv6 ping still succeed via R2 failover!
  sim.setLinkUp('link-2', false);
  assert.equal(sim.testTcp('pc-1', '10.0.3.20', 80).ok, true);
  const failoverTcp = sim.runToIdle();
  assert.ok(
    failoverTcp
      .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-1')
      .flatMap((e) => e.lines)
      .some((l) => l.includes('HTTP/1.1 200 OK'))
  );

  assert.equal(sim.ping('pc-1', '2001:db8:3::20', { count: 1 }).ok, true);
  const failoverV6 = sim.runToIdle();
  assert.ok(
    failoverV6
      .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-1')
      .flatMap((e) => e.lines)
      .some((l) => l.includes('1 Pakete gesendet, 1 empfangen, 0% Paketverlust'))
  );
});

test('IPv6 SLAAC (RS -> RA) and NDP (NS -> NA) neighbor resolution', () => {
  const sim = createSimulation(ospfAclIpv6Preset);

  // Clear PC1 IPv6 and routes6 so we test live SLAAC from scratch
  assert.equal(sim.configureIpv6('pc-1', 'eth0', { ipv6: null }).ok, true);
  assert.equal(sim.removeRoute6('pc-1', 0).ok, true);
  assert.equal(sim.getTopology().devices.find((d) => d.id === 'pc-1').interfaces[0].ipv6, undefined);

  // Trigger live SLAAC (RS -> RA)
  const slaacRes = sim.triggerSlaac('pc-1', 'eth0');
  assert.equal(slaacRes.ok, true);
  const slaacEvents = sim.runToIdle();

  assert.ok(slaacEvents.some((e) => e.kind === 'decision' && e.action === 'slaac-configured' && e.deviceId === 'pc-1'));
  const pc1 = sim.getTopology().devices.find((d) => d.id === 'pc-1');
  assert.ok(pc1.interfaces[0].ipv6 && pc1.interfaces[0].ipv6.startsWith('2001:db8:1::'));
  assert.ok(sim.getIpv6Routes('pc-1').some((r) => r.prefix === 0));

  // Ping R1 global IPv6 to verify NDP NS/NA populates neighbor table
  assert.equal(sim.ping('pc-1', '2001:db8:1::1', { count: 1 }).ok, true);
  const ndpEvents = sim.runToIdle();
  assert.ok(ndpEvents.some((e) => e.kind === 'packet:tx' && e.packet.protocol === 'NDP'));
  const neigh = sim.getIpv6Neighbors('pc-1');
  assert.ok(neigh.some((n) => n.ip === '2001:db8:1::1'));
});

test('M3 CLI commands work in Linux host shell, Standard dialect, and Classic CLI dialect', () => {
  // Linux shell on dhcp-dns-nat
  const simNat = createSimulation(dhcpDnsNatPreset);
  const dhcpCmd = simNat.execCli('pc-1', 'dhclient eth0');
  assert.equal(dhcpCmd.ok, true);
  assert.equal(dhcpCmd.async, true);
  simNat.runToIdle();
  assert.equal(simNat.getTopology().devices.find((d) => d.id === 'pc-1').interfaces[0].ip, '192.168.10.100');

  const nsCmd = simNat.execCli('pc-1', 'nslookup web.schule.local');
  assert.equal(nsCmd.ok, true);
  assert.equal(nsCmd.async, true);
  simNat.runToIdle();

  const curlCmd = simNat.execCli('pc-1', 'curl http://web.schule.local:80/');
  assert.equal(curlCmd.ok, true);
  assert.equal(curlCmd.async, true);
  const curlEvents = simNat.runToIdle();
  assert.ok(
    curlEvents
      .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-1')
      .flatMap((e) => e.lines)
      .some((l) => l.includes('HTTP/1.1 200 OK'))
  );

  // Standard CLI show commands on R1
  const showDhcp = simNat.execCli('r-1', 'show dhcp leases', 'standard');
  assert.equal(showDhcp.ok, true);
  assert.ok(showDhcp.lines.some((l) => l.includes('192.168.10.100')));

  const showNat = simNat.execCli('r-1', 'show nat translations', 'standard');
  assert.equal(showNat.ok, true);
  assert.ok(showNat.lines.some((l) => l.includes('203.0.113.2')));

  // Classic CLI on ospf-acl-ipv6
  const simOspf = createSimulation(ospfAclIpv6Preset);
  const showOspf = simOspf.execCli('r-1', 'show ip ospf neighbor', 'classic-cli');
  assert.equal(showOspf.ok, true);
  assert.ok(showOspf.lines.some((l) => l.includes('3.3.3.3') && l.includes('FULL')));

  const showAcl = simOspf.execCli('r-3', 'show access-lists', 'classic-cli');
  assert.equal(showAcl.ok, true);
  assert.ok(showAcl.lines.some((l) => l.includes('WEB-ONLY')));

  const showV6 = simOspf.execCli('r-1', 'show ipv6 interface brief', 'classic-cli');
  assert.equal(showV6.ok, true);
  assert.ok(showV6.lines.some((l) => l.includes('2001:db8:1::1/64')));

  // Linux IPv6 commands (both ip -6 addr and ip addr display derived link-local)
  const ip6Addr = simOspf.execCli('pc-1', 'ip -6 addr');
  assert.equal(ip6Addr.ok, true);
  assert.ok(ip6Addr.lines.some((l) => l.includes('2001:db8:1::')));
  const ipAddr = simOspf.execCli('pc-1', 'ip addr');
  assert.equal(ipAddr.ok, true);
  assert.ok(ipAddr.lines.some((l) => l.includes('fe80::')));

  // Classic CLI stateful OSPF & subinterface config (including switching/creating inside config-if)
  assert.equal(simOspf.execCli('r-1', 'enable', 'classic-cli').ok, true);
  assert.equal(simOspf.execCli('r-1', 'conf t', 'classic-cli').ok, true);
  const ospfMode = simOspf.execCli('r-1', 'router ospf 1', 'classic-cli');
  assert.equal(ospfMode.ok, true);
  assert.equal(ospfMode.prompt, 'R1(config-router)# ');
  assert.equal(simOspf.execCli('r-1', 'network 10.99.0.0 0.0.0.255 area 0', 'classic-cli').ok, true);
  assert.equal(simOspf.execCli('r-1', 'exit', 'classic-cli').prompt, 'R1(config)# ');
  assert.equal(simOspf.execCli('r-1', 'interface eth0.50', 'classic-cli').ok, true);
  assert.equal(simOspf.execCli('r-1', 'ip address 10.50.0.1 255.255.255.0', 'classic-cli').ok, true);
  assert.equal(simOspf.execCli('r-1', 'interface eth0.60', 'classic-cli').ok, true);
  assert.equal(simOspf.execCli('r-1', 'ip address 10.60.0.1 255.255.255.0', 'classic-cli').ok, true);
  assert.ok(simOspf.getTopology().devices.find((d) => d.id === 'r-1').interfaces.some((i) => i.id === 'eth0.50' && i.ip === '10.50.0.1'));
  assert.ok(simOspf.getTopology().devices.find((d) => d.id === 'r-1').interfaces.some((i) => i.id === 'eth0.60' && i.ip === '10.60.0.1'));

  // Completions include M3 commands
  assert.ok(simOspf.getCliCompletions('pc-1', 'dh').includes('dhclient'));
  assert.ok(simOspf.getCliCompletions('r-1', 'show ip o', 'standard').includes('show ip ospf neighbor'));
});

test('M3 TopologyJSON validation rejects malformed M3 fields with German errors', () => {
  const base = JSON.parse(JSON.stringify(ospfAclIpv6Preset));

  // Invalid IPv6 CIDR
  const badV6 = JSON.parse(JSON.stringify(base));
  badV6.devices[1].interfaces[0].ipv6 = 'not-an-ipv6/64';
  assert.equal(validateTopologyJSON(badV6).ok, false);

  // Invalid ACL action
  const badAcl = JSON.parse(JSON.stringify(base));
  badAcl.devices[3].acls[0].rules[0].action = 'drop';
  assert.equal(validateTopologyJSON(badAcl).ok, false);

  // Invalid DHCP pool range (start > end)
  const badDhcp = JSON.parse(JSON.stringify(dhcpDnsNatPreset));
  badDhcp.devices[3].dhcpPools[0].rangeStart = '192.168.10.220';
  badDhcp.devices[3].dhcpPools[0].rangeEnd = '192.168.10.100';
  assert.equal(validateTopologyJSON(badDhcp).ok, false);

  // Invalid subinterface parentId
  const badSub = JSON.parse(JSON.stringify(roasPreset));
  badSub.devices[3].interfaces.push({
    id: 'eth9.99',
    name: 'eth9.99',
    mac: '02:00:01:f5:10:01',
    ip: '10.99.0.1',
    mask: '255.255.255.0',
    up: true,
    parentId: 'eth9',
    vlanId: 99,
  });
  assert.equal(validateTopologyJSON(badSub).ok, false);
});
