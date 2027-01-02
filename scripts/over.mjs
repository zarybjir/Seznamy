// Ověří nasazenou aplikaci: node scripts/over.mjs https://adresa
// Založí zkušební seznam a událost, počká na plánovač a zase je smaže.
import assert from 'node:assert/strict';

const adresa = process.argv[2]?.replace(/\/$/, '');
if (!adresa) throw new Error('Chybí adresa.');
const volej = async (metoda, cesta, telo) => {
  const r = await fetch(`${adresa}/api/${cesta}`, { method: metoda, body: telo && JSON.stringify(telo) });
  return { status: r.status, ...(await r.json()) };
};
const ok = (co) => console.log('ok  ', co);

const web = await fetch(adresa);
assert.equal(web.status, 200);
assert.match(web.headers.get('content-security-policy') ?? '', /default-src 'self'/);
const sw = await fetch(`${adresa}/sw.js`);
const text = await sw.text();
const verze = /VERZE = '([0-9a-f]{12})'/.exec(text)?.[1];
assert.ok(verze, 'sw.js nemá verzi');
assert.match(sw.headers.get('cache-control') ?? '', /no-cache/);
assert.equal((await fetch(`${adresa}/sw.js`, { headers: { 'if-none-match': sw.headers.get('etag') } })).status, 304);
for (const [, s] of /SOUBORY = \[([^\]]+)/.exec(text)[1].matchAll(/'([^']+)'/g)) assert.equal((await fetch(adresa + s)).status, 200, s);
ok(`web, hlavičky, verze ${verze}`);

const { klic } = await volej('GET', 'klic');
assert.match(klic, /^[\w-]{87}$/);
assert.equal((await volej('GET', 'klic')).klic, klic);
ok('klíč pro notifikace');

const kody = [];
try {
  const { kod } = await volej('POST', 'sdilene', { typ: 'seznam', data: { nazev: 'Zkouška nasazení', polozky: [] } });
  kody.push(kod);
  const v = await Promise.all(Array.from({ length: 10 }, (_, i) => volej('POST', `sdilene/${kod}`, { op: 'pridat', polozka: { key: `polozka${i}`, nazev: `Věc ${i}` } })));
  assert.deepEqual([...new Set(v.map((x) => x.status))], [200]);
  assert.equal((await volej('GET', `sdilene/${kod}`)).data.polozky.length, 10);
  assert.equal((await volej('GET', 'sdilene/000000000000')).status, 404);
  assert.match((await volej('GET', 'kopie/000000000000')).chyba, /Kopie seznamu/);
  ok('seznam a souběžné zápisy');

  // Živé spojení: změna přijde hned. Skupina se nezakládá, protože smazat by nešla.
  const ws = new WebSocket(`${adresa.replace(/^http/, 'ws')}/api/zive?kody=${kod}`);
  const zprava = () => new Promise((r, x) => { ws.onmessage = (e) => r(e.data); ws.onerror = x; setTimeout(x, 10_000, new Error('živé spojení se neozvalo')); });
  const pong = zprava();
  ws.onopen = () => ws.send('ping');
  assert.equal(await pong, 'pong');
  const zmena = zprava();
  await volej('POST', `sdilene/${kod}`, { op: 'prejmenovat', nazev: 'Zkouška nasazení 2', od: { id: 'zkouska01', jmeno: 'x' } });
  assert.deepEqual(JSON.parse(await zmena), { kod, od: 'zkouska01' });
  ws.close();
  ok('živé spojení');

  const u = await volej('POST', 'sdilene', { typ: 'upozorneni', data: { nazev: 'Zkouška nasazení', zacatek: Date.now(), opakovani: 'none', pasmo: 'Europe/Prague' } });
  kody.push(u.kod);
  const od = Date.now();
  let odeslano = null;
  while (!odeslano && Date.now() - od < 150_000) {
    await new Promise((r) => setTimeout(r, 5000));
    odeslano = (await volej('GET', `sdilene/${u.kod}`)).data.odeslano;
  }
  assert.ok(odeslano, 'plánovač se do 150 sekund neozval');
  ok(`plánovač, odezva do ${Math.round((Date.now() - od) / 1000)} s`);
} finally {
  for (const kod of kody) await volej('DELETE', `sdilene/${kod}`);
}
