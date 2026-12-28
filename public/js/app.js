import * as D from './data.js';
import { dialog, h, hlaska, ikona } from './dom.js';
import { doSkupin } from './sekce.js';
import { navrhni, stejne } from './napoveda.js';
import { prectiPolozku } from './vstup.js';
import { dalsiTermin, rozeberOpakovani } from './cas.js';
import { BARVY, Chyba, DNY, JEDNOTKY, LIMITY, nastalyTermin, OPAKOVANI, plural, popisOpakovani, prectiKod, zobrazKod } from './model.js';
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
  const zalozka = el.querySelector('[aria-current]');
  const vybrana = zalozka && { left: zalozka.getBoundingClientRect().left, right: (el.querySelector('#b-skupina') ?? zalozka).getBoundingClientRect().right };
  if (vybrana) {
    const { left, right } = el.getBoundingClientRect();
    if (vybrana.right > right) el.scrollLeft += vybrana.right - right + 16;
    if (vybrana.left < left) el.scrollLeft += vybrana.left - left - 16;
  }
  if (zamereny) el.querySelector(`[data-f="${zamereny}"]`)?.focus();
}

const mnozstviText = (p) => [p.mnozstvi === null ? '' : cislo.format(p.mnozstvi), p.jednotka].filter(Boolean).join(' ');
// Skupiny seznamů a skupiny událostí jsou na sobě nezávislé.
const skupinySeznamu = () => D.skupinyDruhu('seznam');
const skupinyUdalosti = () => D.skupinyDruhu('upozorneni');
const aktivniSkupina = () => skupinySeznamu().find((g) => g.id === stav.nastaveni.skupina) ?? skupinySeznamu()[0];
const seznamySkupiny = (g) => stav.seznamy.filter((s) => s.skupina === g?.id);
function aktivni() {
  const g = aktivniSkupina();
  const seznamy = seznamySkupiny(g);
  return seznamy.find((s) => s.id === g.aktivni) ?? seznamy[0];
}
// Na Událostech jde vybrat jednu skupinu; null znamená všechny.
const vybranaUdalosti = () => skupinyUdalosti().find((g) => g.id === stav.nastaveni.skupinaU) ?? null;
const vybranaSkupina = () => (stav.nastaveni.zalozka === 'seznamy' ? aktivniSkupina() : vybranaUdalosti());
const nazevSkupiny = (g) => D.zobrazeny('skupina', g).nazev;
const barvaSkupiny = (g) => D.zobrazeny('skupina', g).barva;

function potizText(g) {
  if (g.potiz === 'pryc') return 'Sdílená skupina už na serveru není. Zobrazen je poslední známý stav.';
  if (g.potiz === 'sit') return `Bez připojení.${g.nacteno ? ` Poslední načtení: ${kdyText(g.nacteno)}.` : ''}`;
  return '';
}

const oddil = (nazev, trida, radky) => h('section', { class: trida },
  h('h3', {}, nazev), h('ul', { class: 'radky' }, radky));

function pocetText(g, naUdalostech) {
  if (naUdalostech) {
    const n = stav.upozorneni.filter((u) => (!g || u.skupina === g.id) && !D.zobrazeny('upozorneni', u).splneno).length;
    return n ? `${n} ${plural(n, 'událost', 'události', 'událostí')}` : 'bez událostí';
  }
  const polozky = seznamySkupiny(g).flatMap((s) => D.zobrazeny('seznam', s).polozky);
  const zbyva = polozky.filter((p) => !p.splneno).length;
  return zbyva ? `zbývá ${zbyva}` : polozky.length ? 'hotovo' : 'prázdná';
}

function kresliSkupiny() {
  const naUdalostech = stav.nastaveni.zalozka === 'upozorneni';
  const vybrana = vybranaSkupina();
  const videt = naUdalostech ? skupinyUdalosti() : skupinySeznamu();
  $('skupiny').hidden = !naUdalostech && !videt.length;
  $('skupiny').setAttribute('aria-label', naUdalostech ? 'Skupiny událostí' : 'Skupiny seznamů');
  const zalozky = [
    ...(naUdalostech ? [{ id: null, nazev: 'Vše', akt: !vybrana, pocet: pocetText(null, true) }] : []),
    ...videt.map((g) => ({
      id: g.id, nazev: nazevSkupiny(g), barva: barvaSkupiny(g), sdilena: D.jeSdilena(g), akt: g === vybrana, pocet: pocetText(g, naUdalostech),
    })),
  ];
  vymen($('skupiny'), [naUdalostech, zalozky], () => [
    ...zalozky.flatMap((z) => [h('button', { type: 'button', 'data-f': `g${z.id}`, 'data-barva': z.barva, 'aria-current': z.akt && 'true', onclick: () => {
      nastav(naUdalostech ? { skupinaU: z.id } : { skupina: z.id });
      if (z.id) D.obnov(z.id);
    } }, h('span', {}, z.nazev), h('small', {}, z.sdilena && ikona('lide'), z.pocet)),
    z.akt && z.id && h('button', { type: 'button', id: 'b-skupina', 'data-f': 'moznosti', 'aria-label': `Možnosti skupiny ${z.nazev}`, onclick: dialogSkupina }, ikona('tecky'))].filter(Boolean)),
    h('button', { type: 'button', 'data-f': 'nova-skupina', 'aria-label': naUdalostech ? 'Nová skupina událostí' : 'Nová skupina seznamů', onclick: dialogNovaSkupina }, ikona('plus')),
  ]);
}

function kresliSeznamy() {
  const g = aktivniSkupina();
  const s = aktivni();
  for (const id of ['seznam-list', 'ouska']) $(id).hidden = !s;
  $('seznam-uvod').hidden = Boolean(s);
  if (!s) {
    $('seznam-uvod').querySelector('p').textContent = g ? 'Ve skupině zatím není žádný seznam.'
      : 'Seznamy jsou ve skupinách. Skupina se sdílí jako celek.';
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
  $('seznam-stav').textContent = v.polozky.length ? `Hotovo ${splnenych} z ${v.polozky.length}` : '';
  Object.assign($('seznam-postup'), { max: v.polozky.length || 1, value: splnenych, hidden: !v.polozky.length });
  kresliNavrhy();
  vymen($('polozky'), [s.id, v.polozky], () => doSkupin(v.polozky).map(({ sekce, polozky }) => oddil(sekce, null, polozky.map((p) => h('li', { class: p.splneno && 'splneno' },
    h('label', {}, h('input', { type: 'checkbox', checked: p.splneno, 'data-f': `c${p.key}`, 'aria-label': `${p.nazev}: splněno`, onchange: () => prepniPolozku(s.id, p) })),
    h('button', { type: 'button', 'data-f': `b${p.key}`, onclick: () => dialogPolozka(s.id, p) },
      h('span', { class: 'nazev' }, p.nazev), mnozstviText(p) && h('span', { class: 'mnozstvi' }, mnozstviText(p)), p.poznamka && h('small', {}, p.poznamka)))))));
  $('polozky-prazdno').textContent = v.polozky.length ? '' : 'Seznam je prázdný. Přidané položky se samy seřadí podle regálů.';
  $('b-vyprazdnit').textContent = `Vyprázdnit seznam (${splnenych})`;
  $('b-vyprazdnit').hidden = !splnenych;
}

// Návrh přidá přesně to, co je na něm napsané.
function kresliNavrhy() {
  const s = aktivni();
  const z = prectiPolozku($('f-pridat').nazev.value);
  const navrhy = navrhni(z.nazev, stav.historie, s.id, D.zobrazeny('seznam', s).polozky)
    .map((n) => (z.mnozstvi === null ? n : { ...n, mnozstvi: z.mnozstvi, jednotka: z.jednotka }));
  $('navrhy').hidden = !navrhy.length;
  vymen($('navrhy'), [s.id, navrhy], () => navrhy.map((n, i) => h('button', {
    type: 'button', 'data-f': `n${i}`, 'aria-label': `Přidat ${[n.nazev, mnozstviText(n)].filter(Boolean).join(' ')}`,
    onpointerdown: (e) => e.preventDefault(), // klávesnice zůstane, jak byla
    onclick: () => { $('f-pridat').nazev.value = ''; pridejPolozku(n).catch(nahlas); kresliNavrhy(); },
  }, h('span', {}, n.nazev), mnozstviText(n) && h('small', {}, mnozstviText(n)))));
}

// Den, do kterého událost patří. V Dnes a Zítra stačí u řádku samotný čas.
const OBDOBI = ['Čas nastal', 'Dnes', 'Zítra', 'Do týdne', 'Později', 'Splněné'];
function denUdalosti(u) {
  if (u.splneno) return 5;
  if (nastalyTermin(u, Date.now())) return 0;
  const d = new Date();
  const konecDne = (posun) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + posun + 1).getTime();
  return u.kdy < konecDne(0) ? 1 : u.kdy < konecDne(1) ? 2 : u.kdy < konecDne(7) ? 3 : 4;
}

function kresliUpozorneni() {
  const vybrana = vybranaUdalosti();
  const vse = stav.upozorneni.filter((u) => !vybrana || u.skupina === vybrana.id).map((u) => ({ ...D.zobrazeny('upozorneni', u), id: u.id }));
  const termin = (u) => nastalyTermin(u, Date.now()) ?? u.kdy;
  const razeni = (a, b) => termin(a) - termin(b);
  const splnene = vse.filter((u) => u.splneno).sort(razeni);
  const videt = [...vse.filter((u) => !u.splneno).sort(razeni), ...(stav.nastaveni.splneneU ? splnene : [])];
  const podklad = videt.map((u) => {
    const den = denUdalosti(u);
    const g = D.skupinaZaznamu(u);
    const vSkupine = g && nazevSkupiny(g);
    return {
      u, den,
      barva: g && barvaSkupiny(g),
      vSkupine: !vybrana && vSkupine !== u.nazev && vSkupine,
      popis: [
        den === 1 || den === 2 ? hodiny(new Date(u.kdy)) : kdyText(termin(u)),
        u.opakovani !== 'none' && popisOpakovani(u.opakovani),
        !vybrana && vSkupine === u.nazev && D.jeSdilena(g) && 'sdílená',
        g?.potiz === 'sit' && 'bez připojení', g?.potiz === 'pryc' && 'na serveru už není',
        (D.cekaNaOdeslani(u) || (den && !u.splneno && !g?.potiz && stavPushe() === 'zapnuto' && D.cekaNaServer(u))) && 'čeká na odeslání na server',
      ].filter(Boolean).join(' · '),
    };
  });
  vymen($('upozorneni'), podklad, () => OBDOBI.map((nazev, den) => [nazev, den, podklad.filter((x) => x.den === den)])
    .filter(([, , x]) => x.length)
    .map(([nazev, den, x]) => oddil(nazev, den === 0 && 'nastalo', x.map(({ u, popis, barva, vSkupine }) => h('li', { class: u.splneno && 'splneno', 'data-barva': barva },
      h('label', {}, h('input', { type: 'checkbox', checked: u.splneno, 'data-f': `c${u.id}`, 'aria-label': `${u.nazev}: splněno`, onchange: () => prepniUpozorneni(u) })),
      h('button', { type: 'button', 'data-f': `b${u.id}`, onclick: () => dialogUpozorneni(u.id) },
        h('span', { class: 'nazev' }, u.nazev), h('small', {}, popis, vSkupine && ' · ', vSkupine && h('span', { class: 'vskupine' }, vSkupine))))))));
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
  // Celá obrazovka má barvu vybrané skupiny; na Událostech všech skupin základní.
  const g = vybranaSkupina();
  if (g) document.body.dataset.barva = barvaSkupiny(g); else delete document.body.dataset.barva;
  kresliBanner();
  kresliSkupiny();
  if (zalozka === 'seznamy') kresliSeznamy(); else kresliUpozorneni();
}

// --- akce ---
const prepniPolozku = (id, p) => zmen('seznam', id, { op: 'splnit', key: p.key, splneno: !p.splneno });

// Stejný název se na seznamu neopakuje: množství se sečte a škrtnutá položka se nahradí novou.
function pridejPolozku(nova) {
  const { id } = aktivni();
  const stejna = D.zobrazeny('seznam', aktivni()).polozky.filter((p) => stejne(p.nazev, nova.nazev));
  const uprav = (p, { mnozstvi, jednotka }) => zmen('seznam', id, { op: 'upravit', key: p.key, nazev: p.nazev, mnozstvi, jednotka });
  const kusy = (j) => (j === 'ks' ? '' : j);
  const ceka = stejna.find((p) => !p.splneno && (nova.mnozstvi === null || p.mnozstvi === null
    || (kusy(p.jednotka) === kusy(nova.jednotka) && p.mnozstvi + nova.mnozstvi <= LIMITY.mnozstvi)));
  if (ceka && nova.mnozstvi === null) {
    hlaska(`Na seznamu už je: ${[ceka.nazev, mnozstviText(ceka)].filter(Boolean).join(' ')}`);
    return Promise.resolve();
  }
  if (ceka) {
    const celkem = { mnozstvi: (ceka.mnozstvi ?? 0) + nova.mnozstvi, jednotka: ceka.jednotka || nova.jednotka };
    uprav(ceka, celkem);
    hlaska(`${ceka.nazev}: celkem ${mnozstviText(celkem)}`, { text: 'Vrátit', f: () => uprav(ceka, ceka) });
    return Promise.resolve();
  }
  const skrtnute = stejna.filter((p) => p.splneno);
  const poznamka = skrtnute.find((p) => p.poznamka)?.poznamka ?? '';
  return D.zmen('seznam', id, { op: 'pridat', polozka: { key: D.noveId(), poznamka, ...nova, splneno: false } }).then(() => {
    D.zapamatuj(id, nova);
    // Až po přidání, aby při výpadku nezmizela škrtnutá bez náhrady.
    for (const p of skrtnute) zmen('seznam', id, { op: 'smazat', key: p.key });
  });
}

function vyprazdni() {
  const { id } = aktivni();
  const polozky = D.zobrazeny('seznam', aktivni()).polozky.filter((p) => p.splneno);
  // Co přidal někdo jiný, se do nabídky dostane po nákupu.
  for (const p of polozky) if (!stav.historie.some((x) => x.seznam === id && stejne(x.nazev, p.nazev))) D.zapamatuj(id, p);
  zmen('seznam', id, { op: 'vyprazdnit', klice: polozky.map((p) => p.key) });
  hlaska(`Smazáno položek: ${polozky.length}`, { text: 'Vrátit', f: () => zmen('seznam', id, { op: 'vratit', polozky }) });
}

// U opakované události se odškrtne jen nastalý, případně nejbližší termín. Celé opakování
// ukončuje tlačítko ve formuláři.
function prepniUpozorneni(u) {
  if (u.opakovani !== 'none' && !u.splneno) {
    const termin = nastalyTermin(u, Date.now()) ?? u.kdy;
    zmen('upozorneni', u.id, { op: 'vyridit', termin });
    hlaska(`Splněno: ${u.nazev}. Další termín: ${kdyText(dalsiTermin(u, Math.max(termin, Date.now())))}.`,
      { text: 'Vrátit', f: () => zmen('upozorneni', u.id, { op: 'nevyridit', termin }) });
    return;
  }
  zmen('upozorneni', u.id, { op: 'splnit', splneno: !u.splneno });
  if (!u.splneno) hlaska(`Splněno: ${u.nazev}`, { text: 'Vrátit', f: () => zmen('upozorneni', u.id, { op: 'splnit', splneno: false }) });
}

function ukonciOpakovani(u) {
  zmen('upozorneni', u.id, { op: 'splnit', splneno: true });
  hlaska(`Opakování ukončeno: ${u.nazev}`, { text: 'Vrátit', f: () => zmen('upozorneni', u.id, { op: 'splnit', splneno: false }) });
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
    pole('Název', h('input', { name: 'nazev', maxlength: 100, autofocus: true })),
    h('p', { class: 'tlumene' }, kdoUvidi(aktivniSkupina())), h('div', { class: 'tlacitka' }, ulozit('Vytvořit'))));
}

const vyberBarvy = (vybrana) => h('fieldset', { class: 'volby barvy' }, h('legend', {}, 'Barva'),
  BARVY.map((nazev, i) => h('label', { 'data-barva': i }, h('input', { type: 'radio', name: 'barva', value: i, checked: i === vybrana, 'aria-label': nazev }), h('span', {}))));

function dialogNovaSkupina() {
  const druh = stav.nastaveni.zalozka === 'upozorneni' ? 'upozorneni' : 'seznam';
  dialog(druh === 'seznam' ? 'Nová skupina seznamů' : 'Nová skupina událostí', formular((d, tlacitko) => {
    const id = D.pridejSkupinu(d.nazev, druh, Number(d.barva));
    nastav(druh === 'seznam' ? { skupina: id } : { skupinaU: id });
    if (tlacitko?.value === 'sdilet') dialogSdileni(id, true);
  }, pole('Název', h('input', { name: 'nazev', maxlength: 100, autofocus: true })), vyberBarvy(D.volnaBarva(druh)),
  h('div', { class: 'tlacitka' }, ulozit('Vytvořit'), h('button', { type: 'submit', value: 'sdilet' }, 'Vytvořit a sdílet'))));
}

const kdoUvidi = (g) => (g && D.jeSdilena(g) ? `Uvidí všichni ve sdílené skupině „${nazevSkupiny(g)}“.` : 'Nikdo jiný neuvidí.');

// Výběr skupiny s větou, kdo záznam uvidí. Když jsou všechny skupiny sdílené, nabídne
// se i nová nesdílená; její hodnota je prázdná a vznikne až při uložení.
function vyberSkupiny(druh, vybrana, presun = false) {
  const skupiny = D.skupinyDruhu(druh);
  const puvodni = stav.skupiny.find((g) => g.id === vybrana);
  const popis = h('p', { class: 'tlumene', role: 'status' });
  const popisz = (id) => {
    popis.textContent = presun && D.jeSdilena(puvodni) && id !== vybrana ? `Přesun platí pro všechny, kdo mají skupinu „${nazevSkupiny(puvodni)}“.`
      : kdoUvidi(stav.skupiny.find((g) => g.id === id));
  };
  popisz(vybrana);
  return [
    pole('Skupina', h('select', { name: 'skupina', onchange: (e) => popisz(e.target.value) },
      skupiny.map((g) => h('option', { value: g.id, selected: g.id === vybrana }, `${nazevSkupiny(g)}${D.jeSdilena(g) ? ' (sdílená)' : ''}`)),
      skupiny.every(D.jeSdilena) && h('option', { value: '', selected: !vybrana }, 'Osobní (nová, nesdílená)'))),
    popis,
  ];
}
const skupinaNeboNova = (druh, id) => id || D.pridejSkupinu('Osobní', druh);
// „všechny seznamy ve skupině“, u dosud nerozdělené skupiny obojí
const cojeUvnitr = (g) => ({ seznam: 'seznamy', upozorneni: 'události' }[g.druh] ?? 'seznamy a události');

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
      if (v.skupina !== s.skupina) D.vyberSeznam(await D.presun('seznam', id, skupinaNeboNova('seznam', v.skupina)));
    },
    pole('Název', h('input', { name: 'nazev', value: s.nazev, maxlength: 100 })), ...vyberSkupiny('seznam', s.skupina, true),
    h('div', { class: 'tlacitka' }, ulozit())),
    h('div', { class: 'sloupec' },
      h('button', { type: 'button', class: 'nebezpecne', onclick: () => { d.close(); potvrdSmazani('seznam', s); } }, 'Smazat seznam')));
}

function dialogSkupina() {
  const g = vybranaSkupina();
  const { id } = g;
  const nazev = nazevSkupiny(g);
  const barva = barvaSkupiny(g);
  const sdilena = D.jeSdilena(g);
  const d = dialog('Možnosti skupiny',
    formular(async (v) => {
      if (v.nazev !== nazev) await D.zmen('skupina', id, { op: 'prejmenovat', nazev: v.nazev });
      if (Number(v.barva) !== barva) await D.zmen('skupina', id, { op: 'barva', barva: Number(v.barva) });
    },
      pole('Název', h('input', { name: 'nazev', value: nazev, maxlength: 100 })), vyberBarvy(barva), h('div', { class: 'tlacitka' }, ulozit())),
    h('div', { class: 'sloupec' },
      h('button', { type: 'button', onclick: () => { d.close(); dialogSdileni(id); } }, sdilena ? 'Kód a odkaz' : 'Sdílet skupinu'),
      h('button', { type: 'button', class: 'nebezpecne', onclick: () => {
        d.close();
        potvrd(sdilena ? 'Opustit skupinu' : 'Smazat skupinu',
          sdilena ? `„${nazev}“ a všechny ${cojeUvnitr(g)} v ní zmizí z tohoto telefonu. Ostatním zůstanou.` : `„${nazev}“ a všechny ${cojeUvnitr(g)} v ní se smažou. Nepůjde to vrátit.`,
          sdilena ? 'Opustit' : 'Smazat', () => D.odeberSkupinu(id));
      } }, sdilena ? 'Opustit skupinu' : 'Smazat skupinu')));
}

function dialogPolozka(id, p) {
  const mnozstvi = h('input', { name: 'mnozstvi', 'aria-label': 'Množství', inputmode: 'decimal', maxlength: 9, value: p.mnozstvi === null ? '' : String(p.mnozstvi).replace('.', ',') });
  // Krok po stovkách u gramů a mililitrů, jinak po jedné; pod nejmenší krok se pole vyprázdní.
  const krok = (smer) => {
    const o = ['g', 'ml'].includes(mnozstvi.form.jednotka.value) ? 100 : 1;
    let n = 0;
    try { n = prectiMnozstvi(mnozstvi.value) ?? 0; } catch { /* nečitelné se přepíše */ }
    n = Math.min(Math.round((n + smer * o) * 1000) / 1000, LIMITY.mnozstvi);
    mnozstvi.value = n > 0 ? String(n).replace('.', ',') : '';
  };
  dialog('Upravit položku', formular(
    async (v) => {
      await D.zmen('seznam', id, { op: 'upravit', key: p.key, nazev: v.nazev, mnozstvi: prectiMnozstvi(v.mnozstvi), jednotka: v.jednotka, poznamka: v.poznamka.trim() });
      if (v.nazev.trim() !== p.nazev) { D.zapamatuj(id, p, -1); D.zapamatuj(id, { nazev: v.nazev.trim(), mnozstvi: prectiMnozstvi(v.mnozstvi), jednotka: v.jednotka }); }
    },
    pole('Název', h('input', { name: 'nazev', value: p.nazev, maxlength: 100 })),
    h('div', { class: 'dvojice' },
      h('div', { class: 'pole' }, 'Množství', h('div', { class: 'krokovani' },
        h('button', { type: 'button', 'aria-label': 'Snížit množství', onclick: () => krok(-1) }, ikona('minus')), mnozstvi,
        h('button', { type: 'button', 'aria-label': 'Zvýšit množství', onclick: () => krok(1) }, ikona('plus')))),
      h('label', { class: 'pole' }, 'Jednotka', h('select', { name: 'jednotka' }, volbyJednotek(p.jednotka)))),
    pole('Poznámka', h('input', { name: 'poznamka', value: p.poznamka ?? '', maxlength: LIMITY.poznamka, placeholder: 'Např. bez laktózy' })),
    h('div', { class: 'tlacitka' },
      h('button', { type: 'button', class: 'nebezpecne', onclick: (e) => {
        e.currentTarget.closest('dialog').close();
        zmen('seznam', id, { op: 'smazat', key: p.key });
        D.zapamatuj(id, p, -1);
        hlaska(`Smazáno: ${p.nazev}`, { text: 'Vrátit', f: () => { zmen('seznam', id, { op: 'pridat', polozka: p, tise: true }); D.zapamatuj(id, p); } });
      } }, 'Smazat'), ulozit())));
}

function dialogUpozorneni(id) {
  const puvodni = id && stav.upozorneni.find((x) => x.id === id);
  const u = puvodni && D.zobrazeny('upozorneni', puvodni);
  // Nová událost bez vybrané skupiny patří vždy do nesdílené, třeba i nové.
  const vychoziSkupina = u?.skupina ?? (vybranaUdalosti() ?? skupinyUdalosti().find((g) => !D.jeSdilena(g)))?.id;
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

  // Rychlé volby slouží i k odložení události, jejíž čas už nastal. U opakovaných by
  // posunuly celé opakování, proto tam nejsou.
  const rychle = [];
  if (!u || u.opakovani === 'none') {
    const v = (dny, hodina) => { const x = new Date(); x.setDate(x.getDate() + dny); x.setHours(hodina, 0, 0, 0); return x; };
    rychle.push(['Za hodinu', new Date(Date.now() + 3600_000)]);
    if (new Date().getHours() < 17) rychle.push(['Dnes večer', v(0, 18)]);
    rychle.push(['Zítra ráno', v(1, 8)], ['Za týden', v(7, 8)]);
  }
  const d = dialog(u ? 'Upravit událost' : 'Nová událost', formular(
    async () => {
      const v = hodnoty(f);
      const op = { op: 'upravit', nazev: v.nazev, ...termin(v) };
      if (!u) { D.pridejUpozorneni({ ...op, splneno: false }, v.skupina || undefined); return; }
      if (termin(v) || v.nazev !== u.nazev) await D.zmen('upozorneni', id, op);
      await D.presun('upozorneni', id, skupinaNeboNova('upozorneni', v.skupina));
    },
    pole('Název', h('input', { name: 'nazev', value: u?.nazev ?? '', maxlength: 100, autofocus: !u })),
    h('div', { class: 'dvojice' },
      h('label', { class: 'pole' }, 'Datum', h('input', { type: 'date', name: 'datum', value: vychozi.datum })),
      h('label', { class: 'pole' }, 'Čas', h('input', { type: 'time', name: 'cas', value: vychozi.cas }))),
    rychle.length > 0 && h('div', { class: 'rychle', role: 'group', 'aria-label': 'Rychlá volba času' }, rychle.map(([t, x]) => h('button', { type: 'button', onclick: () => {
      f.elements.datum.value = datumPole(x); f.elements.cas.value = casPole(x); prekresliShrnuti(f);
    } }, t))),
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
    ...(skupinyUdalosti().length ? vyberSkupiny('upozorneni', vychoziSkupina, Boolean(u)) : []),
    shrnuti,
    h('div', { class: 'tlacitka' }, ulozit(u ? 'Uložit' : 'Vytvořit'))),
  u && h('div', { class: 'sloupec' },
    u.opakovani !== 'none' && !u.splneno && h('button', { type: 'button', onclick: () => { d.close(); ukonciOpakovani({ ...u, id }); } }, 'Ukončit opakování'),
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
      h('p', { class: 'tlumene' }, `Kdo má kód, může číst i měnit všechny ${cojeUvnitr(z)} ve skupině.`),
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
    h('p', {}, `Vznikne kód a odkaz. Kdo ho dostane, může číst i měnit všechny ${cojeUvnitr(najdi())} ve skupině.`),
    tlacitko);
  if (hned) vytvor(tlacitko);
}

async function pripoj(kod) {
  const { typ, z, nove } = await D.pripoj(kod);
  const g = typ === 'skupina' ? z : D.skupinaZaznamu(z);
  if (typ === 'seznam') D.vyberSeznam(z.id);
  if (typ === 'upozorneni' || g.druh === 'upozorneni') nastav({ zalozka: 'upozorneni', skupinaU: typ === 'skupina' ? g.id : null });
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
  pole.value = '';
  pridejPolozku(prectiPolozku(vstup)).catch((x) => {
    nahlas(x);
    if (!pole.value) pole.value = vstup; // neuložený text se nesmí ztratit
    kresliNavrhy();
  });
  kresliNavrhy();
  pole.focus();
});
$('f-pridat').addEventListener('input', () => { kresliNavrhy(); $('navrhy').scrollLeft = 0; });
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
