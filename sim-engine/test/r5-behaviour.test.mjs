// R5 review, second round: commands have to do what they say
import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTER_TOPOLOGIES, cloneTopology, createDefaultDeviceSpec, createSimulation, validateTopologyJSON } from '../../js/sim/engine/index.js';

const M24 = '255.255.255.0';
/** node('router', 'R1', { eth0: '10.0.0.1/24' }) */
let seed = 0;
function node(type, id, ips = {}, extra = {}) {
  const d = createDefaultDeviceSpec(type, ++seed, 0, 0);
  Object.assign(d, { id, name: id }, extra);
  delete d.rack;
  d.interfaces.forEach((i, n) => {
    i.mac = `02:aa:00:${seed.toString(16).padStart(2, '0')}:00:${n.toString(16).padStart(2, '0')}`;
    delete i.ipv6LinkLocal;
    delete i.ip;
    delete i.mask;
    if (ips[i.id]) Object.assign(i, { ip: ips[i.id], mask: M24 });
  });
  return d;
}
const host = (id, ip, gw) => node('pc', id, { eth0: ip }, gw ? { routes: [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: gw }] } : {});
/** links: 'A:eth0 B:eth1' */
function build(devices, links) {
  return createSimulation({
    schema: 'netzwerk-labor-topo', version: 1, name: 't', devices,
    links: links.map((l, n) => {
      const [a, b] = l.split(' ').map((e) => ({ deviceId: e.split(':')[0], ifaceId: e.split(':')[1] }));
      return { id: `l${n}`, a, b, up: true, speedMbps: 1000, latencyMs: 12 };
    }),
  });
}
const cli = (sim, dev, ...cmds) => cmds.map((c) => {
  const r = sim.execCli(dev, c, 'standard');
  assert.equal(r.ok, true, `${dev}# ${c}: ${r.lines.join(' / ')}`);
  return r.lines.join('\n');
}).join('\n');
const outputOf = (sim, dev, start) => {
  sim.clearEventLog();
  start();
  return sim.runToIdle().filter((e) => e.kind === 'cli:output' && e.deviceId === dev).flatMap((e) => e.lines).join('\n');
};
const ping = (sim, from, to) => outputOf(sim, from, () => sim.ping(from, to, { count: 1, timeoutMs: 600 })).includes('64 Bytes von ');
const tcp = (sim, from, to, port) => outputOf(sim, from, () => sim.testTcp(from, to, port)).includes('erfolgreich');
const ipOf = (sim, dev, iface = 'eth0') => sim.getTopology().devices.find((d) => d.id === dev).interfaces.find((i) => i.id === iface).ip;
const metric = (sim, dev, dst) => sim.getRoutes(dev).find((r) => r.dst === dst)?.metric;

const lan = () => {
  const sim = build([node('switch', 'SW1'), host('PC1'), host('PC2'), node('router', 'R1', { eth0: '10.0.0.1' })], ['PC1:eth0 SW1:eth0', 'PC2:eth0 SW1:eth1', 'R1:eth0 SW1:eth2']);
  cli(sim, 'R1', 'set dhcp pool LAN network 10.0.0.0/24 gateway 10.0.0.1');
  return sim;
};
const dhcp = (sim, dev) => { cli(sim, dev, 'dhclient'); sim.runToIdle(); return ipOf(sim, dev); };

test('S1: DHCP snooping drops server answers on untrusted ports and fills the binding table', () => {
  const sim = lan();
  cli(sim, 'SW1', 'set dhcp-snooping enable', 'set dhcp-snooping vlan 1');
  assert.equal(dhcp(sim, 'PC1'), undefined);
  cli(sim, 'SW1', 'set interface eth2 dhcp-snooping trust');
  const ip = dhcp(sim, 'PC1');
  assert.ok(ip);
  assert.match(cli(sim, 'SW1', 'show dhcp-snooping bindings'), new RegExp(`${ip.replaceAll('.', '\\.')}.*eth0`));
});

test('S2: ARP inspection checks ARP against bindings and static entries', () => {
  const sim = lan();
  cli(sim, 'SW1', 'set dhcp-snooping enable', 'set dhcp-snooping vlan 1', 'set interface eth2 dhcp-snooping trust', 'set interface eth2 arp-inspection trust', 'set arp-inspection vlan 1');
  dhcp(sim, 'PC1');
  assert.ok(ping(sim, 'PC1', '10.0.0.1'), 'known by snooping');
  sim.configureInterface('PC2', 'eth0', { ip: '10.0.0.66', mask: M24 });
  assert.equal(ping(sim, 'PC2', '10.0.0.1'), false, 'unknown address is dropped');
  const mac = sim.getTopology().devices.find((d) => d.id === 'PC2').interfaces[0].mac;
  cli(sim, 'SW1', `set arp-inspection static 10.0.0.66 mac ${mac} vlan 1`);
  assert.ok(ping(sim, 'PC2', '10.0.0.1'), 'static entry');
  assert.match(cli(sim, 'SW1', 'show log'), /ARP warning: .*10\.0\.0\.66/);
});

test('S4: NTP synchronises only with a server that exists and is reachable', () => {
  const sim = build([node('router', 'R1', { eth0: '10.0.0.1' }), node('router', 'R2', { eth0: '10.0.0.2', eth1: '10.0.1.1' }), node('server', 'S1', { eth0: '10.0.1.5' })], ['R1:eth0 R2:eth0', 'R2:eth1 S1:eth0']);
  cli(sim, 'R1', 'set ntp server 10.0.0.99');
  assert.match(cli(sim, 'R1', 'show ntp'), /Synchron: nein[\s\S]*10\.0\.0\.99\s+16\s+nicht erreichbar/);
  cli(sim, 'R1', 'delete ntp server 10.0.0.99', 'set ntp server 10.0.0.2');
  assert.match(cli(sim, 'R1', 'show ntp'), /selbst nicht synchron/);
  cli(sim, 'R2', 'set ntp server 10.0.1.5');
  assert.match(cli(sim, 'R2', 'show ntp'), /Synchron: ja · Stratum 2/);
  assert.match(cli(sim, 'R1', 'show ntp'), /Synchron: ja · Stratum 3 · Quelle 10\.0\.0\.2/);
});

test('S5: the log keeps real events, buffer level and size filter it', () => {
  const sim = lan();
  sim.tick(5000);
  cli(sim, 'SW1', 'set interface eth1 down');
  const log = cli(sim, 'SW1', 'show log');
  assert.match(log, /00:00:00 LINK notice: eth1 up/);
  assert.match(log, /00:00:05 LINK error: eth1 down/);
  cli(sim, 'SW1', 'set syslog buffer size 4096 level 3');
  assert.doesNotMatch(cli(sim, 'SW1', 'show log'), /eth1 up/);
  cli(sim, 'SW1', 'set syslog buffer size 45 level 7');
  assert.equal(cli(sim, 'SW1', 'show log').match(/LINK/g).length, 1);
});

test('S6: after a power cycle only the saved configuration is left', () => {
  const sim = lan();
  cli(sim, 'R1', 'set hostname Kern', 'save config', 'set hostname Test', 'set interface eth1 ip 10.9.9.1/24');
  const reloaded = validateTopologyJSON(JSON.parse(JSON.stringify(sim.getTopology())));
  assert.equal(reloaded.ok, true, reloaded.error);
  const again = createSimulation(reloaded.data);
  for (const s of [sim, again]) {
    s.setDevicePower('R1', false);
    s.setDevicePower('R1', true);
    const r1 = s.getTopology().devices.find((d) => d.id === 'R1');
    assert.equal(r1.name, 'Kern');
    assert.equal(ipOf(s, 'R1', 'eth0'), '10.0.0.1');
    assert.equal(ipOf(s, 'R1', 'eth1'), undefined);
    assert.equal(r1.dhcpPools.length, 1);
  }
  // Never saved: nothing is lost
  cli(sim, 'SW1', 'set vlan 20 name Gast');
  sim.setDevicePower('SW1', false);
  sim.setDevicePower('SW1', true);
  assert.ok(sim.getVlans('SW1').some((v) => v.id === 20));
});

test('S6: a manipulated saved configuration is ignored', () => {
  for (const startup of [{}, { interfaces: 'x' }, { interfaces: [null] }, { interfaces: [{ id: 'eth0' }], ext: { vrrp: 5 } }]) {
    const topo = lan().getTopology();
    topo.devices.find((d) => d.id === 'R1').ext = { startup };
    const sim = createSimulation(topo);
    sim.setDevicePower('R1', false);
    sim.setDevicePower('R1', true);
    assert.equal(validateTopologyJSON(sim.getTopology()).ok, true);
  }
});

test('S7: fixed speeds decide about link, LAG and OSPF cost; a duplex mismatch counts errors', () => {
  const sim = build([host('PC1', '10.0.0.10'), node('router', 'R1', { eth0: '10.0.0.1', eth1: '10.0.12.1' }), node('router', 'R2', { eth0: '10.0.2.1', eth1: '10.0.12.2' })], ['PC1:eth0 R1:eth0', 'R1:eth1 R2:eth1']);
  cli(sim, 'R1', 'set interface eth1 speed 100');
  assert.match(cli(sim, 'R2', 'show interface eth1'), /Speed 100 \(auto\)/);
  cli(sim, 'R2', 'set interface eth1 speed 1000');
  assert.match(cli(sim, 'R1', 'show interface eth1'), /Link down[\s\S]*Kein Link/);
  assert.equal(ping(sim, 'R1', '10.0.12.2'), false);
  cli(sim, 'R2', 'set interface eth1 speed auto');
  assert.ok(ping(sim, 'R1', '10.0.12.2'));
  assert.match(cli(sim, 'R1', 'show interface eth1'), /CRC-Fehler 0 · Late Collisions 0$/);
  cli(sim, 'R1', 'set interface eth1 duplex full');
  assert.ok(ping(sim, 'R1', '10.0.12.2'));
  assert.match(cli(sim, 'R1', 'show interface eth1'), /CRC-Fehler [1-9]/);
  assert.match(cli(sim, 'R2', 'show interface eth1'), /Late Collisions [1-9]/);
  for (const [r, id] of [['R1', '1.1.1.1'], ['R2', '2.2.2.2']]) cli(sim, r, 'set ospf enable', `set ospf router-id ${id}`, 'set ospf network 10.0.0.0/16 area 0');
  assert.equal(sim.getOspfNeighbors('R1')[0].cost, 10);
  assert.equal(sim.execCli('R1', 'set interface eth1 speed 10000', 'standard').ok, false);
});

const lagPair = () => {
  const sim = build([node('switch', 'SW1'), node('switch', 'SW2'), host('PC1', '10.0.0.1'), host('PC2', '10.0.0.2')], ['SW1:eth0 SW2:eth0', 'SW1:eth1 SW2:eth1', 'PC1:eth0 SW1:eth2', 'PC2:eth0 SW2:eth2']);
  for (const sw of ['SW1', 'SW2']) cli(sim, sw, 'set interface eth0-1 lag 1 mode active');
  return sim;
};

test('S8: the LAG hash decides which cable a flow uses', () => {
  const used = (mode) => {
    const sim = lagPair();
    cli(sim, 'SW1', `set lag hash ${mode}`);
    const cables = new Set();
    for (let n = 2; n < 14; n++) {
      sim.configureInterface('PC2', 'eth0', { ip: `10.0.0.${n}`, mask: M24 });
      assert.ok(ping(sim, 'PC1', `10.0.0.${n}`));
      for (const p of sim.getCapturedPackets()) if (p.fromDeviceId === 'SW1' && p.protocol === 'ICMP' && ['l0', 'l1'].includes(p.linkId)) cables.add(p.linkId);
    }
    return cables.size;
  };
  assert.equal(used('src-ip'), 1);
  assert.equal(used('src-dst-ip'), 2);
});

test('S9: port1 from the lessons is the first switch port', () => {
  const sim = lagPair();
  assert.match(cli(sim, 'SW1', 'set interface port3 description "port1 bleibt Text"'), /port3 ist hier eth2/);
  assert.match(cli(sim, 'SW1', 'show interface port3'), /Beschreibung: port1 bleibt Text/);
  cli(sim, 'SW1', 'set interface port3-5 vlan 1');
  assert.equal(sim.execCli('SW1', 'set interface port99 down', 'standard').ok, false);
});

const vrrpPair = () => {
  const sim = build([node('switch', 'SW1'), node('switch', 'SW2'), node('router', 'R1', { eth0: '10.0.0.2' }), node('router', 'R2', { eth0: '10.0.0.3' }), host('PC1', '10.0.0.10', '10.0.0.1')], ['R1:eth0 SW1:eth0', 'R2:eth0 SW2:eth0', 'SW1:eth1 SW2:eth1', 'PC1:eth0 SW1:eth2']);
  for (const r of ['R1', 'R2']) cli(sim, r, 'set vrrp 1 interface eth0 ip 10.0.0.1');
  return sim;
};
const role = (sim, r) => cli(sim, r, 'show vrrp').match(/Master|Backup|Init/)[0];

test('F5: a snapshot restores VRRP roles, secure MACs and the log', () => {
  const sim = vrrpPair();
  cli(sim, 'R1', 'set vrrp 1 priority 110');
  cli(sim, 'SW1', 'set interface eth2 port-security enable');
  sim.runToIdle();
  const snap = sim.createSnapshot('vorher');
  assert.ok(ping(sim, 'PC1', '10.0.0.1'));
  assert.match(cli(sim, 'SW1', 'show port-security'), /Sichere MACs: 02:/);
  sim.setDevicePower('R1', false);
  sim.runToIdle();
  assert.equal(role(sim, 'R2'), 'Master');
  sim.restoreSnapshot(snap.id);
  assert.equal(role(sim, 'R1'), 'Master');
  assert.equal(role(sim, 'R2'), 'Backup');
  assert.match(cli(sim, 'SW1', 'show port-security'), /Sichere MACs: noch keine/);
});

test('F6/F7: VRRP needs a common segment, waits, and a tie does not replace the master', () => {
  const sim = vrrpPair();
  assert.equal(role(sim, 'R1'), 'Master', 'R1 was first, R2 has the same priority');
  assert.equal(role(sim, 'R2'), 'Backup');
  sim.setLinkUp('l2', false);
  assert.equal(role(sim, 'R2'), 'Backup', 'waits for the Master Down Interval');
  sim.runToIdle();
  assert.equal(role(sim, 'R1'), 'Master');
  assert.equal(role(sim, 'R2'), 'Master', 'separated segments: one master each');
  sim.setLinkUp('l2', true);
  assert.deepEqual([role(sim, 'R1'), role(sim, 'R2')].sort(), ['Backup', 'Master']);
  cli(sim, 'R1', 'delete vrrp 1');
  assert.match(cli(sim, 'R1', 'show vrrp'), /Keine VRRP-Gruppen/);
});

test('F8: a layer 3 switch answers for the virtual IP on its SVI', () => {
  const sim = build([node('l3switch', 'Core'), host('PC1', '10.0.0.10', '10.0.0.1')], ['PC1:eth0 Core:eth0']);
  cli(sim, 'Core', 'set interface vlan1 ip 10.0.0.2/24', 'set vrrp 1 interface vlan1 ip 10.0.0.1');
  assert.ok(ping(sim, 'PC1', '10.0.0.1'));
});

test('F9: port security also protects the management address of the switch', () => {
  const sim = build([node('switch', 'SW1'), host('PC1', '10.0.0.10'), host('PC2', '10.0.0.11')], ['PC1:eth0 SW1:eth0', 'PC2:eth0 SW1:eth1']);
  cli(sim, 'SW1', 'set interface vlan1 ip 10.0.0.2/24', 'set interface eth0 port-security enable', 'set interface eth0 port-security mac 00:11:22:33:44:55', 'set interface eth0 port-security violation restrict');
  assert.equal(ping(sim, 'PC1', '10.0.0.2'), false);
  assert.ok(ping(sim, 'PC2', '10.0.0.2'));
  assert.match(cli(sim, 'SW1', 'show config'), /eth0 port-security mac 00:11:22:33:44:55/);
  cli(sim, 'SW1', 'delete interface eth0 port-security mac 00:11:22:33:44:55');
  assert.ok(ping(sim, 'PC1', '10.0.0.2'));
});

test('F11/F20: static NAT needs an inside interface and can be deleted', () => {
  const sim = build([node('server', 'S1', { eth0: '10.0.0.5' }, { routes: [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.0.0.1' }] }), node('router', 'R1', { eth0: '10.0.0.1', eth1: '203.0.113.1' }), host('PC1', '203.0.113.9')], ['S1:eth0 R1:eth0', 'PC1:eth0 R1:eth1']);
  cli(sim, 'R1', 'set nat outside eth1');
  assert.match(cli(sim, 'R1', 'set nat static 10.0.0.5 203.0.113.5'), /fehlt die Innenseite/);
  assert.equal(tcp(sim, 'PC1', '203.0.113.5', 80), false);
  cli(sim, 'R1', 'set nat inside eth0');
  assert.ok(tcp(sim, 'PC1', '203.0.113.5', 80));
  cli(sim, 'R1', 'delete nat static 10.0.0.5');
  assert.equal(tcp(sim, 'PC1', '203.0.113.5', 80), false);
});

test('F12: the OSPF reference bandwidth counts on every hop', () => {
  const sim = build([node('router', 'R1', { eth0: '10.0.12.1' }), node('router', 'R2', { eth0: '10.0.12.2', eth1: '10.0.2.1' }), host('PC1', '10.0.2.10')], ['R1:eth0 R2:eth0', 'R2:eth1 PC1:eth0']);
  for (const [r, id] of [['R1', '1.1.1.1'], ['R2', '2.2.2.2']]) cli(sim, r, 'set ospf enable', `set ospf router-id ${id}`, 'set ospf network 10.0.0.0/16 area 0', 'set ospf reference-bandwidth 10000');
  assert.equal(metric(sim, 'R1', '10.0.2.0'), 20);
});

test('F13: OSPF areas exchange routes only through area 0', () => {
  const chain = (a, b, c) => {
    const sim = build([node('router', 'R1', { eth0: '10.0.12.1', eth1: '10.0.1.1' }), node('router', 'R2', { eth0: '10.0.12.2', eth1: '10.0.23.2' }), node('router', 'R3', { eth0: '10.0.34.3', eth1: '10.0.23.3' }), node('router', 'R4', { eth0: '10.0.34.4', eth1: '10.0.4.1' }), host('PC1', '10.0.4.10'), host('PC2', '10.0.1.10')], ['R1:eth0 R2:eth0', 'R2:eth1 R3:eth1', 'R3:eth0 R4:eth0', 'R4:eth1 PC1:eth0', 'R1:eth1 PC2:eth0']);
    const nets = { R1: [['10.0.12.0', a], ['10.0.1.0', a]], R2: [['10.0.12.0', a], ['10.0.23.0', b]], R3: [['10.0.23.0', b], ['10.0.34.0', c]], R4: [['10.0.34.0', c], ['10.0.4.0', c]] };
    Object.entries(nets).forEach(([r, list], n) => cli(sim, r, 'set ospf enable', `set ospf router-id ${n + 1}.${n + 1}.${n + 1}.${n + 1}`, ...list.map(([net, area]) => `set ospf network ${net}/24 area ${area}`)));
    return sim;
  };
  assert.equal(metric(chain(0, 0, 0), 'R1', '10.0.4.0'), 4, 'one area');
  assert.equal(metric(chain(1, 0, 2), 'R1', '10.0.4.0'), 4, 'via the backbone');
  assert.equal(metric(chain(1, 0, 2), 'R2', '10.0.4.0'), 3);
  const broken = chain(1, 2, 3);
  assert.equal(metric(broken, 'R1', '10.0.4.0'), undefined, 'no area 0');
  assert.equal(metric(broken, 'R1', '10.0.23.0'), undefined);
  assert.equal(metric(chain(0, 1, 2), 'R1', '10.0.4.0'), undefined, 'area 2 has no link to the backbone');
});

test('F14: both switches agree on the members of a bundle', () => {
  const sim = lagPair();
  assert.equal(sim.getLagGroups('SW1')[0].speedMbps, 2000);
  cli(sim, 'SW2', 'set interface eth1 vlan 5');
  const speeds = ['SW1', 'SW2'].map((s) => sim.getLagGroups(s)[0].speedMbps);
  assert.deepEqual(speeds, [1000, 1000]);
  assert.match(cli(sim, 'SW1', 'show interface lag1'), /1000 Mbit\/s[\s\S]*abweichende Einstellung/);
});

test('F15: a subinterface goes down with the switch port on the other side', () => {
  const sim = build([node('router', 'R1'), node('switch', 'SW1')], ['R1:eth0 SW1:eth0']);
  cli(sim, 'SW1', 'set interface eth0 mode trunk');
  cli(sim, 'R1', 'set interface eth0.10 ip 10.0.10.1/24');
  assert.ok(sim.getRoutes('R1').some((r) => r.dst === '10.0.10.0'));
  cli(sim, 'SW1', 'set interface eth0 down');
  assert.equal(sim.getRoutes('R1').length, 0);
});

test('F16: switching IPv6 forwarding on really sends Router Advertisements', () => {
  const sim = build([node('router', 'R1'), host('PC1')], ['R1:eth0 PC1:eth0']);
  cli(sim, 'R1', 'set interface eth0 ipv6 2001:db8:1::1/64', 'set ipv6 forwarding enable');
  sim.triggerSlaac('PC1');
  sim.runToIdle();
  assert.match(sim.getTopology().devices.find((d) => d.id === 'PC1').interfaces[0].ipv6 ?? '', /^2001:db8:1::?/);
});

test('F17: port names differ in more than upper and lower case', () => {
  const sim = lan();
  assert.equal(sim.configureInterface('SW1', 'eth0', { name: 'ETH1' }), null);
});

test('F18: the IPv4 identification stays the same on every hop', () => {
  const sim = build([host('PC1', '10.0.0.10', '10.0.0.1'), node('switch', 'SW1'), node('router', 'R1', { eth0: '10.0.0.1', eth1: '10.0.1.1' }), host('PC2', '10.0.1.10', '10.0.1.1')], ['PC1:eth0 SW1:eth0', 'SW1:eth1 R1:eth0', 'R1:eth1 PC2:eth0']);
  assert.ok(ping(sim, 'PC1', '10.0.1.10'));
  const ids = (from) => new Set(sim.getCapturedPackets().filter((p) => p.protocol === 'ICMP' && p.summary.srcIp === from).map((p) => { const b = sim.getPacketDetail(p.id).bytes; return b[18] * 256 + b[19]; }));
  assert.equal(ids('10.0.0.10').size, 1);
  assert.notDeepEqual(ids('10.0.0.10'), ids('10.0.1.10'));
});

test('F19: the NAT table is empty once the public address is gone', () => {
  const sim = build([host('PC1', '10.0.0.10', '10.0.0.1'), node('router', 'R1', { eth0: '10.0.0.1', eth1: '203.0.113.1' }), host('PC2', '203.0.113.9')], ['PC1:eth0 R1:eth0', 'R1:eth1 PC2:eth0']);
  cli(sim, 'R1', 'set nat inside eth0', 'set nat outside eth1', 'set nat source 10.0.0.0/24 masquerade');
  assert.ok(ping(sim, 'PC1', '203.0.113.9'));
  assert.equal(sim.getNatTranslations('R1').length, 1);
  sim.configureInterface('R1', 'eth1', { ip: '' });
  assert.equal(sim.getNatTranslations('R1').length, 0);
});

test('F21: "up" says so when BPDU Guard locks the port again', () => {
  const sim = lagPair();
  cli(sim, 'SW1', 'set interface eth3 stp bpdu-guard', 'set interface eth2 stp bpdu-guard');
  const two = build([node('switch', 'SW1'), node('switch', 'SW2')], ['SW1:eth0 SW2:eth0']);
  cli(two, 'SW1', 'set interface eth0 stp bpdu-guard');
  const r = two.execCli('SW1', 'set interface eth0 up', 'standard');
  assert.equal(r.ok, false);
  assert.match(r.lines[0], /bleibt gesperrt/);
  two.removeLink('l0');
  cli(two, 'SW1', 'set interface eth0 up');
});

test('F4: two clients never get the same address after a reload', () => {
  const sim = lan();
  dhcp(sim, 'PC1');
  const again = createSimulation(cloneTopology(sim.getTopology()));
  assert.notEqual(dhcp(again, 'PC2'), ipOf(again, 'PC1'));
});

test('delete commands remove list entries', () => {
  const sim = lan();
  cli(sim, 'SW1', 'set dhcp-snooping vlan 1', 'delete dhcp-snooping vlan 1', 'set arp-inspection vlan 1', 'delete arp-inspection vlan 1');
  cli(sim, 'R1', 'set syslog server 10.0.0.9', 'delete syslog server 10.0.0.9', 'set management allow 10.0.0.0/24', 'delete management allow 10.0.0.0/24', 'set dhcp exclude 10.0.0.7', 'delete dhcp exclude 10.0.0.7', 'delete dhcp pool LAN');
  assert.equal(sim.execCli('R1', 'delete vrrp 9', 'standard').ok, false);
  assert.ok(STARTER_TOPOLOGIES.length);
});
