// Pravidla pro data a jejich změny. Stejný kód běží v telefonu i na serveru,
// takže obě strany dojdou ke stejnému výsledku.
import { dalsiTermin, platnePasmo, predTerminem, rozeberOpakovani } from './cas.js';
import { KATEGORIE, klicNazvu, OSTATNI, PORADI, uplnePoradi, zaradPolozku } from './sekce.js';

export const LIMITY = {
  nazev: 100, poznamka: 100, poznamkaU: 500, jmeno: 40, obchodu: 10, vazeb: 300, jednotka: 12, mnozstvi: 99999, polozek: 500, clenu: 200, telefonu: 20, kodu: 200, telo: 400_000,
};
// Jak dlouho platí odkaz na kopii seznamu.
export const KOPIE_DNU = 30;
export const JEDNOTKY = ['ks', 'g', 'kg', 'ml', 'l', 'bal.'];
export const OPAKOVANI = {
  none: 'Bez opakování', denne: 'Denně', '1t:12345': 'V pracovní dny', tydne: 'Týdně',
  '2t': 'Každé 2 týdny', mesicne: 'Měsíčně', '1r': 'Ročně',
};
// Barvy skupin; ukládá se pořadí, odstíny pro světlý a tmavý režim jsou ve style.css.
export const BARVY = ['Modrá', 'Zelená', 'Fialová', 'Oranžová', 'Tyrkysová', 'Růžová', 'Okrová', 'Šedá'];
export const DRUHY = ['seznam', 'upozorneni'];
// Typ mění jen to, jak se seznam řadí a co nabízí; položky mají ve všech stejný tvar.
export const TYPY_SEZNAMU = { nakup: 'Nákup', ukoly: 'Úkoly', baleni: 'Balení' };
// Kde v obchodě člověk je: regál, nebo jedno z těchto míst.
export const MISTA = ['U vchodu', 'U pokladny', 'Mimo obchod'];
export const MISTO_PLATI = 30 * 60_000;
export const DOTAZ_PLATI = 10 * 60_000;
// Připomenutí předem a opakované připomínání do odškrtnutí, v minutách.
export const PREDEM = { 10: '10 minut', 60: '1 hodina', 1440: '1 den', 10080: '1 týden' };
export const ZNOVU = { 0: 'Jen jednou', 10: 'Každých 10 minut', 30: 'Každých 30 minut', 60: 'Každou hodinu', 180: 'Každé 3 hodiny' };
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
// Zapomenutá událost se připomíná nejdéle týden.
export const ZNOVU_NEJDELE = 7 * 86400_000;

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

// Víceřádkový nepovinný text.
function poznamkaU(v) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string') throw new Chyba('Poznámka: chybí text.');
  const t = v.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n]+/gu, ' ').trim();
  if (t.length > LIMITY.poznamkaU) throw new Chyba(`Poznámka: nejvýš ${LIMITY.poznamkaU} znaků.`);
  return t;
}

const jmeno = (v) => (v ? text(v, LIMITY.jmeno, 'Jméno') : '');
// Kdo změnu udělal: `jmeno` posílá telefon v ní, starší verze jen v `od`.
const jmenoZe = (op) => jmeno(op.jmeno ?? op.od?.jmeno);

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
    kdo: jmeno(v.kdo), // kdo to vyřídí
    splnil: v.splneno === true ? jmeno(v.splnil) : '',
  };
}

// Obchod je pojmenované pořadí regálů.
function obchod(v) {
  if (!jeObjekt(v) || !Array.isArray(v.poradi) || v.poradi.length > 50) throw new Chyba('Neplatný obchod.');
  return { id: klic(v.id), nazev: text(v.nazev, 40, 'Název obchodu'), poradi: uplnePoradi(v.poradi) };
}

function vazba([nazev, sekce]) {
  if (!PORADI.includes(sekce) && !KATEGORIE.includes(sekce)) throw new Chyba('Neplatný regál.');
  return [klicNazvu(text(nazev, LIMITY.nazev, 'Název')), sekce];
}

function typSeznamu(v) {
  if (typeof v !== 'string' || !Object.hasOwn(TYPY_SEZNAMU, v)) throw new Chyba('Neplatný typ seznamu.');
  return v;
}

export function seznam(v, ted) {
  if (!jeObjekt(v)) throw new Chyba('Neplatný seznam.');
  if (!Array.isArray(v.polozky)) throw new Chyba('Neplatné položky.');
  if (v.polozky.length > LIMITY.polozek) throw new Chyba(`Seznam má nejvýš ${LIMITY.polozek} položek.`);
  const polozky = v.polozky.map(polozka);
  if (new Set(polozky.map((p) => p.key)).size !== polozky.length) throw new Chyba('Položky se opakují.');
  const [obchody, vazby] = [v.obchody ?? [], v.vazby ?? []];
  if (!Array.isArray(obchody) || obchody.length > LIMITY.obchodu) throw new Chyba('Neplatné obchody.');
  if (!Array.isArray(vazby) || vazby.length > LIMITY.vazeb || !vazby.every(Array.isArray)) throw new Chyba('Neplatné regály.');
  return {
    typ: typSeznamu(v.typ ?? 'nakup'), nazev: text(v.nazev, LIMITY.nazev, 'Název'), polozky, obchody: obchody.map(obchod), vazby: vazby.map(vazba), zmeneno: ted,
  };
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

function predem(v) {
  if (!Array.isArray(v) || !v.every((m) => typeof m === 'number' && Object.hasOwn(PREDEM, m))) throw new Chyba('Neplatné připomenutí předem.');
  return [...new Set(v)].sort((a, b) => a - b);
}
function znovu(v) {
  if (typeof v !== 'number' || !Object.hasOwn(ZNOVU, v)) throw new Chyba('Neplatné opakované připomínání.');
  return v;
}
const jeCas = (v) => Number.isSafeInteger(v) && v > 0;

// odeslano = termín, ke kterému už odešla notifikace. Brání dvojímu doručení.
// nevyrizeno = poslední nastalý termín opakované události, který nikdo neodškrtl.
// odlozeno = kdy se má připomenout `nevyrizeno`, když ho někdo odložil. Odložit jde i termín,
// který teprve přijde; `kdy` pak už ukazuje na ten za ním.
// pripomenuto = okamžik, do kterého jsou připomenutí (kromě samotného termínu) vyřízená.
export function upozorneni(v, ted) {
  if (!jeObjekt(v)) throw new Chyba('Neplatná událost.');
  const c = casovaCast(v);
  return {
    nazev: text(v.nazev, LIMITY.nazev, 'Název'),
    ...c, kdy: prvniTermin(c, ted), splneno: v.splneno === true, odeslano: null, zmeneno: ted,
    ...nedoreseny(c, v, ted), pripomenuto: ted,
    predem: predem(v.predem ?? []), znovu: znovu(v.znovu ?? 0), poznamka: poznamkaU(v.poznamka), kdo: jmeno(v.kdo), splnil: jmeno(v.splnil),
  };
}

// Nevyřízený termín a jeho odložení ze záznamu, který poslal telefon.
function nedoreseny(c, { nevyrizeno, odlozeno }, ted) {
  const odklad = jeCas(nevyrizeno) && jeCas(odlozeno) && odlozeno > nevyrizeno ? odlozeno : null;
  return c.opakovani !== 'none' && jeCas(nevyrizeno) && (nevyrizeno <= ted || odklad) ? { nevyrizeno, odlozeno: odklad } : { nevyrizeno: null, odlozeno: null };
}

// Kdy má odejít další zpráva; null, když žádná. Vlastní termín platí, dokud neodejde,
// ostatní připomenutí jen po `pripomenuto`, aby po výpadku nepřišla všechna najednou.
export function pristiZprava(u) {
  if (u.splneno) return null;
  const po = u.pripomenuto ?? 0;
  const casy = [];
  if (u.odeslano !== u.kdy) casy.push(u.kdy, ...(u.predem ?? []).map((m) => predTerminem(u.kdy, m, u.pasmo)).filter((t) => t > po));
  const nastal = u.opakovani === 'none' ? u.odeslano === u.kdy && u.kdy : u.nevyrizeno;
  if (nastal) {
    const od = u.odlozeno ?? nastal;
    if (u.odlozeno > po) casy.push(od);
    else if (u.znovu) {
      const krok = u.znovu * 60_000;
      const t = od + (Math.floor((Math.max(po, od) - od) / krok) + 1) * krok;
      if (t <= od + ZNOVU_NEJDELE) casy.push(t);
    }
  }
  return casy.length ? Math.min(...casy) : null;
}

// Opakovaná událost jde po nastalém termínu na další, ten nastalý ale čeká na odškrtnutí.
export function posunTermin(u, ted) {
  while (u.kdy <= ted) Object.assign(u, { nevyrizeno: u.kdy, odlozeno: null, kdy: dalsiTermin(u, u.kdy) });
}

// Termín, který je na řadě: nastalý, odložený, nebo nejbližší příští. `termin` ho označuje,
// `cas` je okamžik, na který se čeká.
export function naRade(u, ted) {
  if (u.opakovani === 'none' || u.kdy <= ted || !u.nevyrizeno) return { termin: u.kdy, cas: u.kdy, nastal: !u.splneno && u.kdy <= ted, odlozen: false };
  return { termin: u.nevyrizeno, cas: u.odlozeno ?? u.nevyrizeno, nastal: !u.splneno && !(u.odlozeno > ted), odlozen: Boolean(u.odlozeno) };
}

// Patří čas mezi termíny události? Chrání před posunutím na čas, který v opakování není.
const jeTermin = (u, t) => Number.isSafeInteger(t) && u.opakovani !== 'none' && dalsiTermin(u, t - 1) === t;
// Budoucí termín podle telefonu: některý mohl být odškrtnutý předem.
export function prevezmiKdy(u, kdy, ted) {
  if (kdy > ted && jeTermin(u, kdy)) u.kdy = kdy;
}

// Co se s termíny opakované události stalo v telefonu. Server je mezitím mohl posunout:
// co ještě neodeslal nebo o čem telefon neví, zůstává.
export function prevezmiPrubeh(u, telefon, ted) {
  if (!jeTermin(u, telefon.kdy)) return;
  const { nevyrizeno, odlozeno } = nedoreseny(u, telefon, ted);
  if (u.kdy <= ted && u.kdy === nevyrizeno && !odlozeno) return;
  const puvodni = u.kdy;
  prevezmiKdy(u, telefon.kdy, ted);
  if (u.kdy !== puvodni) u.pripomenuto = ted;
  if (!(u.nevyrizeno >= telefon.kdy)) Object.assign(u, { nevyrizeno, odlozeno });
}

function najdi(s, key) {
  const p = s.polozky.find((x) => x.key === key);
  if (!p) throw new Chyba('Položka už na seznamu není.', 404);
  return p;
}

// Telefon, který změnu udělal: na serveru z `od`, v telefonu před odesláním z `zarizeni`.
function telefonZe(op) {
  const id = op.od?.id ?? op.zarizeni;
  return typeof id === 'string' && /^[a-z0-9]{8,40}$/.test(id) ? id : null;
}

// Naposledy známé místo telefonu. Změna mohla čekat na připojení, proto s ní chodí její
// stáří (`stari`, ms); podle něj ani pozdě doručená nepřepíše novější místo.
function zapisMisto(s, op, misto, ted) {
  const [id, jmeno] = [telefonZe(op), jmenoZe(op)];
  if (!id || !jmeno) return;
  const kdy = ted - (op.stari > 0 ? Math.min(op.stari, MISTO_PLATI) : 0);
  const mista = (s.mista ?? []).filter((m) => m.kdy > ted - MISTO_PLATI);
  if (mista.some((m) => m.id === id && m.kdy > kdy)) return;
  s.mista = [...mista.filter((m) => m.id !== id), { id, jmeno, misto, kdy }].filter((m) => m.kdy > ted - MISTO_PLATI).slice(-LIMITY.telefonu);
}

// Dotaz „Kde jsi?“, na který telefon ještě neodpověděl; odpovědí je i odškrtnutá položka.
export function cekajiciDotaz(s, zarizeni, ted) {
  const { dotaz } = s;
  if (!dotaz || dotaz.id === zarizeni || dotaz.kdy <= ted - DOTAZ_PLATI) return null;
  return (s.mista ?? []).some((m) => m.id === zarizeni && m.kdy >= dotaz.kdy) ? null : dotaz;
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
    Object.assign(p, polozka({ ...p, nazev: op.nazev, mnozstvi: op.mnozstvi, jednotka: op.jednotka, poznamka: op.poznamka ?? p.poznamka, kdo: op.kdo ?? p.kdo }));
  },
  splnit(s, op, ted) {
    const splneno = logicka(op.splneno);
    const p = Object.assign(najdi(s, op.key), { splneno, splnil: splneno ? jmenoZe(op) : '' });
    // Kdo položku odškrtl, stojí nejspíš u jejího regálu.
    const regal = splneno && (s.typ ?? 'nakup') === 'nakup' && zaradPolozku(p.nazev, s.vazby);
    if (regal && regal !== OSTATNI) zapisMisto(s, op, regal, ted);
  },
  misto(s, op, ted) {
    if (!MISTA.includes(op.misto) && (op.misto === OSTATNI || !PORADI.includes(op.misto))) throw new Chyba('Neplatné místo.');
    if (!telefonZe(op)) throw new Chyba('Neplatné označení telefonu.');
    zapisMisto(s, op, op.misto, ted);
  },
  // Dotaz „Kde jsi?“ ostatním. Opakované klepnutí nebo odeslání není nový dotaz.
  kde(s, op, ted) {
    const id = telefonZe(op);
    if (!id) throw new Chyba('Neplatné označení telefonu.');
    if (s.dotaz?.id === id && s.dotaz.kdy > ted - 15_000) return;
    s.dotaz = { id, jmeno: text(op.od?.jmeno, LIMITY.jmeno, 'Název telefonu'), kdy: ted };
  },
  smazat(s, op) { s.polozky = s.polozky.filter((x) => x.key !== op.key); },
  // Smaže jen škrtnuté položky, které telefon viděl. Co mezitím škrtl nebo vrátil
  // někdo jiný, zůstane.
  vyprazdnit(s, op) {
    if (!Array.isArray(op.klice) || op.klice.length > LIMITY.polozek) throw new Chyba('Neplatná změna.');
    const klice = new Set(op.klice);
    s.polozky = s.polozky.filter((p) => !(p.splneno && klice.has(p.key)));
  },
  // Odznačí celý seznam na další cestu, nebo to vrátí. Platí jen pro položky, které telefon viděl.
  splnitVse(s, op) {
    if (!Array.isArray(op.klice) || op.klice.length > LIMITY.polozek) throw new Chyba('Neplatná změna.');
    const [klice, splneno, splnil] = [new Set(op.klice), logicka(op.splneno), jmenoZe(op)];
    for (const p of s.polozky) if (klice.has(p.key) && p.splneno !== splneno) Object.assign(p, { splneno, splnil: splneno ? splnil : '' });
  },
  typ(s, op) { s.typ = typSeznamu(op.typ); },
  vratit(s, op) {
    if (!Array.isArray(op.polozky)) throw new Chyba('Neplatná změna.');
    const mam = new Set(s.polozky.map((p) => p.key));
    const nove = op.polozky.map(polozka).filter((p) => !mam.has(p.key));
    if (s.polozky.length + nove.length > LIMITY.polozek) throw new Chyba(`Seznam má nejvýš ${LIMITY.polozek} položek.`);
    s.polozky.push(...nove);
  },
  prejmenovat(s, op) { s.nazev = text(op.nazev, LIMITY.nazev, 'Název'); },
  // Regál pro název položky; bez regálu platí zase výchozí zařazení.
  regal(s, op) {
    const [k] = vazba([op.nazev, op.sekce ?? PORADI[0]]);
    const ostatni = (s.vazby ?? []).filter(([x]) => x !== k);
    s.vazby = (op.sekce ? [...ostatni, [k, op.sekce]] : ostatni).slice(-LIMITY.vazeb);
  },
  // Přidá obchod, nebo přepíše ten se stejným id.
  obchod(s, op) {
    const novy = obchod(op.obchod);
    const obchody = s.obchody ?? [];
    const i = obchody.findIndex((x) => x.id === novy.id);
    if (i < 0 && obchody.length >= LIMITY.obchodu) throw new Chyba(`Seznam má nejvýš ${LIMITY.obchodu} obchodů.`);
    s.obchody = i < 0 ? [...obchody, novy] : obchody.map((x) => (x.id === novy.id ? novy : x));
  },
  smazatObchod(s, op) { s.obchody = (s.obchody ?? []).filter((x) => x.id !== op.id); },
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
  Object.assign(u, { splneno, nevyrizeno: null, odlozeno: null, pripomenuto: ted });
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
      Object.assign(u, c, { kdy: prvniTermin(c, ted), odeslano: null, pripomenuto: ted });
      if (c.opakovani === 'none' || u.odlozeno >= u.kdy) Object.assign(u, { nevyrizeno: null, odlozeno: null });
    }
    if (op.predem !== undefined && String(op.predem) !== String(u.predem ?? [])) Object.assign(u, { predem: predem(op.predem), pripomenuto: ted });
    if (op.znovu !== undefined && op.znovu !== (u.znovu ?? 0)) Object.assign(u, { znovu: znovu(op.znovu), pripomenuto: ted });
    if (op.poznamka !== undefined) u.poznamka = poznamkaU(op.poznamka);
    if (op.kdo !== undefined) u.kdo = jmeno(op.kdo);
    if (op.splneno !== undefined) nastavSplneno(u, logicka(op.splneno), ted);
  },
  splnit(u, op, ted) {
    nastavSplneno(u, logicka(op.splneno), ted);
    Object.assign(u, u.splneno ? { splnil: jmenoZe(op), splnilKdy: ted } : { splnil: '' });
  },
  // Splní jediný termín opakované události, nastalý i nadcházející; opakování jde dál.
  vyridit(u, op, ted) {
    // Nastalý termín nemusí do opakování patřit, když se mezitím změnil čas události.
    if (op.termin !== u.nevyrizeno && !jeTermin(u, op.termin)) throw new Chyba('Neplatný termín.');
    if (u.kdy <= op.termin) Object.assign(u, { odeslano: u.kdy, kdy: dalsiTermin(u, Math.max(ted, op.termin)) });
    if (u.nevyrizeno <= op.termin) Object.assign(u, { nevyrizeno: null, odlozeno: null });
    Object.assign(u, { splnil: jmenoZe(op), splnilKdy: ted, pripomenuto: ted });
  },
  // Odloží jediný termín opakované události, opakování zůstává. Další termín odložený nahradí,
  // proto musí být odklad před ním. Změna mohla čekat na připojení, takže smí být i v minulosti.
  odlozit(u, op, ted) {
    const { termin } = op;
    if (u.opakovani === 'none' || !jeCas(termin) || (termin !== u.nevyrizeno && termin !== u.kdy)) throw new Chyba('Termín už není aktuální.');
    if (!jeCas(op.na) || op.na <= termin) throw new Chyba('Odložit lze jen na pozdější čas.');
    const na = Math.floor(op.na / 60_000) * 60_000;
    const kdy = u.kdy > termin ? u.kdy : dalsiTermin(u, termin);
    if (na >= kdy) throw new Chyba('Odložený čas musí být před dalším termínem.');
    Object.assign(u, { nevyrizeno: termin, odlozeno: na, odeslano: termin, kdy, pripomenuto: Math.min(ted, na - 1) });
  },
  // Vrácení odškrtnutého termínu. Nastalý se znovu neoznamuje, budoucí ano.
  nevyridit(u, op, ted) {
    if (u.opakovani === 'none' || !Number.isSafeInteger(op.termin) || (op.termin > ted && !jeTermin(u, op.termin))) throw new Chyba('Neplatný termín.');
    const { odlozeno } = nedoreseny(u, { nevyrizeno: op.termin, odlozeno: op.odlozeno }, ted);
    if (odlozeno) Object.assign(u, { nevyrizeno: op.termin, odlozeno, kdy: u.kdy > op.termin ? u.kdy : dalsiTermin(u, op.termin) });
    else if (op.termin <= ted) {
      if (!(u.nevyrizeno > op.termin)) Object.assign(u, { nevyrizeno: op.termin, odlozeno: null });
    } else {
      if (u.nevyrizeno === op.termin) Object.assign(u, { nevyrizeno: null, odlozeno: null });
      if (op.termin < u.kdy) Object.assign(u, { kdy: op.termin, odeslano: null });
    }
    Object.assign(u, { splnil: '', pripomenuto: ted });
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

// Odkaz na kopii seznamu; vrátí její kód nebo null.
export const prectiKopii = (vstup) => prectiKod(typeof vstup === 'string' ? vstup.match(/[#&]kopie=([^&#\s]+)/i)?.[1] : null);

export const zobrazKod = (k) => k.match(/.{4}/g).join('-');
