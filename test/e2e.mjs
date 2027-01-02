// Průchod aplikací ve dvou „telefonech“ (dva oddělené profily prohlížeče).
// Potřebuje Playwright s Chromiem. Push služba je podstrčená: registrace telefonu
// i odeslání jsou napodobené, zobrazení notifikace ověřuje skutečný service worker.
// Části na sobě nezávisí, každá má vlastní server a běží zároveň s ostatními.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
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
execFileSync('node', [fileURLToPath(new URL('../scripts/verze.mjs', import.meta.url)), koren]);

// Zjednodušený bezhlavý režim má notifikace vždy zakázané, proto plné Chromium.
const prohlizec = await chromium.launch({ channel: 'chromium' });
const chyby = [];

async function prostredi() {
  const zpravy = [];
  const p = { zpravy, posunHodin: 0 };
  const web = await spust({ koren, ted: () => Date.now() + p.posunHodin, posli: async (r, z) => { zpravy.push({ kam: r.endpoint.split('/').pop(), ...z }); return 201; } });
  const naServeru = (typ) => [...web.uloziste.sdilene.data.values()].map((z) => JSON.parse(z.text)).filter((z) => z.typ === typ).map((z) => z.data);
  return Object.assign(p, { web, naServeru, telefon: (jmeno, dalsi) => telefon(web, jmeno, dalsi) });
}

async function telefon(web, jmeno, dalsi = {}) {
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
  p.setDefaultTimeout(8000);
  p.on('pageerror', (e) => chyby.push(`${jmeno}: ${e.message}`));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|WebSocket connection/.test(m.text())) chyby.push(`${jmeno}: ${m.text()}`); });
  await p.goto(web.adresa);
  return { ctx, p };
}
const snimek = async (p, n) => SNIMKY && await p.waitForTimeout(250).then(() => p.screenshot({ path: join(SNIMKY, `${n}.png`) }));
const cekejNa = async (f, ocekavano, co) => {
  let v;
  for (let i = 0; i < 80; i++) { v = await f(); if (JSON.stringify(v) === JSON.stringify(ocekavano)) return; await new Promise((r) => setTimeout(r, 100)); }
  assert.deepEqual(v, ocekavano, co);
};
const krok = async (nazev, f) => {
  try { await f(); } catch (e) { e.message = `${nazev}: ${e.message}`; throw e; }
  console.log('ok  ', nazev);
};
const zitra = new Date(Date.now() + 86400e3).toLocaleDateString('sv-SE', { timeZone: 'Europe/Prague' });

// --- co se na obrazovce dělá a čte ---
const nazvy = (p) => p.locator('#polozky .nazev').allTextContents();
const skrtnute = (p) => p.locator('#polozky .splneno .nazev').allTextContents();
const regaly = (p) => p.locator('#polozky h3').allTextContents();
const skupiny = (p) => p.locator('#skupiny span').allTextContents();
const ouska = (p) => p.locator('#ouska button span:first-of-type').allTextContents();
const udalosti = (p) => p.locator('#upozorneni .nazev').allTextContents();
const radek = (p, nazev) => p.locator('#polozky li').filter({ hasText: nazev });
const skupina = (p, nazev) => p.locator('#skupiny button').filter({ hasText: nazev });
const probud = (p) => p.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
const zavri = (p) => p.click('dialog header button');
const tlacitko = (p, name) => p.locator('dialog').getByRole('button', { name, exact: true });
const klepniNaNotifikaci = (p, url) => p.evaluate((u) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { url: u } })), url);
async function pridej(p, nazev, mnozstvi = '', jednotka = '') {
  await p.fill('#f-pridat [name=nazev]', [mnozstvi, jednotka, nazev].filter(Boolean).join(' '));
  await p.click('#f-pridat [type=submit]');
}
async function novaSkupina(p, nazev, tl = 'Vytvořit') {
  await (await p.isVisible('#skupiny') ? p.click('[data-f=nova-skupina]') : p.click('#b-prvni'));
  await p.fill('dialog [name=nazev]', nazev);
  await tlacitko(p, tl).click();
}
async function novySeznam(p, nazev, typ) {
  await (await p.isVisible('#ouska') ? p.click('[data-f=novy]') : p.click('#b-prvni'));
  await p.fill('dialog [name=nazev]', nazev);
  if (typ) await p.locator('dialog .typy label').filter({ hasText: typ }).click();
  await p.click('dialog [type=submit]');
  await cekejNa(() => p.textContent('#seznam-nazev'), nazev);
}
async function sdilejSkupinu(p) {
  await p.click('#b-skupina');
  await tlacitko(p, 'Sdílet skupinu').click();
  await tlacitko(p, 'Vytvořit kód').click();
  return (await p.textContent('.kod')).replace(/-/g, '');
}
// Založí na telefonu A sdílenou skupinu událostí a druhý ji otevře z notifikace.
async function sdilenaSkupinaUdalosti(o, a, b, nazev) {
  o.zpravy.length = 0;
  await novaSkupina(a, nazev, 'Vytvořit a sdílet');
  await a.getByRole('button', { name: /Poslat do telefonu/ }).click();
  await cekejNa(async () => o.zpravy.length, 1);
  await zavri(a);
  await klepniNaNotifikaci(b, o.zpravy[0].url);
  await cekejNa(async () => (await skupiny(b)).includes(nazev), true);
  o.zpravy.length = 0;
}
async function zapniNotifikace(p) {
  await p.getByRole('button', { name: 'Zapnout notifikace' }).click();
  await cekejNa(() => p.locator('#banner .banner').count(), 0);
}
async function novaUdalost(p, nazev, datum, cas, opakovani, vSkupine) {
  await p.click('#b-nove-upozorneni');
  await p.fill('dialog [name=nazev]', nazev);
  await p.fill('dialog [name=datum]', datum); await p.fill('dialog [name=cas]', cas);
  await p.check(`dialog [name=opakovani][value="${opakovani}"]`);
  if (vSkupine) await p.selectOption('dialog [name=skupina]', { label: vSkupine });
  await p.click('dialog [type=submit]');
}
const zpomal = (ctx, ms) => ctx.route('**/api/**', async (r) => { await new Promise((k) => setTimeout(k, ms)); await r.continue().catch(() => {}); });

// --- části ---
async function skupinyASdileni() {
  const o = await prostredi();
  const { web, zpravy } = o;
  const [a, b] = [await o.telefon('A'), await o.telefon('B')];
  let kod;

  await krok('nová skupina, seznam a položky s množstvím', async () => {
    await snimek(a.p, '01-prazdno');
    assert.match(await a.p.innerText('#seznam-uvod'), /Skupina se sdílí jako celek/);
    assert.equal(await a.p.locator('#seznam-uvod > svg use').count(), 1);
    await novaSkupina(a.p, 'Domácnost');
    await cekejNa(() => skupiny(a.p), ['Domácnost']);
    await snimek(a.p, '02-prazdna-skupina');
    await novySeznam(a.p, 'Nákup');
    await pridej(a.p, 'Mléko', '1,5', 'l');
    await pridej(a.p, 'Žitný chléb');
    await pridej(a.p, 'Brambory', '2', 'kg');
    await pridej(a.p, '<img src=x onerror=alert(1)>');
    await cekejNa(() => nazvy(a.p), ['Mléko', 'Žitný chléb', 'Brambory', '<img src=x onerror=alert(1)>']);
    assert.deepEqual(await regaly(a.p), ['Mléčné a chlazené', 'Pečivo', 'Ovoce a zelenina', 'Ostatní']);
    assert.equal(await a.p.locator('#polozky .mnozstvi').first().textContent(), '1,5 l');
  });

  await krok('odškrtnutá zůstane škrtnutá na místě, Vyprázdnit seznam ji smaže a jde vrátit', async () => {
    assert.equal(await a.p.isVisible('#b-vyprazdnit'), false);
    await radek(a.p, 'Žitný chléb').locator('label').click();
    await cekejNa(() => skrtnute(a.p), ['Žitný chléb']);
    assert.deepEqual(await nazvy(a.p), ['Mléko', 'Žitný chléb', 'Brambory', '<img src=x onerror=alert(1)>']);
    assert.match(await radek(a.p, 'Žitný chléb').locator('.nazev').evaluate((e) => getComputedStyle(e).textDecorationLine), /line-through/);
    await a.p.reload();
    await cekejNa(() => skrtnute(a.p), ['Žitný chléb'], 'po načtení znovu');
    await snimek(a.p, '03-skrtnuta');
    assert.equal(await a.p.textContent('#b-vyprazdnit'), 'Vyprázdnit seznam (1)');
    await a.p.click('#b-vyprazdnit');
    await cekejNa(() => nazvy(a.p), ['Mléko', 'Brambory', '<img src=x onerror=alert(1)>']);
    await a.p.click('#hlaska button');
    await cekejNa(() => skrtnute(a.p), ['Žitný chléb']);
    await a.p.click('#b-vyprazdnit');
    await cekejNa(() => a.p.isVisible('#b-vyprazdnit'), false);
    await radek(a.p, '<img').locator('button').click();
    await a.p.click('dialog .nebezpecne');
    await cekejNa(() => nazvy(a.p), ['Mléko', 'Brambory']);
    await a.p.click('#hlaska button');
    await cekejNa(async () => (await nazvy(a.p)).length, 3);
    await radek(a.p, '<img').locator('button').click();
    await a.p.click('dialog .nebezpecne');
  });

  await krok('sdílení skupiny odkazem, změna se projeví na obou stranách', async () => {
    kod = await sdilejSkupinu(a.p);
    assert.equal(kod.length, 12);
    await tlacitko(a.p, 'Kopírovat odkaz').click();
    await cekejNa(() => a.p.evaluate(() => navigator.clipboard.readText()), `${web.adresa}/#kod=${kod}`);
    await snimek(a.p, '04-sdileni');
    await zavri(a.p);
    await b.p.goto(`${web.adresa}/#kod=${kod}`);
    await cekejNa(() => nazvy(b.p), ['Mléko', 'Brambory']);
    assert.deepEqual(await skupiny(b.p), ['Domácnost']);
    await pridej(b.p, 'Káva', '1', 'bal.');
    await radek(b.p, 'Mléko').locator('label').click();
    await cekejNa(() => skrtnute(b.p), ['Mléko']);
    await cekejNa(async () => { await probud(a.p); return nazvy(a.p); }, ['Káva', 'Mléko', 'Brambory']);
    await cekejNa(() => skrtnute(a.p), ['Mléko']);
    await b.p.goto(`${web.adresa}/#kod=${kod}`);
    await b.p.reload();
    assert.deepEqual([await skupiny(b.p), await ouska(b.p)], [['Domácnost'], ['Nákup']], 'druhé otevření nepřidá kopii');
  });

  await krok('nový seznam ve skupině dostanou všichni, položky se oznámí', async () => {
    await zapniNotifikace(a.p); await zapniNotifikace(b.p);
    await novySeznam(a.p, 'Drogerie');
    await cekejNa(async () => zpravy.map((z) => [z.kam, z.titul, z.text]), [['B', 'Domácnost', 'Nový seznam: Drogerie (Počítač)']]);
    await klepniNaNotifikaci(b.p, zpravy[0].url);
    await cekejNa(() => b.p.textContent('#seznam-nazev'), 'Drogerie');
    assert.deepEqual(await ouska(b.p), ['Nákup', 'Drogerie']);
    zpravy.length = 0;
    await pridej(a.p, 'Mýdlo'); await pridej(a.p, 'Šampon');
    await cekejNa(async () => zpravy.map((z) => [z.kam, z.titul, z.text]), [
      ['B', 'Drogerie', 'Přibylo: Mýdlo (Počítač)'], ['B', 'Drogerie', 'Přibylo: Mýdlo, Šampon (Počítač)']]);
    await b.p.click('#ouska button:nth-child(1)');
    await klepniNaNotifikaci(b.p, zpravy[1].url);
    await cekejNa(() => b.p.textContent('#seznam-nazev'), 'Drogerie');
    await cekejNa(async () => (await nazvy(b.p)).sort(), ['Mýdlo', 'Šampon']);
  });

  await krok('nová sdílená skupina se pošle do známého telefonu', async () => {
    zpravy.length = 0;
    await novaSkupina(a.p, 'Chata', 'Vytvořit a sdílet');
    await a.p.getByRole('button', { name: /Poslat do telefonu/ }).click();
    await cekejNa(async () => zpravy.map((z) => [z.kam, z.titul]), [['B', 'Sdílená skupina']]);
    await zavri(a.p);
    await klepniNaNotifikaci(b.p, zpravy[0].url);
    await cekejNa(() => skupiny(b.p), ['Domácnost', 'Chata']);
    await cekejNa(() => b.p.isVisible('#seznam-uvod'), true);
    const cdp = await b.ctx.newCDPSession(b.p);
    const reg = new Promise((r) => cdp.on('ServiceWorker.workerRegistrationUpdated', (e) => e.registrations[0] && r(e.registrations[0].registrationId)));
    await cdp.send('ServiceWorker.enable');
    await cdp.send('ServiceWorker.deliverPushMessage', { origin: web.adresa, registrationId: await reg, data: JSON.stringify(zpravy[0]) });
    await cekejNa(() => b.p.evaluate(async () => (await (await navigator.serviceWorker.ready).getNotifications()).map((n) => [n.title, n.body])), [['Sdílená skupina', zpravy[0].text]]);
  });

  await krok('událost ve sdílené skupině upozorní oba telefony, v nesdílené jen jeden', async () => {
    await novaSkupina(a.p, 'Práce');
    await a.p.click('[data-zalozka=upozorneni]');
    assert.deepEqual(await skupiny(a.p), ['Vše'], 'skupiny seznamů se událostí netýkají');
    await novaSkupina(a.p, 'Kancelář');
    await sdilenaSkupinaUdalosti(o, a.p, b.p, 'Rodina');
    await sdilenaSkupinaUdalosti(o, a.p, b.p, 'Výlety');
    assert.deepEqual([await skupiny(a.p), await skupiny(b.p)], [['Vše', 'Kancelář', 'Rodina', 'Výlety'], ['Vše', 'Rodina', 'Výlety']]);
    await skupina(a.p, 'Vše').click();
    await a.p.click('#b-nove-upozorneni');
    assert.equal(await a.p.locator('dialog [name=skupina] option:checked').textContent(), 'Kancelář', 'výchozí je nesdílená');
    assert.deepEqual(await a.p.locator('dialog [name=skupina] option').allTextContents(), ['Kancelář', 'Rodina (sdílená)', 'Výlety (sdílená)']);
    await zavri(a.p);
    await novaUdalost(a.p, 'Porada', zitra, '08:00', 'none');
    await novaUdalost(a.p, 'Popelnice', zitra, '18:30', 'tydne', 'Rodina (sdílená)');
    await cekejNa(() => a.p.locator('#upozorneni small').allTextContents(), ['8:00 · Kancelář', '18:30 · týdně · Rodina']);
    await cekejNa(async () => zpravy.map((z) => [z.kam, z.text]), [['B', 'Nová událost: Popelnice (Počítač)']]);
    await snimek(a.p, '05-udalosti');
    await skupina(b.p, 'Vše').click();
    await cekejNa(async () => { await probud(b.p); return udalosti(b.p); }, ['Popelnice']);
    zpravy.length = 0;
    o.posunHodin = 86400e3 * 1.99;
    await web.tik(); await web.tik();
    o.posunHodin = 0;
    assert.deepEqual(zpravy.map((z) => [z.kam, z.titul]).sort(), [['A', 'Popelnice'], ['A', 'Porada'], ['B', 'Popelnice']]);
    await skupina(a.p, 'Kancelář').click();
    await cekejNa(() => udalosti(a.p), ['Porada']);
    await skupina(a.p, 'Vše').click();
    await cekejNa(async () => (await udalosti(a.p)).length, 2);
  });

  await krok('přesun události do sdílené skupiny a její smazání platí pro všechny', async () => {
    await a.p.locator('#upozorneni li').filter({ hasText: 'Popelnice' }).locator('button').click();
    await a.p.selectOption('dialog [name=skupina]', { label: 'Výlety (sdílená)' });
    assert.match(await a.p.locator('dialog .tlumene').textContent(), /Rodina/);
    await snimek(a.p, '06-udalost');
    await a.p.click('dialog [type=submit]');
    await skupina(b.p, 'Výlety').click();
    await cekejNa(async () => { await probud(b.p); return udalosti(b.p); }, ['Popelnice']);
    await skupina(b.p, 'Rodina').click();
    await cekejNa(async () => { await probud(b.p); return udalosti(b.p); }, []);
    assert.equal(o.naServeru('upozorneni').filter((u) => u.nazev === 'Popelnice').length, 1);
    await skupina(a.p, 'Výlety').click();
    await a.p.click('#upozorneni li > button');
    await tlacitko(a.p, 'Smazat událost').click();
    assert.match(await a.p.locator('dialog').last().textContent(), /zmizí všem/);
    await tlacitko(a.p, 'Smazat').click();
    await skupina(b.p, 'Výlety').click();
    await cekejNa(async () => { await probud(b.p); return udalosti(b.p); }, []);
    await cekejNa(async () => o.naServeru('upozorneni').map((u) => u.nazev), ['Porada']);
  });

  await krok('přejmenování skupiny a smazání seznamu se projeví ostatním', async () => {
    await b.p.click('[data-zalozka=seznamy]');
    await skupina(b.p, 'Domácnost').click();
    await b.p.click('#b-skupina');
    await b.p.fill('dialog [name=nazev]', 'Doma');
    await b.p.click('dialog [type=submit]');
    await b.p.click('#ouska button:nth-child(2)');
    await b.p.click('#b-moznosti');
    await tlacitko(b.p, 'Smazat seznam').click();
    await tlacitko(b.p, 'Smazat').click();
    await cekejNa(() => ouska(b.p), ['Nákup']);
    await a.p.click('[data-zalozka=seznamy]');
    await skupina(a.p, /Dom/).click();
    await cekejNa(async () => { await probud(a.p); return [await skupiny(a.p), await ouska(a.p)]; }, [['Doma', 'Chata', 'Práce'], ['Nákup']]);
  });

  await krok('bez připojení: obsah zůstane vidět, nový seznam se odešle později', async () => {
    await cekejNa(() => nazvy(b.p), ['Káva', 'Mléko', 'Brambory']);
    await b.ctx.setOffline(true);
    await b.p.reload();
    await cekejNa(() => nazvy(b.p), ['Káva', 'Mléko', 'Brambory']);
    await cekejNa(() => b.p.isVisible('#seznam-potiz'), true);
    assert.match(await b.p.textContent('#seznam-potiz'), /Bez připojení/);
    await radek(b.p, 'Káva').locator('label').click();
    await pridej(b.p, 'Sýr');
    await cekejNa(() => skrtnute(b.p), ['Káva', 'Mléko'], 'změna je hned vidět');
    await cekejNa(async () => /2\s+změny se odešlou po připojení/.test(await b.p.textContent('#seznam-potiz')), true);
    await b.p.reload();
    await cekejNa(() => skrtnute(b.p), ['Káva', 'Mléko'], 'přežije zavření aplikace');
    await snimek(b.p, '07-offline');
    await novySeznam(b.p, 'Lékárna');
    await pridej(b.p, 'Obvaz');
    await cekejNa(() => nazvy(b.p), ['Obvaz']);
    await b.ctx.setOffline(false);
    await probud(b.p);
    await cekejNa(async () => { await probud(a.p); return ouska(a.p); }, ['Nákup', 'Lékárna']);
    await cekejNa(() => skrtnute(a.p), ['Káva', 'Mléko'], 'změny bez připojení dorazily');
    assert.ok((await nazvy(a.p)).includes('Sýr'));
    await a.p.click('#ouska button:nth-child(2)');
    await cekejNa(() => nazvy(a.p), ['Obvaz']);
    await cekejNa(() => b.p.isVisible('#seznam-potiz'), false);
    assert.equal(o.naServeru('seznam').filter((s) => s.nazev === 'Lékárna').length, 1);
  });

  await krok('opuštění skupiny ji druhému telefonu nechá', async () => {
    await b.p.click('#b-skupina');
    await snimek(b.p, '08-moznosti-skupiny');
    await tlacitko(b.p, 'Opustit skupinu').click();
    await tlacitko(b.p, 'Opustit').click();
    await cekejNa(() => skupiny(b.p), ['Chata']);
    await b.p.waitForTimeout(300);
    zpravy.length = 0;
    await pridej(a.p, 'Náplast');
    await cekejNa(() => nazvy(a.p), ['Obvaz', 'Náplast']);
    await a.p.waitForTimeout(400);
    assert.equal(zpravy.length, 0, 'opuštěná skupina už neposílá notifikace');
    // Připojení opsaným kódem.
    await b.p.click('#b-pripojit');
    await b.p.fill('dialog [name=kod]', 'ABC');
    await b.p.click('dialog [type=submit]');
    assert.match(await b.p.textContent('dialog .chyba'), /12 znaků/);
    await b.p.fill('dialog [name=kod]', kod.toLowerCase());
    await b.p.click('dialog [type=submit]');
    await cekejNa(() => skupiny(b.p), ['Chata', 'Doma']);
    await cekejNa(() => ouska(b.p), ['Nákup', 'Lékárna']);
  });

  await krok('iPhone v Safari: připojení nabídne kód pro aplikaci na ploše', async () => {
    const i = await o.telefon('I', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' });
    await i.p.goto(`${web.adresa}/#kod=${kod}`);
    await cekejNa(() => i.p.locator('dialog .kod').count(), 1);
    await snimek(i.p, '09-iphone');
    await zavri(i.p);
    await cekejNa(async () => /Přidat na plochu/.test(await i.p.textContent('#banner')), true);
    await i.ctx.close();
  });

  await krok('žádný vodorovný posun na 320 px, tmavý režim', async () => {
    await a.p.setViewportSize({ width: 320, height: 640 });
    for (const z of ['upozorneni', 'seznamy']) {
      await a.p.click(`[data-zalozka=${z}]`);
      assert.ok(await a.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), z);
    }
    await skupina(a.p, 'Práce').click();
    const vyrez = await a.p.evaluate(() => ['#skupiny', '#skupiny [aria-current]'].map((x) => document.querySelector(x).getBoundingClientRect()).map((r) => [r.left, r.right]));
    assert.ok(vyrez[1][0] >= vyrez[0][0] && vyrez[1][1] <= vyrez[0][1] + 1, 'vybraná skupina je vidět');
    await skupina(a.p, 'Doma').click();
    await snimek(a.p, '10-uzky');
    await a.p.setViewportSize({ width: 390, height: 844 });
    await a.p.click('#ouska button:nth-child(1)');
    await a.p.evaluate(() => { document.getElementById('hlaska').hidden = true; });
    await snimek(a.p, '11-seznam');
    await a.p.click('#b-moznosti');
    await snimek(a.p, '12-moznosti-seznamu');
    await zavri(a.p);
    await a.p.emulateMedia({ colorScheme: 'dark' });
    await snimek(a.p, '13-tmavy');
  });
  await web.zavri();
}

// Barvy skupin, našeptávání, opakované položky, poznámky a rychlé volby času.
async function barvyAVylepseni() {
  const o = await prostredi();
  const [a, b] = [await o.telefon('A'), await o.telefon('B')];
  const barvy = (p) => p.locator('#skupiny [data-barva]').evaluateAll((x) => x.map((e) => Number(e.dataset.barva)));
  const navrhy = (p) => p.locator('#navrhy button').evaluateAll((x) => x.map((e) => [...e.children].map((d) => d.textContent).join(' ')));
  const pocty = (p) => p.locator('#skupiny small').allTextContents();

  await krok('skupiny mají různé barvy, volba se projeví ostatním a obarví obrazovku', async () => {
    for (const n of ['Domácnost', 'Chata', 'Práce']) await novaSkupina(a.p, n);
    await cekejNa(() => barvy(a.p), [0, 1, 2]);
    const pozadi = await a.p.locator('#skupiny [data-barva]').evaluateAll((x) => x.map((e) => getComputedStyle(e).backgroundColor));
    assert.equal(new Set(pozadi).size, 3);
    await skupina(a.p, 'Domácnost').click();
    await novySeznam(a.p, 'Nákup');
    const kod = await sdilejSkupinu(a.p);
    await zavri(a.p);
    await b.p.goto(`${o.web.adresa}/#kod=${kod}`);
    await cekejNa(() => barvy(b.p), [0]);
    await a.p.click('#b-skupina');
    await a.p.check('dialog [name=barva][value="5"]');
    await snimek(a.p, '20-barva');
    await a.p.click('dialog [type=submit]');
    await cekejNa(() => barvy(a.p), [5, 1, 2]);
    await cekejNa(async () => { await probud(b.p); return barvy(b.p); }, [5]);
    assert.equal(await b.p.evaluate(() => document.body.dataset.barva), '5');
    await cekejNa(() => b.p.evaluate(() => getComputedStyle(document.querySelector('#f-pridat button')).backgroundColor), 'rgb(173, 36, 104)');
  });

  await krok('sdílené skupině z doby před barvami dá barvu první telefon, ostatní ji převezmou', async () => {
    const r = await fetch(`${o.web.adresa}/api/sdilene`, { method: 'POST', body: JSON.stringify({ typ: 'skupina', data: { nazev: 'Dřívější' } }) });
    const { kod } = await r.json();
    await a.p.goto(`${o.web.adresa}/#kod=${kod}`);
    await cekejNa(async () => { await probud(a.p); return o.naServeru('skupina').find((g) => g.nazev === 'Dřívější').barva; }, 0);
    await b.p.goto(`${o.web.adresa}/#kod=${kod}`);
    await cekejNa(() => barvy(b.p), [5, 0]);
    await skupina(a.p, 'Domácnost').click(); await skupina(b.p, 'Domácnost').click();
  });

  await krok('stejná položka se neopakuje: množství se sečte, škrtnutá se nahradí', async () => {
    await zapniNotifikace(b.p);
    await pridej(a.p, 'Mléko', '1', 'l');
    await pridej(a.p, 'mleko', '2', 'l');
    await cekejNa(() => a.p.locator('#polozky .mnozstvi').allTextContents(), ['3 l']);
    await a.p.click('#hlaska button');
    await cekejNa(() => a.p.locator('#polozky .mnozstvi').allTextContents(), ['1 l']);
    await pridej(a.p, 'Mléko');
    await cekejNa(() => a.p.textContent('#hlaska span'), 'Na seznamu už je: Mléko 1 l');
    await radek(a.p, 'Mléko').locator('button').click();
    await a.p.fill('dialog [name=poznamka]', 'bez laktózy');
    await tlacitko(a.p, 'Zvýšit množství').click();
    await snimek(a.p, '21-polozka');
    await a.p.click('dialog [type=submit]');
    await cekejNa(() => a.p.locator('#polozky li small').allTextContents(), ['bez laktózy']);
    await cekejNa(() => a.p.locator('#polozky .mnozstvi').allTextContents(), ['2 l']);
    await radek(a.p, 'Mléko').locator('label').click();
    await cekejNa(() => skrtnute(a.p), ['Mléko']);
    assert.deepEqual(await pocty(a.p), ['hotovo', 'prázdná', 'prázdná', 'prázdná']);
    o.zpravy.length = 0;
    await pridej(a.p, 'Mléko');
    await cekejNa(async () => [await nazvy(a.p), await skrtnute(a.p)], [['Mléko'], []]);
    assert.deepEqual(await a.p.locator('#polozky li small').allTextContents(), ['bez laktózy'], 'poznámka zůstane');
    await cekejNa(async () => o.zpravy.length, 1, 'znovu přidaná položka se oznámí');
    await cekejNa(async () => o.naServeru('seznam')[0].polozky.length, 1);
  });

  await krok('návrhy: časté položky, našeptávání při psaní, překlep se nenabízí', async () => {
    await pridej(a.p, 'Rohlíky', '10'); await pridej(a.p, 'Mlékoo');
    await cekejNa(async () => (await nazvy(a.p)).length, 3);
    await radek(a.p, 'Mlékoo').locator('button').click();
    await a.p.click('dialog .nebezpecne');
    await radek(a.p, 'Rohlíky').locator('label').click();
    await cekejNa(() => skrtnute(a.p), ['Rohlíky']);
    await a.p.click('#b-vyprazdnit');
    await cekejNa(() => navrhy(a.p), ['Rohlíky 10']);
    await a.p.click('#navrhy button');
    await cekejNa(async () => (await nazvy(a.p)).sort(), ['Mléko', 'Rohlíky']);
    await cekejNa(() => a.p.isVisible('#navrhy'), false);
    await a.p.type('#f-pridat [name=nazev]', '2 kg bra');
    await cekejNa(() => navrhy(a.p), ['Brambory 2 kg']);
    await a.p.fill('#f-pridat [name=nazev]', 'sy');
    await cekejNa(() => navrhy(a.p), ['Sýr']);
    await a.p.fill('#f-pridat [name=nazev]', 'ma');
    await snimek(a.p, '22-navrhy');
    await a.p.fill('#f-pridat [name=nazev]', '2 kg bra');
    await a.p.click('#navrhy button');
    await cekejNa(async () => (await nazvy(a.p)).sort(), ['Brambory', 'Mléko', 'Rohlíky']);
    assert.equal(await a.p.inputValue('#f-pridat [name=nazev]'), '');
  });

  await krok('rychlé volby času, událost v barvě své skupiny', async () => {
    await a.p.click('[data-zalozka=upozorneni]');
    await novaSkupina(a.p, 'Kancelář');
    await sdilenaSkupinaUdalosti(o, a.p, b.p, 'Rodina');
    await skupina(a.p, 'Vše').click();
    await a.p.click('#b-nove-upozorneni');
    await a.p.fill('dialog [name=nazev]', 'Zubař');
    await tlacitko(a.p, 'Zítra ráno').click();
    assert.equal(await a.p.textContent('.shrnuti'), 'Notifikace přijde zítra 8:00.');
    await a.p.selectOption('dialog [name=skupina]', { label: 'Kancelář' });
    await snimek(a.p, '23-nova-udalost');
    await a.p.click('dialog [type=submit]');
    await novaUdalost(a.p, 'Popelnice', zitra, '18:30', 'tydne', 'Rodina (sdílená)');
    await cekejNa(() => a.p.locator('#upozorneni li').evaluateAll((x) => x.map((e) => e.dataset.barva)), ['0', '1']);
    assert.deepEqual(await pocty(a.p), ['2 události', '1 událost', '1 událost']);
    await a.p.locator('#upozorneni li').filter({ hasText: 'Popelnice' }).locator('button').click();
    assert.equal(await a.p.locator('dialog .rychle').count(), 0, 'u opakované by posunuly celé opakování');
    await zavri(a.p);
    await a.p.evaluate(() => { document.getElementById('hlaska').hidden = true; });
    await snimek(a.p, '24-udalosti');
    await a.p.emulateMedia({ colorScheme: 'dark' });
    await snimek(a.p, '25-udalosti-tmave');
    await a.p.setViewportSize({ width: 320, height: 640 });
    await a.p.click('[data-zalozka=seznamy]');
    assert.ok(await a.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await a.p.click('#b-skupina');
    assert.ok(await a.p.evaluate(() => { const d = document.querySelector('dialog'); return d.scrollWidth <= d.clientWidth; }), 'barvy se vejdou');
    await snimek(a.p, '26-uzky-tmavy');
  });

  await krok('v telefonu jen se sdílenou skupinou je nová událost výchozí nesdílená', async () => {
    const c = await o.telefon('C');
    const kod = (nazev) => b.p.evaluate((n) => JSON.parse(localStorage.seznamy_skupiny).find((g) => g.nazev === n).sdilenyKod, nazev);
    await c.p.goto(`${o.web.adresa}/#kod=${await kod('Rodina')}`);
    await cekejNa(() => skupiny(c.p), ['Vše', 'Rodina']);
    await c.p.goto(`${o.web.adresa}/#kod=${await kod('Domácnost')}`);
    await cekejNa(() => skupiny(c.p), ['Domácnost']);
    await c.p.click('[data-f=novy]');
    assert.equal(await c.p.locator('dialog .tlumene').last().textContent(), 'Uvidí všichni ve sdílené skupině „Domácnost“.');
    await zavri(c.p);
    await c.p.click('[data-zalozka=upozorneni]');
    await skupina(c.p, 'Vše').click();
    await c.p.click('#b-nove-upozorneni');
    assert.equal(await c.p.textContent('dialog .tlumene'), 'Nikdo jiný neuvidí.');
    await c.p.selectOption('dialog [name=skupina]', { label: 'Rodina (sdílená)' });
    assert.equal(await c.p.textContent('dialog .tlumene'), 'Uvidí všichni ve sdílené skupině „Rodina“.');
    await snimek(c.p, '27-kdo-uvidi');
    await zavri(c.p);
    await novaUdalost(c.p, 'Soukromá', zitra, '10:00', 'none');
    await cekejNa(() => skupiny(c.p), ['Vše', 'Rodina', 'Osobní']);
    await c.p.waitForTimeout(300);
    assert.ok(!o.naServeru('upozorneni').some((u) => u.nazev === 'Soukromá'));
    // Seznam jde ze sdílené skupiny vyjmout i bez předem založené nesdílené.
    await b.p.click('[data-zalozka=seznamy]');
    await skupina(b.p, 'Domácnost').click();
    await b.p.click('#b-moznosti');
    await b.p.selectOption('dialog [name=skupina]', { label: 'Osobní (nová, nesdílená)' });
    await b.p.click('dialog [type=submit]');
    await cekejNa(() => skupina(b.p, 'Osobní').getAttribute('aria-current'), 'true');
    await cekejNa(async () => o.naServeru('seznam').length, 0);
  });
  await o.web.zavri();
}

async function prevodStarychDat() {
  const o = await prostredi();
  const api = async (cesta, telo) => (await fetch(`${o.web.adresa}/api/${cesta}`, { method: 'POST', body: JSON.stringify(telo) })).json();
  await krok('dřívější seznamy a události se vnoří do skupin a sdílení jim zůstane', async () => {
    const polozka = { key: 'polozka01', nazev: 'Mléko', mnozstvi: null, jednotka: '', splneno: false };
    const cas = { zacatek: Date.parse('2099-01-01T08:00Z'), opakovani: 'none', pasmo: 'Europe/Prague' };
    const nakup = await api('sdilene', { typ: 'seznam', data: { nazev: 'Nákup', polozky: [polozka] } });
    const popelnice = await api('sdilene', { typ: 'upozorneni', data: { nazev: 'Popelnice', ...cas } });
    const stare = (id) => {
      const spolecne = { telefony: [{ id: 'telefon0a', jmeno: 'Pixel' }], nacteno: Date.now(), potiz: null };
      return {
        seznamy: [
          { id: `${id}seznam1`, sdilenyKod: nakup.kod, ...nakup.data, ...spolecne },
          { id: `${id}seznam2`, sdilenyKod: null, typ: 'nakup', nazev: `Dárky ${id}`, polozky: [polozka], zmeneno: 1 }],
        upozorneni: [
          { id: `${id}udalost1`, sdilenyKod: popelnice.kod, ...popelnice.data, ...spolecne },
          { id: `${id}udalost2`, sdilenyKod: null, pushKod: null, nazev: `Zubař ${id}`, ...cas, kdy: cas.zacatek, splneno: false, odeslano: null, zmeneno: 1 }],
        nastaveni: { zarizeni: `telefon0${id}`, jmeno: id, aktivni: `${id}seznam1`, zalozka: 'seznamy' },
      };
    };
    const [a, b] = [await o.telefon('a'), await o.telefon('b')];
    const nahraj = (t, id) => t.p.evaluate((s) => { localStorage.clear(); for (const [k, v] of Object.entries(s)) localStorage.setItem(`seznamy_${k}`, JSON.stringify(v)); }, stare(id));
    await nahraj(a, 'a'); await nahraj(b, 'b');
    // První otevření nové verze může být bez připojení, převod se dokončí potom.
    await a.ctx.route('**/api/**', (r) => r.abort());
    await a.p.reload();
    await cekejNa(() => skupiny(a.p), ['Nákup', 'Dárky a']);
    await cekejNa(() => nazvy(a.p), ['Mléko']);
    await a.ctx.unroute('**/api/**');
    await Promise.all([probud(a.p), b.p.reload()]);
    const kody = (t) => t.p.evaluate(() => JSON.parse(localStorage.seznamy_skupiny).map((g) => [g.nazev, g.sdilenyKod, g.prevest]));
    await cekejNa(async () => (await Promise.all([a, b].map(kody))).flat().every(([, , prevest]) => !prevest), true);
    const [ka, kb] = [await kody(a), await kody(b)];
    assert.deepEqual([ka[0], ka[2]], [kb[0], kb[2]], 'oba telefony mají tutéž skupinu');
    assert.deepEqual(ka.map(([n, k]) => [n, Boolean(k)]), [['Nákup', true], ['Dárky a', false], ['Popelnice', true], ['Osobní', false]]);
    assert.equal(o.naServeru('skupina').length, 2, 'nesdílené zůstaly jen v telefonu');
    await b.p.click('[data-zalozka=upozorneni]');
    await cekejNa(() => skupiny(b.p), ['Vše', 'Popelnice', 'Osobní']);
    await cekejNa(() => b.p.locator('#upozorneni small').allTextContents(), ['čt 1. 1. 2099 9:00 · sdílená', 'čt 1. 1. 2099 9:00 · Osobní']);
    await b.p.click('[data-zalozka=seznamy]');
    await pridej(a.p, 'Káva');
    await cekejNa(async () => { await probud(b.p); return nazvy(b.p); }, ['Káva', 'Mléko']);
    await snimek(b.p, '14-prevod');
    // Přesun bere poslední stav ze serveru, bez připojení se odmítne.
    await novaSkupina(a.p, 'Chalupa');
    const chalupa = await sdilejSkupinu(a.p); await zavri(a.p);
    await b.p.goto(`${o.web.adresa}/#kod=${chalupa}`);
    await skupina(b.p, 'Nákup').click(); await skupina(a.p, 'Nákup').click();
    await a.ctx.route('**/api/**', (r) => r.abort());
    await a.p.click('#b-moznosti');
    await a.p.selectOption('dialog [name=skupina]', { label: 'Chalupa (sdílená)' });
    await a.p.click('dialog [type=submit]');
    await cekejNa(async () => /potřebuje připojení/.test(await a.p.textContent('dialog .chyba')), true);
    await a.ctx.unroute('**/api/**');
    await pridej(b.p, 'Rýže');
    await cekejNa(() => o.naServeru('seznam')[0].polozky.length, 3);
    await a.p.click('dialog [type=submit]');
    await cekejNa(() => skupina(a.p, 'Chalupa').getAttribute('aria-current'), 'true');
    await cekejNa(async () => (await nazvy(a.p)).sort(), ['Káva', 'Mléko', 'Rýže']);
    await skupina(b.p, 'Chalupa').click();
    await cekejNa(async () => { await probud(b.p); return (await nazvy(b.p)).sort(); }, ['Káva', 'Mléko', 'Rýže']);
    await cekejNa(async () => o.naServeru('seznam').length, 1, 'po přesunu nezbyla kopie');

    // Telefon, který se aktualizuje až po přesunu, dostane jen skutečný stav.
    const pozdni = await o.telefon('d');
    await nahraj(pozdni, 'd');
    await pozdni.p.reload();
    await cekejNa(() => skupiny(pozdni.p), ['Chalupa', 'Dárky d']);
    await skupina(pozdni.p, 'Chalupa').click();
    await cekejNa(async () => (await nazvy(pozdni.p)).sort(), ['Káva', 'Mléko', 'Rýže']);
  });

  await krok('dřívější smíšené skupiny se rozdělí, sdílení seznamů a událostí je pak nezávislé', async () => {
    const cas = { zacatek: Date.parse('2099-01-01T08:00Z'), opakovani: 'none', pasmo: 'Europe/Prague' };
    const { kod: g } = await api('sdilene', { typ: 'skupina', data: { nazev: 'Domácnost', barva: 0 } });
    const [KS, KU] = ['CCCC00000001', 'CCCC00000002'];
    const s = await api('sdilene', { typ: 'seznam', kod: KS, skupina: g, data: { nazev: 'Nákup', polozky: [] } });
    const u = await api('sdilene', { typ: 'upozorneni', kod: KU, skupina: g, data: { nazev: 'Popelnice', ...cas } });
    const mistni = (n) => ({ id: `mistni${n}`, sdilenyKod: null, pushKod: null, nazev: n, ...cas, kdy: cas.zacatek, splneno: false, odeslano: null, zmeneno: 1 });
    const stav = (id) => ({
      skupiny: [
        { id: `${id}spolecna`, nazev: 'Domácnost', barva: 0, sdilenyKod: g, telefony: [], potiz: null, zmeneno: 1 },
        { id: `${id}vlastni`, nazev: 'Moje', barva: 1, sdilenyKod: null, telefony: [], potiz: null, zmeneno: 1 }],
      seznamy: [
        { id: `${id}s1`, skupina: `${id}spolecna`, sdilenyKod: KS, ...s.data },
        { id: `${id}s2`, skupina: `${id}vlastni`, sdilenyKod: null, typ: 'nakup', nazev: 'Dárky', polozky: [], zmeneno: 1 }],
      upozorneni: [
        { id: `${id}u1`, skupina: `${id}spolecna`, sdilenyKod: KU, pushKod: null, ...u.data },
        // Vznikla bez připojení a do sdílené skupiny ještě neodešla.
        ...(id === 'e' ? [{ ...mistni('Neodeslaná'), skupina: `${id}spolecna` }] : []),
        { ...mistni('Zubař'), skupina: `${id}vlastni` }],
      nastaveni: { zarizeni: `telefon0${id}`, jmeno: id, zalozka: 'seznamy', skupina: `${id}spolecna` },
    });
    const [e, f] = [await o.telefon('e'), await o.telefon('f')];
    for (const [t, id] of [[e, 'e'], [f, 'f']]) await t.p.evaluate((x) => { localStorage.clear(); for (const [k, v] of Object.entries(x)) localStorage.setItem(`seznamy_${k}`, JSON.stringify(v)); }, stav(id));
    // Bez připojení je vše vidět dál, jen ještě nerozdělené.
    await e.ctx.route('**/api/**', (r) => r.abort());
    await e.p.reload();
    await cekejNa(() => skupiny(e.p), ['Domácnost', 'Moje']);
    await e.p.click('[data-zalozka=upozorneni]');
    await cekejNa(async () => (await udalosti(e.p)).sort(), ['Neodeslaná', 'Popelnice', 'Zubař']);
    await e.ctx.unroute('**/api/**');
    await Promise.all([e.p.reload(), f.p.reload()]);
    const popis = (t) => t.p.evaluate(() => JSON.parse(localStorage.seznamy_skupiny).map((x) => [x.nazev, x.druh, x.sdilenyKod]).sort((x, y) => (x[0] + x[1]).localeCompare(y[0] + y[1])));
    await cekejNa(async () => (await Promise.all([e, f].map(popis))).every((x) => x.length === 4 && x.every(([, druh]) => druh)), true);
    const [pe, pf] = [await popis(e), await popis(f)];
    assert.deepEqual(pe, pf, 'oba telefony mají tytéž skupiny');
    assert.deepEqual(pe.map(([n, d, k]) => [n, d, Boolean(k)]), [['Domácnost', 'seznam', true], ['Domácnost', 'upozorneni', true], ['Moje', 'seznam', false], ['Moje', 'upozorneni', false]]);
    await f.p.click('[data-zalozka=upozorneni]');
    await cekejNa(() => skupiny(f.p).then((x) => x.sort()), ['Domácnost', 'Moje', 'Vše']);
    await cekejNa(async () => { await probud(f.p); return (await udalosti(f.p)).sort(); }, ['Neodeslaná', 'Popelnice', 'Zubař']);
    assert.equal(o.naServeru('upozorneni').filter((x) => x.nazev === 'Neodeslaná').length, 1);
    // Opuštění skupiny událostí nechá seznamy a skupina se sama nevrátí.
    await skupina(f.p, 'Domácnost').click();
    await f.p.click('#b-skupina');
    await tlacitko(f.p, 'Opustit skupinu').click();
    assert.match(await f.p.locator('dialog').last().textContent(), /všechny události v ní zmizí/);
    await tlacitko(f.p, 'Opustit').click();
    await f.p.reload(); await probud(f.p); await f.p.waitForTimeout(400);
    assert.deepEqual([await skupiny(f.p), await udalosti(f.p)], [['Vše', 'Moje'], ['Zubař']]);
    await f.p.click('[data-zalozka=seznamy]');
    assert.deepEqual(await skupiny(f.p), ['Domácnost', 'Moje']);
    // Kdo dostane kód skupiny seznamů až teď, události nevidí.
    const n = await o.telefon('n');
    await n.p.goto(`${o.web.adresa}/#kod=${g}`);
    await cekejNa(() => ouska(n.p), ['Nákup']);
    await probud(n.p); await n.p.waitForTimeout(300);
    await n.p.click('[data-zalozka=upozorneni]');
    assert.deepEqual([await skupiny(n.p), await udalosti(n.p)], [['Vše'], []]);
    await snimek(n.p, '28-bez-skupin-udalosti');
  });

  await krok('dřív rozeslaný kód seznamu vede do jeho skupiny', async () => {
    const nakup = await api('sdilene', { typ: 'seznam', data: { nazev: 'Starý', polozky: [] } });
    const c = await o.telefon('c');
    await c.p.goto(`${o.web.adresa}/#kod=${nakup.kod}`);
    await cekejNa(() => skupiny(c.p), ['Starý']);
    await cekejNa(() => ouska(c.p), ['Starý']);
  });
  await o.web.zavri();
}

async function udalostiVTelefonu() {
  const o = await prostredi();
  const a = await o.telefon('A');
  await krok('událost bez skupiny: formulář, uložení, úprava, doručení', async () => {
    await a.p.click('[data-zalozka=upozorneni]');
    await zapniNotifikace(a.p);
    await novaUdalost(a.p, 'Minulost', '2020-01-01', '08:00', 'none');
    assert.match(await a.p.textContent('dialog .chyba'), /uplynul/);
    await zavri(a.p);
    await a.p.click('#b-nove-upozorneni');
    await a.p.fill('dialog [name=datum]', zitra); await a.p.fill('dialog [name=cas]', '08:00');
    await a.p.check('dialog [value=jine]');
    await a.p.fill('dialog [name=pocet]', '2'); await a.p.selectOption('dialog [name=obdobi]', 't');
    await a.p.check('dialog [name=den][value="1"]'); await a.p.check('dialog [name=den][value="4"]');
    assert.match(await a.p.textContent('.shrnuti'), /pak každé 2 týdny: po, čt\.$/);
    await a.p.fill('dialog [name=pocet]', '0');
    assert.match(await a.p.textContent('.shrnuti'), /1 do 99/);
    await a.p.check('dialog [value=denne]');
    assert.equal(await a.p.textContent('.shrnuti'), 'Notifikace přijde zítra 8:00, pak denně.');
    await zavri(a.p);
    await novaUdalost(a.p, 'Léky', zitra, '08:00', 'denne');
    await cekejNa(() => skupiny(a.p), ['Vše', 'Osobní']);
    await a.p.click('#upozorneni li > button');
    await a.p.fill('dialog [name=nazev]', 'Léky ráno');
    await a.p.click('dialog [type=submit]');
    await cekejNa(() => udalosti(a.p), ['Léky ráno']);
    await cekejNa(() => a.p.evaluate(() => JSON.parse(localStorage.seznamy_upozorneni).every((u) => u.synchr === u.zmeneno)), true, 'kopie na serveru');
    o.posunHodin = 86400e3 * 1.99;
    await o.web.tik(); await o.web.tik();
    o.posunHodin = 0;
    assert.deepEqual(o.zpravy.map((z) => [z.kam, z.titul]), [['A', 'Léky ráno']]);
    // Sdílením skupiny soukromá kopie zanikne a zůstane jediný záznam.
    await skupina(a.p, 'Osobní').click();
    await sdilejSkupinu(a.p);
    await zavri(a.p);
    await cekejNa(async () => [...o.web.uloziste.sdilene.data.values()].map((z) => JSON.parse(z.text)).filter((z) => z.typ === 'upozorneni').map((z) => Boolean(z.skupina)), [true]);
  });

  await krok('klepnutí na notifikaci událost neodškrtne, opakovaná čeká na odškrtnutí v aplikaci', async () => {
    const f = await o.telefon('G');
    const oddily = () => f.p.locator('#upozorneni section').evaluateAll((x) => x.map((s) => [s.querySelector('h3').textContent, ...[...s.querySelectorAll('.nazev')].map((n) => n.textContent)]));
    await f.p.clock.setFixedTime(new Date('2027-01-20T10:00:00+01:00'));
    await f.p.reload();
    await f.p.click('[data-zalozka=upozorneni]');
    await novaUdalost(f.p, 'Léky', '2027-01-20', '20:00', 'denne');
    await novaUdalost(f.p, 'Zubař', '2027-01-20', '20:30', 'none');
    await f.p.click('[data-zalozka=seznamy]');
    await f.p.clock.setFixedTime(new Date('2027-01-20T20:31:00+01:00'));
    await klepniNaNotifikaci(f.p, '/#upozorneni');
    await cekejNa(oddily, [['Čas nastal', 'Léky', 'Zubař']]);
    await f.p.reload();
    await cekejNa(oddily, [['Čas nastal', 'Léky', 'Zubař']]);
    assert.equal(await f.p.locator('#upozorneni small').first().textContent(), 'dnes 20:00 · denně · Osobní');
    await snimek(f.p, '29-cas-nastal');
    const radekU = (n) => f.p.locator('#upozorneni li').filter({ hasText: n });
    // Otevření a uložení formuláře nic neodškrtne.
    await radekU('Léky').locator('button').click();
    await f.p.fill('dialog [name=nazev]', 'Léky večer');
    await f.p.click('dialog [type=submit]');
    await cekejNa(oddily, [['Čas nastal', 'Léky večer', 'Zubař']]);
    await radekU('Léky').locator('label').click();
    await cekejNa(oddily, [['Čas nastal', 'Zubař'], ['Zítra', 'Léky večer']]);
    assert.match(await f.p.textContent('#hlaska span'), /Další termín: zítra 20:00\./);
    await f.p.click('#hlaska button');
    await cekejNa(oddily, [['Čas nastal', 'Léky večer', 'Zubař']]);
    await radekU('Léky').locator('label').click(); await radekU('Zubař').locator('label').click();
    await cekejNa(oddily, [['Zítra', 'Léky večer']]);
    // Odškrtnutí předem přeskočí nejbližší termín, opakování končí jen tlačítkem.
    await radekU('Léky').locator('label').click();
    await cekejNa(oddily, [['Do týdne', 'Léky večer']]);
    await radekU('Léky').locator('button').click();
    await tlacitko(f.p, 'Ukončit opakování').click();
    await cekejNa(oddily, []);
    await f.p.click('#hlaska button');
    await cekejNa(async () => (await udalosti(f.p)).length, 1);
    await f.ctx.close();
  });

  await krok('nastalý termín sdílené události odškrtne jeden za všechny', async () => {
    const [g, i] = [await o.telefon('H'), await o.telefon('I')];
    await g.p.click('[data-zalozka=upozorneni]');
    await novaSkupina(g.p, 'Rodina');
    const kod = await sdilejSkupinu(g.p); await zavri(g.p);
    await i.p.goto(`${o.web.adresa}/#kod=${kod}`);
    await novaUdalost(g.p, 'Popelnice', zitra, '08:00', 'tydne');
    await cekejNa(async () => { await probud(i.p); return udalosti(i.p); }, ['Popelnice']);
    o.posunHodin = 86400e3 * 1.99; await o.web.tik(); o.posunHodin = 0;
    const nastalo = (t) => t.p.locator('#upozorneni .nastalo .nazev').allTextContents();
    for (const t of [g, i]) await cekejNa(async () => { await probud(t.p); return nastalo(t); }, ['Popelnice']);
    await i.p.locator('#upozorneni label').first().click();
    for (const t of [i, g]) await cekejNa(async () => { await probud(t.p); return [await nastalo(t), await udalosti(t.p)]; }, [[], ['Popelnice']]);
  });

  await krok('změna času u měsíčního na 31. zachová 31.', async () => {
    const f = await o.telefon('F');
    await f.p.clock.setFixedTime(new Date('2027-01-20T10:00:00+01:00'));
    await f.p.reload();
    await f.p.click('[data-zalozka=upozorneni]');
    await novaUdalost(f.p, 'Nájem', '2027-01-31', '08:00', 'mesicne');
    await f.p.clock.setFixedTime(new Date('2027-02-10T10:00:00+01:00'));
    await f.p.reload();
    await cekejNa(async () => /31\. 1\. 8:00/.test(await f.p.textContent('#upozorneni small')), true, 'lednový čeká na odškrtnutí');
    await f.p.click('#upozorneni label');
    await cekejNa(async () => /28\. 2\. 8:00/.test(await f.p.textContent('#upozorneni small')), true);
    await f.p.click('#upozorneni li > button');
    await f.p.fill('dialog [name=cas]', '09:30');
    await f.p.click('dialog [type=submit]');
    await cekejNa(async () => /28\. 2\. 9:30/.test(await f.p.textContent('#upozorneni small')), true);
    await f.p.clock.setFixedTime(new Date('2027-03-05T10:00:00+01:00'));
    await f.p.reload();
    await cekejNa(() => f.p.locator('#upozorneni .nastalo').count(), 1);
    await f.p.click('#upozorneni label');
    await cekejNa(async () => /31\. 3\. 9:30/.test(await f.p.textContent('#upozorneni small')), true);
    await f.ctx.close();
  });

  await krok('odmítnuté svolení nevadí', async () => {
    const c = await o.telefon('C');
    await c.ctx.clearPermissions();
    await c.p.addInitScript(() => Object.defineProperty(Notification, 'permission', { get: () => 'denied' }));
    await c.p.reload();
    await c.p.click('[data-zalozka=upozorneni]');
    await cekejNa(async () => /zakázané/.test(await c.p.textContent('#banner')), true);
  });
  await o.web.zavri();
}

// Scénáře, které dřív vedly ke ztrátě dat nebo k tichému selhání.
async function soubehy() {
  const o = await prostredi();
  await krok('položka přidaná během sdílení skupiny se neztratí', async () => {
    const d = await o.telefon('D');
    await novaSkupina(d.p, 'Zahrada');
    await novySeznam(d.p, 'Zahrada');
    await pridej(d.p, 'Hlína');
    await zpomal(d.ctx, 500);
    await d.p.click('#b-skupina');
    await tlacitko(d.p, 'Sdílet skupinu').click();
    await tlacitko(d.p, 'Vytvořit kód').click();
    await zavri(d.p);
    await pridej(d.p, 'Semínka');
    await d.p.waitForTimeout(600); // teď se odesílá obsah seznamu
    await pridej(d.p, 'Konev');
    const zahrada = () => o.naServeru('seznam').find((s) => s.nazev === 'Zahrada')?.polozky.map((x) => x.nazev);
    await cekejNa(zahrada, ['Hlína', 'Semínka', 'Konev']);
    await cekejNa(() => nazvy(d.p), ['Hlína', 'Semínka', 'Konev']);

    // Zavření aplikace uprostřed odesílání: zbytek odejde po dalším otevření.
    for (const n of ['A', 'B', 'C']) await pridej(d.p, n);
    await d.p.close();
    await d.ctx.unroute('**/api/**');
    assert.ok(zahrada().length < 6);
    const znovu = await d.ctx.newPage();
    await znovu.goto(o.web.adresa);
    await cekejNa(zahrada, ['Hlína', 'Semínka', 'Konev', 'A', 'B', 'C']);
    // Ztracená odpověď serveru: opakování nevytvoří druhý seznam.
    await znovu.route('**/api/sdilene', async (r) => { await r.fetch(); await r.abort(); }, { times: 1 });
    await novySeznam(znovu, 'Kůlna');
    await cekejNa(async () => o.naServeru('seznam').length, 2);
    await pridej(znovu, 'Hřebíky');
    await probud(znovu);
    await cekejNa(async () => o.naServeru('seznam').filter((s) => s.nazev === 'Kůlna').map((s) => s.polozky.length), [1]);
    assert.deepEqual(await ouska(znovu), ['Zahrada', 'Kůlna']);
    await d.ctx.close();
  });

  await krok('dvojí Vytvořit kód a přejmenování během něj nic neztratí', async () => {
    const d = await o.telefon('D2');
    await novaSkupina(d.p, 'Dvakrát');
    await novySeznam(d.p, 'Sklep');
    await pridej(d.p, 'Víno');
    await zpomal(d.ctx, 300);
    // Založení skupiny čeká, dokud neproběhne druhé klepnutí i přejmenování.
    let pust;
    const brana = new Promise((r) => { pust = r; });
    await d.ctx.route('**/api/sdilene', async (r) => { await brana; await r.fallback(); });
    for (let i = 0; i < 2; i++) {
      await d.p.click('#b-skupina');
      await tlacitko(d.p, 'Sdílet skupinu').click();
      await tlacitko(d.p, 'Vytvořit kód').click();
      await zavri(d.p);
    }
    await d.p.click('#b-skupina');
    await d.p.fill('dialog [name=nazev]', 'Chalupa');
    await d.p.click('dialog [type=submit]');
    pust();
    await cekejNa(async () => o.naServeru('skupina').map((g) => [g.nazev, g.cleni.length]).filter(([n]) => /Dvakrát|Chalupa/.test(n)), [['Chalupa', 1]]);
    await probud(d.p); await d.p.waitForTimeout(800);
    assert.deepEqual([await skupiny(d.p), await ouska(d.p), await nazvy(d.p)], [['Chalupa'], ['Sklep'], ['Víno']]);
    await d.ctx.close();
  });

  await krok('položky zapsané bez připojení do nového seznamu přežijí krátký signál', async () => {
    const d = await o.telefon('D3');
    await novaSkupina(d.p, 'Signál', 'Vytvořit a sdílet');
    await d.p.locator('.kod').waitFor(); await zavri(d.p);
    await d.ctx.setOffline(true);
    await novySeznam(d.p, 'Bouda');
    await pridej(d.p, 'Hřeby'); await pridej(d.p, 'Kladivo');
    // Projde jen založení seznamu, změny položek už ne.
    await d.ctx.route('**/api/sdilene/*', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
    await d.ctx.setOffline(false);
    const bouda = () => o.naServeru('seznam').find((s) => s.nazev === 'Bouda')?.polozky.map((x) => x.nazev);
    await cekejNa(async () => { await probud(d.p); return Boolean(bouda()); }, true);
    await d.p.waitForTimeout(300);
    await d.p.reload();
    await cekejNa(async () => (await nazvy(d.p)).sort(), ['Hřeby', 'Kladivo']);
    await d.ctx.unroute('**/api/sdilene/*');
    await radek(d.p, 'Hřeby').locator('label').click(); // čekající položky odejdou před ní
    await cekejNa(bouda, ['Hřeby', 'Kladivo']);
    await cekejNa(() => skrtnute(d.p), ['Hřeby']);
    await d.ctx.close();
  });

  await krok('přesun ze sdílené do nesdílené skupiny vezme i čekající a cizí změny', async () => {
    const [d, e] = [await o.telefon('D4'), await o.telefon('D5')];
    await novaSkupina(d.p, 'Soukromá');
    await novaSkupina(d.p, 'Společná');
    const kod = await sdilejSkupinu(d.p); await zavri(d.p);
    await e.p.goto(`${o.web.adresa}/#kod=${kod}`);
    await cekejNa(() => skupiny(e.p), ['Společná']);
    await d.ctx.setOffline(true);
    await novySeznam(d.p, 'Dílna');
    await pridej(d.p, 'Lepidlo');
    await d.ctx.route('**/api/sdilene/*', (r) => (r.request().method() === 'POST' ? r.abort() : r.continue()));
    await d.ctx.setOffline(false);
    await cekejNa(async () => { await probud(d.p); await probud(e.p); return ouska(e.p); }, ['Dílna']);
    await pridej(e.p, 'Lak');
    await cekejNa(() => o.naServeru('seznam').find((s) => s.nazev === 'Dílna').polozky.length, 1);
    const presun = async () => {
      await d.p.click('#b-moznosti');
      await d.p.selectOption('dialog [name=skupina]', { label: 'Soukromá' });
      await d.p.click('dialog [type=submit]');
    };
    await presun();
    await cekejNa(async () => /potřebuje připojení/.test(await d.p.textContent('dialog .chyba')), true);
    await zavri(d.p);
    await d.ctx.unroute('**/api/sdilene/*');
    await presun();
    await cekejNa(() => skupina(d.p, 'Soukromá').getAttribute('aria-current'), 'true');
    await cekejNa(async () => (await nazvy(d.p)).sort(), ['Lak', 'Lepidlo']);
    assert.equal(o.naServeru('seznam').some((s) => s.nazev === 'Dílna'), false);
    await cekejNa(async () => { await probud(e.p); return e.p.isVisible('#seznam-uvod'); }, true);

    // Přesun mezi sdílenými, během kterého se načte původní skupina už bez seznamu.
    await novaSkupina(d.p, 'Druhá', 'Vytvořit a sdílet');
    await d.p.locator('.kod').waitFor(); await zavri(d.p);
    await skupina(d.p, 'Společná').click();
    await novySeznam(d.p, 'Půda');
    await pridej(d.p, 'Žebřík');
    await cekejNa(() => o.naServeru('seznam').find((s) => s.nazev === 'Půda')?.polozky.length, 1);
    await d.ctx.route('**/api/presun', async (r) => { const v = await r.fetch(); await new Promise((k) => setTimeout(k, 700)); await r.fulfill({ response: v }); });
    await d.p.click('#b-moznosti');
    await d.p.selectOption('dialog [name=skupina]', { label: 'Druhá (sdílená)' });
    await d.p.click('dialog [type=submit]');
    await d.p.waitForTimeout(250); await probud(d.p);
    await cekejNa(() => d.p.locator('dialog').count(), 0);
    await cekejNa(async () => [await skupina(d.p, 'Druhá').getAttribute('aria-current'), await nazvy(d.p)], ['true', ['Žebřík']]);

    // Zavření aplikace ve chvíli, kdy server už smazal, ale odpověď nepřišla.
    await d.ctx.route('**/api/sdilene/*', async (r) => { if (r.request().method() !== 'DELETE') return r.continue(); await r.fetch(); return undefined; });
    await d.p.click('#b-moznosti');
    await d.p.selectOption('dialog [name=skupina]', { label: 'Soukromá' });
    await d.p.click('dialog [type=submit]');
    await cekejNa(async () => o.naServeru('seznam').some((s) => s.nazev === 'Půda'), false);
    await d.p.close();
    await d.ctx.unroute('**/api/sdilene/*');
    const znovu = await d.ctx.newPage();
    await znovu.goto(o.web.adresa);
    await skupina(znovu, 'Soukromá').click();
    await cekejNa(() => ouska(znovu), ['Dílna', 'Půda']);
    await znovu.click('#ouska button:nth-child(2)');
    await cekejNa(() => nazvy(znovu), ['Žebřík']);
    await d.ctx.close(); await e.ctx.close();
  });

  await krok('převod dat přežije, když místo API odpovídá stránka hostingu', async () => {
    const d = await o.telefon('D6');
    await d.ctx.route('**/api/**', (r) => r.fulfill({ status: 404, contentType: 'text/html', body: '<h1>Not found</h1>' }));
    await d.p.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('seznamy_seznamy', JSON.stringify([{ id: 'staryseznam', sdilenyKod: 'CCCC00000001', typ: 'nakup', nazev: 'Nákup', polozky: [], zmeneno: 1 }]));
    });
    await d.p.reload();
    await d.p.waitForTimeout(500);
    assert.deepEqual([await skupiny(d.p), await ouska(d.p)], [['Nákup'], ['Nákup']]);
    await d.ctx.unroute('**/api/**');
    // Skutečné 404 z API: záznam někdo smazal, zmizí s hláškou.
    await d.p.reload();
    await cekejNa(async () => /mezitím někdo smazal/.test(await d.p.textContent('#hlaska')), true);
    assert.deepEqual(await skupiny(d.p), []);
    await d.ctx.close();
  });

  await krok('dvě okna téhož telefonu vytvoří na serveru jedinou kopii', async () => {
    const e = await o.telefon('E');
    await e.p.click('[data-zalozka=upozorneni]');
    await zapniNotifikace(e.p);
    const druhe = await e.ctx.newPage();
    await druhe.goto(o.web.adresa);
    await e.ctx.setOffline(true);
    await novaUdalost(e.p, 'Dvě okna', '2099-01-31', '08:00', 'mesicne');
    await cekejNa(async () => /čeká na odeslání/.test(await e.p.textContent('#upozorneni small')), true);
    await zpomal(e.ctx, 100);
    await e.ctx.setOffline(false);
    await Promise.all([probud(e.p), probud(druhe)]);
    await cekejNa(async () => /čeká na odeslání/.test(await e.p.textContent('#upozorneni small')), false);
    await e.p.waitForTimeout(700);
    assert.equal(o.naServeru('upozorneni').length, 1);
    await druhe.close();

    // Ukončené nesdílené upozornění na serveru nezůstává.
    await e.p.click('#upozorneni li > button');
    await tlacitko(e.p, 'Ukončit opakování').click();
    await cekejNa(async () => o.naServeru('upozorneni').length, 0);

    // Zaniklá registrace, kterou nejde obnovit, se ukáže a jde znovu zapnout.
    await e.p.evaluate(() => { localStorage.removeItem('test_sub'); window.puvodni = PushManager.prototype.subscribe; PushManager.prototype.subscribe = async () => { throw new Error('x'); }; });
    await probud(e.p);
    await cekejNa(() => e.p.locator('#banner .banner').count(), 1);
    await e.p.evaluate(() => { PushManager.prototype.subscribe = window.puvodni; });
    await zapniNotifikace(e.p);
    await e.ctx.close();
  });
  await o.web.zavri();
}

// Změny bez připojení, živé spojení, kdo to vyřídí, regály podle obchodu a připomínání.
async function spolecnyNakup() {
  const o = await prostredi();
  const [a, b] = [await o.telefon('A'), await o.telefon('B')];
  const male = (p, n) => radek(p, n).locator('small').allTextContents();
  const nastavJmeno = async (p, n) => { await p.click('#b-nastaveni'); await p.fill('dialog [name=jmeno]', n); await p.click('dialog [type=submit]'); };
  await nastavJmeno(a.p, 'Pixel'); await nastavJmeno(b.p, 'iPhone');
  await novaSkupina(a.p, 'Domácnost'); await novySeznam(a.p, 'Nákup');
  await pridej(a.p, 'Mléko'); await pridej(a.p, 'Chléb'); await pridej(a.p, 'Dýmka');
  const kod = await sdilejSkupinu(a.p); await zavri(a.p);
  await b.p.goto(`${o.web.adresa}/#kod=${kod}`);
  await cekejNa(async () => (await nazvy(b.p)).length, 3);

  await krok('změna se na druhém telefonu ukáže hned, i po výpadku spojení', async () => {
    await cekejNa(async () => o.web.zive.size, 2);
    const hned = async (f, ocekavano) => { const od = Date.now(); await cekejNa(f, ocekavano); assert.ok(Date.now() - od < 3000, `trvalo ${Date.now() - od} ms`); };
    await radek(a.p, 'Mléko').locator('label').click();
    await hned(() => skrtnute(b.p), ['Mléko']);
    await pridej(b.p, 'Rohlíky');
    await hned(async () => (await nazvy(a.p)).includes('Rohlíky'), true);
    for (const ws of o.web.zive) ws.terminate();
    await cekejNa(async () => o.web.zive.size, 2, 'spojení se obnoví samo');
    await radek(b.p, 'Mléko').locator('label').click();
    await hned(() => skrtnute(a.p), []);
    // Skrytá aplikace spojení nedrží.
    await a.p.evaluate(() => { Object.defineProperty(document, 'hidden', { value: true, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    await cekejNa(async () => o.web.zive.size, 1);
    await a.p.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
    await cekejNa(async () => o.web.zive.size, 2);
  });

  await krok('nákup bez signálu: změny z obou telefonů se sloučí, smazaná položka se nevrátí', async () => {
    await a.ctx.setOffline(true);
    await radek(a.p, 'Chléb').locator('label').click();
    await radek(a.p, 'Rohlíky').locator('label').click();
    await pridej(a.p, 'Káva', '2', 'bal.');
    await radek(a.p, 'Mléko').locator('button').click();
    await a.p.fill('dialog [name=poznamka]', 'polotučné');
    await a.p.click('dialog [type=submit]');
    await cekejNa(() => a.p.locator('dialog').count(), 0);
    await cekejNa(async () => /4\s+změny se odešlou po připojení/.test(await a.p.textContent('#seznam-potiz')), true);
    await snimek(a.p, '30-bez-signalu');
    await pridej(b.p, 'Sůl');
    await radek(b.p, 'Rohlíky').locator('button').click();
    await b.p.click('dialog .nebezpecne');
    await cekejNa(async () => o.naServeru('seznam')[0].polozky.map((x) => x.nazev).sort(), ['Chléb', 'Dýmka', 'Mléko', 'Sůl']);
    await a.p.close(); // zavření aplikace v obchodě
    a.p = await a.ctx.newPage();
    a.p.setDefaultTimeout(8000);
    await a.ctx.setOffline(false);
    await a.p.goto(o.web.adresa);
    const cil = ['Chléb', 'Dýmka', 'Káva', 'Mléko', 'Sůl'];
    for (const t of [a, b]) await cekejNa(async () => [(await nazvy(t.p)).sort(), await skrtnute(t.p)], [cil, ['Chléb']]);
    assert.deepEqual(await male(b.p, 'Mléko'), ['polotučné']);
    assert.equal(await a.p.isVisible('#hlaska'), false, 'škrtnutí smazané položky nikoho neruší');
    assert.deepEqual(await a.p.evaluate(() => JSON.parse(localStorage.seznamy_cekajici)), []);
  });

  await krok('ztracená odpověď serveru změnu nezdvojí', async () => {
    await a.p.route('**/api/sdilene/*', async (r) => { if (r.request().method() !== 'POST') return r.continue(); await r.fetch(); return r.abort(); }, { times: 1 });
    await pridej(a.p, 'Pivo');
    await cekejNa(async () => o.naServeru('seznam')[0].polozky.filter((x) => x.nazev === 'Pivo').length, 1);
    await probud(a.p);
    await cekejNa(() => a.p.evaluate(() => JSON.parse(localStorage.seznamy_cekajici).length), 0);
    assert.equal(o.naServeru('seznam')[0].polozky.filter((x) => x.nazev === 'Pivo').length, 1);
  });

  await krok('kdo to vyřídí a kdo odškrtl', async () => {
    assert.deepEqual(await male(b.p, 'Chléb'), ['Odškrtnuto: Pixel']);
    await radek(b.p, 'Sůl').locator('button').click();
    assert.deepEqual(await b.p.locator('dialog [name=kdo] option').allTextContents(), ['Kdokoli', 'iPhone', 'Pixel']);
    await b.p.selectOption('dialog [name=kdo]', 'Pixel');
    await snimek(b.p, '31-polozka');
    await b.p.click('dialog [type=submit]');
    await cekejNa(() => male(a.p, 'Sůl'), ['Vyřídí: Pixel']);
  });

  await krok('pořadí regálů podle obchodu a ruční zařazení položky', async () => {
    assert.equal((await regaly(a.p)).at(-1), 'Ostatní');
    await radek(a.p, 'Dýmka').locator('button').click();
    assert.equal(await a.p.locator('dialog [name=regal] option:checked').textContent(), 'Podle názvu (Ostatní)');
    await a.p.selectOption('dialog [name=regal]', 'Nápoje');
    await a.p.click('dialog [type=submit]');
    await cekejNa(() => regaly(b.p), ['Koření a dochucovadla', 'Trvanlivé a suché', 'Mléčné a chlazené', 'Pečivo', 'Nápoje']);
    const poradi = async () => {
      await a.p.click('#b-moznosti');
      await tlacitko(a.p, 'Pořadí regálů').click();
    };
    await poradi();
    await a.p.fill('dialog [name=nazev]', 'Lidl');
    for (let i = 0; i < 3; i++) await tlacitko(a.p, 'Pečivo: výš').click();
    await tlacitko(a.p, 'Koření a dochucovadla: níž').focus();
    await a.p.keyboard.press('Enter');
    assert.equal(await a.p.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Koření a dochucovadla: níž');
    await snimek(a.p, '32-regaly');
    await a.p.click('dialog [type=submit]');
    await cekejNa(() => regaly(a.p), ['Pečivo', 'Koření a dochucovadla', 'Trvanlivé a suché', 'Mléčné a chlazené', 'Nápoje']);
    await a.p.reload();
    await cekejNa(async () => (await regaly(a.p))[0], 'Pečivo');
    await snimek(a.p, '33-obchod');
    // Druhý telefon obchod má na výběr, jeho pořadí se samo nemění.
    await cekejNa(() => b.p.locator('#obchod option').allTextContents(), ['Výchozí pořadí', 'Lidl']);
    assert.equal((await regaly(b.p))[0], 'Koření a dochucovadla');
    await b.p.selectOption('#obchod', { label: 'Lidl' });
    await cekejNa(async () => (await regaly(b.p))[0], 'Pečivo');
    await poradi();
    await tlacitko(a.p, 'Smazat obchod').click();
    await cekejNa(async () => [(await regaly(a.p))[0], await a.p.isVisible('#obchod')], ['Koření a dochucovadla', false]);
    await cekejNa(async () => (await regaly(b.p))[0], 'Koření a dochucovadla');
    await a.p.click('#hlaska button');
    await cekejNa(async () => (await regaly(a.p))[0], 'Pečivo');
    await a.p.setViewportSize({ width: 320, height: 640 });
    assert.ok(await a.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'výběr obchodu se vejde');
    await a.p.setViewportSize({ width: 390, height: 844 });
  });

  await krok('událost: připomenutí předem, do odškrtnutí, poznámka a kdo ji vyřídí', async () => {
    await a.p.click('[data-zalozka=upozorneni]');
    await zapniNotifikace(a.p); await b.p.click('[data-zalozka=upozorneni]'); await zapniNotifikace(b.p);
    await sdilenaSkupinaUdalosti(o, a.p, b.p, 'Rodina');
    await cekejNa(() => a.p.evaluate(() => JSON.parse(localStorage.seznamy_skupiny).find((g) => g.nazev === 'Rodina').telefony.map((t) => t.jmeno).sort()), ['Pixel', 'iPhone'], 'nový telefon se ukáže hned');
    await a.p.click('#b-nove-upozorneni');
    await a.p.fill('dialog [name=nazev]', 'Zubař');
    await a.p.fill('dialog [name=datum]', zitra); await a.p.fill('dialog [name=cas]', '14:00');
    await a.p.selectOption('dialog [name=kdo]', 'iPhone');
    assert.equal(await a.p.isVisible('dialog [name=znovu]'), false, 'méně časté volby jsou sbalené');
    await a.p.click('dialog summary');
    await a.p.check('dialog [name=predem][value="60"]'); await a.p.check('dialog [name=predem][value="1440"]');
    await a.p.selectOption('dialog [name=znovu]', { label: 'Každou hodinu' });
    await a.p.fill('dialog [name=poznamka]', 'Vzít kartičku\nPatro 2');
    assert.equal(await a.p.textContent('.shrnuti'), 'Notifikace přijde zítra 14:00. Předem: 1 hodina, 1 den. Potom každou hodinu do odškrtnutí.');
    await a.p.locator('dialog summary').scrollIntoViewIfNeeded();
    await snimek(a.p, '34-udalost');
    await a.p.click('dialog [type=submit]');
    for (const t of [a, b]) await cekejNa(() => t.p.locator('#upozorneni small').allTextContents(), ['14:00 · vyřídí: iPhone', 'Vzít kartičku\nPatro 2']);
    await snimek(b.p, '35-udalost-v-seznamu');
    o.zpravy.length = 0;
    const cas = Date.parse(`${zitra}T14:00:00${new Date(`${zitra}T14:00`).getTimezoneOffset() ? '' : 'Z'}`);
    const ocekavany = o.naServeru('upozorneni')[0].kdy;
    assert.ok(Math.abs(cas - ocekavany) <= 2 * 3600e3);
    for (const [minut, text] of [[-60, /^Za hodinu v 14:00\./], [0, /^Nastal čas události\. Vyřídí: iPhone\.\nVzít kartičku/], [61, /^Událost čeká na odškrtnutí\./]]) {
      o.posunHodin = ocekavany + minut * 60e3 + 1000 - Date.now();
      await o.web.tik();
      assert.deepEqual(o.zpravy.map((z) => [z.kam, text.test(z.text)]).sort(), [['A', true], ['B', true]], `${minut}: ${o.zpravy[0]?.text}`);
      o.zpravy.length = 0;
    }
    await b.p.locator('#upozorneni label').click();
    await cekejNa(async () => o.naServeru('upozorneni')[0].splnil, 'iPhone');
    o.posunHodin += 3 * 3600e3; await o.web.tik(); o.posunHodin = 0;
    assert.equal(o.zpravy.length, 0, 'odškrtnutím připomínání končí');
    await a.p.click('#l-splnene-u');
    await cekejNa(async () => /odškrtnuto: iPhone/.test(await a.p.textContent('#upozorneni small')), true);
    // Úprava beze změny nic nepošle, úprava poznámky zůstane u času.
    await a.p.locator('#upozorneni li > button').click();
    assert.equal(await a.p.inputValue('dialog [name=poznamka]'), 'Vzít kartičku\nPatro 2');
    assert.equal(await a.p.locator('dialog [name=predem]:checked').count(), 2);
    await a.p.fill('dialog [name=poznamka]', '');
    await a.p.selectOption('dialog [name=skupina]', { label: 'Osobní (nová, nesdílená)' });
    assert.equal(await a.p.isVisible('dialog [name=kdo]'), false);
    await zavri(a.p);
  });

  await krok('odložení jednoho termínu opakované události', async () => {
    const c = await o.telefon('C');
    const oddily = () => c.p.locator('#upozorneni section').evaluateAll((x) => x.map((s) => [s.querySelector('h3').textContent, ...[...s.querySelectorAll('small')].map((n) => n.textContent)]));
    const nastavCas = (t) => c.p.clock.setFixedTime(new Date(t));
    const odloz = async () => { await c.p.click('#upozorneni li > button'); await tlacitko(c.p, 'Odložit termín').click(); };
    await nastavCas('2027-01-20T10:00:00+01:00');
    await c.p.reload();
    await c.p.click('[data-zalozka=upozorneni]');
    await novaUdalost(c.p, 'Léky', '2027-01-20', '12:00', 'denne');
    await nastavCas('2027-01-20T12:05:00+01:00');
    await probud(c.p);
    await cekejNa(oddily, [['Čas nastal', 'dnes 12:00 · denně · Osobní']]);
    await odloz();
    assert.match(await c.p.textContent('dialog[open] p'), /jen termín dnes 12:00\. Další zůstane zítra 12:00\./);
    assert.deepEqual(await c.p.locator('dialog .rychle button').allTextContents(), ['Za hodinu', 'Dnes večer', 'Zítra ráno']);
    await snimek(c.p, '36-odlozit');
    await tlacitko(c.p, 'Za hodinu').click();
    await cekejNa(oddily, [['Dnes', '13:05 · odloženo · denně · Osobní']]);
    assert.match(await c.p.textContent('#hlaska span'), /Odloženo na dnes 13:05/);
    await c.p.click('#hlaska button');
    await cekejNa(oddily, [['Čas nastal', 'dnes 12:00 · denně · Osobní']]);
    await odloz();
    await c.p.fill('dialog [name=datum]', '2027-01-21'); await c.p.fill('dialog [name=cas]', '12:30');
    await c.p.click('dialog [type=submit]');
    assert.match(await c.p.textContent('dialog .chyba'), /před dalším termínem/);
    await c.p.fill('dialog [name=datum]', '2027-01-20'); await c.p.fill('dialog [name=cas]', '15:00');
    await c.p.click('dialog [type=submit]');
    await cekejNa(oddily, [['Dnes', '15:00 · odloženo · denně · Osobní']]);
    await nastavCas('2027-01-20T15:01:00+01:00');
    await probud(c.p);
    await cekejNa(oddily, [['Čas nastal', 'dnes 15:00 · odloženo · denně · Osobní']]);
    await c.p.locator('#upozorneni label').click();
    await cekejNa(oddily, [['Zítra', '12:00 · denně · Osobní']]);
    assert.match(await c.p.textContent('#hlaska span'), /Další termín: zítra 12:00/);
    // Odložit jde i termín, který teprve přijde.
    await odloz();
    await c.p.fill('dialog [name=datum]', '2027-01-21'); await c.p.fill('dialog [name=cas]', '18:00');
    await c.p.click('dialog [type=submit]');
    await cekejNa(oddily, [['Zítra', '18:00 · odloženo · denně · Osobní']]);
    await nastavCas('2027-01-22T12:01:00+01:00');
    await probud(c.p);
    await cekejNa(oddily, [['Čas nastal', 'dnes 12:00 · denně · Osobní']]);
  });
  await o.web.zavri();
}

// Seznam úkolů a balení.
async function typySeznamu() {
  const o = await prostredi();
  const [a, b] = [await o.telefon('A'), await o.telefon('B')];
  const navrhy = (p) => p.locator('#navrhy button').allTextContents();
  const pridejText = async (p, t) => { await p.fill('#f-pridat [name=nazev]', t); await p.click('#f-pridat [type=submit]'); await cekejNa(async () => (await nazvy(p)).length > 0, true); };
  await novaSkupina(a.p, 'Rodina');

  await krok('úkoly: bez regálů a množství, hotové jdou dolů, smazání jde vrátit', async () => {
    await (await a.p.isVisible('#ouska') ? a.p.click('[data-f=novy]') : a.p.click('#b-prvni'));
    await a.p.fill('dialog [name=nazev]', 'Dům');
    assert.match(await a.p.textContent('dialog .typy + p'), /regálů a mají množství/);
    await a.p.locator('dialog .typy label').filter({ hasText: 'Úkoly' }).click();
    assert.match(await a.p.textContent('dialog .typy + p'), /Bez regálů a množství/);
    await snimek(a.p, '40-novy-seznam');
    await a.p.click('dialog [type=submit]');
    await cekejNa(() => a.p.textContent('#seznam-nazev'), 'Dům');
    for (const t of ['Zavolat instalatéra', '2 lampy opravit', 'Koupit mléko']) await pridejText(a.p, t);
    await cekejNa(() => nazvy(a.p), ['Zavolat instalatéra', '2 lampy opravit', 'Koupit mléko']);
    assert.deepEqual(await navrhy(a.p), []);
    await radek(a.p, 'Zavolat').locator('label').click();
    await cekejNa(() => nazvy(a.p), ['2 lampy opravit', 'Koupit mléko', 'Zavolat instalatéra']);
    assert.deepEqual(await regaly(a.p), ['Zbývá', 'Hotovo']);
    await radek(a.p, 'lampy').locator('button').click();
    for (const n of ['mnozstvi', 'jednotka', 'regal']) assert.equal(await a.p.locator(`dialog [name=${n}]`).count(), 0, n);
    await a.p.fill('dialog [name=poznamka]', 'žárovka E27');
    await a.p.click('dialog [type=submit]');
    await cekejNa(() => radek(a.p, 'lampy').locator('small').allTextContents(), ['žárovka E27']);
    await snimek(a.p, '41-ukoly');
    await a.p.click('#b-moznosti');
    assert.equal(await tlacitko(a.p, 'Pořadí regálů').count(), 0);
    await zavri(a.p);
    assert.equal(await a.p.textContent('#b-vyprazdnit'), 'Smazat hotové (1)');
    await a.p.click('#b-vyprazdnit');
    await cekejNa(async () => (await nazvy(a.p)).length, 2);
    await a.p.click('#hlaska button');
    await cekejNa(async () => (await nazvy(a.p)).length, 3);
  });

  await krok('balení: druhy věcí, návrhy a odznačení na další cestu na obou telefonech', async () => {
    await novySeznam(a.p, 'Chorvatsko', 'Balení');
    assert.equal((await navrhy(a.p)).length, 8);
    await a.p.locator('#navrhy button').filter({ hasText: 'Nabíječka' }).click();
    await cekejNa(() => nazvy(a.p), ['Nabíječka']);
    for (const t of ['3 trička', 'Pas', 'Dron']) await pridejText(a.p, t);
    await cekejNa(() => regaly(a.p), ['Doklady a peníze', 'Elektronika', 'Oblečení a boty', 'Ostatní']);
    await radek(a.p, 'Dron').locator('button').click();
    assert.equal(await a.p.locator('dialog [name=regal] option:checked').textContent(), 'Podle názvu (Ostatní)');
    await a.p.selectOption('dialog [name=regal]', 'Výbava a zábava');
    await a.p.click('dialog [type=submit]');
    await cekejNa(async () => (await regaly(a.p)).at(-1), 'Výbava a zábava');
    const kod = await sdilejSkupinu(a.p); await zavri(a.p);
    await b.p.goto(`${o.web.adresa}/#kod=${kod}`);
    await cekejNa(async () => (await ouska(b.p)).length, 2);
    await b.p.locator('#ouska button').filter({ hasText: 'Chorvatsko' }).click();
    await cekejNa(() => regaly(b.p), ['Doklady a peníze', 'Elektronika', 'Oblečení a boty', 'Výbava a zábava']);
    for (const n of ['Pas', 'Dron']) await radek(b.p, n).locator('label').click();
    await cekejNa(async () => (await skrtnute(a.p)).length, 2);
    assert.match(await a.p.textContent('#seznam-stav'), /^Sbaleno 2 z 4/);
    await snimek(a.p, '42-baleni');
    await a.p.click('#b-vyprazdnit');
    for (const t of [a, b]) await cekejNa(async () => [(await nazvy(t.p)).length, await skrtnute(t.p)], [4, []]);
    assert.match(await a.p.textContent('#hlaska span'), /Odznačeno věcí: 2/);
    await a.p.click('#hlaska button');
    for (const t of [a, b]) await cekejNa(async () => (await skrtnute(t.p)).length, 2);
  });

  await krok('typ jde změnit, položky zůstanou a změna platí i pro druhý telefon', async () => {
    await b.p.click('#b-moznosti');
    await b.p.locator('dialog .typy label').filter({ hasText: 'Nákup' }).click();
    await b.p.setViewportSize({ width: 320, height: 640 });
    assert.ok(await b.p.evaluate(() => { const d = document.querySelector('dialog'); return d.scrollWidth <= d.clientWidth && [...d.querySelectorAll('.typy span')].every((s) => s.scrollWidth <= s.clientWidth); }), 'typy se vejdou');
    await b.p.setViewportSize({ width: 390, height: 844 });
    await b.p.click('dialog [type=submit]');
    for (const t of [a, b]) await cekejNa(() => t.p.textContent('#b-vyprazdnit'), 'Vyprázdnit seznam (2)');
    assert.equal((await nazvy(a.p)).length, 4);
    // Seznam na telefonu z doby před typy je nákupní.
    await a.p.evaluate(() => { const s = JSON.parse(localStorage.seznamy_seznamy); for (const x of s) delete x.typ; localStorage.seznamy_seznamy = JSON.stringify(s); });
    await a.ctx.setOffline(true); await a.p.reload();
    await cekejNa(() => a.p.getAttribute('#f-pridat [name=nazev]', 'placeholder'), 'Přidat, např. 2 l mléko');
    await a.ctx.setOffline(false);
  });
  await o.web.zavri();
}

// Kde v obchodě je druhý telefon.
async function kdeJsi() {
  const o = await prostredi();
  const [a, b] = [await o.telefon('A'), await o.telefon('B')];
  const kde = (p) => p.locator('#kde .kde > div p').allTextContents();
  const jmeno = async (p, n) => { await p.click('#b-nastaveni'); await p.fill('dialog [name=jmeno]', n); await p.click('dialog [type=submit]'); };
  await jmeno(a.p, 'iPhone'); await jmeno(b.p, 'Pixel');
  await novaSkupina(a.p, 'Domácnost'); await novySeznam(a.p, 'Nákup');
  for (const n of ['Mléko', 'Rohlíky', 'Dýmka']) await pridej(a.p, n);
  assert.equal(await a.p.isVisible('#kde'), false, 'nesdílený seznam nikoho neukazuje');

  await krok('poslední regál druhého telefonu se ukáže podle odškrtnuté položky', async () => {
    const kod = await sdilejSkupinu(a.p); await zavri(a.p);
    await zapniNotifikace(a.p);
    await b.p.goto(`${o.web.adresa}/#kod=${kod}`);
    await cekejNa(async () => (await nazvy(b.p)).length, 3);
    await cekejNa(() => kde(b.p), ['iPhone: místo v obchodě není známé']);
    await zapniNotifikace(b.p);
    await cekejNa(() => kde(a.p), ['Pixel: místo v obchodě není známé']);
    await radek(b.p, 'Mléko').locator('label').click();
    await cekejNa(() => kde(a.p), ['Pixel: Mléčné a chlazené právě teď']);
    assert.deepEqual(await kde(b.p), ['iPhone: místo v obchodě není známé'], 'vlastní místo se neukazuje');
    await radek(b.p, 'Dýmka').locator('label').click();
    await cekejNa(async () => (await skrtnute(a.p)).length, 2);
    assert.deepEqual(await kde(a.p), ['Pixel: Mléčné a chlazené právě teď']);
    await a.p.clock.setFixedTime(Date.now() + 3 * 60e3 + 5000); await probud(a.p);
    await cekejNa(() => kde(a.p), ['Pixel: Mléčné a chlazené před 3 min']);
    await snimek(a.p, '50-kde');
    await a.p.clock.setFixedTime(Date.now() + 31 * 60e3); await probud(a.p);
    await cekejNa(() => kde(a.p), ['Pixel: místo v obchodě není známé']);
    await a.p.clock.setFixedTime(Date.now()); await a.p.clock.resume(); await probud(a.p);
  });

  await krok('dotaz Kde jsi: notifikace otevře výběr místa a odpověď se hned ukáže', async () => {
    o.zpravy.length = 0;
    await a.p.getByRole('button', { name: 'Kde jsi?' }).click();
    await cekejNa(() => a.p.textContent('#hlaska'), 'Dotaz odeslán.');
    assert.deepEqual(o.zpravy.map((z) => [z.kam, z.titul, z.text]), [['B', 'Kde jsi?', 'Ptá se iPhone (Nákup)']]);
    assert.match((await kde(a.p)).at(-1), /čeká se na odpověď/);
    // V otevřeném seznamu je dotaz vidět i bez notifikace.
    await cekejNa(() => b.p.textContent('#kde .banner p'), 'Kde jsi? Ptá se iPhone.');
    await snimek(b.p, '51-dotaz');
    await b.p.click('[data-zalozka=upozorneni]');
    await klepniNaNotifikaci(b.p, o.zpravy[0].url);
    await cekejNa(() => b.p.locator('dialog .mista button').count(), 12);
    await snimek(b.p, '52-vyber');
    await b.p.setViewportSize({ width: 320, height: 640 });
    assert.ok(await b.p.evaluate(() => { const d = document.querySelector('dialog'); return d.scrollWidth <= d.clientWidth && [...d.querySelectorAll('.mista button')].every((x) => x.scrollWidth <= x.clientWidth); }), 'místa se vejdou');
    await b.p.setViewportSize({ width: 390, height: 844 });
    o.zpravy.length = 0;
    await tlacitko(b.p, 'U pokladny').click();
    await cekejNa(() => kde(a.p), ['Pixel: U pokladny právě teď']);
    await cekejNa(async () => o.zpravy.map((z) => [z.kam, z.titul]), [['A', 'Pixel: U pokladny']]);
    assert.equal(await b.p.locator('#kde .banner').count(), 0, 'zodpovězený dotaz zmizí');
    await a.p.setViewportSize({ width: 320, height: 640 });
    assert.ok(await a.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await a.p.setViewportSize({ width: 390, height: 844 });
  });

  await krok('dotaz bez signálu se neodešle později, odpověď ano', async () => {
    await a.ctx.setOffline(true);
    await a.p.getByRole('button', { name: 'Kde jsi?' }).click();
    await cekejNa(() => a.p.textContent('#hlaska'), 'Není připojení k serveru.');
    assert.deepEqual(await a.p.evaluate(() => JSON.parse(localStorage.seznamy_cekajici)), []);
    await a.ctx.setOffline(false);
    o.posunHodin = 20_000;
    await b.p.getByRole('button', { name: 'Kde jsi?' }).click();
    await a.p.locator('#kde .banner button').click({ timeout: 20_000 });
    await a.ctx.setOffline(true);
    await tlacitko(a.p, 'Pečivo').click();
    await a.ctx.setOffline(false);
    await cekejNa(() => kde(b.p), ['iPhone: Pečivo právě teď']);
    // U ostatních typů seznamů místo nedává smysl.
    await a.p.click('#b-moznosti');
    await a.p.locator('dialog .typy label').filter({ hasText: 'Balení' }).click();
    await a.p.click('dialog [type=submit]');
    await cekejNa(() => a.p.isVisible('#kde'), false);
  });
  await o.web.zavri();
}

// Vyprázdněný seznam nabídne své smazání.
async function smazaniPrazdneho() {
  const o = await prostredi();
  const [a, b] = [await o.telefon('A'), await o.telefon('B')];
  const nabidka = (p) => p.isVisible('#nabidka-smazani');
  const skrtni = (p, n) => radek(p, n).locator('label').click();
  await novaSkupina(a.p, 'Domácnost'); await novySeznam(a.p, 'Nákup');

  await krok('smazání se nabídne jen po vyprázdnění celého seznamu', async () => {
    assert.equal(await nabidka(a.p), false, 'nový prázdný seznam nic nenabízí');
    await pridej(a.p, 'Mléko'); await pridej(a.p, 'Sůl');
    await skrtni(a.p, 'Mléko'); await a.p.click('#b-vyprazdnit');
    await cekejNa(() => nazvy(a.p), ['Sůl']);
    assert.equal(await nabidka(a.p), false, 'něco na seznamu zbylo');
    await skrtni(a.p, 'Sůl'); await a.p.click('#b-vyprazdnit');
    await cekejNa(() => nabidka(a.p), true);
    await snimek(a.p, '70-vyprazdneny');
    await a.p.click('#hlaska button');
    await cekejNa(async () => [await nazvy(a.p), await nabidka(a.p)], [['Sůl'], false], 'Vrátit nabídku schová');
    await a.p.click('#b-vyprazdnit');
    await a.p.reload();
    await cekejNa(() => nabidka(a.p), true, 'nabídka přežije zavření aplikace');
    await a.p.click('#b-ponechat');
    await cekejNa(() => nabidka(a.p), false);
    await a.p.reload();
    assert.equal(await nabidka(a.p), false);
    assert.deepEqual(await ouska(a.p), ['Nákup']);
    await pridej(a.p, 'Káva'); await skrtni(a.p, 'Káva'); await a.p.click('#b-vyprazdnit');
    await cekejNa(() => nabidka(a.p), true, 'po dalším nákupu znovu');
    await pridej(a.p, 'Čaj');
    await cekejNa(() => nabidka(a.p), false);
  });

  await krok('smazání z nabídky se potvrzuje', async () => {
    await skrtni(a.p, 'Čaj'); await a.p.click('#b-vyprazdnit');
    await a.p.click('#b-smazat-prazdny');
    assert.match(await a.p.textContent('dialog'), /„Nákup“ nepůjde obnovit/);
    await zavri(a.p);
    assert.deepEqual(await ouska(a.p), ['Nákup'], 'zavřením potvrzení se nic nesmaže');
    await a.p.click('#b-smazat-prazdny');
    await tlacitko(a.p, 'Smazat').click();
    await cekejNa(() => a.p.textContent('#hlaska'), 'Smazáno: Nákup');
    await cekejNa(async () => [await a.p.isVisible('#seznam-list'), await a.p.isVisible('#seznam-uvod')], [false, true]);
  });

  await krok('u sdíleného seznamu se smazání nenabízí', async () => {
    await novySeznam(a.p, 'Společný');
    await pridej(a.p, 'Mouka'); await skrtni(a.p, 'Mouka'); await a.p.click('#b-vyprazdnit');
    await cekejNa(() => nabidka(a.p), true);
    // Nabídka z doby před sdílením zmizí také.
    const kod = await sdilejSkupinu(a.p); await zavri(a.p);
    await cekejNa(() => nabidka(a.p), false);
    await b.p.goto('about:blank'); await b.p.goto(`${o.web.adresa}/#kod=${kod}`);
    await cekejNa(() => ouska(b.p), ['Společný']);
    await pridej(a.p, 'Rýže');
    await cekejNa(() => nazvy(b.p), ['Rýže']);
    await skrtni(a.p, 'Rýže'); await a.p.click('#b-vyprazdnit');
    for (const t of [a, b]) {
      await cekejNa(async () => (await nazvy(t.p)).length, 0);
      assert.equal(await nabidka(t.p), false);
      assert.match(await t.p.textContent('#polozky-prazdno'), /^Seznam je prázdný/);
    }
    assert.match(await a.p.textContent('#hlaska'), /Smazáno položek: 1/, 'Vrátit zůstává');
  });
  await o.web.zavri();
}

// Kopie seznamu odkazem pro někoho, s kým se nesdílí.
async function kopieOdkazem() {
  const o = await prostredi();
  const [a, b] = [await o.telefon('A'), await o.telefon('B')];
  await novaSkupina(a.p, 'Domácnost'); await novySeznam(a.p, 'Nákup');
  await pridej(a.p, 'Mléko', '2', 'l'); await pridej(a.p, 'Dýmka');
  await radek(a.p, 'Dýmka').locator('button').click();
  await a.p.fill('dialog [name=poznamka]', 'malá'); await a.p.selectOption('dialog [name=regal]', 'Nápoje');
  await a.p.click('dialog [type=submit]');
  await sdilejSkupinu(a.p); await zavri(a.p);
  const odkazNaKopii = async () => {
    await a.p.click('#b-moznosti');
    await tlacitko(a.p, 'Poslat kopii odkazem').click();
    await snimek(a.p, '60-kopie');
    await tlacitko(a.p, 'Vytvořit odkaz').click();
    const odkaz = await a.p.textContent('dialog .odkaz');
    await tlacitko(a.p, 'Kopírovat odkaz').click();
    assert.equal(await a.p.evaluate(() => navigator.clipboard.readText()), odkaz);
    await snimek(a.p, '61-odkaz');
    await zavri(a.p);
    return odkaz;
  };
  let odkaz;

  await krok('odkaz na kopii otevře v jiném telefonu stejný, ale nesdílený seznam', async () => {
    odkaz = await odkazNaKopii();
    await b.p.goto('about:blank'); await b.p.goto(odkaz);
    await cekejNa(() => nazvy(b.p), ['Mléko', 'Dýmka']);
    assert.match(await b.p.textContent('#hlaska'), /Přidána kopie seznamu: Nákup/);
    assert.deepEqual([await regaly(b.p), await skupiny(b.p), await radek(b.p, 'Dýmka').locator('small').allTextContents(), await radek(b.p, 'Mléko').locator('.mnozstvi').textContent()],
      [['Mléčné a chlazené', 'Nápoje'], ['Osobní'], ['malá'], '2 l']);
    await snimek(b.p, '62-prijata');
    assert.equal(await b.p.locator('#skupiny small svg').count(), 0, 'skupina není sdílená');
    assert.equal(new URL(b.p.url()).hash, '');
  });

  await krok('změny se nepřenesou ani jedním směrem', async () => {
    await radek(b.p, 'Mléko').locator('label').click();
    await pridej(b.p, 'Čokoláda');
    await cekejNa(async () => (await nazvy(b.p)).length, 3);
    await pridej(a.p, 'Sůl');
    await cekejNa(async () => o.naServeru('seznam')[0].polozky.map((x) => [x.nazev, x.splneno]), [['Mléko', false], ['Dýmka', false], ['Sůl', false]]);
    await probud(a.p); await probud(b.p);
    await b.p.waitForTimeout(500);
    assert.deepEqual([(await nazvy(a.p)).sort(), await skrtnute(a.p)], [['Dýmka', 'Mléko', 'Sůl'], []]);
    assert.deepEqual([(await nazvy(b.p)).sort(), await skrtnute(b.p)], [['Dýmka', 'Mléko', 'Čokoláda'].sort(), ['Mléko']]);
  });

  await krok('opakované otevření kopii nezdvojí, nový odkaz přidá nový stav', async () => {
    await b.p.goto('about:blank'); await b.p.goto(odkaz);
    await cekejNa(() => b.p.textContent('#hlaska'), 'Kopie seznamu už tu je: Nákup');
    assert.deepEqual([(await ouska(b.p)).length, (await nazvy(b.p)).length], [1, 3]);
    // Odkaz jde i vložit ručně, třeba do aplikace na ploše iPhonu.
    const druhy = await odkazNaKopii();
    await b.p.click('#b-pripojit'); await b.p.fill('dialog [name=kod]', druhy); await b.p.click('dialog [type=submit]');
    await cekejNa(async () => [(await ouska(b.p)).length, (await nazvy(b.p)).sort()], [2, ['Dýmka', 'Mléko', 'Sůl']]);
    o.posunHodin = 31 * 86400e3;
    const c = await o.telefon('C');
    await c.p.goto('about:blank'); await c.p.goto(odkaz);
    await cekejNa(async () => /už není k dispozici/.test(await c.p.textContent('#hlaska')), true);
    assert.equal((await ouska(c.p)).length, 0);
  });

  await krok('komu už se něco sdílí, kopie jde mimo sdílenou skupinu', async () => {
    o.posunHodin = 0;
    const d = await o.telefon('D');
    const kod = await a.p.evaluate(() => JSON.parse(localStorage.seznamy_skupiny)[0].sdilenyKod);
    await d.p.goto('about:blank'); await d.p.goto(`${o.web.adresa}/#kod=${kod}`);
    await cekejNa(async () => (await nazvy(d.p)).length, 3);
    await d.p.goto('about:blank'); await d.p.goto(odkaz);
    await cekejNa(() => skupiny(d.p), ['Domácnost', 'Osobní']);
    await cekejNa(async () => (await nazvy(d.p)).length, 2);
    assert.equal(o.naServeru('seznam').length, 1);
  });
  await o.web.zavri();
}

// CAST=název spustí jedinou část.
const casti = [smazaniPrazdneho, kopieOdkazem, kdeJsi, typySeznamu, spolecnyNakup, skupinyASdileni, barvyAVylepseni, prevodStarychDat, udalostiVTelefonu, soubehy];
const vysledky = await Promise.allSettled(casti.filter((f) => !process.env.CAST || f.name === process.env.CAST).map((f) => f()));
await prohlizec.close();
await rm(koren, { recursive: true });
for (const v of vysledky) if (v.status === 'rejected') console.error('CHYBA', v.reason);
if (chyby.length) console.error('CHYBY V KONZOLI', chyby);
if (chyby.length || vysledky.some((v) => v.status === 'rejected')) process.exit(1);
console.log('\nVšechny kroky prošly.');
process.exit(0);
