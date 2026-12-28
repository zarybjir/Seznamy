import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { BARVY, proved, skupina } from '../public/js/model.js';
import { navrhni } from '../public/js/napoveda.js';

const h = (nazev, pocet, seznam = 'a', dalsi = {}) => ({ seznam, nazev, mnozstvi: null, jednotka: '', pocet, naposled: pocet, ...dalsi });
const nazvy = (...a) => navrhni(...a).map((n) => n.nazev);

test('návrhy: bez textu časté položky seznamu, které na něm nejsou', () => {
  const historie = [h('Mléko', 1), h('Káva', 5), h('Obvaz', 9, 'b'), h('Rohlíky', 3, 'a', { mnozstvi: 10 })];
  assert.deepEqual(nazvy('', historie, 'a', []), ['Káva', 'Rohlíky', 'Mléko']);
  assert.deepEqual(nazvy('', historie, 'a', [{ nazev: 'káva' }]), ['Rohlíky', 'Mléko']);
  assert.deepEqual(navrhni('', historie, 'a', [])[1], { nazev: 'Rohlíky', mnozstvi: 10, jednotka: '' });
  assert.deepEqual(nazvy('', [], 'a', []), []);
});

test('návrhy: psaní bez háčků, vlastní položky před běžnými, bez opakování', () => {
  assert.deepEqual(nazvy('ml', [h('Mletý mák', 1)], 'a', []), ['Mletý mák', 'Mléko', 'Mleté maso']);
  assert.deepEqual(nazvy('mlek', [h('Kokosové mléko', 2), h('Mléko', 1)], 'a', []), ['Mléko', 'Kokosové mléko']);
  assert.deepEqual(nazvy('mléko', [], 'a', []), [], 'celé slovo už napsané je');
  assert.deepEqual(nazvy('obv', [h('Obvaz', 1, 'b')], 'a', []), ['Obvaz'], 'i z jiného seznamu');
});

test('návrhy podle typu: balení nabízí věci na cestu i bez textu, úkoly jen dřívější při psaní', () => {
  const prazdne = navrhni('', [h('Dron', 1)], 'a', [{ nazev: 'Léky' }], 'baleni');
  assert.deepEqual([prazdne.length, prazdne[0].nazev, prazdne.some((x) => x.nazev === 'Léky')], [8, 'Dron', false]);
  assert.deepEqual(nazvy('nab', [], 'a', [], 'baleni'), ['Nabíječka']);
  assert.deepEqual(nazvy('nab', [], 'a', []), []);
  const ukoly = [h('Zaplatit nájem', 1)];
  assert.deepEqual([nazvy('', ukoly, 'a', [], 'ukoly'), nazvy('zap', ukoly, 'a', [], 'ukoly'), nazvy('ml', ukoly, 'a', [], 'ukoly')], [[], ['Zaplatit nájem'], []]);
});

test('barva skupiny: ověření, změna a doplnění jen tam, kde chybí', () => {
  assert.equal(skupina({ nazev: 'Doma', barva: 2 }, 1).barva, 2);
  assert.equal('barva' in skupina({ nazev: 'Doma' }, 1), false);
  for (const barva of [-1, BARVY.length, 1.5, '1', null]) assert.throws(() => skupina({ nazev: 'Doma', barva }, 1), /barva/);
  const bez = skupina({ nazev: 'Doma' }, 1);
  const s = proved('skupina', bez, { op: 'barva', barva: 3, jenNova: true }, 2);
  assert.equal(s.barva, 3);
  assert.equal(proved('skupina', s, { op: 'barva', barva: 5, jenNova: true }, 3).barva, 3);
  assert.equal(proved('skupina', s, { op: 'barva', barva: 5 }, 3).barva, 5);
  assert.throws(() => proved('skupina', s, { op: 'barva', barva: 99 }, 3), /barva/);
});

test('poznámka položky: starší telefon ji úpravou nesmaže', () => {
  const s = { nazev: 'N', polozky: [{ key: 'polozka1', nazev: 'Mléko', mnozstvi: null, jednotka: '', splneno: false }] };
  const uprav = (d, op) => proved('seznam', d, { op: 'upravit', key: 'polozka1', nazev: 'Mléko', mnozstvi: 2, jednotka: 'l', ...op }, 1);
  assert.equal(uprav(s, {}).polozky[0].poznamka, '');
  const p = uprav(s, { poznamka: 'bez laktózy' });
  assert.equal(p.polozky[0].poznamka, 'bez laktózy');
  assert.equal(uprav(p, {}).polozky[0].poznamka, 'bez laktózy');
  assert.equal(uprav(p, { poznamka: '' }).polozky[0].poznamka, '');
  assert.throws(() => uprav(p, { poznamka: 'x'.repeat(101) }), /Poznámka/);
});

test('service worker ukládá všechny skripty aplikace', () => {
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  for (const f of readdirSync(new URL('../public/js', import.meta.url))) assert.ok(sw.includes(`'/js/${f}'`), f);
});
