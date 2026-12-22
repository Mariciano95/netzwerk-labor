// Regression tests for the R5 review findings
import test from 'node:test';
import assert from 'node:assert/strict';
import { STARTER_TOPOLOGIES, createDefaultDeviceSpec, createSimulation, cloneTopology, validateTopologyJSON } from '../../js/sim/engine/index.js';
import { LABS, evaluateLab } from '../../js/sim/engine/labs.js';

const preset = (id) => createSimulation(cloneTopology(STARTER_TOPOLOGIES.find((p) => p.id === id).topology));
const lab = (id) => createSimulation(cloneTopology(LABS.find((l) => l.id === id).startTopology));
const cli = (sim, dev, ...cmds) => {
  for (const cmd of cmds) {
    const r = sim.execCli(dev, cmd, 'standard');
    assert.equal(r.ok, true, `${cmd}: ${r.lines.join(' ')}`);
    sim.runToIdle();
  }
};
const check = (sim, labId, id) => evaluateLab(sim, labId).checks.find((c) => c.id === id);
const pools = (sim) => sim.getTopology().devices.find((d) => d.id === 'r-1').dhcpPools ?? [];

test('interface range with huge numbers is rejected instead of looping forever', () => {
  const sim = preset('two-subnets');
  assert.equal(sim.execCli('sw-1', 'set interface eth9007199254740992-9007199254740993 down', 'standard').ok, false);
});

test('DHCP pool takes all options on one line and rejects bad ones without a partial change', () => {
  const sim = preset('two-subnets');
  cli(sim, 'r-1', 'set dhcp pool LAN network 192.168.7.0/24 gateway 192.168.7.1 dns 8.8.8.8 range 192.168.7.50 192.168.7.60 lease 600');
  const find = () => pools(sim).find((p) => p.name === 'LAN');
  assert.deepEqual(find(), { name: 'LAN', network: '192.168.7.0', mask: '255.255.255.0', rangeStart: '192.168.7.50', rangeEnd: '192.168.7.60', gateway: '192.168.7.1', dns: '8.8.8.8', leaseTimeSec: 600 });
  const before = JSON.stringify(find());
  for (const bad of ['range 10.0.0.1 10.0.0.9', 'range 192.168.7.60 192.168.7.50', 'range 0.0.0.1-255.255.255.254', 'dns 9.9.9.9 quatsch 1', 'gateway 300.1.1.1', '']) {
    assert.equal(sim.execCli('r-1', `set dhcp pool LAN ${bad}`, 'standard').ok, false, bad);
    assert.equal(JSON.stringify(find()), before, bad);
  }
  cli(sim, 'r-1', 'set dhcp pool LAN range 192.168.7.70-192.168.7.80');
  assert.equal(find().rangeStart, '192.168.7.70');
});

test('import rejects malformed ext data and keeps valid ext data', () => {
  const base = STARTER_TOPOLOGIES.find((p) => p.id === 'two-subnets').topology;
  const withExt = (deviceExt, ifaceExt) => {
    const t = cloneTopology(base);
    const r1 = t.devices.find((d) => d.id === 'r-1');
    if (deviceExt !== undefined) r1.ext = deviceExt;
    if (ifaceExt !== undefined) r1.interfaces[0].ext = ifaceExt;
    return validateTopologyJSON(t);
  };
  for (const e of [{ vrrp: {} }, { vrrp: 'kaputt' }, { vrrp: [null] }, { natStatic: [{}] }, { syslog: {} }, [], null, 'x']) {
    assert.equal(withExt(e).ok, false, JSON.stringify(e));
  }
  for (const e of [{ portSecurity: { enabled: true } }, { dhcpRelay: 5 }, { blocked: 'x' }]) {
    assert.equal(withExt(undefined, e).ok, false, JSON.stringify(e));
  }
  assert.equal(withExt({ domain: 'schule.local', natSources: ['10.0.0.0/8'] }, { description: 'LAN', speed: 'auto' }).ok, true);
});

test('everything the CLI writes into ext survives export and import', () => {
  const sim = preset('two-subnets');
  cli(sim, 'r-1', 'set ssh key rsa 2048', 'set user admin password geheim123', 'set management ssh enable', 'set management login local-users', 'set management allow 10.0.0.0/8',
    'set vrrp 1 interface eth0 ip 192.168.1.254', 'set vrrp 1 priority 110', 'set syslog server 192.168.1.5', 'set ntp server 192.168.1.5', 'set interface eth0 description "LAN"', 'save config');
  cli(sim, 'sw-1', 'set interface eth3 port-security enable', 'set dhcp-snooping enable', 'set dhcp-snooping vlan 1', 'set arp-inspection vlan 1');
  assert.equal(sim.execCli('sw-1', 'set dhcp-snooping vlan 5000', 'standard').ok, false);
  assert.equal(sim.execCli('sw-1', 'set arp-inspection vlan 0', 'standard').ok, false);
  const topo = JSON.parse(JSON.stringify(sim.getTopology()));
  const res = validateTopologyJSON(topo);
  assert.equal(res.ok, true, res.error);
  assert.deepEqual(JSON.parse(JSON.stringify(res.data.devices.map((d) => d.ext ?? null))), topo.devices.map((d) => d.ext ?? null));
});

test('lab-ipv6: a static address with the SLAAC flag is not accepted as SLAAC', () => {
  const sim = lab('lab-ipv6');
  assert.equal(check(sim, 'lab-ipv6', 'pc1-slaac').passed, true);
  const pc2 = sim.getTopology().devices.find((d) => d.id === 'pc-2').interfaces[0].id;
  sim.configureIpv6('pc-2', pc2, { ipv6: '2001:db8:b::99/64', slaac: true });
  assert.equal(check(sim, 'lab-ipv6', 'pc2-slaac').passed, false);
  cli(sim, 'r-2', 'set interface eth1 ra-prefix 2001:db8:b::/64');
  assert.equal(check(sim, 'lab-ipv6', 'pc2-slaac').passed, false, 'address was typed in by hand');
});

test('lab-stp: Core-SW needs exactly 4096 and Etage2-SW 32768', () => {
  const sim = lab('lab-stp');
  cli(sim, 'sw-1', 'set stp priority 0');
  cli(sim, 'sw-3', 'set stp priority 8192');
  assert.equal(check(sim, 'lab-stp', 'core-root').passed, false);
  cli(sim, 'sw-1', 'set stp priority 4096');
  assert.equal(check(sim, 'lab-stp', 'core-root').passed, false);
  cli(sim, 'sw-3', 'set stp priority 32768');
  assert.equal(check(sim, 'lab-stp', 'core-root').passed, true);
});

test('set management controls whether SSH and Telnet answer', () => {
  const sim = lab('lab-switch-mgmt');
  cli(sim, 'sw-1', 'set interface vlan1 ip 192.168.1.2/24', 'set route default via 192.168.1.1');
  assert.equal(evaluateLab(sim, 'lab-switch-mgmt').score, 100);
  cli(sim, 'sw-1', 'set management telnet disable');
  assert.equal(evaluateLab(sim, 'lab-switch-mgmt').score, 100, 'turning Telnet off leaves SSH alone');
  cli(sim, 'sw-1', 'set management ssh disable');
  assert.equal(check(sim, 'lab-switch-mgmt', 'admin-ssh-sw1').passed, false);
  cli(sim, 'sw-1', 'set ssh key rsa 2048', 'set management ssh enable', 'set management allow 172.16.0.0/16');
  assert.equal(check(sim, 'lab-switch-mgmt', 'admin-ssh-sw1').passed, false, 'admin network not allowed');
  cli(sim, 'sw-1', 'set management allow 10.0.99.0/24');
  assert.equal(check(sim, 'lab-switch-mgmt', 'admin-ssh-sw1').passed, true);
});

test('DHCP never hands out an address in use, also after a reload', () => {
  const sim = lab('lab-dhcp-nat');
  cli(sim, 'r-1', 'set dhcp pool LAN network 192.168.50.0/24 gateway 192.168.50.1 dns 8.8.8.8 range 192.168.50.100 192.168.50.200');
  sim.requestDhcp('pc-1');
  sim.runToIdle();
  const topo = sim.getTopology();
  const first = topo.devices.find((d) => d.id === 'pc-1').interfaces[0];
  assert.equal(first.ip, '192.168.50.100');
  // Same address held by another host, server state is empty after loading
  topo.devices.find((d) => d.id === 'srv-1' || d.type === 'server').interfaces[0].ip = first.ip;
  const pc = topo.devices.find((d) => d.id === 'pc-1').interfaces[0];
  delete pc.ip; delete pc.mask;
  const again = createSimulation(topo);
  again.requestDhcp('pc-1');
  again.runToIdle();
  assert.equal(again.getTopology().devices.find((d) => d.id === 'pc-1').interfaces[0].ip, '192.168.50.101');
});

test('lab-ssh: a port blocked by the ACL times out, as the hint says', () => {
  const sim = lab('lab-ssh');
  cli(sim, 'r-1', 'delete acl MGMT', 'set acl MGMT deny tcp any any port 23', 'set acl MGMT permit ip any any', 'set interface eth0 acl-in MGMT');
  sim.clearEventLog();
  sim.testTcp('pc-1', '10.0.99.1', 23);
  const text = JSON.stringify(sim.runToIdle().filter((e) => e.kind === 'cli-output' || e.kind === 'cli:output'));
  assert.doesNotMatch(text, /RST/);
  assert.match(text, /Zeitüberschreitung|Timeout/i);
});

test('a topology with many devices still loads from its own file', () => {
  const topo = cloneTopology(STARTER_TOPOLOGIES[0].topology);
  topo.links = [];
  for (const type of ['switch', 'server']) {
    topo.devices = Array.from({ length: 45 }, (_, i) => createDefaultDeviceSpec(type, i + 1, 0, 0));
    const res = validateTopologyJSON(topo);
    assert.equal(res.ok, true, res.error);
  }
});
