import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createDefaultDeviceSpec,
  validateTopologyJSON,
  STARTER_TOPOLOGIES,
  createSimulation,
} from '../../js/sim/engine/index.js';

test('createDefaultDeviceSpec creates realistic interfaces and unique MACs for all 9 types', () => {
  const expected = {
    pc: ['eth0', 'rs232'],
    server: ['eth0', 'eth1', 'sfp0'],
    router: ['eth0', 'eth1', 'eth2', 'sfp0', 'ser0', 'con0'],
    switch: ['eth0', 'eth1', 'eth2', 'eth3', 'eth4', 'eth5', 'sfp0', 'sfp1', 'con0'],
    l3switch: ['eth0', 'eth1', 'eth2', 'eth3', 'eth4', 'eth5', 'sfp0', 'sfp1', 'con0'],
    hub: ['eth0', 'eth1', 'eth2', 'eth3'],
    firewall: ['wan0', 'lan0', 'dmz0', 'con0'],
    ap: ['eth0', 'wlan0'],
    cloud: ['eth0', 'sfp0', 'ser0'],
  };
  const rackable = new Set(['server', 'router', 'switch', 'l3switch', 'firewall']);
  const seenMacs = new Set();
  for (const [type, ifNames] of Object.entries(expected)) {
    const dev = createDefaultDeviceSpec(type, 1, 100, 200);
    assert.equal(dev.type, type);
    assert.deepEqual(
      dev.interfaces.map((i) => i.name),
      ifNames
    );
    if (rackable.has(type)) {
      assert.ok(dev.rack && dev.rack.rackId === 'rack-1' && dev.rack.u >= 1, `Expected default rack for ${type}`);
    } else {
      assert.equal(dev.rack, undefined, `Desktop/non-rack type ${type} should have no default rack`);
    }
    for (const iface of dev.interfaces) {
      assert.ok(iface.mac.startsWith('02:00:'), `MAC should be locally administered: ${iface.mac}`);
      assert.ok(iface.media && iface.speedMbps > 0, `Expected media & speed on ${type}:${iface.name}`);
      assert.equal(seenMacs.has(iface.mac), false, `Duplicate MAC generated: ${iface.mac}`);
      seenMacs.add(iface.mac);
    }
  }
});

test('STARTER_TOPOLOGIES are all valid v1 topologies and round-trip cleanly', () => {
  assert.equal(STARTER_TOPOLOGIES.length, 8);
  assert.deepEqual(
    STARTER_TOPOLOGIES.map((s) => s.id),
    [
      'two-subnets',
      'three-routers',
      'lan-switch',
      'vlan-trunk',
      'stp-lag',
      'roas-intervlan',
      'dhcp-dns-nat',
      'ospf-acl-ipv6',
    ]
  );

  for (const preset of STARTER_TOPOLOGIES) {
    assert.ok(preset.title && preset.subtitle && preset.desc);
    const json = JSON.parse(JSON.stringify(preset.topology));
    const check = validateTopologyJSON(json);
    assert.equal(check.ok, true, `Preset ${preset.id} failed validation: ${check.ok ? '' : check.error}`);

    const sim = createSimulation(check.data);
    const exported = sim.getTopology();
    assert.deepEqual(exported, check.data);
  }
});

test('validateTopologyJSON rejects malformed topologies with German errors', () => {
  assert.equal(validateTopologyJSON(null).ok, false);
  assert.equal(validateTopologyJSON({ schema: 'wrong', version: 1, name: 'x', devices: [], links: [] }).ok, false);
  assert.equal(validateTopologyJSON({ schema: 'netzwerk-labor-topo', version: 2, name: 'x', devices: [], links: [] }).ok, false);

  const pc = createDefaultDeviceSpec('pc', 1, 0, 0);
  // IP without mask
  const badIp = {
    schema: 'netzwerk-labor-topo',
    version: 1,
    name: 'Test',
    devices: [{ ...pc, interfaces: [{ ...pc.interfaces[0], ip: '10.0.0.1' }] }],
    links: [],
  };
  assert.equal(validateTopologyJSON(badIp).ok, false);

  // Self-loop link on same port
  const badLink = {
    schema: 'netzwerk-labor-topo',
    version: 1,
    name: 'Test',
    devices: [pc],
    links: [
      { id: 'l1', a: { deviceId: pc.id, ifaceId: 'eth0' }, b: { deviceId: pc.id, ifaceId: 'eth0' }, up: true },
    ],
  };
  assert.equal(validateTopologyJSON(badLink).ok, false);

  // Unknown dialect
  const badDialect = {
    schema: 'netzwerk-labor-topo',
    version: 1,
    name: 'Test',
    devices: [],
    links: [],
    settings: { dialect: 'unknown' },
  };
  assert.equal(validateTopologyJSON(badDialect).ok, false);
});

test('configureInterface validates atomically and never leaves invalid partial state', () => {
  const sim = createSimulation(STARTER_TOPOLOGIES[0].topology);
  // r-1 eth2 starts unconfigured (no IP/mask)
  const before = sim.getTopology();

  // Valid IP with invalid non-contiguous mask must return null without mutating
  assert.equal(
    sim.configureInterface('r-1', 'eth2', { ip: '10.1.2.1', mask: '255.0.255.0' }),
    null
  );
  assert.deepEqual(sim.getTopology(), before);
  assert.equal(validateTopologyJSON(sim.getTopology()).ok, true);

  // Valid IP without mask on an unconfigured interface must return null without mutating
  assert.equal(
    sim.configureInterface('r-1', 'eth2', { ip: '10.1.2.1' }),
    null
  );
  assert.deepEqual(sim.getTopology(), before);

  // Invalid MAC alongside valid IP/mask must return null without mutating
  assert.equal(
    sim.configureInterface('r-1', 'eth2', { ip: '10.1.2.1', mask: '255.255.255.0', mac: 'not-a-mac' }),
    null
  );
  assert.deepEqual(sim.getTopology(), before);

  // Valid IP + mask succeeds and remains valid
  const okIf = sim.configureInterface('r-1', 'eth2', { ip: '10.1.2.1', mask: '255.255.255.0' });
  assert.equal(okIf?.ip, '10.1.2.1');
  assert.equal(okIf?.mask, '255.255.255.0');
  assert.equal(validateTopologyJSON(sim.getTopology()).ok, true);

  // Clearing IP alone also clears mask cleanly
  const cleared = sim.configureInterface('r-1', 'eth2', { ip: undefined });
  assert.equal(cleared?.ip, undefined);
  assert.equal(cleared?.mask, undefined);
  assert.equal(validateTopologyJSON(sim.getTopology()).ok, true);
});
