// Behaviour of the neutral-CLI features: VRRP failover, BPDU Guard,
// port security, DHCP relay, OSPF passive, static NAT, saved config.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STARTER_TOPOLOGIES,
  cloneTopology,
  createDefaultDeviceSpec,
  createSimulation,
} from '../../js/sim/engine/index.js';

const preset = (id) => cloneTopology(STARTER_TOPOLOGIES.find((s) => s.id === id).topology);
const cliLines = (evs, dev) =>
  evs.filter((e) => e.kind === 'cli:output' && e.deviceId === dev).flatMap((e) => e.lines);
const pingOk = (sim, from, to) => {
  sim.clearEventLog();
  sim.ping(from, to, { count: 1, timeoutMs: 600 });
  return cliLines(sim.runToIdle(), from).some((l) => l.includes('64 Bytes von '));
};
const cli = (sim, dev, cmd) => {
  const r = sim.execCli(dev, cmd, 'standard');
  assert.equal(r.ok, true, `${dev}# ${cmd} -> ${r.lines.join(' / ')}`);
  return r.lines.join('\n');
};

function vrrpTopology() {
  const topo = preset('two-subnets');
  const r2 = createDefaultDeviceSpec('router', 2, 0, 0);
  r2.id = 'r-2';
  r2.name = 'R2';
  r2.interfaces[0].ip = '192.168.1.2';
  r2.interfaces[0].mask = '255.255.255.0';
  r2.interfaces[1].ip = '192.168.2.2';
  r2.interfaces[1].mask = '255.255.255.0';
  topo.devices.push(r2);
  topo.links.push(
    { id: 'l-r2a', a: { deviceId: 'r-2', ifaceId: r2.interfaces[0].id }, b: { deviceId: 'sw-1', ifaceId: 'eth2' }, up: true },
    { id: 'l-r2b', a: { deviceId: 'r-2', ifaceId: r2.interfaces[1].id }, b: { deviceId: 'sw-2', ifaceId: 'eth2' }, up: true }
  );
  for (const [id, gw] of [['pc-1', '192.168.1.254'], ['srv-1', '192.168.2.254']]) {
    topo.devices.find((d) => d.id === id).routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: gw }];
  }
  return topo;
}

test('VRRP: higher priority is master, the backup takes over when it fails', () => {
  const sim = createSimulation(vrrpTopology());
  cli(sim, 'r-1', 'set vrrp 1 interface eth0 ip 192.168.1.254');
  cli(sim, 'r-1', 'set vrrp 1 priority 110');
  cli(sim, 'r-1', 'set vrrp 2 interface eth1 ip 192.168.2.254');
  cli(sim, 'r-1', 'set vrrp 2 priority 110');
  cli(sim, 'r-2', 'set vrrp 1 interface eth0 ip 192.168.1.254');
  cli(sim, 'r-2', 'set vrrp 2 interface eth1 ip 192.168.2.254');
  assert.match(cli(sim, 'r-1', 'show vrrp'), /1\s+eth0\s+Master\s+110/);
  assert.match(cli(sim, 'r-2', 'show vrrp'), /1\s+eth0\s+Backup\s+100/);
  assert.match(cli(sim, 'r-2', 'show vrrp detail'), /Master: R1 \(192\.168\.1\.1\)/);

  assert.ok(pingOk(sim, 'pc-1', '192.168.1.254'), 'virtual IP answers');
  assert.ok(pingOk(sim, 'pc-1', '192.168.2.20'), 'routing via the virtual gateway');
  const arp = sim.getArpTable('pc-1').find((e) => e.ip === '192.168.1.254');
  assert.equal(arp?.mac, '00:00:5e:00:01:01');

  sim.setDevicePower('r-1', false);
  // The backup first waits for the Master Down Interval (3 s + 0,609 s skew at priority 100)
  sim.tick(3500);
  assert.match(cli(sim, 'r-2', 'show vrrp'), /1\s+eth0\s+Backup/);
  sim.tick(200);
  assert.match(cli(sim, 'r-2', 'show vrrp'), /1\s+eth0\s+Master/);
  assert.ok(pingOk(sim, 'pc-1', '192.168.2.20'), 'failover keeps the path');

  // Preemption: R1 comes back and takes over again
  sim.setDevicePower('r-1', true);
  assert.match(cli(sim, 'r-1', 'show vrrp'), /1\s+eth0\s+Master/);
});

test('VRRP without preemption keeps the running master', () => {
  const sim = createSimulation(vrrpTopology());
  cli(sim, 'r-2', 'set vrrp 1 interface eth0 ip 192.168.1.254');
  cli(sim, 'r-1', 'set vrrp 1 interface eth0 ip 192.168.1.254');
  cli(sim, 'r-1', 'set vrrp 1 preempt disable');
  cli(sim, 'r-1', 'set vrrp 1 priority 200');
  // R2 became master first; R1 may not take over without preemption
  assert.match(cli(sim, 'r-2', 'show vrrp'), /Master/);
  assert.match(cli(sim, 'r-1', 'show vrrp'), /Backup/);
});

test('BPDU Guard locks a port that hears a switch, set … up releases it', () => {
  const sim = createSimulation(preset('stp-lag'));
  cli(sim, 'sw-2', 'set interface eth3 stp bpdu-guard');
  assert.notEqual(sim.getTopology().devices.find((d) => d.id === 'sw-2').interfaces.find((i) => i.id === 'eth3').ext?.blocked, 'bpdu-guard');
  const out = cli(sim, 'sw-1', 'set interface eth2 stp bpdu-guard');
  assert.match(out, /gesperrt/);
  const port = () => sim.getTopology().devices.find((d) => d.id === 'sw-1').interfaces.find((i) => i.id === 'eth2');
  assert.equal(port().ext.blocked, 'bpdu-guard');
  assert.equal(port().up, false);
  assert.match(cli(sim, 'sw-1', 'show interfaces brief'), /eth2\s+gesp\./);
  cli(sim, 'sw-1', 'set interface eth2 stp bpdu-guard disable');
  cli(sim, 'sw-1', 'set interface eth2 up');
  assert.equal(port().up, true);
  assert.equal(port().ext.blocked, undefined);
});

test('Port security: sticky MAC learned, foreign MAC locks the port', () => {
  const sim = createSimulation(preset('two-subnets'));
  cli(sim, 'sw-1', 'set interface eth0 port-security enable');
  cli(sim, 'sw-1', 'set interface eth0 port-security sticky');
  assert.ok(pingOk(sim, 'pc-1', '192.168.1.1'));
  const pcMac = sim.getTopology().devices.find((d) => d.id === 'pc-1').interfaces[0].mac;
  assert.match(cli(sim, 'sw-1', 'show config'), new RegExp(`port-security mac ${pcMac}`));

  sim.configureInterface('pc-1', 'eth0', { mac: '02:aa:bb:cc:dd:ee' });
  assert.equal(pingOk(sim, 'pc-1', '192.168.1.1'), false);
  assert.match(cli(sim, 'sw-1', 'show port-security'), /gesperrt/);

  // restrict: drop and count, port stays up
  cli(sim, 'sw-1', 'set interface eth0 port-security violation restrict');
  cli(sim, 'sw-1', 'set interface eth0 up');
  assert.equal(pingOk(sim, 'pc-1', '192.168.1.1'), false);
  const p = sim.getTopology().devices.find((d) => d.id === 'sw-1').interfaces.find((i) => i.id === 'eth0');
  assert.equal(p.up, true);
  assert.ok(p.ext.portSecurity.violations >= 2);
});

test('DHCP relay: client gets an address from a server in another subnet', () => {
  const topo = preset('three-routers');
  const pc = topo.devices.find((d) => d.id === 'pc-1');
  delete pc.interfaces[0].ip;
  delete pc.interfaces[0].mask;
  pc.interfaces[0].dhcp = true;
  pc.routes = [];
  const sim = createSimulation(topo);
  cli(sim, 'r-3', 'set dhcp pool LAN10 network 192.168.10.0/24');
  cli(sim, 'r-3', 'set dhcp pool LAN10 range 192.168.10.100 192.168.10.150');
  cli(sim, 'r-3', 'set dhcp pool LAN10 gateway 192.168.10.1');
  cli(sim, 'r-3', 'set dhcp exclude 192.168.10.100-192.168.10.101');

  // Without relay the broadcast stays in the client's subnet
  sim.requestDhcp('pc-1');
  sim.runToIdle();
  assert.equal(sim.getDhcpLeases('r-3').length, 0);

  cli(sim, 'r-1', 'set interface eth0 dhcp-relay 192.168.30.1');
  sim.requestDhcp('pc-1');
  sim.runToIdle();
  const lease = sim.getDhcpLeases('r-3')[0];
  assert.ok(lease, 'lease on the remote server');
  assert.equal(lease.ip, '192.168.10.102');
  const ifc = sim.getTopology().devices.find((d) => d.id === 'pc-1').interfaces[0];
  assert.equal(ifc.ip, '192.168.10.102');
  assert.ok(pingOk(sim, 'pc-1', '192.168.30.20'));
});

test('OSPF passive: network still advertised, no neighbor on that interface', () => {
  const sim = createSimulation(preset('ospf-acl-ipv6'));
  const before = sim.getOspfNeighbors('r-1').length;
  assert.ok(before >= 2);
  cli(sim, 'r-1', 'set ospf passive eth0');
  assert.equal(sim.getOspfNeighbors('r-1').length, before);
  cli(sim, 'r-1', 'set ospf passive eth2');
  assert.equal(sim.getOspfNeighbors('r-1').length, before - 1);
  assert.ok(sim.getRoutes('r-3').some((r) => r.dst === '10.0.1.0' && r.type === 'ospf'), 'passive LAN still advertised');
  assert.match(cli(sim, 'r-1', 'show config'), /set ospf passive eth2/);
});

test('Static NAT maps an inside server to an outside address', () => {
  const sim = createSimulation(preset('three-routers'));
  cli(sim, 'r-3', 'set nat inside eth1');
  cli(sim, 'r-3', 'set nat outside eth0');
  cli(sim, 'r-3', 'set nat static 192.168.30.20 203.0.113.6');
  cli(sim, 'r-2', 'set route 203.0.113.6/32 via 10.0.23.2');
  assert.ok(pingOk(sim, 'r-2', '203.0.113.6'), 'outside address reaches the inside server');
  // Without the mapping the address is unknown
  const sim2 = createSimulation(preset('three-routers'));
  cli(sim2, 'r-2', 'set route 203.0.113.6/32 via 10.0.23.2');
  assert.equal(pingOk(sim2, 'r-2', '203.0.113.6'), false);
});

test('save config, show config saved, interface ranges and IPv6 forwarding', () => {
  const sim = createSimulation(preset('two-subnets'));
  assert.match(cli(sim, 'sw-1', 'show config saved'), /Noch keine/);
  cli(sim, 'sw-1', 'set interface eth3-5 down');
  cli(sim, 'sw-1', 'set interface eth2 description "Drucker Raum 2"');
  cli(sim, 'sw-1', 'save config');
  const saved = cli(sim, 'sw-1', 'show config saved');
  assert.match(saved, /set interface eth4 down/);
  assert.match(saved, /Drucker Raum 2/);
  const bad = sim.execCli('sw-1', 'set interface port9 up', 'standard');
  assert.equal(bad.ok, false);
  assert.match(bad.lines[0], /Vorhanden: eth0/);

  assert.equal(sim.execCli('r-1', 'set route6 2001:db8:3::/64 via fe80::2', 'standard').ok, false);
  cli(sim, 'r-1', 'set route6 2001:db8:3::/64 via fe80::2 dev eth1');
  cli(sim, 'r-1', 'set ipv6 forwarding disable');
  assert.match(cli(sim, 'r-1', 'show config'), /set ipv6 forwarding disable/);

  assert.match(cli(sim, 'sw-1', 'show lldp neighbors'), /eth1\s+R1\s+eth0\s+Router/);
  cli(sim, 'r-1', 'set interface eth0 lldp disabled');
  assert.doesNotMatch(cli(sim, 'sw-1', 'show lldp neighbors'), /R1/);
});
