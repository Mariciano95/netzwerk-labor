/* ==========================================================================
 * Building blocks for lab start topologies
 * ========================================================================== */
import { createSimulation } from './simulation.js';
import { computeAutoRackLayout } from './topology.js';
export function applyBestPracticeRack(topo) {
    const layout = computeAutoRackLayout(topo);
    for (const dev of topo.devices) {
        const slot = layout[dev.id];
        if (slot) {
            dev.rack = slot;
        }
    }
    return topo;
}
export function labLink(id, a, aIf, b, bIf, cableType = 'straight', speedMbps = 1000) {
    return {
        id,
        a: { deviceId: a.id, ifaceId: aIf },
        b: { deviceId: b.id, ifaceId: bIf },
        up: true,
        speedMbps,
        latencyMs: 12,
        cableType,
    };
}
export function setIp(dev, ifaceId, ip, mask) {
    const iface = dev.interfaces.find((i) => i.id === ifaceId);
    if (iface) {
        iface.ip = ip;
        iface.mask = mask;
    }
}
export function labTopo(name, devices, links) {
    return applyBestPracticeRack({
        schema: 'netzwerk-labor-topo',
        version: 1,
        name,
        devices,
        links,
        settings: { dialect: 'standard' },
    });
}
/** Configures the start state through the Standard CLI, so ids and defaults match what students create. */
export function configureByCli(topo, commands) {
    const sim = createSimulation(topo);
    for (const [deviceId, lines] of Object.entries(commands)) {
        for (const line of lines) {
            const r = sim.execCli(deviceId, line, 'standard');
            if (!r.ok)
                throw new Error(`${topo.name}: ${deviceId} "${line}": ${r.lines.join(' ')}`);
        }
    }
    sim.runToIdle();
    return sim.getTopology();
}
