// Labs per topic: every topic has all three levels, every new lab starts broken
// and reaches 100 points with exactly the commands its hints teach.
import test from 'node:test';
import assert from 'node:assert/strict';
import { LABS, LAB_TOPICS, cloneTopology, createSimulation, evaluateLab } from '../../js/sim/engine/index.js';

const LEVELS = ['Einstieg', 'Mittel', 'Prüfungsnah'];
const start = (id) => createSimulation(cloneTopology(LABS.find((l) => l.id === id).startTopology));
const run = (sim, dev, ...cmds) => {
  for (const c of cmds) {
    const r = sim.execCli(dev, c, 'standard');
    assert.ok(r.ok, `${dev}: "${c}" → ${r.lines.join(' | ')}`);
    sim.runToIdle();
  }
};
const failed = (res) => res.checks.filter((c) => !c.passed).map((c) => `${c.id}: ${c.detail}`);

const SOLUTIONS = {
  'lab-switch-fault': [
    ['sw-1', 'set interface eth1 up'],
    ['sw-2', 'set interface eth0 vlan 1'],
    ['sw-2', 'set interface eth3 vlan 1'],
    ['sw-2', 'delete route default', 'set route default via 10.3.0.1'],
  ],
  'lab-vlan-exam': [
    ['sw-1', 'set interface eth5 trunk allowed 10,20'],
    ['sw-2', 'set interface eth0 vlan 10'],
    ['l3sw-1', 'set interface vlan20 up'],
    ['pc-4', 'ip route del default', 'ip route add default via 10.20.0.1'],
  ],
  'lab-ospf-basic': [
    ['r-2', 'set ospf router-id 2.2.2.2', 'set ospf network 10.0.12.0/30 area 0', 'set ospf network 10.0.23.0/30 area 0', 'set ospf enable'],
    ['r-3', 'set ospf router-id 3.3.3.3', 'set ospf network 10.0.13.0/30 area 0', 'set ospf network 10.0.23.0/30 area 0', 'set ospf network 10.3.3.0/24 area 0', 'set ospf enable'],
  ],
  'lab-ipv6-basic': [
    ['r-1', 'set interface eth0 ipv6 2001:db8:10::1/64'],
    ['pc-2', 'ip -6 addr add 2001:db8:10::20/64 dev eth0', 'ip -6 route add default via 2001:db8:10::1'],
    ['pc-1', 'ip -6 route add default via 2001:db8:10::1'],
  ],
  'lab-ipv6-exam': [
    ['r-3', 'set interface eth1 ra-prefix 2001:db8:c::/64'],
    ['pc-2', 'slaac'],
    ['r-1', 'delete route6 2001:db8:c::/64', 'set route6 2001:db8:c::/64 via 2001:db8:12::2'],
    ['r-2', 'set ipv6 forwarding enable'],
  ],
  'lab-dhcp-basic': [
    ['r-1', 'set dhcp pool BUERO network 192.168.30.0/24 gateway 192.168.30.1 range 192.168.30.50 192.168.30.99'],
    ['pc-1', 'dhclient'],
    ['pc-2', 'dhclient'],
  ],
  'lab-dhcp-relay': [
    ['r-1', 'set interface eth0 dhcp-relay 10.0.12.2'],
    ['r-2', 'set dhcp pool ETAGE gateway 10.20.1.1'],
    ['pc-1', 'dhclient'],
    ['r-2', 'set nat source 10.20.1.0/24 masquerade'],
  ],
  'lab-acl-basic': [
    ['r-1', 'set acl GAST deny ip 10.2.0.0/24 10.9.0.0/24', 'set acl GAST permit ip any any'],
    ['r-1', 'set interface eth1 acl-in GAST'],
  ],
  'lab-acl-services': [
    ['r-1', 'delete acl DMZ', 'set acl DMZ permit tcp 10.1.0.5/32 10.9.0.20/32 port 22', 'set acl DMZ permit tcp any 10.9.0.20/32 port 80', 'set acl DMZ permit tcp any 10.9.0.20/32 port 443', 'set acl DMZ deny ip any any', 'set interface eth1 acl-out DMZ'],
  ],
  'lab-hardening': [
    ['sw-1', 'set ssh key rsa 2048', 'set management ssh enable'],
    ['sw-1', 'set management telnet disable'],
    ['sw-1', 'set management allow 10.0.99.0/24'],
    ['sw-1', 'set interface eth1 port-security max 1', 'set interface eth1 port-security violation restrict', 'set interface eth1 port-security enable'],
    ['sw-1', 'set interface eth1 stp bpdu-guard'],
  ],
};

test('every topic offers all three levels, ordered from beginner to exam', () => {
  for (const t of LAB_TOPICS) {
    const levels = LABS.filter((l) => l.topic === t.id).map((l) => LEVELS.indexOf(l.difficulty));
    assert.deepEqual([...new Set(levels)], [0, 1, 2], `${t.title}: ${levels}`);
  }
  const order = LABS.map((l) => LAB_TOPICS.findIndex((t) => t.id === l.topic));
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.ok(order.every((i) => i >= 0));
  assert.equal(new Set(LABS.map((l) => l.id)).size, LABS.length);
});

for (const [id, steps] of Object.entries(SOLUTIONS)) {
  test(`${id}: starts broken, solution scores 100`, () => {
    const before = evaluateLab(start(id), id);
    assert.ok(before.score <= 35, `starts with ${before.score}`);
    const sim = start(id);
    for (const [dev, ...cmds] of steps) run(sim, dev, ...cmds);
    const res = evaluateLab(sim, id);
    assert.equal(res.score, 100, failed(res).join('\n'));
  });

  test(`${id}: leaving out any one step does not pass`, () => {
    for (let skip = 0; skip < steps.length; skip++) {
      const sim = start(id);
      steps.forEach(([dev, ...cmds], i) => {
        if (i === skip) return;
        for (const c of cmds) { sim.execCli(dev, c, 'standard'); sim.runToIdle(); }
      });
      assert.equal(evaluateLab(sim, id).passed, false, `passes without step ${skip + 1}: ${steps[skip].join(' · ')}`);
    }
  });

  test(`${id}: every command in the solution appears in the hints`, () => {
    const hints = LABS.find((l) => l.id === id).hints.join(' ');
    for (const [, ...cmds] of steps) for (const c of cmds) assert.ok(hints.includes(`"${c}"`), `hint missing: ${c}`);
  });
}
