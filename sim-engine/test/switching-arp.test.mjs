import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSimulation,
  STARTER_TOPOLOGIES,
} from '../../js/sim/engine/index.js';

const lanPreset = STARTER_TOPOLOGIES.find((s) => s.id === 'lan-switch').topology;

test('ARP resolution buffers pending packets, learns MACs on switch, and uses unicast thereafter', () => {
  const sim = createSimulation(lanPreset);
  const res = sim.ping('pc-1', '10.0.10.12', { count: 2, intervalMs: 250 });
  assert.equal(res.ok, true);

  const events = sim.runToIdle();

  // ARP request sent by pc-1, reply sent by pc-2
  const arpReq = events.filter(
    (e) => e.kind === 'decision' && e.deviceId === 'pc-1' && e.action === 'arp-request'
  );
  assert.equal(arpReq.length, 1, 'Only 1 ARP request should be needed across 2 pings');

  const arpReply = events.filter(
    (e) => e.kind === 'decision' && e.deviceId === 'pc-2' && e.action === 'arp-reply'
  );
  assert.equal(arpReply.length, 1);

  // Switch sw-1 learned both pc-1 and pc-2 MACs
  const macs = sim.getMacTable('sw-1');
  assert.ok(macs.some((m) => m.ifaceId === 'eth0'), 'SW1 should learn PC1 on eth0');
  assert.ok(macs.some((m) => m.ifaceId === 'eth1'), 'SW1 should learn PC2 on eth1');

  // Switch forwarded unicast frames directly once MACs were learned
  const swForwards = events.filter(
    (e) => e.kind === 'decision' && e.deviceId === 'sw-1' && e.action === 'forwarded'
  );
  assert.ok(swForwards.length >= 4, 'Switch should unicast-forward ICMP echo/reply frames');

  // ARP tables populated on both hosts
  assert.ok(sim.getArpTable('pc-1').some((e) => e.ip === '10.0.10.12'));
  assert.ok(sim.getArpTable('pc-2').some((e) => e.ip === '10.0.10.11'));

  // CLI output confirms 2/2 received
  const cliLines = events.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(cliLines.some((l) => l.includes('2 Pakete gesendet, 2 empfangen, 0% Paketverlust')));
});

test('Hub floods frames to all other active ports (including uninvolved hosts)', () => {
  const sim = createSimulation(lanPreset);
  // Ping PC4 (10.0.10.14) from PC1 (10.0.10.11) — goes through SW1 -> HUB1 -> PC4 & PC5
  sim.ping('pc-1', '10.0.10.14', { count: 1 });
  const events = sim.runToIdle();

  const hubFloods = events.filter(
    (e) => e.kind === 'decision' && e.deviceId === 'hub-1' && e.action === 'flooded'
  );
  assert.ok(hubFloods.length >= 2, 'Hub should flood frames in both directions');

  // PC5 receives flooded unicast frames meant for PC4 and drops them due to foreign MAC
  const pc5ForeignDrop = events.filter(
    (e) =>
      e.kind === 'decision' &&
      e.deviceId === 'pc-5' &&
      e.action === 'dropped' &&
      e.reason.includes('Ziel-MAC')
  );
  assert.ok(pc5ForeignDrop.length >= 1, 'PC5 on the hub segment should receive and drop foreign unicast frames');
});

test('ARP timeout drops buffered packets with German reason', () => {
  const sim = createSimulation(lanPreset);
  sim.ping('pc-1', '10.0.10.99', { count: 1, timeoutMs: 1200 });
  const events = sim.runToIdle();

  const arpTimeoutDrop = events.find(
    (e) =>
      e.kind === 'decision' &&
      e.deviceId === 'pc-1' &&
      e.action === 'dropped' &&
      e.protocol === 'ARP' &&
      e.reason.includes('ARP-Zeitüberschreitung')
  );
  assert.ok(arpTimeoutDrop, 'Expected German ARP timeout drop decision');
});

test('Interface down and Link down drop packets cleanly', () => {
  const sim = createSimulation(lanPreset);
  sim.configureInterface('pc-2', 'eth0', { up: false });
  sim.ping('pc-1', '10.0.10.12', { count: 1, timeoutMs: 1100 });
  const events = sim.runToIdle();

  const rxDrop = events.find(
    (e) => e.kind === 'decision' && e.deviceId === 'pc-2' && e.action === 'dropped' && e.reason.includes('DOWN')
  );
  assert.ok(rxDrop, 'PC2 should drop frames arriving on an administratively down interface');

  const cliLines = events.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(cliLines.some((l) => l.includes('100% Paketverlust')));
});
