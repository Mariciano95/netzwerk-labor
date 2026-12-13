/* =========================================================================
   Netzwerk Labor · Simulator: Eingebettete Konsole (Linux-Shell & CLI-Dialekte)
   ========================================================================= */

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const MAX_LINES = 300;
const MAX_HISTORY = 80;

function commonPrefix(list) {
  if (!list.length) return '';
  let prefix = list[0];
  for (let i = 1; i < list.length; i++) {
    while (prefix && !list[i].toLowerCase().startsWith(prefix.toLowerCase())) {
      prefix = prefix.slice(0, -1);
    }
  }
  return prefix;
}

function quickChipsFor(device, dialect, suggestedIp, suggestedHost) {
  if (!device || device.type === 'hub') return [];
  const target = suggestedIp || '192.168.1.1';
  const hostTarget = suggestedHost || '';
  if (device.type === 'pc' || device.type === 'server') {
    return [
      { label: 'ip addr', cmd: 'ip addr', run: true },
      { label: 'ip route', cmd: 'ip route', run: true },
      { label: 'ip neigh', cmd: 'ip neigh', run: true },
      { label: 'ip -6 addr', cmd: 'ip -6 addr', run: true },
      { label: 'ip -6 neigh', cmd: 'ip -6 neigh', run: true },
      { label: 'dhclient eth0', cmd: 'dhclient eth0', run: true },
      { label: hostTarget ? `nslookup ${hostTarget}` : 'nslookup', cmd: hostTarget ? `nslookup ${hostTarget}` : 'nslookup ', run: Boolean(hostTarget) },
      { label: hostTarget ? `curl ${hostTarget}` : 'curl', cmd: hostTarget ? `curl http://${hostTarget}` : `curl http://${target}`, run: Boolean(hostTarget || suggestedIp) },
      { label: `ping ${target}`, cmd: `ping ${target}`, run: Boolean(suggestedIp) },
      { label: `traceroute ${target}`, cmd: `traceroute ${target}`, run: Boolean(suggestedIp) },
      { label: 'help', cmd: 'help', run: true },
    ];
  }
  if (device.type === 'switch' || device.type === 'l3switch') {
    const isL3 = device.type === 'l3switch';
    if (dialect === 'classic-cli') {
      return [
        { label: 'show vlan brief', cmd: 'show vlan brief', run: true },
        { label: 'show interfaces trunk', cmd: 'show interfaces trunk', run: true },
        { label: 'show spanning-tree', cmd: 'show spanning-tree', run: true },
        { label: 'show etherchannel summary', cmd: 'show etherchannel summary', run: true },
        { label: 'show mac address-table', cmd: 'show mac address-table', run: true },
        ...(isL3
          ? [
              { label: 'show ip route', cmd: 'show ip route', run: true },
              { label: 'show ip ospf neighbor', cmd: 'show ip ospf neighbor', run: true },
              { label: 'show ip nat translations', cmd: 'show ip nat translations', run: true },
              { label: 'show access-lists', cmd: 'show access-lists', run: true },
              { label: 'show ip dhcp binding', cmd: 'show ip dhcp binding', run: true },
              { label: 'show ipv6 route', cmd: 'show ipv6 route', run: true },
              { label: 'show ipv6 int brief', cmd: 'show ipv6 interface brief', run: true },
            ]
          : []),
      ];
    }
    return [
      { label: 'show vlans', cmd: 'show vlans', run: true },
      { label: 'show stp', cmd: 'show stp', run: true },
      { label: 'show lag', cmd: 'show lag', run: true },
      { label: 'show mac-table', cmd: 'show mac-table', run: true },
      { label: 'show interfaces brief', cmd: 'show interfaces brief', run: true },
      { label: 'show lldp neighbors', cmd: 'show lldp neighbors', run: true },
      { label: 'show config', cmd: 'show config', run: true },
      ...(isL3
        ? [
            { label: 'show ip route', cmd: 'show ip route', run: true },
            { label: 'show ospf neighbors', cmd: 'show ospf neighbors', run: true },
            { label: 'show nat translations', cmd: 'show nat translations', run: true },
            { label: 'show access-lists', cmd: 'show access-lists', run: true },
            { label: 'show dhcp leases', cmd: 'show dhcp leases', run: true },
            { label: 'show ipv6 route', cmd: 'show ipv6 route', run: true },
          ]
        : []),
    ];
  }
  if (dialect === 'classic-cli') {
    return [
      { label: 'show ip int brief', cmd: 'show ip interface brief', run: true },
      { label: 'show ip route', cmd: 'show ip route', run: true },
      { label: 'show ip ospf neighbor', cmd: 'show ip ospf neighbor', run: true },
      { label: 'show ip nat translations', cmd: 'show ip nat translations', run: true },
      { label: 'show access-lists', cmd: 'show access-lists', run: true },
      { label: 'show ip dhcp binding', cmd: 'show ip dhcp binding', run: true },
      { label: 'show ipv6 route', cmd: 'show ipv6 route', run: true },
      { label: 'show ipv6 int brief', cmd: 'show ipv6 interface brief', run: true },
      { label: 'show arp', cmd: 'show arp', run: true },
      { label: 'enable', cmd: 'enable', run: true },
      { label: 'conf t', cmd: 'configure terminal', run: true },
      ...(suggestedIp ? [{ label: `ping ${target}`, cmd: `ping ${target}`, run: true }] : []),
    ];
  }
  return [
    { label: 'show interfaces', cmd: 'show interfaces', run: true },
    { label: 'show ip route', cmd: 'show ip route', run: true },
    { label: 'show ospf neighbors', cmd: 'show ospf neighbors', run: true },
    { label: 'show nat translations', cmd: 'show nat translations', run: true },
    { label: 'show access-lists', cmd: 'show access-lists', run: true },
    { label: 'show dhcp leases', cmd: 'show dhcp leases', run: true },
    { label: 'show ipv6 route', cmd: 'show ipv6 route', run: true },
    { label: 'show arp', cmd: 'show arp', run: true },
    { label: 'show vrrp', cmd: 'show vrrp', run: true },
    { label: 'show lldp neighbors', cmd: 'show lldp neighbors', run: true },
    { label: 'show config', cmd: 'show config', run: true },
    ...(suggestedIp
      ? [
          { label: `ping ${target}`, cmd: `ping ${target}`, run: true },
          { label: `traceroute ${target}`, cmd: `traceroute ${target}`, run: true },
        ]
      : []),
    { label: 'help', cmd: 'help', run: true },
  ];
}

function dialectLabel(device, dialect) {
  if (!device) return 'Konsole';
  if (device.type === 'hub') return 'Layer 1 (passiv)';
  if (device.type === 'pc' || device.type === 'server') return 'Linux-Shell';
  return dialect === 'classic-cli' ? 'Classic CLI' : 'Standard-CLI';
}

/**
 * Erzeugt die interaktive Konsole innerhalb von `container`.
 */
export function createTerminal(container, handlers = {}) {
  const {
    onExec = () => ({ output: [] }),
    getPrompt = () => '$ ',
    getCompletions = () => [],
    onSerialConnect = () => {},
    onSerialDisconnect = () => {},
  } = handlers;

  // Zustand pro Gerät (bleibt beim Gerätewechsel erhalten)
  const buffers = new Map(); // deviceId -> Array<{ kind: 'cmd'|'out'|'err'|'sys', text: string, prompt?: string }>
  const histories = new Map(); // deviceId -> string[]
  let activeDevice = null;
  let activeDialect = 'standard';
  let suggestedIp = '';
  let suggestedHost = '';
  let consoleTarget = null; // { id, name, type } | null
  let serialVia = null; // { id, name } | null
  let histIdx = -1;
  let histDraft = '';

  container.innerHTML = `
    <div class="sim-term">
      <div class="sim-term-bar sim-term-head">
        <span class="sim-term-dots" aria-hidden="true">●●●</span>
        <span class="sim-term-title" id="simTermTitle">Kein Gerät gewählt</span>
        <span class="sim-term-dialect sim-term-badge" id="simTermDialect">Konsole</span>
        <button type="button" class="sim-cmd-chip" id="simTermClr" title="Ausgabe leeren (Strg+L)">Leeren</button>
      </div>
      <div class="sim-term-serial-bar" id="simTermSerialBar" hidden></div>
      <div class="sim-term-chips" id="simTermChips" aria-label="Schnellbefehle"></div>
      <div class="sim-term-out" id="simTermOut" role="log" aria-live="polite"></div>
      <div class="sim-term-comp" id="simTermComp" hidden></div>
      <div class="sim-term-in" id="simTermIn">
        <span class="sim-term-prompt" id="simTermPrompt">$</span>
        <input type="text" class="sim-term-input" id="simTermInput"
          placeholder="Befehl eingeben… (Tab = Ergänzen, ? = Hilfe)"
          autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false"
          aria-label="Konsolenbefehl eingeben">
      </div>
    </div>
  `;

  const titleEl = container.querySelector('#simTermTitle');
  const dialectEl = container.querySelector('#simTermDialect');
  const clrBtn = container.querySelector('#simTermClr');
  const serialBarEl = container.querySelector('#simTermSerialBar');
  const chipsEl = container.querySelector('#simTermChips');
  const outEl = container.querySelector('#simTermOut');
  const compEl = container.querySelector('#simTermComp');
  const inWrap = container.querySelector('#simTermIn');
  const promptEl = container.querySelector('#simTermPrompt');
  const inputEl = container.querySelector('#simTermInput');

  function renderSerialBar() {
    if (serialVia && activeDevice) {
      serialBarEl.hidden = false;
      serialBarEl.className = 'sim-term-serial-bar active';
      serialBarEl.innerHTML = `
        <span class="sim-term-serial-info">RS-232 (9600 8N1): <b>${esc(serialVia.name)}</b> → <b>${esc(activeDevice.name)}</b></span>
        <button type="button" class="sim-cmd-chip sim-serial-btn" id="simTermSerialOff">Zurück zu ${esc(serialVia.name)}</button>
      `;
      const btn = serialBarEl.querySelector('#simTermSerialOff');
      if (btn) btn.onclick = () => onSerialDisconnect();
      return;
    }
    if (consoleTarget && activeDevice) {
      serialBarEl.hidden = false;
      serialBarEl.className = 'sim-term-serial-bar';
      serialBarEl.innerHTML = `
        <span class="sim-term-serial-info">Konsolenkabel (RS-232) verbunden</span>
        <button type="button" class="sim-cmd-chip sim-serial-btn" id="simTermSerialOn">Serielle Konsole → ${esc(consoleTarget.name)}</button>
      `;
      const btn = serialBarEl.querySelector('#simTermSerialOn');
      if (btn) btn.onclick = () => onSerialConnect(consoleTarget.id);
      return;
    }
    serialBarEl.hidden = true;
    serialBarEl.className = 'sim-term-serial-bar';
    serialBarEl.innerHTML = '';
  }

  function ensureBuffer(device) {
    if (!buffers.has(device.id)) {
      const welcome = device.type === 'hub'
        ? 'Passives Layer-1-Gerät (Hub): Alle eingehenden Signale werden auf allen anderen Ports geflutet. Keine CLI verfügbar.'
        : (device.type === 'pc' || device.type === 'server')
          ? `Verbunden mit ${device.name} (Linux-Host-Shell). Tippe "help" oder "?" für verfügbare Befehle.`
          : `Verbunden mit ${device.name} (${dialectLabel(device, activeDialect)}). Tippe "help" oder "?" für verfügbare Befehle.`;
      buffers.set(device.id, [{ kind: 'sys', text: welcome }]);
    }
    return buffers.get(device.id);
  }

  function ensureHistory(deviceId) {
    if (!histories.has(deviceId)) histories.set(deviceId, []);
    return histories.get(deviceId);
  }

  function pushEntries(deviceId, entries) {
    let buf = buffers.get(deviceId);
    if (!buf) {
      buf = [];
      buffers.set(deviceId, buf);
    }
    buf.push(...entries);
    if (buf.length > MAX_LINES) buf.splice(0, buf.length - MAX_LINES);
    if (activeDevice?.id === deviceId) renderOutput();
  }

  function renderOutput() {
    if (!activeDevice) {
      outEl.innerHTML = '<div class="sim-term-line sys sim-term-sys">Wähle ein Gerät auf der Arbeitsfläche aus, um dessen Konsole zu öffnen.</div>';
      return;
    }
    const buf = ensureBuffer(activeDevice);
    outEl.innerHTML = buf
      .map((entry) => {
        if (entry.kind === 'cmd') {
          return `<div class="sim-term-line cmd sim-term-cmd"><span class="sim-term-prompt">${esc(entry.prompt || '$')}</span> ${esc(entry.text)}</div>`;
        }
        const cls = entry.kind === 'err'
          ? 'err sim-term-err'
          : entry.kind === 'sys'
            ? 'sys sim-term-sys'
            : '';
        return `<div class="sim-term-line ${cls}">${esc(entry.text)}</div>`;
      })
      .join('');
    outEl.scrollTop = outEl.scrollHeight;
  }

  function refreshPrompt() {
    if (!activeDevice || activeDevice.type === 'hub') {
      promptEl.textContent = '—';
      return;
    }
    const p = getPrompt(activeDevice.id, activeDialect);
    promptEl.textContent = p || `${activeDevice.name}>`;
  }

  function renderChips() {
    const chips = quickChipsFor(activeDevice, activeDialect, suggestedIp, suggestedHost);
    chipsEl.hidden = !chips.length;
    chipsEl.innerHTML = chips
      .map((c, idx) => `<button type="button" class="sim-cmd-chip sim-chip-cmd" data-chip="${idx}" title="${esc(c.cmd)}">${esc(c.label)}</button>`)
      .join('');
    chipsEl.onclick = (e) => {
      const btn = e.target.closest('[data-chip]');
      if (!btn || !activeDevice) return;
      const item = chips[Number(btn.dataset.chip)];
      if (!item) return;
      hideCompletions();
      if (item.run) {
        runCommand(item.cmd);
      } else {
        inputEl.value = item.cmd;
      }
      inputEl.focus();
    };
  }

  function hideCompletions() {
    compEl.hidden = true;
    compEl.innerHTML = '';
  }

  function showCompletions(items) {
    if (!items.length) {
      hideCompletions();
      return;
    }
    compEl.hidden = false;
    compEl.innerHTML = items
      .slice(0, 12)
      .map((c) => `<button type="button" class="sim-cmd-chip" data-comp="${esc(c)}" style="margin:2px 4px 2px 0">${esc(c)}</button>`)
      .join('');
    compEl.onclick = (e) => {
      const btn = e.target.closest('[data-comp]');
      if (!btn) return;
      applyCompletionChoice(btn.dataset.comp);
      inputEl.focus();
    };
  }

  function applyCompletionChoice(choice) {
    const val = inputEl.value;
    if (!val.trim()) {
      inputEl.value = choice + ' ';
    } else if (choice.toLowerCase().startsWith(val.trim().toLowerCase())) {
      inputEl.value = choice + (choice.endsWith(' ') ? '' : ' ');
    } else {
      const trailingSpace = /\s$/.test(val);
      if (trailingSpace) {
        inputEl.value = val + choice + ' ';
      } else {
        const parts = val.split(/\s+/);
        parts[parts.length - 1] = choice;
        inputEl.value = parts.join(' ') + ' ';
      }
    }
    hideCompletions();
  }

  function runCommand(rawCmd) {
    if (!activeDevice || activeDevice.type === 'hub') return;
    const cmd = rawCmd.trim();
    const promptText = promptEl.textContent;
    hideCompletions();

    if (!cmd) {
      pushEntries(activeDevice.id, [{ kind: 'cmd', prompt: promptText, text: '' }]);
      return;
    }

    const hist = ensureHistory(activeDevice.id);
    if (hist[hist.length - 1] !== cmd) {
      hist.push(cmd);
      if (hist.length > MAX_HISTORY) hist.shift();
    }
    histIdx = -1;
    histDraft = '';

    if (cmd.toLowerCase() === 'clear' || cmd.toLowerCase() === 'cls') {
      buffers.set(activeDevice.id, []);
      renderOutput();
      refreshPrompt();
      return;
    }

    pushEntries(activeDevice.id, [{ kind: 'cmd', prompt: promptText, text: cmd }]);

    const res = onExec(activeDevice.id, cmd, activeDialect);
    const lines = Array.isArray(res)
      ? res
      : Array.isArray(res?.lines)
        ? res.lines
        : Array.isArray(res?.output)
          ? res.output
          : typeof res === 'string'
            ? res.split('\n')
            : [];
    const isErr = Boolean(res && typeof res === 'object' && res.ok === false);
    if (lines.length) {
      pushEntries(
        activeDevice.id,
        lines.map((line) => ({
          kind: isErr || /^(\%|Fehler|Unbekannt|Ungültig)/i.test(String(line)) ? 'err' : 'out',
          text: String(line),
        })),
      );
    }
    refreshPrompt();
  }

  // Eingabe-Tastatursteuerung
  inputEl.addEventListener('keydown', (e) => {
    if (!activeDevice || activeDevice.type === 'hub') return;

    if (e.key === 'Enter') {
      e.preventDefault();
      const val = inputEl.value;
      inputEl.value = '';
      runCommand(val);
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      const hist = ensureHistory(activeDevice.id);
      if (!hist.length) return;
      if (histIdx === -1) {
        histDraft = inputEl.value;
        histIdx = hist.length - 1;
      } else if (histIdx > 0) {
        histIdx--;
      }
      inputEl.value = hist[histIdx] ?? '';
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      const hist = ensureHistory(activeDevice.id);
      if (histIdx === -1) return;
      if (histIdx < hist.length - 1) {
        histIdx++;
        inputEl.value = hist[histIdx] ?? '';
      } else {
        histIdx = -1;
        inputEl.value = histDraft;
      }
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const partial = inputEl.value;
      const matches = getCompletions(activeDevice.id, partial, activeDialect) || [];
      if (matches.length === 1) {
        applyCompletionChoice(matches[0]);
      } else if (matches.length > 1) {
        const cp = commonPrefix(matches);
        if (cp && cp.length > partial.trim().length) {
          if (cp.toLowerCase().startsWith(partial.trim().toLowerCase())) {
            inputEl.value = cp;
          }
        }
        showCompletions(matches);
      }
      return;
    }

    if (e.key === '?' && (!inputEl.value || /\s$/.test(inputEl.value))) {
      e.preventDefault();
      const partial = inputEl.value;
      const matches = getCompletions(activeDevice.id, partial, activeDialect) || [];
      if (matches.length) {
        pushEntries(activeDevice.id, [
          { kind: 'cmd', prompt: promptEl.textContent, text: `${partial}?` },
          { kind: 'sys', text: `Mögliche Befehle: ${matches.join('  ·  ')}` },
        ]);
      } else {
        const res = onExec(activeDevice.id, `${partial}?`, activeDialect);
        const lines = Array.isArray(res?.lines) ? res.lines : Array.isArray(res?.output) ? res.output : [];
        if (lines.length) {
          pushEntries(activeDevice.id, [
            { kind: 'cmd', prompt: promptEl.textContent, text: `${partial}?` },
            ...lines.map((l) => ({ kind: 'sys', text: String(l) })),
          ]);
        }
      }
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'l') {
      e.preventDefault();
      buffers.set(activeDevice.id, []);
      renderOutput();
      return;
    }

    if (e.key === 'Escape') {
      hideCompletions();
      inputEl.blur();
    }
  });

  inputEl.addEventListener('input', () => {
    if (!compEl.hidden) hideCompletions();
  });

  clrBtn.addEventListener('click', () => {
    if (!activeDevice) return;
    buffers.set(activeDevice.id, []);
    hideCompletions();
    renderOutput();
    inputEl.focus();
  });

  outEl.addEventListener('click', () => {
    if (window.getSelection()?.toString()) return;
    if (activeDevice && activeDevice.type !== 'hub') inputEl.focus();
  });

  return {
    setDevice(device, dialect = 'standard', peerIp = '', extra = {}) {
      const changed = activeDevice?.id !== device?.id;
      activeDevice = device || null;
      activeDialect = dialect || 'standard';
      suggestedIp = peerIp || '';
      const extraObj = typeof extra === 'string' ? { host: extra } : (extra || {});
      suggestedHost = extraObj.host || '';
      consoleTarget = extraObj.consoleTarget || null;
      serialVia = extraObj.serialVia || null;
      if (changed) {
        histIdx = -1;
        histDraft = '';
        inputEl.value = '';
        hideCompletions();
      }
      if (!activeDevice) {
        titleEl.textContent = 'Kein Gerät gewählt';
        dialectEl.textContent = 'Konsole';
        inWrap.hidden = true;
        clrBtn.disabled = true;
      } else {
        titleEl.textContent = serialVia
          ? `${activeDevice.name} (über ${serialVia.name})`
          : activeDevice.name;
        dialectEl.textContent = serialVia
          ? `${dialectLabel(activeDevice, activeDialect)} · RS-232`
          : dialectLabel(activeDevice, activeDialect);
        const isHub = activeDevice.type === 'hub';
        inWrap.hidden = isHub;
        inputEl.disabled = isHub;
        clrBtn.disabled = false;
      }
      renderSerialBar();
      refreshPrompt();
      renderChips();
      renderOutput();
    },
    appendOutput(deviceId, lines, kind = 'out') {
      if (!deviceId || !Array.isArray(lines) || !lines.length) return;
      pushEntries(
        deviceId,
        lines.map((l) => ({
          kind: kind === 'out' && /^(\%|Fehler|Zeitüberschreitung|Unreachable|Nicht erreichbar)/i.test(String(l)) ? 'err' : kind,
          text: String(l),
        })),
      );
    },
    clearAll() {
      buffers.clear();
      histories.clear();
      hideCompletions();
      if (activeDevice) renderOutput();
    },
    focus() {
      if (activeDevice && activeDevice.type !== 'hub') inputEl.focus();
    },
  };
}
