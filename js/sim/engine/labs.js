import { ipToInt, isInSubnet, isValidIpv4, isValidMask, maskToPrefix, networkAddress, parseCidr } from './ip.js';
import { compressIpv6, ipv6InPrefix, macToLinkLocal, parseIpv6Cidr } from './ipv6.js';
import { createSimulation } from './simulation.js';
import { applyBestPracticeRack, labLink, labTopo, setIp } from './lab-helpers.js';
import { TOPIC_LABS } from './labs-topics.js';
import { createDefaultDeviceSpec } from './topology.js';
/* ==========================================================================
 * Built-in FISI Labs (German, vendor-neutral, 100% deterministic)
 * ========================================================================== */
function buildLabRackLayer1Topology() {
    const pc1 = createDefaultDeviceSpec('pc', 1, 100, 230);
    pc1.interfaces[0].ip = '192.168.10.10';
    pc1.interfaces[0].mask = '255.255.255.0';
    pc1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.10.1' }];
    const sw1 = createDefaultDeviceSpec('switch', 1, 310, 230);
    // Intentional Fault 1: Switch SW1 is powered off (PDU / PSU off)
    sw1.powered = false;
    sw1.rack = { rackId: 'rack-1', u: 1, heightU: 1 };
    const r1 = createDefaultDeviceSpec('router', 1, 530, 140);
    r1.rack = { rackId: 'rack-1', u: 3, heightU: 1 };
    const r1Eth0 = r1.interfaces.find((i) => i.id === 'eth0');
    if (r1Eth0) {
        r1Eth0.ip = '192.168.10.1';
        r1Eth0.mask = '255.255.255.0';
        // Intentional Fault 3: R1:eth0 is administratively down (fixable via RS-232 console)
        r1Eth0.up = false;
    }
    const srv1 = createDefaultDeviceSpec('server', 1, 530, 320);
    srv1.rack = { rackId: 'rack-1', u: 5, heightU: 2 };
    const srvSfp0 = srv1.interfaces.find((i) => i.id === 'sfp0');
    if (srvSfp0) {
        srvSfp0.ip = '192.168.10.20';
        srvSfp0.mask = '255.255.255.0';
    }
    srv1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.10.1' }];
    return {
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'Layer-1 & 19"-Rack-Fehlersuche',
        devices: [pc1, sw1, r1, srv1],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'straight',
            },
            {
                id: 'link-2',
                a: { deviceId: sw1.id, ifaceId: 'eth1' },
                b: { deviceId: r1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'straight',
            },
            {
                id: 'link-3',
                a: { deviceId: sw1.id, ifaceId: 'sfp0' },
                b: { deviceId: srv1.id, ifaceId: 'sfp0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 8,
                cableType: 'fiber-sm',
                // Intentional Fault 2: Fiber uplink cable cut
                faults: { cableCut: true },
            },
            {
                id: 'link-4',
                a: { deviceId: pc1.id, ifaceId: 'rs232' },
                b: { deviceId: r1.id, ifaceId: 'con0' },
                up: true,
                speedMbps: 0.0096,
                latencyMs: 2,
                cableType: 'console',
            },
        ],
        settings: { dialect: 'standard' },
    };
}
function buildLabSubnettingTopology() {
    const pc1 = createDefaultDeviceSpec('pc', 1, 90, 230);
    pc1.interfaces[0].ip = '192.168.10.10';
    pc1.interfaces[0].mask = '255.255.255.192';
    pc1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.10.1' }];
    const r1 = createDefaultDeviceSpec('router', 1, 290, 230);
    r1.interfaces[0].ip = '192.168.10.1';
    r1.interfaces[0].mask = '255.255.255.192';
    r1.interfaces[1].ip = '10.0.0.1';
    r1.interfaces[1].mask = '255.255.255.252';
    r1.routes = [
        { dst: '192.168.20.64', mask: '255.255.255.192', nextHop: '10.0.0.2' },
    ];
    const r2 = createDefaultDeviceSpec('router', 2, 510, 230);
    r2.interfaces[0].ip = '10.0.0.2';
    r2.interfaces[0].mask = '255.255.255.252';
    r2.interfaces[1].ip = '192.168.20.65';
    r2.interfaces[1].mask = '255.255.255.192';
    // Intentional Fault 2: Missing return route to 192.168.10.0/26 via 10.0.0.1
    r2.routes = [];
    const pc2 = createDefaultDeviceSpec('pc', 2, 710, 230);
    pc2.interfaces[0].ip = '192.168.20.70';
    // Intentional Fault 1: Wrong subnet mask (/24 instead of /26)
    pc2.interfaces[0].mask = '255.255.255.0';
    pc2.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.20.65' }];
    return applyBestPracticeRack({
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'Subnetting & Statisches Routing',
        devices: [pc1, r1, r2, pc2],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: r1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'crossover',
            },
            {
                id: 'link-2',
                a: { deviceId: r1.id, ifaceId: 'eth1' },
                b: { deviceId: r2.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 16,
                cableType: 'crossover',
            },
            {
                id: 'link-3',
                a: { deviceId: r2.id, ifaceId: 'eth1' },
                b: { deviceId: pc2.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'crossover',
            },
        ],
        settings: { dialect: 'standard' },
    });
}
function buildLabVlanTrunkTopology() {
    const sw1 = createDefaultDeviceSpec('switch', 1, 290, 230);
    sw1.vlans = [
        { id: 1, name: 'default' },
        { id: 10, name: 'Technik' },
        { id: 20, name: 'Vertrieb' },
    ];
    sw1.interfaces[0].switchportMode = 'access';
    sw1.interfaces[0].accessVlan = 10;
    sw1.interfaces[1].switchportMode = 'access';
    sw1.interfaces[1].accessVlan = 20;
    // Intentional Fault 1: Uplink SW1:eth2 is still Access VLAN 1 instead of 802.1Q Trunk
    sw1.interfaces[2].switchportMode = 'access';
    sw1.interfaces[2].accessVlan = 1;
    const sw2 = createDefaultDeviceSpec('switch', 2, 510, 230);
    // Intentional Fault 2: VLANs 10 & 20 missing, ports still in Access VLAN 1
    sw2.vlans = [{ id: 1, name: 'default' }];
    sw2.interfaces[0].switchportMode = 'access';
    sw2.interfaces[0].accessVlan = 1;
    sw2.interfaces[1].switchportMode = 'access';
    sw2.interfaces[1].accessVlan = 1;
    sw2.interfaces[2].switchportMode = 'access';
    sw2.interfaces[2].accessVlan = 1;
    const pc1 = createDefaultDeviceSpec('pc', 1, 110, 130);
    pc1.interfaces[0].ip = '10.10.0.10';
    pc1.interfaces[0].mask = '255.255.255.0';
    const pc2 = createDefaultDeviceSpec('pc', 2, 110, 330);
    pc2.interfaces[0].ip = '10.20.0.10';
    pc2.interfaces[0].mask = '255.255.255.0';
    const pc3 = createDefaultDeviceSpec('pc', 3, 690, 130);
    pc3.interfaces[0].ip = '10.10.0.20';
    pc3.interfaces[0].mask = '255.255.255.0';
    const pc4 = createDefaultDeviceSpec('pc', 4, 690, 330);
    pc4.interfaces[0].ip = '10.20.0.20';
    pc4.interfaces[0].mask = '255.255.255.0';
    return applyBestPracticeRack({
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'VLANs & 802.1Q-Trunk',
        devices: [pc1, pc2, sw1, sw2, pc3, pc4],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'straight',
            },
            {
                id: 'link-2',
                a: { deviceId: pc2.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth1' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'straight',
            },
            {
                id: 'link-3',
                a: { deviceId: sw1.id, ifaceId: 'eth2' },
                b: { deviceId: sw2.id, ifaceId: 'eth2' },
                up: true,
                speedMbps: 1000,
                latencyMs: 14,
                cableType: 'crossover',
            },
            {
                id: 'link-4',
                a: { deviceId: sw2.id, ifaceId: 'eth0' },
                b: { deviceId: pc3.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'straight',
            },
            {
                id: 'link-5',
                a: { deviceId: sw2.id, ifaceId: 'eth1' },
                b: { deviceId: pc4.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'straight',
            },
        ],
        settings: { dialect: 'standard' },
    });
}
function buildLabIntervlanTopology() {
    const pc1 = createDefaultDeviceSpec('pc', 1, 130, 140);
    pc1.interfaces[0].ip = '10.10.0.10';
    pc1.interfaces[0].mask = '255.255.255.0';
    pc1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.10.0.1' }];
    const pc2 = createDefaultDeviceSpec('pc', 2, 130, 320);
    pc2.interfaces[0].ip = '10.20.0.10';
    pc2.interfaces[0].mask = '255.255.255.0';
    pc2.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.20.0.1' }];
    const sw1 = createDefaultDeviceSpec('switch', 1, 370, 230);
    sw1.vlans = [
        { id: 1, name: 'default' },
        { id: 10, name: 'Technik' },
        { id: 20, name: 'Vertrieb' },
    ];
    sw1.interfaces[0].switchportMode = 'access';
    sw1.interfaces[0].accessVlan = 10;
    sw1.interfaces[1].switchportMode = 'access';
    sw1.interfaces[1].accessVlan = 20;
    // Intentional Fault 1: Trunk to R1 only allows VLAN 1 and 10 (VLAN 20 missing!)
    sw1.interfaces[2].switchportMode = 'trunk';
    sw1.interfaces[2].nativeVlan = 1;
    sw1.interfaces[2].allowedVlans = [1, 10];
    const r1 = createDefaultDeviceSpec('router', 1, 610, 230);
    const parentMac = r1.interfaces[0].mac;
    // Intentional Fault 2: Only eth0.10 exists; eth0.20 (10.20.0.1/24) is missing!
    r1.interfaces.push({
        id: 'eth0.10',
        name: 'eth0.10',
        mac: parentMac,
        ip: '10.10.0.1',
        mask: '255.255.255.0',
        up: true,
        parentId: 'eth0',
        vlanId: 10,
        ipv6LinkLocal: macToLinkLocal(parentMac),
    });
    return applyBestPracticeRack({
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'Inter-VLAN-Routing (ROAS)',
        devices: [pc1, pc2, sw1, r1],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'straight',
            },
            {
                id: 'link-2',
                a: { deviceId: pc2.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth1' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'straight',
            },
            {
                id: 'link-3',
                a: { deviceId: sw1.id, ifaceId: 'eth2' },
                b: { deviceId: r1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'straight',
            },
        ],
        settings: { dialect: 'standard' },
    });
}
function buildLabDhcpNatTopology() {
    const pc1 = createDefaultDeviceSpec('pc', 1, 80, 230);
    pc1.interfaces[0].dhcp = true;
    const sw1 = createDefaultDeviceSpec('switch', 1, 220, 230);
    const r1 = createDefaultDeviceSpec('router', 1, 380, 230);
    r1.interfaces[0].ip = '192.168.50.1';
    r1.interfaces[0].mask = '255.255.255.0';
    r1.interfaces[1].ip = '203.0.113.2';
    r1.interfaces[1].mask = '255.255.255.252';
    r1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '203.0.113.1' }];
    // Intentional Fault 1: No DHCP pool configured on R1!
    r1.dhcpPools = [];
    // Intentional Fault 2: NAT/PAT overload is disabled!
    r1.nat = {
        enabled: false,
        insideIfaces: ['eth0'],
        outsideIface: 'eth1',
        mode: 'pat',
    };
    const isp = createDefaultDeviceSpec('router', 2, 550, 230);
    isp.name = 'ISP';
    isp.interfaces[0].ip = '203.0.113.1';
    isp.interfaces[0].mask = '255.255.255.252';
    isp.interfaces[1].ip = '8.8.8.1';
    isp.interfaces[1].mask = '255.255.255.0';
    const srv1 = createDefaultDeviceSpec('server', 1, 720, 230);
    srv1.interfaces[0].ip = '8.8.8.8';
    srv1.interfaces[0].mask = '255.255.255.0';
    srv1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '8.8.8.1' }];
    srv1.dnsRecords = [
        { name: 'portal.schule.local', type: 'A', value: '8.8.8.8', ttl: 300 },
    ];
    return applyBestPracticeRack({
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'DHCP, DNS & NAT/PAT',
        devices: [pc1, sw1, r1, isp, srv1],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: sw1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'straight',
            },
            {
                id: 'link-2',
                a: { deviceId: sw1.id, ifaceId: 'eth1' },
                b: { deviceId: r1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'straight',
            },
            {
                id: 'link-3',
                a: { deviceId: r1.id, ifaceId: 'eth1' },
                b: { deviceId: isp.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 100,
                latencyMs: 16,
                cableType: 'crossover',
            },
            {
                id: 'link-4',
                a: { deviceId: isp.id, ifaceId: 'eth1' },
                b: { deviceId: srv1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'crossover',
            },
        ],
        settings: { dialect: 'standard' },
    });
}
function buildLabOspfAclTopology() {
    const pc1 = createDefaultDeviceSpec('pc', 1, 80, 240);
    pc1.interfaces[0].ip = '10.0.1.10';
    pc1.interfaces[0].mask = '255.255.255.0';
    pc1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.0.1.1' }];
    const r1 = createDefaultDeviceSpec('router', 1, 250, 240);
    r1.interfaces[0].ip = '10.0.1.1';
    r1.interfaces[0].mask = '255.255.255.0';
    r1.interfaces[1].ip = '10.0.13.1';
    r1.interfaces[1].mask = '255.255.255.252';
    r1.interfaces[2].ip = '10.0.12.1';
    r1.interfaces[2].mask = '255.255.255.252';
    r1.ospf = {
        enabled: true,
        routerId: '1.1.1.1',
        networks: [
            { network: '10.0.1.0', mask: '255.255.255.0', area: 0 },
            { network: '10.0.13.0', mask: '255.255.255.252', area: 0 },
            { network: '10.0.12.0', mask: '255.255.255.252', area: 0 },
        ],
    };
    const r2 = createDefaultDeviceSpec('router', 2, 410, 110);
    r2.interfaces[0].ip = '10.0.12.2';
    r2.interfaces[0].mask = '255.255.255.252';
    r2.interfaces[1].ip = '10.0.23.1';
    r2.interfaces[1].mask = '255.255.255.252';
    r2.ospf = {
        enabled: true,
        routerId: '2.2.2.2',
        networks: [
            { network: '10.0.12.0', mask: '255.255.255.252', area: 0 },
            { network: '10.0.23.0', mask: '255.255.255.252', area: 0 },
        ],
    };
    const r3 = createDefaultDeviceSpec('router', 3, 570, 240);
    r3.interfaces[0].ip = '10.0.13.2';
    r3.interfaces[0].mask = '255.255.255.252';
    r3.interfaces[1].ip = '10.0.23.2';
    r3.interfaces[1].mask = '255.255.255.252';
    r3.interfaces[2].ip = '10.0.3.1';
    r3.interfaces[2].mask = '255.255.255.0';
    r3.interfaces[2].aclOut = 'SRV-GUARD';
    // Intentional Fault 1: 10.0.3.0/24 is missing from R3's OSPF Area 0 networks!
    r3.ospf = {
        enabled: true,
        routerId: '3.3.3.3',
        networks: [
            { network: '10.0.13.0', mask: '255.255.255.252', area: 0 },
            { network: '10.0.23.0', mask: '255.255.255.252', area: 0 },
        ],
    };
    // Intentional Fault 2: deny ip any any comes before permit tcp 80 -> blocks ALL traffic!
    r3.acls = [
        {
            name: 'SRV-GUARD',
            rules: [
                { action: 'deny', protocol: 'ip', src: 'any', dst: 'any' },
                { action: 'permit', protocol: 'tcp', src: 'any', dst: '10.0.3.20/32', dstPort: 80 },
            ],
        },
    ];
    const srv1 = createDefaultDeviceSpec('server', 1, 740, 240);
    srv1.interfaces[0].ip = '10.0.3.20';
    srv1.interfaces[0].mask = '255.255.255.0';
    srv1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.0.3.1' }];
    return applyBestPracticeRack({
        schema: 'netzwerk-labor-topo',
        version: 1,
        name: 'OSPF & ACL-Troubleshooting',
        devices: [pc1, r1, r2, r3, srv1],
        links: [
            {
                id: 'link-1',
                a: { deviceId: pc1.id, ifaceId: 'eth0' },
                b: { deviceId: r1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'crossover',
            },
            {
                id: 'link-2',
                a: { deviceId: r1.id, ifaceId: 'eth1' },
                b: { deviceId: r3.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 14,
                cableType: 'crossover',
            },
            {
                id: 'link-3',
                a: { deviceId: r1.id, ifaceId: 'eth2' },
                b: { deviceId: r2.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 100,
                latencyMs: 18,
                cableType: 'crossover',
            },
            {
                id: 'link-4',
                a: { deviceId: r2.id, ifaceId: 'eth1' },
                b: { deviceId: r3.id, ifaceId: 'eth1' },
                up: true,
                speedMbps: 100,
                latencyMs: 18,
                cableType: 'crossover',
            },
            {
                id: 'link-5',
                a: { deviceId: r3.id, ifaceId: 'eth2' },
                b: { deviceId: srv1.id, ifaceId: 'eth0' },
                up: true,
                speedMbps: 1000,
                latencyMs: 12,
                cableType: 'crossover',
            },
        ],
        settings: { dialect: 'standard' },
    });
}
/* --------------------------------------------------------------------------
 * Management address, secure remote access, IPv6, LACP, STP
 * ------------------------------------------------------------------------ */
/** An access switch gets a management address (SVI) and a default gateway. */
function buildLabSwitchMgmtTopology() {
    const admin = createDefaultDeviceSpec('pc', 1, 90, 120);
    admin.name = 'Admin-PC';
    setIp(admin, 'eth0', '10.0.99.10', '255.255.255.0');
    admin.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.0.99.1' }];
    const r1 = createDefaultDeviceSpec('router', 1, 300, 120);
    setIp(r1, 'eth0', '192.168.1.1', '255.255.255.0');
    setIp(r1, 'eth1', '10.0.99.1', '255.255.255.0');
    // Fault: SW1 has neither a management address nor a default gateway
    const sw1 = createDefaultDeviceSpec('switch', 1, 510, 230);
    const pc2 = createDefaultDeviceSpec('pc', 2, 400, 360);
    setIp(pc2, 'eth0', '192.168.1.10', '255.255.255.0');
    pc2.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.1.1' }];
    const pc3 = createDefaultDeviceSpec('pc', 3, 620, 360);
    setIp(pc3, 'eth0', '192.168.1.11', '255.255.255.0');
    pc3.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.1.1' }];
    return labTopo('Management-Adresse für einen Switch', [admin, r1, sw1, pc2, pc3], [
        labLink('link-1', admin, 'eth0', r1, 'eth1', 'crossover'),
        labLink('link-2', r1, 'eth0', sw1, 'eth0'),
        labLink('link-3', pc2, 'eth0', sw1, 'eth1'),
        labLink('link-4', pc3, 'eth0', sw1, 'eth2'),
    ]);
}
/** Remote administration only via SSH; Telnet stays closed. */
function buildLabSshTopology() {
    const admin = createDefaultDeviceSpec('pc', 1, 90, 230);
    admin.name = 'Admin-PC';
    setIp(admin, 'eth0', '10.0.99.10', '255.255.255.0');
    admin.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.0.99.1' }];
    const sw1 = createDefaultDeviceSpec('switch', 1, 290, 230);
    const r1 = createDefaultDeviceSpec('router', 1, 490, 230);
    setIp(r1, 'eth0', '10.0.99.1', '255.255.255.0');
    setIp(r1, 'eth1', '10.0.50.1', '255.255.255.0');
    // Fault: the ACL was written the wrong way round: Telnet allowed, SSH denied
    r1.acls = [
        {
            name: 'MGMT',
            rules: [
                { action: 'permit', protocol: 'tcp', src: 'any', dst: 'any', dstPort: 23 },
                { action: 'deny', protocol: 'tcp', src: 'any', dst: 'any', dstPort: 22 },
                { action: 'permit', protocol: 'ip', src: 'any', dst: 'any' },
            ],
        },
    ];
    const r1e0 = r1.interfaces.find((i) => i.id === 'eth0');
    if (r1e0)
        r1e0.aclIn = 'MGMT';
    const srv1 = createDefaultDeviceSpec('server', 1, 700, 230);
    srv1.name = 'Webserver';
    setIp(srv1, 'eth0', '10.0.50.20', '255.255.255.0');
    srv1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.0.50.1' }];
    return labTopo('Fernzugriff nur per SSH', [admin, sw1, r1, srv1], [
        labLink('link-1', admin, 'eth0', sw1, 'eth0'),
        labLink('link-2', sw1, 'eth1', r1, 'eth0'),
        labLink('link-3', r1, 'eth1', srv1, 'eth0', 'crossover'),
    ]);
}
/** Two IPv6 LANs with SLAAC behind two routers. */
function buildLabIpv6Topology() {
    const pc1 = createDefaultDeviceSpec('pc', 1, 90, 230);
    pc1.interfaces[0].slaac = true;
    const r1 = createDefaultDeviceSpec('router', 1, 300, 230);
    const r1e0 = r1.interfaces.find((i) => i.id === 'eth0');
    const r1e1 = r1.interfaces.find((i) => i.id === 'eth1');
    if (r1e0)
        Object.assign(r1e0, { ipv6: '2001:db8:a::1/64', raPrefix: '2001:db8:a::/64' });
    if (r1e1)
        r1e1.ipv6 = '2001:db8:12::1/64';
    r1.routes6 = [{ dst: '2001:db8:b::/64', nextHop: '2001:db8:12::2' }];
    const r2 = createDefaultDeviceSpec('router', 2, 510, 230);
    const r2e0 = r2.interfaces.find((i) => i.id === 'eth0');
    const r2e1 = r2.interfaces.find((i) => i.id === 'eth1');
    if (r2e0)
        r2e0.ipv6 = '2001:db8:12::2/64';
    // Fault 1: the LAN interface has an address but announces no prefix (no RA → no SLAAC)
    if (r2e1)
        r2e1.ipv6 = '2001:db8:b::1/64';
    // Fault 2: R2 has no route back into 2001:db8:a::/64
    const pc2 = createDefaultDeviceSpec('pc', 2, 720, 230);
    pc2.interfaces[0].slaac = true;
    const topo = labTopo('IPv6 mit SLAAC und statischen Routen', [pc1, r1, r2, pc2], [
        labLink('link-1', pc1, 'eth0', r1, 'eth0', 'crossover'),
        labLink('link-2', r1, 'eth1', r2, 'eth0', 'crossover'),
        labLink('link-3', r2, 'eth1', pc2, 'eth0', 'crossover'),
    ]);
    // PC1 already has its SLAAC address from R1's Router Advertisement (only PC2 is broken).
    const warm = createSimulation(topo);
    warm.triggerSlaac('pc-1', 'eth0');
    warm.runToIdle();
    return warm.getTopology();
}
/** Two parallel uplinks between two switches bundled with LACP. */
function buildLabLacpTopology() {
    const pc1 = createDefaultDeviceSpec('pc', 1, 90, 230);
    setIp(pc1, 'eth0', '10.1.1.10', '255.255.255.0');
    const sw1 = createDefaultDeviceSpec('switch', 1, 300, 230);
    for (const id of ['eth0', 'eth1']) {
        const i = sw1.interfaces.find((x) => x.id === id);
        if (i)
            Object.assign(i, { channelGroup: 1, channelMode: 'active' });
    }
    const sw2 = createDefaultDeviceSpec('switch', 2, 520, 230);
    // Fault: eth0 forces the bundle without LACP ("on"), eth1 is not in the group at all
    const s2e0 = sw2.interfaces.find((x) => x.id === 'eth0');
    if (s2e0)
        Object.assign(s2e0, { channelGroup: 1, channelMode: 'on' });
    const srv1 = createDefaultDeviceSpec('server', 1, 730, 230);
    setIp(srv1, 'eth0', '10.1.1.20', '255.255.255.0');
    return labTopo('Link-Aggregation mit LACP', [pc1, sw1, sw2, srv1], [
        labLink('link-1', pc1, 'eth0', sw1, 'eth2'),
        labLink('link-2', sw1, 'eth0', sw2, 'eth0', 'crossover'),
        labLink('link-3', sw1, 'eth1', sw2, 'eth1', 'crossover'),
        labLink('link-4', sw2, 'eth2', srv1, 'eth0'),
    ]);
}
/** Three switches in a triangle; the wrong switch has won the root election. */
function buildLabStpTopology() {
    const core = createDefaultDeviceSpec('switch', 1, 400, 110);
    core.name = 'Core-SW';
    core.stpEnabled = true;
    core.stpPriority = 32768;
    const dist = createDefaultDeviceSpec('switch', 2, 220, 300);
    dist.name = 'Etage1-SW';
    dist.stpEnabled = true;
    dist.stpPriority = 32768;
    const acc = createDefaultDeviceSpec('switch', 3, 580, 300);
    acc.name = 'Etage2-SW';
    acc.stpEnabled = true;
    // Fault: an access switch from the storeroom still carries priority 4096 and becomes root
    acc.stpPriority = 4096;
    const pc1 = createDefaultDeviceSpec('pc', 1, 90, 420);
    setIp(pc1, 'eth0', '10.2.0.10', '255.255.255.0');
    const srv1 = createDefaultDeviceSpec('server', 1, 400, 20);
    setIp(srv1, 'eth0', '10.2.0.20', '255.255.255.0');
    const pc2 = createDefaultDeviceSpec('pc', 2, 700, 420);
    setIp(pc2, 'eth0', '10.2.0.11', '255.255.255.0');
    return labTopo('Spanning Tree und Root Bridge', [core, dist, acc, pc1, srv1, pc2], [
        labLink('link-1', core, 'eth0', dist, 'eth0', 'crossover'),
        labLink('link-2', core, 'eth1', acc, 'eth0', 'crossover'),
        labLink('link-3', dist, 'eth1', acc, 'eth1', 'crossover'),
        labLink('link-4', pc1, 'eth0', dist, 'eth2'),
        labLink('link-5', srv1, 'eth0', core, 'eth2'),
        labLink('link-6', pc2, 'eth0', acc, 'eth2'),
    ]);
}
/** Topics follow the order of the course. */
export const LAB_TOPICS = [
    { id: 'switching', title: 'Geräte & Switching', lessons: ['geraete', 'kabel', 'cli', 'switch-if', 'etherchannel'] },
    { id: 'vlan', title: 'VLANs & Spanning Tree', lessons: ['vlans', 'trunks', 'roas', 'stp', 'rstp'] },
    { id: 'routing', title: 'Subnetting & Routing', lessons: ['subnetting', 'vlsm', 'routing', 'static', 'ospf'] },
    { id: 'ipv6', title: 'IPv6', lessons: ['ipv6', 'ipv6-typen', 'ipv6-routing'] },
    { id: 'dienste', title: 'IP-Dienste', lessons: ['dhcp', 'dns', 'nat'] },
    { id: 'sicherheit', title: 'Sicherheit', lessons: ['sec-basics', 'ssh', 'acl', 'port-sec'] },
];
const BASE_LABS = [
    {
        id: 'lab-rack-layer1',
        topic: 'switching',
        title: 'Layer-1 & 19"-Rack-Fehlersuche',
        subtitle: 'Stromversorgung, Glasfaser-Uplink & serielle Konsole',
        difficulty: 'Einstieg',
        durationMin: 10,
        initialView: 'rack',
        relatedLessons: ['geraete', 'kabel', 'cli'],
        scenario: 'Nach Wartungsarbeiten im 19"-Serverschrank erreicht PC1 (192.168.10.10/24) weder das Gateway R1 (192.168.10.1) noch Server1 (192.168.10.20). Drei physische bzw. Layer-1-Störungen liegen vor: Switch SW1 ist stromlos, der Glasfaser-Uplink zum Server ist getrennt (Kabelbruch), und R1:eth0 ist administrativ abgeschaltet (Out-of-Band per RS-232-Konsole behebbar).',
        tasks: [
            'Schalte Switch SW1 (HE 1 im 19"-Rack) über die PDU bzw. Stromversorgung wieder ein.',
            'Behebe den Glasfaser-Kabelbruch (cableCut) auf dem SFP-Uplink zwischen SW1:sfp0 und Server1:sfp0.',
            'Aktiviere die administrativ abgeschaltete Schnittstelle R1:eth0 (HE 3) per serieller RS-232-Konsole (PC1:rs232 ↔ R1:con0) bzw. Router-CLI mit "set interface eth0 up".',
            'Verifiziere von PC1 aus die Erreichbarkeit des Gateways R1 (192.168.10.1) und von Server1 (192.168.10.20) per Ping.',
        ],
        hints: [
            'Im 19"-Rack (HE 1) ist Switch SW1 derzeit stromlos — schalte ihn über den Netzschalter in der Rack-PDU oder im Reiter "Physisch" wieder ein.',
            'Klicke auf die gelbe Glasfaser-Verbindung SW1:sfp0 ↔ Server1:sfp0 und deaktiviere im Inspector den Fehler "Kabelbruch (cableCut)".',
            'R1 (HE 3) ist über das RS-232-Konsolenkabel (PC1:rs232 ↔ R1:con0) Out-of-Band erreichbar: öffne die Konsole zu R1 und führe "set interface eth0 up" aus.',
            'Prüfe abschließend im Terminal von PC1 mit "ping 192.168.10.1" und "ping 192.168.10.20", ob beide Ziele über den reparierten Switch und Glasfaser-Uplink antworten.',
        ],
        maxPoints: 100,
        startTopology: buildLabRackLayer1Topology(),
        checks: [
            {
                id: 'sw1-powered',
                label: 'SW1 ist eingeschaltet (PDU / Netzteil aktiv)',
                points: 20,
                kind: 'device-powered',
                params: { deviceId: 'sw-1' },
            },
            {
                id: 'fiber-uplink-healthy',
                label: 'Glasfaser-Uplink SW1 ↔ Server1 ist aktiv (kein Kabelbruch)',
                points: 20,
                kind: 'link-healthy',
                params: { deviceA: 'sw-1', deviceB: 'srv-1', cableType: 'fiber' },
            },
            {
                id: 'r1-eth0-up',
                label: 'R1-Schnittstelle eth0 ist administrativ UP',
                points: 20,
                kind: 'iface-up',
                params: { deviceId: 'r-1', ifaceId: 'eth0' },
            },
            {
                id: 'ping-pc1-r1',
                label: 'PC1 erreicht Gateway R1 (192.168.10.1)',
                points: 20,
                kind: 'ping-ok',
                params: { from: 'pc-1', to: '192.168.10.1' },
            },
            {
                id: 'ping-pc1-srv1',
                label: 'PC1 erreicht Server1 (192.168.10.20) über Glasfaser-Uplink',
                points: 20,
                kind: 'ping-ok',
                params: { from: 'pc-1', to: '192.168.10.20' },
            },
        ],
    },
    {
        id: 'lab-subnetting',
        topic: 'routing',
        title: 'Subnetting & Statisches Routing',
        subtitle: '/26-Subnetzmaske korrigieren & Rückroute ergänzen',
        difficulty: 'Einstieg',
        durationMin: 10,
        relatedLessons: ['subnetting', 'vlsm', 'routing', 'static'],
        scenario: 'Zwei kleine Abteilungsnetze (192.168.10.0/26 an R1 und 192.168.20.64/26 an R2) sind über ein /30-Transfernetz (10.0.0.0/30) gekoppelt. PC1 kann zwar sein Gateway R1 erreichen, aber Pings zwischen PC1 und PC2 schlagen fehl.',
        tasks: [
            'Prüfe die IPv4-Konfiguration von PC2 (192.168.20.70) und korrigiere die Subnetzmaske passend zu R2:eth1 auf /26 (255.255.255.192).',
            'Analysiere die Routing-Tabelle von R2 und ergänze die fehlende statische Rückroute ins Netz 192.168.10.0/26 über Next-Hop 10.0.0.1.',
            'Verifiziere die beidseitige Erreichbarkeit per Ping zwischen PC1 (192.168.10.10) und PC2 (192.168.20.70).',
        ],
        hints: [
            'Vergleiche die Subnetzmaske von R2:eth1 (255.255.255.192 = /26) mit PC2:eth0 — dort steht aktuell noch 255.255.255.0 (/24).',
            'Ein Ping braucht immer Hin- UND Rückweg: R1 kennt 192.168.20.64/26, aber R2 weiß noch nicht, wie Pakete zurück nach 192.168.10.0/26 gelangen.',
            'Im Reiter "Konfig" von R2 unter "Statische Routen" Ziel 192.168.10.0, Maske 255.255.255.192, Next-Hop 10.0.0.1 hinzufügen (oder per CLI: "set route 192.168.10.0/26 via 10.0.0.1").',
        ],
        maxPoints: 100,
        startTopology: buildLabSubnettingTopology(),
        checks: [
            {
                id: 'pc2-mask',
                label: 'PC2 nutzt Subnetzmaske /26 (192.168.20.64/26)',
                points: 20,
                kind: 'route-exists',
                params: {
                    deviceId: 'pc-2',
                    dst: '192.168.20.64',
                    mask: '255.255.255.192',
                    source: 'connected',
                },
            },
            {
                id: 'r2-return-route',
                label: 'R2 kennt Rückroute zu 192.168.10.0/26 über 10.0.0.1',
                points: 25,
                kind: 'route-exists',
                params: {
                    deviceId: 'r-2',
                    dst: '192.168.10.0',
                    mask: '255.255.255.192',
                    nextHop: '10.0.0.1',
                },
            },
            {
                id: 'ping-pc1-r1',
                label: 'PC1 erreicht sein Gateway R1 (192.168.10.1)',
                points: 15,
                kind: 'ping-ok',
                params: { from: 'pc-1', to: '192.168.10.1' },
            },
            {
                id: 'ping-pc1-pc2',
                label: 'PC1 erreicht PC2 (192.168.20.70)',
                points: 20,
                kind: 'ping-ok',
                params: { from: 'pc-1', to: '192.168.20.70' },
            },
            {
                id: 'ping-pc2-pc1',
                label: 'PC2 erreicht PC1 (192.168.10.10)',
                points: 20,
                kind: 'ping-ok',
                params: { from: 'pc-2', to: '192.168.10.10' },
            },
        ],
    },
    {
        id: 'lab-vlan-trunk',
        topic: 'vlan',
        title: 'VLANs & 802.1Q-Trunk',
        subtitle: 'VLAN 10 & 20 über zwei Switches sauber trennen',
        difficulty: 'Einstieg',
        durationMin: 12,
        relatedLessons: ['vlans', 'trunks'],
        scenario: 'Auf zwei Etagen-Switches (SW1 und SW2) sollen die Abteilungen Technik (VLAN 10, 10.10.0.0/24) und Vertrieb (VLAN 20, 10.20.0.0/24) getrennt betrieben werden. Auf SW1 sind PC1 und PC2 bereits zugeordnet, aber auf SW2 fehlen VLANs/Port-Zuordnungen und die Verbindung SW1:eth2 ↔ SW2:eth2 läuft noch im Access-Modus.',
        tasks: [
            'Lege auf SW2 die VLANs 10 (Technik) und 20 (Vertrieb) an.',
            'Weise auf SW2 den Port eth0 (PC3) als Access-Port VLAN 10 und eth1 (PC4) als Access-Port VLAN 20 zu.',
            'Konfiguriere auf BEIDEN Switches die Uplink-Verbindung eth2 als 802.1Q-Trunk mit erlaubten VLANs 10 und 20.',
            'Teste, dass PC1 ↔ PC3 (VLAN 10) und PC2 ↔ PC4 (VLAN 20) kommunizieren, während VLAN 10 und 20 isoliert bleiben.',
        ],
        hints: [
            'Ohne 802.1Q-Trunk auf beiden Seiten (SW1:eth2 und SW2:eth2) werden VLAN-Tags nicht über die Switch-Verbindung transportiert.',
            'Auf SW2 musst du zuerst VLAN 10 und VLAN 20 anlegen, bevor du eth0 (PC3) auf Access VLAN 10 und eth1 (PC4) auf Access VLAN 20 umstellst.',
            'Klicke SW1 bzw. SW2 an → Reiter "Konfig" → Switchports: Modus "Trunk" für eth2 und Allowed VLANs "1,10,20" (oder "all").',
        ],
        maxPoints: 100,
        startTopology: buildLabVlanTrunkTopology(),
        checks: [
            {
                id: 'sw1-trunk',
                label: 'SW1:eth2 ist 802.1Q-Trunk für VLAN 10 & 20',
                points: 20,
                kind: 'vlan-config',
                params: { deviceId: 'sw-1', ifaceId: 'eth2', mode: 'trunk', allowedVlans: [10, 20] },
            },
            {
                id: 'sw2-trunk',
                label: 'SW2:eth2 ist 802.1Q-Trunk für VLAN 10 & 20',
                points: 20,
                kind: 'vlan-config',
                params: { deviceId: 'sw-2', ifaceId: 'eth2', mode: 'trunk', allowedVlans: [10, 20] },
            },
            {
                id: 'ping-vlan10',
                label: 'PC1 erreicht PC3 (10.10.0.20) in VLAN 10',
                points: 25,
                kind: 'ping-ok',
                params: { from: 'pc-1', to: '10.10.0.20' },
            },
            {
                id: 'ping-vlan20',
                label: 'PC2 erreicht PC4 (10.20.0.20) in VLAN 20',
                points: 25,
                kind: 'ping-ok',
                params: { from: 'pc-2', to: '10.20.0.20' },
            },
            {
                id: 'vlan-isolation',
                label: 'VLAN-Isolation: PC1 kann PC4 (VLAN 20) nicht erreichen',
                points: 10,
                kind: 'ping-fail',
                params: { from: 'pc-1', to: '10.20.0.20' },
            },
        ],
    },
    {
        id: 'lab-intervlan',
        topic: 'vlan',
        title: 'Inter-VLAN-Routing (Router-on-a-Stick)',
        subtitle: '802.1Q-Subinterface auf R1 & Trunk-Filter reparieren',
        difficulty: 'Mittel',
        durationMin: 15,
        relatedLessons: ['roas', 'vlans', 'trunks'],
        scenario: 'PC1 (VLAN 10, 10.10.0.10/24) und PC2 (VLAN 20, 10.20.0.10/24) sollen über Router R1 (Router-on-a-Stick) miteinander kommunizieren. VLAN 10 erreicht sein Gateway bereits, aber VLAN 20 hat weder eine Freigabe auf dem Trunk zum Router noch ein eigenes Subinterface auf R1.',
        tasks: [
            'Prüfe die Allowed-VLAN-Liste auf dem Trunk-Port SW1:eth2 und gib zusätzlich VLAN 20 frei.',
            'Erstelle auf Router R1 das 802.1Q-Subinterface eth0.20 für VLAN 20 mit der Gateway-IP 10.20.0.1 / 255.255.255.0.',
            'Verifiziere, dass PC2 sein Gateway 10.20.0.1 erreicht und PC1 erfolgreich PC2 (10.20.0.10) über VLAN-Grenzen hinweg anpingen kann.',
        ],
        hints: [
            'Auf SW1 ist eth2 zwar schon ein Trunk, aber die Allowed-VLANs enthalten derzeit nur [1, 10] — VLAN 20 wird dort verworfen.',
            'Auf R1 existiert eth0.10 (10.10.0.1/24), aber kein Subinterface für VLAN 20.',
            'Wähle R1 → Reiter "Konfig" → Subinterfaces (ROAS): Parent "eth0", VLAN "20", IP "10.20.0.1", Maske "255.255.255.0" anlegen.',
        ],
        maxPoints: 100,
        startTopology: buildLabIntervlanTopology(),
        checks: [
            {
                id: 'sw1-trunk-roas',
                label: 'SW1:eth2 Trunk lässt VLAN 10 & 20 zu',
                points: 25,
                kind: 'vlan-config',
                params: { deviceId: 'sw-1', ifaceId: 'eth2', mode: 'trunk', allowedVlans: [10, 20] },
            },
            {
                id: 'r1-subif-20',
                label: 'R1 besitzt Subinterface für VLAN 20 (10.20.0.1/24)',
                points: 25,
                kind: 'vlan-config',
                params: {
                    deviceId: 'r-1',
                    ifaceId: 'eth0',
                    subinterfaceVlan: 20,
                    expectedIp: '10.20.0.1',
                    expectedMask: '255.255.255.0',
                },
            },
            {
                id: 'ping-pc2-gw',
                label: 'PC2 erreicht sein Gateway 10.20.0.1',
                points: 20,
                kind: 'ping-ok',
                params: { from: 'pc-2', to: '10.20.0.1' },
            },
            {
                id: 'ping-intervlan',
                label: 'PC1 (VLAN 10) erreicht PC2 (10.20.0.10, VLAN 20)',
                points: 30,
                kind: 'ping-ok',
                params: { from: 'pc-1', to: '10.20.0.10' },
            },
        ],
    },
    {
        id: 'lab-dhcp-nat',
        topic: 'dienste',
        title: 'DHCP, DNS & NAT/PAT ins Internet',
        subtitle: 'Automatische Client-Konfiguration & PAT-Overload auf R1',
        difficulty: 'Mittel',
        durationMin: 15,
        relatedLessons: ['dhcp', 'dns', 'nat'],
        scenario: 'Ein neuer Arbeitsplatz-PC (PC1) ist auf DHCP eingestellt, erhält aber noch keine IP-Adresse aus dem LAN 192.168.50.0/24. Außerdem soll PC1 den externen Web- und DNS-Server Server1 (8.8.8.8, Hostname portal.schule.local) hinter dem ISP erreichen — der ISP routet jedoch keine privaten RFC-1918-Adressen zurück.',
        tasks: [
            'Richte auf R1 einen DHCP-Pool für 192.168.50.0/24 ein (z. B. 192.168.50.100–192.168.50.200) mit Gateway 192.168.50.1 und DNS-Server 8.8.8.8.',
            'Aktiviere auf R1 NAT/PAT (Overload) mit Inside-Interface eth0 und Outside-Interface eth1.',
            'Beziehe auf PC1 eine IP per DHCP (z. B. im Terminal "dhclient" oder im Konfig-Reiter) und prüfe DNS-Auflösung (portal.schule.local) sowie HTTP-Zugriff (TCP Port 80) auf 8.8.8.8.',
        ],
        hints: [
            'Wähle R1 → Reiter "Konfig" → DHCP-Pools: Netz 192.168.50.0, Maske 255.255.255.0, Bereich 192.168.50.100–192.168.50.200, Gateway 192.168.50.1, DNS 8.8.8.8.',
            'Ohne aktives NAT/PAT auf R1 verwirft der ISP die Antwortpakete an 192.168.50.x, da er nur das Transfernetz 203.0.113.0/30 kennt.',
            'Aktiviere auf R1 im Konfig-Reiter unter "NAT / PAT" den Haken "NAT/PAT aktiv" (Inside: eth0, Outside: eth1).',
        ],
        maxPoints: 100,
        startTopology: buildLabDhcpNatTopology(),
        checks: [
            {
                id: 'pc1-dhcp',
                label: 'PC1 erhält IP aus 192.168.50.0/24 mit Gateway & DNS per DHCP',
                points: 25,
                kind: 'dhcp-bound',
                params: {
                    deviceId: 'pc-1',
                    ifaceId: 'eth0',
                    subnet: '192.168.50.0/24',
                    gateway: '192.168.50.1',
                    dns: '8.8.8.8',
                },
            },
            {
                id: 'dns-portal',
                label: 'DNS löst portal.schule.local zu 8.8.8.8 auf',
                points: 25,
                kind: 'dns-resolves',
                params: {
                    from: 'pc-1',
                    hostname: 'portal.schule.local',
                    expectedIp: '8.8.8.8',
                    type: 'A',
                },
            },
            {
                id: 'tcp-http',
                label: 'PC1 erreicht Server1 (8.8.8.8) per HTTP (TCP Port 80)',
                points: 25,
                kind: 'tcp-ok',
                params: { from: 'pc-1', target: '8.8.8.8', port: 80 },
            },
            {
                id: 'nat-pat',
                label: 'NAT/PAT-Übersetzung ist auf R1 aktiv',
                points: 25,
                kind: 'nat-active',
                params: {
                    routerId: 'r-1',
                    triggerFrom: 'pc-1',
                    triggerTarget: '8.8.8.8',
                    triggerPort: 80,
                },
            },
        ],
    },
    {
        id: 'lab-ospf-acl',
        topic: 'routing',
        title: 'OSPF & ACL-Troubleshooting',
        subtitle: 'Fehlendes OSPF-Netz ankündigen & ACL-Regelreihenfolge korrigieren',
        difficulty: 'Prüfungsnah',
        durationMin: 18,
        relatedLessons: ['ospf', 'acl'],
        scenario: 'Im Produktivnetz (OSPF-Dreieck R1–R2–R3 in Area 0) ist der Webserver Server1 (10.0.3.20) von PC1 aus überhaupt nicht mehr erreichbar. Laut Sicherheitsrichtlinie soll HTTP (TCP Port 80) zu Server1 erlaubt sein, während ICMP-Ping durch die ACL SRV-GUARD an R3:eth2 (out) blockiert bleiben muss.',
        tasks: [
            'Prüfe die OSPF-Konfiguration von R3 und kündige das fehlende Servernetz 10.0.3.0/24 in Area 0 an, damit R1 die Route dynamisch lernt.',
            'Analysiere die ACL "SRV-GUARD" auf R3 (gebunden an eth2 out): korrigiere die Regelreihenfolge so, dass TCP Port 80 zu 10.0.3.20 erlaubt und ICMP blockiert wird.',
            'Bestätige: HTTP (TCP/80) von PC1 zu 10.0.3.20 gelingt, während ICMP-Ping durch die ACL auf R3 abgewiesen wird.',
        ],
        hints: [
            'Schau in die Routing-Tabelle von R1 ("show ip route"): fehlt dort 10.0.3.0/24? Dann fehlt dieses Netz in R3s OSPF-Netzwerken (Area 0).',
            'ACLs werden streng von oben nach unten (First-Match) ausgewertet! Eine Regel "deny ip any any" an Position 1 verdeckt alle darunter stehenden permit-Regeln.',
            'Setze in "SRV-GUARD" auf R3 Regel 1 auf "permit tcp any 10.0.3.20/32 port 80" und Regel 2 auf "deny icmp any 10.0.3.20/32" (oder nutze das implizite deny am Ende).',
        ],
        maxPoints: 100,
        startTopology: buildLabOspfAclTopology(),
        checks: [
            {
                id: 'r1-ospf-neighbors',
                label: 'R1 hat mindestens 2 OSPF-Nachbarn im Zustand FULL',
                points: 20,
                kind: 'ospf-neighbors',
                params: { routerId: 'r-1', minNeighbors: 2 },
            },
            {
                id: 'r1-ospf-route',
                label: 'R1 lernt das Servernetz 10.0.3.0/24 per OSPF',
                points: 25,
                kind: 'route-exists',
                params: {
                    deviceId: 'r-1',
                    dst: '10.0.3.0',
                    mask: '255.255.255.0',
                    source: 'ospf',
                },
            },
            {
                id: 'pc1-http-srv1',
                label: 'PC1 erreicht Server1 (10.0.3.20) per HTTP (TCP Port 80)',
                points: 30,
                kind: 'tcp-ok',
                params: { from: 'pc-1', target: '10.0.3.20', port: 80 },
            },
            {
                id: 'pc1-icmp-blocked',
                label: 'ICMP-Ping von PC1 zu Server1 (10.0.3.20) wird verworfen',
                points: 10,
                kind: 'ping-fail',
                params: { from: 'pc-1', to: '10.0.3.20' },
            },
            {
                id: 'acl-blocks-icmp',
                label: 'ACL auf R3 blockiert gezielt ICMP zu 10.0.3.20',
                points: 15,
                kind: 'acl-blocks',
                params: {
                    routerId: 'r-3',
                    from: 'pc-1',
                    to: '10.0.3.20',
                    protocol: 'icmp',
                },
            },
        ],
    },
    {
        id: 'lab-switch-mgmt',
        topic: 'switching',
        title: 'Management-Adresse für einen Switch',
        subtitle: 'SVI in VLAN 1 und Default-Gateway für den Fernzugriff',
        difficulty: 'Einstieg',
        durationMin: 10,
        relatedLessons: ['switch-if', 'cli', 'ssh'],
        scenario: 'Der neue Etagen-Switch SW1 verbindet zwei Arbeitsplätze im Netz 192.168.1.0/24 mit dem Router R1. Die Administration sitzt im Netz 10.0.99.0/24 hinter R1 und soll SW1 aus der Ferne verwalten. Ein Layer-2-Switch leitet Frames weiter, ohne selbst eine IP-Adresse zu brauchen. Für die Fernverwaltung braucht er aber eine eigene Management-Adresse auf einer virtuellen Schnittstelle (SVI) und ein Default-Gateway.',
        tasks: [
            'Gib SW1 die Management-Adresse 192.168.1.2/24 auf der virtuellen Schnittstelle vlan1.',
            'Trage auf SW1 das Default-Gateway 192.168.1.1 (R1) ein, damit Antworten in fremde Netze zurückfinden.',
            'Prüfe vom Admin-PC aus: Ping auf 192.168.1.2 und eine TCP-Verbindung auf Port 22 (SSH) gelingen.',
        ],
        hints: [
            'Die physischen Ports eines Switches haben keine IP-Adresse. Die Management-Adresse liegt auf einer virtuellen Schnittstelle, die zu einem VLAN gehört (hier vlan1).',
            'Konsole von SW1: "set interface vlan1 ip 192.168.1.2/24". Im Reiter "Konfig" geht es auch.',
            'Ohne Gateway kommt der Ping vom Admin-PC zwar an, die Antwort aus 192.168.1.0/24 nach 10.0.99.0/24 findet aber keinen Weg: "set route default via 192.168.1.1".',
        ],
        maxPoints: 100,
        startTopology: buildLabSwitchMgmtTopology(),
        checks: [
            {
                id: 'sw1-svi',
                label: 'SW1 hat die Management-Adresse 192.168.1.2/24 auf vlan1',
                points: 25,
                kind: 'svi-ip',
                params: { deviceId: 'sw-1', vlanId: 1, ip: '192.168.1.2', mask: '255.255.255.0' },
            },
            {
                id: 'sw1-gateway',
                label: 'SW1 nutzt R1 (192.168.1.1) als Default-Gateway',
                points: 25,
                kind: 'route-exists',
                params: { deviceId: 'sw-1', dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '192.168.1.1' },
            },
            {
                id: 'admin-ping-sw1',
                label: 'Admin-PC erreicht SW1 (192.168.1.2) per Ping',
                points: 20,
                kind: 'ping-ok',
                params: { from: 'pc-1', to: '192.168.1.2' },
            },
            {
                id: 'admin-ssh-sw1',
                label: 'Admin-PC baut eine TCP-Verbindung zu SW1 auf Port 22 auf',
                points: 20,
                kind: 'tcp-ok',
                params: { from: 'pc-1', target: '192.168.1.2', port: 22 },
            },
            {
                id: 'pc2-pc3',
                label: 'Die Arbeitsplätze erreichen sich weiterhin (Switching unverändert)',
                points: 10,
                kind: 'ping-ok',
                params: { from: 'pc-2', to: '192.168.1.11' },
            },
        ],
    },
    {
        id: 'lab-ssh',
        topic: 'sicherheit',
        title: 'Fernzugriff nur per SSH',
        subtitle: 'ACL korrigieren: SSH erlauben, Telnet sperren',
        difficulty: 'Einstieg',
        durationMin: 12,
        relatedLessons: ['ssh', 'acl', 'sec-basics'],
        scenario: 'Router R1 trennt das Admin-Netz 10.0.99.0/24 vom Servernetz 10.0.50.0/24. Telnet (TCP/23) überträgt Benutzername, Passwort und jede Eingabe im Klartext. Wer den Verkehr auf dem Übertragungsweg mitschneidet (etwa an einem gespiegelten Switchport), liest alles mit. Ein Kollege hat die ACL "MGMT" auf R1:eth0 (eingehend) verkehrt herum angelegt: Telnet ist offen, SSH (TCP/22) gesperrt.',
        tasks: [
            'Untersuche die ACL "MGMT" auf R1: Welche Regel trifft für TCP/22 und welche für TCP/23 als erste zu?',
            'Ändere die ACL so, dass SSH (TCP/22) erlaubt und Telnet (TCP/23) verworfen wird. Das gilt für beide Adressen von R1.',
            'Der restliche Verkehr muss weiter durchgehen: Der Admin-PC erreicht den Webserver (10.0.50.20) per HTTP.',
        ],
        hints: [
            'Eine ACL wird von oben nach unten gelesen. Die erste passende Regel entscheidet, alle weiteren werden ignoriert.',
            'Die Reihenfolge stimmt schon, aber die Aktionen der ersten beiden Regeln sind vertauscht. Richtig ist "deny tcp any any port 23" und "permit tcp any any port 22". Beide müssen vor "permit ip any any" stehen: Stünde die Sammelregel oben, würde sie Telnet zuerst erlauben. Ohne die Sammelregel am Ende sperrt das implizite Deny den ganzen übrigen Verkehr.',
            'Teste vom Admin-PC mit "curl 10.0.99.1:22" und "curl 10.0.99.1:23". Im Simulator baut curl dabei nur die TCP-Verbindung auf, ähnlich wie "nc -zv" in der Praxis. Im Mitschnitt siehst du den Unterschied: Bei offenem Port kommt ein SYN-ACK zurück. Verwirft die ACL das Paket, kommt gar keine Antwort und curl meldet eine Zeitüberschreitung.',
        ],
        maxPoints: 100,
        startTopology: buildLabSshTopology(),
        checks: [
            {
                id: 'ssh-ok',
                label: 'SSH (TCP/22) vom Admin-PC zu R1 (10.0.99.1) gelingt',
                points: 20,
                kind: 'tcp-ok',
                params: { from: 'pc-1', target: '10.0.99.1', port: 22 },
            },
            {
                id: 'ssh-ok-far',
                label: 'SSH gelingt auch zur zweiten Adresse von R1 (10.0.50.1)',
                points: 15,
                kind: 'tcp-ok',
                params: { from: 'pc-1', target: '10.0.50.1', port: 22 },
            },
            {
                id: 'telnet-blocked',
                label: 'Telnet (TCP/23) zu R1 wird von der ACL verworfen',
                points: 20,
                kind: 'acl-blocks',
                params: { routerId: 'r-1', from: 'pc-1', to: '10.0.99.1', protocol: 'tcp', port: 23 },
            },
            {
                id: 'telnet-blocked-far',
                label: 'Telnet zur zweiten Adresse von R1 (10.0.50.1) verwirft ebenfalls die ACL',
                points: 15,
                kind: 'acl-blocks',
                params: { routerId: 'r-1', from: 'pc-1', to: '10.0.50.1', protocol: 'tcp', port: 23 },
            },
            {
                id: 'web-ok',
                label: 'Admin-PC erreicht den Webserver per HTTP (TCP/80)',
                points: 20,
                kind: 'tcp-ok',
                params: { from: 'pc-1', target: '10.0.50.20', port: 80 },
            },
            {
                id: 'ping-ok',
                label: 'Ping vom Admin-PC zum Webserver funktioniert weiterhin',
                points: 10,
                kind: 'ping-ok',
                params: { from: 'pc-1', to: '10.0.50.20' },
            },
        ],
    },
    {
        id: 'lab-ipv6',
        topic: 'ipv6',
        title: 'IPv6 mit SLAAC und statischen Routen',
        subtitle: 'Router-Advertisement aktivieren und Rückroute ergänzen',
        difficulty: 'Mittel',
        durationMin: 15,
        relatedLessons: ['ipv6', 'ipv6-typen', 'ipv6-routing'],
        scenario: 'Zwei Büronetze werden nur noch mit IPv6 betrieben: 2001:db8:a::/64 an R1 und 2001:db8:b::/64 an R2, verbunden über 2001:db8:12::/64. Die PCs konfigurieren sich selbst per SLAAC. PC1 hat eine globale Adresse, PC2 aber nur seine Link-Local-Adresse (fe80::), und Pings zwischen den Netzen scheitern.',
        tasks: [
            'Sorge dafür, dass R2 auf eth1 das Präfix 2001:db8:b::/64 per Router Advertisement ankündigt, und stoße auf PC2 SLAAC an.',
            'Ergänze auf R2 die statische IPv6-Route ins Netz 2001:db8:a::/64 über 2001:db8:12::1.',
            'Prüfe: PC1 erreicht PC2 per ICMPv6 (ping6).',
        ],
        hints: [
            'SLAAC funktioniert nur, wenn ein Router das /64-Präfix ankündigt. Eine Adresse auf dem Router-Interface allein reicht nicht.',
            'Konsole R2: "set interface eth1 ra-prefix 2001:db8:b::/64", dann auf PC2 "slaac". Der Interface-Identifier entsteht aus der MAC-Adresse (EUI-64).',
            'R1 kennt den Weg zu 2001:db8:b::/64, R2 aber nicht den Rückweg: "set route6 2001:db8:a::/64 via 2001:db8:12::1".',
        ],
        maxPoints: 100,
        startTopology: buildLabIpv6Topology(),
        checks: [
            {
                id: 'pc1-slaac',
                label: 'PC1 hat per SLAAC eine Adresse aus 2001:db8:a::/64',
                points: 10,
                kind: 'ipv6-slaac',
                params: { deviceId: 'pc-1', prefix: '2001:db8:a::/64' },
            },
            {
                id: 'pc2-slaac',
                label: 'PC2 hat per SLAAC eine Adresse aus 2001:db8:b::/64',
                points: 30,
                kind: 'ipv6-slaac',
                params: { deviceId: 'pc-2', prefix: '2001:db8:b::/64' },
            },
            {
                id: 'r2-route6',
                label: 'R2 kennt die Route nach 2001:db8:a::/64 über 2001:db8:12::1',
                points: 30,
                kind: 'route6-exists',
                params: { deviceId: 'r-2', dst: '2001:db8:a::/64', nextHop: '2001:db8:12::1' },
            },
            {
                id: 'ping6-pc1-pc2',
                label: 'PC1 erreicht PC2 per ICMPv6',
                points: 30,
                kind: 'ping-ok',
                params: { from: 'pc-1', toIpv6Of: 'pc-2' },
            },
        ],
    },
    {
        id: 'lab-lacp',
        topic: 'switching',
        title: 'Link-Aggregation mit LACP',
        subtitle: 'Zwei Uplinks zu einem logischen Port bündeln',
        difficulty: 'Mittel',
        durationMin: 12,
        relatedLessons: ['etherchannel', 'stp'],
        scenario: 'Zwischen SW1 und SW2 liegen zwei parallele Kabel. Gebündelt sollen sie doppelte Bandbreite bringen und beim Ausfall eines Kabels weiterlaufen. SW1 verhandelt beide Ports per LACP (IEEE 802.1AX, früher 802.3ad). Auf SW2 ist eth0 aber fest ohne Verhandlung gebündelt ("on") und eth1 gar nicht in der Gruppe. Das Bündel kommt nicht hoch, und PC1 erreicht den Server nicht mehr.',
        tasks: [
            'Lies auf beiden Switches den Status der Gruppe ("show lag").',
            'Nimm auf SW2 eth0 und eth1 in Gruppe 1 auf, mit LACP-Modus active oder passive.',
            'Prüfe: Das Bündel ist auf beiden Seiten mit 2 aktiven Ports oben, und PC1 erreicht den Server.',
        ],
        hints: [
            'Fester Modus "on" sendet keine LACP-Pakete. Treffen "on" und "active" aufeinander, bleibt das Bündel unterbrochen.',
            'Mindestens eine Seite muss "active" sein, die andere darf "passive" warten. Zwei passive Seiten verhandeln nie.',
            'Konsole SW2: "set interface eth0 lag 1 mode passive" und "set interface eth1 lag 1 mode passive".',
        ],
        maxPoints: 100,
        startTopology: buildLabLacpTopology(),
        checks: [
            {
                id: 'sw1-lag',
                label: 'SW1: Gruppe 1 ist oben mit 2 aktiven Ports',
                points: 25,
                kind: 'lag-up',
                params: { deviceId: 'sw-1', group: 1, minActive: 2 },
            },
            {
                id: 'sw2-lag',
                label: 'SW2: Gruppe 1 ist oben mit 2 aktiven Ports, ausgehandelt per LACP',
                points: 35,
                kind: 'lag-up',
                params: { deviceId: 'sw-2', group: 1, minActive: 2, lacp: true },
            },
            {
                id: 'ping-pc1-srv1',
                label: 'PC1 erreicht den Server (10.1.1.20)',
                points: 40,
                kind: 'ping-ok',
                params: { from: 'pc-1', to: '10.1.1.20' },
            },
        ],
    },
    {
        id: 'lab-stp',
        topic: 'vlan',
        title: 'Spanning Tree und Root Bridge',
        subtitle: 'Die richtige Root Bridge per Priorität festlegen',
        difficulty: 'Mittel',
        durationMin: 12,
        relatedLessons: ['stp', 'rstp'],
        scenario: 'Drei Switches bilden ein Dreieck: Core-SW in der Mitte, Etage1-SW und Etage2-SW in den Stockwerken. Die Redundanz ist gewollt, ohne Spanning Tree gäbe es aber eine Broadcast-Schleife. Etage2-SW kam aus dem Lager und trägt noch die Priorität 4096. Damit hat er die Root-Wahl gewonnen. Der Link zwischen Core-SW und Etage1-SW blockiert, und der Verkehr von PC1 zum Server am Core läuft über Etage2-SW, also einen Umweg.',
        tasks: [
            'Lies auf allen drei Switches die STP-Rollen ("show stp"): Wer ist Root, welcher Port blockiert?',
            'Mache Core-SW zur Root Bridge: Setze seine Priorität auf 4096 und die von Etage2-SW zurück auf den Standard 32768.',
            'Prüfe: Core-SW ist Root, genau ein Port im Dreieck blockiert, und beide PCs erreichen den Server.',
        ],
        hints: [
            'Die Root Bridge ist der Switch mit der kleinsten Bridge-ID. Die Bridge-ID besteht aus Priorität (Vielfaches von 4096) und MAC-Adresse.',
            'Konsole Core-SW: "set stp priority 4096". Konsole Etage2-SW: "set stp priority 32768".',
            'Nach der Neuwahl blockiert ein Port auf dem Link zwischen den beiden Etagen-Switches, also am weitesten weg vom Root.',
        ],
        maxPoints: 100,
        startTopology: buildLabStpTopology(),
        checks: [
            {
                id: 'core-root',
                label: 'Core-SW ist Root Bridge mit Priorität 4096, Etage2-SW steht wieder auf 32768',
                points: 40,
                kind: 'stp-root',
                params: { deviceId: 'sw-2', rootDeviceId: 'sw-1', lowestPriorityAmong: ['sw-1', 'sw-2', 'sw-3'], priorities: { 'sw-1': 4096, 'sw-3': 32768 } },
            },
            {
                id: 'one-blocked',
                label: 'Im Dreieck blockiert genau ein Port (schleifenfrei)',
                points: 20,
                kind: 'stp-root',
                params: { deviceId: 'sw-1', rootDeviceId: 'sw-1', blockedPorts: 1, among: ['sw-1', 'sw-2', 'sw-3'] },
            },
            {
                id: 'pc1-srv',
                label: 'PC1 (Etage 1) erreicht den Server',
                points: 20,
                kind: 'ping-ok',
                params: { from: 'pc-1', to: '10.2.0.20' },
            },
            {
                id: 'pc2-srv',
                label: 'PC2 (Etage 2) erreicht den Server',
                points: 20,
                kind: 'ping-ok',
                params: { from: 'pc-2', to: '10.2.0.20' },
            },
        ],
    },
];
const LEVELS = ['Einstieg', 'Mittel', 'Prüfungsnah'];
const labRank = (l) => LAB_TOPICS.findIndex((t) => t.id === l.topic) * LEVELS.length + LEVELS.indexOf(l.difficulty);
/** Ordered by topic, inside a topic from beginner to exam level. */
export const LABS = [...BASE_LABS, ...TOPIC_LABS].sort((a, b) => labRank(a) - labRank(b));
export function getLabById(id) {
    return LABS.find((l) => l.id === id);
}
export function getLabsForLesson(lessonId) {
    return LABS.filter((l) => l.relatedLessons.includes(lessonId));
}
/* ==========================================================================
 * Isolated Lab Evaluation Engine
 * ========================================================================== */
function findDevice(topo, id) {
    return topo.devices.find((d) => d.id === id);
}
function globalIpv6Of(topo, id) {
    const dev = findDevice(topo, id);
    for (const i of dev?.interfaces ?? []) {
        const a = i.ipv6 ? String(i.ipv6).split('/')[0] : '';
        if (a && !a.toLowerCase().startsWith('fe80'))
            return a;
    }
    return null;
}
/** In the probe, hosts ask for Router Advertisements again, so only a prefix that is announced right now counts. */
function summarizeDropReason(evs) {
    for (let i = evs.length - 1; i >= 0; i--) {
        const ev = evs[i];
        if (ev.kind === 'decision' &&
            (ev.action === 'acl-denied' ||
                ev.action === 'unreachable' ||
                ev.action === 'vlan-dropped' ||
                ev.action === 'dropped' ||
                ev.action === 'fault-dropped' ||
                ev.action === 'mtu-dropped')) {
            return ev.reason;
        }
    }
    return null;
}
function collectCliLines(evs, deviceId) {
    const out = [];
    for (const ev of evs) {
        if (ev.kind === 'cli:output' && ev.deviceId === deviceId) {
            for (const line of ev.lines)
                out.push(line);
        }
    }
    return out;
}
function hasMatchingDhcpPool(topo, network, mask) {
    for (const dev of topo.devices) {
        if (dev.powered === false || !dev.dhcpPools)
            continue;
        for (const pool of dev.dhcpPools) {
            if (isValidIpv4(pool.network) &&
                isValidMask(pool.mask) &&
                networkAddress(pool.network, pool.mask) === network &&
                pool.mask === mask) {
                return true;
            }
        }
    }
    return false;
}
function evaluateCheck(check, liveSim, liveTopo, probeSim) {
    const p = check.params;
    const makeResult = (passed, detail) => ({
        id: check.id,
        label: check.label,
        points: check.points,
        passed,
        detail,
    });
    switch (check.kind) {
        case 'ping-ok':
        case 'ping-fail': {
            const from = String(p.from ?? '');
            let to = String(p.to ?? '');
            if (typeof p.toIpv6Of === 'string') {
                // Ziel ist die aktuelle globale IPv6-Adresse eines Geräts (z. B. per SLAAC erzeugt)
                to = globalIpv6Of(probeSim.getTopology(), p.toIpv6Of) ?? '';
                if (!to) {
                    const name = findDevice(probeSim.getTopology(), p.toIpv6Of)?.name ?? p.toIpv6Of;
                    return makeResult(false, `${name} hat keine globale IPv6-Adresse, also gibt es kein Ziel für den Ping.`);
                }
            }
            const count = typeof p.count === 'number' ? p.count : 2;
            const timeoutMs = typeof p.timeoutMs === 'number' ? p.timeoutMs : 500;
            const fromDev = findDevice(probeSim.getTopology(), from);
            if (!fromDev) {
                return makeResult(false, `Quellgerät "${from}" existiert in der Topologie nicht.`);
            }
            probeSim.clearEventLog();
            const start = probeSim.ping(from, to, { count, intervalMs: 100, timeoutMs });
            const evs = start.ok ? probeSim.runToIdle() : [];
            const lines = collectCliLines(evs, from);
            const replies = lines.filter((l) => l.includes('64 Bytes von ')).length;
            if (check.kind === 'ping-ok') {
                if (replies > 0) {
                    return makeResult(true, `Ping von ${fromDev.name} nach ${to} erfolgreich (${replies}/${count} Antworten erhalten).`);
                }
                const reason = !start.ok
                    ? start.error ?? 'Ping konnte nicht gestartet werden.'
                    : summarizeDropReason(evs) ?? 'Zeitüberschreitung (keine ICMP-Antwort erhalten).';
                return makeResult(false, `Ping von ${fromDev.name} nach ${to} fehlgeschlagen: ${reason}`);
            }
            else {
                if (replies === 0) {
                    return makeResult(true, `Ping von ${fromDev.name} nach ${to} wie erwartet nicht erfolgreich (0 Antworten).`);
                }
                return makeResult(false, `Ping von ${fromDev.name} nach ${to} war erfolgreich (${replies} Antworten), sollte aber blockiert/isoliert sein.`);
            }
        }
        case 'tcp-ok':
        case 'tcp-fail': {
            const from = String(p.from ?? '');
            const target = String(p.target ?? '');
            const port = typeof p.port === 'number' ? p.port : 80;
            const fromDev = findDevice(probeSim.getTopology(), from);
            if (!fromDev) {
                return makeResult(false, `Quellgerät "${from}" existiert in der Topologie nicht.`);
            }
            probeSim.clearEventLog();
            const start = probeSim.testTcp(from, target, port);
            const evs = start.ok ? probeSim.runToIdle() : [];
            const lines = collectCliLines(evs, from);
            const succeeded = lines.some((l) => l.includes('SYN-ACK') && l.includes('erfolgreich'));
            if (check.kind === 'tcp-ok') {
                if (succeeded) {
                    return makeResult(true, `TCP-Verbindung von ${fromDev.name} zu ${target}:${port} erfolgreich aufgebaut (SYN-ACK).`);
                }
                const reason = !start.ok
                    ? start.error ?? 'TCP-Test konnte nicht gestartet werden.'
                    : summarizeDropReason(evs) ?? 'Keine SYN-ACK-Antwort erhalten (Timeout).';
                return makeResult(false, `TCP-Test von ${fromDev.name} zu ${target}:${port} fehlgeschlagen: ${reason}`);
            }
            else {
                if (!succeeded) {
                    return makeResult(true, `TCP-Verbindung von ${fromDev.name} zu ${target}:${port} wie erwartet blockiert.`);
                }
                return makeResult(false, `TCP-Verbindung von ${fromDev.name} zu ${target}:${port} war erfolgreich, sollte aber blockiert sein.`);
            }
        }
        case 'dns-resolves': {
            const from = String(p.from ?? '');
            const hostname = String(p.hostname ?? '');
            const expectedIp = String(p.expectedIp ?? '');
            const recType = (typeof p.type === 'string' ? p.type : 'A');
            const fromDev = findDevice(probeSim.getTopology(), from);
            if (!fromDev) {
                return makeResult(false, `Client "${from}" existiert in der Topologie nicht.`);
            }
            if (!fromDev.dnsServer) {
                return makeResult(false, `Auf ${fromDev.name} ist kein DNS-Server konfiguriert (z. B. über DHCP-Option DNS zuweisen).`);
            }
            probeSim.clearEventLog();
            const start = probeSim.dnsLookup(from, hostname, recType);
            const evs = start.ok ? probeSim.runToIdle() : [];
            const dnsDecision = evs.find((e) => e.kind === 'decision' &&
                e.deviceId === from &&
                e.action === 'dns-resolved' &&
                !e.summary.includes('NXDOMAIN'));
            const cliLines = collectCliLines(evs, from);
            const matched = Boolean(dnsDecision) &&
                (dnsDecision.summary.includes(expectedIp) ||
                    cliLines.some((l) => l.includes(expectedIp)));
            if (matched) {
                return makeResult(true, `DNS-Auflösung auf ${fromDev.name}: ${hostname} → ${expectedIp} erfolgreich.`);
            }
            const reason = !start.ok
                ? start.error ?? 'DNS-Anfrage konnte nicht gesendet werden.'
                : summarizeDropReason(evs) ?? `Keine gültige Antwort für ${hostname} (erwartet ${expectedIp}).`;
            return makeResult(false, `DNS-Auflösung für ${hostname} fehlgeschlagen: ${reason}`);
        }
        case 'dhcp-bound': {
            const deviceId = String(p.deviceId ?? '');
            const ifaceId = typeof p.ifaceId === 'string' ? p.ifaceId : 'eth0';
            const subnetStr = String(p.subnet ?? '');
            const expectedGw = typeof p.gateway === 'string' ? p.gateway : undefined;
            const expectedDns = typeof p.dns === 'string' ? p.dns : undefined;
            const parsedNet = parseCidr(subnetStr);
            if (!parsedNet) {
                return makeResult(false, `Ungültige Subnetz-Prüfregel "${subnetStr}".`);
            }
            const checkDeviceBinding = (topo) => {
                const dev = findDevice(topo, deviceId);
                if (!dev)
                    return { ok: false, detail: `Gerät "${deviceId}" nicht gefunden.` };
                const iface = dev.interfaces.find((i) => i.id === ifaceId);
                if (!iface || !iface.ip || !iface.mask) {
                    return {
                        ok: false,
                        detail: `${dev.name}:${ifaceId} besitzt noch keine zugewiesene IPv4-Adresse.`,
                    };
                }
                if (!isInSubnet(iface.ip, parsedNet.network, parsedNet.mask) || iface.mask !== parsedNet.mask) {
                    return {
                        ok: false,
                        detail: `${dev.name}:${ifaceId} hat ${iface.ip}/${maskToPrefix(iface.mask)}, erwartet ein Host in ${parsedNet.network}/${parsedNet.prefix}.`,
                    };
                }
                if (expectedGw) {
                    const hasGw = (dev.routes ?? []).some((r) => r.dst === '0.0.0.0' && r.mask === '0.0.0.0' && r.nextHop === expectedGw);
                    if (!hasGw) {
                        return {
                            ok: false,
                            detail: `${dev.name} erhielt IP ${iface.ip}, aber Standard-Gateway ${expectedGw} fehlt (DHCP-Option Gateway prüfen).`,
                        };
                    }
                }
                if (expectedDns && dev.dnsServer !== expectedDns) {
                    return {
                        ok: false,
                        detail: `${dev.name} erhielt IP ${iface.ip}, aber DNS-Server ist "${dev.dnsServer ?? 'leer'}" statt ${expectedDns}.`,
                    };
                }
                return {
                    ok: true,
                    detail: `${dev.name}:${ifaceId} per DHCP konfiguriert (${iface.ip}/${parsedNet.prefix}${expectedGw ? `, GW ${expectedGw}` : ''}${expectedDns ? `, DNS ${expectedDns}` : ''}).`,
                };
            };
            const poolExists = hasMatchingDhcpPool(liveTopo, parsedNet.network, parsedNet.mask);
            const liveDev = findDevice(liveTopo, deviceId);
            const liveIf = liveDev?.interfaces.find((i) => i.id === ifaceId);
            if (liveDev && liveIf && !liveIf.dhcp) {
                return makeResult(false, `${liveDev.name}:${ifaceId} ist statisch konfiguriert. Stelle die Schnittstelle im Reiter "Konfig" auf DHCP um.`);
            }
            // The student has to request the address; the probe below only shows that the pool still works
            const liveCheck = checkDeviceBinding(liveTopo);
            if (liveCheck.ok && typeof p.rangeStart === 'string' && typeof p.rangeEnd === 'string') {
                const n = ipToInt(liveIf.ip);
                if (n < ipToInt(p.rangeStart) || n > ipToInt(p.rangeEnd)) {
                    return makeResult(false, `${liveDev.name} hat ${liveIf.ip}, gefordert ist eine Adresse von ${p.rangeStart} bis ${p.rangeEnd}. Passe den Bereich an und fordere neu an ("dhclient").`);
                }
            }
            if (!liveCheck.ok) {
                return makeResult(false, poolExists ? `${liveCheck.detail} Fordere auf dem PC eine Adresse an ("dhclient").` : `${liveCheck.detail} Es gibt noch keinen passenden DHCP-Pool.`);
            }
            // Always prove DHCP with a fresh DORA on the isolated probe copy.
            // Clear the client's IP, gateway and DNS first so static leftovers cannot pass.
            probeSim.configureInterface(deviceId, ifaceId, { ip: undefined, mask: undefined });
            probeSim.removeRoute(deviceId, '0.0.0.0', '0.0.0.0');
            probeSim.setDnsServer(deviceId, null);
            probeSim.clearEventLog();
            const req = probeSim.requestDhcp(deviceId, ifaceId);
            const evs = req.ok ? probeSim.runToIdle() : [];
            const gotAck = evs.some((e) => e.kind === 'decision' && e.deviceId === deviceId && e.action === 'dhcp-assigned');
            if (!gotAck) {
                const msg = !poolExists
                    ? `Kein passender DHCP-Pool für ${parsedNet.network}/${parsedNet.prefix} gefunden — DHCP Discover blieb unbeantwortet.`
                    : `DHCP-Anforderung (DORA) auf ${deviceId} erhielt kein DHCP Ack.`;
                return makeResult(false, msg);
            }
            const cloneCheck = checkDeviceBinding(probeSim.getTopology());
            return makeResult(cloneCheck.ok, cloneCheck.detail);
        }
        case 'nat-active': {
            const routerId = String(p.routerId ?? '');
            const triggerFrom = typeof p.triggerFrom === 'string' ? p.triggerFrom : undefined;
            const triggerTarget = typeof p.triggerTarget === 'string' ? p.triggerTarget : undefined;
            const triggerPort = typeof p.triggerPort === 'number' ? p.triggerPort : undefined;
            const router = findDevice(probeSim.getTopology(), routerId);
            if (!router) {
                return makeResult(false, `Router "${routerId}" existiert nicht.`);
            }
            if (!router.nat || !router.nat.enabled) {
                return makeResult(false, `NAT/PAT ist auf ${router.name} derzeit deaktiviert.`);
            }
            if (!router.nat.outsideIface || router.nat.insideIfaces.length === 0) {
                return makeResult(false, `NAT/PAT auf ${router.name} benötigt mindestens eine Inside- und eine Outside-Schnittstelle.`);
            }
            let translations;
            if (triggerFrom && triggerTarget) {
                // Only a translation created or used by fresh traffic from the client counts
                const t0 = probeSim.getTime();
                const clientIps = new Set((findDevice(probeSim.getTopology(), triggerFrom)?.interfaces ?? []).map((i) => i.ip).filter(Boolean));
                probeSim.clearEventLog();
                if (triggerPort) {
                    probeSim.testTcp(triggerFrom, triggerTarget, triggerPort);
                }
                else {
                    probeSim.ping(triggerFrom, triggerTarget, { count: 1, timeoutMs: 400 });
                }
                probeSim.runToIdle();
                translations = probeSim
                    .getNatTranslations(routerId)
                    .filter((t) => (t.lastUsedMs ?? t.createdAtMs) >= t0 && clientIps.has(t.insideLocal));
            }
            else {
                translations = probeSim.getNatTranslations(routerId);
                if (translations.length === 0)
                    translations = liveSim.getNatTranslations(routerId);
            }
            if (translations.length > 0) {
                const first = translations[0];
                return makeResult(true, `NAT/PAT aktiv auf ${router.name}: ${first.insideLocal}:${first.insideLocalPort} → ${first.insideGlobal}:${first.insideGlobalPort} (${translations.length} Einträge).`);
            }
            return makeResult(false, `NAT/PAT ist auf ${router.name} eingeschaltet, aber es kam noch keine Übersetzung zustande (Inside/Outside-Interfaces und Routing prüfen).`);
        }
        case 'ospf-neighbors': {
            const routerId = String(p.routerId ?? '');
            const minNeighbors = typeof p.minNeighbors === 'number' ? p.minNeighbors : 1;
            const router = findDevice(probeSim.getTopology(), routerId);
            if (!router) {
                return makeResult(false, `Router "${routerId}" existiert nicht.`);
            }
            const neighbors = probeSim
                .getOspfNeighbors(routerId)
                .filter((n) => n.state === 'FULL');
            if (neighbors.length >= minNeighbors) {
                return makeResult(true, `${router.name} hat ${neighbors.length} OSPF-Nachbarn im Zustand FULL (${neighbors.map((n) => n.routerId).join(', ')}).`);
            }
            return makeResult(false, `${router.name} hat nur ${neighbors.length} FULL-OSPF-Nachbarn (erwartet mindestens ${minNeighbors}).`);
        }
        case 'vlan-config': {
            const deviceId = String(p.deviceId ?? '');
            const ifaceId = typeof p.ifaceId === 'string' ? p.ifaceId : '';
            const dev = findDevice(probeSim.getTopology(), deviceId);
            if (!dev) {
                return makeResult(false, `Gerät "${deviceId}" existiert nicht.`);
            }
            if (dev.powered === false) {
                return makeResult(false, `Gerät ${dev.name} ist ausgeschaltet (stromlos).`);
            }
            // Check Router-on-a-Stick subinterface if requested
            if (typeof p.subinterfaceVlan === 'number') {
                const targetVlan = p.subinterfaceVlan;
                const expectedIp = typeof p.expectedIp === 'string' ? p.expectedIp : undefined;
                const expectedMask = typeof p.expectedMask === 'string' ? p.expectedMask : undefined;
                const sub = dev.interfaces.find((i) => i.up &&
                    i.vlanId === targetVlan &&
                    Boolean(i.parentId) &&
                    (!ifaceId || i.parentId === ifaceId));
                if (!sub) {
                    return makeResult(false, `Auf ${dev.name} fehlt ein aktives 802.1Q-Subinterface für VLAN ${targetVlan}${ifaceId ? ` unter ${ifaceId}` : ''}.`);
                }
                if (expectedIp && sub.ip !== expectedIp) {
                    return makeResult(false, `Subinterface ${sub.name} (VLAN ${targetVlan}) hat IP "${sub.ip ?? 'leer'}", erwartet ${expectedIp}.`);
                }
                if (expectedMask && sub.mask !== expectedMask) {
                    return makeResult(false, `Subinterface ${sub.name} (VLAN ${targetVlan}) hat Maske "${sub.mask ?? 'leer'}", erwartet ${expectedMask}.`);
                }
                return makeResult(true, `Subinterface ${sub.name} auf ${dev.name} aktiv für VLAN ${targetVlan}${sub.ip && sub.mask ? ` (${sub.ip}/${maskToPrefix(sub.mask)})` : ''}.`);
            }
            const iface = dev.interfaces.find((i) => i.id === ifaceId);
            if (!iface) {
                return makeResult(false, `Schnittstelle "${ifaceId}" auf ${dev.name} nicht gefunden.`);
            }
            if (!iface.up) {
                return makeResult(false, `Schnittstelle ${dev.name}:${iface.name} ist deaktiviert (DOWN).`);
            }
            if (p.mode === 'trunk') {
                if (iface.switchportMode !== 'trunk') {
                    return makeResult(false, `${dev.name}:${iface.name} steht auf "${iface.switchportMode ?? 'access'}" statt "trunk".`);
                }
                const reqVlans = Array.isArray(p.allowedVlans)
                    ? p.allowedVlans.filter((v) => typeof v === 'number')
                    : [];
                const allowed = iface.allowedVlans ?? 'all';
                const missing = allowed === 'all' ? [] : reqVlans.filter((v) => !allowed.includes(v));
                if (missing.length > 0) {
                    return makeResult(false, `Trunk ${dev.name}:${iface.name} erlaubt VLAN ${missing.join(', ')} noch nicht.`);
                }
                return makeResult(true, `${dev.name}:${iface.name} ist als 802.1Q-Trunk aktiv (erlaubt VLAN ${reqVlans.join(', ') || 'alle'}).`);
            }
            if (p.mode === 'access') {
                const mode = iface.switchportMode ?? 'access';
                const accVlan = iface.accessVlan ?? 1;
                const expectedVlan = typeof p.accessVlan === 'number' ? p.accessVlan : 1;
                if (mode !== 'access' || accVlan !== expectedVlan) {
                    return makeResult(false, `${dev.name}:${iface.name} ist ${mode} VLAN ${accVlan}, erwartet Access VLAN ${expectedVlan}.`);
                }
                return makeResult(true, `${dev.name}:${iface.name} ist korrekt als Access-Port in VLAN ${expectedVlan} konfiguriert.`);
            }
            const expectedIp = typeof p.expectedIp === 'string' ? p.expectedIp : undefined;
            const expectedMask = typeof p.expectedMask === 'string' ? p.expectedMask : undefined;
            if (expectedIp && iface.ip !== expectedIp) {
                return makeResult(false, `${dev.name}:${iface.name} hat IP "${iface.ip ?? 'leer'}", erwartet ${expectedIp}.`);
            }
            if (expectedMask && iface.mask !== expectedMask) {
                return makeResult(false, `${dev.name}:${iface.name} hat Subnetzmaske "${iface.mask ?? 'leer'}", erwartet ${expectedMask}.`);
            }
            return makeResult(true, `Konfiguration auf ${dev.name}:${iface.name} ist korrekt.`);
        }
        case 'route-exists': {
            const deviceId = String(p.deviceId ?? '');
            const dst = String(p.dst ?? '');
            const mask = String(p.mask ?? '');
            const nextHop = typeof p.nextHop === 'string' ? p.nextHop : undefined;
            const source = typeof p.source === 'string' ? p.source : undefined;
            const dev = findDevice(probeSim.getTopology(), deviceId);
            if (!dev) {
                return makeResult(false, `Gerät "${deviceId}" existiert nicht.`);
            }
            if (!isValidIpv4(dst) || !isValidMask(mask)) {
                return makeResult(false, `Ungültige Zielnetz-Prüfregel ${dst}/${mask}.`);
            }
            const normTarget = networkAddress(dst, mask);
            const prefix = maskToPrefix(mask);
            const routes = probeSim.getRoutes(deviceId);
            const found = routes.find((r) => {
                if (r.mask !== mask)
                    return false;
                if (networkAddress(r.dst, r.mask) !== normTarget)
                    return false;
                if (nextHop && r.nextHop !== nextHop)
                    return false;
                if (source && (r.source ?? r.type) !== source)
                    return false;
                return true;
            });
            if (found) {
                return makeResult(true, `Route ${normTarget}/${prefix} auf ${dev.name} vorhanden (${found.source ?? found.type}${found.nextHop ? ` via ${found.nextHop}` : ''}).`);
            }
            return makeResult(false, `Auf ${dev.name} fehlt die erwartete Route ${normTarget}/${prefix}${nextHop ? ` über ${nextHop}` : ''}${source ? ` (Quelle: ${source})` : ''}.`);
        }
        case 'acl-blocks': {
            const routerId = String(p.routerId ?? '');
            const from = String(p.from ?? '');
            const to = String(p.to ?? '');
            const protocol = p.protocol === 'tcp' ? 'tcp' : 'icmp';
            const port = typeof p.port === 'number' ? p.port : 80;
            const router = findDevice(probeSim.getTopology(), routerId);
            const fromDev = findDevice(probeSim.getTopology(), from);
            if (!router || !fromDev) {
                return makeResult(false, `Router "${routerId}" oder Quellgerät "${from}" nicht gefunden.`);
            }
            probeSim.clearEventLog();
            const start = protocol === 'tcp'
                ? probeSim.testTcp(from, to, port)
                : probeSim.ping(from, to, { count: 1, timeoutMs: 400 });
            const evs = start.ok ? probeSim.runToIdle() : [];
            const lines = collectCliLines(evs, from);
            const succeeded = protocol === 'tcp'
                ? lines.some((l) => l.includes('SYN-ACK') && l.includes('erfolgreich'))
                : lines.some((l) => l.includes('64 Bytes von '));
            const aclDenied = evs.find((e) => e.kind === 'decision' && e.deviceId === routerId && e.action === 'acl-denied');
            if (!succeeded && aclDenied) {
                return makeResult(true, `ACL auf ${router.name} blockiert ${protocol.toUpperCase()}-Verkehr von ${fromDev.name} nach ${to} wie gefordert.`);
            }
            if (succeeded) {
                return makeResult(false, `${protocol.toUpperCase()}-Verkehr von ${fromDev.name} nach ${to} wurde NICHT blockiert — ACL-Regeln auf ${router.name} prüfen.`);
            }
            const otherReason = summarizeDropReason(evs) ?? 'Verkehr erreichte die ACL auf dem Router gar nicht.';
            return makeResult(false, `Kein ACL-Treffer auf ${router.name}: ${otherReason}`);
        }
        case 'device-powered': {
            const deviceId = String(p.deviceId ?? '');
            const dev = findDevice(probeSim.getTopology(), deviceId);
            if (!dev) {
                return makeResult(false, `Gerät "${deviceId}" existiert in der Topologie nicht.`);
            }
            if (dev.powered === false) {
                return makeResult(false, `${dev.name} ist derzeit stromlos (ausgeschaltet) — bitte über PDU / Netzteil einschalten.`);
            }
            return makeResult(true, `${dev.name} ist eingeschaltet und wird mit Strom versorgt.`);
        }
        case 'link-healthy': {
            const topo = probeSim.getTopology();
            const linkId = typeof p.linkId === 'string' && p.linkId.length > 0 ? p.linkId : undefined;
            const deviceA = typeof p.deviceA === 'string' && p.deviceA.length > 0 ? p.deviceA : undefined;
            const deviceB = typeof p.deviceB === 'string' && p.deviceB.length > 0 ? p.deviceB : undefined;
            const cableType = typeof p.cableType === 'string' && p.cableType.length > 0 ? p.cableType : undefined;
            const matchesCable = (ct) => {
                if (!cableType)
                    return true;
                if (cableType === 'fiber')
                    return ct === 'fiber-sm' || ct === 'fiber-mm';
                return ct === cableType;
            };
            const matchingEndpoints = topo.links.filter((l) => {
                if (linkId)
                    return l.id === linkId;
                if (deviceA && deviceB) {
                    return ((l.a.deviceId === deviceA && l.b.deviceId === deviceB) ||
                        (l.a.deviceId === deviceB && l.b.deviceId === deviceA));
                }
                return false;
            });
            const devAName = deviceA ? (findDevice(topo, deviceA)?.name ?? deviceA) : '';
            const devBName = deviceB ? (findDevice(topo, deviceB)?.name ?? deviceB) : '';
            const linkDesc = linkId
                ? `Link "${linkId}"`
                : deviceA && deviceB
                    ? `${devAName} ↔ ${devBName}`
                    : 'angeforderter Link';
            const matchingCable = matchingEndpoints.filter((l) => matchesCable(l.cableType));
            const healthy = matchingCable.find((l) => l.up && !l.faults?.cableCut);
            if (healthy) {
                return makeResult(true, `Verbindung ${linkDesc} (${healthy.cableType ?? 'Standard'}) ist aktiv und störungsfrei.`);
            }
            if (matchingCable.some((l) => l.faults?.cableCut)) {
                return makeResult(false, `Verbindung ${linkDesc} ist durch Kabelbruch (cableCut) unterbrochen.`);
            }
            if (matchingCable.some((l) => !l.up)) {
                return makeResult(false, `Verbindung ${linkDesc} ist deaktiviert (DOWN).`);
            }
            if (matchingEndpoints.length > 0 && cableType) {
                const foundTypes = matchingEndpoints.map((l) => l.cableType ?? 'unbekannt').join(', ');
                return makeResult(false, `Verbindung ${linkDesc} nutzt Kabeltyp "${foundTypes}" statt "${cableType}".`);
            }
            return makeResult(false, `Keine passende Verbindung ${linkDesc} gefunden.`);
        }
        case 'iface-up': {
            const deviceId = String(p.deviceId ?? '');
            const ifaceId = String(p.ifaceId ?? '');
            const dev = findDevice(probeSim.getTopology(), deviceId);
            if (!dev) {
                return makeResult(false, `Gerät "${deviceId}" existiert nicht.`);
            }
            const iface = dev.interfaces.find((i) => i.id === ifaceId);
            if (!iface) {
                return makeResult(false, `Schnittstelle "${ifaceId}" auf ${dev.name} nicht gefunden.`);
            }
            if (iface.up === true) {
                return makeResult(true, `Schnittstelle ${dev.name}:${iface.name} ist administrativ UP.`);
            }
            return makeResult(false, `Schnittstelle ${dev.name}:${iface.name} ist administrativ abgeschaltet (DOWN).`);
        }
        case 'stp-root': {
            const deviceId = String(p.deviceId ?? '');
            const rootId = String(p.rootDeviceId ?? '');
            const topo = probeSim.getTopology();
            const st = probeSim.getStpState(deviceId);
            const rootName = findDevice(topo, rootId)?.name ?? rootId;
            if (!st || !st.enabled) {
                return makeResult(false, `Auf ${findDevice(topo, deviceId)?.name ?? deviceId} läuft kein Spanning Tree.`);
            }
            if (st.rootDeviceId !== rootId) {
                const actual = findDevice(topo, st.rootDeviceId)?.name ?? st.rootDeviceId;
                return makeResult(false, `Root Bridge ist ${actual} (Bridge-ID ${st.rootBridgeId}), nicht ${rootName}.`);
            }
            if (Array.isArray(p.lowestPriorityAmong)) {
                const prio = (id) => findDevice(topo, id)?.stpPriority ?? 32768;
                const rootPrio = prio(rootId);
                const rivals = p.lowestPriorityAmong.map(String).filter((id) => id !== rootId && prio(id) <= rootPrio);
                if (rivals.length) {
                    const names = rivals.map((id) => `${findDevice(topo, id)?.name ?? id} (${prio(id)})`).join(', ');
                    return makeResult(false, `${rootName} ist nur per MAC-Adresse Root: Priorität ${rootPrio} ist nicht niedriger als bei ${names}. Die Root Bridge sollte per Priorität feststehen.`);
                }
            }
            if (p.priorities && typeof p.priorities === 'object') {
                for (const [id, want] of Object.entries(p.priorities)) {
                    const have = findDevice(topo, id)?.stpPriority ?? 32768;
                    if (have !== want) {
                        return makeResult(false, `${findDevice(topo, id)?.name ?? id} hat Priorität ${have}, gefordert ist ${want}.`);
                    }
                }
            }
            if (typeof p.blockedPorts === 'number') {
                const among = Array.isArray(p.among) ? p.among.map(String) : [deviceId];
                const blocked = among.flatMap((id) => Object.values(probeSim.getStpState(id)?.ports ?? {})
                    .filter((port) => port.role === 'BLK')
                    .map((port) => `${findDevice(topo, id)?.name ?? id}:${port.portId}`));
                if (blocked.length !== p.blockedPorts) {
                    return makeResult(false, `${blocked.length} blockierte Ports (${blocked.join(', ') || 'keiner'}), erwartet ${p.blockedPorts}.`);
                }
                return makeResult(true, `${rootName} ist Root, blockiert: ${blocked.join(', ')}.`);
            }
            return makeResult(true, `${rootName} ist Root Bridge (Bridge-ID ${st.rootBridgeId}).`);
        }
        case 'lag-up': {
            const deviceId = String(p.deviceId ?? '');
            const group = typeof p.group === 'number' ? p.group : 1;
            const minActive = typeof p.minActive === 'number' ? p.minActive : 2;
            const name = findDevice(probeSim.getTopology(), deviceId)?.name ?? deviceId;
            const lag = probeSim.getLagGroups(deviceId).find((g) => g.group === group);
            if (!lag)
                return makeResult(false, `${name} hat keine Port-Gruppe ${group}.`);
            if (p.lacp === true && lag.mode === 'on') {
                return makeResult(false, `Gruppe ${group} auf ${name} ist fest gebündelt ("on") statt per LACP ausgehandelt.`);
            }
            if (lag.status !== 'up' || lag.activeMembers.length < minActive) {
                return makeResult(false, `Gruppe ${group} auf ${name}: Status ${lag.status}, aktiv ${lag.activeMembers.length}/${lag.members.length} Ports (${lag.members.join(', ') || 'keine'}).` +
                    (lag.suspendedMembers?.length
                        ? ` Ausgesetzt wegen abweichender Geschwindigkeit oder VLAN-Einstellung: ${lag.suspendedMembers.join(', ')}.`
                        : ''));
            }
            return makeResult(true, `Gruppe ${group} auf ${name} ist oben (${lag.mode}): ${lag.activeMembers.join(' + ')}, ${lag.speedMbps} Mbit/s.`);
        }
        case 'ipv6-slaac': {
            const deviceId = String(p.deviceId ?? '');
            const prefix = String(p.prefix ?? '');
            const dev = findDevice(probeSim.getTopology(), deviceId);
            if (!dev)
                return makeResult(false, `Gerät "${deviceId}" existiert nicht.`);
            const iface = dev.interfaces.find((i) => i.slaac && i.ipv6 && ipv6InPrefix(String(i.ipv6).split('/')[0], prefix));
            if (iface) {
                // An address alone proves nothing: SLAAC on the probe must arrive at the same one
                const addr = String(iface.ipv6).split('/')[0];
                probeSim.configureIpv6(deviceId, iface.id, { ipv6: null });
                const started = probeSim.triggerSlaac(deviceId, iface.id);
                if (started.ok)
                    probeSim.runToIdle();
                const again = findDevice(probeSim.getTopology(), deviceId)?.interfaces.find((i) => i.id === iface.id)?.ipv6;
                if (again && String(again).split('/')[0] === addr) {
                    return makeResult(true, `${dev.name} hat per SLAAC ${addr} aus ${prefix}.`);
                }
                probeSim.configureIpv6(deviceId, iface.id, { ipv6: iface.ipv6 });
                return makeResult(false, `${dev.name} hat ${addr}, aber nicht per SLAAC. Entferne die feste Adresse, lass den Router ${prefix} ankündigen und stoße "slaac" an.`);
            }
            return makeResult(false, `${dev.name} bekommt per SLAAC keine Adresse aus ${prefix}. Kündigt ein Router dieses Präfix an?`);
        }
        case 'svi-ip': {
            const deviceId = String(p.deviceId ?? '');
            const vlanId = Number(p.vlanId);
            const dev = findDevice(liveTopo, deviceId);
            if (!dev)
                return makeResult(false, `Gerät "${deviceId}" existiert nicht.`);
            const svi = dev.interfaces.find((i) => i.isSvi && i.vlanId === vlanId);
            if (!svi) {
                const other = dev.interfaces.find((i) => i.isSvi);
                return makeResult(false, other ? `${dev.name} hat die SVI ${other.name}, gefordert ist vlan${vlanId}.` : `${dev.name} hat keine SVI vlan${vlanId}.`);
            }
            if (!svi.up)
                return makeResult(false, `${svi.name} auf ${dev.name} ist administrativ down.`);
            if (!(dev.vlans ?? []).some((v) => v.id === vlanId)) {
                return makeResult(false, `VLAN ${vlanId} existiert auf ${dev.name} nicht.`);
            }
            if (svi.ip !== p.ip || svi.mask !== p.mask) {
                return makeResult(false, `${svi.name} hat ${svi.ip ?? 'keine IP'}/${svi.mask ? maskToPrefix(svi.mask) : '?'}, erwartet ${p.ip}/${maskToPrefix(String(p.mask))}.`);
            }
            return makeResult(true, `${svi.name} auf ${dev.name}: ${svi.ip}/${maskToPrefix(svi.mask)}.`);
        }
        case 'ssh-setup': {
            const dev = findDevice(liveTopo, String(p.deviceId ?? ''));
            if (!dev)
                return makeResult(false, `Gerät "${String(p.deviceId)}" existiert nicht.`);
            const bits = dev.ext?.sshKeyBits ?? 0;
            const minBits = Number(p.minBits ?? 2048);
            if (!bits)
                return makeResult(false, `${dev.name} hat keinen SSH-Schlüssel.`);
            if (bits < minBits)
                return makeResult(false, `Der SSH-Schlüssel auf ${dev.name} hat ${bits} Bit, gefordert sind ${minBits}.`);
            if (dev.ext?.management?.ssh !== true)
                return makeResult(false, `SSH ist auf ${dev.name} nicht ausdrücklich eingeschaltet.`);
            return makeResult(true, `${dev.name}: SSH an, Schlüssel mit ${bits} Bit.`);
        }
        case 'port-security': {
            const dev = findDevice(liveTopo, String(p.deviceId ?? ''));
            const iface = dev?.interfaces.find((i) => i.id === p.ifaceId);
            if (!dev || !iface)
                return makeResult(false, `Prüfregel für ${String(p.deviceId)} ungültig.`);
            const where = `${dev.name}:${iface.name}`;
            const ps = iface.ext?.portSecurity;
            if (iface.ext?.blocked)
                return makeResult(false, `${where} ist nach einem Verstoß gesperrt. Entsperre den Port mit "set interface ${iface.name} up".`);
            if (!ps?.enabled)
                return makeResult(false, `Port Security ist auf ${where} nicht eingeschaltet.`);
            if (ps.max !== p.max)
                return makeResult(false, `${where} erlaubt ${ps.max} MAC-Adressen, gefordert ist ${String(p.max)}.`);
            if (ps.violation !== p.violation)
                return makeResult(false, `${where} reagiert mit "${ps.violation}", gefordert ist "${String(p.violation)}".`);
            if (p.bpduGuard === true && !iface.ext?.bpduGuard)
                return makeResult(false, `Auf ${where} fehlt BPDU Guard.`);
            return makeResult(true, `${where}: Port Security an, höchstens ${ps.max} MAC, Reaktion ${ps.violation}${p.bpduGuard === true ? ', BPDU Guard an' : ''}.`);
        }
        case 'route6-exists': {
            const deviceId = String(p.deviceId ?? '');
            const want = parseIpv6Cidr(String(p.dst ?? ''));
            const nextHop = typeof p.nextHop === 'string' ? compressIpv6(p.nextHop) : null;
            const dev = findDevice(probeSim.getTopology(), deviceId);
            if (!dev || !want)
                return makeResult(false, `Prüfregel für ${deviceId} ungültig.`);
            const found = probeSim.getIpv6Routes(deviceId).find((r) => {
                const net = parseIpv6Cidr(`${r.dst.split('/')[0]}/${r.prefix}`);
                if (!net || net.prefix !== want.prefix || net.network !== want.network)
                    return false;
                return !nextHop || (r.nextHop ? compressIpv6(r.nextHop) : null) === nextHop;
            });
            if (found) {
                return makeResult(true, `Route ${want.network}/${want.prefix} auf ${dev.name} vorhanden (${found.type}${found.nextHop ? ` via ${found.nextHop}` : ''}).`);
            }
            return makeResult(false, `Auf ${dev.name} fehlt die IPv6-Route ${want.network}/${want.prefix}${nextHop ? ` über ${nextHop}` : ''}.`);
        }
        case 'console-connected': {
            const fromDeviceId = String(p.fromDeviceId ?? '');
            const targetDeviceId = String(p.targetDeviceId ?? '');
            const topo = probeSim.getTopology();
            const fromName = findDevice(topo, fromDeviceId)?.name ?? fromDeviceId;
            const targetName = findDevice(topo, targetDeviceId)?.name ?? targetDeviceId;
            const target = probeSim.getConsoleTarget(fromDeviceId);
            if (target && target.targetDeviceId === targetDeviceId) {
                return makeResult(true, `Serielle RS-232-Konsole von ${fromName} zu ${target.targetName} ist aktiv (${target.linkId}).`);
            }
            if (target) {
                return makeResult(false, `Serielle Konsole von ${fromName} ist mit ${target.targetName} verbunden statt mit ${targetName}.`);
            }
            return makeResult(false, `Keine aktive serielle RS-232-Konsolenverbindung von ${fromName} zu ${targetName} vorhanden.`);
        }
    }
}
/**
 * Evaluates a guided FISI lab against the student's current simulation topology.
 * Runs all active network probes on an isolated cloned simulation so the student's
 * live event log, timeline checkpoints, and runtime tables are NEVER mutated.
 */
export function evaluateLab(sim, labId) {
    const lab = getLabById(labId);
    if (!lab) {
        return {
            labId,
            passed: false,
            score: 0,
            maxPoints: 0,
            passedCount: 0,
            totalCount: 0,
            checks: [],
        };
    }
    const liveTopo = sim.getTopology();
    const probeSim = createSimulation(liveTopo);
    const checks = lab.checks.map((check) => evaluateCheck(check, sim, liveTopo, probeSim));
    const score = checks.reduce((sum, c) => sum + (c.passed ? c.points : 0), 0);
    const passedCount = checks.filter((c) => c.passed).length;
    const totalCount = checks.length;
    const passed = totalCount > 0 && passedCount === totalCount && score === lab.maxPoints;
    return {
        labId: lab.id,
        passed,
        score,
        maxPoints: lab.maxPoints,
        passedCount,
        totalCount,
        checks,
    };
}
