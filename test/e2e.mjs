// Průchod aplikací ve dvou „telefonech“ (dva oddělené profily prohlížeče).
// Potřebuje Playwright s Chromiem. Push služba je podstrčená: registrace telefonu
// i odeslání jsou napodobené, zobrazení notifikace ověřuje skutečný service worker.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spust } from '../scripts/dev.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const SNIMKY = process.env.SNIMKY;
if (SNIMKY) await mkdir(SNIMKY, { recursive: true });

// Zkouší se sestavená podoba, tedy se skutečnou verzí v service workeru.
const koren = await mkdtemp(join(tmpdir(), 'seznamy-web-'));
await cp(fileURLToPath(new URL('../public', import.meta.url)), koren, { recursive: true });
execFileSync('node', [fileURLToPath(new URL('../scripts/verze.mjs', import.meta.url)), koren]);

const zpravy = [];
let posunHodin = 0;
const web = await spust({ koren, ted: () => Date.now() + posunHodin, posli: async (r, z) => { zpravy.push({ kam: r.endpoint.split('/').pop(), ...z }); return 201; } });
// Zjednodušený bezhlavý režim má notifikace vždy zakázané, proto plné Chromium.
const prohlizec = await chromium.launch({ channel: 'chromium' });
const chyby = [];

async function telefon(jmeno, dalsi = {}) {
  const ctx = await prohlizec.newContext({
    viewport: { width: 390, height: 844 }, locale: 'cs-CZ', timezoneId: 'Europe/Prague',
    permissions: ['notifications', 'clipboard-read', 'clipboard-write'], deviceScaleFactor: SNIMKY ? 2 : 1, ...dalsi,
  });
  await ctx.addInitScript((id) => {
    const sub = {
      options: {}, unsubscribe: async () => { localStorage.removeItem('test_sub'); return true; },
      toJSON: () => ({ endpoint: `https://fcm.googleapis.com/fcm/send/${id}`, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } }),
    };
    PushManager.prototype.subscribe = async () => { localStorage.setItem('test_sub', '1'); return sub; };
    PushManager.prototype.getSubscription = async () => (localStorage.getItem('test_sub') ? sub : null);
    Notification.requestPermission = async () => 'granted';
    delete Navigator.prototype.share;
  }, jmeno);
  const p = await ctx.newPage();
  p.setDefaultTimeout(5000);
  p.on('pageerror', (e) => chyby.push(`${jmeno}: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) chyby.push(`${jmeno}: ${m.text()}`); });
  await p.goto(web.adresa);
  return { ctx, p };
}
const snimek = (p, n) => SNIMKY && p.screenshot({ path: join(SNIMKY, `${n}.png`) });
const nazvy = (p) => p.locator('#polozky .nazev').allTextContents();
const cekejNa = async (f, ocekavano, co) => {
  let v;
  for (let i = 0; i < 60; i++) { v = await f(); if (JSON.stringify(v) === JSON.stringify(ocekavano)) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.deepEqual(v, ocekavano, co);
};
const krok = async (nazev, f) => { await f(); console.log('ok  ', nazev); };
async function pridej(p, nazev, mnozstvi = '', jednotka = '') {
  await p.fill('#f-pridat [name=nazev]', [mnozstvi, jednotka, nazev].filter(Boolean).join(' '));
  await p.click('#f-pridat [type=submit]');
}
const radek = (p, nazev) => p.locator('#polozky li').filter({ hasText: nazev });
const regaly = (p) => p.locator('#polozky h3').allTextContents();
const probud = (p) => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));

try {
  const a = await telefon('A');
  const b = await telefon('B');
  let kod;

  await krok('nový seznam a položky s množstvím', async () => {
    await snimek(a.p, '01-prazdno');
    await a.p.click('#b-prvni');
    await a.p.fill('dialog [name=nazev]', 'Nákup');
    await a.p.click('dialog [type=submit]');
    await pridej(a.p, 'Mléko', '1,5', 'l');
    await pridej(a.p, 'Žitný chléb');
    await pridej(a.p, 'Brambory', '2', 'kg');
    await pridej(a.p, '<img src=x onerror=alert(1)>');
    await cekejNa(() => nazvy(a.p), ['Mléko', 'Žitný chléb', 'Brambory', '<img src=x onerror=alert(1)>']);
    assert.deepEqual(await regaly(a.p), ['Mléčné a chlazené', 'Pečivo', 'Ovoce a zelenina', 'Ostatní']);
    assert.equal(await a.p.locator('#polozky .mnozstvi').first().textContent(), '1,5 l');
  });

  await krok('splněná zmizí, přepínač ji ukáže, smazání a vrácení', async () => {
    await radek(a.p, 'Žitný chléb').locator('label').click();
    await cekejNa(() => nazvy(a.p), ['Mléko', 'Brambory', '<img src=x onerror=alert(1)>']);
    await a.p.click('#l-splnene-s');
    await cekejNa(() => nazvy(a.p), ['Mléko', 'Brambory', '<img src=x onerror=alert(1)>', 'Žitný chléb']);
    assert.equal((await regaly(a.p)).at(-1), 'Splněné');
    await radek(a.p, '<img').locator('button').click();
    await a.p.click('dialog .nebezpecne');
    await cekejNa(() => nazvy(a.p), ['Mléko', 'Brambory', 'Žitný chléb']);
    await a.p.click('#hlaska button');
    await cekejNa(async () => (await nazvy(a.p)).length, 4);
    await radek(a.p, '<img').locator('button').click();
    await a.p.click('dialog .nebezpecne');
    await a.p.reload();
    await cekejNa(() => nazvy(a.p), ['Mléko', 'Brambory', 'Žitný chléb'], 'po načtení znovu');
  });

  await krok('sdílení odkazem, změna se projeví na obou stranách', async () => {
    await a.p.click('#b-moznosti');
    await a.p.locator('dialog').getByRole('button', { name: 'Sdílet seznam' }).click();
    await a.p.getByRole('button', { name: 'Vytvořit kód' }).click();
    kod = (await a.p.textContent('.kod')).replace(/-/g, '');
    assert.equal(kod.length, 12);
    await a.p.getByRole('button', { name: 'Kopírovat odkaz' }).click();
    await cekejNa(() => a.p.evaluate(() => navigator.clipboard.readText()), `${web.adresa}/#kod=${kod}`);
    await snimek(a.p, '02-sdileni');
    await a.p.click('dialog header button');
    await b.p.goto(`${web.adresa}/#kod=${kod}`);
    await cekejNa(() => nazvy(b.p), ['Mléko', 'Brambory']);
    await pridej(b.p, 'Káva', '1', 'bal.');
    await radek(b.p, 'Mléko').locator('label').click();
    await cekejNa(() => nazvy(b.p), ['Káva', 'Brambory']);
    await b.p.waitForTimeout(300);
    await probud(a.p);
    await cekejNa(() => nazvy(a.p), ['Káva', 'Brambory', 'Mléko', 'Žitný chléb']);
    await b.p.reload();
    assert.equal(await b.p.locator('#ouska button').count(), 2, 'druhé otevření nepřidá kopii');
  });

  await krok('nově sdílený seznam se pošle do známého telefonu', async () => {
    for (const { p } of [a, b]) {
      await p.getByRole('button', { name: 'Zapnout notifikace' }).click();
      await cekejNa(() => p.locator('#banner .banner').count(), 0);
    }
    await probud(a.p); await a.p.waitForTimeout(400);
    await a.p.click('[data-f=novy]');
    await a.p.fill('dialog [name=nazev]', 'Drogerie');
    await a.p.click('dialog [type=submit]');
    await a.p.click('#b-moznosti');
    await a.p.locator('dialog').getByRole('button', { name: 'Sdílet seznam' }).click();
    await a.p.getByRole('button', { name: 'Vytvořit kód' }).click();
    await a.p.getByRole('button', { name: /Poslat do telefonu/ }).click();
    await cekejNa(async () => zpravy.map((z) => [z.kam, z.titul]), [['B', 'Sdílený seznam']]);
    await a.p.click('dialog header button');
    // Klepnutí na notifikaci: service worker pošle otevřenému oknu adresu.
    await b.p.evaluate((url) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { url } })), zpravy[0].url);
    await cekejNa(() => b.p.textContent('#seznam-nazev'), 'Drogerie');
  });

  await krok('přidané položky se oznámí druhému telefonu, klepnutí otevře seznam', async () => {
    await b.p.waitForTimeout(400); // registrace B k novému seznamu
    const pozvanka = zpravy.splice(0);
    await pridej(a.p, 'Mýdlo');
    await pridej(a.p, 'Šampon');
    await cekejNa(async () => zpravy.map((z) => [z.kam, z.titul, z.text]), [
      ['B', 'Drogerie', 'Přibylo: Mýdlo (Počítač)'], ['B', 'Drogerie', 'Přibylo: Mýdlo, Šampon (Počítač)']]);
    await b.p.click('#ouska button:nth-child(1)');
    await b.p.evaluate((url) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { url } })), zpravy[1].url);
    await cekejNa(() => b.p.textContent('#seznam-nazev'), 'Drogerie');
    await cekejNa(async () => (await nazvy(b.p)).sort(), ['Mýdlo', 'Šampon']);
    zpravy.splice(0, 2, ...pozvanka);
  });

  await krok('push v service workeru zobrazí notifikaci', async () => {
    const cdp = await b.ctx.newCDPSession(b.p);
    const reg = new Promise((r) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => e.registrations[0] && r(e.registrations[0].registrationId)));
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: web.adresa, registrationId: await reg, data: JSON.stringify(zpravy[0]) });
    await cekejNa(() => b.p.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body])), [['Sdílený seznam', zpravy[0].text]]);
  });

  await krok('upozornění: vytvoření, doručení, posun opakovaného', async () => {
    zpravy.length = 0;
    await a.p.click('[data-zalozka=upozorneni]');
    const zitra = new Date(Date.now() + 86400e3).toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });
    const nove = async (nazev, datum, cas, opakovani) => {
      await a.p.click('#b-nove-upozorneni');
      await a.p.fill('dialog [name=nazev]', nazev);
      await a.p.fill('dialog [name=datum]', datum); await a.p.fill('dialog [name=cas]', cas);
      await a.p.check(`dialog [name=opakovani][value="${opakovani}"]`);
      await a.p.click('dialog [type=submit]');
    };
    await nove('Minulost', '2020-01-01', '08:00', 'none');
    assert.match(await a.p.textContent('dialog .chyba'), /uplynul/);
    await a.p.click('dialog header button');
    await a.p.click('#b-nove-upozorneni');
    await a.p.fill('dialog [name=datum]', zitra); await a.p.fill('dialog [name=cas]', '08:00');
    await a.p.check('dialog [value=jine]');
    await a.p.fill('dialog [name=pocet]', '2'); await a.p.selectOption('dialog [name=obdobi]', 't');
    await a.p.check('dialog [name=den][value="1"]'); await a.p.check('dialog [name=den][value="4"]');
    assert.match(await a.p.textContent('.shrnuti'), /pak každé 2 týdny: po, čt\.$/);
    await snimek(a.p, '10-jine');
    await a.p.fill('dialog [name=pocet]', '0');
    assert.match(await a.p.textContent('.shrnuti'), /1 do 99/);
    await a.p.check('dialog [value=denne]');
    assert.equal(await a.p.textContent('.shrnuti'), 'Notifikace přijde zítra 8:00, pak denně.');
    await snimek(a.p, '09-udalost');
    await a.p.click('dialog header button');
    await nove('Léky', zitra, '08:00', 'denne');
    await nove('Vynést popelnici', zitra, '18:30', 'tydne');
    await cekejNa(() => a.p.locator('#upozorneni small').allTextContents(), ['8:00 · denně', '18:30 · týdně']);
    await cekejNa(() => a.p.evaluate(() => JSON.parse(localStorage.seznamy_upozorneni).every((u) => u.synchr === u.zmeneno)), true, 'kopie na serveru');
    await a.p.waitForTimeout(300);
    await snimek(a.p, '03-upozorneni');
    await web.tik();
    assert.equal(zpravy.length, 0);
    posunHodin = 86400e3 * 1.99;
    await web.tik(); await web.tik();
    posunHodin = 0;
    assert.deepEqual(zpravy.map((z) => [z.kam, z.titul]).sort(), [['A', 'Léky'], ['A', 'Vynést popelnici']]);
  });

  await krok('úprava a sdílení upozornění', async () => {
    await a.p.click('#upozorneni li:nth-child(1) > button');
    await a.p.fill('dialog [name=nazev]', 'Léky ráno');
    await a.p.click('dialog [type=submit]');
    await cekejNa(async () => (await a.p.locator('#upozorneni .nazev').allTextContents())[0], 'Léky ráno');
    await a.p.click('#upozorneni li:nth-child(1) > button');
    await a.p.getByRole('button', { name: 'Sdílet událost' }).click();
    await a.p.getByRole('button', { name: 'Vytvořit kód' }).click();
    const k = await a.p.textContent('.kod');
    await a.p.click('dialog header button');
    await b.p.click('#b-pripojit');
    await b.p.fill('dialog [name=kod]', 'ABC');
    await b.p.click('dialog [type=submit]');
    assert.match(await b.p.textContent('dialog .chyba'), /12 znaků/);
    await b.p.fill('dialog [name=kod]', k.toLowerCase());
    await b.p.click('dialog [type=submit]');
    await cekejNa(() => b.p.locator('#upozorneni .nazev').allTextContents(), ['Léky ráno']);
    await b.p.click('#upozorneni label');
    await cekejNa(() => b.p.locator('#upozorneni .nazev').allTextContents(), []);
    // Nová událost se dá sdílet rovnou a její vlastní opakování přežije úpravu.
    await a.p.click('#b-nove-upozorneni');
    await a.p.fill('dialog [name=nazev]', 'Kroužek');
    await a.p.check('dialog [value=jine]'); await a.p.selectOption('dialog [name=obdobi]', 't');
    await a.p.check('dialog [name=den][value="2"]');
    await a.p.getByRole('button', { name: 'Vytvořit a sdílet' }).click();
    const k2 = await a.p.textContent('.kod');
    await a.p.click('dialog header button');
    await b.p.goto(`${web.adresa}/#kod=${k2.replace(/-/g, '')}`);
    await cekejNa(() => b.p.locator('#upozorneni .nazev').allTextContents(), ['Kroužek']);
    await b.p.click('#upozorneni li > button');
    assert.equal(await b.p.isChecked('dialog [name=den][value="2"]'), true);
    assert.equal(await b.p.inputValue('dialog [name=pocet]'), '3');
    await b.p.click('dialog header button');
    await b.p.click('#upozorneni label');
    await b.p.waitForTimeout(300);
    await probud(a.p);
    await cekejNa(async () => (await a.p.locator('#upozorneni .nazev').allTextContents()).includes('Kroužek'), false);
    await b.p.waitForTimeout(300);
    await probud(a.p);
    await cekejNa(() => a.p.locator('#upozorneni .nazev').allTextContents(), ['Vynést popelnici']);
  });

  await krok('bez připojení: aplikace se otevře, sdílený seznam zůstane vidět s hláškou', async () => {
    await b.p.click('[data-zalozka=seznamy]');
    await b.p.click('#ouska button:nth-child(1)');
    await cekejNa(() => nazvy(b.p), ['Káva', 'Brambory']);
    zpravy.length = 0;
    posunHodin += 11 * 60_000; // Kávu přidal B před chvílí, platí odstup mezi zprávami
    await pridej(b.p, 'Med');
    await cekejNa(async () => zpravy.map((z) => [z.kam, z.titul, /^Přibylo: Med/.test(z.text)]), [['A', 'Nákup', true]]);
    await radek(b.p, 'Med').locator('button').click(); await b.p.click('dialog .nebezpecne');
    await cekejNa(() => nazvy(b.p), ['Káva', 'Brambory']);
    await b.ctx.setOffline(true);
    await b.p.reload();
    await cekejNa(() => nazvy(b.p), ['Káva', 'Brambory']);
    await cekejNa(() => b.p.isVisible('#seznam-potiz'), true);
    assert.match(await b.p.textContent('#seznam-potiz'), /Bez připojení/);
    await b.p.click('#polozky label >> nth=0');
    await cekejNa(async () => /Změna se neuložila/.test(await b.p.textContent('#hlaska')), true);
    await cekejNa(() => nazvy(b.p), ['Káva', 'Brambory'], 'neuložená změna se vrátí');
    await snimek(b.p, '04-offline');
    await b.p.click('[data-f=novy]');
    await b.p.fill('dialog [name=nazev]', 'Místní');
    await b.p.click('dialog [type=submit]');
    await pridej(b.p, 'Sůl');
    await cekejNa(() => nazvy(b.p), ['Sůl']);
    await b.ctx.setOffline(false);
    await probud(b.p);
    await b.p.click('#ouska button:nth-child(1)');
    await cekejNa(() => b.p.isVisible('#seznam-potiz'), false);
  });

  await krok('odebrání sdíleného seznamu ho druhému telefonu nechá', async () => {
    await b.p.click('#b-moznosti');
    await b.p.getByRole('button', { name: 'Odebrat z tohoto telefonu' }).click();
    await b.p.getByRole('button', { name: 'Odebrat', exact: true }).click();
    await cekejNa(() => b.p.textContent('#seznam-nazev'), 'Drogerie');
    await a.p.click('[data-zalozka=seznamy]');
    await a.p.click('#ouska button:nth-child(1)');
    await cekejNa(async () => (await nazvy(a.p)).length, 4);
  });

  await krok('iPhone v Safari: upozornění na plochu, odmítnuté svolení nevadí', async () => {
    const i = await telefon('I', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' });
    await i.p.goto(`${web.adresa}/#kod=${kod}`);
    await cekejNa(() => i.p.locator('dialog .kod').count(), 1);
    await snimek(i.p, '05-iphone');
    await i.p.click('dialog header button');
    await cekejNa(async () => /Přidat na plochu/.test(await i.p.textContent('#banner')), true);
    const c = await telefon('C');
    await c.ctx.clearPermissions();
    await c.p.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'denied' }));
    await c.p.reload();
    await c.p.click('[data-zalozka=upozorneni]');
    await cekejNa(async () => /zakázané/.test(await c.p.textContent('#banner')), true);
    await i.ctx.close(); await c.ctx.close();
  });

  await krok('žádný vodorovný posun na 320 px, tmavý režim', async () => {
    await a.p.setViewportSize({ width: 320, height: 640 });
    for (const z of ['upozorneni', 'seznamy']) {
      await a.p.click(`[data-zalozka=${z}]`);
      assert.ok(await a.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), z);
    }
    await a.p.setViewportSize({ width: 390, height: 844 });
    await a.p.evaluate(() => { document.getElementById('hlaska').hidden = true; });
    await snimek(a.p, '06-seznam');
    await a.p.click('#polozky li:nth-child(1) > button');
    await snimek(a.p, '07-polozka');
    await a.p.click('dialog header button');
    await a.p.emulateMedia({ colorScheme: 'dark' });
    await snimek(a.p, '08-tmavy');
  });

  // Scénáře, které dřív vedly ke ztrátě dat nebo k tichému selhání.
  const zpomal = (ctx, ms) => ctx.route('**/api/**', async (r) => { await new Promise((k) => setTimeout(k, ms)); await r.continue().catch(() => {}); });
  const naServeru = (typ) => [...web.uloziste.sdilene.data.values()].map((z) => JSON.parse(z.text)).filter((z) => z.typ === typ).map((z) => z.data);
  const zapisUpozorneni = async (p, nazev, datum, cas, opakovani) => {
    await p.click('#b-nove-upozorneni');
    await p.fill('dialog [name=nazev]', nazev);
    await p.fill('dialog [name=datum]', datum); await p.fill('dialog [name=cas]', cas);
    await p.check(`dialog [name=opakovani][value="${opakovani}"]`);
    await p.click('dialog [type=submit]');
  };

  await krok('položka přidaná během vytváření kódu se neztratí', async () => {
    const d = await telefon('D');
    await d.p.click('#b-prvni');
    await d.p.fill('dialog [name=nazev]', 'Zahrada');
    await d.p.click('dialog [type=submit]');
    await pridej(d.p, 'Hlína');
    await zpomal(d.ctx, 500);
    await d.p.click('#b-moznosti');
    await d.p.locator('dialog').getByRole('button', { name: 'Sdílet seznam' }).click();
    await d.p.getByRole('button', { name: 'Vytvořit kód' }).click();
    await d.p.click('dialog header button');
    await pridej(d.p, 'Semínka');
    const zahrada = () => naServeru('seznam').find((s) => s.nazev === 'Zahrada')?.polozky.map((x) => x.nazev);
    await cekejNa(zahrada, ['Hlína', 'Semínka']);
    await cekejNa(() => nazvy(d.p), ['Hlína', 'Semínka']);

    // Zavření aplikace uprostřed odesílání: zbytek odejde po dalším otevření.
    for (const n of ['A', 'B', 'C']) await pridej(d.p, n);
    await d.p.close();
    await d.ctx.unroute('**/api/**');
    assert.ok(zahrada().length < 5);
    const znovu = await d.ctx.newPage();
    await znovu.goto(web.adresa);
    await cekejNa(zahrada, ['Hlína', 'Semínka', 'A', 'B', 'C']);
    await d.ctx.close();
  });

  await krok('dvě okna téhož telefonu vytvoří na serveru jedinou kopii', async () => {
    const e = await telefon('E');
    await e.p.click('[data-zalozka=upozorneni]');
    await e.p.getByRole('button', { name: 'Zapnout notifikace' }).click();
    await cekejNa(() => e.p.locator('#banner .banner').count(), 0);
    const druhe = await e.ctx.newPage();
    await druhe.goto(web.adresa);
    await e.ctx.setOffline(true);
    await zapisUpozorneni(e.p, 'Dvě okna', '2099-01-31', '08:00', 'mesicne');
    await cekejNa(async () => /čeká na odeslání/.test(await e.p.textContent('#upozorneni small')), true);
    await zpomal(e.ctx, 100);
    await e.ctx.setOffline(false);
    await Promise.all([probud(e.p), probud(druhe)]);
    await cekejNa(async () => /čeká na odeslání/.test(await e.p.textContent('#upozorneni small')), false);
    await e.p.waitForTimeout(700);
    assert.equal(naServeru('upozorneni').filter((u) => u.nazev === 'Dvě okna').length, 1);
    await druhe.close();

    // Splněné nesdílené upozornění na serveru nezůstává.
    await e.p.click('#upozorneni label');
    await cekejNa(() => naServeru('upozorneni').filter((u) => u.nazev === 'Dvě okna').length, 0);

    // Zaniklá registrace, kterou nejde obnovit, se ukáže a jde znovu zapnout.
    await e.p.evaluate(() => { localStorage.removeItem('test_sub'); window.puvodni = PushManager.prototype.subscribe; PushManager.prototype.subscribe = async () => { throw new Error('x'); }; });
    await probud(e.p);
    await cekejNa(() => e.p.locator('#banner .banner').count(), 1);
    await e.p.evaluate(() => { PushManager.prototype.subscribe = window.puvodni; });
    await e.p.getByRole('button', { name: 'Zapnout notifikace' }).click();
    await cekejNa(() => e.p.locator('#banner .banner').count(), 0);
    await e.ctx.close();
  });

  await krok('změna času u měsíčního na 31. zachová 31.', async () => {
    const f = await telefon('F');
    await f.p.clock.setFixedTime(new Date('2027-01-20T10:00:00+01:00'));
    await f.p.reload();
    await f.p.click('[data-zalozka=upozorneni]');
    await zapisUpozorneni(f.p, 'Nájem', '2027-01-31', '08:00', 'mesicne');
    await f.p.clock.setFixedTime(new Date('2027-02-10T10:00:00+01:00'));
    await f.p.reload();
    await cekejNa(async () => /28\. 2\. 8:00/.test(await f.p.textContent('#upozorneni small')), true);
    await f.p.click('#upozorneni li > button');
    await f.p.fill('dialog [name=cas]', '09:30');
    await f.p.click('dialog [type=submit]');
    await cekejNa(async () => /28\. 2\. 9:30/.test(await f.p.textContent('#upozorneni small')), true);
    await f.p.clock.setFixedTime(new Date('2027-03-05T10:00:00+01:00'));
    await f.p.reload();
    await cekejNa(async () => /31\. 3\. 9:30/.test(await f.p.textContent('#upozorneni small')), true);
    await f.ctx.close();
  });

  await krok('stránka pro vytvoření klíčů dá platnou dvojici', async () => {
    await a.p.goto(`${web.adresa}/klice.html`);
    const { default: _, ...wp } = await import('web-push');
    const [v, s] = [await a.p.inputValue('#VAPID_VEREJNY'), await a.p.inputValue('#VAPID_SOUKROMY')];
    wp.setVapidDetails('https://example.test', v, s);
  });

  assert.deepEqual(chyby, [], 'chyby v konzoli');
  console.log('\nVšechny kroky prošly.');
} finally {
  await prohlizec.close();
  await web.zavri();
  await rm(koren, { recursive: true });
}
