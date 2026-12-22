// Runs every device command shown in the course's terminal boxes through the
// simulator's Standard CLI. Each terminal block gets a fresh small topology
// whose devices carry the simulator's own port names (switches: eth0 to eth23).
// A command is expected to fail only when the lesson itself shows an error
// right after it ("Fehler…", "%…", "Verwendung…").
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSimulation, createDefaultDeviceSpec, validateTopologyJSON } from '../../js/sim/engine/index.js';

// Repository: <root>/labor + /js · published package: <root>/js
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LABOR_JS = [join(ROOT, 'labor', 'js') + '/', join(ROOT, 'js') + '/'].find((d) => existsSync(d + 'course.js'));
const FILES = [
  'course.js',
  'lessons-more.js',
  'protocols.js',
  'app.js',
  ...readdirSync(LABOR_JS + 'lessons').filter((f) => f.endsWith('.js')).map((f) => 'lessons/' + f),
];
const PROMPT = /^((?:R|SW|S|L3SW|Core|Dist|Acc)\w*)#\s+(.*)$/;
const BAD_OUTPUT = /Unbekannt|unbekannt|nicht gefunden|Verwendung|Ungültig|ungültig|nicht erkannt/;

function stringArrays(src) {
  const out = [];
  const re = /\[\s*(?:'(?:[^'\\\n]|\\.)*'\s*,\s*)*'(?:[^'\\\n]|\\.)*'\s*,?\s*\]/g;
  for (const m of src.matchAll(re)) {
    let arr;
    try {
      arr = Function(`"use strict"; return (${m[0]});`)();
    } catch {
      continue;
    }
    if (arr.some((l) => PROMPT.test(l))) out.push(arr);
  }
  return out;
}

function kindOf(name) {
  if (/^(L3|Core)/.test(name)) return 'l3switch';
  if (/^(SW|S\d|Acc|Dist)/.test(name)) return 'switch';
  return 'router';
}

function makeIface(template, name, idx, seed) {
  const hex = (n) => n.toString(16).padStart(2, '0');
  return {
    ...JSON.parse(JSON.stringify(template)),
    id: name,
    name,
    mac: `02:00:${hex(seed)}:00:00:${hex(idx)}`,
  };
}

function buildTopology(deviceNames) {
  const devices = [];
  const links = [];
  const hub = createDefaultDeviceSpec('switch', 99, 0, 0);
  hub.id = 'hub';
  hub.name = 'HUB';
  hub.stpEnabled = false;
  delete hub.rack;
  const hubTemplate = hub.interfaces.find((i) => i.media !== 'console');
  hub.interfaces = Array.from({ length: 48 }, (_, i) => makeIface(hubTemplate, `h${i}`, i, 0xee));
  let hubPort = 0;
  deviceNames.forEach((name, n) => {
    const kind = kindOf(name);
    const dev = createDefaultDeviceSpec(kind, n + 1, 0, 0);
    dev.id = name;
    dev.name = name;
    const tpl = dev.interfaces.find((i) => i.media !== 'console');
    delete tpl.ip;
    delete tpl.mask;
    const names = Array.from({ length: kind === 'router' ? 4 : 24 }, (_, i) => `eth${i}`);
    dev.interfaces = names.map((nm, i) => makeIface(tpl, nm, i, n + 1));
    for (const nm of kind === 'router' ? ['eth0', 'eth1', 'eth2', 'eth3'] : ['eth0', 'eth1']) {
      links.push({ id: `l-${name}-${nm}`, a: { deviceId: name, ifaceId: nm }, b: { deviceId: 'hub', ifaceId: `h${hubPort++}` }, up: true });
    }
    devices.push(dev);
  });
  devices.push(hub);
  return { name: 'lesson-check', devices, links };
}

const blocks = [];
for (const f of FILES) {
  const src = readFileSync(LABOR_JS + f, 'utf8');
  for (const arr of stringArrays(src)) blocks.push({ file: f, lines: arr });
}

test('lesson terminal blocks were found', () => {
  assert.ok(blocks.length >= 25, `only ${blocks.length} terminal blocks found`);
});

test('every lesson command runs in the Standard CLI', () => {
  const failures = [];
  let count = 0;
  // One simulation per lesson file: blocks build on each other in reading order
  const byFile = new Map();
  for (const b of blocks) {
    const list = byFile.get(b.file) ?? [];
    list.push(b);
    byFile.set(b.file, list);
  }
  for (const [file, fileBlocks] of byFile) {
    const names = new Set();
    for (const b of fileBlocks) for (const l of b.lines) { const m = PROMPT.exec(l); if (m) names.add(m[1]); }
    const sim = createSimulation(buildTopology([...names]));
    for (const { lines } of fileBlocks) {
    const steps = [];
    lines.forEach((l, i) => {
      const m = PROMPT.exec(l);
      if (!m) return;
      const cmd = m[2].trim();
      if (!cmd || cmd.includes('…') || /<[^>]+>/.test(cmd)) return;
      const next = lines[i + 1] ?? '';
      const expectError = !PROMPT.test(next) && /^(Fehler|%|Verwendung)/.test(next.trim());
      steps.push({ dev: m[1], cmd, expectError });
    });
    for (const s of steps) {
      count++;
      const r = sim.execCli(s.dev, s.cmd, 'standard');
      if (r.async) sim.runToIdle();
      const text = (r.lines ?? []).join(' / ');
      const failed = !r.ok || BAD_OUTPUT.test(text);
      if (failed !== s.expectError) {
        failures.push(`${file}  ${s.dev}# ${s.cmd}\n    ${s.expectError ? 'erwartet Fehler, bekam' : '=>'} ${text.slice(0, 160)}`);
      }
    }
    }
    // Whatever the commands stored must also load again from a saved file
    const saved = validateTopologyJSON(JSON.parse(JSON.stringify(sim.getTopology())));
    if (!saved.ok) failures.push(`${file}: gespeicherte Topologie lädt nicht: ${saved.error}`);
  }
  assert.ok(count >= 80, `only ${count} commands checked`);
  assert.equal(failures.length, 0, `\n${failures.join('\n')}`);
});

// The protocol cards list commands under "Geräte-CLI". Those must exist in the
// simulator; anything it does not offer is labelled "Echtes Gerät" instead.
test('every "Geräte-CLI" command on the protocol cards runs in the Standard CLI', () => {
  const src = readFileSync(LABOR_JS + 'protocols.js', 'utf8');
  const cmds = [...src.matchAll(/\['Geräte-CLI', '((?:[^'\\]|\\.)*)'/g)].flatMap((m) => m[1].split(' · '));
  assert.ok(cmds.length >= 25, `only ${cmds.length} commands found`);
  const failures = [];
  for (const raw of cmds) {
    const cmd = raw === 'ping' || raw === 'traceroute' ? `${raw} 10.0.0.1` : raw;
    const tried = ['R1', 'SW1'].map((dev) => {
      const sim = createSimulation(buildTopology(['R1', 'SW1']));
      // What the command needs beforehand on a real device too: an address and a user
      sim.execCli(dev, 'set interface eth0 ip 192.168.1.1/24', 'standard');
      sim.execCli(dev, 'set user admin password lernen-2026', 'standard');
      const r = sim.execCli(dev, cmd, 'standard');
      const text = (r.lines ?? []).join(' / ');
      return { ok: r.ok && !BAD_OUTPUT.test(text), text };
    });
    if (!tried.some((t) => t.ok)) failures.push(`${cmd}\n    => ${tried.map((t) => t.text.slice(0, 120)).join('\n    => ')}`);
  }
  assert.equal(failures.length, 0, `\n${failures.join('\n')}`);
});
