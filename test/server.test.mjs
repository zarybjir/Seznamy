// API a tik proti dvěma úložištím: v paměti a v SQLite jako v produkci.
import { test, describe, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { naMs } from '../public/js/cas.js';
import { ABECEDA, naRade, prectiKod, prectiKopii, pristiZprava, proved, upozorneni, zobrazKod } from '../public/js/model.js';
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
    let u; let uklid; let api; let zpravy; let ted; let stavPush; let ohlasky;
    before(async () => { ({ nove: u, uklid } = await pripravUloziste()); });
    after(() => uklid());
    beforeEach(async () => {
      ted = T0; zpravy = []; ohlasky = []; stavPush = () => 201;
      const s = await u();
      api = { ...s, ...vytvorServer({
        ...s, verejnyKlic: 'K', ted: () => ted, ohlas: (kod, od) => ohlasky.push([kod, od]),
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

    const MIN = 60e3; const HOD = 60 * MIN;
    const texty = () => zpravy.splice(0).map((z) => z.text);
    // Plánovač tiká každou minutu; tady stačí kroky po pěti.
    const bez = async (doKdy) => { for (; ted < doKdy; ted += 5 * MIN) await api.tik(); ted = doKdy; await api.tik(); };

    test('připomenutí předem: každé přijde jednou a ve svůj čas, uplynulé se přeskočí', async () => {
      const kdy = T0 + 30 * HOD; // 28. 3. 14:00, přes letní čas
      const { kod, data } = await noveUpozorneni({ zacatek: kdy, predem: [1440, 10, 60, 10080], poznamka: 'Vzít kartičku', kdo: 'Pixel' });
      assert.deepEqual(data.predem, [10, 60, 1440, 10080]);
      await prihlas(1, kod);
      await bez(kdy - 30 * MIN);
      assert.deepEqual(texty(), ['Zítra v 14:00. Vyřídí: Pixel.\nVzít kartičku', 'Za hodinu v 14:00. Vyřídí: Pixel.\nVzít kartičku']);
      await bez(kdy + HOD);
      assert.deepEqual(texty(), ['Za 10 minut v 14:00. Vyřídí: Pixel.\nVzít kartičku', 'Nastal čas události. Vyřídí: Pixel.\nVzít kartičku']);
      assert.equal((await api.terminy.list()).blobs.length, 0);
    });

    test('připomenutí předem: po výpadku přijde jen to podstatné', async () => {
      const { kod } = await noveUpozorneni({ zacatek: T0 + 5 * HOD, predem: [10, 60] });
      await prihlas(1, kod);
      ted = T0 + 4.5 * HOD; await api.tik();
      assert.deepEqual(texty(), ['27. 3. v 12:00.'], 'opožděné netvrdí, že je to za hodinu');
      ted = T0 + 6 * HOD; await api.tik(); await api.tik();
      assert.deepEqual(texty(), ['Nastal čas události.']);
      // Změna připomenutí platí hned a zpětně nic neposílá.
      const b = await noveUpozorneni({ zacatek: ted + 40 * MIN });
      await prihlas(1, b.kod);
      await volej('POST', `sdilene/${b.kod}`, { op: 'upravit', predem: [10, 60] });
      await bez(ted + 35 * MIN);
      assert.deepEqual(texty(), ['Za 10 minut v 13:40.']);
    });

    test('připomínání do odškrtnutí: jednorázová i opakovaná, odškrtnutí ho ukončí', async () => {
      const a = await noveUpozorneni({ znovu: 60 });
      const b = await noveUpozorneni({ znovu: 30, opakovani: 'denne' });
      await prihlas(1, a.kod); await prihlas(2, b.kod);
      await bez(T0 + 3.5 * HOD);
      const kam = () => zpravy.splice(0).map((z) => z.kam).sort().join('');
      assert.equal(kam(), '111' + '222222');
      await volej('POST', `sdilene/${a.kod}`, { op: 'splnit', splneno: true, jmeno: 'Pixel' });
      const o = await volej('POST', `sdilene/${b.kod}`, { op: 'vyridit', termin: T0 + HOD, jmeno: 'Pixel' });
      assert.deepEqual([o.data.splnil, o.data.splnilKdy], ['Pixel', ted]);
      await bez(T0 + 24 * HOD);
      assert.equal(kam(), '2', 'jen další den');
      await volej('POST', `sdilene/${a.kod}`, { op: 'splnit', splneno: false });
      await bez(T0 + 25 * HOD);
      assert.equal(kam(), '122', 'vrácená se připomíná dál, ne hned');
    });

    test('připomínání do odškrtnutí skončí nejpozději po týdnu', async () => {
      const { kod } = await noveUpozorneni({ znovu: 180 });
      await prihlas(1, kod);
      ted = T0 + HOD;
      for (let i = 0; i < 9 * 24; i++) { await api.tik(); ted += HOD; }
      assert.equal(zpravy.length, 1 + 7 * 8);
      assert.equal((await api.terminy.list()).blobs.length, 0);
    });

    test('odložení jednoho termínu: nastalý i nadcházející, opakování zůstává', async () => {
      const { kod } = await noveUpozorneni({ opakovani: 'denne' });
      await prihlas(1, kod);
      const op = async (o) => { const { status, data: d } = await volej('POST', `sdilene/${kod}`, o); return [status, d?.kdy, d?.nevyrizeno, d?.odlozeno]; };
      const [t1, t2] = [T0 + HOD, naMs({ r: 2027, m: 3, d: 28, h: 8, min: 0 }, P)];
      const t3 = t2 + DEN;
      ted = t1; await api.tik();
      assert.deepEqual(await op({ op: 'odlozit', termin: t1, na: t1 + 2 * HOD }), [200, t2, t1, t1 + 2 * HOD]);
      await bez(t1 + 3 * HOD);
      assert.deepEqual(texty(), ['Nastal čas události.', 'Nastal odložený čas události.']);
      // Nesmí přesáhnout další termín ani jít zpátky a platí jen pro aktuální termín.
      for (const [termin, na] of [[t1, t2], [t1, t1 - HOD], [t1 + HOD, t1 + 2 * HOD], [t1, 'x'], [null, t2]]) assert.equal((await op({ op: 'odlozit', termin, na }))[0], 400);
      await op({ op: 'vyridit', termin: t1 });
      assert.deepEqual(await op({ op: 'odlozit', termin: t2, na: t2 + HOD }), [200, t3, t2, t2 + HOD]);
      await bez(t2 + 30 * MIN);
      assert.deepEqual(texty(), []);
      await bez(t2 + 2 * HOD);
      assert.deepEqual(texty(), ['Nastal odložený čas události.']);
      // Vrácení odškrtnutého i odloženého termínu.
      await op({ op: 'vyridit', termin: t2 });
      assert.deepEqual(await op({ op: 'nevyridit', termin: t2, odlozeno: t2 + HOD }), [200, t3, t2, t2 + HOD]);
      await op({ op: 'odlozit', termin: t2, na: t2 + 5 * HOD });
      assert.deepEqual(await op({ op: 'nevyridit', termin: t2 }), [200, t3, t2, null]);
      await op({ op: 'vyridit', termin: t2 }); await op({ op: 'odlozit', termin: t3, na: t3 + HOD });
      assert.deepEqual(await op({ op: 'nevyridit', termin: t3 }), [200, t3, null, null]);
      await bez(t3);
      assert.deepEqual(texty(), ['Nastal čas události.']);
      // Neodškrtnutý odložený termín nahradí až další.
      await op({ op: 'odlozit', termin: t3, na: t3 + HOD });
      ted = t3 + DEN; await api.tik();
      assert.deepEqual((await op({ op: 'upravit', nazev: 'Léky' })).slice(2), [t3 + DEN, null]);
    });

    test('odložení čekající na připojení dorazí pozdě, ale připomene se', async () => {
      const { kod } = await noveUpozorneni({ opakovani: 'denne' });
      await prihlas(1, kod);
      ted = T0 + HOD; await api.tik(); texty();
      ted = T0 + 4 * HOD;
      await volej('POST', `sdilene/${kod}`, { op: 'odlozit', termin: T0 + HOD, na: T0 + 3 * HOD });
      await api.tik(); await api.tik();
      assert.deepEqual(texty(), ['Nastal odložený čas události.']);
    });

    test('kopie z telefonu: odškrtnutí ukončí připomínání, odložení se převezme', async () => {
      const t1 = T0 + HOD; const t2 = naMs({ r: 2027, m: 3, d: 28, h: 8, min: 0 }, P);
      const kopie = async (d) => (await volej('POST', 'sdilene', {
        typ: 'upozorneni', kod: 'ABCD1234EFGH', telefon: { zarizeni: ID(1), jmeno: 'A', sub: sub(1) },
        data: { nazev: 'Léky', zacatek: t1, opakovani: 'denne', pasmo: P, splneno: false, znovu: 30, predem: [10], ...d },
      })).data;
      await kopie({ kdy: t1, nevyrizeno: null });
      await bez(t1 + 40 * MIN);
      assert.deepEqual(texty(), ['Za 10 minut v 8:00.', 'Nastal čas události.', 'Událost čeká na odškrtnutí.']);
      // Telefon, který o nastalém termínu ještě neví, ho neodškrtne.
      assert.equal((await kopie({ nazev: 'Léky ráno', kdy: t1, nevyrizeno: null })).nevyrizeno, t1);
      assert.equal((await kopie({ kdy: t2, nevyrizeno: t1, odlozeno: t1 + 3 * HOD })).odlozeno, t1 + 3 * HOD);
      await bez(t1 + 3 * HOD + 5 * MIN);
      assert.deepEqual(texty(), ['Nastal odložený čas události.']);
      assert.equal((await kopie({ kdy: t2, nevyrizeno: null })).nevyrizeno, null);
      await bez(t1 + 6 * HOD);
      assert.deepEqual(texty(), []);
      // Odložení termínu, který teprve přijde.
      const o = await kopie({ kdy: t2 + DEN, nevyrizeno: t2, odlozeno: t2 + HOD });
      assert.deepEqual([o.kdy, o.nevyrizeno, o.odlozeno], [t2 + DEN, t2, t2 + HOD]);
      await bez(t2 + HOD);
      assert.deepEqual(texty(), ['Nastal odložený čas události.']);
    });

    test('opožděné doručení se zahodí, když už odešla novější zpráva', async () => {
      const { kod } = await noveUpozorneni({ predem: [10] });
      await prihlas(1, kod);
      stavPush = () => 503;
      ted = T0 + 50 * MIN; await api.tik();
      ted = T0 + 52 * MIN; await api.tik();
      stavPush = () => 201;
      ted = T0 + 60 * MIN; await api.tik(); ted += 10 * MIN; await api.tik();
      assert.deepEqual(texty(), ['Nastal čas události.']);
      assert.equal((await api.terminy.list()).blobs.length, 0);
    });

    test('zpráva čekající z dřívější verze se doručí', async () => {
      const { kod } = await noveUpozorneni();
      await prihlas(1, kod);
      ted = T0 + HOD; stavPush = () => 503; await api.tik();
      const [{ key }] = (await api.terminy.list()).blobs;
      await api.terminy.setJSON(key, { cile: [ID(1)], nazev: 'Léky', kdy: T0 + HOD, pokus: 1 });
      const z = await api.sdilene.get(kod);
      for (const k of ['pripomenuto', 'predem', 'znovu', 'poznamka', 'odlozeno']) delete z.data[k];
      await api.sdilene.setJSON(kod, z);
      stavPush = () => 201; ted += 2 * MIN; await api.tik();
      assert.deepEqual(texty(), ['Nastal čas události.']);
    });

    test('regály, obchody a kdo to vyřídí se uloží a špatný vstup se odmítne', async () => {
      const { kod } = await novySeznam([polozka(1)]);
      const op = (o) => volej('POST', `sdilene/${kod}`, o);
      await op({ op: 'regal', nazev: 'Věc 1', sekce: 'Pečivo' });
      let o = await op({ op: 'regal', nazev: 'VĚC 1', sekce: 'Mražené' });
      assert.deepEqual(o.data.vazby, [['vec 1', 'Mražené']]);
      o = await op({ op: 'obchod', obchod: { id: 'obchod001', nazev: 'Lidl', poradi: ['Nápoje', 'Pečivo', 'Vymyšlený'] } });
      assert.deepEqual([o.data.obchody[0].poradi.slice(0, 3), o.data.obchody[0].poradi.length], [['Nápoje', 'Pečivo', 'Koření a dochucovadla'], 10]);
      o = await op({ op: 'upravit', key: 'polozka1', nazev: 'Věc 1', kdo: 'Pixel' });
      assert.equal(o.data.polozky[0].kdo, 'Pixel');
      o = await op({ op: 'upravit', key: 'polozka1', nazev: 'Věc 1' });
      assert.equal(o.data.polozky[0].kdo, 'Pixel', 'dřívější verze jméno nesmaže');
      o = await op({ op: 'splnit', key: 'polozka1', splneno: true, od: { id: ID(1), jmeno: 'iPhone' } });
      assert.equal(o.data.polozky[0].splnil, 'iPhone');
      o = await op({ op: 'splnit', key: 'polozka1', splneno: false });
      assert.equal(o.data.polozky[0].splnil, '');
      for (const x of [{ op: 'regal', nazev: 'Věc', sekce: '__proto__' }, { op: 'regal', nazev: '', sekce: 'Pečivo' }, { op: 'obchod', obchod: { id: 'obchod002', nazev: '', poradi: [] } },
        { op: 'obchod', obchod: { id: 'obchod002', nazev: 'x', poradi: 'x' } }, { op: 'upravit', key: 'polozka1', nazev: 'Věc', kdo: 'x'.repeat(41) }]) assert.equal((await op(x)).status, 400, JSON.stringify(x));
      o = await op({ op: 'smazatObchod', id: 'obchod001' }); await op({ op: 'regal', nazev: 'vec 1', sekce: null });
      assert.deepEqual([(await volej('GET', `sdilene/${kod}`)).data.obchody, (await volej('GET', `sdilene/${kod}`)).data.vazby], [[], []]);
      for (const d of [{ predem: [5] }, { predem: 'x' }, { predem: ['10'] }, { znovu: 7 }, { znovu: '60' }, { poznamka: 'x'.repeat(501) }, { poznamka: 5 }]) assert.equal((await noveUpozorneni(d)).status, 400, JSON.stringify(d).slice(0, 40));
      assert.equal((await noveUpozorneni({ poznamka: ' a\r\nb\u0000c ' })).data.poznamka, 'a\nb c');
    });

    test('typ seznamu: založení, změna, odznačení všeho a dřívější záznam bez typu', async () => {
      const zaloz = (typ) => volej('POST', 'sdilene', { typ: 'seznam', data: { nazev: 'Chorvatsko', typ, polozky: [polozka(1), polozka(2), polozka(3)] } });
      for (const typ of ['x', '__proto__', 5, null, ['nakup']]) if (typ !== null) assert.equal((await zaloz(typ)).status, 400, String(typ));
      assert.equal((await zaloz(undefined)).data.typ, 'nakup');
      const { kod, data } = await zaloz('baleni');
      assert.equal(data.typ, 'baleni');
      const op = (o) => volej('POST', `sdilene/${kod}`, o);
      const od = { id: ID(1), jmeno: 'iPhone' };
      const stav = (d) => d.polozky.map((p) => [p.splneno, p.splnil]);
      let o = await op({ op: 'splnitVse', klice: ['polozka1', 'polozka2', 'uzneni00'], splneno: true, od });
      assert.deepEqual(stav(o.data), [[true, 'iPhone'], [true, 'iPhone'], [false, '']]);
      await op({ op: 'splnit', key: 'polozka3', splneno: true, od: { ...od, jmeno: 'Pixel' } });
      // Co mezitím zabalil druhý telefon, zůstane zabalené. Opakované odeslání nevadí.
      for (let i = 0; i < 2; i++) o = await op({ op: 'splnitVse', klice: ['polozka1', 'polozka2'], splneno: false, od });
      assert.deepEqual(stav(o.data), [[false, ''], [false, ''], [true, 'Pixel']]);
      for (const x of [{ op: 'splnitVse', klice: 'x', splneno: true }, { op: 'splnitVse', klice: [], splneno: 1 }, { op: 'typ', typ: 'toString' }, { op: 'typ' }]) assert.equal((await op(x)).status, 400, JSON.stringify(x));
      o = await op({ op: 'regal', nazev: 'Věc 1', sekce: 'Elektronika' });
      assert.deepEqual(o.data.vazby, [['vec 1', 'Elektronika']]);
      o = await op({ op: 'typ', typ: 'ukoly' });
      assert.deepEqual([o.data.typ, o.data.polozky.length], ['ukoly', 3]);
    });

    test('místo v obchodě: podle odškrtnuté položky, pozdě doručená změna nepřepíše novější', async () => {
      const veci = ['Mléko', 'Rohlíky', 'Cosi'].map((nazev, i) => ({ ...polozka(i + 1), nazev }));
      const { kod } = await novySeznam(veci);
      const [a, b] = [{ id: ID(1), jmeno: 'iPhone' }, { id: ID(2), jmeno: 'Pixel' }];
      const op = (o) => volej('POST', `sdilene/${kod}`, o);
      const mista = (o) => o.data.mista.map((m) => [m.jmeno, m.misto, ted - m.kdy]);
      const skrtni = (n, od, dalsi = {}) => op({ op: 'splnit', key: `polozka${n}`, splneno: true, od, ...dalsi });
      assert.deepEqual(mista(await skrtni(1, a)), [['iPhone', 'Mléčné a chlazené', 0]]);
      ted += 5 * MIN;
      assert.deepEqual(mista(await skrtni(2, b)), [['iPhone', 'Mléčné a chlazené', 5 * MIN], ['Pixel', 'Pečivo', 0]]);
      // Vrácení, neznámý regál ani změna čekající bez signálu z doby předtím místo nemění.
      await op({ op: 'splnit', key: 'polozka2', splneno: false, od: a });
      await skrtni(3, a);
      assert.deepEqual(mista(await skrtni(2, a, { stari: 8 * MIN }))[0], ['iPhone', 'Mléčné a chlazené', 5 * MIN]);
      assert.deepEqual(mista(await skrtni(2, a, { stari: 2 * MIN }))[1], ['iPhone', 'Pečivo', 2 * MIN]);
      // Ručně zvolený regál má přednost.
      await op({ op: 'regal', nazev: 'Cosi', sekce: 'Nápoje' });
      assert.deepEqual(mista(await skrtni(3, a))[1], ['iPhone', 'Nápoje', 0]);
      // Staré místo zmizí, dávno čekající změna žádné nezapíše.
      ted += 31 * MIN;
      assert.deepEqual(mista(await skrtni(1, a, { stari: 40 * MIN })), []);
      for (const stari of ['x', -5, null, 1e400]) assert.equal((await skrtni(1, a, { stari })).status, 200);
      assert.equal((await skrtni(1, { id: '../x', jmeno: 'x' })).status, 200);
      assert.equal((await volej('GET', `sdilene/${kod}`)).data.mista.length, 1);
      await op({ op: 'typ', typ: 'ukoly' });
      assert.equal((await skrtni(1, b)).data.mista.length, 1, 'jen u nákupu');
    });

    test('dotaz Kde jsi: přijde ostatním, odpověď jen tomu, kdo se ptal', async () => {
      const { kod: g } = await volej('POST', 'sdilene', { typ: 'skupina', data: { nazev: 'G' } });
      const kod = 'DDDD00000002';
      await volej('POST', 'sdilene', { typ: 'seznam', kod, skupina: g, data: { nazev: 'Nákup', polozky: [{ ...polozka(1), nazev: 'Mléko' }] } });
      const op = (o) => volej('POST', `sdilene/${kod}`, o);
      const [a, b] = [{ id: ID(1), jmeno: 'iPhone' }, { id: ID(2), jmeno: 'Pixel' }];
      const prislo = () => zpravy.splice(0).map((z) => [z.kam, z.titul, z.text, z.url]);
      await prihlas(1, g);
      assert.equal((await op({ op: 'kde', od: a })).doruceno, 0, 'nikdo jiný notifikace nemá');
      await prihlas(2, g); await prihlas(3, g);
      ted += MIN; prislo();
      const o = await op({ op: 'kde', od: a });
      assert.deepEqual([o.doruceno, o.data.dotaz], [2, { ...a, kdy: ted }]);
      assert.deepEqual(prislo().sort(), [2, 3].map((n) => [String(n), 'Kde jsi?', 'Ptá se iPhone (Nákup)', `/#kde=${kod}`]));
      // Dvojí klepnutí nebo opakované odeslání dalšího neobtěžuje.
      ted += 5000;
      assert.equal((await op({ op: 'kde', od: a })).doruceno, undefined);
      assert.deepEqual(prislo(), []);
      ted += MIN;
      const odp = await op({ op: 'misto', misto: 'U pokladny', od: b });
      assert.deepEqual(odp.data.mista, [{ ...b, misto: 'U pokladny', kdy: ted }]);
      assert.deepEqual(prislo(), [['1', 'Pixel: U pokladny', 'Nákup', `/#kod=${kod}`]]);
      await op({ op: 'misto', misto: 'Pečivo', od: b });
      assert.deepEqual(prislo(), [], 'odpověď se oznámí jednou');
      ted += 11 * MIN;
      await op({ op: 'misto', misto: 'Pečivo', od: { id: ID(3), jmeno: 'C' } });
      assert.deepEqual(prislo(), [], 'starý dotaz už nikdo nečeká');
      for (const x of [{ op: 'misto', misto: 'Ostatní', od: a }, { op: 'misto', misto: '<b>', od: a }, { op: 'misto', od: a }, { op: 'misto', misto: 'Pečivo' }, { op: 'kde' }, { op: 'kde', od: { id: ID(1) } }, { op: 'kde', od: { id: ID(1), jmeno: 'x'.repeat(41) } }]) assert.equal((await op(x)).status, 400, JSON.stringify(x));
      // Výpadek push služby dotaz ani odpověď neshodí.
      stavPush = () => 503;
      assert.equal((await op({ op: 'kde', od: a })).doruceno, 0);
      assert.equal((await op({ op: 'misto', misto: 'Pečivo', od: b })).status, 200);
    });

    test('kopie seznamu: nezávislá na předloze, bez jmen, po 30 dnech zmizí', async () => {
      const predloha = { nazev: 'Nákup', typ: 'nakup', polozky: [{ ...polozka(1), poznamka: 'bio', kdo: 'Pixel', splneno: true, splnil: 'iPhone' }, polozka(2)], obchody: [{ id: 'obchod001', nazev: 'Lidl', poradi: ['Nápoje'] }], vazby: [['vec 1', 'Nápoje']], mista: [{ id: ID(1), jmeno: 'Pixel' }], skupina: 'x' };
      const { status, kod } = await volej('POST', 'kopie', predloha);
      assert.equal(status, 200);
      const { data } = await volej('GET', `kopie/${kod}`);
      assert.deepEqual(data.polozky.map((p) => [p.nazev, p.poznamka, p.splneno, p.kdo, p.splnil]), [['Věc 1', 'bio', true, '', ''], ['Věc 2', '', false, '', '']]);
      assert.deepEqual([data.typ, data.obchody[0].nazev, data.vazby, 'mista' in data, 'skupina' in data], ['nakup', 'Lidl', [['vec 1', 'Nápoje']], false, false]);
      // Jako sdílený seznam se kopie otevřít, změnit ani smazat nedá.
      for (const [m, c, t] of [['GET', `sdilene/${kod}`], ['POST', `sdilene/${kod}`, { op: 'prejmenovat', nazev: 'x' }], ['POST', 'prevest', { kod }]]) assert.equal((await volej(m, c, t)).status, 404, c);
      await volej('DELETE', `sdilene/${kod}`);
      assert.equal((await volej('GET', `kopie/${kod}`)).status, 200);
      for (const x of [{ nazev: '', polozky: [] }, { nazev: 'x' }, { nazev: 'x', polozky: [{}] }, { nazev: 'x', polozky: [], typ: 'y' }]) assert.equal((await volej('POST', 'kopie', x)).status, 400, JSON.stringify(x));
      assert.equal((await volej('GET', 'kopie/xx')).status, 400);
      ted += 30 * DEN - MIN; await api.tik();
      assert.equal((await volej('GET', `kopie/${kod}`)).status, 200);
      ted += MIN;
      assert.match((await volej('GET', `kopie/${kod}`)).chyba, /30 dní/);
      await api.tik();
      assert.deepEqual([await api.sdilene.get(`kopie_${kod}`), (await api.terminy.list()).blobs.length, zpravy.length], [null, 0, 0]);
    });

    test('změny skupiny se ohlašují otevřeným aplikacím', async () => {
      const [g, h] = [await volej('POST', 'sdilene', { typ: 'skupina', data: { nazev: 'G' } }), await volej('POST', 'sdilene', { typ: 'skupina', data: { nazev: 'H' } })].map((x) => x.kod);
      const od = { id: ID(1), jmeno: 'A' };
      const nove = () => ohlasky.splice(0);
      await volej('POST', 'sdilene', { typ: 'upozorneni', kod: 'DDDD00000001', skupina: g, od, data: { nazev: 'U', zacatek: T0 + HOD, opakovani: 'none', pasmo: P } });
      assert.deepEqual(nove(), [[g, ID(1)]]);
      await volej('POST', 'sdilene/DDDD00000001', { op: 'upravit', nazev: 'V', od });
      await volej('POST', `sdilene/${g}`, { op: 'prejmenovat', nazev: 'X', od });
      assert.deepEqual(nove(), [[g, ID(1)], [g, ID(1)]]);
      ted = T0 + HOD; await api.tik();
      assert.deepEqual(nove(), [[g, undefined]]);
      await volej('POST', 'presun', { kod: 'DDDD00000001', skupina: h, od });
      assert.deepEqual(nove(), [[g, ID(1)], [h, ID(1)]]);
      await volej('DELETE', 'sdilene/DDDD00000001');
      assert.deepEqual(nove(), [[h, undefined]]);
      await prihlas(2, g); await prihlas(2, g);
      assert.deepEqual(nove(), [[g, ID(2)]], 'jen nový telefon');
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

test('data z dřívější verze: připomíná se samotný termín, nic navíc', () => {
  const cas = { zacatek: T0, pasmo: P, kdy: T0, splneno: false, odeslano: null };
  assert.equal(pristiZprava({ ...cas, opakovani: 'none' }), T0);
  assert.equal(pristiZprava({ ...cas, opakovani: 'none', odeslano: T0 }), null);
  assert.equal(pristiZprava({ ...cas, opakovani: 'denne', kdy: T0 + DEN, odeslano: T0, nevyrizeno: T0 }), T0 + DEN);
  assert.deepEqual(naRade({ ...cas, opakovani: 'denne', kdy: T0 + DEN, nevyrizeno: T0 }, T0 + 1), { termin: T0, cas: T0, nastal: true, odlozen: false });
  const u = proved('upozorneni', upozorneni({ nazev: 'x', zacatek: T0, opakovani: 'denne', pasmo: P }, T0 - DEN), { op: 'odlozit', termin: T0, na: T0 + 3600e3 }, T0 - DEN);
  assert.deepEqual(naRade(u, T0 + 60e3), { termin: T0, cas: T0 + 3600e3, nastal: false, odlozen: true });
});

test('odkaz na kopii se nezamění s kódem skupiny', () => {
  assert.equal(prectiKopii('https://x.cz/#kopie=ABCD1234EFGH'), 'ABCD1234EFGH');
  assert.equal(prectiKod('https://x.cz/#kopie=ABCD1234EFGH'), null);
  for (const x of ['https://x.cz/#kod=ABCD1234EFGH', '#kopie=ABC', 'ABCD1234EFGH', '', null]) assert.equal(prectiKopii(x), null);
});

test('kód se přečte z odkazu i s pomlčkami, zkrácený ne', () => {
  assert.equal(prectiKod('https://x.cz/#kod=ABCD1234EFGH'), 'ABCD1234EFGH');
  assert.equal(prectiKod(' abcd-1234-efgh '), 'ABCD1234EFGH');
  assert.equal(prectiKod('oooo-iiii-llll'), '000011111111');
  for (const v of ['', 'ABCD1234EFG', 'ABCD1234EFGHJ', 'ABCD1234EFG!', null]) assert.equal(prectiKod(v), null);
});
