import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dalsiTermin, mistniCas, naMs } from '../public/js/cas.js';

const P = 'Europe/Prague';
const t = (r, m, d, h = 8, min = 0) => naMs({ r, m, d, h, min }, P);
const pis = (ms) => { const c = mistniCas(ms, P); return `${c.r}-${c.m}-${c.d} ${c.h}:${String(c.min).padStart(2, '0')}`; };
const rada = (zacatek, opakovani, n, pasmo = P) => {
  const v = []; let x = zacatek;
  for (let i = 0; i < n; i++) { x = dalsiTermin({ zacatek, opakovani, pasmo }, x); v.push(pis(x)); }
  return v;
};

test('převod místního času odpovídá UTC v zimě i v létě', () => {
  assert.equal(t(2027, 1, 15), Date.UTC(2027, 0, 15, 7));
  assert.equal(t(2027, 7, 15), Date.UTC(2027, 6, 15, 6));
});
test('denně přes začátek letního času zůstává 8:00', () => {
  assert.deepEqual(rada(t(2027, 3, 27), 'denne', 2), ['2027-3-28 8:00', '2027-3-29 8:00']);
  assert.equal(dalsiTermin({ zacatek: t(2027, 3, 27), opakovani: 'denne', pasmo: P }, t(2027, 3, 27)) - t(2027, 3, 27), 23 * 3600e3);
});
test('denně přes konec letního času zůstává 8:00', () => {
  assert.deepEqual(rada(t(2027, 10, 30), 'denne', 2), ['2027-10-31 8:00', '2027-11-1 8:00']);
});
test('neexistující čas 2:30 se posune jen v ten den', () => {
  assert.deepEqual(rada(t(2027, 3, 27, 2, 30), 'denne', 2), ['2027-3-28 3:30', '2027-3-29 2:30']);
});
test('dvojí čas 2:30 na podzim proběhne jednou', () => {
  assert.deepEqual(rada(t(2027, 10, 30, 2, 30), 'denne', 2), ['2027-10-31 2:30', '2027-11-1 2:30']);
});
test('týdně drží den v týdnu', () => {
  assert.deepEqual(rada(t(2027, 3, 22), 'tydne', 2), ['2027-3-29 8:00', '2027-4-5 8:00']);
});
test('měsíčně 31. se po krátkém měsíci vrátí na 31.', () => {
  assert.deepEqual(rada(t(2027, 1, 31), 'mesicne', 4), ['2027-2-28 8:00', '2027-3-31 8:00', '2027-4-30 8:00', '2027-5-31 8:00']);
  assert.deepEqual(rada(t(2027, 12, 31), 'mesicne', 2), ['2028-1-31 8:00', '2028-2-29 8:00']);
});
test('po delším výpadku přeskočí rovnou na nejbližší budoucí termín', () => {
  const po = t(2027, 6, 10, 9);
  assert.equal(pis(dalsiTermin({ zacatek: t(2027, 1, 4), opakovani: 'denne', pasmo: P }, po)), '2027-6-11 8:00');
  assert.equal(pis(dalsiTermin({ zacatek: t(2027, 1, 4), opakovani: 'tydne', pasmo: P }, po)), '2027-6-14 8:00');
  assert.equal(pis(dalsiTermin({ zacatek: t(2027, 1, 4), opakovani: 'mesicne', pasmo: P }, po)), '2027-7-4 8:00');
});
test('jednorázové další termín nemá', () => {
  assert.equal(dalsiTermin({ zacatek: t(2027, 1, 4), opakovani: 'none', pasmo: P }, t(2027, 1, 4)), null);
});
test('termín je vždy v budoucnu a nejbližší (2 roky po 5 hodinách)', () => {
  for (const [opakovani, max] of [['denne', 25], ['tydne', 7 * 24 + 1], ['mesicne', 31 * 24 + 1]]) {
    const u = { zacatek: t(2027, 1, 31, 2, 30), opakovani, pasmo: P };
    for (let po = u.zacatek; po < u.zacatek + 2 * 365 * 86400e3; po += 5 * 3600e3) {
      const x = dalsiTermin(u, po);
      assert.ok(x > po && x - po <= max * 3600e3, `${opakovani} ${pis(po)} → ${pis(x)}`);
    }
  }
});
