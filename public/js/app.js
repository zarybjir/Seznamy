import * as D from './data.js';
import { dialog, h, hlaska, ikona } from './dom.js';
import { doSkupin, PORADI } from './sekce.js';
import { prectiPolozku } from './vstup.js';
import { dalsiTermin, rozeberOpakovani } from './cas.js';
import { Chyba, DNY, JEDNOTKY, LIMITY, OPAKOVANI, popisOpakovani, prectiKod, zobrazKod } from './model.js';
import { iosVProhlizeci, obnovPush, stavPushe, vypniPush, zapniPush } from './push.js';

const $ = (id) => document.getElementById(id);
const { stav } = D;
const pasmo = Intl.DateTimeFormat().resolvedOptions().timeZone;
const cislo = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 3 });

const nahlas = (e) => {
  if (!(e instanceof Chyba)) console.error(e);
  hlaska(e instanceof Chyba ? e.message : 'Akci se nepodařilo dokončit.');
};
const zmen = (typ, id, op) => D.zmen(typ, id, op).catch(nahlas);

function nastav(zmeny) {
  Object.assign(stav.nastaveni, zmeny);
  D.uloz();
}

// --- čas ---
const datumPole = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const casPole = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
const hodiny = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;

function kdyText(ms) {
  const d = new Date(ms);
  const den = (posun) => { const x = new Date(); x.setDate(x.getDate() + posun); return x.toDateString(); };
  if (d.toDateString() === den(0)) return `dnes ${hodiny(d)}`;
  if (d.toDateString() === den(1)) return `zítra ${hodiny(d)}`;
  if (d.toDateString() === den(-1)) return `včera ${hodiny(d)}`;
  const rok = d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric';
  return `${d.toLocaleDateString('cs-CZ', { weekday: 'short', day: 'numeric', month: 'numeric', year: rok })} ${hodiny(d)}`;
}

// --- vykreslení ---
// Obsah se mění jen při skutečné změně a zaměření zůstává na stejném prvku.
const otisky = new WeakMap();
function vymen(el, podklad, vytvor) {
  const otisk = JSON.stringify(podklad);
  if (otisky.get(el) === otisk) return;
  otisky.set(el, otisk);
  const zamereny = el.contains(document.activeElement) ? document.activeElement.dataset.f : null;
  const posun = el.scrollLeft;
  el.replaceChildren(...vytvor());
  // Vybraná záložka má být ve vodorovném výřezu celá.
  el.scrollLeft = posun;
  const vybrana = el.querySelector('[aria-current]')?.getBoundingClientRect();
  if (vybrana) {
    const { left, right } = el.getBoundingClientRect();
    if (vybrana.right > right) el.scrollLeft += vybrana.right - right + 16;
    if (vybrana.left < left) el.scrollLeft += vybrana.left - left - 16;
  }
  if (zamereny) el.querySelector(`[data-f="${zamereny}"]`)?.focus();
}

const mnozstviText = (p) => [p.mnozstvi === null ? '' : cislo.format(p.mnozstvi), p.jednotka].filter(Boolean).join(' ');
const aktivniSkupina = () => stav.skupiny.find((g) => g.id === stav.nastaveni.skupina) ?? stav.skupiny[0];
const seznamySkupiny = (g) => stav.seznamy.filter((s) => s.skupina === g?.id);
function aktivni() {
  const g = aktivniSkupina();
  const seznamy = seznamySkupiny(g);
  return seznamy.find((s) => s.id === g.aktivni) ?? seznamy[0];
}
// Na Událostech jde vybrat jednu skupinu; null znamená všechny.
const vybranaUdalosti = () => stav.skupiny.find((g) => g.id === stav.nastaveni.skupinaU) ?? null;
const vybranaSkupina = () => (stav.nastaveni.zalozka === 'seznamy' ? aktivniSkupina() : vybranaUdalosti());
const nazevSkupiny = (g) => D.zobrazeny('skupina', g).nazev;

function potizText(g) {
  if (g.potiz === 'pryc') return 'Sdílená skupina už na serveru není. Zobrazen je poslední známý stav.';
  if (g.potiz === 'sit') return `Bez připojení.${g.nacteno ? ` Poslední načtení: ${kdyText(g.nacteno)}.` : ''}`;
  return '';
}

const karta = (nazev, barva, radky) => h('section', { class: 'skupina', 'data-barva': barva },
  h('h3', {}, nazev), h('ul', { class: 'radky' }, radky));

function kresliSkupiny() {
  const naUdalostech = stav.nastaveni.zalozka === 'upozorneni';
  const vybrana = vybranaSkupina();
  $('r-skupiny').hidden = !stav.skupiny.length;
  $('b-skupina').hidden = !vybrana;
  const zalozky = [
    ...(naUdalostech ? [{ id: null, nazev: 'Vše', akt: !vybrana }] : []),
    ...stav.skupiny.map((g) => ({ id: g.id, nazev: nazevSkupiny(g), sdilena: D.jeSdilena(g), akt: g === vybrana })),
  ];
  vymen($('skupiny'), [naUdalostech, zalozky], () => [
    ...zalozky.map((z) => h('button', { type: 'button', 'data-f': `g${z.id}`, 'aria-current': z.akt && 'true', onclick: () => {
      nastav(naUdalostech ? { skupinaU: z.id } : { skupina: z.id });
      if (z.id) D.obnov(z.id);
    } }, z.sdilena && ikona('lide'), h('span', {}, z.nazev))),
    h('button', { type: 'button', 'data-f': 'nova-skupina', 'aria-label': 'Nová skupina', onclick: dialogNovaSkupina }, ikona('plus')),
  ]);
}

function kresliSeznamy() {
  const g = aktivniSkupina();
  const s = aktivni();
  for (const id of ['seznam-list', 'ouska']) $(id).hidden = !s;
  $('seznam-uvod').hidden = Boolean(s);
  if (!s) {
    $('seznam-uvod').firstElementChild.textContent = g ? 'Ve skupině zatím není žádný seznam.'
      : 'Seznamy a události jsou ve skupinách. Skupina se sdílí jako celek.';
    $('b-prvni').textContent = g ? 'Nový seznam' : 'Nová skupina';
    $('b-prvni-kod').hidden = Boolean(g);
    return;
  }

  const ouska = seznamySkupiny(g).map((x) => {
    const v = D.zobrazeny('seznam', x);
    return { id: x.id, nazev: v.nazev, zbyva: v.polozky.filter((p) => !p.splneno).length, akt: x === s };
  });
  vymen($('ouska'), ouska, () => [
    ...ouska.map((o) => h('button', { type: 'button', 'data-f': o.id, 'aria-current': o.akt && 'true', onclick: () => { D.vyberSeznam(o.id); D.obnov(g.id); } },
      h('span', {}, o.nazev), h('span', { class: 'pocet', 'aria-label': `zbývá ${o.zbyva}` }, String(o.zbyva)))),
    h('button', { type: 'button', 'data-f': 'novy', 'aria-label': 'Nový seznam', onclick: dialogNovySeznam }, ikona('plus')),
  ]);

  const v = D.zobrazeny('seznam', s);
  $('seznam-nazev').textContent = v.nazev;
  $('seznam-potiz').textContent = potizText(g) || (s.odmitnuto ? `Seznam se nepodařilo odeslat ostatním. ${s.odmitnuto}` : '');
  $('seznam-potiz').hidden = !$('seznam-potiz').textContent;

  const splnenych = v.polozky.filter((p) => p.splneno).length;
  vymen($('polozky'), [s.id, v.polozky], () => doSkupin(v.polozky).map(({ sekce, polozky }) => karta(sekce, PORADI.indexOf(sekce), polozky.map((p) => h('li', { class: p.splneno && 'splneno' },
    h('label', {}, h('input', { type: 'checkbox', checked: p.splneno, 'data-f': `c${p.key}`, 'aria-label': `${p.nazev}: splněno`, onchange: () => prepniPolozku(s.id, p) })),
    h('button', { type: 'button', 'data-f': `b${p.key}`, onclick: () => dialogPolozka(s.id, p) },
      h('span', { class: 'nazev' }, p.nazev), mnozstviText(p) && h('span', { class: 'mnozstvi' }, mnozstviText(p))))))));
  $('polozky-prazdno').textContent = v.polozky.length ? '' : 'Seznam je prázdný.';
  $('b-vyprazdnit').textContent = `Vyprázdnit seznam (${splnenych})`;
  $('b-vyprazdnit').hidden = !splnenych;
}

// Den, do kterého událost patří. V Dnes a Zítra stačí u řádku samotný čas.
const OBDOBI = ['Čas nastal', 'Dnes', 'Zítra', 'Do týdne', 'Později', 'Splněné'];
function denUdalosti(u) {
  if (u.splneno) return 5;
  if (u.kdy <= Date.now()) return 0;
  const d = new Date();
  const konecDne = (posun) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + posun + 1).getTime();
  return u.kdy < konecDne(0) ? 1 : u.kdy < konecDne(1) ? 2 : u.kdy < konecDne(7) ? 3 : 4;
}

function kresliUpozorneni() {
  const vybrana = vybranaUdalosti();
  const vse = stav.upozorneni.filter((u) => !vybrana || u.skupina === vybrana.id).map((u) => ({ ...D.zobrazeny('upozorneni', u), id: u.id }));
  const razeni = (a, b) => a.kdy - b.kdy;
  const splnene = vse.filter((u) => u.splneno).sort(razeni);
  const videt = [...vse.filter((u) => !u.splneno).sort(razeni), ...(stav.nastaveni.splneneU ? splnene : [])];
  const podklad = videt.map((u) => {
    const den = denUdalosti(u);
    const g = D.skupinaZaznamu(u);
    const vSkupine = g && nazevSkupiny(g);
    return {
      u, den,
      popis: [
        den === 1 || den === 2 ? hodiny(new Date(u.kdy)) : kdyText(u.kdy),
        u.opakovani !== 'none' && popisOpakovani(u.opakovani),
        !vybrana && (vSkupine !== u.nazev ? vSkupine : D.jeSdilena(g) && 'sdílená'),
        g?.potiz === 'sit' && 'bez připojení', g?.potiz === 'pryc' && 'na serveru už není',
        (D.cekaNaOdeslani(u) || (den && !u.splneno && !g?.potiz && stavPushe() === 'zapnuto' && D.cekaNaServer(u))) && 'čeká na odeslání na server',
      ].filter(Boolean).join(' · '),
    };
  });
  vymen($('upozorneni'), podklad, () => OBDOBI.map((nazev, den) => [nazev, den, podklad.filter((x) => x.den === den)])
    .filter(([, , x]) => x.length)
    .map(([nazev, den, x]) => karta(nazev, `d${den}`, x.map(({ u, popis }) => h('li', { class: u.splneno && 'splneno' },
      h('label', {}, h('input', { type: 'checkbox', checked: u.splneno, 'data-f': `c${u.id}`, 'aria-label': `${u.nazev}: ${u.opakovani === 'none' ? 'splněno' : 'ukončit opakování'}`, onchange: () => prepniUpozorneni(u) })),
      h('button', { type: 'button', 'data-f': `b${u.id}`, onclick: () => dialogUpozorneni(u.id) },
        h('span', { class: 'nazev' }, u.nazev), h('small', {}, popis)))))));
  $('upozorneni-prazdno').textContent = videt.length ? '' : splnene.length ? 'Všechny události jsou splněné.' : 'Zatím žádná událost. Přidá se tlačítkem nahoře a v zadaný čas přijde notifikace.';
  $('splnene-u').checked = stav.nastaveni.splneneU;
  $('l-splnene-u').lastElementChild.textContent = `Zobrazit splněné (${splnene.length})`;
}

const PUSH_TEXT = {
  plocha: 'Notifikace na iPhonu fungují jen z aplikace přidané na plochu: v Safari Sdílet → Přidat na plochu.',
  nepodporuje: 'Tento prohlížeč notifikace nepodporuje. Ostatní funkce jsou dostupné.',
  zakazano: 'Notifikace jsou zakázané v nastavení telefonu. Ostatní funkce jsou dostupné.',
  lze: 'Notifikace v tomto telefonu nejsou zapnuté.',
  zapnuto: 'Notifikace jsou zapnuté.',
};

const tlacitkoPush = (po) => h('button', { type: 'button', onclick: async (e) => {
  const b = e.currentTarget;
  b.disabled = true;
  try { await zapniPush(); hlaska('Notifikace jsou zapnuté.'); } catch (x) { nahlas(x); }
  b.disabled = false;
  kresli(); po?.();
} }, 'Zapnout notifikace');

function kresliBanner() {
  const p = stavPushe();
  const naUpozornenich = stav.nastaveni.zalozka === 'upozorneni';
  const sdili = stav.skupiny.some(D.jeSdilena);
  const ukaz = p !== 'zapnuto' && (naUpozornenich || (sdili && !stav.nastaveni.skrytBanner));
  vymen($('banner'), [ukaz, p, naUpozornenich], () => (ukaz ? [h('div', { class: 'banner' }, h('p', {}, PUSH_TEXT[p]),
    (p === 'lze' || !naUpozornenich) && h('div', {}, p === 'lze' && tlacitkoPush(),
      !naUpozornenich && h('button', { type: 'button', onclick: () => nastav({ skrytBanner: true }) }, 'Skrýt')))] : []));
}

function kresli() {
  const { zalozka } = stav.nastaveni;
  $('nadpis').textContent = zalozka === 'seznamy' ? 'Seznamy' : 'Události';
  for (const z of ['seznamy', 'upozorneni']) {
    $(`s-${z}`).hidden = z !== zalozka;
    document.querySelector(`[data-zalozka=${z}]`).setAttribute('aria-current', z === zalozka ? 'page' : 'false');
  }
  kresliBanner();
  kresliSkupiny();
  if (zalozka === 'seznamy') kresliSeznamy(); else kresliUpozorneni();
}

// --- akce ---
const prepniPolozku = (id, p) => zmen('seznam', id, { op: 'splnit', key: p.key, splneno: !p.splneno });

function vyprazdni() {
  const { id } = aktivni();
  const polozky = D.zobrazeny('seznam', aktivni()).polozky.filter((p) => p.splneno);
  zmen('seznam', id, { op: 'vyprazdnit', klice: polozky.map((p) => p.key) });
  hlaska(`Smazáno položek: ${polozky.length}`, { text: 'Vrátit', f: () => zmen('seznam', id, { op: 'vratit', polozky }) });
}

function prepniUpozorneni(u) {
  zmen('upozorneni', u.id, { op: 'splnit', splneno: !u.splneno });
  if (!u.splneno) {
    hlaska(`${u.opakovani === 'none' ? 'Splněno' : 'Opakování ukončeno'}: ${u.nazev}`,
      { text: 'Vrátit', f: () => zmen('upozorneni', u.id, { op: 'splnit', splneno: false }) });
  }
}

function prectiMnozstvi(v) {
  const t = v.trim().replace(/\s/g, '').replace(',', '.');
  if (!t) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0 || n > LIMITY.mnozstvi) throw new Chyba('Množství: číslo větší než 0.');
  return n;
}
const volbyJednotek = (vybrana = '') => ['', ...new Set([...JEDNOTKY, vybrana].filter(Boolean))]
  .map((j) => h('option', { value: j, selected: j === vybrana }, j || 'jednotka'));

// Formulář v dialogu: chyba se ukáže u tlačítek a vyplněné hodnoty zůstanou.
function formular(odeslat, ...obsah) {
  const chyba = h('p', { class: 'chyba', role: 'alert' });
  const f = h('form', { autocomplete: 'off', novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    const b = f.querySelector('[type=submit]');
    b.disabled = true;
    chyba.textContent = '';
    try {
      await odeslat(Object.fromEntries(new FormData(f)), e.submitter);
      f.closest('dialog')?.close();
    } catch (x) {
      if (!(x instanceof Chyba)) console.error(x);
      chyba.textContent = x instanceof Chyba ? x.message : 'Akci se nepodařilo dokončit.';
    }
    b.disabled = false;
  } }, ...obsah.slice(0, -1), chyba, obsah.at(-1));
  return f;
}
const pole = (popis, prvek) => h('label', {}, popis, prvek);
const ulozit = (text = 'Uložit') => h('button', { type: 'submit', class: 'hlavni' }, text);

function dialogNovySeznam() {
  dialog('Nový seznam', formular((d) => D.pridejSeznam(d.nazev, aktivniSkupina().id),
    pole('Název', h('input', { name: 'nazev', maxlength: 100, autofocus: true })), h('div', { class: 'tlacitka' }, ulozit('Vytvořit'))));
}

function dialogNovaSkupina() {
  dialog('Nová skupina', formular((d, tlacitko) => {
    const id = D.pridejSkupinu(d.nazev);
    nastav({ skupina: id, ...(stav.nastaveni.zalozka === 'upozorneni' && { skupinaU: id }) });
    if (tlacitko?.value === 'sdilet') dialogSdileni(id, true);
  }, pole('Název', h('input', { name: 'nazev', maxlength: 100, autofocus: true })),
  h('div', { class: 'tlacitka' }, ulozit('Vytvořit'), h('button', { type: 'submit', value: 'sdilet' }, 'Vytvořit a sdílet'))));
}

// Výběr skupiny. U přesunu ze sdílené skupiny upozorní, že záznam ostatním zmizí.
function vyberSkupiny(vybrana, presun = false) {
  const puvodni = stav.skupiny.find((g) => g.id === vybrana);
  const pozor = h('p', { class: 'tlumene', role: 'status' });
  return [
    pole('Skupina', h('select', { name: 'skupina', onchange: (e) => {
      pozor.textContent = presun && D.jeSdilena(puvodni) && e.target.value !== vybrana ? `Přesun platí pro všechny, kdo mají skupinu „${nazevSkupiny(puvodni)}“.` : '';
    } }, stav.skupiny.map((g) => h('option', { value: g.id, selected: g.id === vybrana }, `${nazevSkupiny(g)}${D.jeSdilena(g) ? ' (sdílená)' : ''}`)))),
    presun && pozor,
  ];
}

function potvrd(titul, text, tlacitko, f) {
  const d = dialog(titul, h('div', { class: 'sloupec' }, h('p', {}, text), h('div', { class: 'tlacitka' },
    h('button', { type: 'button', onclick: () => d.close() }, 'Zrušit'),
    h('button', { type: 'button', class: 'nebezpecne', onclick: () => { d.close(); f(); } }, tlacitko))));
}

function potvrdSmazani(typ, z) {
  const g = D.skupinaZaznamu(z);
  potvrd(typ === 'seznam' ? 'Smazat seznam' : 'Smazat událost',
    D.jeSdilena(g) ? `„${z.nazev}“ zmizí všem, kdo mají skupinu „${nazevSkupiny(g)}“.` : `„${z.nazev}“ nepůjde obnovit.`,
    'Smazat', () => { try { D.odeber(typ, z.id); } catch (e) { nahlas(e); } });
}

function dialogMoznosti() {
  const { id } = aktivni();
  const s = D.zobrazeny('seznam', aktivni());
  const d = dialog('Možnosti seznamu',
    formular(async (v) => {
      if (v.nazev !== s.nazev) await D.zmen('seznam', id, { op: 'prejmenovat', nazev: v.nazev });
      if (v.skupina !== s.skupina) D.vyberSeznam(await D.presun('seznam', id, v.skupina));
    },
    pole('Název', h('input', { name: 'nazev', value: s.nazev, maxlength: 100 })), ...vyberSkupiny(s.skupina, true),
    h('div', { class: 'tlacitka' }, ulozit())),
    h('div', { class: 'sloupec' },
      h('button', { type: 'button', class: 'nebezpecne', onclick: () => { d.close(); potvrdSmazani('seznam', s); } }, 'Smazat seznam')));
}

function dialogSkupina() {
  const g = vybranaSkupina();
  const { id } = g;
  const nazev = nazevSkupiny(g);
  const sdilena = D.jeSdilena(g);
  const d = dialog('Možnosti skupiny',
    formular((v) => D.zmen('skupina', id, { op: 'prejmenovat', nazev: v.nazev }),
      pole('Název', h('input', { name: 'nazev', value: nazev, maxlength: 100 })), h('div', { class: 'tlacitka' }, ulozit('Uložit název'))),
    h('div', { class: 'sloupec' },
      h('button', { type: 'button', onclick: () => { d.close(); dialogSdileni(id); } }, sdilena ? 'Kód a odkaz' : 'Sdílet skupinu'),
      h('button', { type: 'button', class: 'nebezpecne', onclick: () => {
        d.close();
        potvrd(sdilena ? 'Opustit skupinu' : 'Smazat skupinu',
          sdilena ? `„${nazev}“ zmizí z tohoto telefonu i se seznamy a událostmi. Ostatním zůstane.` : `„${nazev}“ se smaže i se seznamy a událostmi. Nepůjde obnovit.`,
          sdilena ? 'Opustit' : 'Smazat', () => D.odeberSkupinu(id));
      } }, sdilena ? 'Opustit skupinu' : 'Smazat skupinu')));
}

function dialogPolozka(id, p) {
  dialog('Upravit položku', formular(
    (v) => D.zmen('seznam', id, { op: 'upravit', key: p.key, nazev: v.nazev, mnozstvi: prectiMnozstvi(v.mnozstvi), jednotka: v.jednotka }),
    pole('Název', h('input', { name: 'nazev', value: p.nazev, maxlength: 100 })),
    h('div', { class: 'dvojice' },
      h('label', { class: 'pole' }, 'Množství', h('input', { name: 'mnozstvi', inputmode: 'decimal', maxlength: 9, value: p.mnozstvi === null ? '' : String(p.mnozstvi).replace('.', ',') })),
      h('label', { class: 'pole' }, 'Jednotka', h('select', { name: 'jednotka' }, volbyJednotek(p.jednotka)))),
    h('div', { class: 'tlacitka' },
      h('button', { type: 'button', class: 'nebezpecne', onclick: (e) => {
        e.currentTarget.closest('dialog').close();
        zmen('seznam', id, { op: 'smazat', key: p.key });
        hlaska(`Smazáno: ${p.nazev}`, { text: 'Vrátit', f: () => zmen('seznam', id, { op: 'pridat', polozka: p, tise: true }) });
      } }, 'Smazat'), ulozit())));
}

function dialogUpozorneni(id) {
  const puvodni = id && stav.upozorneni.find((x) => x.id === id);
  const u = puvodni && D.zobrazeny('upozorneni', puvodni);
  // Nová událost bez vybrané skupiny patří raději do nesdílené.
  const vychoziSkupina = u?.skupina ?? (vybranaUdalosti() ?? stav.skupiny.find((g) => !D.jeSdilena(g)) ?? stav.skupiny[0])?.id;
  const d0 = new Date(u ? u.kdy : Math.ceil((Date.now() + 60_000) / 3600_000) * 3600_000);
  const vychozi = { datum: datumPole(d0), cas: casPole(d0), opakovani: u?.opakovani ?? 'none' };

  const jine = !Object.hasOwn(OPAKOVANI, vychozi.opakovani);
  const vlastni = (jine && rozeberOpakovani(vychozi.opakovani)) || { pocet: 3, jednotka: 'd', dny: null };
  // Volba „Jiné“ se skládá z počtu, jednotky a u týdnů ze dnů.
  function hodnoty(f) {
    const data = new FormData(f);
    const v = Object.fromEntries(data);
    if (v.opakovani === 'jine') {
      const n = Number(v.pocet);
      if (!Number.isInteger(n) || n < 1 || n > 99) v.opakovani = null;
      else {
        const dny = v.obdobi === 't' ? data.getAll('den').join('') : '';
        const kod = `${n}${v.obdobi}${dny && `:${dny}`}`;
        v.opakovani = { '1d': 'denne', '1t': 'tydne', '1m': 'mesicne' }[kod] ?? kod;
      }
    }
    return v;
  }

  // Jeden výpočet pro uložení i pro větu nad tlačítkem, aby neslibovala jiný termín.
  function termin(v) {
    if (!v.opakovani) throw new Chyba('Opakování: celé číslo od 1 do 99.');
    // Beze změny času se posílá jen název; jinak by úprava názvu posunula opakování.
    if (u && v.datum === vychozi.datum && v.cas === vychozi.cas && v.opakovani === vychozi.opakovani) return null;
    // Při změně samotného času zůstává původní první den. Měsíční událost na 31.
    // totiž v únoru ukazuje 28., ale dál se má počítat od 31.
    const jenCas = u && u.opakovani !== 'none' && v.datum === vychozi.datum && v.opakovani === vychozi.opakovani;
    const zacatek = new Date(`${jenCas ? datumPole(new Date(u.zacatek)) : v.datum}T${v.cas}`).getTime();
    if (!v.datum || !v.cas || Number.isNaN(zacatek)) throw new Chyba('Chybí datum nebo čas.');
    if (!jenCas && zacatek <= Date.now()) throw new Chyba('Zadaný čas už uplynul.');
    return { zacatek, opakovani: v.opakovani, pasmo };
  }
  const shrnuti = h('p', { class: 'shrnuti', role: 'status' });
  function prekresliShrnuti(f) {
    const v = hodnoty(f);
    f.querySelector('.jine').hidden = !f.querySelector('[value=jine]').checked;
    f.querySelector('.dny').hidden = f.elements.obdobi.value !== 't';
    try {
      const t = termin(v);
      const kdy = t ? dalsiTermin(t, Date.now()) : u.kdy;
      shrnuti.textContent = kdy <= Date.now() ? `Čas nastal ${kdyText(kdy)}.`
        : `Notifikace přijde ${kdyText(kdy)}${v.opakovani === 'none' ? '' : `, pak ${popisOpakovani(v.opakovani)}`}.`;
    } catch (x) { shrnuti.textContent = x.message; }
  }

  const d = dialog(u ? 'Upravit událost' : 'Nová událost', formular(
    async () => {
      const v = hodnoty(f);
      const op = { op: 'upravit', nazev: v.nazev, ...termin(v) };
      if (!u) { D.pridejUpozorneni({ ...op, splneno: false }, v.skupina); return; }
      if (termin(v) || v.nazev !== u.nazev) await D.zmen('upozorneni', id, op);
      await D.presun('upozorneni', id, v.skupina);
    },
    pole('Název', h('input', { name: 'nazev', value: u?.nazev ?? '', maxlength: 100, autofocus: !u })),
    h('div', { class: 'dvojice' },
      h('label', { class: 'pole' }, 'Datum', h('input', { type: 'date', name: 'datum', value: vychozi.datum })),
      h('label', { class: 'pole' }, 'Čas', h('input', { type: 'time', name: 'cas', value: vychozi.cas }))),
    h('fieldset', { class: 'volby' }, h('legend', {}, 'Opakování'),
      Object.entries(OPAKOVANI).map(([k, t]) => h('label', {},
        h('input', { type: 'radio', name: 'opakovani', value: k, checked: k === vychozi.opakovani }), h('span', {}, t))),
      h('label', {}, h('input', { type: 'radio', name: 'opakovani', value: 'jine', checked: jine }), h('span', {}, 'Jiné…'))),
    h('div', { class: 'jine', hidden: true },
      h('div', { class: 'dvojice' },
        h('label', { class: 'pole' }, 'Opakovat po', h('input', { name: 'pocet', inputmode: 'numeric', maxlength: 2, value: vlastni.pocet })),
        h('label', { class: 'pole' }, 'Období', h('select', { name: 'obdobi' }, Object.entries({ d: 'dnech', t: 'týdnech', m: 'měsících', r: 'letech' })
          .map(([k, t]) => h('option', { value: k, selected: k === vlastni.jednotka }, t))))),
      h('fieldset', { class: 'volby dny' }, h('legend', {}, 'Ve dnech'), DNY.map((t, i) => h('label', {},
        h('input', { type: 'checkbox', name: 'den', value: i + 1, checked: vlastni.dny?.includes(i + 1) }), h('span', {}, t))))),
    ...(vychoziSkupina ? vyberSkupiny(vychoziSkupina, Boolean(u)) : []),
    shrnuti,
    h('div', { class: 'tlacitka' }, ulozit(u ? 'Uložit' : 'Vytvořit'))),
  u && h('div', { class: 'sloupec' },
    h('button', { type: 'button', class: 'nebezpecne', onclick: () => { d.close(); potvrdSmazani('upozorneni', u); } }, 'Smazat událost')));

  const f = d.querySelector('form');
  f.addEventListener('input', () => prekresliShrnuti(f));
  prekresliShrnuti(f);
}

async function kopiruj(text, co) {
  try { await navigator.clipboard.writeText(text); hlaska(`${co} je ve schránce.`); } catch { hlaska('Kopírování se nepodařilo. Kód lze označit a zkopírovat ručně.'); }
}

function dialogSdileni(id, hned = false) {
  const najdi = () => stav.skupiny.find((x) => x.id === id);
  const obsah = h('div', { class: 'sloupec' });
  dialog('Sdílet skupinu', obsah);

  let ukazano = null;
  const ukazKod = () => {
    const z = najdi();
    if (!z?.sdilenyKod) return;
    const odkaz = `${location.origin}/#kod=${z.sdilenyKod}`;
    const telefony = D.znameTelefony(z);
    // Znovu se kreslí, jen když přibyl telefon; jinak by zmizelo „Odesláno“.
    if (ukazano !== null && telefony.length <= ukazano) return;
    if (ukazano === null) D.obnovVse().then(() => obsah.isConnected && ukazKod());
    ukazano = telefony.length;
    obsah.replaceChildren(
      h('p', { class: 'kod' }, zobrazKod(z.sdilenyKod)),
      h('p', { class: 'tlumene' }, 'Kdo má kód, může číst i měnit všechny seznamy a události ve skupině.'),
      ...telefony.map((t) => h('button', { type: 'button', class: 'hlavni', onclick: async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        try { await D.posliTelefonu(z, t); b.textContent = `Odesláno: ${t.jmeno}`; } catch (x) { b.disabled = false; nahlas(x); }
      } }, `Poslat do telefonu: ${t.jmeno}`)),
      h('div', { class: 'tlacitka' },
        h('button', { type: 'button', class: !telefony.length && 'hlavni', onclick: async () => {
          if (!navigator.share) return kopiruj(odkaz, 'Odkaz');
          try { await navigator.share({ title: z.nazev, url: odkaz }); } catch (e) { if (e.name !== 'AbortError') kopiruj(odkaz, 'Odkaz'); }
        } }, navigator.share ? 'Poslat odkaz' : 'Kopírovat odkaz'),
        h('button', { type: 'button', onclick: () => kopiruj(zobrazKod(z.sdilenyKod), 'Kód') }, 'Kopírovat kód')));
  };
  if (najdi()?.sdilenyKod) { ukazKod(); return; }

  const vytvor = async (b) => {
    b.disabled = true;
    try { await D.sdilejSkupinu(id); ukazKod(); } catch (x) { b.disabled = false; nahlas(x); }
  };
  const tlacitko = h('button', { type: 'button', class: 'hlavni', onclick: () => vytvor(tlacitko) }, 'Vytvořit kód');
  obsah.append(
    h('p', {}, 'Vznikne kód a odkaz. Kdo ho dostane, může číst i měnit všechny seznamy a události ve skupině.'),
    tlacitko);
  if (hned) vytvor(tlacitko);
}

async function pripoj(kod) {
  const { typ, z, nove } = await D.pripoj(kod);
  const g = typ === 'skupina' ? z : D.skupinaZaznamu(z);
  if (typ === 'seznam') D.vyberSeznam(z.id);
  // Skupina, ve které jsou zatím jen události, se otevře rovnou na nich.
  const jenUdalosti = !seznamySkupiny(g).length && stav.upozorneni.some((u) => u.skupina === g.id);
  if (typ === 'upozorneni' || (typ === 'skupina' && jenUdalosti)) nastav({ zalozka: 'upozorneni', skupinaU: typ === 'skupina' ? g.id : null });
  else nastav({ zalozka: 'seznamy', skupina: g.id });
  if (iosVProhlizeci()) {
    // Aplikace na ploše iPhonu má vlastní úložiště a odkazy se otevírají v Safari.
    dialog('Připojeno v prohlížeči', h('div', { class: 'sloupec' },
      h('p', {}, 'Aplikace na ploše má data oddělená od prohlížeče. Připojení v ní: tlačítko Připojit kódem a vložit tento kód.'),
      h('p', { class: 'kod' }, zobrazKod(kod)),
      h('button', { type: 'button', class: 'hlavni', onclick: () => kopiruj(zobrazKod(kod), 'Kód') }, 'Kopírovat kód')));
  } else if (nove) {
    hlaska(`Připojena skupina: ${g.nazev}`);
  }
}

function dialogPripojit() {
  dialog('Připojit kódem', formular(async (v) => {
    const kod = prectiKod(v.kod);
    if (!kod) throw new Chyba('Kód má 12 znaků. Vložit lze i celý odkaz.');
    await pripoj(kod);
  }, pole('Kód nebo odkaz', h('input', { name: 'kod', autocapitalize: 'characters', spellcheck: 'false', autofocus: true })), h('div', { class: 'tlacitka' }, ulozit('Připojit'))));
}

function dialogNastaveni() {
  const push = h('div', { class: 'sloupec' });
  const kresliPush = () => {
    const p = stavPushe();
    push.replaceChildren(h('p', {}, PUSH_TEXT[p]), p === 'lze' ? tlacitkoPush(kresliPush) : p === 'zapnuto' ? h('button', { type: 'button', onclick: async () => {
      try { await vypniPush(); } catch (x) { nahlas(x); }
      kresliPush();
    } }, 'Vypnout notifikace') : '');
  };
  kresliPush();
  dialog('Nastavení', formular(async (v) => {
    const jmeno = v.jmeno.trim();
    if (!jmeno) throw new Chyba('Název telefonu: pole je prázdné.');
    nastav({ jmeno });
    D.synchronizuj();
  }, pole('Název telefonu (uvidí ho ostatní při sdílení)', h('input', { name: 'jmeno', value: stav.nastaveni.jmeno, maxlength: 40 })),
  h('div', { class: 'tlacitka' }, ulozit('Uložit název'))), push);
}

// --- události ---
$('f-pridat').addEventListener('submit', (e) => {
  e.preventDefault();
  const pole = e.currentTarget.nazev;
  const vstup = pole.value;
  if (!vstup.trim()) return;
  D.zmen('seznam', aktivni().id, { op: 'pridat', polozka: { key: D.noveId(), ...prectiPolozku(vstup), splneno: false } }).catch((x) => {
    nahlas(x);
    if (!pole.value) pole.value = vstup; // neuložený text se nesmí ztratit
  });
  pole.value = '';
  pole.focus();
});
$('b-skupina').onclick = dialogSkupina;
$('b-vyprazdnit').onclick = vyprazdni;
$('b-pripojit').onclick = dialogPripojit;
$('b-prvni-kod').onclick = dialogPripojit;
$('b-prvni').onclick = () => (aktivniSkupina() ? dialogNovySeznam() : dialogNovaSkupina());
$('b-nastaveni').onclick = dialogNastaveni;
$('b-moznosti').onclick = dialogMoznosti;
$('b-nove-upozorneni').onclick = () => dialogUpozorneni();
$('splnene-u').onchange = (e) => nastav({ splneneU: e.target.checked });
for (const b of document.querySelectorAll('[data-zalozka]')) {
  b.onclick = () => { nastav({ zalozka: b.dataset.zalozka }); scrollTo(0, 0); obnovVidene(); };
}

// Sdílená data se obnovují jen u toho, co je právě na obrazovce.
function obnovVidene() {
  if (document.hidden) return;
  const g = vybranaSkupina();
  if (g) D.obnov(g.id); else D.obnovVse();
}

function otevriAdresu(hash) {
  const kod = /[#&]kod=/.test(hash) && prectiKod(hash);
  if (kod) pripoj(kod).catch(nahlas);
  else if (/[#&]kod=/.test(hash)) hlaska('Odkaz obsahuje neplatný kód.');
  else if (hash.includes('upozorneni')) nastav({ zalozka: 'upozorneni', skupinaU: null });
  if (location.hash) history.replaceState(null, '', '/');
}

D.priZmene(kresli);
D.priChybe(nahlas);
D.posunProsla();
kresli();
D.dokonciZmeny().catch(nahlas);
D.obnovVse();
otevriAdresu(location.hash);
addEventListener('hashchange', () => otevriAdresu(location.hash));
addEventListener('online', () => { D.obnovVse(); D.synchronizuj(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  D.posunProsla(); kresli(); D.obnovVse(); obnovPush(true).catch(() => {}); D.synchronizuj();
});
setInterval(obnovVidene, 15_000);
setInterval(() => { D.posunProsla(); kresli(); if (!document.hidden) D.zkusZnovu(); }, 20_000);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (e) => {
    const url = new URL(e.data?.url ?? '/', location.origin);
    D.obnovVse();
    otevriAdresu(url.hash);
  });
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
obnovPush().catch(() => {}).then(D.synchronizuj);
navigator.storage?.persist?.().catch(() => {});
