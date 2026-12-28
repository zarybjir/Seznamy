// API a tik proti dvěma úložištím: v paměti a v SQLite jako v produkci.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { naMs } from '../public/js/cas.js';
import { ABECEDA, prectiKod, zobrazKod } from '../public/js/model.js';
import { vytvorServer } from '../server/jadro.mjs';
import { pametoveUloziste } from '../server/pamet.mjs';
import { sqlUloziste } from '../server/uloziste.mjs';

const P = 'Europe/Prague';
const DEN = 86400e3;
const T0 = naMs({ r: 2027, m: 3, d: 27, h: 7, min: 0 }, P);
const ID = (n) => `zarizeni${n}`;
const sub = (n) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${n}`,
  keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) },
});
const polozka = (n, dalsi = {}) => ({ key: `polozka${n}`, nazev: `Věc ${n}`, mnozstvi: null, jednotka: '', splneno: false, ...dalsi });

function sada(nazev, pripravUloziste) {
  describe(nazev, () => {
    let u; let uklid; let api; let zpravy; let ted; let stavPush;
    before(async () => { ({ nove: u, uklid } = await pripravUloziste()); });
    after(() => uklid());
    beforeEach(async () => {
      ted = T0; zpravy = []; stavPush = () => 201;
      const s = await u();
      api = { ...s, ...vytvorServer({
        ...s, verejnyKlic: 'K', ted: () => ted,
        posli: async (r, z) => { const st = stavPush(r.endpoint); if (st === 201) zpravy.push({ kam: r.endpoint.split('/').pop(), ...z }); return st; },
      }) };
    });

    const volej = async (metoda, cesta, telo) => {
      const r = await api.obsluz(new Request(`https://x.test/api/${cesta}`, {
        method: metoda, body: telo === undefined ? undefined : typeof telo === 'string' ? telo : JSON.stringify(telo),
      }));
      return { status: r.status, ...(await r.json()) };
    };
    const novySeznam = (polozky = []) => volej('POST', 'sdilene', { typ: 'seznam', data: { nazev: 'Nákup', polozky } });
    const noveUpozorneni = (d) => volej('POST', 'sdilene', {
      typ: 'upozorneni', data: { nazev: 'Léky', zacatek: T0 + 3600e3, opakovani: 'none', pasmo: P, ...d },
    });
    const prihlas = (n, ...kody) => volej('POST', 'push', { zarizeni: ID(n), jmeno: `Telefon ${n}`, sub: sub(n), kody });

    test('seznam: vytvoření, změny, čtení', async () => {
      const { status, kod } = await novySeznam([polozka(1)]);
      assert.equal(status, 200);
      assert.match(kod, new RegExp(`^[${ABECEDA}]{12}$`));
      await volej('POST', `sdilene/${kod}`, { op: 'pridat', polozka: polozka(2, { mnozstvi: 1.5, jednotka: 'kg' }) });
      await volej('POST', `sdilene/${kod}`, { op: 'pridat', polozka: polozka(2) });
      await volej('POST', `sdilene/${kod}`, { op: 'splnit', key: 'polozka1', splneno: true });
      await volej('POST', `sdilene/${kod}`, { op: 'prejmenovat', nazev: ' Velký  nákup ' });
      let { data } = await volej('GET', `sdilene/${zobrazKod(kod).toLowerCase()}`);
      assert.equal(data.nazev, 'Velký  nákup');
      assert.deepEqual(data.polozky.map((p) => [p.nazev, p.mnozstvi, p.jednotka, p.splneno]), [['Věc 1', null, '', true], ['Věc 2', 1.5, 'kg', false]]);
      ({ data } = await volej('POST', `sdilene/${kod}`, { op: 'smazat', key: 'polozka1' }));
      assert.equal(data.polozky.length, 1);
      assert.equal((await volej('POST', `sdilene/${kod}`, { op: 'splnit', key: 'polozka1', splneno: false })).status, 404);
    });

    test('souběžné změny ze dvou telefonů se neztratí', async () => {
      const { kod } = await novySeznam();
      const v = await Promise.all([1, 2, 3, 4].map((n) => volej('POST', `sdilene/${kod}`, { op: 'pridat', polozka: polozka(n) })));
      assert.deepEqual(v.map((x) => x.status), [200, 200, 200, 200]);
      assert.equal((await volej('GET', `sdilene/${kod}`)).data.polozky.length, 4);
    });

    test('neplatný vstup se odmítne a nic nezmění', async () => {
      const { kod, data } = await novySeznam([polozka(1)]);
      const spatne = [
        [400, 'GET', 'sdilene/ABC'],
        [400, 'GET', 'sdilene/%2e%2e%2fpush'],
        [404, 'GET', 'sdilene/000000000000'],
        [404, 'POST', 'sdilene/000000000000', { op: 'prejmenovat', nazev: 'x' }],
        [404, 'GET', 'neco'],
        [404, 'PUT', `sdilene/${kod}`],
        [400, 'POST', 'sdilene', '{'],
        [400, 'POST', 'sdilene', 'null'],
        [400, 'POST', 'sdilene', { typ: 'jiny', data: {} }],
        [400, 'POST', 'sdilene', { typ: 'seznam' }],
        [400, 'POST', 'sdilene', { typ: 'seznam', data: { nazev: '  ', polozky: [] } }],
        [400, 'POST', 'sdilene', { typ: 'seznam', data: { nazev: 'x'.repeat(101), polozky: [] } }],
        [400, 'POST', 'sdilene', { typ: 'seznam', data: { nazev: 'x', polozky: Array.from({ length: 501 }, (_, i) => polozka(i)) } }],
        [413, 'POST', 'sdilene', { typ: 'seznam', data: { nazev: 'x'.repeat(400_001), polozky: [] } }],
        [400, 'POST', `sdilene/${kod}`, { op: 'pridat', polozka: polozka(2, { nazev: '' }) }],
        [400, 'POST', `sdilene/${kod}`, { op: 'pridat', polozka: polozka(2, { mnozstvi: -1 }) }],
        [400, 'POST', `sdilene/${kod}`, { op: 'pridat', polozka: polozka(2, { mnozstvi: '2' }) }],
        [400, 'POST', `sdilene/${kod}`, { op: 'pridat', polozka: polozka(2, { key: '<b>' }) }],
        [400, 'POST', `sdilene/${kod}`, { op: 'constructor' }],
        [400, 'POST', `sdilene/${kod}`, { op: 'prejmenovat', nazev: '' }],
        [400, 'POST', 'sdilene', { typ: 'upozorneni', data: { nazev: 'x', zacatek: 'zítra', opakovani: 'none', pasmo: P } }],
        [400, 'POST', 'sdilene', { typ: 'upozorneni', data: { nazev: 'x', zacatek: T0, opakovani: 'toString', pasmo: P } }],
        [400, 'POST', 'sdilene', { typ: 'upozorneni', data: { nazev: 'x', zacatek: T0, opakovani: 'none', pasmo: 'Mars/Base' } }],
        [400, 'POST', 'push', { zarizeni: ID(1), jmeno: 'x', kody: [kod], sub: { ...sub(1), endpoint: 'https://169.254.169.254/' } }],
        [400, 'POST', 'push', { zarizeni: ID(1), jmeno: 'x', kody: [kod], sub: { ...sub(1), endpoint: 'https://fcm.googleapis.com.zlo.cz/' } }],
        [400, 'POST', 'push', { zarizeni: ID(1), jmeno: 'x', kody: ['spatne'], sub: sub(1) }],
      ];
      for (const [status, metoda, cesta, telo] of spatne) {
        const o = await volej(metoda, cesta, telo);
        assert.equal(o.status, status, `${metoda} ${cesta} ${JSON.stringify(telo)?.slice(0, 120)}`);
        assert.ok(o.chyba);
      }
      assert.deepEqual((await volej('GET', `sdilene/${kod}`)).data, data);
    });

    test('nově sdílený seznam přijde vybranému telefonu hned', async () => {
      const a = await novySeznam();
      await prihlas(1, a.kod); await prihlas(2, a.kod);
      assert.deepEqual((await volej('GET', `sdilene/${a.kod}`)).telefony, [{ id: ID(1), jmeno: 'Telefon 1' }, { id: ID(2), jmeno: 'Telefon 2' }]);
      const b = await novySeznam();
      const o = await volej('POST', 'poslat', { kod: b.kod, pres: a.kod, komu: ID(2), od: 'Telefon 1' });
      assert.equal(o.status, 200);
      assert.deepEqual(zpravy, [{ kam: '2', titul: 'Sdílený seznam', text: 'Nákup (od: Telefon 1)', url: `/#kod=${b.kod}`, tag: b.kod }]);
      assert.equal((await volej('POST', 'poslat', { kod: b.kod, pres: a.kod, komu: ID(9), od: 'x' })).status, 404);
    });

    test('přidaná položka: ostatní se dozvědí o každé, dávka se skládá do jedné zprávy', async () => {
      const { kod } = await novySeznam();
      await prihlas(1, kod); await prihlas(2, kod);
      const pridej = (n, od, dalsi) => volej('POST', `sdilene/${kod}`, { op: 'pridat', polozka: polozka(n, n === 2 ? { mnozstvi: 1.5, jednotka: 'l' } : {}), od: { id: ID(od), jmeno: `Telefon ${od}` }, ...dalsi });
      const texty = () => zpravy.splice(0).map((z) => [z.kam, z.text, z.tise]);
      await pridej(1, 1);
      assert.deepEqual(zpravy, [{ kam: '2', titul: 'Nákup', text: 'Přibylo: Věc 1 (Telefon 1)', url: `/#kod=${kod}`, tag: kod, tise: false }]);
      texty();
      await pridej(1, 1); // opakovaně odeslaný požadavek
      assert.deepEqual(texty(), []);
      await pridej(2, 1);
      assert.deepEqual(texty(), [['2', 'Přibylo: Věc 1, 1,5 l Věc 2 (Telefon 1)', true]]);
      await pridej(3, 2);
      assert.deepEqual(texty(), [['1', 'Přibylo: Věc 3 (Telefon 2)', false]]);
      await volej('POST', `sdilene/${kod}`, { op: 'splnit', key: 'polozka1', splneno: true, od: { id: ID(1), jmeno: 'x' } });
      await pridej(4, 1, { tise: true });
      assert.deepEqual(texty(), []);
      await pridej(5, 1);
      assert.deepEqual(texty(), [['2', 'Přibylo: 1,5 l Věc 2, Věc 5 (Telefon 1)', true]], 'splněná se už neuvádí');
      ted += 11 * 60e3;
      await pridej(6, 1);
      assert.deepEqual(texty(), [['2', 'Přibylo: Věc 6 (Telefon 1)', false]], 'po odstupu nová dávka');
      for (let n = 7; n < 20; n++) await pridej(n, 1);
      assert.match(texty().at(-1)[1], /^Přibylo: Věc 10, .*Věc 19 a další \(4\) \(Telefon 1\)$/);
      // Nedoručitelná zpráva ani chybný odesílatel nesmí shodit uložení.
      stavPush = () => 503;
      assert.equal((await pridej(20, 1)).status, 200);
      assert.equal((await volej('POST', `sdilene/${kod}`, { op: 'pridat', polozka: polozka(21), od: 'nesmysl' })).data.polozky.length, 21);
      assert.equal((await volej('GET', `sdilene/${kod}`)).oznameno, undefined);
    });

    test('telefon přihlášený až po první položce dostane zprávu o další hned', async () => {
      const { kod } = await novySeznam();
      await prihlas(1, kod);
      const pridej = (n) => volej('POST', `sdilene/${kod}`, { op: 'pridat', polozka: polozka(n), od: { id: ID(1), jmeno: 'A' } });
      await pridej(1);
      await prihlas(2, kod);
      ted += 60e3; await pridej(2);
      assert.deepEqual(zpravy.map((z) => [z.kam, z.text]), [['2', 'Přibylo: Věc 1, Věc 2 (A)']]);
    });

    test('záznam o oznámení ve starém tvaru nevadí', async () => {
      const { kod } = await novySeznam();
      await prihlas(1, kod); await prihlas(2, kod);
      const z = await api.sdilene.get(kod, { type: 'json' });
      await api.sdilene.setJSON(kod, { ...z, oznameno: { [ID(1)]: ted } });
      await volej('POST', `sdilene/${kod}`, { op: 'pridat', polozka: polozka(1), od: { id: ID(1), jmeno: 'A' } });
      assert.equal(zpravy.length, 1);
    });

    // --- skupiny ---
    const novaSkupina = () => volej('POST', 'sdilene', { typ: 'skupina', data: { nazev: 'Domácnost' } });
    const doSkupiny = (skupina, kod, typ, data, dalsi) => volej('POST', 'sdilene', {
      typ, kod, skupina, od: { id: ID(1), jmeno: 'Telefon 1' }, ...dalsi,
      data: { ...(typ === 'seznam' ? { nazev: 'Nákup', polozky: [] } : { nazev: 'Léky', zacatek: T0 + 3600e3, opakovani: 'none', pasmo: P }), ...data },
    });
    const [KS, KU] = ['AAAA00000001', 'AAAA00000002'];

    test('skupina: seznam i událost patří všem telefonům skupiny', async () => {
      const { kod: g } = await novaSkupina();
      await prihlas(1, g); await prihlas(2, g);
      assert.equal((await doSkupiny(g, KS, 'seznam')).status, 200);
      await doSkupiny(g, KS, 'seznam'); // opakovaný požadavek
      await doSkupiny(g, KU, 'upozorneni');
      assert.deepEqual(zpravy.splice(0).map((z) => [z.kam, z.titul, z.text, z.url]), [
        ['2', 'Domácnost', 'Nový seznam: Nákup (Telefon 1)', `/#kod=${KS}`],
        ['2', 'Domácnost', 'Nová událost: Léky (Telefon 1)', `/#kod=${KU}`]]);
      const o = await volej('GET', `sdilene/${g}`);
      assert.deepEqual(o.obsah.map((c) => [c.kod, c.typ, c.data.nazev]), [[KS, 'seznam', 'Nákup'], [KU, 'upozorneni', 'Léky']]);
      assert.equal(o.telefony.length, 2);
      assert.equal((await volej('GET', `sdilene/${KS}`)).skupina, g);
      // Přidaná položka i čas události jdou telefonům skupiny.
      await volej('POST', `sdilene/${KS}`, { op: 'pridat', polozka: polozka(1), od: { id: ID(2), jmeno: 'Telefon 2' } });
      assert.deepEqual(zpravy.splice(0).map((z) => [z.kam, z.text]), [['1', 'Přibylo: Věc 1 (Telefon 2)']]);
      ted = T0 + 3600e3; await api.tik();
      assert.deepEqual(zpravy.splice(0).map((z) => z.kam).sort(), ['1', '2']);
      // Kdo skupinu opustí, už nic nedostává.
      await volej('POST', 'odhlasit', { zarizeni: ID(2), kody: [g] });
      await volej('POST', `sdilene/${KS}`, { op: 'pridat', polozka: polozka(2), od: { id: ID(1), jmeno: 'Telefon 1' } });
      assert.equal(zpravy.length, 0);
    });

    test('skupina: opakování po výpadku jde telefonům skupiny', async () => {
      const { kod: g } = await novaSkupina();
      await prihlas(1, g);
      await doSkupiny(g, KU, 'upozorneni');
      stavPush = () => 503;
      ted = T0 + 3600e3; await api.tik();
      stavPush = () => 201;
      ted += 60e3; await api.tik();
      assert.deepEqual(zpravy.map((z) => [z.kam, z.titul]), [['1', 'Léky']]);
    });

    test('skupina: přejmenování, smazání člena, souběžné přidání', async () => {
      const { kod: g } = await novaSkupina();
      const kody = ['AAAA0000000A', 'AAAA0000000B', 'AAAA0000000C'];
      const v = await Promise.all(kody.map((k) => doSkupiny(g, k, 'seznam')));
      assert.deepEqual(v.map((x) => x.status), [200, 200, 200]);
      assert.equal((await volej('GET', `sdilene/${g}`)).obsah.length, 3);
      assert.equal((await volej('POST', `sdilene/${g}`, { op: 'prejmenovat', nazev: 'Chata' })).data.nazev, 'Chata');
      await volej('DELETE', `sdilene/${kody[1]}`);
      assert.deepEqual((await volej('GET', `sdilene/${g}`)).data.cleni.map((c) => c.kod).sort(), [kody[0], kody[2]]);
      assert.equal((await volej('DELETE', `sdilene/${g}`)).status, 400);
      assert.equal((await volej('POST', `sdilene/${g}`, { op: 'pridat', polozka: polozka(1) })).status, 400);
      assert.equal((await doSkupiny('000000000000', 'AAAA0000000D', 'seznam')).status, 404);
      assert.equal((await doSkupiny(kody[0], 'AAAA0000000D', 'seznam')).status, 404, 'seznam není skupina');
      const { kod: g2 } = await novaSkupina();
      assert.equal((await doSkupiny(g2, kody[0], 'seznam')).status, 409, 'kód z jiné skupiny');
      assert.equal((await volej('GET', `sdilene/${g2}`)).obsah.length, 0);
    });

    test('událost přesunutá do skupiny: kopie zmizí a doručený termín se neopakuje', async () => {
      const { kod: g } = await novaSkupina();
      await prihlas(1, g);
      const kopie = (kod, opakovani) => volej('POST', 'sdilene', {
        typ: 'upozorneni', kod, data: { nazev: 'Léky', zacatek: T0, opakovani, pasmo: P },
        telefon: { zarizeni: ID(1), jmeno: 'A', sub: sub(1) },
      });
      await kopie('BBBB00000001', 'none'); await kopie('BBBB00000002', 'denne'); await kopie('BBBB00000003', 'denne');
      ted = T0 + 60e3; await api.tik();
      assert.equal(zpravy.splice(0).length, 3);
      await doSkupiny(g, KU, 'upozorneni', { zacatek: T0 }, { pushKod: 'BBBB00000001' });
      const denni = await doSkupiny(g, KS, 'upozorneni', { zacatek: T0, opakovani: 'denne' }, { pushKod: 'BBBB00000002' });
      assert.equal(denni.data.kdy, T0 + 23 * 3600e3, 'další den ve stejný místní čas, mezi nimi začíná letní čas');
      assert.equal((await volej('GET', 'sdilene/BBBB00000001')).status, 404);
      await api.tik();
      assert.equal(zpravy.length, 0);
      ted = denni.data.kdy + 60e3; await api.tik();
      assert.equal(zpravy.length, 2, 'zbylá kopie a jedna přesunutá');
      // Bez kopie rozhoduje telefon: proběhlá se neoznámí, zpožděně odeslaná ano.
      zpravy.length = 0;
      await doSkupiny(g, 'AAAA00000003', 'upozorneni', { zacatek: T0, odeslano: T0 });
      await doSkupiny(g, 'AAAA00000004', 'upozorneni', { nazev: 'Pozdě', zacatek: T0 });
      await api.tik();
      assert.deepEqual(zpravy.map((z) => z.titul), ['Pozdě']);
    });

    test('přesun mezi skupinami: tentýž záznam, změny i notifikace jdou za ním', async () => {
      const [{ kod: x }, { kod: y }] = [await novaSkupina(), await novaSkupina()];
      await prihlas(1, x); await prihlas(2, x); await prihlas(1, y); await prihlas(3, y);
      await doSkupiny(x, KS, 'seznam');
      zpravy.length = 0;
      const telo = { kod: KS, skupina: y, od: { id: ID(1), jmeno: 'A' } };
      const pridani = volej('POST', `sdilene/${KS}`, { op: 'pridat', polozka: polozka(1) });
      assert.equal((await volej('POST', 'presun', telo)).status, 200);
      await pridani;
      await volej('POST', 'presun', telo); // ztracená odpověď
      const obsah = async (g) => (await volej('GET', `sdilene/${g}`)).obsah.map((c) => [c.kod, c.data.polozky.length]);
      assert.deepEqual([await obsah(x), await obsah(y)], [[], [[KS, 1]]]);
      assert.deepEqual(zpravy.splice(0).map((z) => [z.kam, z.text]), [['3', 'Nový seznam: Nákup (A)']]);
      await volej('POST', `sdilene/${KS}`, { op: 'pridat', polozka: polozka(2), od: { id: ID(1), jmeno: 'A' } });
      assert.deepEqual(zpravy.map((z) => z.kam), ['3']);
      assert.equal((await volej('POST', 'presun', { kod: KS, skupina: '000000000000' })).status, 404);
      assert.equal((await volej('POST', 'presun', { kod: '000000000000', skupina: y })).status, 404);
      assert.equal((await volej('POST', 'presun', { kod: x, skupina: y })).status, 400, 'skupina do skupiny nepatří');
      assert.equal((await volej('DELETE', `sdilene/${KS}`)).data.polozky.length, 2, 'smazání vrátí poslední stav');
    });

    test('souběžný přesun tam a zpátky záznam neztratí', async () => {
      const [{ kod: x }, { kod: y }] = [await novaSkupina(), await novaSkupina()];
      await doSkupiny(x, KS, 'seznam');
      for (let i = 0; i < 25; i++) {
        await Promise.all([y, x].map(async (skupina, j) => {
          if (j) await new Promise((k) => setTimeout(k, i % 5));
          return volej('POST', 'presun', { kod: KS, skupina });
        }));
        const obsah = await Promise.all([x, y].map(async (g) => (await volej('GET', `sdilene/${g}`)).obsah.length));
        assert.equal(obsah[0] + obsah[1], 1, `pokus ${i}`);
      }
    });

    test('kopie události přesunuté mezi nesdílené neopakuje doručený termín', async () => {
      const kopie = (kod, opakovani) => volej('POST', 'sdilene', {
        typ: 'upozorneni', kod, data: { nazev: 'Léky', zacatek: T0, opakovani, pasmo: P, odeslano: T0 },
        telefon: { zarizeni: ID(1), jmeno: 'A', sub: sub(1) },
      });
      await kopie('BBBB00000001', 'denne'); await kopie('BBBB00000002', 'none');
      ted = T0 + 60e3; await api.tik();
      assert.equal(zpravy.length, 0);
    });

    test('rozdělení: seznamy a události dostanou vlastní skupinu, telefony zůstanou', async () => {
      const { kod: g } = await volej('POST', 'sdilene', { typ: 'skupina', data: { nazev: 'Domácnost', barva: 3 } });
      await prihlas(1, g); await prihlas(2, g);
      await doSkupiny(g, KS, 'seznam'); await doSkupiny(g, KU, 'upozorneni');
      // Ptá se každý telefon zvlášť, třeba i naráz.
      const v = await Promise.all([1, 2, 3].map(() => volej('POST', 'rozdelit', { kod: g })));
      const { udalosti } = v[0];
      assert.match(udalosti, /^[0-9A-Z]{12}$/);
      for (const x of v) assert.deepEqual(x, { status: 200, druh: 'seznam', udalosti });
      const [s, u] = [await volej('GET', `sdilene/${g}`), await volej('GET', `sdilene/${udalosti}`)];
      assert.deepEqual([s.data.druh, s.obsah.map((c) => c.kod), s.data.cleni.length], ['seznam', [KS], 1]);
      assert.deepEqual([u.data.druh, u.data.nazev, u.data.barva, u.obsah.map((c) => c.kod)], ['upozorneni', 'Domácnost', 3, [KU]]);
      assert.equal(u.telefony.length, 2);
      // Opuštění událostí se seznamů netýká.
      await volej('POST', 'odhlasit', { zarizeni: ID(2), kody: [udalosti] });
      zpravy.length = 0;
      ted = T0 + 3600e3; await api.tik();
      await volej('POST', `sdilene/${KS}`, { op: 'pridat', polozka: polozka(1), od: { id: ID(1), jmeno: 'A' } });
      assert.deepEqual(zpravy.map((z) => [z.kam, z.titul]), [['1', 'Léky'], ['2', 'Nákup']]);
      // Druhý druh do skupiny nejde založit ani přesunout.
      assert.equal((await doSkupiny(g, 'AAAA00000003', 'upozorneni')).status, 400);
      assert.equal((await volej('GET', 'sdilene/AAAA00000003')).status, 404);
      assert.equal((await volej('POST', 'presun', { kod: KU, skupina: g })).status, 400);
      assert.equal((await volej('GET', `sdilene/${udalosti}`)).obsah.length, 1);
      await volej('POST', `sdilene/${g}`, { op: 'prejmenovat', nazev: 'Doma' });
      assert.equal((await volej('POST', 'rozdelit', { kod: g })).udalosti, udalosti);
    });

    test('rozdělení: skupina s jediným druhem zůstane celá', async () => {
      const [{ kod: x }, { kod: y }] = [await novaSkupina(), await novaSkupina()];
      await doSkupiny(x, KU, 'upozorneni');
      assert.deepEqual(await volej('POST', 'rozdelit', { kod: x }), { status: 200, druh: 'upozorneni', udalosti: null });
      assert.deepEqual(await volej('POST', 'rozdelit', { kod: y }), { status: 200, druh: 'seznam', udalosti: null });
      assert.equal((await volej('GET', `sdilene/${x}`)).obsah.length, 1);
      assert.equal((await volej('POST', 'rozdelit', { kod: KU })).status, 400);
      assert.equal((await volej('POST', 'sdilene', { typ: 'skupina', data: { nazev: 'X', druh: 'jiny' } })).status, 400);
    });

    test('převod: oba telefony dostanou stejnou skupinu a sdílení zůstane', async () => {
      const { kod } = await novySeznam([polozka(1)]);
      await prihlas(1, kod); await prihlas(2, kod);
      const v = await Promise.all([1, 2, 3].map(() => volej('POST', 'prevest', { kod })));
      const g = v[0].kod;
      assert.deepEqual(v.map((x) => x.kod), [g, g, g]);
      assert.notEqual(g, kod);
      const o = await volej('GET', `sdilene/${g}`);
      assert.deepEqual([o.data.nazev, o.obsah.map((c) => c.kod), o.telefony.map((t) => t.id).sort()], ['Nákup', [kod], [ID(1), ID(2)]]);
      assert.equal((await api.sdilene.list()).blobs.length, 2, 'nezbyla skupina navíc');
      assert.equal((await volej('POST', 'prevest', { kod: g })).kod, g);
      assert.equal((await volej('POST', 'prevest', { kod: '000000000000' })).status, 404);
      // Dosud neaktualizovaný telefon pracuje dál s kódem seznamu.
      await prihlas(3, kod);
      await volej('POST', `sdilene/${kod}`, { op: 'pridat', polozka: polozka(2), od: { id: ID(1), jmeno: 'A' } });
      assert.deepEqual(zpravy.map((z) => z.kam).sort(), ['2', '3']);
    });

    test('vyprázdnění smaže jen škrtnuté položky, které telefon viděl', async () => {
      const { kod } = await novySeznam([polozka(1, { splneno: true }), polozka(2), polozka(3, { splneno: true }), polozka(4, { splneno: true })]);
      const nazvy = (o) => o.data.polozky.map((p) => p.nazev);
      assert.deepEqual(nazvy(await volej('POST', `sdilene/${kod}`, { op: 'vyprazdnit', klice: ['polozka1', 'polozka2', 'polozka3'] })), ['Věc 2', 'Věc 4']);
      const zpet = { op: 'vratit', polozky: [polozka(1, { splneno: true }), polozka(2)] };
      assert.deepEqual(nazvy(await volej('POST', `sdilene/${kod}`, zpet)), ['Věc 2', 'Věc 4', 'Věc 1']);
      assert.equal((await volej('POST', `sdilene/${kod}`, { op: 'vyprazdnit' })).status, 400);
    });

    test('registrace: opakovaná nepřidá duplicitu, odhlášení ji odebere', async () => {
      const { kod } = await novySeznam();
      await prihlas(1, kod); await prihlas(1, kod);
      assert.equal((await prihlas(2, kod, '000000000000')).prihlaseno, 1);
      assert.equal((await volej('GET', `sdilene/${kod}`)).telefony.length, 2);
      await volej('POST', 'odhlasit', { zarizeni: ID(1), kody: [kod] });
      assert.deepEqual((await volej('GET', `sdilene/${kod}`)).telefony.map((t) => t.id), [ID(2)]);
    });

    test('jednorázové upozornění dorazí jednou všem telefonům', async () => {
      const { kod } = await noveUpozorneni();
      await prihlas(1, kod); await prihlas(2, kod);
      assert.equal((await volej('GET', 'tik')).splatnych, 0);
      ted = T0 + 3600e3;
      assert.deepEqual(await api.tik(), { splatnych: 1, doruceno: 2, chyb: 0 });
      assert.deepEqual(zpravy.map((z) => [z.kam, z.titul]).sort(), [['1', 'Léky'], ['2', 'Léky']]);
      ted += 60e3;
      assert.equal((await api.tik()).splatnych, 0);
      assert.equal(zpravy.length, 2);
      assert.equal((await api.terminy.list()).blobs.length, 0);
    });

    test('souběžné tiky doručí jen jednou', async () => {
      const { kod } = await noveUpozorneni({ opakovani: 'denne' });
      await prihlas(1, kod);
      ted = T0 + 3600e3;
      await Promise.all([api.tik(), api.tik(), api.tik()]);
      assert.equal(zpravy.length, 1);
      assert.equal((await api.terminy.list()).blobs.length, 1);
    });

    test('opakované se posune na 8:00 dalšího dne i přes letní čas', async () => {
      const { kod, data } = await noveUpozorneni({ opakovani: 'denne' });
      await prihlas(1, kod);
      ted = data.kdy + 30e3; await api.tik();
      const dalsi = (await volej('GET', `sdilene/${kod}`)).data.kdy;
      assert.equal(dalsi, naMs({ r: 2027, m: 3, d: 28, h: 8, min: 0 }, P));
      ted = dalsi; await api.tik();
      assert.equal(zpravy.length, 2);
    });

    test('po několikadenním výpadku přijde opakované jen jednou', async () => {
      const { kod } = await noveUpozorneni({ opakovani: 'denne' });
      await prihlas(1, kod);
      ted = T0 + 5 * DEN; await api.tik(); await api.tik();
      assert.equal(zpravy.length, 1);
      assert.ok((await volej('GET', `sdilene/${kod}`)).data.kdy > ted);
    });

    test('změna času, splnění a vrácení', async () => {
      const { kod } = await noveUpozorneni();
      await prihlas(1, kod);
      await volej('POST', `sdilene/${kod}`, { op: 'upravit', zacatek: T0 + 2 * 3600e3 });
      ted = T0 + 3600e3; await api.tik();
      assert.equal(zpravy.length, 0);
      await volej('POST', `sdilene/${kod}`, { op: 'splnit', splneno: true });
      ted = T0 + 3 * 3600e3; await api.tik();
      assert.equal(zpravy.length, 0);
      await volej('POST', `sdilene/${kod}`, { op: 'splnit', splneno: false });
      await api.tik();
      assert.equal(zpravy.length, 0, 'uplynulý termín se po vrácení nedoručuje');
      await volej('POST', `sdilene/${kod}`, { op: 'upravit', zacatek: ted + 60e3 });
      ted += 60e3; await api.tik();
      assert.equal(zpravy.length, 1);
    });

    test('přejmenování po doručení neposílá znovu', async () => {
      const { kod } = await noveUpozorneni();
      await prihlas(1, kod);
      ted = T0 + 3600e3; await api.tik();
      await volej('POST', `sdilene/${kod}`, { op: 'upravit', nazev: 'Jinak', zacatek: T0 + 3600e3, opakovani: 'none', pasmo: P });
      ted += 60e3; await api.tik();
      assert.equal(zpravy.length, 1);
    });

    test('neplatná registrace (410) se smaže, výpadek (503) ne', async () => {
      const { kod } = await noveUpozorneni({ opakovani: 'denne' });
      await prihlas(1, kod); await prihlas(2, kod); await prihlas(3, kod);
      stavPush = (e) => ({ 1: 410, 2: 503, 3: 201 }[e.at(-1)]);
      ted = T0 + 3600e3; await api.tik();
      assert.deepEqual((await volej('GET', `sdilene/${kod}`)).telefony.map((t) => t.id).sort(), [ID(2), ID(3)]);
      assert.equal(zpravy.length, 1);
    });

    test('po výpadku push služby se doručí později a jen tam, kam to nedošlo', async () => {
      const { kod } = await noveUpozorneni();
      await prihlas(1, kod); await prihlas(2, kod);
      stavPush = (e) => (e.endsWith('/2') ? 503 : 201);
      ted = T0 + 3600e3; await api.tik();
      assert.deepEqual(zpravy.map((z) => z.kam), ['1']);
      stavPush = () => 201;
      await api.tik();
      assert.equal(zpravy.length, 1, 'odstup se dodrží');
      ted += 60e3;
      await Promise.all([api.tik(), api.tik(), api.tik()]);
      assert.deepEqual(zpravy.map((z) => z.kam), ['1', '2']);
      ted += DEN; await api.tik();
      assert.equal(zpravy.length, 2);
      assert.equal((await api.terminy.list()).blobs.length, 0);
    });

    test('opakovaná: nastalý termín čeká na odškrtnutí, opakování jde dál', async () => {
      const { kod, data } = await noveUpozorneni({ opakovani: 'tydne' });
      await prihlas(1, kod);
      const t1 = T0 + 3600e3;
      assert.deepEqual([data.kdy, data.nevyrizeno], [t1, null]);
      const stav = async () => { const { data: d } = await volej('GET', `sdilene/${kod}`); return [d.kdy, d.nevyrizeno, d.splneno]; };
      const op = async (o) => (await volej('POST', `sdilene/${kod}`, o)).status;
      ted = t1; await api.tik();
      const [t2] = await stav();
      assert.ok(t2 > t1);
      assert.deepEqual(await stav(), [t2, t1, false]);
      await op({ op: 'upravit', nazev: 'Léky ráno' });
      assert.deepEqual(await stav(), [t2, t1, false], 'přejmenování nic neodškrtne');
      assert.equal(await op({ op: 'vyridit', termin: t1 }), 200);
      assert.deepEqual(await stav(), [t2, null, false]);
      assert.equal(await op({ op: 'nevyridit', termin: t1 }), 200);
      assert.deepEqual(await stav(), [t2, t1, false]);
      // Odškrtnutí předem termín přeskočí a notifikace nepřijde; vrácení ho obnoví.
      await op({ op: 'vyridit', termin: t2 });
      const [t3] = await stav();
      assert.deepEqual(await stav(), [t3, null, false]);
      zpravy.length = 0;
      ted = t2; await api.tik();
      assert.equal(zpravy.length, 0);
      ted = t2 - 60e3; await op({ op: 'nevyridit', termin: t2 });
      ted = t2; await api.tik();
      assert.equal(zpravy.length, 1);
      assert.deepEqual(await stav(), [t3, t2, false]);
      for (const termin of [t2 + 60e3, null, 'x', t3 + 1]) assert.equal(await op({ op: 'vyridit', termin }), 400);
      // Po změně času jde starý nastalý termín pořád odškrtnout.
      await op({ op: 'upravit', zacatek: t3 + 7200e3 });
      assert.equal((await stav())[1], t2);
      assert.equal(await op({ op: 'vyridit', termin: t2 }), 200);
      assert.equal((await stav())[1], null);
      await op({ op: 'splnit', splneno: true });
      assert.equal((await stav())[2], true, 'celé opakování jde pořád ukončit');
    });

    test('kopie z telefonu: odškrtnutí předem platí i na serveru, přejmenování termín nepřeskočí', async () => {
      const t1 = T0 + 3600e3; const t2 = T0 + DEN + 2 * 3600e3 - 3600e3 * 2;
      const posliKopii = (d) => volej('POST', 'sdilene', {
        typ: 'upozorneni', kod: 'ABCD1234EFGH', telefon: { zarizeni: ID(1), jmeno: 'A', sub: sub(1) },
        data: { nazev: 'Léky', zacatek: t1, opakovani: 'denne', pasmo: P, splneno: false, ...d },
      });
      assert.equal((await posliKopii({ kdy: t1, nevyrizeno: null })).data.kdy, t1);
      assert.equal((await posliKopii({ kdy: t2, nevyrizeno: null })).data.kdy, t2, 'další den ve stejný místní čas');
      assert.equal((await posliKopii({ kdy: t1, nevyrizeno: null })).data.kdy, t1, 'vráceno');
      // Telefon už je na dalším termínu, tik ještě neproběhl.
      ted = t1 + 1000;
      await posliKopii({ nazev: 'Léky ráno', kdy: t2, nevyrizeno: t1 });
      await api.tik();
      assert.equal(zpravy.length, 1);
    });

    test('trvalý výpadek se po dni přestane zkoušet, splněné hned', async () => {
      const a = await noveUpozorneni();
      const b = await noveUpozorneni();
      await prihlas(1, a.kod, b.kod);
      stavPush = () => 429;
      ted = T0 + 3600e3; await api.tik();
      assert.equal((await api.terminy.list()).blobs.length, 2);
      await volej('POST', `sdilene/${b.kod}`, { op: 'splnit', splneno: true });
      ted += 60e3; await api.tik();
      assert.equal((await api.terminy.list()).blobs.length, 1);
      ted += DEN; await api.tik();
      assert.equal((await api.terminy.list()).blobs.length, 0);
      assert.equal(zpravy.length, 0);
    });

    test('kopie z telefonu: opakovaný požadavek nevytvoří druhou a telefon je hned přihlášený', async () => {
      const telo = (d) => ({
        typ: 'upozorneni', kod: 'ABCD1234EFGH', telefon: { zarizeni: ID(1), jmeno: 'Telefon 1', sub: sub(1) },
        data: { nazev: 'Léky', zacatek: T0 + 3600e3, opakovani: 'denne', pasmo: P, splneno: false, ...d },
      });
      await Promise.all([volej('POST', 'sdilene', telo()), volej('POST', 'sdilene', telo())]);
      const o = await volej('POST', 'sdilene', telo({ nazev: 'Léky ráno' }));
      assert.equal(o.status, 200);
      ted = T0 + 3600e3; await api.tik();
      assert.deepEqual(zpravy.map((z) => [z.kam, z.titul]), [['1', 'Léky ráno']]);
      await volej('POST', 'sdilene', telo({ nazev: 'Znovu' }));
      await api.tik();
      assert.equal(zpravy.length, 1);
      assert.equal((await volej('POST', 'sdilene', { ...telo(), telefon: undefined })).status, 400);
    });

    test('smazání odstraní data, registrace i termín', async () => {
      const { kod } = await noveUpozorneni();
      await prihlas(1, kod);
      await volej('DELETE', `sdilene/${kod}`);
      assert.equal((await volej('GET', `sdilene/${kod}`)).status, 404);
      assert.equal((await api.terminy.list()).blobs.length, 0);
      ted = T0 + DEN; await api.tik();
      assert.equal(zpravy.length, 0);
    });

    test('osiřelý termín v rejstříku tik uklidí až s odstupem', async () => {
      await api.terminy.set(`${String(T0).padStart(15, '0')}_000000000000`, '1');
      ted = T0 + 60e3; await api.tik();
      assert.equal((await api.terminy.list()).blobs.length, 1);
      ted = T0 + 3600e3; await api.tik();
      assert.equal((await api.terminy.list()).blobs.length, 0);
    });
  });
}

sada('paměť', async () => ({
  nove: async () => ({ sdilene: pametoveUloziste(), push: pametoveUloziste(), terminy: pametoveUloziste() }),
  uklid: () => {},
}));

// Skutečné SQL úložiště z produkce nad SQLite, kterou má Node. Durable Object má
// stejné příkazy, jen jiné rozhraní.
sada('SQLite', async () => ({
  nove: async () => {
    const db = new DatabaseSync(':memory:');
    const sql = { exec(prikaz, ...hodnoty) { const radky = db.prepare(prikaz).all(...hodnoty); return { toArray: () => radky }; } };
    return { sdilene: sqlUloziste(sql, 'sdilene'), push: sqlUloziste(sql, 'push'), terminy: sqlUloziste(sql, 'terminy') };
  },
  uklid: () => {},
}));

test('kód se přečte z odkazu i s pomlčkami, zkrácený ne', () => {
  assert.equal(prectiKod('https://x.cz/#kod=ABCD1234EFGH'), 'ABCD1234EFGH');
  assert.equal(prectiKod(' abcd-1234-efgh '), 'ABCD1234EFGH');
  assert.equal(prectiKod('oooo-iiii-llll'), '000011111111');
  for (const v of ['', 'ABCD1234EFG', 'ABCD1234EFGHJ', 'ABCD1234EFG!', null]) assert.equal(prectiKod(v), null);
});
