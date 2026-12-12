// Labs 7–11: each starts unsolved and reaches 100 points when solved through the CLI.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LABS, cloneTopology, createSimulation, evaluateLab } from '../../js/sim/engine/index.js';

const start = (id) => createSimulation(cloneTopology(LABS.find((l) => l.id === id).startTopology));
const cli = (sim, dev, ...cmds) => {
  for (const c of cmds) {
    const r = sim.execCli(dev, c, 'standard');
    assert.ok(r.ok, `${dev}: "${c}" → ${r.lines.join(' | ')}`);
  }
  sim.runToIdle();
};
const failed = (res) => res.checks.filter((c) => !c.passed).map((c) => `${c.id}: ${c.detail}`).join('\n');

const SOLUTIONS = {
  'lab-switch-mgmt': (sim) => cli(sim, 'sw-1', 'set interface vlan1 ip 192.168.1.2/24', 'set route default via 192.168.1.1'),
  'lab-ssh': (sim) => {
    cli(sim, 'r-1', 'delete acl MGMT', 'set acl MGMT deny tcp any any port 23', 'set acl MGMT permit tcp any any port 22', 'set acl MGMT permit ip any any', 'set interface eth0 acl-in MGMT');
  },
  'lab-ipv6': (sim) => {
    cli(sim, 'r-2', 'set interface eth1 ra-prefix 2001:db8:b::/64', 'set route6 2001:db8:a::/64 via 2001:db8:12::1');
    cli(sim, 'pc-2', 'slaac');
  },
  'lab-lacp': (sim) => cli(sim, 'sw-2', 'set interface eth0 lag 1 mode passive', 'set interface eth1 lag 1 mode passive'),
  'lab-stp': (sim) => {
    cli(sim, 'sw-1', 'set stp priority 4096');
    cli(sim, 'sw-3', 'set stp priority 32768');
  },
};

for (const [id, solve] of Object.entries(SOLUTIONS)) {
  test(`${id}: starts unsolved, solution scores 100`, () => {
    const sim = start(id);
    sim.runToIdle();
    const before = evaluateLab(sim, id);
    assert.equal(before.passed, false);
    assert.ok(before.score <= 50, `start score too high: ${before.score}\n${before.checks.filter((c) => c.passed).map((c) => c.id)}`);
    solve(sim);
    const after = evaluateLab(sim, id);
    assert.equal(after.score, 100, failed(after));
    assert.equal(after.passed, true);
  });
}

test('lab-lacp: two passive ends never negotiate', () => {
  const sim = start('lab-lacp');
  cli(sim, 'sw-1', 'set interface eth0 lag 1 mode passive', 'set interface eth1 lag 1 mode passive');
  cli(sim, 'sw-2', 'set interface eth0 lag 1 mode passive', 'set interface eth1 lag 1 mode passive');
  assert.equal(evaluateLab(sim, 'lab-lacp').passed, false);
});

test('lab-switch-mgmt: without a gateway the admin still cannot reach the switch', () => {
  const sim = start('lab-switch-mgmt');
  cli(sim, 'sw-1', 'set interface vlan1 ip 192.168.1.2/24');
  const res = evaluateLab(sim, 'lab-switch-mgmt');
  assert.equal(res.checks.find((c) => c.id === 'admin-ping-sw1').passed, false);
  assert.equal(res.checks.find((c) => c.id === 'pc2-pc3').passed, true);
});

test('lab-ssh: a catch-all deny breaks the lab instead of solving it', () => {
  const sim = start('lab-ssh');
  cli(sim, 'r-1', 'delete acl MGMT', 'set acl MGMT permit tcp any any port 22', 'set interface eth0 acl-in MGMT');
  const res = evaluateLab(sim, 'lab-ssh');
  assert.equal(res.checks.find((c) => c.id === 'web-ok').passed, false);
});

// R3 review: wrong or incomplete solutions must not score 100.

test('L2 switch with a management SVI never routes transit traffic', () => {
  const sim = start('lab-switch-mgmt');
  cli(sim, 'sw-1', 'set interface vlan1 ip 192.168.1.2/24', 'set route default via 192.168.1.1');
  sim.execCli('pc-2', 'ip route del default', 'standard');
  cli(sim, 'pc-2', 'ip route add default via 192.168.1.2');
  sim.execCli('pc-2', 'ping -c 1 10.0.99.10', 'standard');
  const events = sim.runToIdle();
  const reached = events.some((e) => e.kind === 'decision' && e.deviceId === 'r-1' && e.action === 'forwarded');
  const dropped = events.some((e) => e.kind === 'decision' && e.deviceId === 'sw-1' && e.action === 'dropped' && /Kein IP-Forwarding/.test(e.summary ?? ''));
  assert.equal(reached, false, 'echo request must not reach the admin PC through the L2 switch');
  assert.equal(dropped, true);
});

test('lab-switch-mgmt: management address in VLAN 10 instead of vlan1 does not pass', () => {
  const sim = start('lab-switch-mgmt');
  cli(sim, 'sw-1', 'set interface eth0 vlan 10', 'set interface eth1 vlan 10', 'set interface eth2 vlan 10',
    'set interface vlan10 ip 192.168.1.2/24', 'set route default via 192.168.1.1');
  const res = evaluateLab(sim, 'lab-switch-mgmt');
  assert.equal(res.checks.find((c) => c.id === 'sw1-svi').passed, false);
  assert.ok(res.score < 100);
});

test('an invalid SVI command keeps the existing management address', () => {
  const sim = start('lab-switch-mgmt');
  cli(sim, 'sw-1', 'set interface vlan1 ip 192.168.1.2/24');
  const r = sim.execCli('sw-1', 'set interface vlan4095 ip 192.168.1.2/24', 'standard');
  assert.equal(r.ok, false);
  const svi = sim.getTopology().devices.find((d) => d.id === 'sw-1').interfaces.find((i) => i.isSvi);
  assert.equal(svi?.ip, '192.168.1.2');
});

test('lab-ssh: SSH blocked to the second router address does not pass', () => {
  const sim = start('lab-ssh');
  cli(sim, 'r-1', 'delete acl MGMT', 'set acl MGMT deny tcp any any port 23',
    'set acl MGMT deny tcp any 10.0.50.1/32 port 22', 'set acl MGMT permit ip any any', 'set interface eth0 acl-in MGMT');
  const res = evaluateLab(sim, 'lab-ssh');
  assert.equal(res.checks.find((c) => c.id === 'ssh-ok-far').passed, false);
  assert.ok(res.score < 100);
});

test('lab-ipv6: PC1 starts with a SLAAC address; forgetting SLAAC on PC2 does not pass', () => {
  const sim = start('lab-ipv6');
  const pc1 = sim.getTopology().devices.find((d) => d.id === 'pc-1').interfaces[0];
  assert.match(pc1.ipv6 ?? '', /^2001:db8:a::/);
  cli(sim, 'r-2', 'set interface eth1 ra-prefix 2001:db8:b::/64', 'set route6 2001:db8:a::/64 via 2001:db8:12::1');
  const res = evaluateLab(sim, 'lab-ipv6');
  assert.equal(res.checks.find((c) => c.id === 'pc2-slaac').passed, false);
  assert.ok(res.score < 100);
});

test('lab-lacp: members with different speed are suspended', () => {
  const topo = cloneTopology(LABS.find((l) => l.id === 'lab-lacp').startTopology);
  const sw1 = topo.devices.find((d) => d.id === 'sw-1');
  const lagLinks = topo.links.filter((l) => [l.a, l.b].some((e) => e.deviceId === 'sw-1') && [l.a, l.b].some((e) => e.deviceId === 'sw-2'));
  assert.ok(sw1 && lagLinks.length === 2);
  lagLinks[1].speedMbps = 100;
  const sim = createSimulation(topo);
  SOLUTIONS['lab-lacp'](sim);
  const res = evaluateLab(sim, 'lab-lacp');
  assert.equal(res.passed, false);
  assert.match(res.checks.find((c) => c.id === 'sw1-lag').detail, /Ausgesetzt/);
});

test('lab-lacp: members in different access VLANs are suspended', () => {
  const sim = start('lab-lacp');
  SOLUTIONS['lab-lacp'](sim);
  cli(sim, 'sw-2', 'set interface eth1 vlan 22');
  assert.ok(evaluateLab(sim, 'lab-lacp').score < 100);
});

test('lab-stp: only raising the core priority (Etage2 stays at 4096) does not pass', () => {
  const sim = start('lab-stp');
  cli(sim, 'sw-1', 'set stp priority 4096');
  const res = evaluateLab(sim, 'lab-stp');
  assert.equal(res.checks.find((c) => c.id === 'core-root').passed, false);
});

test('lab-stp: the wrong root really forces a detour (Etage1 uplink to the core blocks)', () => {
  const sim = start('lab-stp');
  sim.runToIdle();
  assert.equal(sim.getStpState('sw-2').ports.eth0.role, 'BLK');
});

test('DHCP pools reject the network and broadcast address', () => {
  const sim = start('lab-ssh');
  const base = { name: 'P', network: '10.0.50.0', mask: '255.255.255.0' };
  assert.equal(sim.setDhcpPool('srv-1', { ...base, rangeStart: '10.0.50.0', rangeEnd: '10.0.50.0' }).ok, false);
  assert.equal(sim.setDhcpPool('srv-1', { ...base, rangeStart: '10.0.50.255', rangeEnd: '10.0.50.255' }).ok, false);
  assert.equal(sim.setDhcpPool('srv-1', { ...base, rangeStart: '10.0.50.100', rangeEnd: '10.0.50.200' }).ok, true);
});

// Operational state (H04, H10)

test('deleting a VLAN takes its management SVI down', () => {
  const sim = start('lab-switch-mgmt');
  cli(sim, 'sw-1', 'set interface eth1 vlan 10', 'set interface eth2 vlan 10', 'set interface vlan10 ip 192.168.1.2/24');
  sim.execCli('pc-2', 'ping -c 1 192.168.1.2', 'standard');
  let ev = sim.runToIdle();
  assert.ok(ev.some((e) => e.kind === 'decision' && e.deviceId === 'pc-2' && /ICMP Reply/i.test(`${e.summary}`)), 'reachable before');
  cli(sim, 'sw-1', 'delete vlan 10');
  sim.resetRuntime?.();
  sim.execCli('pc-2', 'ping -c 1 192.168.1.2', 'standard');
  ev = sim.runToIdle();
  assert.ok(!ev.some((e) => e.kind === 'decision' && e.deviceId === 'pc-2' && /ICMP Reply/i.test(`${e.summary}`)), 'unreachable after delete');
  assert.ok(!sim.getRoutes('sw-1').some((r) => r.source === 'connected'));
});

test('IPv6 connected and static routes leave the table when the link goes down', () => {
  const sim = start('lab-ipv6');
  const link = sim.getTopology().links.find((l) => [l.a.deviceId, l.b.deviceId].includes('r-2') && [l.a.deviceId, l.b.deviceId].includes('r-1'));
  assert.ok(sim.getIpv6Routes('r-1').some((r) => r.dst.startsWith('2001:db8:b::')));
  sim.setLinkUp(link.id, false);
  const r6 = sim.getIpv6Routes('r-1');
  assert.ok(!r6.some((r) => r.dst.startsWith('2001:db8:12::')), 'connected route gone');
  assert.ok(!r6.some((r) => r.dst.startsWith('2001:db8:b::')), 'static route via the dead link gone');
});

test('static IPv4 route disappears when the far-end port is shut down', () => {
  const sim = start('lab-switch-mgmt');
  assert.ok(sim.getRoutes('pc-1').some((r) => r.dst === '0.0.0.0'));
  cli(sim, 'r-1', 'set interface eth1 down');
  assert.ok(!sim.getRoutes('pc-1').some((r) => r.dst === '0.0.0.0'));
});

test('renaming an interface to another interface name is rejected', () => {
  const sim = start('lab-switch-mgmt');
  assert.equal(sim.configureInterface('r-1', 'eth0', { name: 'eth1' }), null);
  assert.ok(sim.configureInterface('r-1', 'eth0', { name: 'wan0' }));
});
