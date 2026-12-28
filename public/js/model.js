// Pravidla pro data a jejich změny. Stejný kód běží v telefonu i na serveru,
// takže obě strany dojdou ke stejnému výsledku.
import { dalsiTermin, platnePasmo, rozeberOpakovani } from './cas.js';

export const LIMITY = {
  nazev: 100, poznamka: 100, jednotka: 12, mnozstvi: 99999, polozek: 500, clenu: 200, telefonu: 20, kodu: 200, telo: 400_000,
};
export const JEDNOTKY = ['ks', 'g', 'kg', 'ml', 'l', 'bal.'];
export const OPAKOVANI = {
  none: 'Bez opakování', denne: 'Denně', '1t:12345': 'V pracovní dny', tydne: 'Týdně',
  '2t': 'Každé 2 týdny', mesicne: 'Měsíčně', '1r': 'Ročně',
};
// Barvy skupin; ukládá se pořadí, odstíny pro světlý a tmavý režim jsou ve style.css.
export const BARVY = ['Modrá', 'Zelená', 'Fialová', 'Oranžová', 'Tyrkysová', 'Růžová', 'Okrová', 'Šedá'];
export const DRUHY = ['seznam', 'upozorneni'];
export const DNY = ['po', 'út', 'st', 'čt', 'pá', 'so', 'ne'];
export const plural = (n, one, few, many) => (n === 1 ? one : n >= 2 && n <= 4 ? few : many);

export function popisOpakovani(o) {
  if (Object.hasOwn(OPAKOVANI, o)) return OPAKOVANI[o].toLowerCase();
  const r = rozeberOpakovani(o);
  if (!r) return '';
  const tvary = { d: ['den', 'dny', 'dní'], t: ['týden', 'týdny', 'týdnů'], m: ['měsíc', 'měsíce', 'měsíců'], r: ['rok', 'roky', 'let'] }[r.jednotka];
  const n = r.pocet;
  return `${plural(n, 'každý', 'každé', 'každých')} ${n === 1 ? '' : `${n} `}${plural(n, ...tvary)}${r.dny ? `: ${r.dny.map((d) => DNY[d - 1]).join(', ')}` : ''}`;
}

// Jak dlouho zpět se právě zadaný čas ještě bere jako „teď“, ne jako minulost.
const TOLERANCE = 10 * 60_000;

export class Chyba extends Error {
  constructor(zprava, status = 400) {
    super(zprava);
    this.status = status;
  }
}

const jeObjekt = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function text(v, max, co) {
  if (typeof v !== 'string') throw new Chyba(`${co}: chybí text.`);
  const t = v.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ').trim();
  if (!t) throw new Chyba(`${co}: pole je prázdné.`);
  if (t.length > max) throw new Chyba(`${co}: nejvýš ${max} znaků.`);
  return t;
}

export function klic(v) {
  if (typeof v !== 'string' || !/^[a-z0-9]{8,40}$/.test(v)) throw new Chyba('Neplatné označení záznamu.');
  return v;
}

function mnozstvi(v) {
  if (v === null || v === undefined) return null;
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0 || v > LIMITY.mnozstvi) {
    throw new Chyba(`Množství: číslo větší než 0, nejvýš ${LIMITY.mnozstvi}.`);
  }
  return Math.round(v * 1000) / 1000;
}

function barva(v) {
  if (!Number.isInteger(v) || v < 0 || v >= BARVY.length) throw new Chyba('Neplatná barva.');
  return v;
}

function logicka(v) {
  if (typeof v !== 'boolean') throw new Chyba('Neplatný stav.');
  return v;
}

export function polozka(v) {
  if (!jeObjekt(v)) throw new Chyba('Neplatná položka.');
  return {
    key: klic(v.key),
    nazev: text(v.nazev, LIMITY.nazev, 'Název'),
    mnozstvi: mnozstvi(v.mnozstvi),
    jednotka: v.jednotka ? text(v.jednotka, LIMITY.jednotka, 'Jednotka') : '',
    poznamka: v.poznamka ? text(v.poznamka, LIMITY.poznamka, 'Poznámka') : '',
    splneno: v.splneno === true,
  };
}

export function seznam(v, ted) {
  if (!jeObjekt(v)) throw new Chyba('Neplatný seznam.');
  if (!Array.isArray(v.polozky)) throw new Chyba('Neplatné položky.');
  if (v.polozky.length > LIMITY.polozek) throw new Chyba(`Seznam má nejvýš ${LIMITY.polozek} položek.`);
  const polozky = v.polozky.map(polozka);
  if (new Set(polozky.map((p) => p.key)).size !== polozky.length) throw new Chyba('Položky se opakují.');
  return { typ: 'nakup', nazev: text(v.nazev, LIMITY.nazev, 'Název'), polozky, zmeneno: ted };
}

// Skupina patří buď seznamům, nebo událostem (`druh`) a drží odkazy na ně. Ty zůstávají
// samostatnými záznamy, takže se dají měnit souběžně.
export function skupina(v, ted) {
  if (!jeObjekt(v)) throw new Chyba('Neplatná skupina.');
  // Bez druhu ji posílá starší verze; druh pak doplní server při rozdělení.
  if (v.druh !== undefined && !DRUHY.includes(v.druh)) throw new Chyba('Neplatný druh skupiny.');
  return {
    nazev: text(v.nazev, LIMITY.nazev, 'Název'), ...(v.druh && { druh: v.druh }), ...(v.barva !== undefined && { barva: barva(v.barva) }), cleni: [], zmeneno: ted,
  };
}

function casovaCast({ zacatek, opakovani, pasmo }) {
  if (!Number.isSafeInteger(zacatek) || zacatek < Date.UTC(2020, 0) || zacatek > Date.UTC(2100, 0)) {
    throw new Chyba('Neplatné datum nebo čas.');
  }
  if (opakovani !== 'none' && !rozeberOpakovani(opakovani)) throw new Chyba('Neplatné opakování.');
  if (!platnePasmo(pasmo)) throw new Chyba('Neplatné časové pásmo.');
  return { zacatek: Math.floor(zacatek / 60_000) * 60_000, opakovani, pasmo };
}

// Termín pro nově zadaný čas. Dávno minulý začátek opakovaného upozornění se
// přeskočí na nejbližší budoucí termín.
function prvniTermin(c, ted) {
  // U vybraných dnů nemusí být první den tím zadaným, proto se i on hledá.
  return dalsiTermin(c, c.opakovani === 'none' || c.zacatek > ted - TOLERANCE ? c.zacatek - 1 : ted);
}

// odeslano = termín, ke kterému už odešla notifikace. Brání dvojímu doručení.
// nevyrizeno = poslední nastalý termín opakované události, který nikdo neodškrtl.
export function upozorneni(v, ted) {
  if (!jeObjekt(v)) throw new Chyba('Neplatná událost.');
  const c = casovaCast(v);
  return {
    nazev: text(v.nazev, LIMITY.nazev, 'Název'),
    ...c, kdy: prvniTermin(c, ted), splneno: v.splneno === true, odeslano: null, zmeneno: ted,
    nevyrizeno: c.opakovani !== 'none' && Number.isSafeInteger(v.nevyrizeno) && v.nevyrizeno <= ted ? v.nevyrizeno : null,
  };
}

// Opakovaná událost jde po nastalém termínu na další, ten nastalý ale čeká na odškrtnutí.
export function posunTermin(u, ted) {
  while (u.kdy <= ted) Object.assign(u, { nevyrizeno: u.kdy, kdy: dalsiTermin(u, u.kdy) });
}

// Termín, který už nastal a není odškrtnutý; jinak null.
export function nastalyTermin(u, ted) {
  if (u.splneno) return null;
  return u.kdy <= ted ? u.kdy : (u.opakovani !== 'none' && u.nevyrizeno) || null;
}

// Patří čas mezi termíny události? Chrání před posunutím na čas, který v opakování není.
const jeTermin = (u, t) => Number.isSafeInteger(t) && u.opakovani !== 'none' && dalsiTermin(u, t - 1) === t;
// Budoucí termín podle telefonu: některý mohl být odškrtnutý předem.
export function prevezmiKdy(u, kdy, ted) {
  if (kdy > ted && jeTermin(u, kdy)) u.kdy = kdy;
}

function najdi(s, key) {
  const p = s.polozky.find((x) => x.key === key);
  if (!p) throw new Chyba('Položka už na seznamu není.', 404);
  return p;
}

const OPERACE_SEZNAM = {
  pridat(s, op) {
    const p = polozka(op.polozka);
    if (s.polozky.some((x) => x.key === p.key)) return; // opakovaně odeslaný požadavek
    if (s.polozky.length >= LIMITY.polozek) {
      throw new Chyba(`Seznam má nejvýš ${LIMITY.polozek} položek. Místo uvolní vyprázdnění seznamu.`);
    }
    s.polozky.push(p);
  },
  upravit(s, op) {
    const p = najdi(s, op.key);
    Object.assign(p, polozka({ ...p, nazev: op.nazev, mnozstvi: op.mnozstvi, jednotka: op.jednotka, poznamka: op.poznamka ?? p.poznamka }));
  },
  splnit(s, op) { najdi(s, op.key).splneno = logicka(op.splneno); },
  smazat(s, op) { s.polozky = s.polozky.filter((x) => x.key !== op.key); },
  // Smaže jen škrtnuté položky, které telefon viděl. Co mezitím škrtl nebo vrátil
  // někdo jiný, zůstane.
  vyprazdnit(s, op) {
    if (!Array.isArray(op.klice) || op.klice.length > LIMITY.polozek) throw new Chyba('Neplatná změna.');
    const klice = new Set(op.klice);
    s.polozky = s.polozky.filter((p) => !(p.splneno && klice.has(p.key)));
  },
  vratit(s, op) {
    if (!Array.isArray(op.polozky)) throw new Chyba('Neplatná změna.');
    const mam = new Set(s.polozky.map((p) => p.key));
    const nove = op.polozky.map(polozka).filter((p) => !mam.has(p.key));
    if (s.polozky.length + nove.length > LIMITY.polozek) throw new Chyba(`Seznam má nejvýš ${LIMITY.polozek} položek.`);
    s.polozky.push(...nove);
  },
  prejmenovat(s, op) { s.nazev = text(op.nazev, LIMITY.nazev, 'Název'); },
};

const OPERACE_SKUPINA = {
  prejmenovat(s, op) { s.nazev = text(op.nazev, LIMITY.nazev, 'Název'); },
  // `jenNova` doplní barvu skupině, která vznikla dřív než barvy; už zvolenou nepřepíše.
  barva(s, op) {
    const b = barva(op.barva);
    if (!op.jenNova || s.barva === undefined) s.barva = b;
  },
};

function nastavSplneno(u, splneno, ted) {
  if (u.splneno === splneno) return;
  u.splneno = splneno;
  u.nevyrizeno = null;
  // Po vrácení se nesmí doručit termín, který mezitím uplynul.
  if (!splneno && u.kdy <= ted) {
    if (u.opakovani === 'none') u.odeslano = u.kdy;
    else u.kdy = dalsiTermin(u, ted);
  }
}

const OPERACE_UPOZORNENI = {
  upravit(u, op, ted) {
    if (op.nazev !== undefined) u.nazev = text(op.nazev, LIMITY.nazev, 'Název');
    const c = casovaCast({
      zacatek: op.zacatek ?? u.zacatek, opakovani: op.opakovani ?? u.opakovani, pasmo: op.pasmo ?? u.pasmo,
    });
    if (c.zacatek !== u.zacatek || c.opakovani !== u.opakovani || c.pasmo !== u.pasmo) {
      Object.assign(u, c, { kdy: prvniTermin(c, ted), odeslano: null });
      if (c.opakovani === 'none') u.nevyrizeno = null;
    }
    if (op.splneno !== undefined) nastavSplneno(u, logicka(op.splneno), ted);
  },
  splnit(u, op, ted) { nastavSplneno(u, logicka(op.splneno), ted); },
  // Splní jediný termín opakované události, nastalý i nadcházející; opakování jde dál.
  vyridit(u, op, ted) {
    // Nastalý termín nemusí do opakování patřit, když se mezitím změnil čas události.
    if (op.termin !== u.nevyrizeno && !jeTermin(u, op.termin)) throw new Chyba('Neplatný termín.');
    if (u.kdy <= op.termin) Object.assign(u, { odeslano: u.kdy, kdy: dalsiTermin(u, Math.max(ted, op.termin)) });
    if (u.nevyrizeno <= op.termin) u.nevyrizeno = null;
  },
  // Vrácení odškrtnutého termínu. Nastalý se znovu neoznamuje, budoucí ano.
  nevyridit(u, op, ted) {
    if (u.opakovani === 'none' || !Number.isSafeInteger(op.termin) || (op.termin > ted && !jeTermin(u, op.termin))) throw new Chyba('Neplatný termín.');
    if (op.termin <= ted) u.nevyrizeno = Math.max(u.nevyrizeno ?? 0, op.termin);
    else if (op.termin < u.kdy) Object.assign(u, { kdy: op.termin, odeslano: null });
  },
};

const OPERACE = { seznam: OPERACE_SEZNAM, upozorneni: OPERACE_UPOZORNENI, skupina: OPERACE_SKUPINA };

// Vrátí změněnou kopii, vstup zůstává beze změny. `zmeneno` vždy roste, i když se
// hodiny serverů trochu liší: telefon podle něj pozná novější stav.
export function proved(typ, data, op, ted) {
  const operace = OPERACE[typ];
  if (!jeObjekt(op) || typeof op.op !== 'string' || !Object.hasOwn(operace, op.op)) throw new Chyba('Neznámá změna.');
  const kopie = structuredClone(data);
  operace[op.op](kopie, op, ted);
  kopie.zmeneno = Math.max(ted, (data.zmeneno ?? 0) + 1);
  return kopie;
}

// --- Kód sdílení: 12 znaků po 5 bitech = 60 bitů, bez zaměnitelných I, L, O, U ---
export const ABECEDA = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function novyKod(bajty) {
  return Array.from(bajty.slice(0, 12), (b) => ABECEDA[b & 31]).join('');
}

// Přijme kód s pomlčkami i celý odkaz; vrátí 12 znaků nebo null.
export function prectiKod(vstup) {
  if (typeof vstup !== 'string') return null;
  const zOdkazu = vstup.match(/[#&?]kod=([^&#\s]+)/i);
  const k = (zOdkazu ? zOdkazu[1] : vstup).toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return k.length === 12 && [...k].every((z) => ABECEDA.includes(z)) ? k : null;
}

export const zobrazKod = (k) => k.match(/.{4}/g).join('-');
