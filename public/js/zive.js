// Živé spojení: server jen řekne, že se skupina změnila, a telefon si ji načte. Bez
// spojení aplikace funguje dál, změny si vyzvedává v pravidelných dotazech.
const PING = 25_000;
let ws = null;
let klic = '';
let ozvalo = 0;
let pokusu = 0;
let znovu = null;
let posledni = null; // argumenty posledního volání, aby se spojení umělo obnovit samo

export const jeZive = () => ws?.readyState === WebSocket.OPEN;

function zavri() {
  clearTimeout(znovu);
  const stare = ws;
  ws = null;
  klic = '';
  stare?.close();
}

// Drží spojení pro dané kódy skupin. Volat jde kdykoli; když se nic nezměnilo, nic neudělá.
export function udrzujZive(kody, obsluha) {
  posledni = [kody, obsluha];
  // Skrytá aplikace spojení nedrží, po návratu se vše načte znovu.
  const chci = document.hidden ? '' : [...kody].sort().slice(0, 100).join(',');
  if (chci === klic) return;
  zavri();
  if (!chci) { pokusu = 0; return; }
  klic = chci;
  const moje = new WebSocket(`${location.protocol === 'http:' ? 'ws' : 'wss'}://${location.host}/api/zive?kody=${chci}`);
  ws = moje;
  moje.onopen = () => { ozvalo = Date.now(); pokusu = 0; obsluha.spojeno(); };
  moje.onmessage = ({ data }) => {
    ozvalo = Date.now();
    if (data === 'pong') return;
    try { obsluha.zmena(JSON.parse(data)); } catch (e) { console.warn(e.message); }
  };
  moje.onclose = () => {
    if (ws !== moje) return;
    ws = null;
    znovu = setTimeout(() => { klic = ''; udrzujZive(...posledni); }, Math.min(2000 * 2 ** pokusu++, 60_000));
  };
}

function odZnovu() {
  pokusu = 0;
  zavri();
  if (posledni) udrzujZive(...posledni);
}
// Po návratu připojení se nečeká na další pokus.
export const zkusZive = () => { if (!ws || ws.readyState > WebSocket.OPEN) odZnovu(); };

setInterval(() => {
  if (!jeZive()) return;
  // Mrtvé spojení se samo neozve; bez odpovědi se naváže nové.
  if (Date.now() - ozvalo > 2.5 * PING) odZnovu(); else ws.send('ping');
}, PING);
