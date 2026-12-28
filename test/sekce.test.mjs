import assert from 'node:assert/strict';
import { test } from 'node:test';
import { doSkupin, klicNazvu, OSTATNI, sekceProPolozku } from '../public/js/sekce.js';
import { prectiPolozku } from '../public/js/vstup.js';

const OCEKAVANO = {
  'Koření a dochucovadla': ['kašmírská chilli paprika', 'Sůl', 'sul', 'kuličky černého pepře', 'mletá paprika'],
  'Trvanlivé a suché': ['kyselé okurky', 'rajský protlak', 'hovězí vývar', 'med', 'syrové kešu ořechy', 'ryze', 'káva'],
  'Maso a uzeniny': ['Hovězí krk', 'kure', 'buřt (nebo párky)', 'rybí filé'],
  'Mléčné a chlazené': ['plnotučné mléko', 'mleko', '10 vajec', 'vanilkový jogurt', 'neslané máslo'],
  Pečivo: ['Žitný chléb', 'chleba', 'rohliky'],
  Mražené: ['mražený hrášek', 'vanilková zmrzlina'],
  Nápoje: ['suché červené víno', 'minerálka'],
  'Ovoce a zelenina': ['mrkev', 'rajče', 'okurek', 'zelená paprička', 'medvědí česnek', 'rybíz', 'hroznové víno', 'Brambory'],
  'Drogerie a domácnost': ['toaletní papír', 'houba na nádobí', 'sůl do myčky', 'prací gel'],
  [OSTATNI]: ['něco divného', '', undefined, '<img src=x>'],
};
for (const [sekce, nazvy] of Object.entries(OCEKAVANO)) {
  test(`regál: ${sekce}`, () => { for (const n of nazvy) assert.equal(sekceProPolozku(n), sekce, String(n)); });
}

test('skupiny jdou trasou obchodem, splněné poslední, nic se neztratí', () => {
  const s = doSkupin([['jablka'], ['mléko'], ['sůl'], ['chleba', true], ['cosi']].map(([nazev, splneno = false]) => ({ nazev, splneno })));
  assert.deepEqual(s.map((x) => x.sekce), ['Koření a dochucovadla', 'Mléčné a chlazené', 'Pečivo', 'Ovoce a zelenina', OSTATNI]);
  assert.deepEqual(doSkupin([]), []);
});

test('vlastní pořadí regálů a ručně zařazená položka', () => {
  const polozky = [{ nazev: 'mléko' }, { nazev: 'Chleba' }, { nazev: 'Dýmka' }];
  const s = doSkupin(polozky, { poradi: ['Pečivo', 'Nesmysl'], vazby: [[klicNazvu('dýmka'), 'Nápoje']] });
  assert.deepEqual(s.map((x) => [x.sekce, x.polozky.length]), [['Pečivo', 1], ['Mléčné a chlazené', 1], ['Nápoje', 1]]);
});

test('množství se přečte z jednoho pole', () => {
  const cti = (t) => { const p = prectiPolozku(t); return [p.nazev, p.mnozstvi, p.jednotka]; };
  assert.deepEqual(cti('1,5 l Mléko'), ['Mléko', 1.5, 'l']);
  assert.deepEqual(cti('mléko 2 l'), ['mléko', 2, 'l']);
  assert.deepEqual(cti('500g mouka'), ['mouka', 500, 'g']);
  assert.deepEqual(cti('10 rohlíků'), ['rohlíků', 10, '']);
  assert.deepEqual(cti('2 balení kávy'), ['kávy', 2, 'bal.']);
  assert.deepEqual(cti('2 limetky'), ['limetky', 2, '']);
  assert.deepEqual(cti('3 l'), ['3 l', null, '']);
  assert.deepEqual(cti('0 vajec'), ['0 vajec', null, '']);
  assert.deepEqual(cti('Žitný chléb'), ['Žitný chléb', null, '']);
});
