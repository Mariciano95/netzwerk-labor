import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSimulation,
  createDefaultDeviceSpec,
  validateTopologyJSON,
  STARTER_TOPOLOGIES,
} from '../../js/sim/engine/index.js';

const vlanTrunkPreset = STARTER_TOPOLOGIES.find((s) => s.id === 'vlan-trunk').topology;
const stpLagPreset = STARTER_TOPOLOGIES.find((s) => s.id === 'stp-lag').topology;

test('VLAN isolation, per-VLAN MAC learning, clearMacTable, and MAC aging timeout', () => {
  const sim = createSimulation(vlanTrunkPreset);

  // PC1 (10.10.0.10, VLAN 10) pings PC3 (10.10.0.20, VLAN 10) across 802.1Q trunk -> succeeds
  assert.equal(sim.ping('pc-1', '10.10.0.20', { count: 2, intervalMs: 200 }).ok, true);
  const evVlan10 = sim.runToIdle();

  const cli10 = evVlan10.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(cli10.some((l) => l.includes('2 Pakete gesendet, 2 empfangen, 0% Paketverlust')));

  // Strict VLAN isolation: PC2 & PC4 (VLAN 20) MUST NOT receive any packets from VLAN 10!
  const leakedToVlan20 = evVlan10.filter(
    (e) => e.kind === 'packet:rx' && (e.deviceId === 'pc-2' || e.deviceId === 'pc-4')
  );
  assert.equal(leakedToVlan20.length, 0, 'VLAN 20 hosts must never receive VLAN 10 traffic');

  // PC2 (10.20.0.10, VLAN 20) pings PC4 (10.20.0.20, VLAN 20) -> succeeds
  assert.equal(sim.ping('pc-2', '10.20.0.20', { count: 1 }).ok, true);
  const evVlan20 = sim.runToIdle();
  const cli20 = evVlan20.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(cli20.some((l) => l.includes('1 Pakete gesendet, 1 empfangen, 0% Paketverlust')));

  // Strict VLAN isolation in reverse: PC1 & PC3 (VLAN 10) receive 0 packets from VLAN 20
  const leakedToVlan10 = evVlan20.filter(
    (e) => e.kind === 'packet:rx' && (e.deviceId === 'pc-1' || e.deviceId === 'pc-3')
  );
  assert.equal(leakedToVlan10.length, 0, 'VLAN 10 hosts must never receive VLAN 20 traffic');

  // Per-VLAN MAC table entries exist for both VLAN 10 and VLAN 20 on SW1
  const sw1Macs = sim.getMacTable('sw-1');
  assert.ok(sw1Macs.some((m) => m.vlan === 10 && m.iface === 'eth0'), 'SW1 learns PC1 in VLAN 10 on eth0');
  assert.ok(sw1Macs.some((m) => m.vlan === 10 && m.iface === 'eth2'), 'SW1 learns PC3 in VLAN 10 on trunk eth2');
  assert.ok(sw1Macs.some((m) => m.vlan === 20 && m.iface === 'eth1'), 'SW1 learns PC2 in VLAN 20 on eth1');
  assert.ok(sw1Macs.some((m) => m.vlan === 20 && m.iface === 'eth2'), 'SW1 learns PC4 in VLAN 20 on trunk eth2');
  assert.ok(sw1Macs.every((m) => typeof m.expiresAtMs === 'number' && m.expiresAtMs > sim.getTime()));

  // Aging timeout: advancing past 300_000 ms expires all MAC entries
  sim.tick(305_000);
  assert.equal(sim.getMacTable('sw-1').length, 0, 'MAC entries must expire after aging timeout');

  // Re-learn and verify clearMacTable
  sim.ping('pc-1', '10.10.0.20', { count: 1 });
  sim.runToIdle();
  assert.ok(sim.getMacTable('sw-1').length > 0);
  sim.clearMacTable('sw-1');
  assert.equal(sim.getMacTable('sw-1').length, 0);

  // Same-subnet IP on different VLANs still cannot communicate (L2 isolation)
  sim.configureInterface('pc-2', 'eth0', { ip: '10.10.0.99', mask: '255.255.255.0' });
  sim.ping('pc-1', '10.10.0.99', { count: 1, timeoutMs: 1100 });
  const isoEvents = sim.runToIdle();
  const isoLines = isoEvents.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(isoLines.some((l) => l.includes('100% Paketverlust')), 'Hosts in different VLANs cannot reach each other even with same IP subnet');
});

test('802.1Q trunk emits tagged frames for non-native VLAN, untagged for native VLAN, and drops disallowed VLANs', () => {
  const sim = createSimulation(vlanTrunkPreset);

  // VLAN 10 across trunk (nativeVlan = 1) -> tagged: true, vlanId: 10 on link-3; stripped (tagged: false) on access egress
  sim.ping('pc-1', '10.10.0.20', { count: 1 });
  const evTagged = sim.runToIdle();

  const trunkTx = evTagged.filter((e) => e.kind === 'packet:tx' && e.linkId === 'link-3');
  assert.ok(trunkTx.length >= 2, 'Expected frames across trunk link-3');
  assert.ok(
    trunkTx.every((e) => e.packet.tagged === true && e.packet.vlanId === 10),
    'VLAN 10 frames on trunk (native 1) must be 802.1Q tagged'
  );

  const accessTxToPc3 = evTagged.filter(
    (e) => e.kind === 'packet:tx' && e.linkId === 'link-4' && e.toDeviceId === 'pc-3'
  );
  assert.ok(accessTxToPc3.length >= 1);
  assert.ok(
    accessTxToPc3.every((e) => e.packet.tagged === false),
    'Access egress must strip 802.1Q tag (tagged: false)'
  );

  // Native VLAN test: move PC1 & PC3 into VLAN 1 (which equals nativeVlan = 1 on trunk)
  assert.equal(sim.configureSwitchport('sw-1', 'eth0', { accessVlan: 1 }).ok, true);
  assert.equal(sim.configureSwitchport('sw-2', 'eth0', { accessVlan: 1 }).ok, true);
  sim.clearMacTable('sw-1');
  sim.clearMacTable('sw-2');

  sim.ping('pc-1', '10.10.0.20', { count: 1 });
  const evNative = sim.runToIdle();
  const nativeTrunkTx = evNative.filter((e) => e.kind === 'packet:tx' && e.linkId === 'link-3');
  assert.ok(nativeTrunkTx.length >= 2);
  assert.ok(
    nativeTrunkTx.every((e) => e.packet.tagged === false && e.packet.vlanId === 1),
    'Native VLAN 1 frames on trunk must go untagged (tagged: false, vlanId: 1)'
  );

  // Allowed-VLAN drop: disallow VLAN 20 on SW2 trunk ingress (allowed: [1, 10]) while SW1 still sends VLAN 20
  assert.equal(sim.configureSwitchport('sw-2', 'eth2', { allowedVlans: [1, 10] }).ok, true);
  sim.ping('pc-2', '10.20.0.20', { count: 1, timeoutMs: 1100 });
  const evDrop = sim.runToIdle();
  const vlanDrop = evDrop.find(
    (e) =>
      e.kind === 'decision' &&
      e.deviceId === 'sw-2' &&
      e.action === 'vlan-dropped' &&
      e.protocol === '802.1Q'
  );
  assert.ok(vlanDrop, 'SW2 trunk must emit vlan-dropped (802.1Q) for disallowed VLAN 20');
  const dropCli = evDrop.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(dropCli.some((l) => l.includes('100% Paketverlust')));

  // Access port drops 802.1Q tagged frames if trunk sends tagged VLAN 20 into an access port
  assert.equal(sim.configureSwitchport('sw-2', 'eth2', { switchportMode: 'access', accessVlan: 20 }).ok, true);
  sim.ping('pc-2', '10.20.0.20', { count: 1, timeoutMs: 1100 });
  const evAccessDrop = sim.runToIdle();
  const accessTagDrop = evAccessDrop.find(
    (e) =>
      e.kind === 'decision' &&
      e.deviceId === 'sw-2' &&
      e.action === 'vlan-dropped' &&
      e.reason.includes('Access-Port')
  );
  assert.ok(accessTagDrop, 'Access port must drop incoming 802.1Q tagged frames');
});

test('STP Root election, port roles (RP/DP/BLK), loop prevention in triangle, and automatic link-down failover', () => {
  const sim = createSimulation(stpLagPreset);

  const stp1 = sim.getStpState('sw-1');
  const stp2 = sim.getStpState('sw-2');
  const stp3 = sim.getStpState('sw-3');

  assert.equal(sim.getStpState('pc-1'), null, 'Non-switch device returns null for getStpState');
  assert.ok(stp1 && stp2 && stp3);

  // SW1 has priority 4096 -> elected Root Bridge
  assert.equal(stp1.isRoot, true);
  assert.equal(stp1.rootDeviceId, 'sw-1');
  assert.equal(stp1.rootCost, 0);
  assert.equal(stp1.priority, 4096);
  assert.ok(stp1.bridgeId.startsWith('04096.'));
  assert.equal(stp1.ports.eth0.role, 'DP');
  assert.equal(stp1.ports.eth1.role, 'DP');
  assert.equal(stp1.ports.eth2.role, 'DP');
  assert.equal(stp1.ports.eth0.logicalPort, 'lag1');
  assert.equal(stp1.ports.eth1.logicalPort, 'lag1');

  // SW2 reaches Root via 2-link LACP bundle lag1 (cost 3 < single 1G cost 4)
  assert.equal(stp2.isRoot, false);
  assert.equal(stp2.rootDeviceId, 'sw-1');
  assert.equal(stp2.rootPort, 'lag1');
  assert.equal(stp2.rootCost, 3);
  assert.equal(stp2.ports.eth0.role, 'RP');
  assert.equal(stp2.ports.eth1.role, 'RP');
  assert.equal(stp2.ports.eth2.role, 'DP'); // SW2 beats SW3 on SW2-SW3 segment (cost 3 < 4)

  // SW3 reaches Root via eth0 (cost 4), so eth1 (to SW2) MUST be BLK (blocking)!
  assert.equal(stp3.isRoot, false);
  assert.equal(stp3.rootDeviceId, 'sw-1');
  assert.equal(stp3.rootPort, 'eth0');
  assert.equal(stp3.rootCost, 4);
  assert.equal(stp3.ports.eth0.role, 'RP');
  assert.equal(stp3.ports.eth1.role, 'BLK');
  assert.equal(stp3.ports.eth1.state, 'blocking');

  // Loop prevention: broadcast ARP + ping in triangle completes in bounded steps with 0% loss
  assert.equal(sim.ping('pc-1', '10.0.50.20', { count: 2 }).ok, true);
  const events = sim.runToIdle(500);
  assert.equal(sim.getPendingCount(), 0, 'Queue must drain completely (no L2 broadcast storm)');
  const txEvents = events.filter((e) => e.kind === 'packet:tx');
  assert.ok(txEvents.length < 40, `Expected bounded frames in STP triangle, got ${txEvents.length}`);

  // At least one broadcast hit SW3:eth1 (BLK) and was dropped with action 'stp-blocked'
  const stpBlocked = events.find(
    (e) => e.kind === 'decision' && e.deviceId === 'sw-3' && e.action === 'stp-blocked' && e.protocol === 'STP'
  );
  assert.ok(stpBlocked, 'Blocked port SW3:eth1 must drop arriving flooded frames with stp-blocked');
  const pingOut = events.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(pingOut.some((l) => l.includes('2 Pakete gesendet, 2 empfangen, 0% Paketverlust')));

  // Automatic failover: cut SW1-SW3 link (link-3) -> SW3:eth1 flips BLK -> RP (forwarding), MAC tables flush, stp:converge emitted!
  const liveEvents = [];
  const unsub = sim.on((ev) => liveEvents.push(ev));
  assert.equal(sim.setLinkUp('link-3', false), true);
  unsub();

  assert.ok(
    liveEvents.some((e) => e.kind === 'stp:converge' && e.rootDeviceId === 'sw-1'),
    'Cutting link-3 must emit stp:converge'
  );
  assert.ok(
    liveEvents.some((e) => e.kind === 'state:change'),
    'Cutting link-3 must emit state:change'
  );

  const stp3After = sim.getStpState('sw-3');
  assert.equal(stp3After.ports.eth0.role, 'DIS');
  assert.equal(stp3After.ports.eth1.role, 'RP');
  assert.equal(stp3After.ports.eth1.state, 'forwarding');
  assert.equal(stp3After.rootPort, 'eth1');
  assert.equal(stp3After.rootCost, 7); // 3 (lag1) + 4 (SW2-SW3)
  assert.equal(sim.getMacTable('sw-3').length, 0, 'STP topology change must flush MAC table');

  // Ping immediately succeeds via SW2 -> SW3 failover path!
  sim.ping('pc-1', '10.0.50.20', { count: 1 });
  const failEvents = sim.runToIdle();
  const failLines = failEvents.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(failLines.some((l) => l.includes('1 Pakete gesendet, 1 empfangen, 0% Paketverlust')));

  // Re-elect Root Bridge dynamically via setStpConfig (priority 0 on SW2) + atomic validation
  assert.equal(sim.setStpConfig('sw-2', { priority: 1000 }).ok, false, 'Non-multiple of 4096 must fail');
  assert.equal(sim.getStpState('sw-2').priority, 32768);
  assert.equal(sim.setStpConfig('sw-2', { priority: 0 }).ok, true);
  assert.equal(sim.getStpState('sw-2').isRoot, true);
  assert.equal(sim.getStpState('sw-1').rootDeviceId, 'sw-2');
});

test('LACP/Static LAG modes (active+passive up, passive+passive mismatch), STP cost reduction, and single-link failover', () => {
  const sim = createSimulation(stpLagPreset);

  // Initial active+active LAG lag1 between SW1 and SW2 is UP with 2000 Mbps
  let sw1Lags = sim.getLagGroups('sw-1');
  assert.equal(sw1Lags.length, 1);
  assert.equal(sw1Lags[0].name, 'lag1');
  assert.equal(sw1Lags[0].status, 'up');
  assert.equal(sw1Lags[0].speedMbps, 2000);
  assert.deepEqual(sw1Lags[0].activeMembers, ['eth0', 'eth1']);
  assert.equal(sw1Lags[0].peerDeviceId, 'sw-2');
  assert.equal(sim.getStpState('sw-2').ports.eth0.cost, 3, '2x1G LAG lowers STP cost to 3');

  // active + passive -> still UP!
  assert.equal(sim.configureSwitchport('sw-2', 'eth0', { channelGroup: 1, channelMode: 'passive' }).ok, true);
  assert.equal(sim.configureSwitchport('sw-2', 'eth1', { channelGroup: 1, channelMode: 'passive' }).ok, true);
  assert.equal(sim.getLagGroups('sw-2')[0].status, 'up');
  assert.equal(sim.getLagGroups('sw-1')[0].status, 'up');

  // passive + passive -> MISMATCH!
  assert.equal(sim.configureSwitchport('sw-1', 'eth0', { channelGroup: 1, channelMode: 'passive' }).ok, true);
  assert.equal(sim.configureSwitchport('sw-1', 'eth1', { channelGroup: 1, channelMode: 'passive' }).ok, true);
  assert.equal(sim.getLagGroups('sw-1')[0].status, 'mismatch');
  assert.equal(sim.getLagGroups('sw-2')[0].status, 'mismatch');
  assert.equal(sim.getLagGroups('sw-1')[0].speedMbps, 0);
  assert.equal(sim.getStpState('sw-2').ports.eth0.role, 'DIS', 'Mismatched LAG members are disabled in STP');

  // on + active -> MISMATCH; on + on -> UP!
  assert.equal(sim.configureSwitchport('sw-1', 'eth0', { channelGroup: 1, channelMode: 'on' }).ok, true);
  assert.equal(sim.configureSwitchport('sw-1', 'eth1', { channelGroup: 1, channelMode: 'on' }).ok, true);
  assert.equal(sim.getLagGroups('sw-1')[0].status, 'mismatch');

  assert.equal(sim.configureSwitchport('sw-2', 'eth0', { channelGroup: 1, channelMode: 'on' }).ok, true);
  assert.equal(sim.configureSwitchport('sw-2', 'eth1', { channelGroup: 1, channelMode: 'on' }).ok, true);
  assert.equal(sim.getLagGroups('sw-1')[0].status, 'up');
  assert.equal(sim.getLagGroups('sw-2')[0].status, 'up');

  // Verify MAC learning stores logical port 'lag1' and never loops back across sibling LAG member
  sim.ping('pc-1', '10.0.50.20', { count: 1 });
  sim.runToIdle();
  assert.ok(
    sim.getMacTable('sw-1').some((m) => m.iface === 'lag1'),
    'SW1 MAC table must record logical port lag1 for frames arriving over LAG'
  );

  // Failover on single member cable cut (cut link-1 between SW1:eth0 and SW2:eth0)
  assert.equal(sim.setLinkUp('link-1', false), true);
  sw1Lags = sim.getLagGroups('sw-1');
  assert.equal(sw1Lags[0].status, 'up', 'LAG remains UP with 1 surviving member');
  assert.deepEqual(sw1Lags[0].activeMembers, ['eth1']);
  assert.equal(sw1Lags[0].speedMbps, 1000);
  assert.equal(sim.getStpState('sw-2').ports.eth1.cost, 4, 'Single surviving 1G member reverts STP cost to 4');
  assert.equal(sim.getStpState('sw-2').ports.eth0.role, 'DIS');

  // Ping continues working seamlessly over surviving eth1 member!
  sim.ping('pc-1', '10.0.50.20', { count: 1 });
  const lagFailEvents = sim.runToIdle();
  const lagFailLines = lagFailEvents.filter((e) => e.kind === 'cli:output').flatMap((e) => e.lines);
  assert.ok(lagFailLines.some((l) => l.includes('1 Pakete gesendet, 1 empfangen, 0% Paketverlust')));

  // Learned unicast on LAG lag1 emits vlan-dropped (802.1Q) when lag1 disallows frame VLAN
  assert.ok(sim.getMacTable('sw-1').some((m) => m.iface === 'lag1' && m.vlan === 1));
  assert.equal(
    sim.configureSwitchport('sw-1', 'eth1', { switchportMode: 'trunk', allowedVlans: [10] }).ok,
    true
  );
  // Server1 sends unicast ping to PC1 (ARP already cached on Server1) -> hits SW1 with MAC learned on lag1
  sim.ping('srv-1', '10.0.50.10', { count: 1, timeoutMs: 1100 });
  const lagVlanDropEvents = sim.runToIdle();
  const lagVlanDrop = lagVlanDropEvents.find(
    (e) =>
      e.kind === 'decision' &&
      e.deviceId === 'sw-1' &&
      e.action === 'vlan-dropped' &&
      e.protocol === '802.1Q' &&
      e.summary.includes('lag1')
  );
  assert.ok(lagVlanDrop, 'Unavailable LAG egress due to VLAN restriction must emit vlan-dropped / 802.1Q');
});

test('VLAN DB, configureSwitchport atomic validation, and L2 CLI commands in standard & classic-cli dialects', () => {
  const sim = createSimulation(vlanTrunkPreset);

  // VLAN DB operations & protections
  assert.equal(sim.deleteVlan('sw-1', 1).ok, false, 'Deleting VLAN 1 must be forbidden');
  assert.equal(sim.setVlan('sw-1', 5000, 'Invalid').ok, false, 'VLAN > 4094 must fail');
  assert.equal(sim.setVlan('sw-1', 30, 'Gast').ok, true);
  assert.ok(sim.getVlans('sw-1').some((v) => v.id === 30 && v.name === 'Gast'));

  // Atomic validation on configureSwitchport: invalid allowedVlans must not mutate switchportMode
  const beforeEth4 = sim.getTopology().devices.find((d) => d.id === 'sw-1').interfaces[4];
  const badPatch = sim.configureSwitchport('sw-1', 'eth4', {
    switchportMode: 'trunk',
    allowedVlans: [1, 9999],
  });
  assert.equal(badPatch.ok, false);
  const afterEth4 = sim.getTopology().devices.find((d) => d.id === 'sw-1').interfaces[4];
  assert.deepEqual(afterEth4, beforeEth4, 'Failed configureSwitchport must not partially mutate interface');

  // Standard CLI dialect L2 commands
  assert.equal(sim.execCli('sw-1', 'set vlan 40 name Labor', 'standard').ok, true);
  const showVlans = sim.execCli('sw-1', 'show vlans', 'standard');
  assert.equal(showVlans.ok, true);
  assert.ok(showVlans.lines.some((l) => l.includes('40') && l.includes('Labor')));

  assert.equal(sim.execCli('sw-1', 'set interface eth4 mode trunk', 'standard').ok, true);
  assert.equal(sim.execCli('sw-1', 'set interface eth4 trunk native 10', 'standard').ok, true);
  assert.equal(sim.execCli('sw-1', 'set interface eth4 trunk allowed 1,10,40', 'standard').ok, true);
  assert.equal(sim.execCli('sw-1', 'set interface eth4 lag 2 mode active', 'standard').ok, true);
  assert.equal(sim.execCli('sw-1', 'show lag', 'standard').ok, true);
  assert.equal(sim.execCli('sw-1', 'delete interface eth4 lag', 'standard').ok, true);
  assert.equal(sim.execCli('sw-1', 'set stp priority 8192', 'standard').ok, true);
  assert.equal(sim.getStpState('sw-1').priority, 8192);
  assert.equal(sim.execCli('sw-1', 'show stp', 'standard').ok, true);
  assert.equal(sim.execCli('sw-1', 'set stp disable', 'standard').ok, true);
  assert.equal(sim.getStpState('sw-1').enabled, false);
  assert.equal(sim.execCli('sw-1', 'set stp enable', 'standard').ok, true);
  assert.equal(sim.execCli('sw-1', 'delete vlan 40', 'standard').ok, true);
  assert.equal(sim.execCli('sw-1', 'show mac-table vlan 10', 'standard').ok, true);
  assert.equal(sim.execCli('sw-1', 'clear mac-table', 'standard').ok, true);
  assert.ok(sim.getCliCompletions('sw-1', 'show ', 'standard').includes('show vlans'));
  assert.ok(sim.getCliCompletions('sw-1', 'set interface eth0 ', 'standard').includes('set interface eth0 trunk'));

  // Classic CLI dialect L2 commands
  assert.equal(sim.execCli('sw-2', 'enable', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'conf t', 'classic-cli').ok, true);

  const vlanMode = sim.execCli('sw-2', 'vlan 50', 'classic-cli');
  assert.equal(vlanMode.ok, true);
  assert.equal(vlanMode.prompt, 'SW2(config-vlan)# ');
  assert.ok(sim.getCliCompletions('sw-2', 'na', 'classic-cli').includes('name'));
  assert.equal(sim.execCli('sw-2', 'name Verwaltung', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'exit', 'classic-cli').prompt, 'SW2(config)# ');

  assert.equal(sim.execCli('sw-2', 'spanning-tree priority 4096', 'classic-cli').ok, true);
  assert.equal(sim.getStpState('sw-2').priority, 4096);
  assert.equal(sim.execCli('sw-2', 'no spanning-tree', 'classic-cli').ok, true);
  assert.equal(sim.getStpState('sw-2').enabled, false);
  assert.equal(sim.execCli('sw-2', 'spanning-tree enable', 'classic-cli').ok, true);

  assert.equal(sim.execCli('sw-2', 'interface eth5', 'classic-cli').prompt, 'SW2(config-if)# ');
  assert.equal(sim.execCli('sw-2', 'switchport mode trunk', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'switchport trunk native vlan 10', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'switchport trunk allowed vlan 1,10,50', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'channel-group 3 mode passive', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'no channel-group', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'switchport mode access', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'switchport access vlan 50', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'end', 'classic-cli').prompt, 'SW2# ');

  const classicVlanShow = sim.execCli('sw-2', 'show vlan brief', 'classic-cli');
  assert.equal(classicVlanShow.ok, true);
  assert.ok(classicVlanShow.lines.some((l) => l.includes('50') && l.includes('Verwaltung')));

  const classicTrunk = sim.execCli('sw-2', 'show interfaces trunk', 'classic-cli');
  assert.equal(classicTrunk.ok, true);
  assert.ok(classicTrunk.lines.some((l) => l.includes('eth2') && l.includes('802.1q')));

  assert.equal(sim.execCli('sw-2', 'show spanning-tree', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'show etherchannel summary', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'show mac address-table', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'clear mac address-table', 'classic-cli').ok, true);
  assert.ok(sim.getCliCompletions('sw-2', 'show ', 'classic-cli').includes('show spanning-tree'));

  assert.equal(sim.execCli('sw-2', 'conf t', 'classic-cli').ok, true);
  assert.equal(sim.execCli('sw-2', 'no vlan 50', 'classic-cli').ok, true);
  assert.equal(sim.getVlans('sw-2').some((v) => v.id === 50), false);
});

test('M2 TopologyJSON validation accepts M1 & M2 topologies, round-trips L2 fields, and rejects invalid L2 fields', () => {
  // Round-trip M2 presets
  for (const preset of [vlanTrunkPreset, stpLagPreset]) {
    const raw = JSON.parse(JSON.stringify(preset));
    const res = validateTopologyJSON(raw);
    assert.equal(res.ok, true, res.ok ? '' : res.error);
    const sim = createSimulation(res.data);
    assert.deepEqual(sim.getTopology(), res.data);
  }

  // Backward compatibility: M1 topology with NO L2 fields whatsoever stays valid and round-trips identically
  const m1Topo = {
    schema: 'netzwerk-labor-topo',
    version: 1,
    name: 'Legacy M1 Topo',
    devices: [
      {
        id: 'sw-1',
        type: 'switch',
        name: 'SW1',
        x: 100,
        y: 100,
        interfaces: [
          { id: 'eth0', name: 'eth0', mac: '02:00:00:01:00:00', up: true },
        ],
        routes: [],
      },
    ],
    links: [],
  };
  const m1Check = validateTopologyJSON(m1Topo);
  assert.equal(m1Check.ok, true);
  const m1Sim = createSimulation(m1Check.data);
  assert.deepEqual(m1Sim.getTopology(), m1Check.data);
  assert.equal(m1Sim.getStpState('sw-1').enabled, true);
  assert.equal(m1Sim.getStpState('sw-1').priority, 32768);
  assert.deepEqual(m1Sim.getVlans('sw-1'), [{ id: 1, name: 'default' }]);

  // Reject invalid L2 fields
  const sw = createDefaultDeviceSpec('switch', 1, 0, 0);
  const badStpPrio = {
    schema: 'netzwerk-labor-topo',
    version: 1,
    name: 'Bad STP',
    devices: [{ ...sw, stpPriority: 1234 }],
    links: [],
  };
  assert.equal(validateTopologyJSON(badStpPrio).ok, false);

  const badMode = {
    schema: 'netzwerk-labor-topo',
    version: 1,
    name: 'Bad Mode',
    devices: [
      {
        ...sw,
        interfaces: [{ ...sw.interfaces[0], switchportMode: 'hybrid' }],
      },
    ],
    links: [],
  };
  assert.equal(validateTopologyJSON(badMode).ok, false);

  const badVlan = {
    schema: 'netzwerk-labor-topo',
    version: 1,
    name: 'Bad VLAN',
    devices: [{ ...sw, vlans: [{ id: 0, name: 'zero' }] }],
    links: [],
  };
  assert.equal(validateTopologyJSON(badVlan).ok, false);

  const badChannelMode = {
    schema: 'netzwerk-labor-topo',
    version: 1,
    name: 'Bad Channel Mode',
    devices: [
      {
        ...sw,
        interfaces: [{ ...sw.interfaces[0], channelGroup: 1, channelMode: 'desirable' }],
      },
    ],
    links: [],
  };
  assert.equal(validateTopologyJSON(badChannelMode).ok, false);
});
