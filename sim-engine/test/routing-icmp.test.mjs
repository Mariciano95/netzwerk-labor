import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSimulation,
  STARTER_TOPOLOGIES,
} from '../../js/sim/engine/index.js';

const twoSubnets = STARTER_TOPOLOGIES.find((s) => s.id === 'two-subnets').topology;
const threeRouters = STARTER_TOPOLOGIES.find((s) => s.id === 'three-routers').topology;

test('two-subnets preset supports immediate ping and traceroute across R1', () => {
  const sim = createSimulation(twoSubnets);
  const res = sim.ping('pc-1', '192.168.2.20', { count: 4 });
  assert.equal(res.ok, true);
  const events = sim.runToIdle();

  const cliLines = events.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(cliLines.some((l) => l.includes('4 Pakete gesendet, 4 empfangen, 0% Paketverlust')));

  // Now run traceroute
  const traceRes = sim.traceroute('pc-1', '192.168.2.20');
  assert.equal(traceRes.ok, true);
  const traceEvents = sim.runToIdle();
  const traceLines = traceEvents.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(traceLines.some((l) => l.includes('192.168.1.1')), 'Hop 1 should be R1 (192.168.1.1)');
  assert.ok(traceLines.some((l) => l.includes('192.168.2.20') && l.includes('Ziel erreicht')));
});

test('three-routers preset executes 3-hop static routing, TTL decrement, and deterministic traceroute', () => {
  const runOnce = () => {
    const sim = createSimulation(threeRouters);
    sim.traceroute('pc-1', '192.168.30.20');
    const evs = sim.runToIdle();
    return { sim, evs };
  };

  const runA = runOnce();
  const runB = runOnce();

  // 100% deterministic event stream
  assert.deepEqual(runA.evs, runB.evs);

  const lines = runA.evs.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(lines.some((l) => l.includes('192.168.10.1')), 'Hop 1 = R1');
  assert.ok(lines.some((l) => l.includes('10.0.12.2')), 'Hop 2 = R2');
  assert.ok(lines.some((l) => l.includes('10.0.23.2')), 'Hop 3 = R3');
  assert.ok(lines.some((l) => l.includes('192.168.30.20') && l.includes('Ziel erreicht')), 'Hop 4 = Server1');

  // Verify TTL exceeded decisions occurred on R1, R2, R3
  const ttlDrops = runA.evs.filter((e) => e.kind === 'decision' && e.action === 'ttl-exceeded');
  assert.deepEqual(
    ttlDrops.map((e) => e.deviceId),
    ['r-1', 'r-2', 'r-3']
  );
});

test('Longest Prefix Match selects the most specific route', () => {
  const sim = createSimulation(threeRouters);
  // Add a broader /16 route pointing to a dead next-hop and a specific /25 pointing correctly to 10.0.12.2
  sim.addRoute('r-1', { dst: '192.168.0.0', mask: '255.255.0.0', nextHop: '192.168.10.254' });
  sim.addRoute('r-1', { dst: '192.168.30.0', mask: '255.255.255.128', nextHop: '10.0.12.2' });

  const routes = sim.getRoutes('r-1');
  const idx25 = routes.findIndex((r) => r.dst === '192.168.30.0' && r.prefix === 25);
  const idx24 = routes.findIndex((r) => r.dst === '192.168.30.0' && r.prefix === 24);
  const idx16 = routes.findIndex((r) => r.dst === '192.168.0.0' && r.prefix === 16);
  assert.ok(idx25 !== -1 && idx24 !== -1 && idx16 !== -1);
  assert.ok(idx25 < idx24 && idx24 < idx16, 'Routes must be ordered longest prefix first');

  sim.ping('pc-1', '192.168.30.20', { count: 1 });
  const events = sim.runToIdle();
  const r1Forward = events.find(
    (e) => e.kind === 'decision' && e.deviceId === 'r-1' && e.action === 'forwarded' && e.packet.dstIp === '192.168.30.20'
  );
  assert.ok(r1Forward, 'R1 should forward packet');
  assert.ok(r1Forward.reason.includes('192.168.30.0/25'), `Expected /25 LPM match, got: ${r1Forward.reason}`);
});

test('Link down mid-path triggers dropped decision and ICMP unreachable', () => {
  const sim = createSimulation(threeRouters);
  // Bring down R1 <-> R2 link (link-2)
  assert.equal(sim.setLinkUp('link-2', false), true);
  sim.ping('pc-1', '192.168.30.20', { count: 1, timeoutMs: 1000 });
  const events = sim.runToIdle();

  // The connected/static route over the dead link disappears, so R1 has no route
  const r1Drop = events.find(
    (e) => e.kind === 'decision' && e.deviceId === 'r-1' && (e.action === 'unreachable' || e.action === 'dropped')
  );
  assert.ok(r1Drop, 'R1 should drop transit packet when outgoing link is down');
  assert.ok(
    !sim.getRoutes('r-1').some((r) => r.dst === '10.0.12.0' && r.type === 'connected'),
    'Connected route over a down link must be removed'
  );

  const cliLines = events.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(
    cliLines.some((l) => l.includes('Ziel nicht erreichbar') || l.includes('100% Paketverlust'))
  );
});

test('Step-by-step execution, tick(), resetRuntime(), and event subscription work', () => {
  const sim = createSimulation(twoSubnets);
  const received = [];
  const unsub = sim.on((ev) => received.push(ev));

  sim.ping('pc-1', '192.168.2.20', { count: 1 });
  assert.ok(sim.getPendingCount() > 0);

  const step1 = sim.step();
  assert.ok(step1.length > 0);
  assert.ok(received.length >= step1.length);

  sim.tick(50);
  assert.ok(sim.getTime() >= 50);

  sim.runToIdle();
  assert.equal(sim.getPendingCount(), 0);

  unsub();
  const countBefore = received.length;
  sim.resetRuntime();
  assert.equal(received.length, countBefore, 'Unsubscribed listener should not receive events');
  assert.equal(sim.getTime(), 0);
  assert.equal(sim.getArpTable('pc-1').length, 0);
});
