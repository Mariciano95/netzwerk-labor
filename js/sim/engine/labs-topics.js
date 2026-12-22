/* ==========================================================================
 * Labs that complete every topic from beginner to exam level
 * ========================================================================== */
import { configureByCli, labLink, labTopo, setIp } from './lab-helpers.js';
import { createDefaultDeviceSpec } from './topology.js';
const M24 = '255.255.255.0';
const M30 = '255.255.255.252';
function pc(n, x, y, name, ip, gateway) {
    const d = createDefaultDeviceSpec('pc', n, x, y);
    d.name = name;
    if (ip)
        setIp(d, 'eth0', ip, M24);
    if (gateway)
        d.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: gateway }];
    return d;
}
function server(n, x, y, name, ip, gateway) {
    const d = createDefaultDeviceSpec('server', n, x, y);
    d.name = name;
    setIp(d, 'eth0', ip, M24);
    d.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: gateway }];
    return d;
}
/* ---------------------------- Geräte & Switching ---------------------------- */
function buildSwitchFault() {
    const admin = pc(1, 90, 100, 'Admin-PC', '10.0.99.10', '10.0.99.1');
    const r1 = createDefaultDeviceSpec('router', 1, 290, 100);
    setIp(r1, 'eth0', '10.3.0.1', M24);
    setIp(r1, 'eth1', '10.0.99.1', M24);
    const sw1 = createDefaultDeviceSpec('switch', 1, 290, 260);
    const sw2 = createDefaultDeviceSpec('switch', 2, 540, 260);
    const pc2 = pc(2, 90, 260, 'PC2', '10.3.0.11', '10.3.0.1');
    const srv = server(1, 730, 260, 'Server1', '10.3.0.20', '10.3.0.1');
    return configureByCli(labTopo('Störung im Etagennetz', [admin, r1, sw1, sw2, pc2, srv], [
        labLink('link-1', admin, 'eth0', r1, 'eth1', 'crossover'),
        labLink('link-2', r1, 'eth0', sw1, 'eth0'),
        labLink('link-3', pc2, 'eth0', sw1, 'eth1'),
        labLink('link-4', sw1, 'eth2', sw2, 'eth2', 'crossover'),
        labLink('link-5', sw1, 'eth3', sw2, 'eth3', 'crossover'),
        labLink('link-6', sw2, 'eth0', srv, 'eth0'),
    ]), {
        'sw-1': [
            'set interface eth2 lag 1 mode active',
            'set interface eth3 lag 1 mode active',
            'set interface eth1 down', // Fault: PC2's port
        ],
        'sw-2': [
            'set vlan 30 name Lager',
            'set interface eth2 lag 1 mode active',
            'set interface eth3 lag 1 mode active',
            'set interface eth3 vlan 30', // Fault: second bundle member in another VLAN
            'set interface eth0 vlan 30', // Fault: server in the wrong VLAN
            'set interface vlan1 ip 10.3.0.2/24',
            'set route default via 10.3.0.254', // Fault: gateway does not exist
        ],
    });
}
/* --------------------------- VLANs & Spanning Tree --------------------------- */
function buildVlanExam() {
    const core = createDefaultDeviceSpec('l3switch', 1, 410, 90);
    core.name = 'Core';
    const sw1 = createDefaultDeviceSpec('switch', 1, 230, 230);
    const sw2 = createDefaultDeviceSpec('switch', 2, 590, 230);
    const pc1 = pc(1, 120, 380, 'PC1', '10.10.0.10', '10.10.0.1');
    const pc2 = pc(2, 310, 380, 'PC2', '10.20.0.10', '10.20.0.1');
    const pc3 = pc(3, 510, 380, 'PC3', '10.10.0.11', '10.10.0.1');
    const pc4 = pc(4, 700, 380, 'PC4', '10.20.0.11', '10.20.0.254'); // Fault: gateway
    const vlans = ['set vlan 10 name Technik', 'set vlan 20 name Vertrieb'];
    const trunk = (i, allowed) => [`set interface ${i} mode trunk`, `set interface ${i} trunk allowed ${allowed}`];
    return configureByCli(labTopo('Inter-VLAN-Störung am Core', [core, sw1, sw2, pc1, pc2, pc3, pc4], [
        labLink('link-1', core, 'eth0', sw1, 'eth5', 'crossover'),
        labLink('link-2', core, 'eth1', sw2, 'eth5', 'crossover'),
        labLink('link-3', pc1, 'eth0', sw1, 'eth0'),
        labLink('link-4', pc2, 'eth0', sw1, 'eth1'),
        labLink('link-5', pc3, 'eth0', sw2, 'eth0'),
        labLink('link-6', pc4, 'eth0', sw2, 'eth1'),
    ]), {
        'l3sw-1': [
            ...vlans,
            ...trunk('eth0', '10,20'),
            ...trunk('eth1', '10,20'),
            'set interface vlan10 ip 10.10.0.1/24',
            'set interface vlan20 ip 10.20.0.1/24',
            'set interface vlan20 down', // Fault: gateway of VLAN 20 is off
        ],
        'sw-1': [...vlans, ...trunk('eth5', '10'), 'set interface eth0 vlan 10', 'set interface eth1 vlan 20'], // Fault: VLAN 20 missing on the trunk
        'sw-2': [...vlans, ...trunk('eth5', '10,20'), 'set interface eth0 vlan 20', 'set interface eth1 vlan 20'], // Fault: PC3 in VLAN 20
    });
}
/* ---------------------------- Subnetting & Routing ---------------------------- */
function buildOspfBasic() {
    const pc1 = pc(1, 80, 280, 'PC1', '10.1.1.10', '10.1.1.1');
    const r1 = createDefaultDeviceSpec('router', 1, 240, 280);
    setIp(r1, 'eth0', '10.1.1.1', M24);
    setIp(r1, 'eth1', '10.0.12.1', M30);
    setIp(r1, 'eth2', '10.0.13.1', M30);
    r1.ospf = {
        enabled: true,
        routerId: '1.1.1.1',
        networks: [
            { network: '10.1.1.0', mask: M24, area: 0 },
            { network: '10.0.12.0', mask: M30, area: 0 },
            { network: '10.0.13.0', mask: M30, area: 0 },
        ],
    };
    // Task: R2 and R3 have addresses only, OSPF is still missing
    const r2 = createDefaultDeviceSpec('router', 2, 410, 120);
    setIp(r2, 'eth0', '10.0.12.2', M30);
    setIp(r2, 'eth1', '10.0.23.1', M30);
    const r3 = createDefaultDeviceSpec('router', 3, 580, 280);
    setIp(r3, 'eth0', '10.0.13.2', M30);
    setIp(r3, 'eth1', '10.0.23.2', M30);
    setIp(r3, 'eth2', '10.3.3.1', M24);
    const srv = server(1, 740, 280, 'Server1', '10.3.3.20', '10.3.3.1');
    return labTopo('OSPF im Router-Dreieck', [pc1, r1, r2, r3, srv], [
        labLink('link-1', pc1, 'eth0', r1, 'eth0', 'crossover'),
        labLink('link-2', r1, 'eth1', r2, 'eth0', 'crossover'),
        labLink('link-3', r1, 'eth2', r3, 'eth0', 'crossover'),
        labLink('link-4', r2, 'eth1', r3, 'eth1', 'crossover'),
        labLink('link-5', r3, 'eth2', srv, 'eth0', 'crossover'),
    ]);
}
/* ------------------------------------ IPv6 ------------------------------------ */
function setIp6(dev, ifaceId, ipv6, raPrefix) {
    const iface = dev.interfaces.find((i) => i.id === ifaceId);
    if (iface)
        Object.assign(iface, { ipv6 }, raPrefix ? { raPrefix } : {});
}
function buildIpv6Basic() {
    const pc1 = pc(1, 90, 140, 'PC1');
    setIp6(pc1, 'eth0', '2001:db8:10::10/64');
    const pc2 = pc(2, 90, 340, 'PC2');
    const sw1 = createDefaultDeviceSpec('switch', 1, 280, 240);
    const r1 = createDefaultDeviceSpec('router', 1, 480, 240);
    setIp6(r1, 'eth1', '2001:db8:20::1/64');
    const srv = createDefaultDeviceSpec('server', 1, 690, 240);
    setIp6(srv, 'eth0', '2001:db8:20::20/64');
    srv.routes6 = [{ dst: '::/0', nextHop: '2001:db8:20::1' }];
    return labTopo('IPv6-Adressen von Hand vergeben', [pc1, pc2, sw1, r1, srv], [
        labLink('link-1', pc1, 'eth0', sw1, 'eth0'),
        labLink('link-2', pc2, 'eth0', sw1, 'eth1'),
        labLink('link-3', sw1, 'eth2', r1, 'eth0'),
        labLink('link-4', r1, 'eth1', srv, 'eth0', 'crossover'),
    ]);
}
function buildIpv6Exam() {
    const pc1 = pc(1, 70, 230, 'PC1');
    pc1.interfaces[0].slaac = true;
    const r1 = createDefaultDeviceSpec('router', 1, 230, 230);
    setIp6(r1, 'eth0', '2001:db8:a::1/64', '2001:db8:a::/64');
    setIp6(r1, 'eth1', '2001:db8:12::1/64');
    r1.routes6 = [
        { dst: '2001:db8:23::/64', nextHop: '2001:db8:12::2' },
        { dst: '2001:db8:c::/64', nextHop: '2001:db8:12::9' }, // Fault: next hop does not exist
    ];
    const r2 = createDefaultDeviceSpec('router', 2, 400, 230);
    setIp6(r2, 'eth0', '2001:db8:12::2/64');
    setIp6(r2, 'eth1', '2001:db8:23::2/64');
    r2.routes6 = [
        { dst: '2001:db8:a::/64', nextHop: '2001:db8:12::1' },
        { dst: '2001:db8:c::/64', nextHop: '2001:db8:23::3' },
    ];
    r2.ext = { ipv6Forwarding: false }; // Fault: R2 does not route IPv6
    const r3 = createDefaultDeviceSpec('router', 3, 570, 230);
    setIp6(r3, 'eth0', '2001:db8:23::3/64');
    setIp6(r3, 'eth1', '2001:db8:c::1/64', '2001:db8:cc::/64'); // Fault: wrong prefix announced
    r3.routes6 = [{ dst: '::/0', nextHop: '2001:db8:23::2' }];
    const pc2 = pc(2, 740, 230, 'PC2');
    pc2.interfaces[0].slaac = true;
    return configureByCli(labTopo('IPv6-Störung über drei Router', [pc1, r1, r2, r3, pc2], [
        labLink('link-1', pc1, 'eth0', r1, 'eth0', 'crossover'),
        labLink('link-2', r1, 'eth1', r2, 'eth0', 'crossover'),
        labLink('link-3', r2, 'eth1', r3, 'eth0', 'crossover'),
        labLink('link-4', r3, 'eth1', pc2, 'eth0', 'crossover'),
    ]), { 'pc-1': ['slaac'], 'pc-2': ['slaac'] });
}
/* --------------------------------- IP-Dienste --------------------------------- */
function buildDhcpBasic() {
    const pc1 = pc(1, 90, 120, 'PC1');
    pc1.interfaces[0].dhcp = true;
    const pc2 = pc(2, 90, 340, 'PC2');
    pc2.interfaces[0].dhcp = true;
    const sw1 = createDefaultDeviceSpec('switch', 1, 290, 230);
    const r1 = createDefaultDeviceSpec('router', 1, 500, 140);
    setIp(r1, 'eth0', '192.168.30.1', M24);
    const printer = server(1, 500, 330, 'Drucker', '192.168.30.10', '192.168.30.1');
    return labTopo('Der erste DHCP-Server', [pc1, pc2, sw1, r1, printer], [
        labLink('link-1', pc1, 'eth0', sw1, 'eth0'),
        labLink('link-2', pc2, 'eth0', sw1, 'eth1'),
        labLink('link-3', sw1, 'eth2', r1, 'eth0'),
        labLink('link-4', sw1, 'eth3', printer, 'eth0'),
    ]);
}
function buildDhcpRelay() {
    const pc1 = pc(1, 70, 230, 'PC1');
    pc1.interfaces[0].dhcp = true;
    const sw1 = createDefaultDeviceSpec('switch', 1, 200, 230);
    // Fault: no DHCP relay on R1:eth0
    const r1 = createDefaultDeviceSpec('router', 1, 340, 230);
    r1.name = 'Etage-R1';
    setIp(r1, 'eth0', '10.20.1.1', M24);
    setIp(r1, 'eth1', '10.0.12.1', M30);
    r1.routes = [{ dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '10.0.12.2' }];
    const r2 = createDefaultDeviceSpec('router', 2, 480, 230);
    r2.name = 'Zentrale-R2';
    setIp(r2, 'eth0', '10.0.12.2', M30);
    setIp(r2, 'eth1', '203.0.113.2', M30);
    r2.routes = [
        { dst: '10.20.1.0', mask: M24, nextHop: '10.0.12.1' },
        { dst: '0.0.0.0', mask: '0.0.0.0', nextHop: '203.0.113.1' },
    ];
    // Fault: the pool hands out a gateway that does not exist
    r2.dhcpPools = [
        { name: 'ETAGE', network: '10.20.1.0', mask: M24, rangeStart: '10.20.1.100', rangeEnd: '10.20.1.200', gateway: '10.20.1.254', dns: '198.51.100.20' },
    ];
    // Fault: PAT covers only the transfer network
    r2.nat = { enabled: true, insideIfaces: ['eth0'], outsideIface: 'eth1', mode: 'pat' };
    r2.ext = { natSources: ['10.0.12.0/30'] };
    const isp = createDefaultDeviceSpec('router', 3, 620, 230);
    isp.name = 'ISP';
    setIp(isp, 'eth0', '203.0.113.1', M30);
    setIp(isp, 'eth1', '198.51.100.1', M24);
    const web = server(1, 760, 230, 'Webserver', '198.51.100.20', '198.51.100.1');
    web.dnsRecords = [{ name: 'www.beispiel.test', type: 'A', value: '198.51.100.20', ttl: 300 }];
    return labTopo('Zentraler DHCP-Server mit Relay', [pc1, sw1, r1, r2, isp, web], [
        labLink('link-1', pc1, 'eth0', sw1, 'eth0'),
        labLink('link-2', sw1, 'eth1', r1, 'eth0'),
        labLink('link-3', r1, 'eth1', r2, 'eth0', 'crossover'),
        labLink('link-4', r2, 'eth1', isp, 'eth0', 'crossover'),
        labLink('link-5', isp, 'eth1', web, 'eth0', 'crossover'),
    ]);
}
/* --------------------------------- Sicherheit --------------------------------- */
function buildAclBasic() {
    const office = pc(1, 90, 120, 'Büro-PC', '10.1.0.10', '10.1.0.1');
    const guest = pc(2, 90, 340, 'Gast-PC', '10.2.0.10', '10.2.0.1');
    const r1 = createDefaultDeviceSpec('router', 1, 350, 230);
    setIp(r1, 'eth0', '10.1.0.1', M24);
    setIp(r1, 'eth1', '10.2.0.1', M24);
    setIp(r1, 'eth2', '10.9.0.1', M24);
    const srv = server(1, 610, 230, 'Dateiserver', '10.9.0.20', '10.9.0.1');
    return labTopo('Die erste ACL: Gäste vom Server fernhalten', [office, guest, r1, srv], [
        labLink('link-1', office, 'eth0', r1, 'eth0', 'crossover'),
        labLink('link-2', guest, 'eth0', r1, 'eth1', 'crossover'),
        labLink('link-3', r1, 'eth2', srv, 'eth0', 'crossover'),
    ]);
}
function buildAclServices() {
    const admin = pc(1, 90, 120, 'Admin-PC', '10.1.0.5', '10.1.0.1');
    const user = pc(2, 90, 340, 'PC2', '10.1.0.50', '10.1.0.1');
    const sw1 = createDefaultDeviceSpec('switch', 1, 260, 230);
    const r1 = createDefaultDeviceSpec('router', 1, 440, 230);
    setIp(r1, 'eth0', '10.1.0.1', M24);
    setIp(r1, 'eth1', '10.9.0.1', M24);
    // Fault: "permit ip any any" comes first, so the rules behind it never match
    r1.acls = [
        {
            name: 'DMZ',
            rules: [
                { action: 'permit', protocol: 'ip', src: 'any', dst: 'any' },
                { action: 'permit', protocol: 'tcp', src: '10.1.0.5/32', dst: '10.9.0.20/32', dstPort: 22 },
                { action: 'deny', protocol: 'tcp', src: 'any', dst: '10.9.0.20/32', dstPort: 22 },
            ],
        },
    ];
    const e1 = r1.interfaces.find((i) => i.id === 'eth1');
    if (e1)
        e1.aclOut = 'DMZ';
    const srv = server(1, 660, 230, 'Webserver', '10.9.0.20', '10.9.0.1');
    return labTopo('ACL für einen Webserver', [admin, user, sw1, r1, srv], [
        labLink('link-1', admin, 'eth0', sw1, 'eth0'),
        labLink('link-2', user, 'eth0', sw1, 'eth1'),
        labLink('link-3', sw1, 'eth2', r1, 'eth0'),
        labLink('link-4', r1, 'eth1', srv, 'eth0', 'crossover'),
    ]);
}
function buildHardening() {
    const admin = pc(1, 90, 110, 'Admin-PC', '10.0.99.10', '10.0.99.1');
    const r1 = createDefaultDeviceSpec('router', 1, 300, 110);
    setIp(r1, 'eth0', '192.168.1.1', M24);
    setIp(r1, 'eth1', '10.0.99.1', M24);
    const sw1 = createDefaultDeviceSpec('switch', 1, 510, 230);
    const office = pc(2, 510, 390, 'Büro-PC', '192.168.1.10', '192.168.1.1');
    return configureByCli(labTopo('Etagen-Switch absichern', [admin, r1, sw1, office], [
        labLink('link-1', admin, 'eth0', r1, 'eth1', 'crossover'),
        labLink('link-2', r1, 'eth0', sw1, 'eth0'),
        labLink('link-3', sw1, 'eth1', office, 'eth0'),
    ]), { 'sw-1': ['set interface vlan1 ip 192.168.1.2/24', 'set route default via 192.168.1.1'] });
}
/* -------------------------------- Definitions -------------------------------- */
export const TOPIC_LABS = [
    {
        id: 'lab-switch-fault',
        topic: 'switching',
        title: 'Störung im Etagennetz',
        subtitle: 'Port, VLAN, Bündel und Gateway nach einem Umbau prüfen',
        difficulty: 'Prüfungsnah',
        durationMin: 20,
        relatedLessons: ['switch-if', 'etherchannel', 'cli'],
        scenario: 'Nach einem Umbau am Wochenende melden sich die Nutzer: PC2 hat gar keine Verbindung, und niemand erreicht Server1. Der Uplink zwischen SW1 und SW2 war als Bündel aus zwei Kabeln geplant, trägt aber nur auf einem. Außerdem kommt der Admin-PC (10.0.99.10) nicht mehr auf SW2 (10.3.0.2). Alle Geräte im Büronetz 10.3.0.0/24 gehören in VLAN 1.',
        tasks: [
            'Stelle fest, warum PC2 keine Verbindung hat, und behebe es auf SW1.',
            'Bringe Server1 zurück in VLAN 1.',
            'Sorge dafür, dass das Bündel (Gruppe 1) mit beiden Kabeln läuft.',
            'Repariere das Default-Gateway von SW2, damit der Admin-PC den Switch erreicht.',
        ],
        hints: [
            'Arbeite von unten nach oben: zuerst "show interfaces brief" (Port aus?), dann "show vlans" und "show lag", zuletzt "show ip route".',
            'Alle Ports eines Bündels brauchen dieselben Einstellungen. Weicht das VLAN ab, wird der Port ausgesetzt.',
            'SW1: "set interface eth1 up". SW2: "set interface eth0 vlan 1" und "set interface eth3 vlan 1".',
            'SW2: "delete route default", danach "set route default via 10.3.0.1".',
        ],
        maxPoints: 100,
        startTopology: buildSwitchFault(),
        checks: [
            { id: 'pc2-port', label: 'Der Port von PC2 (SW1:eth1) ist eingeschaltet', points: 15, kind: 'iface-up', params: { deviceId: 'sw-1', ifaceId: 'eth1' } },
            { id: 'srv-vlan', label: 'Server1 hängt in VLAN 1', points: 20, kind: 'vlan-config', params: { deviceId: 'sw-2', ifaceId: 'eth0', mode: 'access', accessVlan: 1 } },
            { id: 'lag-two', label: 'Das Bündel läuft mit 2 aktiven Ports', points: 25, kind: 'lag-up', params: { deviceId: 'sw-2', group: 1, minActive: 2, lacp: true } },
            { id: 'pc2-srv', label: 'PC2 erreicht Server1 (10.3.0.20)', points: 20, kind: 'ping-ok', params: { from: 'pc-2', to: '10.3.0.20' } },
            { id: 'admin-sw2', label: 'Admin-PC erreicht SW2 (10.3.0.2)', points: 20, kind: 'ping-ok', params: { from: 'pc-1', to: '10.3.0.2' } },
        ],
    },
    {
        id: 'lab-vlan-exam',
        topic: 'vlan',
        title: 'Inter-VLAN-Störung am Core',
        subtitle: 'Vier Fehler zwischen Access-Port und Gateway finden',
        difficulty: 'Prüfungsnah',
        durationMin: 20,
        relatedLessons: ['vlans', 'trunks', 'roas'],
        scenario: 'Ein Layer-3-Switch (Core) routet zwischen VLAN 10 (Technik, 10.10.0.0/24) und VLAN 20 (Vertrieb, 10.20.0.0/24). Gateway ist jeweils die .1. Laut Plan gehören PC1 und PC3 zur Technik, PC2 und PC4 zum Vertrieb. Nach einer Umstellung klagt der Vertrieb: Niemand kommt aus dem eigenen Netz heraus. Auch PC3 aus der Technik ist isoliert. Insgesamt sind vier Fehler im Netz.',
        tasks: [
            'Prüfe die Trunks: Beide müssen VLAN 10 und 20 übertragen.',
            'Prüfe die Access-Ports: Jeder PC muss im VLAN seiner Abteilung hängen.',
            'Prüfe die Gateways auf dem Core: vlan10 und vlan20 müssen aktiv sein.',
            'Prüfe die Einstellungen der PCs. Am Ende erreicht PC1 alle anderen PCs.',
        ],
        hints: [
            'Teste vom PC aus zuerst das eigene Gateway. Antwortet es nicht, liegt der Fehler im VLAN, im Trunk oder am Gateway selbst.',
            'SW1: "set interface eth5 trunk allowed 10,20". SW2: "set interface eth0 vlan 10".',
            'Core: "show interfaces brief" zeigt vlan20 als abgeschaltet: "set interface vlan20 up".',
            'PC4 nutzt 10.20.0.254 als Gateway: "ip route del default", dann "ip route add default via 10.20.0.1".',
        ],
        maxPoints: 100,
        startTopology: buildVlanExam(),
        checks: [
            { id: 'sw1-trunk', label: 'Trunk SW1:eth5 überträgt VLAN 10 und 20', points: 15, kind: 'vlan-config', params: { deviceId: 'sw-1', ifaceId: 'eth5', mode: 'trunk', allowedVlans: [10, 20] } },
            { id: 'pc3-vlan', label: 'PC3 (SW2:eth0) hängt in VLAN 10', points: 15, kind: 'vlan-config', params: { deviceId: 'sw-2', ifaceId: 'eth0', mode: 'access', accessVlan: 10 } },
            { id: 'core-vlan20', label: 'Core hat das aktive Gateway 10.20.0.1/24 auf vlan20', points: 15, kind: 'svi-ip', params: { deviceId: 'l3sw-1', vlanId: 20, ip: '10.20.0.1', mask: M24 } },
            { id: 'pc1-pc3', label: 'PC1 erreicht PC3 im selben VLAN', points: 15, kind: 'ping-ok', params: { from: 'pc-1', to: '10.10.0.11' } },
            { id: 'pc1-pc2', label: 'PC1 erreicht PC2 über das Gateway', points: 20, kind: 'ping-ok', params: { from: 'pc-1', to: '10.20.0.10' } },
            { id: 'pc1-pc4', label: 'PC1 erreicht PC4 über das Gateway', points: 20, kind: 'ping-ok', params: { from: 'pc-1', to: '10.20.0.11' } },
        ],
    },
    {
        id: 'lab-ospf-basic',
        topic: 'routing',
        title: 'OSPF im Router-Dreieck',
        subtitle: 'Zwei Router in Area 0 aufnehmen',
        difficulty: 'Mittel',
        durationMin: 15,
        relatedLessons: ['ospf', 'routing'],
        scenario: 'Drei Router sind im Dreieck verbunden, damit das Netz den Ausfall einer Leitung übersteht. Auf R1 läuft OSPF schon. R2 und R3 haben bisher nur ihre IP-Adressen, deshalb kennt R1 das Servernetz 10.3.3.0/24 hinter R3 nicht. Statische Routen sind hier nicht erwünscht: Sie würden bei einem Ausfall nicht ausweichen.',
        tasks: [
            'Aktiviere OSPF auf R2 (Router-ID 2.2.2.2) mit den Netzen 10.0.12.0/30 und 10.0.23.0/30 in Area 0.',
            'Aktiviere OSPF auf R3 (Router-ID 3.3.3.3) mit den Netzen 10.0.13.0/30, 10.0.23.0/30 und 10.3.3.0/24 in Area 0.',
            'Prüfe auf jedem Router: Es gibt zwei Nachbarn im Zustand FULL.',
            'Prüfe, dass PC1 den Server1 (10.3.3.20) erreicht.',
        ],
        hints: [
            'OSPF tauscht nur über Schnittstellen Hellos aus, deren Netz du angekündigt hast. Fehlt ein Transfernetz, fehlt auch der Nachbar.',
            'R2: "set ospf router-id 2.2.2.2", "set ospf network 10.0.12.0/30 area 0", "set ospf network 10.0.23.0/30 area 0", "set ospf enable".',
            'R3: "set ospf router-id 3.3.3.3", "set ospf network 10.0.13.0/30 area 0", "set ospf network 10.0.23.0/30 area 0", dazu sein LAN mit "set ospf network 10.3.3.0/24 area 0", dann "set ospf enable". Kontrolle mit "show ospf neighbors" und "show ip route".',
        ],
        maxPoints: 100,
        startTopology: buildOspfBasic(),
        checks: [
            { id: 'r1-neighbors', label: 'R1 hat 2 OSPF-Nachbarn im Zustand FULL', points: 20, kind: 'ospf-neighbors', params: { routerId: 'r-1', minNeighbors: 2 } },
            { id: 'r2-neighbors', label: 'R2 hat 2 OSPF-Nachbarn im Zustand FULL', points: 20, kind: 'ospf-neighbors', params: { routerId: 'r-2', minNeighbors: 2 } },
            { id: 'r1-route', label: 'R1 lernt 10.3.3.0/24 per OSPF', points: 20, kind: 'route-exists', params: { deviceId: 'r-1', dst: '10.3.3.0', mask: M24, source: 'ospf' } },
            { id: 'r3-route', label: 'R3 lernt 10.1.1.0/24 per OSPF', points: 20, kind: 'route-exists', params: { deviceId: 'r-3', dst: '10.1.1.0', mask: M24, source: 'ospf' } },
            { id: 'pc1-srv', label: 'PC1 erreicht Server1 (10.3.3.20)', points: 20, kind: 'ping-ok', params: { from: 'pc-1', to: '10.3.3.20' } },
        ],
    },
    {
        id: 'lab-ipv6-basic',
        topic: 'ipv6',
        title: 'IPv6-Adressen von Hand vergeben',
        subtitle: 'Adresse, Präfix und Gateway in einem /64-Netz',
        difficulty: 'Einstieg',
        durationMin: 10,
        relatedLessons: ['ipv6', 'ipv6-typen'],
        scenario: 'Ein kleines Büronetz bekommt IPv6. Geplant ist das Netz 2001:db8:10::/64: R1 mit ::1, PC1 mit ::10 und PC2 mit ::20. PC1 hat seine Adresse schon, kennt aber kein Gateway. R1 und PC2 haben im Büronetz noch keine Adresse. Hinter R1 steht Server1 unter 2001:db8:20::20.',
        tasks: [
            'Gib R1 auf eth0 die Adresse 2001:db8:10::1/64.',
            'Gib PC2 die Adresse 2001:db8:10::20/64.',
            'Trage auf PC1 und PC2 die Default-Route ::/0 über 2001:db8:10::1 ein.',
            'Prüfe mit ping6, dass beide PCs Server1 erreichen.',
        ],
        hints: [
            'Zwei Doppelpunkte ersetzen eine Folge von Nullblöcken: 2001:db8:10::20 ist 2001:db8:10:0:0:0:0:20.',
            'Konsole R1: "set interface eth0 ipv6 2001:db8:10::1/64".',
            'Konsole PC2: "ip -6 addr add 2001:db8:10::20/64 dev eth0".',
            'Auf beiden PCs: "ip -6 route add default via 2001:db8:10::1". Test: "ping6 2001:db8:20::20".',
        ],
        maxPoints: 100,
        startTopology: buildIpv6Basic(),
        checks: [
            { id: 'pc1-r1', label: 'PC1 erreicht R1 (2001:db8:10::1)', points: 25, kind: 'ping-ok', params: { from: 'pc-1', to: '2001:db8:10::1' } },
            { id: 'pc1-pc2', label: 'PC1 erreicht PC2 (2001:db8:10::20)', points: 25, kind: 'ping-ok', params: { from: 'pc-1', to: '2001:db8:10::20' } },
            { id: 'pc1-srv', label: 'PC1 erreicht Server1 (2001:db8:20::20)', points: 25, kind: 'ping-ok', params: { from: 'pc-1', to: '2001:db8:20::20' } },
            { id: 'pc2-srv', label: 'PC2 erreicht Server1 (2001:db8:20::20)', points: 25, kind: 'ping-ok', params: { from: 'pc-2', to: '2001:db8:20::20' } },
        ],
    },
    {
        id: 'lab-ipv6-exam',
        topic: 'ipv6',
        title: 'IPv6-Störung über drei Router',
        subtitle: 'Präfix, Next Hop und Weiterleitung prüfen',
        difficulty: 'Prüfungsnah',
        durationMin: 20,
        relatedLessons: ['ipv6-routing', 'ipv6-typen', 'ipv6'],
        scenario: 'Zwei Standorte sind über R1, R2 und R3 nur mit IPv6 verbunden: 2001:db8:a::/64 an R1 und 2001:db8:c::/64 an R3. Die Transfernetze sind 2001:db8:12::/64 (R1–R2) und 2001:db8:23::/64 (R2–R3). R2 hat darin jeweils die ::2, R3 die ::3. PC1 und PC2 beziehen ihre Adressen per SLAAC. Seit gestern erreichen sie sich nicht mehr. Drei Fehler sind zu finden, je einer pro Router.',
        tasks: [
            'Vergleiche die Adresse von PC2 mit dem Netzplan und korrigiere die Ursache auf R3. Fordere danach auf PC2 eine neue Adresse an.',
            'Prüfe auf R1 die Route ins Netz 2001:db8:c::/64.',
            'Finde heraus, warum R2 Pakete annimmt, aber nicht weiterleitet.',
            'Prüfe: PC1 erreicht PC2 per ICMPv6.',
        ],
        hints: [
            'PC2 hat eine Adresse aus 2001:db8:cc::/64. Das Präfix kommt aus dem Router Advertisement: auf R3 "set interface eth1 ra-prefix 2001:db8:c::/64", dann auf PC2 "slaac".',
            'R1 schickt den Verkehr an 2001:db8:12::9. Diese Adresse gibt es nicht: "delete route6 2001:db8:c::/64", dann "set route6 2001:db8:c::/64 via 2001:db8:12::2".',
            'Ein Router leitet IPv6 nur weiter, wenn die Weiterleitung eingeschaltet ist. R2: "set ipv6 forwarding enable".',
        ],
        maxPoints: 100,
        startTopology: buildIpv6Exam(),
        checks: [
            { id: 'pc2-slaac', label: 'PC2 hat per SLAAC eine Adresse aus 2001:db8:c::/64', points: 25, kind: 'ipv6-slaac', params: { deviceId: 'pc-2', prefix: '2001:db8:c::/64' } },
            { id: 'r1-route6', label: 'R1 erreicht 2001:db8:c::/64 über 2001:db8:12::2', points: 25, kind: 'route6-exists', params: { deviceId: 'r-1', dst: '2001:db8:c::/64', nextHop: '2001:db8:12::2' } },
            { id: 'pc1-r3', label: 'R2 leitet weiter: PC1 erreicht R3 (2001:db8:23::3)', points: 25, kind: 'ping-ok', params: { from: 'pc-1', to: '2001:db8:23::3' } },
            { id: 'pc1-pc2', label: 'PC1 erreicht PC2 per ICMPv6', points: 25, kind: 'ping-ok', params: { from: 'pc-1', toIpv6Of: 'pc-2' } },
        ],
    },
    {
        id: 'lab-dhcp-basic',
        topic: 'dienste',
        title: 'Der erste DHCP-Server',
        subtitle: 'Einen Pool anlegen und zwei PCs versorgen',
        difficulty: 'Einstieg',
        durationMin: 10,
        relatedLessons: ['dhcp', 'ipv4'],
        scenario: 'Im Büronetz 192.168.30.0/24 wurden Adressen bisher von Hand vergeben. Ab jetzt soll R1 (192.168.30.1) das übernehmen. Der Drucker behält seine feste Adresse 192.168.30.10. Damit es keine Konflikte gibt, vergibt DHCP nur die Adressen .50 bis .99. PC1 und PC2 stehen schon auf DHCP, bekommen aber noch keine Antwort.',
        tasks: [
            'Lege auf R1 einen DHCP-Pool für 192.168.30.0/24 mit dem Bereich 192.168.30.50 bis 192.168.30.99 an.',
            'Gib im Pool das Gateway 192.168.30.1 mit.',
            'Fordere auf PC1 und PC2 eine Adresse an und prüfe, dass beide den Drucker erreichen.',
        ],
        hints: [
            'Der Client sucht per Broadcast nach einem Server (Discover). Ohne passenden Pool antwortet niemand.',
            'Konsole R1: "set dhcp pool BUERO network 192.168.30.0/24 gateway 192.168.30.1 range 192.168.30.50 192.168.30.99".',
            'Konsole PC1 und PC2: "dhclient". Kontrolle auf R1: "show dhcp leases".',
        ],
        maxPoints: 100,
        startTopology: buildDhcpBasic(),
        checks: [
            { id: 'pc1-dhcp', label: 'PC1 hat per DHCP eine Adresse von .50 bis .99 und das Gateway', points: 30, kind: 'dhcp-bound', params: { deviceId: 'pc-1', ifaceId: 'eth0', subnet: '192.168.30.0/24', gateway: '192.168.30.1', rangeStart: '192.168.30.50', rangeEnd: '192.168.30.99' } },
            { id: 'pc2-dhcp', label: 'PC2 hat per DHCP eine Adresse von .50 bis .99 und das Gateway', points: 30, kind: 'dhcp-bound', params: { deviceId: 'pc-2', ifaceId: 'eth0', subnet: '192.168.30.0/24', gateway: '192.168.30.1', rangeStart: '192.168.30.50', rangeEnd: '192.168.30.99' } },
            { id: 'pc1-printer', label: 'PC1 erreicht den Drucker (192.168.30.10)', points: 20, kind: 'ping-ok', params: { from: 'pc-1', to: '192.168.30.10' } },
            { id: 'pc2-printer', label: 'PC2 erreicht den Drucker (192.168.30.10)', points: 20, kind: 'ping-ok', params: { from: 'pc-2', to: '192.168.30.10' } },
        ],
    },
    {
        id: 'lab-dhcp-relay',
        topic: 'dienste',
        title: 'Zentraler DHCP-Server mit Relay',
        subtitle: 'Relay, Pool und PAT für eine neue Etage',
        difficulty: 'Prüfungsnah',
        durationMin: 25,
        relatedLessons: ['dhcp', 'nat', 'dns'],
        scenario: 'Alle Etagen beziehen ihre Adressen vom DHCP-Server auf Zentrale-R2 (10.0.12.2). Die neue Etage 10.20.1.0/24 hängt an Etage-R1. Der Pool ETAGE wurde auf Zentrale-R2 schon angelegt, trotzdem bekommt PC1 keine Adresse. Der Kollege, der den Pool eingetragen hat, war sich beim Gateway unsicher: Richtig ist 10.20.1.1. Auch PAT auf Zentrale-R2 kennt bisher nur das Transfernetz.',
        tasks: [
            'Sorge dafür, dass Etage-R1 die DHCP-Anfragen der Etage an 10.0.12.2 weiterreicht.',
            'Korrigiere im Pool ETAGE das Gateway auf 10.20.1.1.',
            'Beziehe auf PC1 eine Adresse per DHCP.',
            'Nimm 10.20.1.0/24 auf Zentrale-R2 in PAT auf. Danach erreicht PC1 www.beispiel.test per Name und per HTTP.',
        ],
        hints: [
            'Ein Discover ist ein Broadcast und endet am Router. Erst ein Relay schickt ihn als Unicast weiter: auf Etage-R1 "set interface eth0 dhcp-relay 10.0.12.2".',
            'Zentrale-R2: "set dhcp pool ETAGE gateway 10.20.1.1". Danach auf PC1 "dhclient" (erneut) ausführen.',
            'Der ISP kennt nur 203.0.113.0/30. Zentrale-R2: "set nat source 10.20.1.0/24 masquerade".',
            'Teste in dieser Reihenfolge: "ip route", "nslookup www.beispiel.test", "curl www.beispiel.test".',
        ],
        maxPoints: 100,
        startTopology: buildDhcpRelay(),
        checks: [
            { id: 'pc1-dhcp', label: 'PC1 bekommt über das Relay Adresse, Gateway und DNS', points: 35, kind: 'dhcp-bound', params: { deviceId: 'pc-1', ifaceId: 'eth0', subnet: '10.20.1.0/24', gateway: '10.20.1.1', dns: '198.51.100.20' } },
            { id: 'nat-etage', label: 'Zentrale-R2 übersetzt Verkehr der Etage per PAT', points: 25, kind: 'nat-active', params: { routerId: 'r-2', triggerFrom: 'pc-1', triggerTarget: '198.51.100.20', triggerPort: 80 } },
            { id: 'dns-web', label: 'PC1 löst www.beispiel.test zu 198.51.100.20 auf', points: 20, kind: 'dns-resolves', params: { from: 'pc-1', hostname: 'www.beispiel.test', expectedIp: '198.51.100.20', type: 'A' } },
            { id: 'http-web', label: 'PC1 erreicht den Webserver per HTTP (TCP Port 80)', points: 20, kind: 'tcp-ok', params: { from: 'pc-1', target: '198.51.100.20', port: 80 } },
        ],
    },
    {
        id: 'lab-acl-basic',
        topic: 'sicherheit',
        title: 'Die erste ACL: Gäste vom Server fernhalten',
        subtitle: 'Zwei Regeln schreiben und an die richtige Schnittstelle binden',
        difficulty: 'Einstieg',
        durationMin: 10,
        relatedLessons: ['acl', 'sec-basics'],
        scenario: 'R1 verbindet drei Netze: Büro (10.1.0.0/24 an eth0), Gäste (10.2.0.0/24 an eth1) und Server (10.9.0.0/24 an eth2). Bisher darf jeder überall hin. Gäste sollen den Dateiserver (10.9.0.20) nicht mehr erreichen. Alles andere bleibt erlaubt: Das Büro nutzt den Server weiter, und Gäste kommen noch an ihr Gateway und ins übrige Netz.',
        tasks: [
            'Lege auf R1 die ACL GAST an: Verkehr von 10.2.0.0/24 nach 10.9.0.0/24 verbieten.',
            'Ergänze eine zweite Regel, die den übrigen Verkehr erlaubt.',
            'Binde die ACL eingehend an die Schnittstelle des Gästenetzes.',
            'Prüfe von beiden PCs aus mit ping und curl.',
        ],
        hints: [
            'Eine ACL wird von oben nach unten gelesen, der erste Treffer zählt. Am Ende steht unsichtbar ein "deny" für alles andere.',
            'Konsole R1: "set acl GAST deny ip 10.2.0.0/24 10.9.0.0/24", dann "set acl GAST permit ip any any".',
            'Angelegt heißt noch nicht aktiv: "set interface eth1 acl-in GAST". Treffer zeigt "show access-lists".',
        ],
        maxPoints: 100,
        startTopology: buildAclBasic(),
        checks: [
            { id: 'guest-http', label: 'Die ACL auf R1 blockiert HTTP vom Gast-PC zum Dateiserver', points: 35, kind: 'acl-blocks', params: { routerId: 'r-1', from: 'pc-2', to: '10.9.0.20', protocol: 'tcp', port: 80 } },
            { id: 'guest-ping', label: 'Die ACL auf R1 blockiert Ping vom Gast-PC zum Dateiserver', points: 35, kind: 'acl-blocks', params: { routerId: 'r-1', from: 'pc-2', to: '10.9.0.20', protocol: 'icmp' } },
            { id: 'office-http', label: 'Der Büro-PC erreicht den Dateiserver weiter per HTTP', points: 15, kind: 'tcp-ok', params: { from: 'pc-1', target: '10.9.0.20', port: 80 } },
            { id: 'guest-rest', label: 'Der Gast-PC erreicht weiterhin den Büro-PC (übriger Verkehr erlaubt)', points: 15, kind: 'ping-ok', params: { from: 'pc-2', to: '10.1.0.10' } },
        ],
    },
    {
        id: 'lab-acl-services',
        topic: 'sicherheit',
        title: 'ACL für einen Webserver',
        subtitle: 'Nur nötige Ports freigeben und die Reihenfolge korrigieren',
        difficulty: 'Mittel',
        durationMin: 15,
        relatedLessons: ['acl', 'tcp-udp', 'sec-basics'],
        scenario: 'Der Webserver 10.9.0.20 steht hinter R1. Vorgabe der IT-Sicherheit: Alle dürfen HTTP (80) und HTTPS (443) nutzen, SSH (22) darf nur der Admin-PC (10.1.0.5), alles andere ist verboten. Die ACL DMZ an R1:eth1 (ausgehend) sieht auf den ersten Blick passend aus, wirkt aber nicht: PC2 kommt per SSH und Ping auf den Server.',
        tasks: [
            'Lies die ACL DMZ und finde heraus, welche Regel zuerst zutrifft.',
            'Schreibe die ACL neu: SSH nur für den Admin-PC, HTTP und HTTPS für alle, sonst nichts.',
            'Binde die ACL wieder ausgehend an eth1.',
            'Prüfe alle Fälle: erlaubte Dienste funktionieren, SSH und Ping von PC2 nicht.',
        ],
        hints: [
            '"permit ip any any" steht ganz oben. Danach wird keine Regel mehr gelesen.',
            '"delete acl DMZ" löscht die Liste. Die neuen Regeln gehen vom Speziellen zum Allgemeinen.',
            '"set acl DMZ permit tcp 10.1.0.5/32 10.9.0.20/32 port 22", "set acl DMZ permit tcp any 10.9.0.20/32 port 80", "set acl DMZ permit tcp any 10.9.0.20/32 port 443", "set acl DMZ deny ip any any".',
            '"set interface eth1 acl-out DMZ" bindet die ACL. Port-Test vom PC: "curl 10.9.0.20:22".',
        ],
        maxPoints: 100,
        startTopology: buildAclServices(),
        checks: [
            { id: 'pc2-ssh', label: 'Die ACL blockiert SSH von PC2 zum Webserver', points: 35, kind: 'acl-blocks', params: { routerId: 'r-1', from: 'pc-2', to: '10.9.0.20', protocol: 'tcp', port: 22 } },
            { id: 'pc2-ping', label: 'Die ACL blockiert Ping von PC2 zum Webserver', points: 30, kind: 'acl-blocks', params: { routerId: 'r-1', from: 'pc-2', to: '10.9.0.20', protocol: 'icmp' } },
            { id: 'admin-ssh', label: 'Der Admin-PC erreicht den Webserver per SSH', points: 15, kind: 'tcp-ok', params: { from: 'pc-1', target: '10.9.0.20', port: 22 } },
            { id: 'pc2-http', label: 'PC2 erreicht den Webserver per HTTP', points: 10, kind: 'tcp-ok', params: { from: 'pc-2', target: '10.9.0.20', port: 80 } },
            { id: 'pc2-https', label: 'PC2 erreicht den Webserver per HTTPS', points: 10, kind: 'tcp-ok', params: { from: 'pc-2', target: '10.9.0.20', port: 443 } },
        ],
    },
    {
        id: 'lab-hardening',
        topic: 'sicherheit',
        title: 'Etagen-Switch absichern',
        subtitle: 'SSH, Verwaltungsnetz, Port Security und BPDU Guard',
        difficulty: 'Prüfungsnah',
        durationMin: 20,
        relatedLessons: ['port-sec', 'ssh', 'sec-basics'],
        scenario: 'Bei einer Prüfung fiel SW1 (192.168.1.2) durch: Telnet ist offen, die Verwaltung ist aus jedem Netz erreichbar, und an der Bürodose lässt sich jedes Gerät anschließen. Der Büro-PC hängt an SW1:eth1, die Administration sitzt im Netz 10.0.99.0/24. Setze die Vorgaben um, ohne dass der Büro-PC seine Verbindung verliert.',
        tasks: [
            'Erzeuge auf SW1 einen SSH-Schlüssel mit 2048 Bit, schalte SSH ein und Telnet aus.',
            'Erlaube die Verwaltung nur aus dem Netz 10.0.99.0/24.',
            'Schalte auf eth1 Port Security ein: höchstens 1 MAC-Adresse, Reaktion restrict.',
            'Schütze eth1 zusätzlich mit BPDU Guard.',
        ],
        hints: [
            '"set ssh key rsa 2048", "set management ssh enable", "set management telnet disable".',
            '"set management allow 10.0.99.0/24" sperrt alle anderen Absender. Kontrolle mit "show management".',
            '"set interface eth1 port-security max 1", "set interface eth1 port-security violation restrict", "set interface eth1 port-security enable".',
            '"set interface eth1 stp bpdu-guard" sperrt den Port, sobald dort jemand einen Switch anschließt.',
        ],
        maxPoints: 100,
        startTopology: buildHardening(),
        checks: [
            { id: 'admin-ssh', label: 'Der Admin-PC erreicht SW1 per SSH', points: 5, kind: 'tcp-ok', params: { from: 'pc-1', target: '192.168.1.2', port: 22 } },
            { id: 'ssh-key', label: 'SW1 hat einen SSH-Schlüssel (2048 Bit) und SSH ist eingeschaltet', points: 15, kind: 'ssh-setup', params: { deviceId: 'sw-1', minBits: 2048 } },
            { id: 'telnet-off', label: 'Telnet (Port 23) auf SW1 ist geschlossen', points: 15, kind: 'tcp-fail', params: { from: 'pc-1', target: '192.168.1.2', port: 23 } },
            { id: 'office-ssh', label: 'Der Büro-PC kommt nicht auf die Verwaltung von SW1', points: 25, kind: 'tcp-fail', params: { from: 'pc-2', target: '192.168.1.2', port: 22 } },
            { id: 'eth1-secure', label: 'SW1:eth1: Port Security (max 1, restrict) und BPDU Guard', points: 30, kind: 'port-security', params: { deviceId: 'sw-1', ifaceId: 'eth1', max: 1, violation: 'restrict', bpduGuard: true } },
            { id: 'office-net', label: 'Der Büro-PC erreicht weiterhin das Netz (192.168.1.1)', points: 10, kind: 'ping-ok', params: { from: 'pc-2', to: '192.168.1.1' } },
        ],
    },
];
