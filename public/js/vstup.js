// Jedno pole místo tří: „2 l mléko“, „mléko 2 l“, „500g mouka“ i „10 rohlíků“.
import { LIMITY } from './model.js';

const JEDNOTKA = { ks: 'ks', kus: 'ks', kusy: 'ks', kusů: 'ks', x: 'ks', g: 'g', dkg: 'dkg', kg: 'kg', ml: 'ml', dl: 'dl', l: 'l', litr: 'l', litry: 'l', litrů: 'l', bal: 'bal.', balení: 'bal.' };
const J = Object.keys(JEDNOTKA).sort((a, b) => b.length - a.length).join('|');
const CISLO = '(\\d+(?:[.,]\\d+)?)';
const PRED = new RegExp(`^${CISLO}\\s*(?:(${J})\\.?)?\\s+(.+)$`, 'iu');
const ZA = new RegExp(`^(.+?)\\s+${CISLO}\\s*(${J})\\.?$`, 'iu');

export function prectiPolozku(vstup) {
  const t = vstup.trim().replace(/\s+/g, ' ');
  const a = t.match(PRED);
  const b = !a && t.match(ZA);
  const [cislo, jednotka, nazev] = a ? [a[1], a[2], a[3]] : b ? [b[2], b[3], b[1]] : [];
  const mnozstvi = Number(cislo?.replace(',', '.'));
  // Samotné „3 l“ nebo nesmyslné číslo se bere jako název, nic se nezahodí.
  if (!nazev || JEDNOTKA[nazev.toLowerCase()] || !(mnozstvi > 0 && mnozstvi <= LIMITY.mnozstvi)) return { nazev: t, mnozstvi: null, jednotka: '' };
  return { nazev, mnozstvi, jednotka: JEDNOTKA[jednotka?.toLowerCase()] ?? '' };
}
