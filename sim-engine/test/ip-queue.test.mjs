import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EventQueue,
  isValidIpv4,
  ipToInt,
  intToIp,
  isValidMask,
  maskToPrefix,
  prefixToMask,
  parseCidr,
  networkAddress,
  broadcastAddress,
  isInSubnet,
  isSameSubnet,
  isLoopbackIp,
  isBroadcastIp,
  generateMac,
  isValidMac,
} from '../../js/sim/engine/index.js';

test('IPv4 validation, integer conversion, and subnet masks', () => {
  assert.equal(isValidIpv4('192.168.1.1'), true);
  assert.equal(isValidIpv4('0.0.0.0'), true);
  assert.equal(isValidIpv4('255.255.255.255'), true);
  assert.equal(isValidIpv4('256.0.0.1'), false);
  assert.equal(isValidIpv4('192.168.01.1'), false);
  assert.equal(isValidIpv4('192.168.1'), false);
  assert.equal(isValidIpv4('abc'), false);

  assert.equal(intToIp(ipToInt('192.168.10.42')), '192.168.10.42');
  assert.equal(intToIp(ipToInt('255.255.255.252')), '255.255.255.252');

  assert.equal(isValidMask('255.255.255.0'), true);
  assert.equal(isValidMask('255.255.255.252'), true);
  assert.equal(isValidMask('0.0.0.0'), true);
  assert.equal(isValidMask('255.255.255.255'), true);
  assert.equal(isValidMask('255.0.255.0'), false);
  assert.equal(isValidMask('255.255.254.1'), false);

  assert.equal(maskToPrefix('255.255.255.0'), 24);
  assert.equal(maskToPrefix('255.255.255.252'), 30);
  assert.equal(maskToPrefix('0.0.0.0'), 0);
  assert.equal(prefixToMask(24), '255.255.255.0');
  assert.equal(prefixToMask(30), '255.255.255.252');
  assert.equal(prefixToMask(0), '0.0.0.0');
});

test('CIDR parsing and subnet membership helpers', () => {
  const cidr = parseCidr('192.168.1.130/25');
  assert.deepEqual(cidr, {
    ip: '192.168.1.130',
    mask: '255.255.255.128',
    prefix: 25,
    network: '192.168.1.128',
  });
  assert.deepEqual(parseCidr('default'), {
    ip: '0.0.0.0',
    mask: '0.0.0.0',
    prefix: 0,
    network: '0.0.0.0',
  });
  assert.equal(parseCidr('192.168.1.1/33'), null);
  assert.equal(parseCidr('192.168.1.1'), null);

  assert.equal(networkAddress('10.0.12.2', '255.255.255.252'), '10.0.12.0');
  assert.equal(broadcastAddress('10.0.12.2', '255.255.255.252'), '10.0.12.3');
  assert.equal(isInSubnet('192.168.1.254', '192.168.1.0', '255.255.255.0'), true);
  assert.equal(isInSubnet('192.168.2.1', '192.168.1.0', '255.255.255.0'), false);
  assert.equal(isSameSubnet('10.0.10.11', '255.255.255.0', '10.0.10.99'), true);
  assert.equal(isLoopbackIp('127.0.0.1'), true);
  assert.equal(isLoopbackIp('10.0.0.1'), false);
  assert.equal(isBroadcastIp('255.255.255.255'), true);
  assert.equal(isBroadcastIp('192.168.1.255', '255.255.255.0'), true);
  assert.equal(isBroadcastIp('192.168.1.10', '255.255.255.0'), false);

  const mac1 = generateMac(101, 0);
  const mac2 = generateMac(101, 1);
  assert.equal(isValidMac(mac1), true);
  assert.ok(mac1.startsWith('02:00:'));
  assert.notEqual(mac1, mac2);
});

test('EventQueue maintains deterministic (timeMs, seq) min-heap ordering', () => {
  const q = new EventQueue();
  const items = [
    { timeMs: 50, seq: 3, id: 'c' },
    { timeMs: 10, seq: 5, id: 'b' },
    { timeMs: 10, seq: 2, id: 'a' },
    { timeMs: 50, seq: 1, id: 'd' },
    { timeMs: 0, seq: 9, id: 'z' },
    { timeMs: 25, seq: 4, id: 'm' },
  ];
  for (const it of items) q.push(it);
  assert.equal(q.size, 6);

  const popped = [];
  while (q.size > 0) popped.push(q.pop().id);
  assert.deepEqual(popped, ['z', 'a', 'b', 'm', 'd', 'c']);
});
