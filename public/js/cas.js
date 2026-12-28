// Výpočet termínů v místním čase. Používá ho telefon i server.
// Další termín se vždy odvozuje od `zacatek`, ne od předchozího termínu. Díky tomu
// se 31. po únoru vrátí na 31. a čas se po přechodu na letní čas neposune.

const formaty = new Map();

function format(pasmo) {
  let f = formaty.get(pasmo);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: pasmo, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric',
      hour: 'numeric', minute: 'numeric', second: 'numeric',
    });
    formaty.set(pasmo, f);
  }
  return f;
}

export function platnePasmo(pasmo) {
  if (typeof pasmo !== 'string' || !pasmo || pasmo.length > 64) return false;
  try { format(pasmo); return true; } catch { return false; }
}

export function mistniCas(ms, pasmo) {
  const c = {};
  for (const { type, value } of format(pasmo).formatToParts(ms)) c[type] = Number(value);
  return { r: c.year, m: c.month, d: c.day, h: c.hour, min: c.minute, s: c.second };
}

function posun(ms, pasmo) {
  const c = mistniCas(ms, pasmo);
  return Date.UTC(c.r, c.m - 1, c.d, c.h, c.min, c.s) - Math.floor(ms / 1000) * 1000;
}

// Místní čas na ms. Čas, který při přechodu na letní čas neexistuje, se posune
// o hodinu dopředu; z dvojího času na podzim se bere první.
export function naMs({ r, m, d, h, min }, pasmo) {
  const jakoUtc = Date.UTC(r, m - 1, d, h, min);
  const pred = posun(jakoUtc - 86400000, pasmo);
  const po = posun(jakoUtc + 86400000, pasmo);
  const shody = [pred, po]
    .map((o) => jakoUtc - o)
    .filter((t) => {
      const c = mistniCas(t, pasmo);
      return c.d === d && c.h === h && c.min === min;
    });
  return shody.length ? Math.min(...shody) : jakoUtc - pred;
}

// Opakování je krátký zápis: počet a jednotka (d, t, m, r), u týdnů případně dny
// (1 = pondělí). „3d“ = každé 3 dny, „2t:14“ = každý druhý týden v po a čt.
// Slovní hodnoty jsou z první verze a v uložených datech zůstávají platné.
const SLOVNI = { denne: '1d', tydne: '1t', mesicne: '1m' };
export function rozeberOpakovani(o) {
  if (typeof o !== 'string') return null;
  const m = /^([1-9]\d?)([dtmr])(?::([1-7]{1,7}))?$/.exec(Object.hasOwn(SLOVNI, o) ? SLOVNI[o] : o);
  if (!m) return null;
  const dny = m[3] ? [...m[3]].map(Number) : null;
  if (dny && (m[2] !== 't' || dny.some((d, i) => i && d <= dny[i - 1]))) return null;
  return { pocet: Number(m[1]), jednotka: m[2], dny };
}

// Čas o `minut` dřív. Celé dny se odečítají v místním čase, aby „den předem“ bylo
// ve stejnou hodinu i přes letní čas.
export function predTerminem(ms, minut, pasmo) {
  if (minut % 1440) return ms - minut * 60_000;
  const { r, m, d, h, min } = mistniCas(ms, pasmo);
  const den = new Date(Date.UTC(r, m - 1, d - minut / 1440));
  return naMs({ r: den.getUTCFullYear(), m: den.getUTCMonth() + 1, d: den.getUTCDate(), h, min }, pasmo);
}

// První termín po okamžiku `po`; null, když se událost neopakuje a už byla.
export function dalsiTermin({ zacatek, opakovani, pasmo }, po) {
  const o = rozeberOpakovani(opakovani);
  if (!o) return zacatek > po ? zacatek : null;
  if (!o.dny && zacatek > po) return zacatek;

  const z = mistniCas(zacatek, pasmo);
  const p = mistniCas(Math.max(po, zacatek), pasmo);

  if (o.jednotka === 'm' || o.jednotka === 'r') {
    const krok = o.pocet * (o.jednotka === 'r' ? 12 : 1);
    for (let k = Math.max(0, Math.floor(((p.r - z.r) * 12 + p.m - z.m) / krok) - 1); ; k++) {
      const mesic = z.m - 1 + k * krok;
      const r = z.r + Math.floor(mesic / 12);
      const m = (mesic % 12) + 1;
      const posledni = new Date(Date.UTC(r, m, 0)).getUTCDate();
      const t = naMs({ r, m, d: Math.min(z.d, posledni), h: z.h, min: z.min }, pasmo);
      if (t > po) return t;
    }
  }

  const den0 = Date.UTC(z.r, z.m - 1, z.d);
  const poradi = (new Date(den0).getUTCDay() + 6) % 7; // den v týdnu prvního dne, pondělí = 0
  const dnu = Math.round((Date.UTC(p.r, p.m - 1, p.d) - den0) / 86400000);
  // S vybranými dny se prochází den po dni a vynechané týdny se počítají od pondělí.
  const krok = o.dny ? 1 : o.pocet * (o.jednotka === 't' ? 7 : 1);
  for (let k = Math.max(0, Math.floor(dnu / krok) - 1); ; k++) {
    if (o.dny && (Math.floor((poradi + k) / 7) % o.pocet || !o.dny.includes(((poradi + k) % 7) + 1))) continue;
    const den = new Date(den0 + k * krok * 86400000);
    const t = naMs({
      r: den.getUTCFullYear(), m: den.getUTCMonth() + 1, d: den.getUTCDate(), h: z.h, min: z.min,
    }, pasmo);
    if (t > po) return t;
  }
}
