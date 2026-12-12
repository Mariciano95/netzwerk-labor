/* =========================================================================
   Netzwerk Labor · Ladezeit-Labor
   Was passiert zwischen Klick und Seite? Ein Zeitmodell für DNS, TCP, TLS,
   HTTP, Serverzeit und eine Antwort in Segmenten, mit optionalem Verlust.
   Reines Rechenmodell (keine echten Pakete), SVG-Sequenzdiagramm, Empfangsfach.
   ========================================================================= */

export const MSS = 1460;          // Nutzdaten pro Segment (Ethernet-MTU 1500 − 40 Byte Header)
export const INIT_CWND = 10;      // Anfangs-Staufenster in Segmenten (RFC 6928)
export const RTO_MIN = 200;       // Mindest-Timeout in ms (typischer Wert unter Linux)

export const DEFAULTS = { rtt: 80, dnsCached: false, reuse: false, tls: '1.3', server: 80, segs: 8, lose: 0 };

export const EXPERIMENTS = [
  {
    id: 'tls-latency',
    title: 'Hohe Latenz & TLS 1.2 vs. 1.3',
    sub: '240 ms RTT · TLS 1.2',
    opts: { rtt: 240, tls: '1.2', dnsCached: false, reuse: false, server: 80, segs: 8, lose: 0 },
    predict: 'Vorhersage: Wie viele ms sparst du, wenn du auf TLS 1.3 umschaltest — und wie viele Rundreisen fallen dadurch weg?',
  },
  {
    id: 'second-click',
    title: 'Zweiter Klick (Cache + Keep-Alive)',
    sub: 'DNS im Cache · Verbindung aktiv',
    opts: { rtt: 80, dnsCached: true, reuse: true, tls: '1.3', server: 40, segs: 8, lose: 0 },
    predict: 'Vorhersage: Wie viele Rundreisen liegen beim zweiten Seitenaufruf überhaupt noch vor dem ersten Byte?',
  },
  {
    id: 'tail-loss',
    title: 'Fast Retransmit vs. Tail-Loss',
    sub: 'Segment 7 verloren · Timeout',
    opts: { rtt: 100, dnsCached: true, reuse: true, tls: '1.3', server: 60, segs: 8, lose: 7 },
    predict: 'Vorhersage: Klicke im Empfangsfach zuerst auf Segment 2 und danach wieder auf Segment 7. Warum kostet der späte Verlust deutlich mehr Zeit?',
  },
  {
    id: 'slow-start',
    title: 'Slow-Start-Grenze (IW10)',
    sub: '20 Segmente · 2 Flights',
    opts: { rtt: 120, dnsCached: true, reuse: true, tls: '1.3', server: 60, segs: 20, lose: 0 },
    predict: 'Vorhersage: Ins Anfangs-Staufenster passen 10 Segmente. Wie viele zusätzliche Rundreisen verursachen 20 Segmente gegenüber 8?',
  },
];

const PHASES = [
  ['dns', 'DNS', 'Name → IP-Adresse'],
  ['tcp', 'TCP', 'Verbindung aufbauen'],
  ['tls', 'TLS', 'Schlüssel aushandeln'],
  ['req', 'Anfrage', 'HTTP GET zum Server'],
  ['srv', 'Server', 'Seite erzeugen'],
  ['res', 'Antwort', 'Segmente zum Client'],
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * Rechnet den Ablauf. Rückgabe: { events, phases, segments, recovery, total }.
 * events: { from, to, t0, t1, label, phase, kind } in ms; Lanes: 'c' Client, 'd' Resolver, 's' Server.
 */
export function model(o) {
  const rtt = o.rtt, half = rtt / 2, ev = [], ph = {};
  let t = 0;
  const span = (k, a, b) => { ph[k] = { from: a, to: b }; };
  // DNS
  if (!o.dnsCached && !o.reuse) {
    ev.push({ from: 'c', to: 'd', t0: t, t1: t + half, label: 'DNS-Anfrage: A-Record?', phase: 'dns' });
    ev.push({ from: 'd', to: 'c', t0: t + half, t1: t + rtt, label: 'DNS-Antwort: IP-Adresse', phase: 'dns' });
    span('dns', t, t + rtt); t += rtt;
  } else span('dns', t, t);
  // TCP + TLS
  if (!o.reuse) {
    ev.push({ from: 'c', to: 's', t0: t, t1: t + half, label: 'SYN', phase: 'tcp' });
    ev.push({ from: 's', to: 'c', t0: t + half, t1: t + rtt, label: 'SYN-ACK', phase: 'tcp' });
    span('tcp', t, t + rtt); t += rtt;
    const tlsStart = t;
    ev.push({ from: 'c', to: 's', t0: t, t1: t + half, label: 'ACK + ClientHello', phase: 'tls' });
    if (o.tls === '1.2') {
      ev.push({ from: 's', to: 'c', t0: t + half, t1: t + rtt, label: 'ServerHello, Zertifikat', phase: 'tls' });
      t += rtt;
      ev.push({ from: 'c', to: 's', t0: t, t1: t + half, label: 'Schlüsseltausch, Finished', phase: 'tls' });
      ev.push({ from: 's', to: 'c', t0: t + half, t1: t + rtt, label: 'Finished', phase: 'tls' });
      t += rtt;
    } else {
      ev.push({ from: 's', to: 'c', t0: t + half, t1: t + rtt, label: 'ServerHello … Finished', phase: 'tls' });
      t += rtt;
    }
    span('tls', tlsStart, t);
  } else { span('tcp', t, t); span('tls', t, t); }
  // Anfrage
  ev.push({ from: 'c', to: 's', t0: t, t1: t + half, label: o.reuse ? 'GET /artikel' : (o.tls === '1.3' ? 'Finished + GET /artikel' : 'GET /artikel'), phase: 'req' });
  span('req', t, t + half); t += half;
  // Server
  span('srv', t, t + o.server); t += o.server;
  // Antwort: ereignisgesteuert. Jedes Segment erzeugt beim Client ein ACK (kumulativ:
  // „nächstes erwartetes Segment“). Neue ACKs vergrößern das Staufenster (Slow Start,
  // +1 Segment je ACK = Verdopplung je RTT) und geben neue Segmente frei. Doppelte ACKs
  // zählen; beim dritten folgt Fast Retransmit, sonst greift der Timeout.
  const { segs, recovery } = transfer(o, t);
  for (const s of segs) {
    ev.push({ from: 's', to: 'c', t0: s.sent, t1: s.arrive, label: `Segment ${s.no}`, phase: 'res', kind: s.lost ? 'lost' : 'seg', seg: s.no, k: s.k });
  }
  if (recovery) ev.push({ from: 's', to: 'c', t0: recovery.resend, t1: recovery.arrive, label: `Segment ${o.lose} erneut`, phase: 'res', kind: 'retx', seg: o.lose });
  const end = Math.max(...segs.map((s) => (s.lost ? s.retx : s.arrive)));
  span('res', ph.srv.to, end);
  ev.sort((a, b) => a.t0 - b.t0 || a.t1 - b.t1);
  return { events: ev, phases: ph, segments: segs, recovery, total: end };
}

/** Ereignissimulation der Antwortübertragung ab Zeitpunkt start (Server sendet). */
export function transfer(o, start) {
  const rtt = o.rtt, half = rtt / 2, n = o.segs;
  const rto = Math.max(RTO_MIN, rtt * 2);
  const segs = [];
  const queue = []; // { t, type: 'arrive'|'ack'|'rto', no?, ack? }
  let seq = 0;
  const push = (e) => { e.seq = seq++; queue.push(e); queue.sort((x, y) => x.t - y.t || x.seq - y.seq); };
  let cwnd = INIT_CWND, highest = 0, cumAck = 1, dup = 0, dupBy = [];
  let recovery = null, lostResolved = false, rtoAt = null;
  const flightIdx = new Map(); // Sendezeit → laufende Nummer (nur fürs versetzte Zeichnen)
  const send = (no, t, retx = false) => {
    const k = flightIdx.get(t) ?? 0; flightIdx.set(t, k + 1);
    if (retx) {
      const s = segs[no - 1];
      s.retx = t + half; s.retxSent = t;
      push({ t: t + half, type: 'arrive', no, retx: true });
      return;
    }
    const lost = no === o.lose;
    segs.push({ no, k, from: (no - 1) * MSS, to: no * MSS - 1, sent: t, arrive: t + half, lost });
    if (!lost) push({ t: t + half, type: 'arrive', no });
    if (rtoAt === null) { rtoAt = t + rto; push({ t: rtoAt, type: 'rto' }); }
  };
  const fill = (t) => { while (highest < n && highest - (cumAck - 1) < cwnd) send(++highest, t); };
  fill(start);
  const got = new Set();
  let guard = 0;
  while (queue.length && guard++ < 10000) {
    const e = queue.shift();
    if (e.type === 'arrive') {
      got.add(e.no);
      let next = 1; while (got.has(next)) next++;
      push({ t: e.t + half, type: 'ack', ack: next, by: e.no });
    } else if (e.type === 'ack') {
      if (e.ack > cumAck) {
        cwnd += e.ack - cumAck; cumAck = e.ack; dup = 0; dupBy = [];
        rtoAt = cumAck <= highest ? e.t + rto : null;
        if (rtoAt !== null) push({ t: rtoAt, type: 'rto' });
        fill(e.t);
      } else if (e.ack === cumAck && e.ack <= n) {
        dup += 1; dupBy.push(e.by);
        if (dup === 3 && !lostResolved && e.ack === o.lose) {
          lostResolved = true;
          recovery = { kind: 'fast', resend: e.t, arrive: e.t + half, why: `Die Segmente ${dupBy.join(', ')} kommen nach der Lücke an. Jedes löst ein doppeltes ACK „brauche Segment ${o.lose}“ aus; beim dritten sendet der Server sofort neu → Fast Retransmit` };
          send(o.lose, e.t, true);
        }
      }
    } else if (e.type === 'rto' && e.t === rtoAt && cumAck <= highest) {
      if (!lostResolved && cumAck === o.lose) {
        lostResolved = true;
        recovery = { kind: 'rto', resend: e.t, arrive: e.t + half, why: `Bis dahin kam${dup === 1 ? ' nur 1 doppeltes ACK' : dup === 0 ? ' kein doppeltes ACK' : `en nur ${dup} doppelte ACKs`} zurück, zu wenige für Fast Retransmit. Erst der Timeout (${Math.round(rto)} ms nach dem letzten Fortschritt) löst die Wiederholung aus` };
        send(o.lose, e.t, true);
      }
      rtoAt = null;
    }
  }
  return { segs, recovery };
}

/** Zustand des Empfangsfachs zum Zeitpunkt t. */
export function tray(m, t) {
  const got = (s) => (s.lost ? (s.retx != null && s.retx <= t + 1e-6) : s.arrive <= t + 1e-6);
  let inOrder = 0, gap = false;
  const cells = m.segments.map((s) => {
    const here = got(s);
    let state = here ? 'ok' : (s.lost && s.arrive <= t ? 'missing' : 'pending');
    if (here && gap) state = 'wait';
    if (!here) gap = true;
    else if (!gap) inOrder += MSS;
    return { ...s, state };
  });
  const waiting = cells.filter((c) => c.state === 'wait').length * MSS;
  return { cells, inOrder, waiting, next: inOrder };
}

const ms = (v) => `${Math.round(v).toLocaleString('de-DE')} ms`;
const B = (v) => `${v.toLocaleString('de-DE')} B`;

export function createLadezeit({ icon }) {
  const o = { ...DEFAULTS };
  let m = model(o), step = 0, timer = null, activeExp = null;

  function applyExperiment(expId) {
    const exp = EXPERIMENTS.find((e) => e.id === expId);
    if (!exp) return false;
    Object.assign(o, exp.opts);
    activeExp = exp.id;
    return true;
  }

  function serverOptions() {
    const base = [[20, 'schnell'], [80, 'normal'], [600, 'ausgelastet']];
    if (!base.some(([v]) => v === o.server)) {
      base.splice(1, 0, [o.server, 'Experiment']);
    }
    return base;
  }

  // Keep-Alive skips DNS and the TLS handshake: both settings have no effect then
  function syncTlsFieldset(root) {
    for (const fs of root.querySelectorAll('#lzTlsFs, #lzDnsFs')) {
      fs.disabled = o.reuse;
      fs.classList.toggle('is-dim', o.reuse);
      const hint = fs.querySelector('.lz-dim-hint');
      if (hint) hint.hidden = !o.reuse;
    }
  }

  function render(root, expId) {
    stopAuto(root);
    if (expId) applyExperiment(expId);
    const curExp = EXPERIMENTS.find((e) => e.id === activeExp) || null;
    root.innerHTML = `<div class="lz">
      <h1>Ladezeit-Labor</h1>
      <p class="lede">Zwischen Klick und Seite liegen mehrere Rundreisen durchs Netz. Ändere eine Bedingung und sieh, wohin die Wartezeit wandert. Verliere danach absichtlich ein Segment im Empfangsfach.</p>
      <section class="card lz-exps" aria-label="2-Minuten-Experimente">
        <div class="lz-exps-head">${icon('flask', 13)} 2-MINUTEN-EXPERIMENTE · VORHERSAGEN, DANN TESTEN</div>
        <div class="lz-exp-grid">
          ${EXPERIMENTS.map((exp) => `<button type="button" class="lz-exp${activeExp === exp.id ? ' is-active' : ''}" data-exp="${esc(exp.id)}" aria-pressed="${activeExp === exp.id}">
            <span class="lz-exp-t">${esc(exp.title)}</span>
            <span class="lz-exp-s">${esc(exp.sub)}</span>
          </button>`).join('')}
        </div>
        ${curExp ? `<div class="lz-exp-prompt" role="status">${icon('bulb', 15)} <span>${esc(curExp.predict)}</span></div>` : ''}
      </section>
      <div class="lz-grid">
        <section class="card lz-panel" aria-label="Bedingungen">
          <h3>Eine Bedingung ändern</h3>
          <label class="lz-row"><span>Round Trip Time <b id="lzRttV">${o.rtt} ms</b></span><input type="range" id="lzRtt" min="10" max="400" step="10" value="${o.rtt}" aria-describedby="lzRttH"></label>
          <small id="lzRttH">Zeit für einen Weg hin und zurück, ohne Arbeit des Servers.</small>
          <fieldset class="lz-seg${o.reuse ? ' is-dim' : ''}" id="lzDnsFs" ${o.reuse ? 'disabled' : ''}><legend>Namensauflösung <span class="lz-dim-hint"${o.reuse ? '' : ' hidden'}>· übersprungen bei Keep-Alive</span></legend>
            <label><input type="radio" name="lzDns" value="0" ${!o.dnsCached ? 'checked' : ''}> DNS fragen</label>
            <label><input type="radio" name="lzDns" value="1" ${o.dnsCached ? 'checked' : ''}> IP im Cache</label></fieldset>
          <fieldset class="lz-seg"><legend>Verbindung</legend>
            <label><input type="radio" name="lzConn" value="0" ${!o.reuse ? 'checked' : ''}> neu aufbauen</label>
            <label><input type="radio" name="lzConn" value="1" ${o.reuse ? 'checked' : ''}> wiederverwenden</label></fieldset>
          <fieldset class="lz-seg${o.reuse ? ' is-dim' : ''}" id="lzTlsFs" ${o.reuse ? 'disabled' : ''}><legend>TLS-Version <span class="lz-dim-hint"${o.reuse ? '' : ' hidden'}>· übersprungen bei Keep-Alive</span></legend>
            <label><input type="radio" name="lzTls" value="1.3" ${o.tls === '1.3' ? 'checked' : ''}> TLS 1.3</label>
            <label><input type="radio" name="lzTls" value="1.2" ${o.tls === '1.2' ? 'checked' : ''}> TLS 1.2</label></fieldset>
          <fieldset class="lz-seg"><legend>Serverzeit</legend>
            ${serverOptions().map(([v, l]) => `<label><input type="radio" name="lzSrv" value="${v}" ${o.server === v ? 'checked' : ''}> ${esc(l)} · ${v} ms</label>`).join('')}</fieldset>
          <fieldset class="lz-seg"><legend>Antwortgröße</legend>
            ${[4, 8, 20].map((v) => `<label><input type="radio" name="lzSegs" value="${v}" ${o.segs === v ? 'checked' : ''}> ${v} Segmente</label>`).join('')}</fieldset>
          <label class="lz-row"><span>Segment verlieren</span>
            <select id="lzLose"><option value="0">keins</option>${Array.from({ length: o.segs }, (_, i) => `<option value="${i + 1}" ${o.lose === i + 1 ? 'selected' : ''}>Segment ${i + 1}</option>`).join('')}</select></label>
          <button class="btn sm" id="lzReset" type="button">${icon('replay', 13)} Standardwerte</button>
        </section>
        <section class="card lz-main" aria-label="Ablauf">
          <div class="lz-head">
            <div class="metric"><div class="k">ZEIT IM MODELL</div><div class="v" id="lzNow">0 ms</div></div>
            <div class="metric"><div class="k">GANZER ABLAUF</div><div class="v" id="lzTotal" aria-live="polite">${ms(m.total)}</div></div>
            <div class="metric"><div class="k">RUNDREISEN VOR DEM ERSTEN BYTE</div><div class="v" id="lzRtts"></div></div>
            <div class="lz-ctrl">
              <button class="btn sm" id="lzPrev" type="button" aria-label="Schritt zurück">${icon('arrowL', 14)}</button>
              <button class="btn sm go" id="lzNext" type="button">Nächster Schritt ${icon('arrowR', 14)}</button>
              <button class="btn sm" id="lzAuto" type="button" aria-pressed="false">${icon('play', 13)} Auto</button>
              <button class="btn sm" id="lzRestart" type="button" aria-label="Von vorn">${icon('replay', 13)}</button>
            </div>
          </div>
          <div class="lz-bar" id="lzBar" role="img"></div>
          <div class="lz-seq" id="lzSeq"></div>
          <p class="lz-note" id="lzNote" aria-live="polite"></p>
        </section>
        <section class="card lz-tray" aria-label="Empfangsfach">
          <h3>Empfangsfach des Clients</h3>
          <div class="lz-trayhead"><span>In Reihenfolge geliefert <b id="lzIn">0 B</b></span><span>Wartet hinter einer Lücke <b id="lzWait">0 B</b></span><span>Nächstes erwartetes Byte <b id="lzNextB">0</b></span></div>
          <div class="lz-cells" id="lzCells"></div>
          <details class="lz-limits"><summary>Modellannahmen</summary>
            <p>Simuliert, keine echten Pakete. Der DNS-Resolver nutzt vereinfacht dieselbe RTT wie der Webserver. Segmentgröße ${MSS} Byte (MSS bei MTU 1500). Anfangs-Staufenster ${INIT_CWND} Segmente, danach Slow Start (je Rundreise etwa doppelt so viele). Der Client bestätigt jedes Segment sofort (kumulatives ACK, kein Delayed ACK). Jedes neue ACK vergrößert das Staufenster um ein Segment. Verlust nur einmal; beim dritten doppelten ACK Fast Retransmit, sonst Timeout. Der Timeout ist hier vereinfacht max(${RTO_MIN} ms, 2 × RTT); RFC 6298 berechnet ihn aus gemessener RTT und Schwankung und empfiehlt mindestens 1 s. Bei wiederverwendeter Verbindung entfällt auch DNS. Nach einem Verlust wird das Staufenster hier nicht verkleinert. Übertragungszeit auf der Leitung und Rechenzeit im Browser sind nicht enthalten. Die Werte zeigen Verhältnisse, sie sind kein Geschwindigkeitstest.</p>
          </details>
        </section>
      </div>
    </div>`;
    wire(root);
    recompute(root, true);
  }

  function recompute(root, keepEnd) {
    m = model(o);
    step = keepEnd ? m.events.length : Math.min(step, m.events.length);
    draw(root);
  }

  function nowT() { return step === 0 ? 0 : m.events[step - 1].t1; }

  function draw(root) {
    const $ = (s) => root.querySelector(s);
    const t = nowT();
    $('#lzNow').textContent = ms(t);
    $('#lzTotal').textContent = ms(m.total);
    const s0 = m.segments[0];
    const firstByte = s0 ? (s0.lost ? s0.retx : s0.arrive) : 0;
    $('#lzRtts').textContent = `${(Math.round((firstByte - o.server) / o.rtt * 10) / 10).toLocaleString('de-DE')} × RTT + Server`;
    // Aufteilung der Zeit
    $('#lzBar').innerHTML = PHASES.map(([k, name]) => {
      const p = m.phases[k], d = p.to - p.from;
      return d > 0 ? `<div class="lz-b lz-${k}" style="flex:${d}" title="${name}: ${ms(d)}"><span>${name}</span><small>${ms(d)}</small></div>` : '';
    }).join('');
    $('#lzBar').setAttribute('aria-label', PHASES.map(([k, name]) => `${name} ${ms(m.phases[k].to - m.phases[k].from)}`).join(', '));
    // Sequenzdiagramm
    const extra = Math.max(...m.segments.map((x) => x.k)) * 7;
    const lanes = { c: 90, d: 300, s: 560 }, top = 46, H = Math.max(380, 60 + m.events.length * 22) + extra;
    const y = (v) => top + (v / m.total) * (H - top - 24 - extra);
    const shown = m.events.slice(0, step);
    const arrows = shown.map((e, i) => {
      const cls = `lz-a ${e.kind || ''} ${i === step - 1 ? 'cur' : ''}`;
      const x1 = lanes[e.from], x2 = e.kind === 'lost' ? (lanes[e.from] + lanes[e.to]) / 2 : lanes[e.to];
      const off = (e.k || 0) * 7; // Segmente einer Rundreise leicht versetzt zeichnen, nur fürs Auge
      const y1 = y(e.t0) + off, y2 = (e.kind === 'lost' ? (y(e.t0) + y(e.t1)) / 2 : y(e.t1)) + off;
      const lx = e.kind === 'lost' ? x2 - 40 : (x1 + x2) / 2, ly = (y1 + y2) / 2 - 4;
      const seg = e.phase === 'res' && e.kind !== 'retx' && e.kind !== 'lost' && e.seg > 1 && e.seg < m.segments.length && i !== step - 1;
      return `<g class="${cls}"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${e.kind === 'lost' ? '' : 'marker-end="url(#lzArr)"'}/>${e.kind === 'lost' ? `<text class="x" x="${x2}" y="${y2 + 5}" text-anchor="middle">✕</text>` : ''}${seg ? '' : `<text x="${lx}" y="${ly}" text-anchor="middle">${esc(e.label)}</text>`}</g>`;
    }).join('');
    const srv = m.phases.srv;
    $('#lzSeq').innerHTML = `<svg viewBox="0 0 650 ${H}" role="img" aria-label="Sequenzdiagramm: ${shown.length} von ${m.events.length} Nachrichten">
      <defs><marker id="lzArr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="currentColor"/></marker></defs>
      ${Object.entries({ c: 'Client', d: 'DNS-Resolver', s: 'Webserver' }).map(([k, n]) => `<text class="lz-lane" x="${lanes[k]}" y="22" text-anchor="middle">${n}</text><line class="lz-life" x1="${lanes[k]}" y1="${top - 10}" x2="${lanes[k]}" y2="${H - 10}"/>`).join('')}
      ${t >= srv.to - 1e-6 || (step && m.events[step - 1].phase === 'res') ? `<rect class="lz-work" x="${lanes.s - 6}" y="${y(srv.from)}" width="12" height="${Math.max(2, y(srv.to) - y(srv.from))}" rx="3"/><text class="lz-wl" x="${lanes.s - 14}" text-anchor="end" y="${(y(srv.from) + y(srv.to)) / 2 + 4}">Server arbeitet ${ms(o.server)}</text>` : ''}
      <line class="lz-now" x1="20" x2="630" y1="${y(t)}" y2="${y(t)}"/>
      ${arrows}
    </svg>`;
    // Erklärung zum aktuellen Schritt
    const e = m.events[step - 1];
    const notes = {
      dns: 'Der Client kennt nur den Namen. Der Resolver liefert die IP-Adresse. Das kostet eine Rundreise, außer die Antwort liegt im Cache.',
      tcp: 'TCP baut die Verbindung mit dem Drei-Wege-Handshake auf. Nach einer Rundreise darf der Client senden; das dritte Paket (ACK) reist mit der nächsten Nachricht.',
      tls: o.tls === '1.3' ? 'TLS 1.3 handelt die Schlüssel in einer Rundreise aus.' : 'TLS 1.2 braucht zwei Rundreisen, bis verschlüsselt gesendet werden darf.',
      req: 'Die HTTP-Anfrage reist zum Server. Erst jetzt weiß der Server, welche Seite gemeint ist.',
      res: e?.kind === 'lost' ? 'Dieses Segment geht unterwegs verloren. Die folgenden Segmente kommen trotzdem an, dürfen aber noch nicht an die Anwendung.'
        : e?.kind === 'retx' ? `${m.recovery.why}. Jetzt schließt sich die Lücke und alle wartenden Bytes werden auf einmal freigegeben.`
          : 'Die Antwort kommt in Segmenten. Pro Rundreise darf der Server nur so viele Segmente senden, wie das Staufenster erlaubt.',
    };
    $('#lzNote').textContent = step === 0 ? 'Drücke „Nächster Schritt“ oder „Auto“. Jeder Schritt ist eine Nachricht.' : `${step}/${m.events.length} · ${e.label}: ${notes[e.phase]}`;
    // Empfangsfach (klickbare Buttons zum direkten Umschalten des Verlusts)
    const tr = tray(m, t);
    $('#lzIn').textContent = B(tr.inOrder);
    $('#lzWait').textContent = B(tr.waiting);
    $('#lzNextB').textContent = tr.next.toLocaleString('de-DE');
    // Redrawing replaces the buttons: remember which cell had keyboard focus
    const focusedSeg = document.activeElement?.closest?.('#lzCells button.lz-cell')?.dataset.seg;
    $('#lzCells').innerHTML = tr.cells.map((c) => {
      const isLostTarget = c.no === o.lose;
      const stateLabel = ({ ok: 'geliefert', wait: 'wartet', missing: 'fehlt', pending: 'unterwegs' })[c.state];
      return `<button type="button" class="lz-cell ${c.state}${isLostTarget ? ' is-lost-target' : ''}" data-seg="${c.no}" aria-pressed="${isLostTarget}" title="Klicken: dieses Segment verlieren/wiederherstellen (Byte ${c.from.toLocaleString('de-DE')}–${c.to.toLocaleString('de-DE')})"><b>${c.no}</b><small>${stateLabel}</small></button>`;
    }).join('');
    if (focusedSeg) $('#lzCells').querySelector(`button[data-seg="${focusedSeg}"]`)?.focus({ preventScroll: true });
    root.querySelector('#lzPrev').disabled = step === 0;
    root.querySelector('#lzNext').disabled = step >= m.events.length;
  }

  function stopAuto(root) {
    clearInterval(timer); timer = null;
    const b = root?.querySelector('#lzAuto');
    if (b) {
      b.innerHTML = `${icon('play', 13)} Auto`;
      b.setAttribute('aria-pressed', 'false');
    }
  }

  function wire(root) {
    const $ = (s) => root.querySelector(s);
    const radio = (name, fn) => root.querySelectorAll(`input[name="${name}"]`).forEach((r) => r.addEventListener('change', () => { fn(r.value); stopAuto(root); recompute(root, true); }));
    root.querySelectorAll('.lz-exp').forEach((btn) => {
      btn.addEventListener('click', () => {
        const expId = btn.dataset.exp;
        if (applyExperiment(expId)) {
          // Shareable link to the experiment, without a new history entry
          history.replaceState(history.state, '', `#/ladezeit?exp=${encodeURIComponent(expId)}`);
          render(root);
          root.querySelector(`.lz-exp[data-exp="${CSS.escape(expId)}"]`)?.focus({ preventScroll: true });
        }
      });
    });
    $('#lzRtt').addEventListener('input', (ev) => { o.rtt = +ev.target.value; $('#lzRttV').textContent = `${o.rtt} ms`; stopAuto(root); recompute(root, true); });
    radio('lzDns', (v) => { o.dnsCached = v === '1'; });
    radio('lzConn', (v) => { o.reuse = v === '1'; syncTlsFieldset(root); });
    radio('lzTls', (v) => { o.tls = v; });
    radio('lzSrv', (v) => { o.server = +v; });
    radio('lzSegs', (v) => {
      o.segs = +v; if (o.lose > o.segs) o.lose = 0;
      $('#lzLose').innerHTML = `<option value="0">keins</option>${Array.from({ length: o.segs }, (_, i) => `<option value="${i + 1}" ${o.lose === i + 1 ? 'selected' : ''}>Segment ${i + 1}</option>`).join('')}`;
    });
    $('#lzLose').addEventListener('change', (ev) => { o.lose = +ev.target.value; stopAuto(root); step = 0; recompute(root, false); });
    $('#lzCells').addEventListener('click', (ev) => {
      const cell = ev.target.closest('button.lz-cell');
      if (!cell) return;
      const segNo = +cell.dataset.seg;
      if (!Number.isInteger(segNo) || segNo < 1 || segNo > o.segs) return;
      o.lose = o.lose === segNo ? 0 : segNo;
      const sel = $('#lzLose');
      if (sel) sel.value = String(o.lose);
      stopAuto(root);
      recompute(root, true);
    });
    $('#lzReset').addEventListener('click', () => {
      Object.assign(o, DEFAULTS); activeExp = null; stopAuto(root);
      history.replaceState(history.state, '', '#/ladezeit');
      render(root);
    });
    $('#lzNext').addEventListener('click', () => { stopAuto(root); if (step < m.events.length) { step++; draw(root); } });
    $('#lzPrev').addEventListener('click', () => { stopAuto(root); if (step > 0) { step--; draw(root); } });
    $('#lzRestart').addEventListener('click', () => { stopAuto(root); step = 0; draw(root); });
    $('#lzAuto').addEventListener('click', () => {
      if (timer) { stopAuto(root); return; }
      if (step >= m.events.length) step = 0;
      const autoBtn = $('#lzAuto');
      autoBtn.innerHTML = `${icon('pause', 13)} Pause`;
      autoBtn.setAttribute('aria-pressed', 'true');
      timer = setInterval(() => {
        if (!root.isConnected || step >= m.events.length) { stopAuto(root); return; }
        step++; draw(root);
      }, 700);
    });
  }

  return {
    render,
    key(e, root) {
      if ((e.key === ' ' || e.key === 'Enter') && e.target.closest?.('button, a, summary')) return;
      if (e.key === 'ArrowRight' || e.key === 'Enter') { root.querySelector('#lzNext')?.click(); e.preventDefault(); }
      else if (e.key === 'ArrowLeft') { root.querySelector('#lzPrev')?.click(); e.preventDefault(); }
      else if (e.key === ' ') { root.querySelector('#lzAuto')?.click(); e.preventDefault(); }
    },
    stop(root) { stopAuto(root); },
  };
}
