/* =========================================================================
   Netzwerk Labor · weitere 3D-Lektionen
   Gleiche Struktur wie in course.js: scene + steps + quiz (gleich lange
   Antworten, richtige Position wechselt) + Quellen. Deutsch, Fachbegriffe
   und Befehle Englisch.
   ========================================================================= */
const JIT = 'https://www.youtube.com/@JeremysITLab';
const en = (s) => `<span class="en">(${s})</span>`;
const G = '#7fc278', V = '#9b86d6', R = '#e5534b';

/* ---------------- Netzwerkgeräte ---------------- */
export const geraete = {
  id: 'geraete', title: 'Netzwerkgeräte', min: 10, level: 'Einsteiger',
  lede: 'Wer macht was im Netz? Vom Laptop bis zum Internet: sechs Geräte, sechs Aufgaben.',
  jit: { day: 'Day 1', title: 'Network Devices', url: JIT },
  metrics: [['GERÄT', '▣'], ['SCHICHT', '≡'], ['ADRESSE', '@']],
  objectives: [['Endgeräte: Clients und Server', 0], ['Switch: verbindet Geräte im LAN', 1], ['Router: verbindet Netze', 2], ['Firewall: filtert Verkehr', 3], ['Access Point: WLAN ins LAN', 4]],
  scene: { type: 'net', view: { w: 21, h: 10, target: [1.2, 1.0, 0.4] },
    devices: [
      { id: 'pc', kind: 'pc', pos: [-8, -1.6], label: 'Client' },
      { id: 'srv', kind: 'server', pos: [-8.6, 3.6], label: 'Server' },
      { id: 'ap', kind: 'ap', pos: [-3, 5.2], label: 'Access Point' },
      { id: 'sw', kind: 'switch', pos: [-3.5, 0.4], label: 'Switch', ports: 4 },
      { id: 'fw', kind: 'firewall', pos: [1.6, 0.4], label: 'Firewall' },
      { id: 'r', kind: 'router', pos: [6, 0.4], label: 'Router' },
      { id: 'net', kind: 'cloud', pos: [10.6, 0.4], label: 'Internet' },
    ],
    links: [['pc', 'sw'], ['srv', 'sw'], ['ap', 'sw'], ['sw', 'fw'], ['fw', 'r'], ['r', 'net', { kind: 'fiber' }]] },
  steps: [
    { title: 'Endgeräte: Clients und Server', tag: 'PROBLEM', hi: ['pc', 'srv'], m: { 'GERÄT': 'Host', SCHICHT: '1–7', ADRESSE: 'MAC + IP' },
      flows: [{ path: ['pc', 'sw', 'srv'], kind: 'data', label: 'Anfrage' }, { path: ['srv', 'sw', 'pc'], kind: 'reply', label: 'Antwort', at: 2.3 }],
      text: [`Am Rand des Netzes sitzen die <b>Endgeräte</b> ${en('end hosts')}: PCs, Laptops, Telefone, Drucker. Ein <b>Client</b> fragt etwas an, ein <b>Server</b> liefert es.`,
        'Ob ein Gerät Client oder Server ist, hängt von der Rolle ab, nicht von der Hardware. Ein PC kann auch Dateien freigeben und damit Server sein.'],
      tip: 'Jede Ethernet- oder WLAN-Schnittstelle hat eine MAC-Adresse; eine IP-Adresse bekommt sie erst durch Konfiguration oder DHCP.' },
    { title: 'Switch: das LAN verbinden', tag: 'TECHNIK', hi: ['sw'], m: { 'GERÄT': 'Switch', SCHICHT: '2', ADRESSE: 'MAC' },
      text: [`Ein <b>(Layer-2-)Switch</b> verbindet viele Geräte im selben lokalen Netz ${en('LAN')}. Er liest die MAC-Adresse und schickt Frames mit bekanntem Ziel nur dorthin, wo das Ziel hängt.`,
        'Switches haben viele Ports (oft 24 oder 48). Ein Layer-2-Switch verbindet nur innerhalb <b>eines</b> Netzes. Multilayer-Switches können zusätzlich routen, dazu später mehr.'],
      tip: 'Das Symbol: Kasten mit Pfeilen in beide Richtungen. Genau so ist er hier gebaut.' },
    { title: 'Router: Netze verbinden', tag: 'TECHNIK', hi: ['r'], m: { 'GERÄT': 'Router', SCHICHT: '3', ADRESSE: 'IP' },
      flows: [{ path: ['sw', 'fw', 'r', 'net'], layers: ['data', 'L3'], label: 'zu einem fremden Netz', hop: 0.9 }],
      text: [`Ein <b>Router</b> verbindet <b>verschiedene</b> Netze, z. B. dein LAN mit dem Internet. Er entscheidet anhand der <b>Ziel-IP</b> und seiner Routing-Tabelle, wohin ein Paket geht.`,
        'Router haben meist wenige Ports, dafür entscheiden sie über Wege.'],
      tip: 'Symbol: runder Zylinder mit Pfeilen. Der Router zu Hause ist meist Router, Switch, Firewall und AP in einem.' },
    { title: 'Firewall: Verkehr filtern', tag: 'TECHNIK', hi: ['fw'], m: { 'GERÄT': 'Firewall', SCHICHT: '3–7', ADRESSE: 'Regeln' },
      flows: [{ path: ['net', 'r', 'fw'], kind: 'data', label: 'unerwünscht', drop: true, hop: 1.0 }, { path: ['net', 'r', 'fw', 'sw', 'pc'], kind: 'reply', label: 'erlaubt', at: 3.3, hop: 0.8 }],
      text: [`Eine <b>Firewall</b> prüft Verkehr nach Regeln und lässt nur Erlaubtes durch. Sie steht meist an der Grenze zwischen deinem Netz und dem Internet.`,
        `Moderne <b>Next-Generation Firewalls</b> ${en('NGFW')} erkennen sogar Anwendungen und Angriffe. Es gibt auch Host-Firewalls direkt auf dem PC.`],
      tip: 'Stateful Firewalls merken sich Verbindungen: Antworten auf eigene Anfragen dürfen (je nach Regelwerk) zurück.' },
    { title: 'Access Point: WLAN', tag: 'TECHNIK', hi: ['ap'], m: { 'GERÄT': 'Access Point', SCHICHT: '1–2', ADRESSE: 'SSID = WLAN-Name' },
      text: [`Ein <b>Access Point</b> ${en('AP')} bringt Funkgeräte ins kabelgebundene LAN. Er hängt per Kabel am Switch und funkt das WLAN aus.`,
        'Für den Switch sieht ein WLAN-Laptop aus wie jedes andere Gerät, nur dass er über den AP kommt.'],
      tip: 'In Firmen steuert ein Wireless LAN Controller (WLC) viele APs zentral.' },
    { title: 'Das ganze Bild', tag: 'MERKE', hi: ['pc', 'sw', 'fw', 'r', 'net'], m: { 'GERÄT': 'alle', SCHICHT: '1–7', ADRESSE: '–' },
      flows: [{ path: ['pc', 'sw', 'fw', 'r', 'net'], layers: ['data', 'L4', 'L3', 'L2'], label: 'Webseite holen', hop: 0.8 }],
      text: ['Ein Aufruf aus dem Büro geht: <b>PC → Switch → Firewall → Router → Internet</b>.',
        'Merke: <b>Switch = gleiches Netz (MAC)</b>, <b>Router = anderes Netz (IP)</b>, <b>Firewall = darf das durch?</b>'],
      tip: 'Diese Unterscheidung brauchst du in jeder weiteren Lektion.' },
  ],
  quiz: [
    { q: 'Welches Gerät verbindet <b>verschiedene Netze</b>?', a: ['Switch', 'Router', 'Accesspoint', 'Hub'], ok: 1, why: 'Ein Router liest die Ziel-IP und leitet Pakete über eine passende Route in ein anderes Netz weiter.' },
    { q: 'Worauf schaut ein Switch beim Weiterleiten?', a: ['Ziel-IP', 'Ziel-Port', 'Ziel-MAC', 'Hostname'], ok: 2, why: 'Der Switch sucht die Ziel-MAC des Ethernet-Frames in seiner Weiterleitungstabelle.' },
    { q: 'Was macht eine Firewall?', a: ['Verkehr filtern', 'WLAN funken', 'IPs vergeben', 'Frames schalten'], ok: 0, why: 'Eine Firewall prüft Verkehr anhand ihrer Regeln und erlaubt oder verwirft ihn.' },
  ],
  sources: [['Jeremy\'s IT Lab · Day 1 Network Devices', JIT]],
};

/* ---------------- Kabel & Schnittstellen ---------------- */
export const kabel = {
  id: 'kabel', title: 'Kabel & Schnittstellen', min: 12, level: 'Einsteiger',
  lede: 'Kupfer oder Glas, gerade oder gekreuzt: welches Kabel wohin gehört und wie schnell es ist.',
  jit: { day: 'Day 2', title: 'Interfaces and Cables', url: JIT },
  metrics: [['KABEL', '〰'], ['STANDARD', '▤'], ['MAX. LÄNGE', '↔']],
  objectives: [['Ethernet-Standards und Geschwindigkeiten', 0], ['UTP: vier verdrillte Paare', 1], ['Straight-through vs. Crossover', 2], ['Auto-MDI-X', 3], ['Glasfaser: SMF und MMF', 4]],
  scene: { type: 'net', view: { w: 18, h: 9, target: [0, 1.0, 0.3] },
    devices: [
      { id: 'pc', kind: 'pc', pos: [-7, 0.6], label: 'PC' },
      { id: 's1', kind: 'switch', pos: [-2.4, 0], label: 'SW1', ports: 2 },
      { id: 's2', kind: 'switch', pos: [2.4, 0], label: 'SW2', ports: 2 },
      { id: 'r', kind: 'router', pos: [7, -0.6], label: 'R1' },
    ],
    links: [['pc', 's1', { kind: 'utp', lb: 'UTP' }], ['s1', 's2', { kind: 'utp', lb: 'UTP' }], ['s2', 'r', { kind: 'fiber', lb: 'Glasfaser' }]] },
  steps: [
    { title: 'Ethernet hat Geschwindigkeiten', tag: 'PROBLEM', hi: ['pc', 's1'], m: { KABEL: 'Kupfer (UTP)', STANDARD: '1000BASE-T', 'MAX. LÄNGE': '100 m' },
      flows: [{ path: ['pc', 's1'], kind: 'frame', label: '1 Gbit/s' }],
      text: [`Ethernet ist der Standard für Kabelnetze ${en('IEEE 802.3')}. Der Name sagt die Geschwindigkeit: <code>10BASE-T</code> = 10 Mbit/s, <code>100BASE-TX</code> = 100 Mbit/s (Fast Ethernet), <code>1000BASE-T</code> = 1 Gbit/s, <code>10GBASE-T</code> = 10 Gbit/s.`,
        '„BASE“ heißt Basisband, „T“ heißt verdrilltes Kupferkabel (twisted pair). Kupfer-Ethernet reicht mit passender Kategorie bis <b>100 Meter</b>: 1000BASE-T mit Cat5e, 10GBASE-T erst mit Cat6A (mit Cat6 nur etwa 55 m).'],
      tip: 'Die Zahl vorne ist Mbit/s, mit „G“ Gbit/s: 1000BASE-T = 1 Gbit/s, 10GBASE-T = 10 Gbit/s.' },
    { title: 'UTP: vier verdrillte Paare', tag: 'TECHNIK', hi: ['pc', 's1'], links: { 'pc-s1': 'hot' }, m: { KABEL: 'UTP, 8 Adern', STANDARD: 'RJ45', 'MAX. LÄNGE': '100 m' },
      text: [`Ein <b>UTP</b>-Kabel ${en('unshielded twisted pair')} hat 8 Adern in 4 Paaren. Jedes Paar ist verdrillt, damit sich Störungen gegenseitig aufheben. Der Stecker heißt <b>RJ45</b>.`,
        '<code>10BASE-T</code> und <code>100BASE-TX</code> nutzen nur 2 Paare: eins zum Senden, eins zum Empfangen (Pins 1, 2 und 3, 6). <code>1000BASE-T</code> nutzt alle 4 Paare, jedes gleichzeitig in beide Richtungen.'],
      tip: 'Bei 10/100 laufen Senden und Empfangen über getrennte Paare. Darum kommt gleich das Thema „gekreuzt“.' },
    { title: 'Gerade oder gekreuzt?', tag: 'TECHNIK', hi: ['s1', 's2'], links: { 's1-s2': 'hot' }, m: { KABEL: 'Crossover', STANDARD: 'MDI-X ↔ MDI-X', 'MAX. LÄNGE': '100 m' },
      text: ['Bei 10/100BASE-T <b>senden</b> PCs und Router (MDI) auf Pins 1, 2 und <b>empfangen</b> auf 3, 6. Switches (MDI-X) machen es genau umgekehrt.',
        `PC ↔ Switch: unterschiedliche Typen, also <b>Straight-through</b> ${en('straight-through')}. Switch ↔ Switch (oder PC ↔ PC, Router ↔ PC): gleiche Typen, klassisch ein <b>Crossover</b>-Kabel.`],
      tip: 'Merke: gleich zu gleich = gekreuzt, verschieden = gerade.' },
    { title: 'Auto-MDI-X rettet dich', tag: 'MERKE', hi: ['s1', 's2'], m: { KABEL: 'egal', STANDARD: 'Auto-MDI-X', 'MAX. LÄNGE': '100 m' },
      flows: [{ path: ['s1', 's2'], kind: 'frame', label: 'funktioniert' }],
      text: [`Moderne Geräte erkennen den Kabeltyp selbst und tauschen die Pins intern: <b>Auto-MDI-X</b>. Darum geht heute fast jedes Kabel überall.`,
        'Für die Prüfung musst du die Regel trotzdem können.'],
      tip: 'Auf modernen Switches ist Auto-MDI-X standardmäßig an (wenn speed und duplex auf auto stehen).' },
    { title: 'Glasfaser für große Strecken', tag: 'TECHNIK', hi: ['s2', 'r'], links: { 's2-r': 'hot' }, m: { KABEL: 'Glasfaser', STANDARD: 'SFP-Modul', 'MAX. LÄNGE': 'km' },
      flows: [{ path: ['s2', 'r'], kind: 'frame', label: 'Licht', hop: 0.7 }],
      text: [`<b>Glasfaser</b> ${en('fiber')} überträgt Licht statt Strom: weite Strecken, keine elektrischen Störungen. Man steckt dafür ein <b>SFP</b>-Modul ${en('transceiver')} in den Port.`,
        `<b>Multimode</b> ${en('MMF')}: dickerer Kern, günstiger, einige hundert Meter. <b>Singlemode</b> ${en('SMF')}: dünner Kern, Laser, viele Kilometer.`],
      tip: 'Meist nutzt man zwei Fasern: eine zum Senden, eine zum Empfangen. BiDi-Module schaffen beides auf einer Faser.' },
  ],
  quiz: [
    { q: 'Wie schnell ist <code>100BASE-TX</code>?', a: ['10 Mbit/s', '1 Gbit/s', '100 Mbit/s', '10 Gbit/s'], ok: 2, why: 'Die 100 im Namen gibt die Datenrate in Mbit/s an.' },
    { q: 'Klassisches Kabel zwischen zwei <b>Switches</b>?', a: ['Crossover', 'Straight-through', 'Rollover', 'Koaxial'], ok: 0, why: 'Ohne automatische Paaranpassung verbindet ein Crossover-Kabel die Sendeadern des einen Switches mit den Empfangsadern des anderen.' },
    { q: 'Maximale Länge: 1000BASE-T über Cat5e?', a: ['10 Meter', '1000 Meter', '50 Meter', '100 Meter'], ok: 3, why: 'Ein normgerechter 1000BASE-T-Kanal darf einschließlich Patchkabeln bis zu 100 Meter lang sein.' },
  ],
  sources: [
    ['UC Berkeley CS168 · Links (frei online)', 'https://textbook.cs168.io/intro/links.html'],['Jeremy\'s IT Lab · Day 2 Interfaces and Cables', JIT]],
};

/* ---------------- Router-CLI ---------------- */
const TERM = (lines) => ({ title: 'R1 · Konsole', lines });
export const cli = {
  id: 'cli', title: 'Erste Schritte in der Router-CLI', min: 14, level: 'Einsteiger',
  lede: 'Konsolenkabel rein, Prompt lesen, Modus wechseln, Konfiguration speichern. Die Grundlage für jedes Lab.',
  jit: { day: 'Day 4', title: 'Intro to the CLI', url: JIT },
  metrics: [['MODUS', '›'], ['PROMPT', '#'], ['CONFIG', '▤']],
  objectives: [['Zugang per Konsolenkabel', 0], ['Nur ansehen oder auch ändern: zwei Rechte-Stufen', 1], ['Einstellungen mit set ändern', 2], ['Passwörter nur als Hash speichern', 3], ['Laufende und gespeicherte Konfiguration', 4]],
  scene: { type: 'net', view: { w: 12, h: 7.6, target: [0, 1.0, 0.2] },
    devices: [{ id: 'pc', kind: 'pc', pos: [-3.4, 0.8], label: 'Laptop', screen: '#2b2723' }, { id: 'r', kind: 'router', pos: [3.4, -0.6], label: 'R1' }],
    links: [['pc', 'r', { kind: 'console', lb: 'Konsolenkabel' }]] },
  steps: [
    { title: 'Ein Kabel nur zum Konfigurieren', tag: 'PROBLEM', hi: ['pc', 'r'], links: { 'pc-r': 'hot' }, m: { MODUS: '–', PROMPT: '–', CONFIG: '–' },
      term: { title: 'Router · Konsole', lines: ['Router login: _', ''] },
      text: [`Ein neuer Router hat noch keine IP-Adresse. Du verbindest dich darum über den <b>Konsolenport</b> ${en('console port')} mit einem Konsolenkabel (Rollover, heute oft USB).`,
        'Im Terminalprogramm (z. B. PuTTY) stellst du ein: meist <b>9600 Baud</b>, 8 Datenbits, keine Parität, 1 Stoppbit (8N1), keine Flusskontrolle. Manche Geräte nutzen 115200 Baud; das steht im Handbuch.'],
      tip: 'Im Simulator oder im Labor: Konsolenkabel anschließen, dann am PC ein Terminalprogramm öffnen (z. B. PuTTY, 9600 Baud).' },
    { title: 'Nur ansehen oder auch ändern', tag: 'TECHNIK', hi: ['r'], m: { MODUS: 'Admin', PROMPT: 'R1#', CONFIG: '–' },
      term: { title: 'Router · Konsole', lines: ['Router login: technik', 'Router> show interfaces', '… (nur lesen)', 'Router> set hostname R1', 'Fehler: keine Berechtigung', 'Router> exit', 'Router login: admin', 'Router#'] },
      text: [`Fast jede Geräte-CLI kennt mindestens zwei <b>Rechte-Stufen</b> ${en('privilege levels')}. Mit <code>&gt;</code> im Prompt darfst du nur ansehen: <code>show</code>-Befehle, <code>ping</code>.`,
        'Mit <code>#</code> im Prompt hast du <b>Admin-Rechte</b>: konfigurieren, neu starten, speichern. Welche Stufe du bekommst, hängt vom Benutzerkonto ab, mit dem du dich anmeldest.'],
      tip: 'Mit <kbd>Tab</kbd> vervollständigst du Befehle, mit <code>?</code> bekommst du Hilfe. Das gilt in fast jeder Netzwerk-CLI.' },
    { title: 'Einstellungen ändern', tag: 'TECHNIK', hi: ['r'], m: { MODUS: 'Admin', PROMPT: 'R1#', CONFIG: 'hostname R1' },
      term: { title: 'Router · Konsole', lines: ['Router# set hostname R1', 'R1# show interfaces', 'Interface  Status  Link  IP-Adresse', 'eth0       down    —     —'] },
      text: [`In diesem Kurs ändert ein <code>set</code>-Befehl eine Einstellung ${en('configuration command')}: <code>set hostname R1</code> gibt dem Router einen Namen, und der Prompt ändert sich sofort. <code>show</code> zeigt den Zustand an.`,
        'Viele echte Geräte haben dafür einen eigenen <b>Konfigurationsmodus</b>, den man erst betritt und wieder verlässt. Die Befehle heißen je nach Hersteller anders, die Idee ist überall gleich: Einstellung wählen, Wert setzen, prüfen.'],
      tip: 'Lerne die Konzepte, nicht nur die Wörter: Wer weiß, was ein Access-Port oder eine Default Route ist, findet den passenden Befehl in jedem Handbuch.' },
    { title: 'Passwörter nur als Hash', tag: 'TECHNIK', hi: ['r'], m: { MODUS: 'Admin', PROMPT: 'R1#', CONFIG: 'Benutzer admin' },
      term: TERM(['R1# set user admin password Geheim123', 'R1# show config | include user', 'set user admin password-hash $6$Qx1…9fA']),
      text: [`<code>set user admin password …</code> legt das Passwort fest. Gespeichert wird aber nur ein <b>Hash</b> ${en('password hash')}: ein Prüfwert, aus dem sich das Passwort nicht zurückrechnen lässt.`,
        'Beim Anmelden rechnet das Gerät den Hash der Eingabe aus und vergleicht. Wer die Konfigurationsdatei sieht, sieht also nie das Passwort selbst.'],
      tip: 'Steht ein Passwort im Klartext in einer Konfiguration, ist das eine Sicherheitslücke. Auch einfache „Verschleierungen“ lassen sich in Sekunden umkehren.' },
    { title: 'Speichern nicht vergessen', tag: 'MERKE', hi: ['r'], m: { MODUS: 'Admin', PROMPT: 'R1#', CONFIG: 'gespeichert' },
      term: TERM(['R1# save config', 'Laufende Konfiguration gespeichert.', 'R1# show config saved', '… (Inhalt nach dem nächsten Neustart)']),
      text: [`Änderungen gelten sofort in der <b>laufenden Konfiguration</b> ${en('running configuration, im RAM')}. Nach einem Neustart sind sie weg, wenn du sie nicht in die <b>gespeicherte Konfiguration</b> ${en('startup configuration, im NVRAM oder Flash')} schreibst.`,
        'Speichern mit <code>save config</code>. Anschauen mit <code>show config</code> (laufend) und <code>show config saved</code> (gespeichert).'],
      tip: 'Laborregel: vor jedem Neustart und am Ende jedes Labs speichern.' },
  ],
  quiz: [
    { q: 'Welcher Prompt zeigt <b>Admin-Rechte</b>?', a: ['R1>', 'R1:', 'R1#', 'R1$'], ok: 2, why: 'Das Rautenzeichen hinter dem Gerätenamen steht hier für volle Rechte; > erlaubt nur ansehen.' },
    { q: 'Wo liegt die <b>gespeicherte Konfiguration</b>?', a: ['im RAM', 'im NVRAM', 'im Cache', 'im ROM'], ok: 1, why: 'Der nichtflüchtige Speicher (NVRAM oder Flash) hält die Startkonfiguration auch ohne Strom; der RAM verliert alles beim Neustart.' },
    { q: 'Wie sollte ein Gerät Passwörter speichern?', a: ['als Hash', 'im Klartext', 'als Base64', 'gar nicht'], ok: 0, why: 'Ein Hash lässt sich prüfen, aber nicht zurückrechnen; Klartext und Base64 kann jeder lesen.' },
  ],
  sources: [['Jeremy\'s IT Lab · Day 4 Intro to the CLI', JIT]],
};

/* ---------------- IPv4-Adresse & Maske ---------------- */
export const ipv4 = {
  id: 'ipv4', title: 'IPv4-Adresse & Maske', min: 14, level: 'Einsteiger',
  lede: '32 Bits, ein Schnitt: links das Netz, rechts der Host. Die Maske sagt, wo geschnitten wird.',
  jit: { day: 'Day 7', title: 'IPv4 Addressing (Part 1)', url: 'https://www.youtube.com/watch?v=3ROdsfEUuhs' },
  metrics: [['ADRESSE', '@'], ['PRÄFIX', '/'], ['NETZ', '▥'], ['HOSTS', '◉']],
  objectives: [['32 Bits in vier Oktetten', 0], ['Präfix: Netz-Bits vs. Host-Bits', 1], ['Netz- und Broadcast-Adresse', 2], ['Private Bereiche nach RFC 1918', 4], ['Alte Klassen A, B, C', 5]],
  scene: { type: 'addr', view: { w: 17.5, h: 6.8, target: [0, 0.8, 0], dir: [0.3, 1.0, 1.25] } },
  steps: [
    { title: '32 Bits am Stück', tag: 'PROBLEM', ip: '192.168.1.10', prefix: null, m: { ADRESSE: '192.168.1.10', 'PRÄFIX': '?', NETZ: '?', HOSTS: '?' },
      text: ['Hier liegt die Adresse <code>192.168.1.10</code> als 32 Bit-Blöcke, vier Oktette zu je 8 Bit. Hohe Blöcke sind Einsen.',
        'Aber welcher Teil sagt <i>welches Netz</i> und welcher <i>welches Gerät</i>? Die Adresse allein verrät das nicht.'],
      tip: 'Das erste Oktett 192 = 11000000. Kennst du aus der Oktett-Lektion.' },
    { title: 'Das Präfix schneidet', tag: 'TECHNIK', ip: '192.168.1.10', prefix: 24, m: { ADRESSE: '192.168.1.10/24', 'PRÄFIX': '/24', NETZ: '192.168.1.0', HOSTS: '254' },
      text: [`<code>/24</code> heißt: Die ersten <b>24 Bits</b> sind der <b>Netzanteil</b> ${en('network portion')} (blau), die restlichen 8 der <b>Hostanteil</b> ${en('host portion')} (orange).`,
        'Als Maske geschrieben: 24 Einsen, dann Nullen = <code>255.255.255.0</code>. Präfix und Maske sagen dasselbe.'],
      tip: 'Alle Geräte im selben Netz haben denselben blauen Teil.' },
    { title: 'Netz- und Broadcast-Adresse', tag: 'TECHNIK', ip: '192.168.1.0', prefix: 24, alt: '192.168.1.255', m: { ADRESSE: '.0 und .255', 'PRÄFIX': '/24', NETZ: '192.168.1.0', HOSTS: '254' },
      text: ['Alle Host-Bits auf <b>0</b> = <b>Netzadresse</b>: <code>192.168.1.0</code>. Sie benennt das ganze Netz.',
        'Alle Host-Bits auf <b>1</b> = <b>Broadcast</b>: <code>192.168.1.255</code>. Beide sind für Geräte tabu. Nutzbar: <code>.1</code> bis <code>.254</code>.'],
      tip: 'Die Bühne wechselt zwischen beiden Adressen. Schau nur auf die orangen Blöcke.' },
    { title: 'Ein anderes Präfix: /16', tag: 'TECHNIK', ip: '172.16.5.20', prefix: 16, m: { ADRESSE: '172.16.5.20/16', 'PRÄFIX': '/16', NETZ: '172.16.0.0', HOSTS: '65 534' },
      text: ['Bei <code>/16</code> gehören nur die ersten zwei Oktette zum Netz. Maske <code>255.255.0.0</code>.',
        '16 Host-Bits ergeben 2¹⁶ − 2 = <b>65 534</b> nutzbare Hosts. Je kürzer das Präfix, desto größer das Netz.'],
      tip: 'Nutzbare Hosts in normalen Subnetzen = 2^(Host-Bits) − 2. Die −2 sind Netz- und Broadcast-Adresse. Sonderfall /31 siehe VLSM.' },
    { title: 'Private Adressen', tag: 'MERKE', ip: '10.0.0.1', prefix: 8, m: { ADRESSE: '10.0.0.1/8', 'PRÄFIX': '/8', NETZ: '10.0.0.0', HOSTS: '16,8 Mio.' },
      text: [`Drei Bereiche sind für interne Netze reserviert ${en('RFC 1918')} und werden im Internet nicht geroutet:`,
        '<code>10.0.0.0/8</code> · <code>172.16.0.0/12</code> (bis 172.31.255.255) · <code>192.168.0.0/16</code>. Ins öffentliche Internet kommt man von dort meist über NAT.'],
      tip: '127.0.0.0/8 ist Loopback (dein eigenes Gerät), 169.254.0.0/16 ist IPv4-Link-Local (APIPA: kein DHCP gefunden).' },
    { title: 'Die alten Klassen', tag: 'MERKE', ip: '192.168.1.10', prefix: 24, m: { ADRESSE: 'Klasse C', 'PRÄFIX': '/24', NETZ: '192.168.1.0', HOSTS: '254' },
      text: [`Früher legte das erste Oktett die Größe fest ${en('classful addressing')}: <b>A</b> 1–126 (/8), <b>B</b> 128–191 (/16), <b>C</b> 192–223 (/24), D 224–239 Multicast, E 240–255 reserviert. 0 und 127 (Loopback) sind Sonderfälle.`,
        'Heute nutzt man frei wählbare Präfixe (CIDR). Die Klassen kommen aber in der Prüfung noch vor.'],
      tip: 'Die führenden Bits verraten die Klasse: A beginnt mit 0, B mit 10, C mit 110.' },
  ],
  quiz: [
    { q: 'Maske für <b>/16</b>?', a: ['255.255.255.0', '255.0.0.0', '255.255.0.0', '255.255.255.255'], ok: 2, why: 'Ein Präfix mit 16 Einsen füllt die ersten beiden Maskenoktette vollständig aus.' },
    { q: 'Welche Adresse ist <b>privat</b>?', a: ['172.20.1.1', '172.32.1.1', '11.0.0.1', '193.168.1.1'], ok: 0, why: '172.20.1.1 liegt im privaten Bereich von 172.16.0.0 bis 172.31.255.255.' },
    { q: 'Hosts in einem <b>/24</b>?', a: ['256', '255', '128', '254'], ok: 3, why: 'Acht Hostbits ergeben 256 Adressen, von denen Netzadresse und Broadcast abgehen.' },
  ],
  sources: [
    ['UC Berkeley CS168 · IP-Adressierung (frei online)', 'https://textbook.cs168.io/routing/addressing.html'],['Jeremy\'s IT Lab · Day 7 IPv4 Addressing (Part 1)', 'https://www.youtube.com/watch?v=3ROdsfEUuhs'], ['Jeremy\'s IT Lab · Day 8 IPv4 Addressing (Part 2) · im Kanal', JIT], ['Wikibooks · Fachinformatik / Adressierung', 'https://de.wikibooks.org/wiki/Fachinformatik/_Adressierung']],
};

/* ---------------- VLSM ---------------- */
const VB = [{ size: 128, label: 'Büro /25' }, { size: 64, label: 'Lager /26' }, { size: 32, label: 'Gäste /27' }, { size: 4, label: 'WAN /30' }];
export const vlsm = {
  id: 'vlsm', title: 'VLSM: Subnetze nach Maß', min: 15, level: 'Mittel',
  lede: 'Nicht jedes Netz braucht gleich viele Adressen. Schneide den /24 passend zu: groß zuerst.',
  jit: { day: 'Day 15', title: 'Subnetting (Part 3 – VLSM)', url: JIT },
  metrics: [['NETZ', '▥'], ['BRAUCHT', '◉'], ['PRÄFIX', '/'], ['FREI', '□']],
  objectives: [['Bedarf nach Größe sortieren', 0], ['Kleinstes passendes Präfix wählen', 1], ['Blöcke lückenlos hintereinander', 2], ['/30 für Punkt-zu-Punkt-Links', 4]],
  scene: { type: 'subnet', net: '192.168.1', view: { w: 18.5, h: 7, target: [0, 0.4, 0], dir: [0.3, 1.0, 1.25] } },
  steps: [
    { title: 'Vier Netze, vier Größen', tag: 'PROBLEM', prefix: 24, m: { NETZ: '192.168.1.0/24', BRAUCHT: '100+50+20+2', 'PRÄFIX': '?', FREI: '256' },
      text: ['Gegeben: <code>192.168.1.0/24</code>. Gebraucht: Büro <b>100</b> Hosts, Lager <b>50</b>, Gäste <b>20</b>, eine Router-zu-Router-Verbindung mit <b>2</b>.',
        `Mit gleich großen /26-Blöcken (62 Hosts) passt das Büro nicht hinein. Lösung: <b>VLSM</b> ${en('variable length subnet masking')}, jedes Subnetz bekommt eine eigene Maske.`],
      tip: 'Regel Nr. 1: nach Größe sortieren, das größte zuerst vergeben.' },
    { title: 'Büro: 100 Hosts → /25', tag: 'TECHNIK', blocks: VB.slice(0, 1), hi: 0, m: { NETZ: 'Büro', BRAUCHT: '100', 'PRÄFIX': '/25', FREI: '128' },
      text: ['Welches Präfix reicht für 100? 2⁷ − 2 = 126 ≥ 100, also 7 Host-Bits: <b>/25</b>.',
        'Erster Block: <code>192.168.1.0/25</code>, Hosts .1 bis .126, Broadcast .127.'],
      tip: 'Nimm immer das kleinste Netz, das noch reicht. Sonst verschwendest du Adressen.' },
    { title: 'Lager: 50 Hosts → /26', tag: 'TECHNIK', blocks: VB.slice(0, 2), hi: 1, m: { NETZ: 'Lager', BRAUCHT: '50', 'PRÄFIX': '/26', FREI: '64' },
      text: ['2⁶ − 2 = 62 ≥ 50: <b>/26</b>, Blockgröße 64.',
        'Er beginnt direkt nach dem Büro: <code>192.168.1.128/26</code>, Hosts .129 bis .190, Broadcast .191.'],
      tip: 'Der nächste Block startet an der ersten freien Adresse, die zu seiner Blockgröße passt (ausgerichtet). Weil wir groß zuerst vergeben, ist das hier automatisch erfüllt.' },
    { title: 'Gäste: 20 Hosts → /27', tag: 'TECHNIK', blocks: VB.slice(0, 3), hi: 2, m: { NETZ: 'Gäste', BRAUCHT: '20', 'PRÄFIX': '/27', FREI: '32' },
      text: ['2⁵ − 2 = 30 ≥ 20: <b>/27</b>, Blockgröße 32.',
        '<code>192.168.1.192/27</code>, Hosts .193 bis .222, Broadcast .223.'],
      tip: '/28 hätte nur 14 Hosts. Zu wenig.' },
    { title: 'WAN-Link: 2 Hosts → /30', tag: 'MERKE', blocks: VB, hi: 3, m: { NETZ: 'WAN', BRAUCHT: '2', 'PRÄFIX': '/30', FREI: '28' },
      text: ['Eine Verbindung zwischen zwei Routern braucht genau 2 Adressen. 2² − 2 = 2: <b>/30</b>.',
        '<code>192.168.1.224/30</code>: .225 und .226 für die Router, .227 Broadcast. Ab <code>.228</code> bleibt alles frei für später.'],
      tip: '/31 geht auf vielen Routern auch für Punkt-zu-Punkt (RFC 3021), in der Prüfung ist /30 der Klassiker.' },
  ],
  quiz: [
    { q: 'Längstes Präfix, das noch <b>60</b> Hosts fasst?', a: ['/25', '/27', '/26', '/24'], ok: 2, why: 'Ein /26 bietet 62 nutzbare Hostadressen, während ein /27 nur 30 bietet.' },
    { q: 'Welches Netz vergibt man bei VLSM zuerst?', a: ['das größte', 'das kleinste', 'das wichtigste', 'das letzte'], ok: 0, why: 'Die größten Blöcke brauchen zusammenhängenden Adressraum mit passenden Blockgrenzen und werden deshalb zuerst vergeben.' },
    { q: 'Typisches Präfix für einen Router-Link?', a: ['/24', '/28', '/26', '/30'], ok: 3, why: 'Ein klassisches /30 bietet genau zwei nutzbare Adressen für die beiden Router.' },
  ],
  sources: [
    ['UC Berkeley CS168 · IP-Adressierung (frei online)', 'https://textbook.cs168.io/routing/addressing.html'],['Jeremy\'s IT Lab · Day 15 Subnetting (Part 3 – VLSM)', JIT]],
};

/* ---------------- TCP & UDP ---------------- */
const tuNet = { type: 'net', view: { w: 14, h: 8, target: [0, 1.0, 0] },
  devices: [{ id: 'pc', kind: 'pc', pos: [-5, 0.6], label: 'Client', sub: 'Port 50123' }, { id: 'sw', kind: 'switch', pos: [0, 0], label: 'SW1', ports: 2 }, { id: 'srv', kind: 'server', pos: [5, -0.6], label: 'Webserver', sub: 'Port 443' }],
  links: [['pc', 'sw'], ['sw', 'srv']] };
export const tcpudp = {
  id: 'tcp-udp', title: 'TCP & UDP', min: 13, level: 'Einsteiger',
  lede: 'Zwei Arten zu liefern: TCP mit Handschlag und Quittung, UDP einfach losschicken.',
  jit: { day: 'Day 30', title: 'TCP & UDP', url: JIT },
  metrics: [['PROTOKOLL', '◆'], ['FLAGS', '⚑'], ['ZUVERLÄSSIG', '✓']],
  objectives: [['Ports adressieren Anwendungen', 0], ['Drei-Wege-Handschlag', 1], ['Sequenznummern und ACKs', 3], ['UDP: ohne Verbindung', 4], ['Wichtige Portnummern', 5]],
  scene: tuNet,
  steps: [
    { title: 'Welche Anwendung ist gemeint?', tag: 'PROBLEM', hi: ['pc', 'srv'], m: { PROTOKOLL: 'Schicht 4', FLAGS: '–', 'ZUVERLÄSSIG': '?' },
      text: ['Auf dem Server laufen Webserver, Mailserver und SSH gleichzeitig. Die IP-Adresse führt nur bis zum Gerät.',
        `Die <b>Transportschicht</b> nutzt <b>Ports</b> ${en('port numbers')}: 443 für HTTPS, 22 für SSH. Dein Browser bekommt einen zufälligen hohen Port, z. B. 50123.`],
      tip: 'Ports: 0–1023 well-known, 1024–49151 registered, 49152–65535 dynamisch (ephemeral).' },
    { title: 'TCP: SYN', tag: 'TECHNIK', hi: ['pc'], m: { PROTOKOLL: 'TCP', FLAGS: 'SYN', 'ZUVERLÄSSIG': 'ja' },
      flows: [{ path: ['pc', 'sw', 'srv'], kind: 'arp', label: 'SYN' }],
      text: [`TCP ist <b>verbindungsorientiert</b> ${en('connection-oriented')}. Bevor Daten fließen, bauen beide Seiten eine Verbindung auf: den <b>Drei-Wege-Handschlag</b> ${en('three-way handshake')}.`,
        'Schritt 1: Der Client schickt ein Segment mit dem Flag <b>SYN</b> (synchronize) und seiner Start-Sequenznummer.'],
      tip: 'SYN, SYN-ACK, ACK. Drei Segmente, dann steht die Verbindung.' },
    { title: 'SYN-ACK und ACK', tag: 'TECHNIK', hi: ['pc', 'srv'], m: { PROTOKOLL: 'TCP', FLAGS: 'SYN-ACK → ACK', 'ZUVERLÄSSIG': 'ja' },
      flows: [{ path: ['srv', 'sw', 'pc'], kind: 'reply', label: 'SYN-ACK' }, { path: ['pc', 'sw', 'srv'], kind: 'arp', label: 'ACK', at: 2.3 }],
      text: ['Der Server antwortet mit <b>SYN-ACK</b>: „Ich bin bereit und bestätige dein SYN.“',
        'Der Client schickt ein <b>ACK</b>. Jetzt ist die Verbindung offen. Beendet wird sie später mit <b>FIN</b>-Segmenten.'],
      tip: 'Ein Port-Scanner probiert genau das: Kommt ein SYN-ACK zurück, ist der Port offen.' },
    { title: 'Daten mit Quittung', tag: 'TECHNIK', hi: ['srv'], m: { PROTOKOLL: 'TCP', FLAGS: 'ACK', 'ZUVERLÄSSIG': 'ja' },
      flows: [{ path: ['srv', 'sw', 'pc'], layers: ['data', 'L4'], label: 'Seq 1 · 100 Byte' }, { path: ['srv', 'sw', 'pc'], layers: ['data', 'L4'], label: 'Seq 101 · 100 Byte', at: 0.7 }, { path: ['pc', 'sw', 'srv'], kind: 'arp', label: 'ACK 201', at: 2.9 }],
      text: ['TCP nummeriert <b>Bytes</b>, nicht Segmente: Die <b>Sequenznummer</b> sagt, beim wievielten Byte ein Segment beginnt. Zwei Segmente mit je 100 Byte: Seq 1 und Seq 101. Der Empfänger bestätigt mit <b>ACK 201</b>.',
        `Fehlt eine Bestätigung, sendet TCP das Segment <b>erneut</b> ${en('retransmission')}. Dazu kommen Reihenfolge und <b>Flusskontrolle</b> über das Window.`],
      tip: 'Das ACK nennt das nächste erwartete Byte: „ACK 201“ heißt, Bytes 1 bis 200 sind angekommen.' },
    { title: 'UDP: einfach losschicken', tag: 'TECHNIK', hi: ['pc'], m: { PROTOKOLL: 'UDP', FLAGS: 'keine', 'ZUVERLÄSSIG': 'nein' },
      flows: [{ path: ['pc', 'sw', 'srv'], layers: ['data', 'L4'], label: 'Datagramm' }, { path: ['pc', 'sw', 'srv'], layers: ['data', 'L4'], label: 'Datagramm', at: 0.5, drop: true }, { path: ['pc', 'sw', 'srv'], layers: ['data', 'L4'], label: 'Datagramm', at: 1.0 }],
      text: [`<b>UDP</b> ist <b>verbindungslos</b> ${en('connectionless')}: kein Handschlag, keine Quittung, kein erneutes Senden. Die PDU heißt <b>Datagramm</b>. Geht etwas verloren, merkt UDP selbst es nicht.`,
        'Dafür ist UDP schlank und schnell. Ideal für Sprache und Video (lieber eine Lücke als Verzögerung), DNS-Anfragen und DHCP.'],
      tip: 'TCP-Header: mindestens 20 Byte. UDP-Header: nur 8 Byte.' },
    { title: 'Ports, die du kennen musst', tag: 'MERKE', hi: ['srv'], m: { PROTOKOLL: 'TCP / UDP', FLAGS: '–', 'ZUVERLÄSSIG': 'je nach' },
      text: ['<b>TCP:</b> FTP 20/21 · SSH 22 · Telnet 23 · SMTP 25 · HTTP 80 · HTTPS 443',
        '<b>UDP:</b> DHCP 67/68 · TFTP 69 · SNMP 161 · Syslog 514 · <b>DNS 53</b> (UDP und TCP)'],
      tip: 'Karteikarten dafür: im Üben-Bereich kommen sie gemischt dran.' },
  ],
  quiz: [
    { q: 'Was ist der zweite Schritt im Handschlag?', a: ['SYN', 'ACK', 'FIN', 'SYN-ACK'], ok: 3, why: 'Der Server bestätigt den ersten SYN mit ACK und sendet im selben Segment seinen eigenen SYN.' },
    { q: 'Welcher Dienst nutzt <b>UDP 67/68</b>?', a: ['SSH', 'DHCP', 'FTP', 'Telnet'], ok: 1, why: 'DHCPv4 verwendet UDP-Port 67 am Server und UDP-Port 68 am Client.' },
    { q: 'Portnummer von <b>SSH</b>?', a: ['22', '23', '25', '21'], ok: 0, why: 'Ein SSH-Server lauscht standardmäßig auf TCP-Port 22.' },
  ],
  sources: [
    ['UC Berkeley CS168 · TCP-Design (frei online)', 'https://textbook.cs168.io/transport/tcp-design.html'],['Jeremy\'s IT Lab · Day 30 TCP & UDP', JIT]],
};

/* ---------------- Trunks ---------------- */
const tNet = { type: 'net', view: { w: 18, h: 10, target: [0, 1.0, 0.6] },
  devices: [
    { id: 's1', kind: 'switch', pos: [-3, 0], label: 'SW1', ports: 3 }, { id: 's2', kind: 'switch', pos: [3, 0], label: 'SW2', ports: 3 },
    { id: 'a', kind: 'pc', pos: [-8, -2.4], label: 'Verkauf A', sub: 'VLAN 10', screen: '#cfe3b2' }, { id: 'b', kind: 'pc', pos: [-8, 3], label: 'Technik A', sub: 'VLAN 20', screen: '#ddd2f3' },
    { id: 'c', kind: 'pc', pos: [8, -2.4], label: 'Verkauf B', sub: 'VLAN 10', screen: '#cfe3b2' }, { id: 'd', kind: 'pc', pos: [8, 3], label: 'Technik B', sub: 'VLAN 20', screen: '#ddd2f3' },
  ],
  links: [['a', 's1', { pb: 'port1' }], ['b', 's1', { pb: 'port2' }], ['s1', 's2', { kind: 'trunk', lb: 'Trunk eth1' }], ['c', 's2', { pb: 'port1' }], ['d', 's2', { pb: 'port2' }]] };
const tPorts = { s1: [G, V, '#5b544b'], s2: ['#5b544b', G, V] };
export const trunks = {
  id: 'trunks', title: 'Trunks & 802.1Q', min: 14, level: 'Mittel',
  lede: 'Zwei Switches, zwei VLANs, ein Kabel dazwischen. Ein Etikett im Frame sagt, zu welchem VLAN er gehört.',
  jit: { day: 'Day 17', title: 'VLANs (Part 2)', url: JIT },
  metrics: [['LINK', '〰'], ['TAG', '▦'], ['VLAN', '#']],
  objectives: [['Ein Kabel pro VLAN skaliert nicht', 0], ['Trunk trägt viele VLANs', 1], ['Der 802.1Q-Tag im Frame', 2], ['Native VLAN ohne Tag', 3], ['Einen Port zum Trunk machen', 4]],
  scene: tNet,
  steps: [
    { title: 'Ein Kabel pro VLAN?', tag: 'PROBLEM', hi: ['s1', 's2'], ports: tPorts, linkLabels: false, m: { LINK: 'Access', TAG: '–', VLAN: '10 + 20' },
      text: ['Verkauf und Technik sitzen auf beiden Switches. Wie kommen VLAN 10 und VLAN 20 von SW1 zu SW2?',
        'Ein eigenes Kabel pro VLAN würde gehen, aber bei 50 VLANs bräuchtest du 50 Ports und 50 Kabel. Das skaliert nicht.'],
      tip: 'Ein Access-Port gehört zu genau einem Daten-VLAN (optional kommt ein Voice-VLAN für IP-Telefone dazu).' },
    { title: 'Ein Trunk für alle', tag: 'TECHNIK', hi: ['s1', 's2'], ports: tPorts, links: { 's1-s2': 'trunk' }, m: { LINK: 'Trunk', TAG: '802.1Q', VLAN: '10, 20' },
      text: [`Ein <b>Trunk</b> ${en('trunk port')} transportiert Frames aus <b>mehreren VLANs</b> über ein einziges Kabel.`,
        'Damit der Empfänger weiß, welcher Frame zu welchem VLAN gehört, bekommen die Frames auf dem Trunk ein Etikett (Ausnahme: das native VLAN, dazu gleich).'],
      tip: 'Hier trägt der PC-Port ungetaggte Frames. Auf dem Trunk kennzeichnen Tags die VLANs 10 und 20.' },
    { title: 'Der 802.1Q-Tag', tag: 'TECHNIK', hi: ['a', 'c'], ports: tPorts, links: { 's1-s2': 'trunk' }, m: { LINK: 'Trunk', TAG: 'VLAN 10', VLAN: '10' },
      flows: [{ path: ['a', 's1', 's2', 'c'], layers: ['data', 'L3', 'L2'], tagHop: [1], tagColor: G, labels: ['ohne Tag', 'Tag: VLAN 10', 'ohne Tag'], hop: 1.1 }],
      text: [`SW1 schiebt beim Senden über den Trunk einen <b>4-Byte-Tag</b> in den Ethernet-Header ${en('IEEE 802.1Q')}, zwischen Quell-MAC und Typfeld. Darin steht die <b>VLAN-ID</b> (12 Bit).`,
        'SW2 liest den Tag, entfernt ihn und schickt den Frame nur an Ports in VLAN 10. Die PCs an diesen Access-Ports empfangen ungetaggte Frames. VLAN-fähige Endgeräte wie IP-Telefone können auch getaggte Frames senden.'],
      tip: '12 Bit VLAN-ID → 4096 Werte, nutzbar 1 bis 4094.' },
    { title: 'Native VLAN: ohne Etikett', tag: 'TECHNIK', hi: ['s1', 's2'], ports: tPorts, links: { 's1-s2': 'trunk' }, m: { LINK: 'Trunk', TAG: 'keiner', VLAN: 'native (1)' },
      flows: [{ path: ['s1', 's2'], kind: 'frame', label: 'untagged → native VLAN' }],
      text: [`Ein VLAN auf dem Trunk läuft <b>ohne Tag</b>: das <b>native VLAN</b> ${en('native VLAN')}, standardmäßig VLAN 1.`,
        'Beide Seiten müssen dasselbe native VLAN haben, sonst landen Frames im falschen VLAN. Aus Sicherheitsgründen setzt man es gern auf ein ungenutztes VLAN.'],
      tip: 'Viele Switches erkennen einen Unterschied über LLDP und melden ihn als „native VLAN mismatch“.' },
    { title: 'So richtest du ihn ein', tag: 'PRAXIS', hi: ['s1'], ports: tPorts, links: { 's1-s2': 'trunk' }, m: { LINK: 'Trunk', TAG: '802.1Q', VLAN: '10, 20' },
      text: ['Auf beiden Switches am Verbindungsport:',
        `<pre>SW1# set interface eth1 mode trunk
SW1# set interface eth1 trunk allowed 10,20
SW1# set interface eth1 trunk native 1001</pre>`,
        'Prüfen: <code>show interface eth1</code> oder <code>show vlans</code>. Hier ist das native VLAN 1001 bewusst nicht in der allowed-Liste: es trägt keine Daten.'],
      tip: 'Früher gab es auch herstellereigene Trunk-Verfahren. Heute nimmt man immer den offenen Standard IEEE 802.1Q.' },
  ],
  quiz: [
    { q: 'Wie groß ist der 802.1Q-Tag?', a: ['2 Byte', '4 Byte', '8 Byte', '12 Byte'], ok: 1, why: 'Der Tag besteht aus zwei Byte TPID und zwei Byte Tag Control Information.' },
    { q: 'Welches VLAN läuft <b>ohne</b> Tag über den Trunk?', a: ['das Management-VLAN', 'das Voice-VLAN', 'das Native-VLAN', 'das Gäste-VLAN'], ok: 2, why: 'In der gezeigten Trunk-Konfiguration gehört ungetaggter Verkehr zum Native VLAN.' },
    { q: 'Welcher Standard beschreibt das VLAN-<b>Tagging</b> auf Trunks?', a: ['IEEE 802.1Q', 'IEEE 802.1D', 'IEEE 802.3af', 'IEEE 802.1X'], ok: 0, why: '802.1Q fügt den 4-Byte-Tag mit der VLAN-ID ein; 802.1D ist Spanning Tree, 802.3af PoE, 802.1X Port-Authentifizierung.' },
  ],
  sources: [['Jeremy\'s IT Lab · Day 17 VLANs (Part 2)', JIT]],
};

/* ---------------- Router-on-a-Stick ---------------- */
const roNet = { type: 'net', view: { w: 15, h: 10.5, target: [0, 1.2, 0.4] },
  devices: [
    { id: 'r', kind: 'router', pos: [0, -5], label: 'R1', sub: 'eth0.10 · eth0.20' },
    { id: 'sw', kind: 'switch', pos: [0, 0.6], label: 'SW1', ports: 3 },
    { id: 'a', kind: 'pc', pos: [-5.5, 3.6], label: 'Verkauf', sub: '10.10.0.11', screen: '#cfe3b2' },
    { id: 'b', kind: 'pc', pos: [5.5, 3.6], label: 'Technik', sub: '10.20.0.11', screen: '#ddd2f3' },
  ],
  links: [['r', 'sw', { kind: 'trunk' }], ['a', 'sw', { pb: 'port1' }], ['b', 'sw', { pb: 'port2' }]] };
const roPorts = { sw: ['#5b544b', G, V] };
const roZones = [{ ids: ['a'], color: G, label: 'VLAN 10' }, { ids: ['b'], color: V, label: 'VLAN 20' }];
export const roas = {
  id: 'roas', title: 'Router-on-a-Stick', min: 14, level: 'Mittel',
  lede: 'VLAN 10 will mit VLAN 20 reden. Ein Router mit einem einzigen Kabel und zwei virtuellen Interfaces macht es möglich.',
  jit: { day: 'Day 18', title: 'VLANs (Part 3)', url: JIT },
  metrics: [['VON', '◁'], ['NACH', '▷'], ['TAG', '▦']],
  objectives: [['Zwischen VLANs muss geroutet werden', 0], ['Subinterfaces auf einem Kabel', 1], ['Der Weg: hoch, routen, runter', 2], ['Subinterfaces mit VLAN-ID konfigurieren', 3], ['Alternative: L3-Switch mit SVIs', 4]],
  scene: roNet,
  steps: [
    { title: 'Die VLAN-Grenze', tag: 'PROBLEM', hi: ['a', 'b'], ports: roPorts, subs: { r: 'noch nicht konfiguriert' }, linkLabels: false, zones: roZones, m: { VON: 'VLAN 10', NACH: 'VLAN 20', TAG: '–' },
      flows: [{ path: ['a', 'sw', 'r'], kind: 'bcast', label: 'Wer hat 10.10.0.1?', drop: true }],
      notes: [{ at: 'r', text: 'keine Subinterfaces → keine Antwort', cls: 'bad', t: 2.1 }],
      text: ['Verkauf will an Technik (<code>10.20.0.11</code>), ein anderes Subnetz. Also fragt der PC per ARP nach seinem Gateway <code>10.10.0.1</code>. Noch ist der Router nicht eingerichtet: niemand antwortet.',
        'Es braucht einen Router. Aber nur ein freier Router-Port und zwei VLANs?'],
      tip: 'Hier verwenden wir je VLAN ein IPv4-Subnetz. Sein Gateway verbindet es mit anderen Netzen.' },
    { title: 'Ein Kabel, zwei Subinterfaces', tag: 'TECHNIK', hi: ['r'], ports: roPorts, zones: roZones, links: { 'r-sw': 'trunk' }, m: { VON: '–', NACH: '–', TAG: '10 + 20' },
      text: [`Der Switch-Port zum Router wird ein <b>Trunk</b>. Auf dem Router teilst du eth0 in <b>Subinterfaces</b> ${en('subinterfaces')}: <code>eth0.10</code> und <code>eth0.20</code>.`,
        'Jedes Subinterface gehört zu einem VLAN und hat die Gateway-IP dieses Netzes: <code>10.10.0.1</code> und <code>10.20.0.1</code>.'],
      tip: 'Üblich ist: Die Nummer hinter dem Punkt ist gleich der VLAN-ID. Im Simulator ist das immer so.' },
    { title: 'Hoch, routen, runter', tag: 'TECHNIK', hi: ['r', 'sw'], ports: roPorts, zones: roZones, links: { 'r-sw': 'trunk' }, m: { VON: 'VLAN 10', NACH: 'VLAN 20', TAG: '10 → 20' },
      flows: [{ path: ['a', 'sw', 'r'], layers: ['data', 'L3', 'L2'], tagHop: [1], tagColor: G, labels: ['an Gateway-MAC', 'Tag 10'], hop: 1.1 },
        { path: ['r', 'sw', 'b'], layers: ['data', 'L3', 'L2'], tagHop: [0], tagColor: V, labels: ['Tag 20', 'ohne Tag'], hop: 1.1, at: 2.6 }],
      text: ['Der PC kennt jetzt die Gateway-MAC (ARP-Antwort von eth0.10). Sein Frame geht an diese MAC und kommt mit <b>Tag 10</b> über den Trunk zum Router.',
        'Der Router entfernt den alten Frame, schlägt <code>10.20.0.0/24</code> nach (eth0.20), zählt die TTL herunter und baut einen <b>neuen</b> Frame (Ziel-MAC = Technik-PC) mit <b>Tag 20</b>. Er geht über dasselbe Kabel zurück, der Switch liefert an Technik.'],
      tip: 'Das Paket läuft zweimal über das gleiche Kabel. Darum heißt es „on a stick“.' },
    { title: 'Konfiguration', tag: 'PRAXIS', hi: ['r'], ports: roPorts, zones: roZones, links: { 'r-sw': 'trunk' }, m: { VON: '–', NACH: '–', TAG: 'dot1q' },
      text: ['Auf R1:',
        `<pre>R1# set interface eth0 up
R1# set interface eth0.10 ip 10.10.0.1/24
R1# set interface eth0.20 ip 10.20.0.1/24</pre>`,
        'Die Zahl hinter dem Punkt ist die <b>VLAN-ID</b>: <code>eth0.10</code> nimmt nur Frames mit Tag 10 an und sendet mit Tag 10. Viele Geräte erlauben auch eine andere Nummer und eine eigene VLAN-Einstellung, aber gleiche Nummern sind übersichtlich.',
        'Auf SW1 den Port zum Router als Trunk einrichten. Die PCs bekommen ihr Subinterface als Gateway.'],
      tip: 'Ungetaggte Frames (natives VLAN) landen auf dem Hauptinterface <code>eth0</code> selbst, nicht auf einem Subinterface.' },
    { title: 'Die Alternative: L3-Switch', tag: 'MERKE', hi: ['sw'], ports: roPorts, zones: roZones, show: ['sw', 'a', 'b'], m: { VON: 'VLAN 10', NACH: 'VLAN 20', TAG: 'SVI' },
      flows: [{ path: ['a', 'sw', 'b'], layers: ['data', 'L3', 'L2'], label: 'intern geroutet', hop: 1.1 }],
      text: [`Ein <b>Layer-3-Switch</b> kann selbst routen. Pro VLAN gibt es ein virtuelles Interface ${en('SVI')}: <code>set interface vlan10 ip 10.10.0.1/24</code>, dazu muss IP-Routing eingeschaltet sein.`,
        'Das ist schneller als Router-on-a-Stick und in Firmen der Normalfall. ROAS findet man eher in kleinen Netzen und im Labor.'],
      tip: 'Merke: ROAS = Subinterfaces + dot1q. L3-Switch = SVIs + eingeschaltetes IP-Routing.' },
  ],
  quiz: [
    { q: 'Woran erkennt man bei <code>eth0.10</code> das VLAN?', a: ['die Portnummer', 'die Endung', 'die IP-Adresse', 'der Hostname'], ok: 1, why: 'Die Endung .10 hinter dem Punkt ist die VLAN-ID; das Subinterface verarbeitet nur Frames mit Tag 10.' },
    { q: 'Was ist am Switch-Port zum Router nötig?', a: ['Ein Access-Port', 'Port Security', 'Ein Trunk-Port', 'Ein Voice-VLAN'], ok: 2, why: 'Über die gemeinsame Leitung zum Router müssen Frames mehrerer VLANs unterscheidbar bleiben.' },
    { q: 'Wie heißt das VLAN-Interface eines L3-Switches?', a: ['SVI', 'SFP', 'STP', 'SSH'], ok: 0, why: 'Das Switch Virtual Interface stellt im VLAN eine logische Schnittstelle für IP bereit.' },
  ],
  sources: [['Jeremy\'s IT Lab · Day 18 VLANs (Part 3)', JIT]],
};

/* ---------------- Spanning Tree ---------------- */
const stNet = { type: 'net', view: { w: 15, h: 10.5, target: [0, 1.2, 0.3] },
  devices: [
    { id: 's1', kind: 'switch', pos: [0, -3.6], label: 'SW1', sub: '32769 · 00:00:00:00:00:0a', ports: 2 },
    { id: 's2', kind: 'switch', pos: [-5, 2.6], label: 'SW2', sub: '32769 · 00:00:00:00:00:0b', ports: 2 },
    { id: 's3', kind: 'switch', pos: [5, 2.6], label: 'SW3', sub: '32769 · 00:00:00:00:00:0c', ports: 2 },
  ],
  links: [['s1', 's2'], ['s1', 's3'], ['s2', 's3']] };
export const stp = {
  id: 'stp', title: 'Spanning Tree (STP)', min: 16, level: 'Mittel',
  lede: 'Redundante Kabel sind gut, Schleifen sind tödlich. STP blockiert in diesem Dreieck genau einen Port und rettet das Netz.',
  jit: { day: 'Day 20', title: 'Spanning Tree Protocol (Part 1)', url: JIT },
  metrics: [['ROOT BRIDGE', '♛'], ['BLOCKIERT', '✕'], ['ZUSTAND', '◎']],
  objectives: [['Warum Schleifen das Netz lahmlegen', 0], ['Root Bridge: niedrigste Bridge-ID', 1], ['Root Ports: kürzester Weg zur Root', 2], ['Designated und blockierte Ports', 3], ['Kosten und Konvergenzzeit', 4]],
  scene: stNet,
  steps: [
    { title: 'Der Broadcast-Sturm', tag: 'PROBLEM', hi: ['s1', 's2', 's3'], m: { 'ROOT BRIDGE': '–', BLOCKIERT: 'nichts', ZUSTAND: 'Sturm!' },
      flows: [{ path: ['s1', 's2', 's3', 's1', 's2', 's3', 's1'], kind: 'bcast', label: 'Broadcast', hop: 0.55 }, { path: ['s1', 's3', 's2', 's1', 's3', 's2', 's1'], kind: 'bcast', label: 'Kopie', hop: 0.55 }],
      text: ['Drei Switches im Dreieck: Fällt ein Kabel aus, gibt es einen anderen Weg. Aber ein Broadcast wird geflutet, kommt über den anderen Weg zurück, wird wieder geflutet …',
        `Ethernet-Frames haben <b>keine TTL</b>. Die Kopien kreisen ewig, und jeder neue Broadcast kommt dazu, bis die Links voll sind: ein <b>Broadcast-Sturm</b> ${en('broadcast storm')}. Dazu springen die MAC-Tabellen ständig hin und her.`],
      tip: 'Ohne STP legt eine einzige Schleife in Sekunden das ganze LAN lahm.' },
    { title: 'Wahl der Root Bridge', tag: 'TECHNIK', hi: ['s1'], subs: { s1: '♛ Root Bridge' }, m: { 'ROOT BRIDGE': 'SW1', BLOCKIERT: '–', ZUSTAND: 'Wahl' },
      flows: [{ path: ['s1', 's2'], kind: 'reply', label: 'BPDU' }, { path: ['s1', 's3'], kind: 'reply', label: 'BPDU' }],
      text: [`<b>STP</b> ${en('IEEE 802.1D')} baut aus dem Dreieck einen Baum ohne Schleife. Die Switches tauschen <b>BPDUs</b> aus und wählen eine <b>Root Bridge</b>: den Switch mit der niedrigsten <b>Bridge-ID</b>.`,
        'Bridge-ID = Priorität (Standard 32768 + VLAN-Nummer, also 32769 in VLAN 1) und dann die MAC-Adresse. Alle haben dieselbe Priorität, also gewinnt die kleinste MAC: <b>SW1</b>.'],
      tip: 'Mit <code>set stp priority 4096</code> machst du einen Switch gezielt zur Root. Der Simulator zeigt nur die reine Priorität ohne VLAN-Nummer, also 32768.' },
    { title: 'Root Ports', tag: 'TECHNIK', hi: ['s2', 's3'], subs: { s1: '♛ Root Bridge' }, links: { 's1-s2': 'root', 's1-s3': 'root' }, roles: { 's1-s2': ['DP', 'RP'], 's1-s3': ['DP', 'RP'] }, m: { 'ROOT BRIDGE': 'SW1', BLOCKIERT: '–', ZUSTAND: 'Root Ports' },
      text: [`Jeder andere Switch wählt genau einen <b>Root Port</b> ${en('root port')}: den Port mit den geringsten <b>Pfadkosten</b> zur Root.`,
        'Für SW2 und SW3 ist das jeweils das direkte Kabel zu SW1 (Kosten 4 bei 1 Gbit/s statt 8 über den Umweg).'],
      tip: 'DP = Designated Port, RP = Root Port, BLK = blockiert. Kosten (short): 10 Mbit/s = 100, 100 Mbit/s = 19, 1 Gbit/s = 4, 10 Gbit/s = 2.' },
    { title: 'Ein Port wird blockiert', tag: 'TECHNIK', hi: ['s3'], subs: { s1: '♛ Root Bridge' }, links: { 's1-s2': 'root', 's1-s3': 'root', 's2-s3': 'blocked' }, roles: { 's1-s2': ['DP', 'RP'], 's1-s3': ['DP', 'RP'], 's2-s3': ['DP', 'BLK'] }, m: { 'ROOT BRIDGE': 'SW1', BLOCKIERT: 'SW3 → SW2', ZUSTAND: 'stabil' },
      flows: [{ path: ['s1', 's2'], kind: 'bcast', label: 'Broadcast' }, { path: ['s1', 's3'], kind: 'bcast', label: 'Broadcast' }, { path: ['s2', 's3'], kind: 'bcast', at: 1.0, drop: true }],
      text: [`Auf jedem Kabel gibt es einen <b>Designated Port</b> ${en('designated port')}. Alle Ports der Root sind designated. `,
        'Beide Seiten haben dieselben Pfadkosten zur Root (4). Bei Gleichstand entscheidet die niedrigere Bridge-ID: SW2 bekommt den Designated Port. Der Port von <b>SW3</b> ist weder Root noch Designated und wird <b>blockiert</b>. Die Schleife ist weg, das Kabel bleibt als Reserve.'],
      tip: 'Blockiert heißt: keine normalen Frames, aber BPDUs werden weiter empfangen.' },
    { title: 'Wenn ein Kabel ausfällt', tag: 'MERKE', hi: ['s3'], subs: { s1: '♛ Root Bridge' }, links: { 's1-s2': 'root', 's1-s3': 'down', 's2-s3': 'root' }, roles: { 's1-s2': ['DP', 'RP'], 's2-s3': ['DP', 'RP'] }, m: { 'ROOT BRIDGE': 'SW1', BLOCKIERT: 'nichts', ZUSTAND: 'umgebaut' },
      flows: [{ path: ['s1', 's2', 's3'], kind: 'frame', label: 'neuer Weg', hop: 1.1 }],
      text: ['Fällt SW1–SW3 aus, bekommt SW3 keine BPDUs mehr über diesen Weg. Der blockierte Port wird zum neuen Root Port.',
        'Klassisches STP braucht dafür etwa <b>30 Sekunden</b> (Listening 15 s + Learning 15 s), bei einem indirekten Ausfall wartet es vorher noch Max Age (20 s): bis zu <b>50 Sekunden</b>. Rapid STP schafft es in wenigen Sekunden.'],
      tip: 'Portzustände 802.1D: Blocking → Listening → Learning → Forwarding.' },
  ],
  quiz: [
    { q: 'Wer wird Root Bridge?', a: ['höchste Bridge-ID', 'niedrigste Bridge-ID', 'höchste MAC-Adresse', 'niedrigste IP-Adresse'], ok: 1, why: 'Bei der Root-Wahl gewinnt der kleinste Wert aus Priorität, System-ID-Erweiterung und MAC-Adresse.' },
    { q: 'Angezeigte Bridge-Priorität in VLAN 1 (Standard)?', a: ['32768', '4096', '32769', '0'], ok: 2, why: 'Im Beispiel addiert sich die VLAN-ID 1 zur Basispriorität 32768.' },
    { q: 'STP-Kosten (short) für 1 Gbit/s?', a: ['4', '19', '2', '100'], ok: 0, why: 'Die kurze STP-Kostentabelle weist einem Link mit 1 Gbit/s den Wert 4 zu.' },
  ],
  sources: [
    ['UC Berkeley CS168 · Layer-2-Routing und Spanning Tree (frei online)', 'https://textbook.cs168.io/end-to-end/l2-routing.html'],['Jeremy\'s IT Lab · Day 20 Spanning Tree Protocol (Part 1)', JIT]],
};

/* ---------------- Statisches Routing ---------------- */
const srNet = { type: 'net', view: { w: 20, h: 9.5, target: [0, 1.1, 0] },
  devices: [
    { id: 'a', kind: 'pc', pos: [-9, 0.6], label: 'PC A', sub: '192.168.1.10' },
    { id: 'r1', kind: 'router', pos: [-3.2, 0], label: 'R1' },
    { id: 'r2', kind: 'router', pos: [3.2, 0], label: 'R2' },
    { id: 'b', kind: 'pc', pos: [9, -0.6], label: 'PC B', sub: '192.168.2.20' },
  ],
  links: [['a', 'r1', { lb: '192.168.1.0/24' }], ['r1', 'r2', { lb: '10.0.12.0/30' }], ['r2', 'b', { lb: '192.168.2.0/24' }]] };
const RT1 = (rows) => ({ r1: { title: 'show ip route · R1', cols: ['', 'Netz', 'via'], rows } });
export const staticRouting = {
  id: 'static', title: 'Statisches Routing', min: 14, level: 'Mittel',
  lede: 'Ein Router kennt nur seine eigenen Netze. Für alles andere musst du ihm den Weg sagen.',
  jit: { day: 'Day 11', title: 'Routing Fundamentals', url: JIT },
  metrics: [['ZIEL', '▷'], ['ROUTE', '→'], ['ERGEBNIS', '◎']],
  objectives: [['Connected Routes kommen von allein', 0], ['Unbekanntes Ziel → verworfen', 1], ['ip route mit Next Hop', 2], ['Der Rückweg braucht auch eine Route', 3], ['Default Route 0.0.0.0/0', 4]],
  scene: srNet,
  steps: [
    { title: 'Was R1 von selbst weiß', tag: 'PROBLEM', hi: ['r1'], tables: RT1([['C', '192.168.1.0/24', 'eth0'], ['C', '10.0.12.0/30', 'eth1']]), m: { ZIEL: '–', ROUTE: 'nur connected', ERGEBNIS: '–' },
      text: [`Sobald ein Interface eine IP hat und <code>up/up</code> ist (Status und Protokoll), kennt der Router das Netz dahinter: eine <b>Connected Route</b> ${en('connected route')}, Kürzel <b>C</b>.`,
        'R1 kennt also <code>192.168.1.0/24</code> und <code>10.0.12.0/30</code>. Von <code>192.168.2.0/24</code> hinter R2 weiß er nichts.'],
      tip: 'Zu jeder C-Route gibt es eine L-Route (local, /32) für die eigene Interface-IP.' },
    { title: 'Kein Eintrag, kein Weg', tag: 'TECHNIK', hi: ['r1'], tables: RT1([['C', '192.168.1.0/24', 'eth0'], ['C', '10.0.12.0/30', 'eth1']]), m: { ZIEL: '192.168.2.20', ROUTE: 'keine', ERGEBNIS: 'verworfen' },
      flows: [{ path: ['a', 'r1'], layers: ['data', 'L3'], label: 'an 192.168.2.20', drop: true }],
      notes: [{ at: 'r1', text: 'kein Eintrag → verwerfen', cls: 'bad', t: 1.0 }],
      text: ['PC A schickt ein Paket an <code>192.168.2.20</code> zu seinem Gateway R1. R1 sucht in der Routing-Tabelle und findet nichts Passendes.',
        'Ergebnis: Das Paket wird <b>verworfen</b>, A bekommt eine ICMP-Meldung „Destination unreachable“.'],
      tip: 'Ein Router leitet nie „auf gut Glück“ weiter. Ohne Route (oder Default Route) ist Schluss.' },
    { title: 'Eine statische Route', tag: 'TECHNIK', hi: ['r1'], tables: RT1([['C', '192.168.1.0/24', 'eth0'], ['C', '10.0.12.0/30', 'eth1'], { c: ['S', '192.168.2.0/24', '10.0.12.2'], hi: true }]), m: { ZIEL: '192.168.2.20', ROUTE: 'S via 10.0.12.2', ERGEBNIS: 'weiter zu R2' },
      flows: [{ path: ['a', 'r1', 'r2', 'b'], layers: ['data', 'L3', 'L2'], label: 'an .2.20', hop: 1.0 }],
      text: [`Du trägst den Weg von Hand ein, eine <b>statische Route</b> ${en('static route')}: Netz, Maske, nächster Router ${en('next hop')}.`,
        '<code>R1# set route 192.168.2.0/24 via 10.0.12.2</code>. Jetzt erscheint sie als <b>S</b> in der Tabelle, und das Paket erreicht PC B.'],
      tip: 'Auf Ethernet immer die Next-Hop-IP angeben (oder Interface + Next Hop). Nur das Ausgangsinterface führt dort zu ARP für jedes Ziel und hängt von Proxy-ARP ab.' },
    { title: 'Und zurück?', tag: 'TECHNIK', hi: ['r2'], tables: { r2: { title: 'show ip route · R2', cols: ['', 'Netz', 'via'], rows: [['C', '192.168.2.0/24', 'eth0'], ['C', '10.0.12.0/30', 'eth1'], { c: ['S', '192.168.1.0/24', '10.0.12.1'], hi: true }] } }, m: { ZIEL: '192.168.1.10', ROUTE: 'S via 10.0.12.1', ERGEBNIS: 'Antwort kommt an' },
      flows: [{ path: ['b', 'r2', 'r1', 'a'], kind: 'reply', label: 'Echo Reply', hop: 1.0 }],
      text: ['Der Ping kommt bei B an, aber die <b>Antwort</b> muss zurück nach <code>192.168.1.0/24</code>. Das kennt R2 auch nicht von selbst.',
        'Also auf R2: <code>set route 192.168.1.0/24 via 10.0.12.1</code>. Erst jetzt klappt der Ping. Routing muss immer <b>in beide Richtungen</b> stimmen.'],
      tip: 'Häufigster Laborfehler: Hinweg konfiguriert, Rückweg vergessen.' },
    { title: 'Die Default Route', tag: 'MERKE', hi: ['r2'], m: { ZIEL: 'alles andere', ROUTE: '0.0.0.0/0', ERGEBNIS: 'Gateway of last resort' },
      text: [`Für „alle anderen Ziele“ gibt es die <b>Default Route</b> ${en('default route')}: <code>set route default via 10.0.12.1</code> (Ziel <code>0.0.0.0/0</code>). Sie passt auf jede Adresse, aber mit der kürzesten Maske.`,
        `Der Router wählt immer die Route mit dem <b>längsten passenden Präfix</b> ${en('longest prefix match')}. Die Default Route greift nur, wenn nichts Genaueres passt.`],
      tip: 'Administrative Distanz in dieser Router-CLI: connected 0, static 1, OSPF 110. Kleiner gewinnt bei gleichem Präfix.' },
  ],
  quiz: [
    { q: 'Kürzel für eine statische Route?', a: ['C', 'O', 'L', 'S'], ok: 3, why: 'Die gezeigte Routentabelle kennzeichnet manuell eingetragene statische Routen mit S.' },
    { q: 'Was passt auf <b>jedes</b> Ziel?', a: ['0.0.0.0/0', '255.255.255.255/32', '127.0.0.0/8', '10.0.0.0/8'], ok: 0, why: 'Ein Präfix der Länge null verlangt keine übereinstimmenden Zielbits und passt deshalb auf jede IPv4-Adresse.' },
    { q: 'Standarddistanz einer statischen Route in der gezeigten Router-CLI?', a: ['0', '110', '1', '90'], ok: 2, why: 'Die Router-CLI des Beispiels verwendet ohne ausdrücklich gesetzte Distanz den Standardwert 1 für statische Routen.' },
  ],
  sources: [
    ['UC Berkeley CS168 · Wie ein Router arbeitet (frei online)', 'https://textbook.cs168.io/routing/router.html'],['Jeremy\'s IT Lab · Day 11 Routing Fundamentals', JIT]],
};

/* ---------------- OSPF ---------------- */
const oNet = { type: 'net', view: { w: 15, h: 10.5, target: [0, 1.2, 0.3] },
  devices: [
    { id: 'r1', kind: 'router', pos: [0, -3.6], label: 'R1', sub: 'RID 1.1.1.1' },
    { id: 'r2', kind: 'router', pos: [-5, 2.6], label: 'R2', sub: 'RID 2.2.2.2' },
    { id: 'r3', kind: 'router', pos: [5, 2.6], label: 'R3', sub: 'RID 3.3.3.3' },
  ],
  links: [['r1', 'r2', { lb: 'Kosten 1', lbAt: 0.62 }], ['r1', 'r3', { lb: 'Kosten 1', lbAt: 0.62 }], ['r2', 'r3', { lb: 'Kosten 10' }]] };
export const ospf = {
  id: 'ospf', title: 'OSPF', min: 16, level: 'Fortgeschritten',
  lede: 'Router, die sich selbst organisieren: Nachbarn finden, Landkarte teilen, kürzesten Weg rechnen.',
  jit: { day: 'Day 26', title: 'OSPF (Part 1)', url: JIT },
  metrics: [['PHASE', '◎'], ['PAKET', '✉'], ['ZIEL', '▷']],
  objectives: [['Dynamisch statt statisch', 0], ['Hellos finden Nachbarn', 1], ['LSAs füllen die LSDB', 2], ['SPF rechnet den besten Weg', 3], ['Kosten und Konfiguration', 4]],
  scene: oNet,
  steps: [
    { title: 'Zu viele statische Routen', tag: 'PROBLEM', hi: ['r1', 'r2', 'r3'], m: { PHASE: '–', PAKET: '–', ZIEL: '–' },
      text: ['Mit 3 Routern geht statisches Routing noch. Mit 300 nicht: Jede Änderung müsstest du überall von Hand nachtragen, und fällt ein Kabel aus, merkt es niemand.',
        `<b>OSPF</b> ${en('Open Shortest Path First')} ist ein dynamisches <b>Link-State</b>-Protokoll: Die Router lernen das Netz selbst und reagieren auf Ausfälle.`],
      tip: 'OSPF ist ein offener Standard (kein Herstellerprotokoll) und in Firmen sehr verbreitet.' },
    { title: 'Hello: wer ist da?', tag: 'TECHNIK', hi: ['r1', 'r2', 'r3'], m: { PHASE: 'Nachbarn', PAKET: 'Hello', ZIEL: '224.0.0.5' },
      flows: [{ path: ['r1', 'r2'], kind: 'arp', label: 'Hello' }, { path: ['r2', 'r3'], kind: 'arp', label: 'Hello' }, { path: ['r3', 'r1'], kind: 'arp', label: 'Hello' }],
      text: [`Jeder Router schickt regelmäßig <b>Hello</b>-Pakete an die Multicast-Adresse <code>224.0.0.5</code>, auf Ethernet- und Punkt-zu-Punkt-Links alle <b>10 Sekunden</b>.`,
        'Passen Werte wie Area, Subnetz und Timer zusammen, werden sie <b>Nachbarn</b>. Kommt 40 Sekunden lang kein Hello (Dead Timer), gilt der Nachbar als weg.'],
      tip: '<code>show ospf neighbors</code> zeigt die Nachbarn. Mit dem DR/BDR (und auf Punkt-zu-Punkt) ist das Ziel FULL; zwischen zwei DROTHERs ist 2-WAY normal.' },
    { title: 'LSAs: die Landkarte teilen', tag: 'TECHNIK', hi: ['r2'], m: { PHASE: 'Austausch', PAKET: 'LSU (mit LSAs)', ZIEL: 'LSDB' },
      flows: [{ path: ['r2', 'r1', 'r3'], kind: 'reply', label: 'LSA von R2', hop: 1.0 }, { path: ['r2', 'r3', 'r1'], kind: 'reply', label: 'LSA von R2', hop: 1.0 }],
      text: [`Jeder Router beschreibt seine Links (Netze, Nachbarn, Kosten) in <b>LSAs</b> ${en('link state advertisements')}. Verpackt in Link-State-Update-Pakete (LSU) werden sie an alle in der Area geflutet.`,
        `Am Ende hat jeder Router dieselbe Datenbank, die <b>LSDB</b> ${en('link state database')}: eine komplette Landkarte des Netzes.`],
      tip: 'Distance-Vector-Protokolle wie RIP kennen nur „Richtung und Entfernung“. OSPF kennt die ganze Karte.' },
    { title: 'SPF: der kürzeste Weg', tag: 'TECHNIK', hi: ['r2', 'r1', 'r3'], links: { 'r2-r3': 'dim' }, m: { PHASE: 'Berechnung', PAKET: '–', ZIEL: 'R2 → R3' },
      flows: [{ path: ['r2', 'r1', 'r3'], layers: ['data', 'L3'], label: 'Kosten 1 + 1 = 2', hop: 1.1 }],
      text: [`Jeder Router rechnet mit dem <b>SPF-Algorithmus</b> ${en('Dijkstra')} von sich aus die günstigsten Wege.`,
        'R2 nach R3: direkt kostet 10 (hier von Hand so eingestellt), über R1 nur 1 + 1 = <b>2</b>. OSPF nimmt den Weg mit den <b>geringsten Kosten</b>, also über R1.'],
      tip: 'Kosten = Referenzbandbreite / Interface-Bandbreite. Mit der verbreiteten Voreinstellung 100 Mbit/s sind 100M, 1G und 10G alle Kosten 1. Darum stellt man sie höher ein; der Simulator dieses Labors rechnet mit 1000 Mbit/s.' },
    { title: 'So schaltest du es ein', tag: 'PRAXIS', hi: ['r1'], m: { PHASE: 'Konfig', PAKET: '–', ZIEL: 'Area 0' },
      text: ['Auf R1:',
        `<pre>R1# set ospf enable
R1# set ospf router-id 1.1.1.1
R1# set ospf network 10.0.12.0/30 area 0
R1# set ospf network 10.0.13.0/30 area 0
R1# set ospf network 192.168.1.0/24 area 0
R1# set ospf passive eth2</pre>`,
        'Jede <code>network</code>-Zeile aktiviert OSPF auf den Interfaces, deren Adresse in diesem Netz liegt. <b>passive</b> bewirbt das LAN an eth2, schickt dort aber keine Hellos. In der Routing-Tabelle erscheinen gelernte OSPF-Routen mit <b>O</b>.'],
      tip: 'Mit einer höheren Referenzbandbreite (z. B. <code>set ospf reference-bandwidth 100000</code>) unterscheidet OSPF auch 1G und 10G.' },
  ],
  quiz: [
    { q: 'Ziel der OSPF-Hellos auf Ethernet?', a: ['224.0.0.9', '255.255.255.255', '224.0.0.5', '224.0.0.10'], ok: 2, why: 'Die Multicast-Gruppe 224.0.0.5 erreicht alle OSPFv2-Router auf dem lokalen Ethernet-Link.' },
    { q: 'Welche Metrik vergleicht OSPF für Wege innerhalb einer Area?', a: ['Pfadkosten', 'Hopzahl', 'Paketgröße', 'Portnummer'], ok: 0, why: 'OSPF addiert die Kosten der durchlaufenen Links und bevorzugt die geringste Summe.' },
    { q: 'Wie heißt die OSPF-Datenbank?', a: ['RIB', 'CAM', 'FIB', 'LSDB'], ok: 3, why: 'Die Link State Database enthält die Link-State-Ankündigungen, aus denen OSPF den kürzesten Pfad berechnet.' },
  ],
  sources: [
    ['UC Berkeley CS168 · Link-State-Routing (frei online)', 'https://textbook.cs168.io/routing/link-state.html'],['Jeremy\'s IT Lab · Day 26 OSPF (Part 1)', JIT]],
};

/* ---------------- DHCP ---------------- */
const dNet = { type: 'net', view: { w: 15, h: 8.5, target: [0, 1.0, 0.2] },
  devices: [{ id: 'pc', kind: 'pc', pos: [-5.5, 0.6], label: 'Neuer PC', sub: '0.0.0.0' }, { id: 'sw', kind: 'switch', pos: [0, 0], label: 'SW1', ports: 2 }, { id: 'r', kind: 'router', pos: [5.5, -0.6], label: 'R1 (DHCP)', sub: 'Pool 192.168.1.0/24' },
    { id: 'srv', kind: 'server', pos: [5.5, 4.2], label: 'DHCP-Server', sub: '10.0.0.50' }],
  links: [['pc', 'sw'], ['sw', 'r'], ['r', 'srv']] };
const dBase = ['pc', 'sw', 'r'];
export const dhcp = {
  id: 'dhcp', title: 'DHCP', min: 13, level: 'Mittel',
  lede: 'Ein neuer PC hat keine Adresse und kennt niemanden. Vier Nachrichten später ist er im Netz: DORA.',
  jit: { day: 'Day 39', title: 'DHCP', url: JIT },
  metrics: [['NACHRICHT', '✉'], ['ZIEL-IP', '▷'], ['PC-IP', '@']],
  objectives: [['Discover: Broadcast ohne eigene IP', 0], ['Offer: ein Angebot', 1], ['Request und Ack', 2], ['Was ein Lease enthält', 3], ['DHCP Relay über Router hinweg', 4]],
  scene: dNet,
  steps: [
    { title: 'Discover', tag: 'PROBLEM', show: dBase, hi: ['pc'], m: { NACHRICHT: 'DHCPDISCOVER', 'ZIEL-IP': '255.255.255.255', 'PC-IP': '0.0.0.0' },
      flows: [{ path: ['pc', 'sw', 'r'], kind: 'bcast', label: 'Discover' }],
      text: [`Der PC startet ohne IP-Adresse. Er schickt ein <b>DHCP Discover</b> als Broadcast: Quelle <code>0.0.0.0</code>, Ziel <code>255.255.255.255</code>, UDP-Port 67.`,
        `„Gibt es hier einen DHCP-Server?“ DHCP heißt ${en('Dynamic Host Configuration Protocol')}.`],
      tip: 'Merkwort für die vier Schritte: D-O-R-A.' },
    { title: 'Offer', tag: 'TECHNIK', show: dBase, hi: ['r'], m: { NACHRICHT: 'DHCPOFFER', 'ZIEL-IP': 'Broadcast oder Unicast', 'PC-IP': '0.0.0.0 (Angebot: .10)' },
      flows: [{ path: ['r', 'sw', 'pc'], kind: 'reply', label: 'Offer: 192.168.1.10' }],
      text: ['Der Server sucht eine freie Adresse aus seinem <b>Pool</b> und schickt ein <b>Offer</b>: „Nimm 192.168.1.10.“',
        'Je nach Client kommt das Offer als Broadcast oder als Unicast. Antworten mehrere Server, nimmt der PC meist das erste Angebot.'],
      tip: 'Server antworten auf UDP-Port 68 des Clients.' },
    { title: 'Request und Ack', tag: 'TECHNIK', show: dBase, hi: ['pc', 'r'], m: { NACHRICHT: 'REQUEST → ACK', 'ZIEL-IP': '255.255.255.255', 'PC-IP': '0.0.0.0 bis zum Ack' },
      flows: [{ path: ['pc', 'sw', 'r'], kind: 'bcast', label: 'Request' }, { path: ['r', 'sw', 'pc'], kind: 'reply', label: 'Ack', at: 2.4 }],
      text: ['Der PC antwortet mit einem <b>Request</b>. Beim ersten Bezug geht er als Broadcast, so erfahren auch andere Server, dass ihr Angebot abgelehnt ist. (Eine spätere Verlängerung geht als Unicast direkt an den Server.)',
        'Der Server bestätigt mit einem <b>Ack</b>. Erst jetzt benutzt der PC die Adresse.'],
      tip: 'Discover und der erste Request sind Broadcasts. Darum braucht DHCP über Router hinweg einen Relay.' },
    { title: 'Was der PC bekommt', tag: 'MERKE', show: dBase, hi: ['pc'], subs: { pc: '192.168.1.10' }, m: { NACHRICHT: '–', 'ZIEL-IP': '–', 'PC-IP': '192.168.1.10/24' },
      tables: { pc: { title: 'ipconfig /all · PC', cols: ['Wert', ''], rows: [['IP-Adresse', '192.168.1.10'], ['Maske', '255.255.255.0'], ['Gateway', '192.168.1.1'], ['DNS', '8.8.8.8'], ['Lease', '1 Tag']] } },
      text: [`Mit der Adresse kommen Maske, Standard-Gateway und DNS-Server. Alles gilt nur für eine bestimmte Zeit, den <b>Lease</b> ${en('lease')}.`,
        'Vor Ablauf verlängert der PC den Lease. Mit <code>ipconfig /release</code> und <code>/renew</code> erzwingst du einen neuen Ablauf.'],
      tip: 'Auf dem Router als DHCP-Server: <code>set dhcp pool LAN network 192.168.1.0/24 gateway 192.168.1.1 dns 8.8.8.8</code>.' },
    { title: 'DHCP über Router: Relay', tag: 'PRAXIS', hi: ['r', 'srv'], subs: { r: 'Relay · 192.168.1.1' }, m: { NACHRICHT: 'Relay', 'ZIEL-IP': '10.0.0.50', 'PC-IP': '–' },
      flows: [{ path: ['pc', 'sw', 'r'], kind: 'bcast', label: 'Discover (Broadcast)', hop: 0.9 }, { path: ['r', 'srv'], kind: 'frame', label: 'Unicast an 10.0.0.50', at: 1.9, hop: 1.0 }, { path: ['srv', 'r', 'sw', 'pc'], kind: 'reply', label: 'Offer', at: 3.1, hop: 0.9 }],
      text: ['Steht der DHCP-Server in einem anderen Netz, stoppt der Router den Broadcast. Auf dem Router-Interface zum PC trägst du darum den Server ein:',
        `<pre>R1# set interface eth0 dhcp-relay 10.0.0.50</pre>`,
        'Der Router leitet die DHCP-Broadcasts dann als Unicast an den Server weiter und trägt dabei seine eigene Adresse ein (<code>192.168.1.1</code>, Feld <b>giaddr</b>). Daran erkennt der Server den passenden Pool. Seine Antwort geht an den Router, und der reicht sie an den PC weiter. Request und Ack laufen genauso.'],
      tip: 'Adressen, die DHCP nicht vergeben soll, nimmt man aus dem Pool aus, z. B. <code>set dhcp pool LAN exclude 192.168.1.1-192.168.1.9</code>.' },
  ],
  quiz: [
    { q: 'Was ist die <b>dritte</b> DHCP-Nachricht?', a: ['Discover', 'Request', 'Offer', 'Ack'], ok: 1, why: 'Mit dem Request wählt der Client nach Discover und Offer das gewünschte Angebot aus.' },
    { q: 'Quell-IP des Discover?', a: ['255.255.255.255', '192.168.1.1', '127.0.0.1', '0.0.0.0'], ok: 3, why: 'Beim ersten Discover besitzt der Client noch keine zugewiesene IPv4-Adresse.' },
    { q: 'Was braucht DHCP über Router hinweg?', a: ['einen Relay-Agenten', 'einen Trunk-Port', 'einen NAT-Eintrag', 'einen DNS-Server'], ok: 0, why: 'Der Relay-Agent auf dem Router leitet die lokale DHCP-Anfrage als Unicast an einen Server in einem anderen Netz weiter.' },
  ],
  sources: [
    ['UC Berkeley CS168 · DHCP (frei online)', 'https://textbook.cs168.io/end-to-end/dhcp.html'],['Jeremy\'s IT Lab · Day 39 DHCP', JIT]],
};

/* ---------------- DNS ---------------- */
const dnsNet = { type: 'net', view: { w: 16, h: 9.5, target: [0, 1.1, 0.4] },
  devices: [
    { id: 'pc', kind: 'pc', pos: [-6, 0.6], label: 'PC', sub: '192.168.1.10' },
    { id: 'sw', kind: 'switch', pos: [-1, 0], label: 'SW1', ports: 3 },
    { id: 'dns', kind: 'server', pos: [4.5, -4], label: 'DNS-Server', sub: '192.168.1.53' },
    { id: 'web', kind: 'server', pos: [5.5, 3.8], label: 'shop.example', sub: '192.168.1.80' },
  ],
  links: [['pc', 'sw'], ['sw', 'dns'], ['sw', 'web']] };
export const dns = {
  id: 'dns', title: 'DNS', min: 11, level: 'Einsteiger',
  lede: 'Menschen merken sich Namen, Router brauchen Zahlen. DNS übersetzt dazwischen.',
  jit: { day: 'Day 38', title: 'DNS', url: JIT },
  metrics: [['FRAGE', '?'], ['ANTWORT', '!'], ['PORT', '#']],
  objectives: [['Namen in IP-Adressen auflösen', 0], ['Anfrage über UDP 53', 1], ['Erst DNS, dann die Verbindung', 2], ['Record-Typen A, AAAA, CNAME', 3], ['Cache und nslookup', 4]],
  scene: dnsNet,
  steps: [
    { title: 'Ein Name ist keine Adresse', tag: 'PROBLEM', hi: ['pc'], notes: [{ at: 'pc', text: 'https://shop.example', dy: -52 }], m: { FRAGE: 'shop.example', ANTWORT: '?', PORT: '–' },
      text: ['Du tippst <code>shop.example</code>. Aber IP-Pakete brauchen eine Ziel-<b>IP</b>, keinen Namen.',
        `Das <b>Domain Name System</b> ${en('DNS')} ist ein weltweites, verteiltes Telefonbuch: Name rein, IP-Adresse raus.`],
      tip: 'Welchen DNS-Server der PC fragt, hat er meist per DHCP bekommen.' },
    { title: 'Die Anfrage', tag: 'TECHNIK', hi: ['pc', 'dns'], m: { FRAGE: 'A shop.example?', ANTWORT: '…', PORT: 'UDP 53' },
      flows: [{ path: ['pc', 'sw', 'dns'], kind: 'arp', label: 'A? shop.example' }, { path: ['dns', 'sw', 'pc'], kind: 'reply', label: '192.168.1.80', at: 2.4 }],
      text: ['Der PC schickt eine DNS-Anfrage an seinen DNS-Server, meist über <b>UDP Port 53</b>: „Welche IPv4-Adresse hat shop.example?“',
        'Hier ist der DNS-Server für die Lab-Zone <code>example</code> selbst zuständig (autoritativ) und antwortet direkt: <code>192.168.1.80</code>. Im Internet fragt ein Resolver bei Bedarf weiter: Root-Server → TLD-Server → zuständiger Server.'],
      tip: 'Große Antworten und Zonen-Transfers zwischen DNS-Servern laufen über TCP 53.' },
    { title: 'Jetzt erst die Verbindung', tag: 'TECHNIK', hi: ['web'], m: { FRAGE: '–', ANTWORT: '192.168.1.80', PORT: 'TCP 443' },
      flows: [{ path: ['pc', 'sw', 'web'], layers: ['data', 'L4', 'L3', 'L2'], label: 'HTTPS an .80' }],
      text: ['Mit der IP-Adresse baut der Browser die eigentliche Verbindung zum Webserver auf: TCP-Handschlag, dann HTTPS auf Port 443.',
        'DNS ist also nur der erste Schritt vor fast jeder Verbindung.'],
      tip: '„Das Internet geht nicht“ heißt oft: DNS geht nicht. Test: Ping auf eine IP klappt, auf einen Namen nicht.' },
    { title: 'Record-Typen', tag: 'MERKE', hi: ['dns'], tables: { dns: { title: 'Zone · example', cols: ['Name', 'Typ', 'Wert'], rows: [['shop', 'A', '192.168.1.80'], ['shop', 'AAAA', '2001:db8::80'], ['www', 'CNAME', 'shop.example.'], ['@', 'MX', '10 mail.example.']] } }, m: { FRAGE: '–', ANTWORT: '–', PORT: '–' },
      text: ['<b>A</b> = IPv4-Adresse · <b>AAAA</b> = IPv6-Adresse · <b>CNAME</b> = Alias auf einen anderen Namen · <b>MX</b> = Mailserver der Domain.',
        'Jeder Eintrag hat eine <b>TTL</b>: so lange dürfen andere die Antwort zwischenspeichern.'],
      tip: 'Achtung: diese TTL ist eine Zeit in Sekunden, nicht die TTL aus dem IP-Header.' },
    { title: 'Cache und Werkzeuge', tag: 'PRAXIS', hi: ['pc'], m: { FRAGE: 'nslookup', ANTWORT: 'direkt vom DNS-Server', PORT: 'UDP 53' },
      text: ['PCs speichern Antworten im <b>DNS-Cache</b>: <code>ipconfig /displaydns</code> zeigt ihn, <code>ipconfig /flushdns</code> leert ihn.',
        '<code>nslookup shop.example</code> fragt direkt einen DNS-Server (nicht den PC-Cache). Auch ein Router kann Namen auflösen, wenn du ihm einen DNS-Server einträgst.'],
      tip: 'Manche Geräte-CLIs halten einen Tippfehler für einen Hostnamen und fragen DNS. Ohne erreichbaren Server wartest du dann lange.' },
  ],
  quiz: [
    { q: 'Record-Typ für eine <b>IPv6</b>-Adresse?', a: ['A', 'MX', 'CNAME', 'AAAA'], ok: 3, why: 'Ein AAAA-Record ordnet einem Namen eine 128 Bit lange IPv6-Adresse zu.' },
    { q: 'Port einer normalen DNS-Anfrage?', a: ['UDP 53', 'TCP 80', 'UDP 67', 'TCP 22'], ok: 0, why: 'Ein Client schickt eine gewöhnliche DNS-Anfrage typischerweise per UDP an Port 53 des Resolvers.' },
    { q: 'Was ist ein CNAME?', a: ['ein Mailserver', 'ein Alias-Name', 'eine IPv4', 'ein Zeitstempel'], ok: 1, why: 'Ein CNAME verweist von einem Alias auf den kanonischen DNS-Namen.' },
  ],
  sources: [
    ['UC Berkeley CS168 · DNS (frei online)', 'https://textbook.cs168.io/applications/dns.html'],['Jeremy\'s IT Lab · Day 38 DNS', JIT]],
};

/* ---------------- NAT / PAT ---------------- */
const nNet = { type: 'net', view: { w: 21, h: 10, target: [1, 1.1, 0.4] },
  devices: [
    { id: 'a', kind: 'pc', pos: [-8.8, -3.6], label: 'PC A', sub: '192.168.1.10' },
    { id: 'b', kind: 'pc', pos: [-8.8, 4.4], label: 'PC B', sub: '192.168.1.11' },
    { id: 'sw', kind: 'switch', pos: [-4.4, 0.4], label: 'SW1', ports: 3 },
    { id: 'r', kind: 'router', pos: [0.6, 0.4], label: 'R1 (NAT)', sub: 'außen 203.0.113.5' },
    { id: 'net', kind: 'cloud', pos: [5.2, -1.8], label: 'Internet' },
    { id: 'srv', kind: 'server', pos: [8.6, 3], label: 'Webserver', sub: '198.51.100.80' },
  ],
  links: [['a', 'sw'], ['b', 'sw'], ['sw', 'r', { lb: 'inside' }], ['r', 'net', { lb: 'outside', kind: 'fiber' }], ['net', 'srv', { kind: 'fiber' }]] };
const nZones = [{ ids: ['a', 'b', 'sw'], color: '#93c0ef', label: 'inside (privat)', pad: 1.9 }, { ids: ['net', 'srv'], color: '#f6b98a', label: 'outside (öffentlich)', pad: 1.9 }];
const NT = (rows) => ({ r: { title: 'PAT-Zuordnung (vereinfacht)', cols: ['Inside local', 'Inside global'], rows } });
export const nat = {
  id: 'nat', title: 'NAT & PAT', min: 15, level: 'Mittel',
  lede: 'Private Adressen dürfen nicht ins Internet. Der Router tauscht sie an der Grenze aus und merkt sich jeden Tausch.',
  jit: { day: 'Day 44', title: 'NAT (Part 1)', url: JIT },
  metrics: [['QUELLE', '◁'], ['ZIEL', '▷'], ['ABSCHNITT', '◎']],
  objectives: [['Private IPs werden im Internet nicht geroutet', 0], ['Der Router tauscht die Quell-IP', 1], ['Die Antwort wird zurückübersetzt', 2], ['PAT: viele PCs, eine IP, viele Ports', 3], ['Konfiguration mit masquerade', 4]],
  scene: nNet,
  steps: [
    { title: 'Private Adressen bleiben drin', tag: 'PROBLEM', hi: ['a', 'r'], zones: nZones, m: { QUELLE: '192.168.1.10:50000', ZIEL: '198.51.100.80:443', ABSCHNITT: 'inside' },
      flows: [{ path: ['a', 'sw', 'r', 'net'], layers: ['data', 'L3'], label: 'von 192.168.1.10', drop: true, hop: 0.9 }],
      text: ['PC A will zum Webserver. Seine Adresse <code>192.168.1.10</code> ist aber <b>privat</b> (RFC 1918). Internet-Router verwerfen solche Pakete oder können nicht zurück antworten.',
        `Lösung: <b>NAT</b> ${en('Network Address Translation')}. Der Router an der Grenze ersetzt die private Quelladresse durch seine öffentliche.`],
      tip: 'Ohne NAT bräuchte jedes Gerät eine weltweit eindeutige IPv4. Davon gibt es zu wenige.' },
    { title: 'Der Tausch am Router', tag: 'TECHNIK', hi: ['r'], zones: nZones, tables: NT([{ c: ['192.168.1.10:50000', '203.0.113.5:50000'], at: 1.9, hi: true }]), m: { QUELLE: '192.168.1.10:50000 → 203.0.113.5:50000', ZIEL: '198.51.100.80:443', ABSCHNITT: 'inside → outside' },
      flows: [{ path: ['a', 'sw', 'r', 'net', 'srv'], layers: ['data', 'L3'], labels: ['von .1.10', 'von .1.10', 'von 203.0.113.5', 'von 203.0.113.5'], hop: 0.95 }],
      text: [`Beim Verlassen über das <b>outside</b>-Interface tauscht R1 die Quell-IP: aus der <b>Inside local</b> ${en('inside local')} <code>192.168.1.10</code> wird die <b>Inside global</b> ${en('inside global')} <code>203.0.113.5</code>.`,
        'Den Tausch trägt er in seine NAT-Tabelle ein.'],
      tip: 'Inside local = private Adresse innen. Inside global = öffentliche Adresse, wie sie außen erscheint.' },
    { title: 'Die Antwort kommt zurück', tag: 'TECHNIK', hi: ['r', 'a'], zones: nZones, tables: NT([{ c: ['192.168.1.10:50000', '203.0.113.5:50000'], hi: true }]), m: { QUELLE: '198.51.100.80:443', ZIEL: '203.0.113.5 → .1.10:50000', ABSCHNITT: 'zurück' },
      flows: [{ path: ['srv', 'net', 'r', 'sw', 'a'], kind: 'reply', labels: ['an 203.0.113.5:50000', 'an 203.0.113.5:50000', 'an 192.168.1.10:50000', 'an 192.168.1.10:50000'], hop: 0.95 }],
      text: ['Der Webserver antwortet an <code>203.0.113.5</code>. R1 schaut in seine Tabelle, ersetzt die Ziel-IP wieder durch <code>192.168.1.10</code> und liefert an PC A.',
        'PC A merkt von alledem nichts.'],
      tip: 'Ohne passenden Eintrag weiß der Router nicht, an wen innen er zurückübersetzen soll. NAT ist trotzdem keine Firewall: Sicherheit kommt von Regeln, nicht von der Übersetzung.' },
    { title: 'PAT: viele PCs, eine IP', tag: 'TECHNIK', hi: ['a', 'b', 'r'], zones: nZones, tables: NT([['192.168.1.10:50000', '203.0.113.5:50000'], { c: ['192.168.1.11:50000', '203.0.113.5:50001'], at: 1.9, hi: true }]), m: { QUELLE: '.11:50000 → .5:50001', ZIEL: '198.51.100.80:443', ABSCHNITT: 'outside' },
      flows: [{ path: ['b', 'sw', 'r', 'net', 'srv'], layers: ['data', 'L3'], labels: ['.11:50000', '.11:50000', '.5:50001', '.5:50001'], hop: 0.95 }],
      text: [`Auch PC B surft, zufällig mit demselben Quellport. Beide teilen sich <b>eine</b> öffentliche IP. Unterschieden werden sie über den <b>Port</b>: <b>PAT</b> ${en('Port Address Translation')}.`,
        'Ist ein Port schon belegt, nimmt R1 einen anderen (50001). So passen tausende Verbindungen hinter eine IPv4-Adresse.'],
      tip: 'Dein Router zu Hause macht genau das: PAT mit der einen IP vom Provider.' },
    { title: 'Konfiguration', tag: 'PRAXIS', hi: ['r'], zones: nZones, m: { QUELLE: '–', ZIEL: '–', ABSCHNITT: 'Konfig' },
      text: ['Auf R1:',
        `<pre>R1# set nat inside eth0
R1# set nat outside eth1
R1# set nat source 192.168.1.0/24 masquerade
R1# set nat enable</pre>`,
        'Die Quellangabe wählt aus, <i>wer</i> übersetzt wird. <b>masquerade</b> heißt: alle teilen sich die Adresse von eth1, unterschieden über Ports. Das ist PAT. Prüfen: <code>show nat translations</code>.'],
      tip: 'Statisches NAT (1:1, z. B. für einen Webserver innen): <code>set nat static 192.168.1.80 203.0.113.6</code>' },
  ],
  quiz: [
    { q: 'Wie heißt die private Adresse eines PCs innen?', a: ['Outside local', 'Inside global', 'Outside global', 'Inside local'], ok: 3, why: 'Inside local bezeichnet die Adresse, unter der der interne Host im eigenen Netz erscheint.' },
    { q: 'Was macht aus NAT ein <b>PAT</b>?', a: ['Ports unterscheiden', 'Adressen tauschen', 'Pakete filtern', 'Hosts verstecken'], ok: 0, why: 'PAT lässt viele interne Verbindungen eine öffentliche Adresse teilen und unterscheidet sie über die Portnummern.' },
    { q: 'Ein Webserver innen soll von außen immer unter derselben Adresse erreichbar sein. Was passt?', a: ['dynamisches PAT', 'ein DHCP-Relay', 'statisches NAT', 'ein DNS-Cache'], ok: 2, why: 'Statisches NAT ordnet einer inneren Adresse fest eine äußere zu, darum klappen auch Verbindungen, die von außen beginnen.' },
  ],
  sources: [
    ['UC Berkeley CS168 · NAT (frei online)', 'https://textbook.cs168.io/end-to-end/nat.html'],['Jeremy\'s IT Lab · Day 44 NAT (Part 1)', JIT]],
};

/* ---------------- ACLs ---------------- */
const aNet = { type: 'net', view: { w: 17, h: 9.5, target: [0, 1.1, 0.4] },
  devices: [
    { id: 'a', kind: 'pc', pos: [-7, -3.2], label: 'Admin', sub: '192.168.1.10' },
    { id: 'b', kind: 'pc', pos: [-7, 4.6], label: 'Gast', sub: '192.168.1.99' },
    { id: 'sw', kind: 'switch', pos: [-2.6, 0.4], label: 'SW1', ports: 3 },
    { id: 'r', kind: 'router', pos: [2, 0.4], label: 'R1', sub: 'SERVER out eth1' },
    { id: 'srv', kind: 'server', pos: [6.6, 0.4], label: 'Server-LAN', sub: '10.0.0.0/24' },
  ],
  links: [['a', 'sw'], ['b', 'sw'], ['sw', 'r'], ['r', 'srv', { lb: 'eth1' }]] };
const ACL = (hi) => ({ r: { title: 'show acl · SERVER', cols: ['#', 'Regel'], rows: [{ c: ['1', 'permit 192.168.1.10/32'], hi: hi === 0 }, { c: ['2', 'deny 192.168.1.0/24'], hi: hi === 1 }, { c: ['3', 'permit any'], hi: hi === 2 }, { c: ['–', 'deny any (implizit)'], hi: hi === 3 }] } });
export const acl = {
  id: 'acl', title: 'ACLs', min: 15, level: 'Mittel',
  lede: 'Eine Liste von Regeln am Router-Interface entscheidet: durchlassen oder verwerfen. Von oben nach unten, erster Treffer gewinnt.',
  jit: { day: 'Day 34', title: 'Standard ACLs', url: JIT },
  metrics: [['QUELLE', '◁'], ['TREFFER', '→'], ['AKTION', '⚙']],
  objectives: [['Regeln von oben nach unten', 0], ['Erster Treffer gewinnt', 1], ['Implicit deny am Ende', 2], ['Bereiche mit Präfixen angeben', 3], ['Einfache vs. erweiterte ACL und Platzierung', 4]],
  scene: aNet,
  steps: [
    { title: 'Nicht jeder darf zum Server', tag: 'PROBLEM', hi: ['r'], tables: ACL(-1), m: { QUELLE: '–', TREFFER: '–', AKTION: '–' },
      text: [`Der Admin soll aufs Server-LAN, der Gast nicht. Eine <b>Access Control List</b> ${en('ACL')} am Router filtert Pakete nach Regeln (ACEs).`,
        'Die ACL wird an ein Interface gehängt, für eine Richtung: <code>in</code> (beim Hereinkommen) oder <code>out</code> (beim Verlassen).'],
      tip: 'Pro Interface, Richtung und Protokoll (IPv4, IPv6) hängt meist genau eine ACL.' },
    { title: 'Erster Treffer gewinnt', tag: 'TECHNIK', hi: ['a', 'r'], tables: ACL(0), m: { QUELLE: '192.168.1.10', TREFFER: 'Regel 1', AKTION: 'permit' },
      flows: [{ path: ['a', 'sw', 'r', 'srv'], layers: ['data', 'L3'], label: 'von .10', hop: 1.0 }],
      text: ['Ein Paket vom Admin (<code>.10</code>) kommt an. R1 prüft die Regeln <b>von oben nach unten</b>. Regel 1 passt: <b>permit</b>.',
        'Sobald eine Regel passt, hört der Router auf zu suchen. Die Reihenfolge ist also entscheidend.'],
      tip: 'Darum gehören genaue Regeln nach oben, allgemeine nach unten.' },
    { title: 'Deny und das unsichtbare Ende', tag: 'TECHNIK', hi: ['b', 'r'], tables: ACL(1), m: { QUELLE: '192.168.1.99', TREFFER: 'Regel 2', AKTION: 'deny' },
      flows: [{ path: ['b', 'sw', 'r'], layers: ['data', 'L3'], label: 'von .99', drop: true, hop: 1.0 }],
      text: ['Der Gast (<code>.99</code>) passt nicht zu Regel 1, aber zu Regel 2 (ganzes 192.168.1.0/24): <b>deny</b>, verworfen.',
        `Am Ende jeder ACL steht unsichtbar ein <b>deny any</b> ${en('implicit deny')}. Du schreibst es nicht selbst; manche Geräte zeigen es wie hier in der Liste an. Ohne <code>permit any</code> in Regel 3 würde alles andere ebenfalls blockiert.`],
      tip: 'Eine ACL nur mit deny-Regeln blockiert alles. Klassischer Prüfungsfehler.' },
    { title: 'Bereiche mit Präfixen', tag: 'TECHNIK', hi: ['r'], tables: ACL(1), m: { QUELLE: '192.168.1.0/24', TREFFER: 'erste 24 Bit', AKTION: 'Bereich' },
      text: [`Eine Regel gilt für einen Adressbereich, angegeben als <b>Präfix</b> ${en('CIDR prefix')}: Die Zahl nach dem Schrägstrich sagt, wie viele Bits von vorn übereinstimmen müssen.`,
        '<code>192.168.1.0/24</code> passt auf ein ganzes /24. <code>/32</code> passt auf genau eine Adresse. <code>0.0.0.0/0</code> passt auf alles (Kurzform <code>any</code>).'],
      tip: 'Manche Geräte schreiben Bereiche stattdessen als <b>Wildcard-Maske</b>: die umgedrehte Subnetzmaske, z. B. 0.0.0.255 für ein /24. Gemeint ist dasselbe.' },
    { title: 'Standard, Extended und wohin damit', tag: 'MERKE', hi: ['r'], tables: ACL(-1), m: { QUELLE: '–', TREFFER: '–', AKTION: '–' },
      text: ['<b>Einfache ACL</b> (Standard-ACL): prüft nur die <b>Quell-IP</b>. Platzieren: möglichst <b>nah am Ziel</b>, damit sie nicht zu viel blockiert.',
        '<b>Erweiterte ACL</b> (Extended-ACL): prüft Protokoll, Quelle, Ziel und Ports. Platzieren: möglichst <b>nah an der Quelle</b>.',
        `<pre>R1# set acl SERVER permit ip 192.168.1.10/32 any
R1# set acl SERVER deny ip 192.168.1.0/24 any
R1# set acl SERVER permit ip any any
R1# set interface eth1 acl-out SERVER</pre>`],
      tip: 'Gib ACLs sprechende Namen wie <code>SERVER</code> statt Nummern. Das hilft beim späteren Bearbeiten.' },
  ],
  quiz: [
    { q: 'Was steht unsichtbar am Ende jeder ACL?', a: ['permit any', 'deny any', 'log all', 'remark end'], ok: 1, why: 'Ohne passenden expliziten Eintrag greift am Ende der ACL das implizite Verwerfen.' },
    { q: 'Welches Präfix passt auf <b>genau eine</b> Adresse?', a: ['/0', '/24', '/32', '/31'], ok: 2, why: 'Bei /32 müssen alle 32 Bit übereinstimmen; /0 passt auf alles.' },
    { q: 'Wo platziert man eine <b>Standard</b>-ACL?', a: ['nahe dem Ziel', 'nahe der Quelle', 'auf jedem Switch', 'am externen Router'], ok: 0, why: 'Eine Standard-ACL prüft nur die Quelle und würde nahe an ihr leicht auch Verkehr zu anderen Zielen sperren.' },
  ],
  sources: [['Jeremy\'s IT Lab · Day 34 Standard ACLs', JIT], ['Jeremy\'s IT Lab · Day 35 Extended ACLs', JIT]],
};

/* ---------------- Port Security ---------------- */
const psNet = { type: 'net', view: { w: 13, h: 8.4, target: [0, 1.0, 0.2] },
  devices: [
    { id: 'sw', kind: 'switch', pos: [2.6, -0.6], label: 'SW1', ports: 2 },
    { id: 'a', kind: 'pc', pos: [-3.6, 0.8], label: 'Büro-PC', sub: '00:aa:aa:aa:aa:aa' },
    { id: 'x', kind: 'pc', pos: [-3.6, 0.8], label: 'Fremder Laptop', sub: '00:ee:ee:ee:ee:ee', screen: '#f6cfc7' },
  ],
  links: [['a', 'sw', { pb: 'port1' }], ['x', 'sw', { pb: 'port1' }]] };
export const portSec = {
  id: 'port-sec', title: 'Port Security', min: 12, level: 'Mittel',
  lede: 'Jemand steckt seinen Laptop in die Büro-Dose. Der Switch merkt es an der MAC-Adresse und schaltet den Port ab.',
  jit: { day: 'Day 49', title: 'Port Security', url: JIT },
  metrics: [['PORT', '▣'], ['ERLAUBT', '✓'], ['STATUS', '◎']],
  objectives: [['Offene Dosen sind ein Risiko', 0], ['Erlaubte MAC-Adressen pro Port', 1], ['Verstoß: Port wird gesperrt', 2], ['Mildere Reaktionen: verwerfen mit und ohne Meldung', 3], ['Sticky und Wiederherstellen', 4]],
  scene: psNet,
  steps: [
    { title: 'Jeder kann sich einstecken', tag: 'PROBLEM', show: ['sw', 'a'], hi: ['a'], ports: { sw: [G] }, m: { PORT: 'port1', ERLAUBT: 'alle', STATUS: 'up' },
      flows: [{ path: ['a', 'sw'], kind: 'frame', label: '00aa…' }],
      text: ['An port1 hängt der Büro-PC. Ohne Schutz lernt der Switch jede MAC, die dort auftaucht. Wer Zugang zur Dose hat, ist im Netz.',
        `<b>Port Security</b> ${en('port security')} begrenzt, welche und wie viele MAC-Adressen ein Access-Port lernen darf.`],
      tip: 'Port Security setzt man an Access-Ports ein, also dort, wo Endgeräte stecken.' },
    { title: 'Erlaubt: eine MAC', tag: 'TECHNIK', show: ['sw', 'a'], hi: ['sw'], ports: { sw: [G] }, tables: { sw: { title: 'Port Security · port1 (Zusammenfassung)', cols: ['', ''], rows: [['Maximum', '1'], ['Sticky', '00:aa:aa:aa:aa:aa'], ['Bei Verstoß', 'sperren']] } }, m: { PORT: 'port1', ERLAUBT: '00:aa:aa:aa:aa:aa (sticky)', STATUS: 'up, geschützt' },
      text: ['Typischer Standard nach dem Einschalten von Port Security: maximal <b>1</b> MAC-Adresse. Mit <b>sticky</b> wird die gelernte MAC des Büro-PCs fest in die Konfiguration geschrieben.',
        'Ab jetzt gehört port1 dem Büro-PC, auch wenn er kurz abgesteckt wird. (Ein nur dynamisch gelernter Eintrag kann beim Abstecken verschwinden.)'],
      tip: 'Mehr erlauben, z. B. für PC hinter IP-Telefon: <code>set interface port1 port-security max 2</code>.' },
    { title: 'Der fremde Laptop', tag: 'TECHNIK', show: ['sw', 'x'], hi: ['x'], ports: { sw: [R] }, links: { 'x-sw': 'errdis' }, m: { PORT: 'port1', ERLAUBT: '00:aa:aa:aa:aa:aa', STATUS: 'gesperrt' },
      flows: [{ path: ['x', 'sw'], kind: 'warn', label: '00ee…', drop: true }],
      notes: [{ at: 'sw', text: 'Verstoß! Port → gesperrt', cls: 'bad', t: 1.0 }],
      text: ['Der Büro-PC wird abgesteckt, ein fremder Laptop eingesteckt. Seine MAC <code>00:ee:ee:ee:ee:ee</code> ist nicht erlaubt: ein <b>Verstoß</b> <span class="en">(violation)</span>.',
        `Übliche Standardreaktion: Der Switch <b>sperrt</b> den Port sofort ${en('error-disabled')}. Kein Verkehr mehr, die Port-LED ist aus.`],
      tip: 'Ein Verstoß-Zähler und ein Syslog-Eintrag zeigen, dass etwas passiert ist.' },
    { title: 'Mildere Reaktionen', tag: 'TECHNIK', show: ['sw', 'x'], hi: ['sw'], ports: { sw: ['#e8a33a'] }, m: { PORT: 'port1', ERLAUBT: '00:aa:aa:aa:aa:aa', STATUS: 'up, filtert' },
      flows: [{ path: ['x', 'sw'], kind: 'warn', label: '00ee…', drop: true }],
      text: ['<b>Verwerfen mit Meldung</b> (oft <code>restrict</code> genannt): Frames von fremden MACs werden verworfen, der Port bleibt an, Zähler und Syslog-Meldung steigen.',
        '<b>Still verwerfen</b> (oft <code>protect</code> genannt): Frames werden verworfen, kein Zähler, keine Meldung. <b>Sperren</b> bleibt die strengste Reaktion und der übliche Standard.'],
      tip: 'Merkhilfe von streng nach mild: sperren → verwerfen mit Meldung → still verwerfen.' },
    { title: 'Sticky und Reparatur', tag: 'PRAXIS', show: ['sw', 'a'], hi: ['sw'], ports: { sw: [G] }, m: { PORT: 'port1', ERLAUBT: 'sticky', STATUS: 'up' },
      text: ['Konfiguration:',
        `<pre>SW1# set interface port1 mode access
SW1# set interface port1 port-security enable
SW1# set interface port1 port-security sticky
SW1# set interface port1 port-security violation restrict</pre>`,
        '<b>Sticky</b> schreibt gelernte MACs in die laufende Konfiguration. Einen gesperrten Port holst du zurück, indem du ihn ab- und wieder einschaltest (<code>down</code>, dann <code>up</code>), oder automatisch nach einer eingestellten Wartezeit.'],
      tip: 'Sticky-Adressen erst mit <code>save config</code> dauerhaft speichern.' },
  ],
  quiz: [
    { q: 'Übliche Standardreaktion bei einem Verstoß?', a: ['still verwerfen', 'verwerfen, melden', 'Port sperren', 'nur protokollieren'], ok: 2, why: 'Die meisten Switches sperren den Port bei einem Verstoß, bis ihn jemand wieder freigibt.' },
    { q: 'Standard-Maximum an MACs pro Port?', a: ['1', '2', '5', '0'], ok: 0, why: 'Ohne Änderung erlaubt Port Security in dieser Konfiguration eine sichere MAC-Adresse am Port.' },
    { q: 'Welche Reaktion verwirft <b>ohne</b> Meldung?', a: ['sperren', 'restrict', 'sticky', 'protect'], ok: 3, why: 'Bei protect verwirft der Switch Frames mit unerlaubter Quell-MAC still, ohne Zähler und ohne Meldung.' },
  ],
  sources: [['Jeremy\'s IT Lab · Day 49 Port Security', JIT]],
};

export const MORE = { geraete, kabel, cli, ipv4, vlsm, 'tcp-udp': tcpudp, trunks, roas, stp, static: staticRouting, ospf, dhcp, dns, nat, acl, 'port-sec': portSec };
