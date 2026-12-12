import test from 'node:test';
import assert from 'node:assert/strict';
import {
  LABS,
  STARTER_TOPOLOGIES,
  cloneTopology,
  computeAutoRackLayout,
  createDefaultDeviceSpec,
  createSimulation,
  evaluateLab,
  generateMac,
  getLabById,
  getLabsForLesson,
  validateTopologyJSON,
} from '../../js/sim/engine/index.js';

function getStarter(id) {
  const entry = STARTER_TOPOLOGIES.find((t) => t.id === id);
  assert.ok(entry, `Starter topology "${id}" must exist`);
  return entry.topology;
}

test('M5 LABS metadata, lesson cross-links, and valid v1 start topologies', () => {
  assert.equal(LABS.length, 11);
  assert.deepEqual(
    LABS.map((l) => l.id),
    [
      'lab-rack-layer1',
      'lab-subnetting',
      'lab-vlan-trunk',
      'lab-intervlan',
      'lab-dhcp-nat',
      'lab-ospf-acl',
      'lab-switch-mgmt',
      'lab-ssh',
      'lab-ipv6',
      'lab-lacp',
      'lab-stp',
    ]
  );

  assert.equal(getLabById('lab-rack-layer1')?.initialView, 'rack');

  for (const lab of LABS) {
    assert.equal(getLabById(lab.id)?.id, lab.id);
    assert.ok(lab.title && lab.subtitle && lab.scenario);
    assert.ok(['Einstieg', 'Mittel', 'Prüfungsnah'].includes(lab.difficulty));
    assert.ok(lab.durationMin >= 5);
    assert.ok(lab.relatedLessons.length >= 2);
    assert.ok(lab.tasks.length >= 3);
    assert.ok(lab.hints.length >= 3);
    assert.equal(lab.maxPoints, 100);
    const pointSum = lab.checks.reduce((s, c) => s + c.points, 0);
    assert.equal(pointSum, 100, `Lab ${lab.id} check points must sum to 100`);

    const valid = validateTopologyJSON(JSON.parse(JSON.stringify(lab.startTopology)));
    assert.equal(valid.ok, true, `Lab ${lab.id} startTopology invalid: ${valid.ok ? '' : valid.error}`);
  }

  assert.equal(getLabById('does-not-exist'), undefined);
  assert.ok(getLabsForLesson('geraete').some((l) => l.id === 'lab-rack-layer1'));
  assert.ok(getLabsForLesson('kabel').some((l) => l.id === 'lab-rack-layer1'));
  assert.ok(getLabsForLesson('cli').some((l) => l.id === 'lab-rack-layer1'));
  assert.ok(getLabsForLesson('subnetting').some((l) => l.id === 'lab-subnetting'));
  assert.ok(getLabsForLesson('vlans').some((l) => l.id === 'lab-vlan-trunk'));
  assert.ok(getLabsForLesson('roas').some((l) => l.id === 'lab-intervlan'));
  assert.ok(getLabsForLesson('dhcp').some((l) => l.id === 'lab-dhcp-nat'));
  assert.ok(getLabsForLesson('ospf').some((l) => l.id === 'lab-ospf-acl'));
  assert.ok(getLabsForLesson('acl').some((l) => l.id === 'lab-ospf-acl'));
});

test('M5 Lab 0 (lab-rack-layer1): starts at 0/100, passes 100/100 after Layer-1/PDU/Fiber/CLI fixes without mutating live sim', () => {
  const lab = getLabById('lab-rack-layer1');
  assert.ok(lab);
  assert.equal(lab.initialView, 'rack');
  assert.equal(lab.tasks.length, 4);
  assert.equal(lab.hints.length, 4);

  const sim = createSimulation(cloneTopology(lab.startTopology));
  const topo = sim.getTopology();
  assert.deepEqual(topo.devices.find((d) => d.id === 'sw-1')?.rack, { rackId: 'rack-1', u: 1, heightU: 1 });
  assert.deepEqual(topo.devices.find((d) => d.id === 'r-1')?.rack, { rackId: 'rack-1', u: 3, heightU: 1 });
  assert.deepEqual(topo.devices.find((d) => d.id === 'srv-1')?.rack, { rackId: 'rack-1', u: 5, heightU: 2 });
  // Out-of-band RS-232 console cable PC1:rs232 <-> R1:con0 works even while SW1 is off and R1:eth0 is down
  assert.equal(sim.getConsoleTarget('pc-1')?.targetDeviceId, 'r-1');

  const initialLogLen = sim.getEventLog().length;
  const initialTime = sim.getTime();

  const before = evaluateLab(sim, lab.id);
  assert.equal(before.passed, false);
  assert.equal(before.score, 0, `Expected initial score 0, got ${before.score}`);
  assert.equal(before.passedCount, 0);
  // Isolation check: evaluating MUST NOT mutate live sim event log or clock
  assert.equal(sim.getEventLog().length, initialLogLen);
  assert.equal(sim.getTime(), initialTime);

  // Step 1: Power on SW1 (PDU / PSU)
  assert.equal(sim.setDevicePower('sw-1', true).ok, true);
  const afterPower = evaluateLab(sim, lab.id);
  assert.equal(afterPower.passed, false);
  assert.equal(afterPower.score, 20);
  assert.equal(afterPower.checks.find((c) => c.id === 'sw1-powered')?.passed, true);

  // Step 2: Repair fiber uplink cable cut (SW1:sfp0 <-> Server1:sfp0)
  assert.equal(sim.setLinkFaults('link-3', { cableCut: false }).ok, true);
  const afterFiber = evaluateLab(sim, lab.id);
  assert.equal(afterFiber.passed, false);
  assert.equal(afterFiber.score, 60);
  assert.equal(afterFiber.checks.find((c) => c.id === 'fiber-uplink-healthy')?.passed, true);
  assert.equal(afterFiber.checks.find((c) => c.id === 'ping-pc1-srv1')?.passed, true);

  // Step 3: Bring up R1:eth0 via CLI (as reachable over RS-232 console)
  const cliRes = sim.execCli('r-1', 'set interface eth0 up');
  assert.equal(cliRes.ok, true, `CLI failed: ${JSON.stringify(cliRes)}`);

  const logLenAfterFix = sim.getEventLog().length;
  const timeAfterFix = sim.getTime();
  const after = evaluateLab(sim, lab.id);
  assert.equal(after.passed, true, `Failed checks: ${JSON.stringify(after.checks.filter((c) => !c.passed))}`);
  assert.equal(after.score, 100);
  assert.equal(after.passedCount, after.totalCount);
  assert.equal(sim.getEventLog().length, logLenAfterFix, 'evaluateLab must not pollute live event log');
  assert.equal(sim.getTime(), timeAfterFix, 'evaluateLab must not advance live sim clock');
});

test('M5 Layer-1 LabCheckKinds: console-connected and link-healthy edge cases', () => {
  const baseLab = getLabById('lab-rack-layer1');
  const sim = createSimulation(cloneTopology(baseLab.startTopology));

  const tempLab = {
    ...baseLab,
    id: '__test-layer1-checks',
    checks: [
      {
        id: 'con-ok',
        label: 'Konsole PC1 -> R1 aktiv',
        points: 50,
        kind: 'console-connected',
        params: { fromDeviceId: 'pc-1', targetDeviceId: 'r-1' },
      },
      {
        id: 'link-by-id',
        label: 'Link-1 aktiv',
        points: 50,
        kind: 'link-healthy',
        params: { linkId: 'link-1', cableType: 'straight' },
      },
    ],
  };

  LABS.push(tempLab);
  try {
    const okRes = evaluateLab(sim, tempLab.id);
    assert.equal(okRes.passed, true);
    assert.equal(okRes.score, 100);

    // Cut console link & disable link-1 -> both checks must fail cleanly
    assert.equal(sim.setLinkFaults('link-4', { cableCut: true }).ok, true);
    assert.equal(sim.setLinkUp('link-1', false), true);
    const failRes = evaluateLab(sim, tempLab.id);
    assert.equal(failRes.passed, false);
    assert.equal(failRes.score, 0);
    assert.equal(failRes.checks[0].passed, false);
    assert.equal(failRes.checks[1].passed, false);
  } finally {
    const idx = LABS.findIndex((l) => l.id === tempLab.id);
    if (idx >= 0) LABS.splice(idx, 1);
  }
});

test('M5 Lab 1 (lab-subnetting): fails initially, passes after fix without mutating live sim', () => {
  const lab = getLabById('lab-subnetting');
  const sim = createSimulation(cloneTopology(lab.startTopology));
  const initialLogLen = sim.getEventLog().length;
  const initialTime = sim.getTime();

  const before = evaluateLab(sim, lab.id);
  assert.equal(before.passed, false);
  assert.ok(before.score < 100, `Expected initial score < 100, got ${before.score}`);
  // Isolation check: evaluating MUST NOT mutate live sim event log or clock
  assert.equal(sim.getEventLog().length, initialLogLen);
  assert.equal(sim.getTime(), initialTime);

  // Student fix: correct PC2 mask to /26 and add return route on R2
  assert.ok(sim.configureInterface('pc-2', 'eth0', { mask: '255.255.255.192' }));
  assert.ok(
    sim.addRoute('r-2', {
      dst: '192.168.10.0',
      mask: '255.255.255.192',
      nextHop: '10.0.0.1',
    })
  );

  const logLenAfterFix = sim.getEventLog().length;
  const after = evaluateLab(sim, lab.id);
  assert.equal(after.passed, true, `Failed checks: ${JSON.stringify(after.checks.filter((c) => !c.passed))}`);
  assert.equal(after.score, 100);
  assert.equal(after.passedCount, after.totalCount);
  assert.equal(sim.getEventLog().length, logLenAfterFix, 'evaluateLab must not pollute live event log');
});

test('M5 Lab 2 (lab-vlan-trunk): fails initially, passes after trunk & VLAN port fix', () => {
  const lab = getLabById('lab-vlan-trunk');
  const sim = createSimulation(cloneTopology(lab.startTopology));

  const before = evaluateLab(sim, lab.id);
  assert.equal(before.passed, false);
  assert.ok(before.score < 100);

  // Student fix: VLANs 10 & 20 on SW2, access ports on SW2, 802.1Q trunks on SW1:eth2 & SW2:eth2
  assert.equal(sim.setVlan('sw-2', 10, 'Technik').ok, true);
  assert.equal(sim.setVlan('sw-2', 20, 'Vertrieb').ok, true);
  assert.equal(sim.configureSwitchport('sw-2', 'eth0', { switchportMode: 'access', accessVlan: 10 }).ok, true);
  assert.equal(sim.configureSwitchport('sw-2', 'eth1', { switchportMode: 'access', accessVlan: 20 }).ok, true);
  assert.equal(
    sim.configureSwitchport('sw-1', 'eth2', { switchportMode: 'trunk', allowedVlans: [1, 10, 20] }).ok,
    true
  );
  assert.equal(
    sim.configureSwitchport('sw-2', 'eth2', { switchportMode: 'trunk', allowedVlans: [1, 10, 20] }).ok,
    true
  );

  const logLenBeforeEval = sim.getEventLog().length;
  const after = evaluateLab(sim, lab.id);
  assert.equal(after.passed, true, `Failed checks: ${JSON.stringify(after.checks.filter((c) => !c.passed))}`);
  assert.equal(after.score, 100);
  assert.equal(sim.getEventLog().length, logLenBeforeEval);
});

test('M5 Lab 3 (lab-intervlan): fails initially, passes after trunk allowed VLANs & eth0.20 fix', () => {
  const lab = getLabById('lab-intervlan');
  const sim = createSimulation(cloneTopology(lab.startTopology));

  const before = evaluateLab(sim, lab.id);
  assert.equal(before.passed, false);
  assert.equal(before.score, 0);

  // Student fix: allow VLAN 20 on SW1:eth2 trunk and create R1 eth0.20 (10.20.0.1/24)
  assert.equal(
    sim.configureSwitchport('sw-1', 'eth2', { switchportMode: 'trunk', allowedVlans: [1, 10, 20] }).ok,
    true
  );
  assert.equal(sim.addSubinterface('r-1', 'eth0', 20, '10.20.0.1', '255.255.255.0').ok, true);

  const logLenBeforeEval = sim.getEventLog().length;
  const after = evaluateLab(sim, lab.id);
  assert.equal(after.passed, true, `Failed checks: ${JSON.stringify(after.checks.filter((c) => !c.passed))}`);
  assert.equal(after.score, 100);
  assert.equal(sim.getEventLog().length, logLenBeforeEval);
});

test('M5 Lab 4 (lab-dhcp-nat): fails initially, passes both before and after live DHCP lease', () => {
  const lab = getLabById('lab-dhcp-nat');
  const sim = createSimulation(cloneTopology(lab.startTopology));

  const before = evaluateLab(sim, lab.id);
  assert.equal(before.passed, false);
  assert.equal(before.score, 0);

  // Student fix: configure DHCP pool + enable NAT/PAT on R1
  assert.equal(
    sim.setDhcpPool('r-1', {
      name: 'LAN-50',
      network: '192.168.50.0',
      mask: '255.255.255.0',
      rangeStart: '192.168.50.100',
      rangeEnd: '192.168.50.200',
      gateway: '192.168.50.1',
      dns: '8.8.8.8',
    }).ok,
    true
  );
  assert.equal(
    sim.configureNat('r-1', {
      enabled: true,
      insideIfaces: ['eth0'],
      outsideIface: 'eth1',
      mode: 'pat',
    }).ok,
    true
  );

  // Case A: Evaluate immediately without student running dhclient live
  const logLenA = sim.getEventLog().length;
  const evalA = evaluateLab(sim, lab.id);
  assert.equal(evalA.passed, true, `Case A failed: ${JSON.stringify(evalA.checks.filter((c) => !c.passed))}`);
  assert.equal(evalA.score, 100);
  assert.equal(sim.getEventLog().length, logLenA);
  // Live PC1 must still not have been mutated by evaluateLab
  assert.equal(sim.getTopology().devices.find((d) => d.id === 'pc-1').interfaces[0].ip, undefined);

  // Case B: Student also acquires DHCP lease live and evaluates again
  assert.equal(sim.requestDhcp('pc-1').ok, true);
  sim.runToIdle();
  const logLenB = sim.getEventLog().length;
  const evalB = evaluateLab(sim, lab.id);
  assert.equal(evalB.passed, true, `Case B failed: ${JSON.stringify(evalB.checks.filter((c) => !c.passed))}`);
  assert.equal(evalB.score, 100);
  assert.equal(sim.getEventLog().length, logLenB);
});

test('M5 Lab 5 (lab-ospf-acl): fails initially, passes after OSPF advertisement & ACL order fix', () => {
  const lab = getLabById('lab-ospf-acl');
  const sim = createSimulation(cloneTopology(lab.startTopology));

  const before = evaluateLab(sim, lab.id);
  assert.equal(before.passed, false);
  assert.ok(before.score < 100);

  // Student fix: advertise 10.0.3.0/24 in OSPF Area 0 on R3 + fix SRV-GUARD ACL order
  assert.equal(
    sim.configureOspf('r-3', {
      enabled: true,
      routerId: '3.3.3.3',
      networks: [
        { network: '10.0.13.0', mask: '255.255.255.252', area: 0 },
        { network: '10.0.23.0', mask: '255.255.255.252', area: 0 },
        { network: '10.0.3.0', mask: '255.255.255.0', area: 0 },
      ],
    }).ok,
    true
  );
  assert.equal(
    sim.setAcl('r-3', 'SRV-GUARD', [
      { action: 'permit', protocol: 'tcp', src: 'any', dst: '10.0.3.20/32', dstPort: 80 },
      { action: 'deny', protocol: 'icmp', src: 'any', dst: '10.0.3.20/32' },
    ]).ok,
    true
  );

  const logLenBeforeEval = sim.getEventLog().length;
  const after = evaluateLab(sim, lab.id);
  assert.equal(after.passed, true, `Failed checks: ${JSON.stringify(after.checks.filter((c) => !c.passed))}`);
  assert.equal(after.score, 100);
  assert.equal(sim.getEventLog().length, logLenBeforeEval);
});

test('M5 setDevicePower: link drop, STP & OSPF failover, frame drop, and diagnoseFailures detection', () => {
  // 1. STP failover when Root Bridge SW1 is powered off
  const stpSim = createSimulation(getStarter('stp-lag'));
  assert.equal(stpSim.getStpState('sw-1').isRoot, true);
  assert.equal(stpSim.getStpState('sw-3').ports.eth1.role, 'BLK');

  assert.equal(stpSim.setDevicePower('sw-1', false).ok, true);
  assert.equal(stpSim.getStpState('sw-1').isRoot, false);
  assert.equal(stpSim.getStpState('sw-1').ports.eth0.state, 'disabled');
  // SW2 & SW3 must elect a new root and unblock the SW2-SW3 link!
  assert.notEqual(stpSim.getStpState('sw-3').rootDeviceId, 'sw-1');
  assert.notEqual(stpSim.getStpState('sw-3').ports.eth1.role, 'BLK');

  // PC1 -> Server1 still works via SW2 -> SW3 after SW1 power loss
  stpSim.ping('pc-1', '10.0.50.20', { count: 1, timeoutMs: 400 });
  const failoverEvs = stpSim.runToIdle();
  const failoverReplies = failoverEvs
    .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-1')
    .flatMap((e) => e.lines)
    .filter((l) => l.includes('64 Bytes von 10.0.50.20'));
  assert.equal(failoverReplies.length, 1, 'Traffic must fail over via SW2-SW3 when SW1 is powered off');

  // diagnoseFailures detects powered-off SW1
  const diags = stpSim.diagnoseFailures();
  const pwrDiag = diags.find((d) => d.title.includes('SW1') && d.title.includes('stromlos'));
  assert.ok(pwrDiag, `Expected power-off diagnosis for SW1, got: ${JSON.stringify(diags)}`);
  assert.ok(pwrDiag.suggestions.some((s) => s.includes('Physisch') || s.includes('PDU')));

  // Powering SW1 back on restores SW1 as Root Bridge
  assert.equal(stpSim.setDevicePower('sw-1', true).ok, true);
  assert.equal(stpSim.getStpState('sw-1').isRoot, true);
  assert.equal(stpSim.getStpState('sw-3').ports.eth1.role, 'BLK');

  // 2. OSPF failover when R2 is powered off and back on
  const ospfSim = createSimulation(getStarter('ospf-acl-ipv6'));
  assert.equal(ospfSim.getOspfNeighbors('r-1').length, 2);
  assert.equal(ospfSim.setDevicePower('r-2', false).ok, true);
  assert.equal(ospfSim.getOspfNeighbors('r-1').length, 1, 'Powering off R2 must drop OSPF adjacency');
  assert.equal(ospfSim.getOspfNeighbors('r-2').length, 0);
  // Powering off an endpoint prevents originating ping and drops incoming frames
  assert.equal(ospfSim.setDevicePower('pc-1', false).ok, true);
  assert.equal(ospfSim.ping('pc-1', '10.0.1.1').ok, false);
  // Power R2 back on -> OSPF adjacency recovers
  assert.equal(ospfSim.setDevicePower('r-2', true).ok, true);
  assert.equal(ospfSim.getOspfNeighbors('r-1').length, 2);

  // 3. Topology validation round-trips powered, powerWatts, redundantPsu
  const topo = ospfSim.getTopology();
  const srv = topo.devices.find((d) => d.id === 'srv-1');
  srv.powerWatts = 350;
  srv.redundantPsu = true;
  const check = validateTopologyJSON(topo);
  assert.equal(check.ok, true);
  const reloaded = createSimulation(check.data).getTopology();
  const srv2 = reloaded.devices.find((d) => d.id === 'srv-1');
  assert.equal(srv2.powerWatts, 350);
  assert.equal(srv2.redundantPsu, true);
  assert.equal(reloaded.devices.find((d) => d.id === 'pc-1').powered, false);
});

test('M5 computeAutoRackLayout packs switches top, routers/FW middle, 2U servers bottom without overlap', () => {
  const topo = {
    schema: 'netzwerk-labor-topo',
    version: 1,
    name: 'Rack-Best-Practice-Test',
    devices: [
      createDefaultDeviceSpec('server', 1, 0, 0),
      createDefaultDeviceSpec('pc', 1, 0, 0),
      createDefaultDeviceSpec('router', 1, 0, 0),
      createDefaultDeviceSpec('switch', 2, 0, 0),
      createDefaultDeviceSpec('firewall', 1, 0, 0),
      createDefaultDeviceSpec('server', 2, 0, 0),
      createDefaultDeviceSpec('l3switch', 1, 0, 0),
      createDefaultDeviceSpec('switch', 1, 0, 0),
      createDefaultDeviceSpec('ap', 1, 0, 0),
    ],
    links: [],
  };

  const layout = computeAutoRackLayout(topo);
  // Non-rackable devices excluded
  assert.equal(layout['pc-1'], undefined);
  assert.equal(layout['ap-1'], undefined);

  // Switches/L3-Switches at top (HE 1..3)
  assert.equal(layout['sw-1'].u, 1);
  assert.equal(layout['sw-1'].heightU, 1);
  assert.equal(layout['sw-2'].u, 2);
  assert.equal(layout['l3sw-1'].u, 3);
  // Router & Firewall in upper-middle (HE 4..5)
  assert.equal(layout['r-1'].u, 4);
  assert.equal(layout['r-1'].heightU, 1);
  assert.equal(layout['fw-1'].u, 5);
  assert.equal(layout['fw-1'].heightU, 1);
  // Heavy 2U servers at bottom (HE 6..7 and HE 8..9)
  assert.equal(layout['srv-1'].u, 6);
  assert.equal(layout['srv-1'].heightU, 2);
  assert.equal(layout['srv-2'].u, 8);
  assert.equal(layout['srv-2'].heightU, 2);

  // Verify zero U overlaps across all placements
  const occupied = new Set();
  for (const [id, slot] of Object.entries(layout)) {
    for (let u = slot.u; u < slot.u + slot.heightU; u++) {
      const key = `${slot.rackId}:${u}`;
      assert.equal(occupied.has(key), false, `Overlap at ${key} for ${id}`);
      occupied.add(key);
    }
  }
});

test('M5 55-device performance benchmark: STP + OSPF convergence & end-to-end ping in < 500 ms', () => {
  // Build 55-device enterprise topology:
  // - 5 OSPF routers (r-1..r-5) in an Area 0 ring
  // - 5 L2 switches (sw-1..sw-5): sw-1..sw-3 in an STP triangle on r-1's LAN, sw-4..sw-5 on r-3's LAN
  // - 40 PCs + 5 Servers = 45 endpoints (5 + 5 + 45 = 55 devices)
  const devices = [];
  const links = [];
  let linkSeq = 1;
  const addLnk = (aDev, aIf, bDev, bIf, speedMbps = 1000) => {
    links.push({
      id: `link-${linkSeq++}`,
      a: { deviceId: aDev, ifaceId: aIf },
      b: { deviceId: bDev, ifaceId: bIf },
      up: true,
      speedMbps,
      latencyMs: 5,
    });
  };

  // Helper to ensure a switch has enough RJ-45 copper ports (eth0..ethN)
  const makeBigSwitch = (idx, copperPortCount, x, y) => {
    const sw = createDefaultDeviceSpec('switch', idx, x, y);
    const seed = 300 + idx;
    let ethNum = 6;
    while (sw.interfaces.filter((i) => i.media === 'rj45-1g').length < copperPortCount) {
      const name = `eth${ethNum}`;
      sw.interfaces.push({
        id: name,
        name,
        mac: generateMac(seed, ethNum + 10),
        up: true,
        media: 'rj45-1g',
        speedMbps: 1000,
      });
      ethNum += 1;
    }
    return sw;
  };

  // 5 Routers in OSPF Area 0 ring
  const routers = [];
  for (let i = 1; i <= 5; i++) {
    const r = createDefaultDeviceSpec('router', i, 150 * i, 100);
    r.ospf = {
      enabled: true,
      routerId: `${i}.${i}.${i}.${i}`,
      networks: [{ network: `10.${i}.0.0`, mask: '255.255.255.0', area: 0 }],
    };
    r.interfaces[0].ip = `10.${i}.0.1`;
    r.interfaces[0].mask = '255.255.255.0';
    routers.push(r);
    devices.push(r);
  }
  // Ring transit links: (1-2), (2-3), (3-4), (4-5), (5-1) using eth1 & eth2
  for (let i = 0; i < 5; i++) {
    const next = (i + 1) % 5;
    const netBase = `10.100.${i + 1}`;
    routers[i].interfaces[1].ip = `${netBase}.1`;
    routers[i].interfaces[1].mask = '255.255.255.252';
    routers[next].interfaces[2].ip = `${netBase}.2`;
    routers[next].interfaces[2].mask = '255.255.255.252';
    routers[i].ospf.networks.push({ network: `${netBase}.0`, mask: '255.255.255.252', area: 0 });
    routers[next].ospf.networks.push({ network: `${netBase}.0`, mask: '255.255.255.252', area: 0 });
    addLnk(routers[i].id, 'eth1', routers[next].id, 'eth2', 1000);
  }

  // 5 Switches: sw-1..sw-3 in STP triangle on R1 (10.1.0.0/24), sw-4..sw-5 on R3 (10.3.0.0/24)
  const sw1 = makeBigSwitch(1, 15, 100, 260);
  sw1.stpPriority = 4096;
  const sw2 = makeBigSwitch(2, 15, 220, 260);
  const sw3 = makeBigSwitch(3, 15, 340, 260);
  const sw4 = makeBigSwitch(4, 15, 500, 260);
  const sw5 = makeBigSwitch(5, 15, 650, 260);
  devices.push(sw1, sw2, sw3, sw4, sw5);

  // STP triangle on R1 LAN
  addLnk(routers[0].id, 'eth0', sw1.id, 'eth0');
  addLnk(sw1.id, 'eth1', sw2.id, 'eth0');
  addLnk(sw1.id, 'eth2', sw3.id, 'eth0');
  addLnk(sw2.id, 'eth1', sw3.id, 'eth1'); // Redundant link -> STP must block one side!

  // R3 LAN with 2 chained switches
  addLnk(routers[2].id, 'eth0', sw4.id, 'eth0');
  addLnk(sw4.id, 'eth1', sw5.id, 'eth0');

  // 25 PCs distributed across sw-1 (eth3..10), sw-2 (eth2..10), sw-3 (eth2..9) on 10.1.0.0/24
  let pcIdx = 1;
  const attachHosts = (sw, startEth, count, subnetOctet, kind) => {
    for (let k = 0; k < count; k++) {
      const idx = kind === 'pc' ? pcIdx++ : k + 1;
      const host = createDefaultDeviceSpec(kind, idx, 40 * idx, 420);
      const hostOctet = kind === 'pc' ? 10 + idx : 200 + idx;
      host.interfaces[0].ip = `10.${subnetOctet}.0.${hostOctet}`;
      host.interfaces[0].mask = '255.255.255.0';
      host.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: `10.${subnetOctet}.0.1` }];
      devices.push(host);
      addLnk(host.id, 'eth0', sw.id, `eth${startEth + k}`);
    }
  };

  attachHosts(sw1, 3, 8, 1, 'pc'); // 8 PCs
  attachHosts(sw2, 2, 9, 1, 'pc'); // 9 PCs
  attachHosts(sw3, 2, 8, 1, 'pc'); // 8 PCs (total 25 on LAN 1)
  attachHosts(sw4, 2, 10, 3, 'pc'); // 10 PCs
  attachHosts(sw5, 1, 5, 3, 'pc'); // 5 PCs (total 40 PCs)
  attachHosts(sw5, 6, 5, 3, 'server'); // 5 Servers (srv-1 = 10.3.0.201)

  assert.equal(devices.length, 55, 'Topology must contain exactly 55 devices');

  const topo55 = {
    schema: 'netzwerk-labor-topo',
    version: 1,
    name: '55-Geräte Performance-Benchmark',
    devices,
    links,
    settings: { dialect: 'standard' },
  };
  { const v = validateTopologyJSON(topo55); assert.equal(v.ok, true, '55-device topology must pass schema validation: ' + (v.ok ? '' : v.error)); }

  const t0 = performance.now();
  const sim = createSimulation(topo55);

  // Verify STP converged (SW1 root, redundant SW2-SW3 link blocked)
  const stp1 = sim.getStpState('sw-1');
  const stp2 = sim.getStpState('sw-2');
  const stp3 = sim.getStpState('sw-3');
  assert.equal(stp1.isRoot, true);
  assert.ok(
    stp2.ports.eth1.role === 'BLK' || stp3.ports.eth1.role === 'BLK',
    'STP must block redundant link in triangle'
  );

  // Verify OSPF converged across 5-router ring
  assert.equal(sim.getOspfNeighbors('r-1').length, 2);
  assert.ok(
    sim.getRoutes('r-1').some((r) => r.dst === '10.3.0.0' && r.source === 'ospf'),
    'R1 must learn 10.3.0.0/24 via OSPF'
  );

  // End-to-end ping across STP LAN -> OSPF core -> remote LAN Server1
  assert.equal(sim.ping('pc-1', '10.3.0.201', { count: 2, intervalMs: 50, timeoutMs: 500 }).ok, true);
  const evs = sim.runToIdle();
  const elapsedMs = performance.now() - t0;

  const replies = evs
    .filter((e) => e.kind === 'cli:output' && e.deviceId === 'pc-1')
    .flatMap((e) => e.lines)
    .filter((l) => l.includes('64 Bytes von 10.3.0.201'));
  assert.equal(replies.length, 2, 'End-to-end ping across 55-device network must receive 2 replies');
  assert.ok(
    elapsedMs < 500,
    `55-device STP+OSPF convergence + end-to-end ping took ${elapsedMs.toFixed(1)} ms (budget: < 500 ms)`
  );
});
