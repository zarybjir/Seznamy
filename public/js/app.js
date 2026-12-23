import * as D from './data.js';
import { dialog, h, hlaska, ikona } from './dom.js';
import { Chyba, JEDNOTKY, LIMITY, OPAKOVANI, prectiKod, zobrazKod } from './model.js';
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
  el.replaceChildren(...vytvor());
  if (zamereny) el.querySelector(`[data-f="${zamereny}"]`)?.focus();
}

const mnozstviText = (p) => [p.mnozstvi === null ? '' : cislo.format(p.mnozstvi), p.jednotka].filter(Boolean).join(' ');
const aktivni = () => stav.seznamy.find((s) => s.id === stav.nastaveni.aktivni) ?? stav.seznamy[0];

function potizText(z) {
  if (z.potiz === 'pryc') return 'Sdílený seznam už na serveru není. Zobrazen je poslední známý stav.';
  if (z.potiz === 'sit') return `Bez připojení. Poslední načtení: ${kdyText(z.nacteno)}.`;
  return '';
}

function kresliSeznamy() {
  const s = aktivni();
  $('seznam-list').hidden = !s;
  $('l-splnene-s').hidden = !s;
  $('seznam-uvod').hidden = Boolean(s);
  $('ouska').hidden = !s;
  if (!s) return;

  const ouska = stav.seznamy.map((x) => {
    const v = D.zobrazeny('seznam', x);
    return { id: x.id, nazev: v.nazev, zbyva: v.polozky.filter((p) => !p.splneno).length, sdileny: Boolean(x.sdilenyKod), akt: x === s };
  });
  vymen($('ouska'), ouska, () => [
    ...ouska.map((o) => h('button', { type: 'button', 'data-f': o.id, 'aria-current': o.akt && 'true', onclick: () => { nastav({ aktivni: o.id }); D.obnov('seznam', o.id); } },
      o.sdileny && ikona('lide'), h('span', {}, o.nazev), h('span', { class: 'pocet', 'aria-label': `zbývá ${o.zbyva}` }, String(o.zbyva)))),
    h('button', { type: 'button', 'data-f': 'novy', 'aria-label': 'Nový seznam', onclick: dialogNovySeznam }, ikona('plus')),
  ]);

  const v = D.zobrazeny('seznam', s);
  $('seznam-nazev').textContent = v.nazev;
  $('seznam-potiz').textContent = potizText(s);
  $('seznam-potiz').hidden = !s.potiz;

  const splnene = v.polozky.filter((p) => p.splneno);
  const videt = [...v.polozky.filter((p) => !p.splneno), ...(stav.nastaveni.splneneS ? splnene : [])];
  vymen($('polozky'), [s.id, videt], () => videt.map((p) => h('li', { class: p.splneno && 'splneno' },
    h('label', {}, h('input', { type: 'checkbox', checked: p.splneno, 'data-f': `c${p.key}`, 'aria-label': `${p.nazev}: splněno`, onchange: () => prepniPolozku(s.id, p) })),
    h('button', { type: 'button', 'data-f': `b${p.key}`, onclick: () => dialogPolozka(s.id, p) },
      h('span', { class: 'nazev' }, p.nazev), mnozstviText(p) && h('span', { class: 'mnozstvi' }, mnozstviText(p))))));
  $('polozky-prazdno').textContent = videt.length ? '' : splnene.length ? 'Všechny položky jsou splněné.' : 'Seznam je prázdný.';
  prepinac('s', stav.nastaveni.splneneS, splnene.length);
}

function prepinac(k, zapnuto, pocet) {
  $(`splnene-${k}`).checked = zapnuto;
  $(`l-splnene-${k}`).lastElementChild.textContent = `Zobrazit splněné (${pocet})`;
}

function kresliUpozorneni() {
  const vse = stav.upozorneni.map((u) => ({ ...D.zobrazeny('upozorneni', u), id: u.id }));
  const razeni = (a, b) => a.kdy - b.kdy;
  const splnene = vse.filter((u) => u.splneno).sort(razeni);
  const videt = [...vse.filter((u) => !u.splneno).sort(razeni), ...(stav.nastaveni.splneneU ? splnene : [])];
  const podklad = videt.map((u) => {
    const nastal = !u.splneno && u.kdy <= Date.now();
    return {
      u, nastal,
      popis: [
        nastal && 'čas nastal', kdyText(u.kdy), u.opakovani !== 'none' && OPAKOVANI[u.opakovani].toLowerCase(), u.sdilenyKod && 'sdílené',
        u.potiz === 'sit' && 'bez připojení', u.potiz === 'pryc' && 'na serveru už není',
        !nastal && !u.splneno && !u.potiz && stavPushe() === 'zapnuto' && D.cekaNaServer(u) && 'čeká na odeslání na server',
      ].filter(Boolean).join(' · '),
    };
  });
  vymen($('upozorneni'), podklad, () => podklad.map(({ u, nastal, popis }) => h('li', { class: u.splneno && 'splneno' },
    h('label', {}, h('input', { type: 'checkbox', checked: u.splneno, 'data-f': `c${u.id}`, 'aria-label': `${u.nazev}: ${u.opakovani === 'none' ? 'splněno' : 'ukončit opakování'}`, onchange: () => prepniUpozorneni(u) })),
    h('button', { type: 'button', 'data-f': `b${u.id}`, onclick: () => dialogUpozorneni(u.id) },
      h('span', { class: 'nazev' }, u.nazev), h('small', { class: nastal && 'nastal' }, popis)))));
  $('upozorneni-prazdno').textContent = videt.length ? '' : splnene.length ? 'Všechna upozornění jsou splněná.' : 'Žádné upozornění není nastavené.';
  prepinac('u', stav.nastaveni.splneneU, splnene.length);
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
  const sdili = stav.seznamy.some((s) => s.sdilenyKod);
  const ukaz = p !== 'zapnuto' && (naUpozornenich || (sdili && !stav.nastaveni.skrytBanner));
  vymen($('banner'), [ukaz, p, naUpozornenich], () => (ukaz ? [h('div', { class: 'banner' }, h('p', {}, PUSH_TEXT[p]),
    (p === 'lze' || !naUpozornenich) && h('div', {}, p === 'lze' && tlacitkoPush(),
      !naUpozornenich && h('button', { type: 'button', onclick: () => nastav({ skrytBanner: true }) }, 'Skrýt')))] : []));
}

function kresli() {
  const { zalozka } = stav.nastaveni;
  $('nadpis').textContent = zalozka === 'seznamy' ? 'Seznamy' : 'Upozornění';
  for (const z of ['seznamy', 'upozorneni']) {
    $(`s-${z}`).hidden = z !== zalozka;
    document.querySelector(`[data-zalozka=${z}]`).setAttribute('aria-current', z === zalozka ? 'page' : 'false');
  }
  kresliBanner();
  if (zalozka === 'seznamy') kresliSeznamy(); else kresliUpozorneni();
}

// --- akce ---
function prepniPolozku(id, p) {
  zmen('seznam', id, { op: 'splnit', key: p.key, splneno: !p.splneno });
  if (!p.splneno) hlaska(`Splněno: ${p.nazev}`, { text: 'Vrátit', f: () => zmen('seznam', id, { op: 'splnit', key: p.key, splneno: false }) });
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
      await odeslat(Object.fromEntries(new FormData(f)));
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
  dialog('Nový seznam', formular((d) => D.pridejSeznam(d.nazev),
    pole('Název', h('input', { name: 'nazev', maxlength: 100, autofocus: true })), h('div', { class: 'tlacitka' }, ulozit('Vytvořit'))));
}

function potvrd(titul, text, tlacitko, f) {
  const d = dialog(titul, h('div', { class: 'sloupec' }, h('p', {}, text), h('div', { class: 'tlacitka' },
    h('button', { type: 'button', onclick: () => d.close() }, 'Zrušit'),
    h('button', { type: 'button', class: 'nebezpecne', onclick: () => { d.close(); f(); } }, tlacitko))));
}

function potvrdOdebrani(typ, z) {
  const co = typ === 'seznam' ? 'seznam' : 'upozornění';
  const sdileny = Boolean(z.sdilenyKod);
  potvrd(`${sdileny ? 'Odebrat' : 'Smazat'} ${co}`,
    sdileny ? `„${z.nazev}“ zmizí z tohoto telefonu. V ostatních telefonech zůstane.` : `„${z.nazev}“ nepůjde obnovit.`,
    sdileny ? 'Odebrat' : 'Smazat', () => D.odeber(typ, z.id));
}

function dialogMoznosti() {
  const s = aktivni();
  const d = dialog('Možnosti seznamu',
    formular((v) => D.zmen('seznam', s.id, { op: 'prejmenovat', nazev: v.nazev }),
      pole('Název', h('input', { name: 'nazev', value: D.zobrazeny('seznam', s).nazev, maxlength: 100 })), h('div', { class: 'tlacitka' }, ulozit('Uložit název'))),
    h('div', { class: 'sloupec' },
      h('button', { type: 'button', onclick: () => { d.close(); dialogSdileni('seznam', s.id); } }, s.sdilenyKod ? 'Kód a odkaz' : 'Sdílet seznam'),
      h('button', { type: 'button', class: 'nebezpecne', onclick: () => { d.close(); potvrdOdebrani('seznam', s); } }, s.sdilenyKod ? 'Odebrat z tohoto telefonu' : 'Smazat seznam')));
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
        hlaska(`Smazáno: ${p.nazev}`, { text: 'Vrátit', f: () => zmen('seznam', id, { op: 'pridat', polozka: p }) });
      } }, 'Smazat'), ulozit())));
}

function dialogUpozorneni(id) {
  const puvodni = id && stav.upozorneni.find((x) => x.id === id);
  const u = puvodni && D.zobrazeny('upozorneni', puvodni);
  const d0 = new Date(u ? u.kdy : Math.ceil((Date.now() + 60_000) / 3600_000) * 3600_000);
  const vychozi = { datum: datumPole(d0), cas: casPole(d0), opakovani: u?.opakovani ?? 'none' };

  const d = dialog(u ? 'Upravit upozornění' : 'Nové upozornění', formular(
    async (v) => {
      const op = { op: 'upravit', nazev: v.nazev };
      // Beze změny času se posílá jen název; jinak by úprava názvu posunula opakování.
      const casBeze = u && v.datum === vychozi.datum && v.cas === vychozi.cas && v.opakovani === vychozi.opakovani;
      if (!casBeze) {
        // Při změně samotného času zůstává původní první den. Měsíční upozornění na 31.
        // totiž v únoru ukazuje 28., ale dál se má počítat od 31.
        const jenCas = u && u.opakovani !== 'none' && v.datum === vychozi.datum && v.opakovani === vychozi.opakovani;
        const zacatek = new Date(`${jenCas ? datumPole(new Date(u.zacatek)) : v.datum}T${v.cas}`).getTime();
        if (!v.datum || !v.cas || Number.isNaN(zacatek)) throw new Chyba('Chybí datum nebo čas.');
        if (!jenCas && zacatek <= Date.now()) throw new Chyba('Zadaný čas už uplynul.');
        Object.assign(op, { zacatek, opakovani: v.opakovani, pasmo });
      }
      if (u) await D.zmen('upozorneni', id, op);
      else D.pridejUpozorneni({ ...op, splneno: false });
    },
    pole('Název', h('input', { name: 'nazev', value: u?.nazev ?? '', maxlength: 100, autofocus: !u })),
    h('div', { class: 'dvojice' },
      h('label', { class: 'pole' }, 'Datum', h('input', { type: 'date', name: 'datum', value: vychozi.datum })),
      h('label', { class: 'pole' }, 'Čas', h('input', { type: 'time', name: 'cas', value: vychozi.cas }))),
    pole('Opakování', h('select', { name: 'opakovani' }, Object.entries(OPAKOVANI).map(([k, t]) => h('option', { value: k, selected: k === vychozi.opakovani }, t)))),
    h('div', { class: 'tlacitka' }, ulozit(u ? 'Uložit' : 'Vytvořit'))),
  u && h('div', { class: 'sloupec' },
    (u.sdilenyKod || u.kdy > Date.now()) && h('button', { type: 'button', onclick: () => { d.close(); dialogSdileni('upozorneni', id); } }, u.sdilenyKod ? 'Kód a odkaz' : 'Sdílet upozornění'),
    h('button', { type: 'button', class: 'nebezpecne', onclick: () => { d.close(); potvrdOdebrani('upozorneni', u); } }, u.sdilenyKod ? 'Odebrat z tohoto telefonu' : 'Smazat upozornění')));
}

async function kopiruj(text, co) {
  try { await navigator.clipboard.writeText(text); hlaska(`${co} je ve schránce.`); } catch { hlaska('Kopírování se nepodařilo. Kód lze označit a zkopírovat ručně.'); }
}

function dialogSdileni(typ, id) {
  const najdi = () => (typ === 'seznam' ? stav.seznamy : stav.upozorneni).find((x) => x.id === id);
  const obsah = h('div', { class: 'sloupec' });
  dialog(typ === 'seznam' ? 'Sdílet seznam' : 'Sdílet upozornění', obsah);

  const ukazKod = () => {
    const z = najdi();
    if (!z?.sdilenyKod) return;
    const odkaz = `${location.origin}/#kod=${z.sdilenyKod}`;
    const telefony = D.znameTelefony(z);
    obsah.replaceChildren(
      h('p', { class: 'kod' }, zobrazKod(z.sdilenyKod)),
      h('p', { class: 'tlumene' }, `Kdo má kód, může ${typ === 'seznam' ? 'seznam' : 'upozornění'} číst i měnit.`),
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

  obsah.append(
    h('p', {}, 'Vznikne kód a odkaz. Kdo ho dostane, může obsah číst i měnit.'),
    h('button', { type: 'button', class: 'hlavni', onclick: async (e) => {
      const b = e.currentTarget;
      b.disabled = true;
      try { await D.sdilej(typ, id); ukazKod(); } catch (x) { b.disabled = false; nahlas(x); }
    } }, 'Vytvořit kód'));
}

async function pripoj(kod) {
  const { typ, z, nove } = await D.pripoj(kod);
  nastav(typ === 'seznam' ? { zalozka: 'seznamy', aktivni: z.id } : { zalozka: 'upozorneni' });
  if (iosVProhlizeci()) {
    // Aplikace na ploše iPhonu má vlastní úložiště a odkazy se otevírají v Safari.
    dialog('Připojeno v prohlížeči', h('div', { class: 'sloupec' },
      h('p', {}, 'Aplikace na ploše má data oddělená od prohlížeče. Připojení v ní: tlačítko Připojit kódem a vložit tento kód.'),
      h('p', { class: 'kod' }, zobrazKod(kod)),
      h('button', { type: 'button', class: 'hlavni', onclick: () => kopiruj(zobrazKod(kod), 'Kód') }, 'Kopírovat kód')));
  } else {
    hlaska(nove ? `Připojeno: ${z.nazev}` : `Už je připojeno: ${z.nazev}`);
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
$('f-pridat').jednotka.append(...volbyJednotek());
$('f-pridat').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.currentTarget;
  try {
    const polozka = { key: D.noveId(), nazev: f.nazev.value, mnozstvi: prectiMnozstvi(f.mnozstvi.value), jednotka: f.jednotka.value, splneno: false };
    D.zmen('seznam', aktivni().id, { op: 'pridat', polozka }).catch((x) => {
      nahlas(x);
      if (!f.nazev.value) f.nazev.value = polozka.nazev; // neuložený text se nesmí ztratit
    });
    f.reset();
    f.nazev.focus();
  } catch (x) { nahlas(x); }
});
$('b-pripojit').onclick = dialogPripojit;
$('b-prvni-kod').onclick = dialogPripojit;
$('b-prvni').onclick = dialogNovySeznam;
$('b-nastaveni').onclick = dialogNastaveni;
$('b-moznosti').onclick = dialogMoznosti;
$('b-nove-upozorneni').onclick = () => dialogUpozorneni();
$('splnene-s').onchange = (e) => nastav({ splneneS: e.target.checked });
$('splnene-u').onchange = (e) => nastav({ splneneU: e.target.checked });
for (const b of document.querySelectorAll('[data-zalozka]')) {
  b.onclick = () => { nastav({ zalozka: b.dataset.zalozka }); scrollTo(0, 0); obnovVidene(); };
}

// Sdílená data se obnovují jen u toho, co je právě na obrazovce.
function obnovVidene() {
  if (document.hidden) return;
  if (stav.nastaveni.zalozka === 'seznamy') { if (aktivni()) D.obnov('seznam', aktivni().id); }
  else for (const u of stav.upozorneni) D.obnov('upozorneni', u.id);
}

function otevriAdresu(hash) {
  const kod = /[#&]kod=/.test(hash) && prectiKod(hash);
  if (kod) pripoj(kod).catch(nahlas);
  else if (/[#&]kod=/.test(hash)) hlaska('Odkaz obsahuje neplatný kód.');
  else if (hash.includes('upozorneni')) nastav({ zalozka: 'upozorneni' });
  if (location.hash) history.replaceState(null, '', '/');
}

D.priZmene(kresli);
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
