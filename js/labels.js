/* Beschriftungen aus den Lektionsdaten (GROSS) in normaler Schreibweise anzeigen */
const ACRONYMS = new Set(['MAC', 'IP', 'PC', 'AP', 'PDU', 'TTL', 'VLAN']);
const WHOLE = { 'NEU DAZU': 'Neu dazu' };
export const nice = (label) => WHOLE[label] || String(label).replace(/\p{L}+/gu, (w) => (ACRONYMS.has(w) ? w : w[0] + w.slice(1).toLowerCase()));
