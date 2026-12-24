// Data v telefonu, sdílené změny a synchronizace upozornění se serverem.
import { dalsiTermin } from './cas.js';
import { volej } from './api.js';
import { Chyba, novyKod, proved, seznam as overSeznam, upozorneni as overUpozorneni } from './model.js';

const cti = (k, vychozi) => {
  try { return JSON.parse(localStorage.getItem(`seznamy_${k}`)) ?? vychozi; } catch { return vychozi; }
};
const zapis = (k, v) => localStorage.setItem(`seznamy_${k}`, JSON.stringify(v));

export const noveId = () => Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => b.toString(16).padStart(2, '0')).join('');

function vychoziJmeno() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Pixel/.test(ua)) return 'Pixel';
  return /Android/.test(ua) ? 'Android' : 'Počítač';
}

export const stav = {};
function nactiVse() {
  stav.seznamy = cti('seznamy', []);
  stav.upozorneni = cti('upozorneni', []);
  stav.nastaveni = {
    zarizeni: noveId(), jmeno: vychoziJmeno(), push: false, sub: null, prihlaseno: '',
    aktivni: null, zalozka: 'seznamy', splneneS: false, splneneU: false, skrytBanner: false,
    ...cti('nastaveni', {}),
  };
  // Kódy, které se mají na serveru smazat nebo odhlásit, až bude připojení.
  stav.uklid = cti('uklid', []);
  // Změny sdílených záznamů, které server ještě nepotvrdil: { uid, kod, typ, id, op }.
  stav.cekajici = cti('cekajici', []);
}
nactiVse();
zapis('nastaveni', stav.nastaveni);

let poslouchej = () => {};
export const priZmene = (f) => { poslouchej = f; };

export function uloz() {
  try {
    for (const k of ['seznamy', 'upozorneni', 'nastaveni', 'uklid', 'cekajici']) zapis(k, stav[k]);
  } catch {
    throw new Chyba('Do paměti telefonu se nepodařilo zapsat.');
  }
  poslouchej();
}
window.addEventListener('storage', (e) => {
  if (e.key?.startsWith('seznamy_')) { nactiVse(); poslouchej(); }
});

const kolekce = (typ) => (typ === 'seznam' ? stav.seznamy : stav.upozorneni);
// Po načtení z jiného panelu jsou v `stav` nové objekty; práce jde vždy přes id.
const najdi = (typ, id) => kolekce(typ).find((z) => z.id === id);
const vsechnySdilene = () => [
  ...stav.seznamy.map((z) => ['seznam', z]), ...stav.upozorneni.map((z) => ['upozorneni', z]),
].filter(([, z]) => z.sdilenyKod);

// --- sdílené záznamy ---
// Uložený záznam je poslední stav potvrzený serverem. Změny, které se teprve
// odesílají, jsou v `stav.cekajici` a přidávají se až při zobrazení.
const fronty = new Map(); // kód → poslední příslib; požadavky na jeden kód jdou po sobě

function poRade(kod, f) {
  const v = (fronty.get(kod) ?? Promise.resolve()).then(f);
  fronty.set(kod, v.catch(() => {}));
  return v;
}

export function zobrazeny(typ, z) {
  let v = z;
  for (const { kod, op } of stav.cekajici) {
    if (!z.sdilenyKod || kod !== z.sdilenyKod) continue;
    try { v = proved(typ, v, op, Date.now()); } catch { /* server ji odmítne také */ }
  }
  return v;
}

function prijmi(typ, id, odpoved) {
  const z = najdi(typ, id);
  if (!z) return;
  Object.assign(z, odpoved.data, { nacteno: Date.now(), potiz: null });
  if (odpoved.telefony) z.telefony = odpoved.telefony;
}

function oznacPotiz(typ, id, e) {
  const z = najdi(typ, id);
  if (z) z.potiz = e.status === 404 ? 'pryc' : 'sit';
}

// Změny provedené během vytváření kódu; po jeho vzniku se pošlou na server.
const priSdileni = new Map(); // id → [op]

export async function zmen(typ, id, op) {
  const z = najdi(typ, id);
  if (!z) return;
  const vysledek = proved(typ, zobrazeny(typ, z), op, Date.now()); // neplatný vstup skončí tady
  if (!z.sdilenyKod) {
    Object.assign(z, vysledek);
    priSdileni.get(id)?.push(op);
    uloz();
    if (typ === 'upozorneni') synchronizuj();
    return;
  }
  const zmena = { uid: noveId(), kod: z.sdilenyKod, typ, id, op };
  stav.cekajici.push(zmena);
  uloz();
  await odesli(zmena);
}

async function odesli({ uid, kod, typ, id, op }) {
  try {
    await poRade(kod, async () => {
      try {
        const { zarizeni, jmeno } = stav.nastaveni;
        prijmi(typ, id, await volej('POST', `sdilene/${kod}`, { ...op, od: { id: zarizeni, jmeno } }));
      } catch (e) {
        if (e.sit) oznacPotiz(typ, id, e);
        throw e;
      } finally {
        stav.cekajici = stav.cekajici.filter((x) => x.uid !== uid);
        uloz();
      }
    });
  } catch (e) {
    throw new Chyba(e.sit ? 'Změna se neuložila. Není připojení.' : `Změna se neuložila. ${e.message}`, e.status);
  }
}

// Po spuštění: změny, které nestihly odejít před zavřením aplikace.
export const dokonciZmeny = () => Promise.all(stav.cekajici.map(odesli));

export async function obnov(typ, id) {
  const z = najdi(typ, id);
  if (!z?.sdilenyKod) return;
  const kod = z.sdilenyKod;
  await poRade(kod, async () => {
    try { prijmi(typ, id, await volej('GET', `sdilene/${kod}`)); } catch (e) { oznacPotiz(typ, id, e); }
  });
  uloz();
}
export const obnovVse = () => Promise.all(vsechnySdilene().map(([typ, z]) => obnov(typ, z.id)));

// --- vznik a zánik ---
export function pridejSeznam(nazev) {
  const s = { id: noveId(), sdilenyKod: null, ...overSeznam({ nazev, polozky: [] }, Date.now()) };
  stav.seznamy.push(s);
  stav.nastaveni.aktivni = s.id;
  uloz();
}

export function pridejUpozorneni(v) {
  const u = { id: noveId(), sdilenyKod: null, pushKod: null, ...overUpozorneni(v, Date.now()) };
  stav.upozorneni.push(u);
  uloz();
  synchronizuj();
  return u.id;
}

export function odeber(typ, id) {
  const z = najdi(typ, id);
  if (!z) return;
  if (z.sdilenyKod) stav.uklid.push({ kod: z.sdilenyKod, akce: 'odhlasit' });
  if (z.pushKod) stav.uklid.push({ kod: z.pushKod, akce: 'smazat' });
  stav[typ === 'seznam' ? 'seznamy' : 'upozorneni'] = kolekce(typ).filter((x) => x.id !== id);
  uloz();
  synchronizuj();
}

export async function sdilej(typ, id) {
  // Upozornění už může mít na serveru kopii kvůli notifikaci; pak se sdílí ta.
  if (typ === 'upozorneni') await synchronizuj();
  let z = najdi(typ, id);
  if (!z || z.sdilenyKod || priSdileni.has(id)) return;
  if (z.pushKod) {
    if (z.synchr !== z.zmeneno) throw new Chyba('Není připojení k serveru.', 0);
    Object.assign(z, { sdilenyKod: z.pushKod, pushKod: null, nacteno: Date.now() });
    uloz();
  } else {
    const ops = [];
    priSdileni.set(id, ops);
    try {
      const { kod, data } = await volej('POST', 'sdilene', { typ, data: z });
      z = najdi(typ, id);
      if (!z) return; // mezitím smazáno
      Object.assign(z, data, { sdilenyKod: kod, nacteno: Date.now() });
    } finally {
      priSdileni.delete(id);
    }
    const odeslani = ops.map((op) => zmen(typ, id, op));
    uloz();
    await Promise.all(odeslani);
  }
  synchronizuj();
}

export async function pripoj(kod) {
  const uz = () => vsechnySdilene().filter(([, z]) => z.sdilenyKod === kod).map(([typ, z]) => ({ typ, z, nove: false }))[0];
  if (uz()) return uz();
  const { typ, data, telefony } = await volej('GET', `sdilene/${kod}`);
  if (uz()) return uz();
  const z = { id: noveId(), sdilenyKod: kod, ...data, telefony, nacteno: Date.now() };
  kolekce(typ).push(z);
  // Rychlé odebrání a nové připojení nesmí skončit odhlášením.
  stav.uklid = stav.uklid.filter((u) => u.kod !== kod);
  stav.nastaveni.prihlaseno = '';
  uloz();
  synchronizuj();
  return { typ, z, nove: true };
}

// Telefony, se kterými už tento telefon něco sdílí a které tenhle záznam ještě nemají.
export function znameTelefony(z) {
  const maji = new Set([stav.nastaveni.zarizeni, ...(z.telefony ?? []).map((t) => t.id)]);
  const zname = new Map();
  for (const [, jiny] of vsechnySdilene()) {
    for (const t of jiny.telefony ?? []) if (!maji.has(t.id)) zname.set(t.id, { ...t, pres: jiny.sdilenyKod });
  }
  return [...zname.values()];
}
export const posliTelefonu = (z, t) => volej('POST', 'poslat', {
  kod: z.sdilenyKod, pres: t.pres, komu: t.id, od: stav.nastaveni.jmeno,
});

// --- synchronizace ---
// Opakovaná upozornění jen v telefonu se posouvají tady, ostatní posouvá server.
export function posunProsla() {
  let zmena = false;
  for (const u of stav.upozorneni) {
    if (!u.sdilenyKod && !u.splneno && u.opakovani !== 'none' && u.kdy <= Date.now()) {
      u.kdy = dalsiTermin(u, Date.now());
      zmena = true;
    }
  }
  if (zmena) uloz();
}

// Potřebuje nesdílené upozornění na serveru kopii? Hotové a den staré už ne.
const potrebujeServer = (u) => !u.splneno
  && (u.opakovani !== 'none' || (u.kdy > Date.now() - 86400_000 && u.odeslano !== u.kdy));
const neodeslane = (u) => !u.sdilenyKod && potrebujeServer(u) && (!u.pushKod || u.synchr !== u.zmeneno);
const prebytecna = (u) => !u.sdilenyKod && u.pushKod && !potrebujeServer(u);

const kodyTelefonu = () => [...vsechnySdilene().map(([, z]) => z.sdilenyKod), ...stav.upozorneni.map((u) => u.pushKod)]
  .filter(Boolean).sort();
const otisk = () => JSON.stringify([stav.nastaveni.sub?.endpoint, stav.nastaveni.jmeno, kodyTelefonu()]);

export const jePrihlaseno = () => stav.nastaveni.prihlaseno === otisk();
export const cekaNaServer = (u) => neodeslane(u) || !jePrihlaseno();
const nedokonceno = () => stav.uklid.length > 0
  || (stav.nastaveni.push && stav.nastaveni.sub && (stav.upozorneni.some((u) => neodeslane(u) || prebytecna(u)) || !jePrihlaseno()));

let bezi = null;
let znovu = false;
// Notifikaci posílá server, takže nesdílené upozornění na něm potřebuje kopii pod
// vlastním kódem. Bez zapnutých notifikací upozornění telefon neopustí.
export function synchronizuj() {
  if (bezi) { znovu = true; return bezi; }
  bezi = (async () => {
    do {
      znovu = false;
      // Zámek platí napříč okny (aplikace na ploše a panel v Chromu mají společná data).
      const prace = async () => { nactiVse(); await jednaSynchronizace(); };
      await (navigator.locks ? navigator.locks.request('seznamy-sync', prace) : prace())
        .catch((e) => { if (!e.sit) console.warn(e.message); });
    } while (znovu);
    bezi = null;
    poslouchej();
  })();
  return bezi;
}

// Nedokončená synchronizace se zkouší znovu, po neúspěchu s delším odstupem.
let pokusOd = 0;
let odstup = 20_000;
export async function zkusZnovu() {
  if (!nedokonceno()) { odstup = 20_000; return; }
  if (Date.now() < pokusOd) return;
  await synchronizuj();
  if (nedokonceno()) { pokusOd = Date.now() + odstup; odstup = Math.min(odstup * 2, 600_000); }
}

async function ukliz() {
  for (const u of [...stav.uklid]) {
    try {
      if (u.akce === 'smazat') await volej('DELETE', `sdilene/${u.kod}`);
      else await volej('POST', 'odhlasit', { zarizeni: stav.nastaveni.zarizeni, kody: [u.kod] });
    } catch (e) {
      if (e.sit || e.status >= 500 || e.status === 409) throw e;
    }
    stav.uklid = stav.uklid.filter((x) => x.kod !== u.kod || x.akce !== u.akce);
    uloz();
  }
}

async function jednaSynchronizace() {
  await ukliz();
  if (!stav.nastaveni.push || !stav.nastaveni.sub) return;
  const telefon = () => {
    const { zarizeni, jmeno, sub } = stav.nastaveni;
    return { zarizeni, jmeno, sub };
  };

  for (const id of stav.upozorneni.map((u) => u.id)) {
    let u = najdi('upozorneni', id);
    if (!u) continue;
    if (prebytecna(u)) {
      stav.uklid.push({ kod: u.pushKod, akce: 'smazat' });
      u.pushKod = null;
      uloz();
    } else if (neodeslane(u)) {
      // Kód se uloží dřív, než odejde požadavek, takže opakování nevytvoří druhou kopii.
      u.pushKod ??= novyKod(crypto.getRandomValues(new Uint8Array(12)));
      uloz();
      const verze = u.zmeneno;
      try {
        await volej('POST', 'sdilene', { typ: 'upozorneni', kod: u.pushKod, data: u, telefon: telefon() });
      } catch (e) {
        if (e.sit || e.status >= 500) throw e;
        console.warn(e.message);
        continue;
      }
      u = najdi('upozorneni', id);
      if (u) { u.synchr = verze; uloz(); }
    }
  }
  await ukliz();

  if (!jePrihlaseno()) {
    const cil = otisk();
    const kody = kodyTelefonu();
    for (let i = 0; i < kody.length; i += 100) await volej('POST', 'push', { ...telefon(), kody: kody.slice(i, i + 100) });
    stav.nastaveni.prihlaseno = cil;
    uloz();
  }
}

export async function odhlasVse() {
  const sdilene = vsechnySdilene().map(([, z]) => ({ kod: z.sdilenyKod, akce: 'odhlasit' }));
  const soukrome = stav.upozorneni.filter((u) => u.pushKod).map((u) => ({ kod: u.pushKod, akce: 'smazat' }));
  for (const u of stav.upozorneni) {
    u.pushKod = null;
    // Uplynulé jednorázové se po novém zapnutí nesmí doručit znovu.
    if (!u.sdilenyKod && u.opakovani === 'none' && u.kdy <= Date.now()) u.odeslano = u.kdy;
  }
  Object.assign(stav.nastaveni, { push: false, sub: null, prihlaseno: '' });
  stav.uklid.push(...sdilene, ...soukrome);
  uloz();
  await synchronizuj();
}
