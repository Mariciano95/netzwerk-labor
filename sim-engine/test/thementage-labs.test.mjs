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
