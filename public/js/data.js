// Data v telefonu, sdílené změny a synchronizace upozornění se serverem.
import { volej } from './api.js';
import { BARVY, Chyba, LIMITY, novyKod, posunTermin, ZNOVU_NEJDELE, proved, seznam as overSeznam, skupina as overSkupinu, upozorneni as overUpozorneni } from './model.js';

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

const KLICE = { seznam: 'seznamy', upozorneni: 'upozorneni', skupina: 'skupiny' };
export const stav = {};
function nactiVse() {
  // Skupina: { id, nazev, sdilenyKod, telefony, nacteno, potiz, aktivni }. Seznamy
  // a události na ni odkazují polem `skupina` a sdílení mají podle ní.
  stav.skupiny = cti('skupiny', []);
  stav.seznamy = cti('seznamy', []);
  stav.upozorneni = cti('upozorneni', []);
  stav.nastaveni = {
    zarizeni: noveId(), jmeno: vychoziJmeno(), push: false, sub: null, prihlaseno: '',
    zalozka: 'seznamy', skupina: null, skupinaU: null, splneneU: false, skrytBanner: false,
    ...cti('nastaveni', {}),
  };
  // Kódy, které se mají na serveru smazat nebo odhlásit, až bude připojení.
  stav.uklid = cti('uklid', []);
  // Změny sdílených záznamů, které server ještě nepotvrdil: { uid, kod, typ, id, op }.
  // Čekají i přes zavření aplikace a odcházejí v pořadí, v jakém vznikly.
  stav.cekajici = cti('cekajici', []);
  // Dřív přidané položky pro našeptávání: { seznam, typ, nazev, mnozstvi, jednotka, pocet, naposled }.
  stav.historie = cti('historie', []);
  vnorDoSkupin();
  rozdelMistni();
  for (const g of stav.skupiny) g.barva ??= volnaBarva(g.druh);
}

// Skupina patří seznamům, nebo událostem. Sdílená skupina z doby, kdy mohla mít obojí,
// druh nemá a do rozdělení na serveru je vidět na obou záložkách.
const jeDruhu = (g, druh) => !g.druh || !druh || g.druh === druh;
export const skupinyDruhu = (druh) => stav.skupiny.filter((g) => jeDruhu(g, druh));

// Barva, kterou mezi skupinami téhož druhu zatím nemá žádná, nebo ta nejméně použitá.
export function volnaBarva(druh) {
  const pouzito = BARVY.map((_, i) => skupinyDruhu(druh).filter((g) => g.barva === i).length);
  return pouzito.indexOf(Math.min(...pouzito));
}

const novaSkupina = (v) => ({ id: noveId(), sdilenyKod: null, telefony: [], potiz: null, zmeneno: 0, ...v });

// Data z doby před skupinami: každý seznam a každá sdílená událost dostane vlastní
// skupinu, nesdílené události jsou spolu v jedné. Id skupiny vychází z id záznamu,
// aby dvě okna nevytvořila každé svou. Pole `prevest` drží kód, pod kterým byl
// záznam sdílený; skupinu k němu přidělí server.
function vnorDoSkupin() {
  // Verze bez skupin uložila skupinu připojenou kódem mezi události.
  for (const x of stav.upozorneni.filter((u) => Array.isArray(u.cleni))) {
    if (!stav.skupiny.some((g) => g.sdilenyKod === x.sdilenyKod)) stav.skupiny.push(novaSkupina({ id: x.id, nazev: x.nazev, sdilenyKod: x.sdilenyKod }));
  }
  stav.upozorneni = stav.upozorneni.filter((u) => !Array.isArray(u.cleni));
  for (const z of [...stav.seznamy, ...stav.upozorneni]) {
    if (z.skupina) continue;
    const vlastni = z.polozky || z.sdilenyKod;
    z.skupina = vlastni ? `g${z.id}` : 'osobni';
    if (!stav.skupiny.some((g) => g.id === z.skupina)) {
      stav.skupiny.push(novaSkupina({
        id: z.skupina, nazev: vlastni ? z.nazev : 'Osobní', prevest: z.sdilenyKod ?? null,
        telefony: z.telefony ?? [], nacteno: z.nacteno, aktivni: z.id, druh: z.polozky ? 'seznam' : 'upozorneni',
      }));
    }
    if (z.id === stav.nastaveni.aktivni) stav.nastaveni.skupina = z.skupina;
  }
}

// Nesdílenou skupinu se seznamy i událostmi rozdělí rovnou telefon. Totéž platí pro
// neodeslaný záznam ve skupině druhého druhu. Id vychází z původní skupiny, aby dvě okna
// nevytvořila každé svou.
function rozdelMistni() {
  for (const g of [...stav.skupiny]) {
    if (!g.druh && jeSdilena(g)) continue;
    g.druh ??= !stav.seznamy.some((z) => z.skupina === g.id) && stav.upozorneni.some((z) => z.skupina === g.id) ? 'upozorneni' : 'seznam';
    const jiny = g.druh === 'seznam' ? 'upozorneni' : 'seznam';
    const id = `${g.id}${jiny[0]}`;
    for (const z of stav[KLICE[jiny]].filter((x) => x.skupina === g.id && !x.sdilenyKod)) {
      if (!stav.skupiny.some((x) => x.id === id)) stav.skupiny.push(novaSkupina({ id, nazev: g.nazev, barva: g.barva, druh: jiny }));
      z.skupina = id;
      for (const k of ['odesilani', 'odmitnuto']) delete z[k];
      if (stav.nastaveni.skupinaU === g.id && jiny === 'upozorneni') stav.nastaveni.skupinaU = id;
    }
  }
}

let poslouchej = () => {};
export const priZmene = (f) => { poslouchej = f; };
// Chyba změny, která se odesílá na pozadí a nikdo na ni nečeká.
let nahlas = (e) => console.warn(e.message);
export const priChybe = (f) => { nahlas = f; };

export function uloz() {
  try {
    for (const k of ['skupiny', 'seznamy', 'upozorneni', 'nastaveni', 'uklid', 'cekajici', 'historie']) zapis(k, stav[k]);
  } catch {
    throw new Chyba('Do paměti telefonu se nepodařilo zapsat.');
  }
  poslouchej();
}
nactiVse();
uloz();
window.addEventListener('storage', (e) => {
  if (e.key?.startsWith('seznamy_')) { nactiVse(); poslouchej(); }
});

const kolekce = (typ) => stav[KLICE[typ]];
// Po načtení z jiného panelu jsou v `stav` nové objekty; práce jde vždy přes id.
const najdi = (typ, id) => kolekce(typ).find((z) => z.id === id);
export const skupinaZaznamu = (z) => najdi('skupina', z.skupina);
export const clenove = (id) => [
  ...stav.seznamy.map((z) => ({ typ: 'seznam', z })), ...stav.upozorneni.map((z) => ({ typ: 'upozorneni', z })),
].filter(({ z }) => z.skupina === id);
const podleKodu = (kod) => [
  ...stav.skupiny.map((z) => ({ typ: 'skupina', z })), ...stav.skupiny.flatMap((g) => clenove(g.id)),
].find(({ z }) => z.sdilenyKod === kod);
export function kodSkupiny(g) { return g?.sdilenyKod ?? g?.prevest ?? null; }
export function jeSdilena(g) { return Boolean(kodSkupiny(g)); }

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

// Stav ze serveru. Odpovědi na různé kódy se mohou předběhnout, starší se zahodí.
// Druh skupiny se nepřebírá: dokud ho telefon nemá, čeká ho ještě rozdělení.
function prevezmi(z, { cleni, druh, udalosti, ...data }) {
  if ((data.zmeneno ?? 0) >= (z.zmeneno ?? 0)) Object.assign(z, data);
}
const skupinaOd = (typ, z) => (typ === 'skupina' ? z : skupinaZaznamu(z));

function prijmi(typ, id, kod, { data }) {
  const z = najdi(typ, id);
  if (z?.sdilenyKod !== kod) return; // mezitím smazáno nebo přesunuto mezi nesdílené
  prevezmi(z, data);
  const g = skupinaOd(typ, z);
  if (g) Object.assign(g, { nacteno: Date.now(), potiz: null });
}

function oznacPotiz(typ, id, e) {
  const z = najdi(typ, id);
  const g = z && skupinaOd(typ, z);
  if (g) g.potiz = e.status === 404 ? 'pryc' : 'sit';
}

const neprevedena = () => new Chyba('Skupina se zatím nepřipravila na serveru. Není připojení.', 0);

// Změna je hned vidět a na server odchází na pozadí. Bez připojení počká. Neplatný vstup
// skončí chybou tady, odmítnutí serverem ohlásí `nahlas`.
export async function zmen(typ, id, op) {
  const z = najdi(typ, id);
  if (!z) return;
  if (typ === 'skupina' && z.prevest) throw neprevedena();
  if (['pridat', 'vratit'].includes(op.op)) delete z.vyprazdneno;
  if (['splnit', 'splnitVse', 'vyridit'].includes(op.op)) op = { ...op, jmeno: stav.nastaveni.jmeno };
  if (z.sdilenyKod && ['splnit', 'misto'].includes(op.op)) op = { ...op, jmeno: stav.nastaveni.jmeno, zarizeni: stav.nastaveni.zarizeni };
  const vysledek = proved(typ, zobrazeny(typ, z), op, Date.now());
  if (!z.sdilenyKod) {
    Object.assign(z, vysledek);
    z.odesilani?.ops.push(op);
    uloz();
    if (typ === 'upozorneni') synchronizuj();
    return;
  }
  stav.cekajici.push({ uid: noveId(), kod: z.sdilenyKod, typ, id, op, vznik: Date.now() });
  uloz();
  odesliZmeny(z.sdilenyKod).catch(() => {}); // zůstala ve frontě
}

const prechodna = (e) => e.sit || e.status >= 500 || e.status === 409;

// Odešle čekající změny jednoho záznamu, jednu po druhé. Výpadek frontu zastaví a skončí
// chybou. Zámek hlídá, aby dvě okna neposílala tutéž změnu.
const odesliZmeny = (kod) => poRade(kod, () => zamek(`seznamy-zmeny-${kod}`, async () => {
  for (;;) {
    const zmena = stav.cekajici.find((x) => x.kod === kod);
    if (!zmena) return;
    const { uid, typ, id, op, vznik } = zmena;
    const { zarizeni, jmeno } = stav.nastaveni;
    let odmitnuto = null;
    try {
      prijmi(typ, id, kod, await volej('POST', `sdilene/${kod}`, { ...op, od: { id: zarizeni, jmeno }, stari: Math.max(0, Date.now() - (vznik ?? Date.now())) }));
    } catch (e) {
      const ve = stav.cekajici.find((x) => x.uid === uid);
      // Chyba serveru, která se drží jediné změny, nesmí frontu zastavit navždy.
      if (ve && e.status === 500) ve.selhani = (ve.selhani ?? 0) + 1;
      if (prechodna(e) && !(ve?.selhani >= 10)) {
        oznacPotiz(typ, id, e);
        uloz();
        throw e;
      }
      odmitnuto = e;
    }
    stav.cekajici = stav.cekajici.filter((x) => x.uid !== uid);
    uloz();
    if (odmitnuto) ohlasOdmitnuti(op, odmitnuto);
  }
}));

// Dotaz „Kde jsi?“ má smysl jen hned, proto bez připojení nečeká a skončí chybou. Vrátí počet
// telefonů, kam přišla notifikace, nebo undefined, když týž dotaz odešel před chvílí.
export function zeptejSe(id) {
  const kod = najdi('seznam', id).sdilenyKod;
  return poRade(kod, async () => {
    const { zarizeni, jmeno } = stav.nastaveni;
    const odpoved = await volej('POST', `sdilene/${kod}`, { op: 'kde', od: { id: zarizeni, jmeno } });
    prijmi('seznam', id, kod, odpoved);
    uloz();
    return odpoved.doruceno;
  });
}

// Odškrtnutí nebo smazání něčeho, co mezitím smazal někdo jiný, nikomu nechybí.
function ohlasOdmitnuti(op, e) {
  if (e.status === 404 && ['splnit', 'vyridit', 'smazat', 'vyprazdnit'].includes(op.op)) return;
  nahlas(new Chyba(`${op.op === 'pridat' ? `„${op.polozka.nazev}“ se nepřidalo.` : 'Změna se neuložila.'} ${e.message}`));
}

// Kolik změn ve skupině čeká na připojení.
export function cekaZmen(g) {
  const kody = new Set([g.sdilenyKod, ...clenove(g.id).map(({ z }) => z.sdilenyKod)].filter(Boolean));
  return stav.cekajici.filter((x) => kody.has(x.kod)).length;
}

// Obsah skupiny ze serveru: nové záznamy přibudou, smazané zmizí.
function prijmiSkupinu(g, { data, telefony, obsah }) {
  prevezmi(g, data);
  Object.assign(g, { telefony, nacteno: Date.now(), potiz: null });
  const mazane = new Set(stav.uklid.filter((u) => u.akce === 'smazat').map((u) => u.kod));
  for (const { kod, typ, data: d } of obsah) {
    if (mazane.has(kod) || kolekce(typ).some((z) => z.odesilani?.kod === kod)) continue;
    const z = kolekce(typ).find((x) => x.sdilenyKod === kod);
    if (z) { prevezmi(z, d); z.skupina = g.id; } else kolekce(typ).push({ id: noveId(), skupina: g.id, sdilenyKod: kod, ...d });
  }
  const kody = new Set(obsah.map((c) => c.kod));
  for (const typ of ['seznam', 'upozorneni']) {
    stav[KLICE[typ]] = kolekce(typ).filter((z) => z.skupina !== g.id || !z.sdilenyKod || kody.has(z.sdilenyKod));
  }
}

export async function obnov(id) {
  const kod = najdi('skupina', id)?.sdilenyKod;
  if (!kod) return;
  let bezBarvy = false;
  await poRade(kod, async () => {
    try {
      const odpoved = await volej('GET', `sdilene/${kod}`);
      const g = najdi('skupina', id);
      if (g) prijmiSkupinu(g, odpoved);
      bezBarvy = odpoved.data.barva === undefined;
    } catch (e) { oznacPotiz('skupina', id, e); }
  });
  uloz();
  // Server zase odpovídá, takže není proč čekat na další pokus.
  if (stav.cekajici.length && !najdi('skupina', id)?.potiz) synchronizuj();
  // Skupina z doby před barvami: barva se uloží na server, aby ji měly všechny telefony stejnou.
  const g = bezBarvy && najdi('skupina', id);
  if (g) zmen('skupina', id, { op: 'barva', barva: g.barva, jenNova: true }).catch((e) => console.warn(e.message));
}
export const obnovVse = () => Promise.all(stav.skupiny.map((g) => obnov(g.id)));

// --- vznik a zánik ---
export function pridejSkupinu(nazev, druh, barva = volnaBarva(druh)) {
  const g = novaSkupina(overSkupinu({ nazev, druh, barva }, Date.now()));
  delete g.cleni;
  stav.skupiny.push(g);
  uloz();
  return g.id;
}

// Smazání položky (smer -1) použití odečte, takže se překlep nenabízí.
export function zapamatuj(seznam, { nazev, mnozstvi, jednotka }, smer = 1) {
  const z = stav.historie.find((x) => x.seznam === seznam && x.nazev === nazev);
  if (z) Object.assign(z, { pocet: z.pocet + smer, ...(smer > 0 && { mnozstvi, jednotka, naposled: Date.now() }) });
  else if (smer > 0) stav.historie.push({ seznam, typ: najdi('seznam', seznam)?.typ, nazev, mnozstvi, jednotka, pocet: 1, naposled: Date.now() });
  stav.historie = stav.historie.filter((x) => x.pocet > 0).sort((a, b) => b.naposled - a.naposled).slice(0, 400);
  uloz();
}

// Našeptává se jen ze seznamů stejného typu. Uložený typ platí pro už smazané seznamy.
export const historieTypu = (typ) => stav.historie.filter((x) => (najdi('seznam', x.seznam)?.typ ?? x.typ ?? 'nakup') === typ);

export function vyberSeznam(id) {
  const g = najdi('seznam', id) && skupinaZaznamu(najdi('seznam', id));
  if (!g) return;
  g.aktivni = id;
  stav.nastaveni.skupina = g.id;
  uloz();
}

// Podle kterého obchodu se řadí regály, si volí každý telefon sám.
export function vyberObchod(id, obchod) {
  const s = najdi('seznam', id);
  if (s) { s.obchod = obchod; uloz(); }
}

// Právě vyprázdněný seznam nabízí smazání, dokud se nabídka neodmítne nebo něco nepřibude.
export function oznacVyprazdneny(id, ano) {
  const s = najdi('seznam', id);
  if (!s) return;
  if (ano) s.vyprazdneno = true; else delete s.vyprazdneno;
  uloz();
}

function overMisto(skupina, pridat = 1) {
  if (clenove(skupina).length + pridat > LIMITY.clenu) {
    throw new Chyba(`Skupina má nejvýš ${LIMITY.clenu} seznamů a událostí. Místo uvolní smazání splněných.`);
  }
}

// Nový záznam je hned v telefonu. Do sdílené skupiny ho odešle synchronizace.
export function pridejSeznam(nazev, skupina, typ) {
  overMisto(skupina);
  const s = { id: noveId(), skupina, sdilenyKod: null, ...overSeznam({ nazev, typ, polozky: [] }, Date.now()) };
  stav.seznamy.push(s);
  vyberSeznam(s.id);
  synchronizuj();
}

// Uloží na server kopii seznamu v současném stavu a vrátí její kód. Se seznamem dál nesouvisí.
export async function vytvorKopii(id) {
  const { nazev, typ, polozky, obchody, vazby } = zobrazeny('seznam', najdi('seznam', id));
  return (await volej('POST', 'kopie', { nazev, typ, polozky, obchody, vazby })).kod;
}

// Seznam z odkazu na kopii. Přidá se do nesdílené skupiny, aby zůstal jen v tomto telefonu.
// Opakované otevření odkazu druhý nevytvoří.
export async function pridejKopii(kod) {
  const uz = () => {
    const s = stav.seznamy.find((x) => x.kopieZ === kod);
    if (s) vyberSeznam(s.id);
    return s && { nazev: zobrazeny('seznam', s).nazev, nove: false };
  };
  const je = uz();
  if (je) return je;
  const { data } = await volej('GET', `kopie/${kod}`);
  const mezitim = uz();
  if (mezitim) return mezitim;
  const polozky = data.polozky.map((p) => ({ ...p, key: noveId() }));
  const novy = overSeznam({ ...data, polozky }, Date.now());
  const volne = skupinyDruhu('seznam').filter((g) => !jeSdilena(g) && clenove(g.id).length < LIMITY.clenu);
  const skupina = (volne.find((g) => g.id === stav.nastaveni.skupina) ?? volne[0])?.id ?? pridejSkupinu('Osobní', 'seznam');
  const s = { id: noveId(), skupina, sdilenyKod: null, kopieZ: kod, ...novy };
  stav.seznamy.push(s);
  vyberSeznam(s.id);
  return { nazev: s.nazev, nove: true };
}

export function pridejUpozorneni(v, skupina) {
  if (skupina) overMisto(skupina);
  const data = overUpozorneni(v, Date.now());
  const u = { id: noveId(), skupina: skupina ?? pridejSkupinu('Osobní', 'upozorneni'), sdilenyKod: null, pushKod: null, ...data };
  stav.upozorneni.push(u);
  uloz();
  synchronizuj();
}

// Co je ze záznamu na serveru a má se s ním smazat.
function naServeru(z) {
  const g = skupinaZaznamu(z);
  if (z.sdilenyKod && g?.prevest) throw neprevedena();
  return [z.sdilenyKod, z.odesilani?.kod].filter(Boolean).map((kod) => ({ kod, akce: 'smazat', skupina: g?.sdilenyKod }));
}

export function odeber(typ, id) {
  const z = najdi(typ, id);
  if (!z) return;
  stav.uklid.push(...naServeru(z));
  if (z.pushKod) stav.uklid.push({ kod: z.pushKod, akce: 'smazat' });
  stav.cekajici = stav.cekajici.filter((x) => x.kod !== z.sdilenyKod);
  stav[KLICE[typ]] = kolekce(typ).filter((x) => x.id !== id);
  uloz();
  synchronizuj();
}

// Ve sdílené skupině zůstane obsah ostatním, z nesdílené zmizí úplně.
export function odeberSkupinu(id) {
  const g = najdi('skupina', id);
  if (!g) return;
  if (jeSdilena(g)) stav.uklid.push({ kod: kodSkupiny(g), akce: 'odhlasit' });
  for (const { z } of clenove(id)) if (z.pushKod) stav.uklid.push({ kod: z.pushKod, akce: 'smazat' });
  for (const typ of ['seznam', 'upozorneni']) stav[KLICE[typ]] = kolekce(typ).filter((z) => z.skupina !== id);
  stav.skupiny = stav.skupiny.filter((x) => x.id !== id);
  uloz();
  synchronizuj();
}

// Událost, která proběhla ještě jako nesdílená, se po sdílení neoznamuje. Když má
// kopii na serveru, ví o doručení server.
function oznacProbehlou(u) {
  if (u.opakovani === 'none' && !u.sdilenyKod && !u.pushKod && !u.odesilani && u.kdy <= Date.now()) u.odeslano = u.kdy;
}

// Přesun do jiné skupiny. Sdílený záznam přesouvá server, takže se neztratí nic, co
// do něj mezitím zapsal jiný telefon; bez připojení proto nejde. Vrátí id záznamu.
export async function presun(typ, id, skupina) {
  const z = najdi(typ, id);
  const cil = najdi('skupina', skupina);
  if (!z || !cil || z.skupina === skupina) return id;
  overMisto(skupina);
  const kod = z.sdilenyKod;
  if (kod) {
    if (skupinaZaznamu(z).prevest || cil.prevest) throw neprevedena();
    try {
      await (cil.sdilenyKod ? presunNaServeru(typ, id, cil.sdilenyKod) : vezmiZeServeru(typ, id, skupina));
    } catch (e) {
      if (e.status === 404) throw new Chyba('Záznam mezitím někdo smazal.', 404);
      throw prechodna(e) ? new Chyba('Přesun ze sdílené skupiny potřebuje připojení.', 0) : e;
    }
  } else {
    // V telefonu je jediná platná podoba; do sdílené skupiny ji odešle synchronizace.
    if (typ === 'upozorneni') oznacProbehlou(z);
    stav.uklid.push(...naServeru(z));
  }
  let v = najdi(typ, id);
  if (!v && kod) {
    // Načtení původní skupiny ho mezitím odebralo; v nové už je.
    await obnov(skupina);
    v = kolekce(typ).find((x) => x.sdilenyKod === kod);
  }
  if (!v) return id;
  v.skupina = skupina;
  for (const k of ['odesilani', 'odmitnuto']) delete v[k];
  const g = najdi('skupina', skupina);
  if (typ === 'seznam' && g) g.aktivni = v.id;
  uloz();
  synchronizuj();
  return v.id;
}

function presunNaServeru(typ, id, cil) {
  const kod = najdi(typ, id).sdilenyKod;
  const { zarizeni, jmeno } = stav.nastaveni;
  return poRade(cil, async () => {
    const { data } = await volej('POST', 'presun', { kod, skupina: cil, od: { id: zarizeni, jmeno } });
    const z = najdi(typ, id);
    if (z) prevezmi(z, data);
  });
}

// Ze sdílené skupiny do nesdílené: na serveru se záznam smaže a dál žije jen tady.
async function vezmiZeServeru(typ, id, cil) {
  const { sdilenyKod: kod, skupina } = najdi(typ, id);
  await odesliZmeny(kod); // rozdělané změny se nejdřív uloží
  await obnov(skupina);
  if (najdi('skupina', skupina)?.potiz) throw new Chyba('Není připojení k serveru.', 503);
  let z = najdi(typ, id);
  if (!z) throw new Chyba('Pod tímto kódem nic není.', 404);
  // Čerstvá kopie se uloží dřív, než se začne mazat. Zavření aplikace nebo ztracená
  // odpověď tak nechá záznam v telefonu a smazání zopakuje synchronizace.
  const g = najdi('skupina', skupina).sdilenyKod;
  const zmeneno = Date.now();
  Object.assign(z, { skupina: cil, sdilenyKod: null, zmeneno });
  stav.uklid.push({ kod, akce: 'smazat', skupina: g });
  uloz();
  try {
    const { data } = await poRade(g, () => volej('DELETE', `sdilene/${kod}`));
    stav.uklid = stav.uklid.filter((u) => u.kod !== kod);
    z = najdi(typ, id);
    // Server vrací poslední stav, tedy i změnu, která přišla těsně před smazáním.
    if (z && data && z.zmeneno === zmeneno) Object.assign(z, data, { zmeneno: Date.now() });
  } catch (e) { console.warn(e.message); }
}

export async function sdilejSkupinu(id) {
  if (najdi('skupina', id)?.prevest) {
    await synchronizuj();
    if (najdi('skupina', id)?.prevest) throw neprevedena();
  }
  // Druhé klepnutí nebo druhé okno počká a najde kód už vytvořený.
  await podZamkem(async () => {
    let g = najdi('skupina', id);
    if (!g || g.sdilenyKod) return;
    overMisto(id, 0);
    const { nazev, barva, druh } = g;
    const { kod, data } = await volej('POST', 'sdilene', { typ: 'skupina', data: { nazev, barva, druh } });
    g = najdi('skupina', id);
    if (!g) return; // mezitím smazáno
    const mezitim = [
      g.nazev !== nazev && { op: 'prejmenovat', nazev: g.nazev }, g.barva !== barva && { op: 'barva', barva: g.barva },
    ].filter(Boolean).map((op) => ({ uid: noveId(), kod, typ: 'skupina', id, op }));
    Object.assign(g, { nazev, barva, sdilenyKod: kod, zmeneno: data.zmeneno, nacteno: Date.now() });
    stav.cekajici.push(...mezitim);
    for (const { typ, z } of clenove(id)) if (typ === 'upozorneni') oznacProbehlou(z);
    uloz();
  });
  await synchronizuj(); // odešle seznamy a události skupiny
}

// Načte skupinu ze serveru do telefonu. Skupina, která na svůj kód teprve čekala,
// se s ní spojí. S `jenCekajici` se nic nezakládá: skupina mohla být mezitím opuštěná.
const pripojSkupinu = (kod, jenCekajici = false) => poRade(kod, async () => {
  const odpoved = await volej('GET', `sdilene/${kod}`);
  const kody = new Set(odpoved.data.cleni.map((c) => c.kod));
  const cekaly = stav.skupiny.filter((g) => g.prevest && kody.has(g.prevest));
  let g = stav.skupiny.find((x) => x.sdilenyKod === kod);
  const nove = !g && !cekaly.length;
  if (nove && jenCekajici) return false;
  if (!g) {
    g = cekaly.shift() ?? novaSkupina({ nazev: odpoved.data.nazev, barva: volnaBarva(odpoved.data.druh) });
    Object.assign(g, { sdilenyKod: kod, prevest: null, zmeneno: 0, druh: odpoved.data.druh });
  }
  if (nove) {
    stav.skupiny.push(g);
    // Rychlé opuštění a nové připojení nesmí skončit odhlášením.
    stav.uklid = stav.uklid.filter((u) => u.kod !== kod);
    stav.nastaveni.prihlaseno = '';
  }
  for (const x of cekaly) {
    for (const { z } of clenove(x.id)) z.skupina = g.id;
    if (stav.nastaveni.skupina === x.id) stav.nastaveni.skupina = g.id;
    stav.skupiny = stav.skupiny.filter((y) => y !== x);
  }
  prijmiSkupinu(g, odpoved);
  uloz();
  return nove;
});

// Kód může patřit skupině, nebo seznamu či události v ní (odkaz z notifikace
// a kódy vydané před zavedením skupin). Připojí se vždy celá skupina.
export async function pripoj(kod) {
  const uz = podleKodu(kod);
  if (uz) return { ...uz, nove: false };
  const { typ, skupina } = await volej('GET', `sdilene/${kod}`);
  const nove = await pripojSkupinu(typ === 'skupina' ? kod : skupina ?? (await volej('POST', 'prevest', { kod })).kod);
  synchronizuj();
  const v = podleKodu(kod);
  if (!v) throw new Chyba('Záznam mezitím někdo smazal.');
  return { ...v, nove };
}

// Telefony, se kterými už tento telefon něco sdílí a které tuhle skupinu ještě nemají.
export function znameTelefony(g) {
  const maji = new Set([stav.nastaveni.zarizeni, ...g.telefony.map((t) => t.id)]);
  const zname = new Map();
  for (const jina of stav.skupiny.filter(jeSdilena)) {
    for (const t of jina.telefony) if (!maji.has(t.id)) zname.set(t.id, { ...t, pres: kodSkupiny(jina) });
  }
  return [...zname.values()];
}
export const posliTelefonu = (g, t) => volej('POST', 'poslat', {
  kod: g.sdilenyKod, pres: t.pres, komu: t.id, od: stav.nastaveni.jmeno,
});

// --- synchronizace ---
// Opakovaná upozornění jen v telefonu se posouvají tady, ostatní posouvá server.
// Nastalý termín zůstává nevyřízený, dokud ho někdo neodškrtne.
export function posunProsla() {
  let zmena = false;
  for (const u of stav.upozorneni) {
    if (!u.sdilenyKod && !u.splneno && u.opakovani !== 'none' && u.kdy <= Date.now()) {
      posunTermin(u, Date.now());
      zmena = true;
    }
  }
  if (zmena) uloz();
}

// Potřebuje nesdílené upozornění na serveru kopii? Hotové a den staré už ne, když se
// nepřipomíná do odškrtnutí.
const potrebujeServer = (u) => !u.splneno
  && (u.opakovani !== 'none' || (u.kdy > Date.now() - 86400_000 && u.odeslano !== u.kdy)
    || (u.znovu && u.kdy > Date.now() - ZNOVU_NEJDELE));
const mistni = (u) => !u.sdilenyKod && !jeSdilena(skupinaZaznamu(u));
const neodeslane = (u) => mistni(u) && potrebujeServer(u) && (!u.pushKod || u.synchr !== u.zmeneno);
const prebytecna = (u) => mistni(u) && u.pushKod && !potrebujeServer(u);

const kodyTelefonu = () => [...stav.skupiny.map(kodSkupiny), ...stav.upozorneni.map((u) => u.pushKod)]
  .filter(Boolean).sort();
const otisk = () => JSON.stringify([stav.nastaveni.sub?.endpoint, stav.nastaveni.jmeno, kodyTelefonu()]);

export const sdileneKody = () => stav.skupiny.map((g) => g.sdilenyKod).filter(Boolean);
export const jePrihlaseno = () => stav.nastaveni.prihlaseno === otisk();
// Seznam nebo událost, které do sdílené skupiny ještě neodešly.
export const cekaNaOdeslani = (z) => !z.sdilenyKod && jeSdilena(skupinaZaznamu(z));
export const cekaNaServer = (u) => neodeslane(u) || !jePrihlaseno();
const nedokonceno = () => stav.uklid.length > 0 || stav.skupiny.some((g) => g.prevest || nerozdelena(g))
  || stav.cekajici.length > 0 || [...stav.seznamy, ...stav.upozorneni].some(cekaNaOdeslani)
  || (stav.nastaveni.push && stav.nastaveni.sub && (stav.upozorneni.some((u) => neodeslane(u) || prebytecna(u)) || !jePrihlaseno()));

// Zámek platí napříč okny (aplikace na ploše a panel v Chromu mají společná data).
function zamek(nazev, f) {
  const prace = async () => { nactiVse(); await f(); };
  return navigator.locks ? navigator.locks.request(nazev, prace) : prace();
}
const podZamkem = (f) => zamek('seznamy-sync', f);

let bezi = null;
let znovu = false;
// Notifikaci posílá server, takže nesdílené upozornění na něm potřebuje kopii pod
// vlastním kódem. Bez zapnutých notifikací upozornění telefon neopustí.
export function synchronizuj() {
  if (bezi) { znovu = true; return bezi; }
  bezi = (async () => {
    do {
      znovu = false;
      await podZamkem(jednaSynchronizace)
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
      if (u.akce === 'smazat') await poRade(u.skupina ?? u.kod, () => volej('DELETE', `sdilene/${u.kod}`));
      else await volej('POST', 'odhlasit', { zarizeni: stav.nastaveni.zarizeni, kody: [u.kod] });
    } catch (e) {
      if (prechodna(e)) throw e;
    }
    stav.uklid = stav.uklid.filter((x) => x.kod !== u.kod || x.akce !== u.akce);
    uloz();
  }
}

// Skupiny vzniklé z dříve sdílených záznamů: kód jim přidělí server, takže ho
// všechny telefony dostanou stejný.
async function prevedSkupiny() {
  for (const { id, prevest: kod } of stav.skupiny.filter((g) => g.prevest)) {
    try {
      await pripojSkupinu((await volej('POST', 'prevest', { kod })).kod, true);
    } catch (e) {
      if (prechodna(e)) { oznacPotiz('skupina', id, e); uloz(); throw e; }
      const pryc = e.status === 404 && await volej('GET', `sdilene/${kod}`).then(() => false, (x) => x.status === 404);
      if (!pryc) { console.warn(e.message); continue; }
      // Někdo s novější verzí ho mezitím smazal nebo přesunul do jiné skupiny.
      // Ponechaná kopie by byla zastaralá a událost by se ohlašovala dvakrát.
      const smazany = clenove(id).find(({ z }) => z.sdilenyKod === kod);
      for (const typ of ['seznam', 'upozorneni']) stav[KLICE[typ]] = kolekce(typ).filter((z) => z.skupina !== id || z.sdilenyKod !== kod);
      const g = najdi('skupina', id);
      if (g) Object.assign(g, { prevest: null, telefony: [], potiz: null });
      if (!clenove(id).length) stav.skupiny = stav.skupiny.filter((x) => x.id !== id);
      uloz();
      if (smazany) nahlas(new Chyba(`„${smazany.z.nazev}“ mezitím někdo smazal nebo přesunul do jiné skupiny.`));
    }
  }
}

// Sdílená skupina z doby, kdy mohla mít seznamy i události: rozdělí ji server, aby
// všechny telefony dostaly stejnou skupinu událostí. Připojí se k ní jen ty, které obojí
// měly; kdo dostane kód až potom, dostane jen jeden druh.
const nerozdelena = (g) => g.sdilenyKod && !g.druh && g.potiz !== 'pryc';
async function rozdelSkupiny() {
  for (const { id, sdilenyKod: kod } of stav.skupiny.filter(nerozdelena)) {
    try {
      const { druh, udalosti } = await poRade(kod, () => volej('POST', 'rozdelit', { kod }));
      if (udalosti) {
        await pripojSkupinu(udalosti);
        const nova = stav.skupiny.find((g) => g.sdilenyKod === udalosti);
        // Události, které ještě neodešly, patří také do nové skupiny.
        for (const u of stav.upozorneni) if (u.skupina === id) { u.skupina = nova.id; delete u.odmitnuto; }
        if (stav.nastaveni.skupinaU === id) stav.nastaveni.skupinaU = nova.id;
      }
      const g = najdi('skupina', id);
      if (g) g.druh = druh;
      rozdelMistni();
      uloz();
    } catch (e) {
      if (prechodna(e)) { oznacPotiz('skupina', id, e); uloz(); throw e; }
      if (e.status === 404) { oznacPotiz('skupina', id, e); uloz(); }
      console.warn(e.message);
    }
  }
}

const POLE_UDALOSTI = ['zacatek', 'opakovani', 'pasmo', 'splneno', 'odeslano', 'kdy', 'nevyrizeno', 'odlozeno', 'predem', 'znovu', 'poznamka', 'kdo', 'splnil'];

// Odešle do sdílené skupiny seznam nebo událost, které v ní vznikly v telefonu.
// Kód i obsah se uloží před prvním pokusem, takže opakování nevytvoří druhý záznam,
// a změny provedené mezitím se pošlou až po něm.
async function odesliZaznam(typ, id) {
  let z = najdi(typ, id);
  const g = z && skupinaZaznamu(z);
  if (!g?.sdilenyKod || z.sdilenyKod) return;
  if (!z.odesilani) {
    const { nazev, typ: druh, polozky, obchody, vazby, ...u } = structuredClone(z);
    z.odesilani = {
      kod: novyKod(crypto.getRandomValues(new Uint8Array(12))), ops: [],
      data: typ === 'seznam' ? { nazev, typ: druh, polozky, obchody, vazby } : { nazev, ...Object.fromEntries(POLE_UDALOSTI.map((k) => [k, u[k]])) },
    };
    uloz();
  }
  const { kod, data } = z.odesilani;
  const { zarizeni, jmeno } = stav.nastaveni;
  await poRade(g.sdilenyKod, async () => {
    const odpoved = await volej('POST', 'sdilene', {
      typ, kod, skupina: g.sdilenyKod, data, pushKod: z.pushKod ?? undefined, od: { id: zarizeni, jmeno },
    });
    z = najdi(typ, id);
    if (z?.odesilani?.kod !== kod) return; // mezitím smazáno nebo přesunuto, uklidí se zvlášť
    const zmeny = z.odesilani.ops.map((op) => ({ uid: noveId(), kod, typ, id, op }));
    for (const k of ['odesilani', 'odmitnuto']) delete z[k];
    Object.assign(z, odpoved.data, { sdilenyKod: kod });
    if (typ === 'upozorneni') z.pushKod = null;
    stav.cekajici.push(...zmeny);
    uloz();
  });
}

async function jednaSynchronizace() {
  await prevedSkupiny();
  await rozdelSkupiny();
  await ukliz();
  for (const typ of ['seznam', 'upozorneni']) {
    for (const { id } of kolekce(typ).filter(cekaNaOdeslani)) {
      try { await odesliZaznam(typ, id); } catch (e) {
        if (prechodna(e)) { oznacPotiz(typ, id, e); uloz(); throw e; }
        const z = najdi(typ, id);
        if (z) { z.odmitnuto = e.message; uloz(); }
      }
    }
  }
  for (const kod of new Set(stav.cekajici.map((x) => x.kod))) await odesliZmeny(kod);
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
  const sdilene = stav.skupiny.filter(jeSdilena).map((g) => ({ kod: kodSkupiny(g), akce: 'odhlasit' }));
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
