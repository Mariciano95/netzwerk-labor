import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createSimulation,
  STARTER_TOPOLOGIES,
} from '../../js/sim/engine/index.js';

const twoSubnets = STARTER_TOPOLOGIES.find((s) => s.id === 'two-subnets').topology;

test('Linux host shell executes ip, arp, ping, traceroute, ss, nslookup, dig, hostname, clear', () => {
  const sim = createSimulation(twoSubnets);
  assert.equal(sim.getCliPrompt('pc-1'), 'user@pc1:~$ ');

  const addr = sim.execCli('pc-1', 'ip a');
  assert.equal(addr.ok, true);
  assert.ok(addr.lines.some((l) => l.includes('192.168.1.10/24')));

  const route = sim.execCli('pc-1', 'ip r');
  assert.equal(route.ok, true);
  assert.ok(route.lines.some((l) => l.includes('default via 192.168.1.1')));

  // Add and delete a static route
  assert.equal(sim.execCli('pc-1', 'ip route add 10.20.0.0/16 via 192.168.1.1').ok, true);
  assert.ok(sim.getRoutes('pc-1').some((r) => r.dst === '10.20.0.0' && r.prefix === 16));
  assert.equal(sim.execCli('pc-1', 'ip route del 10.20.0.0/16').ok, true);
  assert.equal(sim.getRoutes('pc-1').some((r) => r.dst === '10.20.0.0'), false);

  // Configure IP & link state
  assert.equal(sim.execCli('pc-1', 'ip addr add 192.168.1.15/24 dev eth0').ok, true);
  assert.equal(sim.getTopology().devices.find((d) => d.id === 'pc-1').interfaces[0].ip, '192.168.1.15');
  assert.equal(sim.execCli('pc-1', 'ip link set eth0 down').ok, true);
  assert.equal(sim.getTopology().devices.find((d) => d.id === 'pc-1').interfaces[0].up, false);
  assert.equal(sim.execCli('pc-1', 'ip link set eth0 up').ok, true);

  // DNS helpers and sockets
  const ns = sim.execCli('pc-1', 'nslookup Server1');
  assert.equal(ns.ok, true);
  assert.ok(ns.lines.some((l) => l.includes('192.168.2.20')));

  const dig = sim.execCli('pc-1', 'dig Server1');
  assert.equal(dig.ok, true);
  assert.ok(dig.lines.some((l) => l.includes('192.168.2.20')));

  const ss = sim.execCli('srv-1', 'ss');
  assert.equal(ss.ok, true);
  assert.ok(ss.lines.some((l) => l.includes(':80')));

  // Ping via CLI + ip neigh + arp -a
  const pingRes = sim.execCli('pc-1', 'ping -c 2 192.168.2.20');
  assert.equal(pingRes.ok, true);
  assert.equal(pingRes.async, true);
  sim.runToIdle();

  const neigh = sim.execCli('pc-1', 'ip neigh');
  assert.ok(neigh.lines.some((l) => l.includes('192.168.1.1')));
  const arpA = sim.execCli('pc-1', 'arp -a');
  assert.ok(arpA.lines.some((l) => l.includes('192.168.1.1')));

  // Hostname & clear & completions
  const hn = sim.execCli('pc-1', 'hostname ClientA');
  assert.equal(hn.ok, true);
  assert.equal(hn.prompt, 'user@clienta:~$ ');
  assert.equal(sim.execCli('pc-1', 'clear').clear, true);
  assert.ok(sim.getCliCompletions('pc-1', 'ip r').includes('ip route'));
});

test('Standard vendor-neutral CLI dialect configures router interfaces, routes, and hostname', () => {
  const sim = createSimulation(twoSubnets);
  assert.equal(sim.getCliPrompt('r-1', 'standard'), 'R1# ');
  assert.equal(sim.getDialects().length, 2);

  const showIf = sim.execCli('r-1', 'show interfaces', 'standard');
  assert.equal(showIf.ok, true);
  assert.ok(showIf.lines.some((l) => l.includes('192.168.1.1/24')));

  assert.equal(sim.execCli('r-1', 'set interface eth2 ip 10.50.0.1/24', 'standard').ok, true);
  assert.equal(sim.execCli('r-1', 'set interface eth2 down', 'standard').ok, true);
  assert.equal(sim.execCli('r-1', 'set interface eth2 up', 'standard').ok, true);

  assert.equal(sim.execCli('r-1', 'set route 172.16.0.0/16 via 192.168.2.20', 'standard').ok, true);
  const showRoute = sim.execCli('r-1', 'show ip route', 'standard');
  assert.ok(showRoute.lines.some((l) => l.includes('172.16.0.0/16')));
  assert.equal(sim.execCli('r-1', 'delete route 172.16.0.0/16', 'standard').ok, true);

  const hn = sim.execCli('r-1', 'set hostname Core1', 'standard');
  assert.equal(hn.prompt, 'Core1# ');

  const comps = sim.getCliCompletions('r-1', 'set interface e', 'standard');
  assert.ok(comps.includes('set interface eth0'));
});

test('Classic CLI dialect supports stateful modes, interface config, static routes, and do show', () => {
  const sim = createSimulation(twoSubnets);
  assert.equal(sim.getCliPrompt('r-1', 'classic-cli'), 'R1> ');

  const en = sim.execCli('r-1', 'enable', 'classic-cli');
  assert.equal(en.ok, true);
  assert.equal(en.prompt, 'R1# ');

  const conf = sim.execCli('r-1', 'conf t', 'classic-cli');
  assert.equal(conf.ok, true);
  assert.equal(conf.prompt, 'R1(config)# ');

  const intf = sim.execCli('r-1', 'interface eth2', 'classic-cli');
  assert.equal(intf.ok, true);
  assert.equal(intf.prompt, 'R1(config-if)# ');

  assert.equal(sim.execCli('r-1', 'ip address 10.99.0.1 255.255.255.0', 'classic-cli').ok, true);
  assert.equal(sim.execCli('r-1', 'shutdown', 'classic-cli').ok, true);
  assert.equal(sim.execCli('r-1', 'no shutdown', 'classic-cli').ok, true);

  const doShow = sim.execCli('r-1', 'do show ip interface brief', 'classic-cli');
  assert.equal(doShow.ok, true);
  assert.ok(doShow.lines.some((l) => l.includes('10.99.0.1')));

  const back = sim.execCli('r-1', 'exit', 'classic-cli');
  assert.equal(back.prompt, 'R1(config)# ');

  assert.equal(sim.execCli('r-1', 'ip route 172.20.0.0 255.255.0.0 192.168.2.20', 'classic-cli').ok, true);
  assert.ok(sim.getRoutes('r-1').some((r) => r.dst === '172.20.0.0' && r.prefix === 16));

  const hn = sim.execCli('r-1', 'hostname EdgeR1', 'classic-cli');
  assert.equal(hn.prompt, 'EdgeR1(config)# ');

  assert.equal(sim.execCli('r-1', 'no ip route 172.20.0.0 255.255.0.0', 'classic-cli').ok, true);
  const end = sim.execCli('r-1', 'end', 'classic-cli');
  assert.equal(end.prompt, 'EdgeR1# ');

  const dis = sim.execCli('r-1', 'disable', 'classic-cli');
  assert.equal(dis.prompt, 'EdgeR1> ');

  // Verify completions in user mode
  const comps = sim.getCliCompletions('r-1', 'sh', 'classic-cli');
  assert.ok(comps.includes('show ip route'));
});
