/* =========================================================================
   Netzwerk Labor · Simulator-Metadaten (leichtgewichtig, ohne Engine-Import)
   Erlaubt Startseite, Suche, Lektions-Verweise und Lernpfad den Zugriff auf
   Lab-/Vorlagen-Listen und Fortschritt, ohne die Simulations-Engine zu laden.
   ========================================================================= */

export const SIM_STORAGE_KEY = 'netzwerk-labor-sim';

export const LAB_TOPICS = [
  { id: 'switching', title: 'Geräte & Switching', lessons: ['geraete', 'kabel', 'cli', 'switch-if', 'etherchannel'] },
  { id: 'vlan', title: 'VLANs & Spanning Tree', lessons: ['vlans', 'trunks', 'roas', 'stp', 'rstp'] },
  { id: 'routing', title: 'Subnetting & Routing', lessons: ['subnetting', 'vlsm', 'routing', 'static', 'ospf'] },
  { id: 'ipv6', title: 'IPv6', lessons: ['ipv6', 'ipv6-typen', 'ipv6-routing'] },
  { id: 'dienste', title: 'IP-Dienste', lessons: ['dhcp', 'dns', 'nat'] },
  { id: 'sicherheit', title: 'Sicherheit', lessons: ['sec-basics', 'ssh', 'acl', 'port-sec'] },
];

export const SIM_LABS = [
  {
    id: 'lab-rack-layer1',
    topic: 'switching',
    title: 'Layer-1 & 19"-Rack-Fehlersuche',
    subtitle: 'Stromversorgung, Glasfaser-Uplink & serielle Konsole',
    difficulty: 'Einstieg',
    durationMin: 10,
    relatedLessons: ['geraete', 'kabel', 'cli'],
  },
  {
    id: 'lab-switch-mgmt',
    topic: 'switching',
    title: 'Management-Adresse für einen Switch',
    subtitle: 'SVI in VLAN 1 und Default-Gateway für den Fernzugriff',
    difficulty: 'Einstieg',
    durationMin: 10,
    relatedLessons: ['switch-if', 'cli', 'ssh'],
  },
  {
    id: 'lab-lacp',
    topic: 'switching',
    title: 'Link-Aggregation mit LACP',
    subtitle: 'Zwei Uplinks zu einem logischen Port bündeln',
    difficulty: 'Mittel',
    durationMin: 12,
    relatedLessons: ['etherchannel', 'stp'],
  },
  {
    id: 'lab-switch-fault',
    topic: 'switching',
    title: 'Störung im Etagennetz',
    subtitle: 'Port, VLAN, Bündel und Gateway nach einem Umbau prüfen',
    difficulty: 'Prüfungsnah',
    durationMin: 20,
    relatedLessons: ['switch-if', 'etherchannel', 'cli'],
  },
  {
    id: 'lab-vlan-trunk',
    topic: 'vlan',
    title: 'VLANs & 802.1Q-Trunk',
    subtitle: 'VLAN 10 & 20 über zwei Switches sauber trennen',
    difficulty: 'Einstieg',
    durationMin: 12,
    relatedLessons: ['vlans', 'trunks'],
  },
  {
    id: 'lab-intervlan',
    topic: 'vlan',
    title: 'Inter-VLAN-Routing (Router-on-a-Stick)',
    subtitle: '802.1Q-Subinterface auf R1 & Trunk-Filter reparieren',
    difficulty: 'Mittel',
    durationMin: 15,
    relatedLessons: ['roas', 'vlans', 'trunks'],
  },
  {
    id: 'lab-stp',
    topic: 'vlan',
    title: 'Spanning Tree und Root Bridge',
    subtitle: 'Die richtige Root Bridge per Priorität festlegen',
    difficulty: 'Mittel',
    durationMin: 12,
    relatedLessons: ['stp', 'rstp'],
  },
  {
    id: 'lab-vlan-exam',
    topic: 'vlan',
    title: 'Inter-VLAN-Störung am Core',
    subtitle: 'Vier Fehler zwischen Access-Port und Gateway finden',
    difficulty: 'Prüfungsnah',
    durationMin: 20,
    relatedLessons: ['vlans', 'trunks', 'roas'],
  },
  {
    id: 'lab-subnetting',
    topic: 'routing',
    title: 'Subnetting & Statisches Routing',
    subtitle: '/26-Subnetzmaske korrigieren & Rückroute ergänzen',
    difficulty: 'Einstieg',
    durationMin: 10,
    relatedLessons: ['subnetting', 'vlsm', 'routing', 'static'],
  },
  {
    id: 'lab-ospf-basic',
    topic: 'routing',
    title: 'OSPF im Router-Dreieck',
    subtitle: 'Zwei Router in Area 0 aufnehmen',
    difficulty: 'Mittel',
    durationMin: 15,
    relatedLessons: ['ospf', 'routing'],
  },
  {
    id: 'lab-ospf-acl',
    topic: 'routing',
    title: 'OSPF & ACL-Troubleshooting',
    subtitle: 'Fehlendes OSPF-Netz ankündigen & ACL-Regelreihenfolge korrigieren',
    difficulty: 'Prüfungsnah',
    durationMin: 18,
    relatedLessons: ['ospf', 'acl'],
  },
  {
    id: 'lab-ipv6-basic',
    topic: 'ipv6',
    title: 'IPv6-Adressen von Hand vergeben',
    subtitle: 'Adresse, Präfix und Gateway in einem /64-Netz',
    difficulty: 'Einstieg',
    durationMin: 10,
    relatedLessons: ['ipv6', 'ipv6-typen'],
  },
  {
    id: 'lab-ipv6',
    topic: 'ipv6',
    title: 'IPv6 mit SLAAC und statischen Routen',
    subtitle: 'Router-Advertisement aktivieren und Rückroute ergänzen',
    difficulty: 'Mittel',
    durationMin: 15,
    relatedLessons: ['ipv6', 'ipv6-typen', 'ipv6-routing'],
  },
  {
    id: 'lab-ipv6-exam',
    topic: 'ipv6',
    title: 'IPv6-Störung über drei Router',
    subtitle: 'Präfix, Next Hop und Weiterleitung prüfen',
    difficulty: 'Prüfungsnah',
    durationMin: 20,
    relatedLessons: ['ipv6-routing', 'ipv6-typen', 'ipv6'],
  },
  {
    id: 'lab-dhcp-basic',
    topic: 'dienste',
    title: 'Der erste DHCP-Server',
    subtitle: 'Einen Pool anlegen und zwei PCs versorgen',
    difficulty: 'Einstieg',
    durationMin: 10,
    relatedLessons: ['dhcp', 'ipv4'],
  },
  {
    id: 'lab-dhcp-nat',
    topic: 'dienste',
    title: 'DHCP, DNS & NAT/PAT ins Internet',
    subtitle: 'Automatische Client-Konfiguration & PAT-Overload auf R1',
    difficulty: 'Mittel',
    durationMin: 15,
    relatedLessons: ['dhcp', 'dns', 'nat'],
  },
  {
    id: 'lab-dhcp-relay',
    topic: 'dienste',
    title: 'Zentraler DHCP-Server mit Relay',
    subtitle: 'Relay, Pool und PAT für eine neue Etage',
    difficulty: 'Prüfungsnah',
    durationMin: 25,
    relatedLessons: ['dhcp', 'nat', 'dns'],
  },
  {
    id: 'lab-ssh',
    topic: 'sicherheit',
    title: 'Fernzugriff nur per SSH',
    subtitle: 'ACL korrigieren: SSH erlauben, Telnet sperren',
    difficulty: 'Einstieg',
    durationMin: 12,
    relatedLessons: ['ssh', 'acl', 'sec-basics'],
  },
  {
    id: 'lab-acl-basic',
    topic: 'sicherheit',
    title: 'Die erste ACL: Gäste vom Server fernhalten',
    subtitle: 'Zwei Regeln schreiben und an die richtige Schnittstelle binden',
    difficulty: 'Einstieg',
    durationMin: 10,
    relatedLessons: ['acl', 'sec-basics'],
  },
  {
    id: 'lab-acl-services',
    topic: 'sicherheit',
    title: 'ACL für einen Webserver',
    subtitle: 'Nur nötige Ports freigeben und die Reihenfolge korrigieren',
    difficulty: 'Mittel',
    durationMin: 15,
    relatedLessons: ['acl', 'tcp-udp', 'sec-basics'],
  },
  {
    id: 'lab-hardening',
    topic: 'sicherheit',
    title: 'Etagen-Switch absichern',
    subtitle: 'SSH, Verwaltungsnetz, Port Security und BPDU Guard',
    difficulty: 'Prüfungsnah',
    durationMin: 20,
    relatedLessons: ['port-sec', 'ssh', 'sec-basics'],
  },
];

export const SIM_PRESETS = [
  {
    id: 'two-subnets',
    title: 'Zwei Subnetze & Routing',
    subtitle: '192.168.1.0/24 ↔ R1 ↔ 192.168.2.0/24',
  },
  {
    id: 'three-routers',
    title: 'Statisches Multi-Hop-Routing',
    subtitle: 'PC1 — R1 — R2 — R3 — Server1',
  },
  {
    id: 'lan-switch',
    title: 'Einfaches LAN (ARP & Switching)',
    subtitle: '10.0.10.0/24 · Switch vs. Hub',
  },
  {
    id: 'vlan-trunk',
    title: 'VLANs & 802.1Q-Trunk',
    subtitle: 'VLAN 10 & VLAN 20 · 802.1Q-Tagging',
  },
  {
    id: 'stp-lag',
    title: 'STP-Dreieck & Link Aggregation',
    subtitle: 'SW1 (Root) · lag1 LACP · BLK-Port',
  },
  {
    id: 'roas-intervlan',
    title: 'Inter-VLAN-Routing (ROAS & SVI)',
    subtitle: 'VLAN 10 ↔ R1 (eth0.10 / eth0.20) ↔ VLAN 20',
  },
  {
    id: 'dhcp-dns-nat',
    title: 'DHCP, DNS & NAT/PAT',
    subtitle: 'DORA · PAT-Overload · web.schule.local',
  },
  {
    id: 'ospf-acl-ipv6',
    title: 'OSPF, ACL-Firewall & IPv6',
    subtitle: 'Area 0 · WEB-ONLY ACL · Dual-Stack SLAAC',
  },
];

function readRawSimStorage() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = JSON.parse(localStorage.getItem(SIM_STORAGE_KEY) || 'null');
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function isSimLabSolved(labId) {
  const entry = readRawSimStorage()?.labs?.[labId];
  return Boolean(entry === true || entry?.solved);
}

export function readSimSummary() {
  const raw = readRawSimStorage();
  const savedCount = Array.isArray(raw?.savedTopologies) ? raw.savedTopologies.length : 0;
  const labsMap = raw?.labs && typeof raw.labs === 'object' && !Array.isArray(raw.labs) ? raw.labs : {};
  let labDone = 0;
  for (const lab of SIM_LABS) {
    const entry = labsMap[lab.id];
    if (entry === true || entry?.solved) labDone++;
  }
  return {
    savedCount,
    labDone,
    labTotal: SIM_LABS.length,
  };
}

export function getLabsForLesson(lessonId) {
  // Einsteiger zuerst, auch wenn die Labs aus verschiedenen Themen kommen
  const level = (lab) => ['Einstieg', 'Mittel', 'Prüfungsnah'].indexOf(lab.difficulty);
  return SIM_LABS.filter((lab) => lab.relatedLessons.includes(lessonId)).sort((a, b) => level(a) - level(b));
}
