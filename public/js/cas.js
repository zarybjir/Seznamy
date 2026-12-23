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

// První termín po okamžiku `po`; null, když se upozornění neopakuje a už bylo.
export function dalsiTermin({ zacatek, opakovani, pasmo }, po) {
  if (zacatek > po) return zacatek;
  if (opakovani === 'none') return null;

  const z = mistniCas(zacatek, pasmo);
  const p = mistniCas(po, pasmo);

  if (opakovani === 'mesicne') {
    for (let k = Math.max(0, (p.r - z.r) * 12 + p.m - z.m - 1); ; k++) {
      const r = z.r + Math.floor((z.m - 1 + k) / 12);
      const m = ((z.m - 1 + k) % 12) + 1;
      const posledni = new Date(Date.UTC(r, m, 0)).getUTCDate();
      const t = naMs({ r, m, d: Math.min(z.d, posledni), h: z.h, min: z.min }, pasmo);
      if (t > po) return t;
    }
  }

  const krok = opakovani === 'tydne' ? 7 : 1;
  const dnu = Math.round((Date.UTC(p.r, p.m - 1, p.d) - Date.UTC(z.r, z.m - 1, z.d)) / 86400000);
  for (let k = Math.max(0, Math.floor(dnu / krok) - 1); ; k++) {
    const den = new Date(Date.UTC(z.r, z.m - 1, z.d + k * krok));
    const t = naMs({
      r: den.getUTCFullYear(), m: den.getUTCMonth() + 1, d: den.getUTCDate(), h: z.h, min: z.min,
    }, pasmo);
    if (t > po) return t;
  }
}
