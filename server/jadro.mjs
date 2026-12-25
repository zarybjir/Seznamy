// Logika serveru bez vazby na Netlify. Úložiště i odesílání se předávají zvenku,
// aby šla ověřit testem.
import { randomBytes } from 'node:crypto';
import { dalsiTermin } from '../public/js/cas.js';
import { Chyba, LIMITY, klic, novyKod, prectiKod, proved, seznam, text, upozorneni } from '../public/js/model.js';

const MINUTA = 60_000;

const odpoved = (json, status = 200) => new Response(JSON.stringify(json), {
  status,
  headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

// Server posílá požadavky jen známým push službám, ne na libovolnou adresu.
const PUSH_SLUZBY = [
  /^fcm\.googleapis\.com$/, /^jmt17\.google\.com$/, /\.push\.apple\.com$/,
  /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/,
];

function registrace(v) {
  const chyba = () => new Chyba('Neplatná registrace telefonu.');
  if (!v || typeof v.endpoint !== 'string' || v.endpoint.length > 1000) throw chyba();
  let url;
  try { url = new URL(v.endpoint); } catch { throw chyba(); }
  if (url.protocol !== 'https:' || url.port || !PUSH_SLUZBY.some((r) => r.test(url.hostname))) throw chyba();
  const { p256dh, auth } = v.keys ?? {};
  if (typeof p256dh !== 'string' || !/^[\w-]{80,100}=*$/.test(p256dh)) throw chyba();
  if (typeof auth !== 'string' || !/^[\w-]{16,40}=*$/.test(auth)) throw chyba();
  return { endpoint: v.endpoint, keys: { p256dh, auth } };
}

function platnyKod(v) {
  const k = prectiKod(v);
  if (!k) throw new Chyba('Neplatný kód.');
  return k;
}

const OZNAMENI_ODSTUP = 10 * MINUTA;
const klicTerminu = (kdy, kod) => `${String(kdy).padStart(15, '0')}_${kod}`;
const ceka = (u) => !u.splneno && u.odeslano !== u.kdy;

// Opakování po výpadku push služby: 1, 2, 4… minut, nejdéle hodina, celkem den.
const ZNOVU_NEJDELE = 24 * 60 * MINUTA;
const odstup = (pokus) => Math.min(2 ** pokus, 60) * MINUTA;

/**
 * @param sdilene, push, terminy  úložiště s rozhraním Netlify Blobs
 * @param posli   async (registrace, {titul, text, url, tag}) → HTTP status push služby
 * @param verejnyKlic  veřejný VAPID klíč, nebo null
 */
export function vytvorServer({ sdilene, push, terminy, posli, verejnyKlic = null, ted = Date.now }) {
  // Read-modify-write s kontrolou, že záznam mezitím nikdo nepřepsal.
  // `zmena` vrací nový obsah, nebo undefined, když se nemá zapisovat.
  async function zmen(store, kod, zmena) {
    for (let pokus = 0; pokus < 6; pokus++) {
      if (pokus) await new Promise((r) => setTimeout(r, 30 * pokus + Math.random() * 50));
      const puvodni = await store.getWithMetadata(kod, { type: 'json' });
      const nove = await zmena(puvodni?.data ?? null);
      if (nove === undefined) return puvodni?.data ?? null;
      const { modified } = await store.setJSON(kod, nove, puvodni ? { onlyIfMatch: puvodni.etag } : { onlyIfNew: true });
      if (modified) return nove;
    }
    throw new Chyba('Záznam se právě mění jinde. Pokus lze zopakovat.', 409);
  }

  async function nacti(kod) {
    const z = await sdilene.get(kod, { type: 'json' });
    if (!z) throw new Chyba('Pod tímto kódem nic není.', 404);
    return z;
  }

  // Nový termín se do rejstříku zapisuje dřív než data a starý se maže až po nich.
  // Přerušený zápis tak nechá nanejvýš přebytečný záznam, který tik uklidí.
  async function zmenZaznam(kod, zmena, priZmene) {
    let stary = null;
    const novy = await zmen(sdilene, kod, async (z) => {
      if (!z) throw new Chyba('Pod tímto kódem nic není.', 404);
      const data = zmena(z);
      if (data === undefined) return undefined;
      const oznameno = priZmene?.(z, data);
      stary = z;
      if (z.typ === 'upozorneni' && ceka(data)) await terminy.set(klicTerminu(data.kdy, kod), '1');
      return oznameno ? { ...z, data, oznameno } : { ...z, data };
    });
    if (stary?.typ === 'upozorneni' && (!ceka(novy.data) || novy.data.kdy !== stary.data.kdy)) {
      await terminy.delete(klicTerminu(stary.data.kdy, kod));
    }
    return novy;
  }

  async function telefony(kod) {
    return (await push.get(kod, { type: 'json' })) ?? [];
  }

  // Vrátí počet doručených a id telefonů, u kterých má smysl zkusit to znovu.
  async function posliNa(kod, cile, zprava, pokusu = 2) {
    const mrtve = [];
    const docasne = [];
    let doruceno = 0;
    await Promise.all(cile.map(async (t) => {
      for (let pokus = 0; pokus < pokusu; pokus++) {
        if (pokus) await new Promise((r) => setTimeout(r, 400));
        let status = 0;
        try { status = await posli(t.sub, zprava); } catch (e) { console.error('push', e.message); }
        if (status >= 200 && status < 300) { doruceno++; return; }
        if (status === 404 || status === 410) { mrtve.push(t.sub.endpoint); return; }
        if (status) console.error('push služba vrátila', status);
        // 401 a 403 znamenají špatné VAPID klíče, tedy chybu, která jde napravit.
        if (status >= 400 && status < 500 && ![401, 403, 429].includes(status)) return;
      }
      docasne.push(t.id);
    }));
    if (mrtve.length) {
      await zmen(push, kod, (tel) => tel?.filter((t) => !mrtve.includes(t.sub.endpoint)));
    }
    return { doruceno, docasne };
  }

  async function pridejTelefon(kod, zaznam) {
    await zmen(push, kod, (tel) => {
      const ostatni = (tel ?? []).filter((t) => t.id !== zaznam.id && t.sub.endpoint !== zaznam.sub.endpoint);
      if (ostatni.length >= LIMITY.telefonu) throw new Chyba(`Nejvýš ${LIMITY.telefonu} telefonů na jeden kód.`);
      return [...ostatni, zaznam];
    });
  }
  const telefon = (v) => ({ id: klic(v?.zarizeni), jmeno: text(v?.jmeno, 40, 'Název telefonu'), sub: registrace(v?.sub) });

  // --- cesty API ---
  // Kopie nesdíleného upozornění: kód volí telefon, takže opakovaný požadavek jen
  // aktualizuje tentýž záznam. Telefon se zapisuje první, aby upozornění nikdy
  // nečekalo na serveru bez příjemce.
  async function ulozKopii(telo) {
    const kod = platnyKod(telo.kod);
    if (telo.typ !== 'upozorneni') throw new Chyba('Neplatný typ.');
    const data = upozorneni(telo.data, ted());
    await pridejTelefon(kod, telefon(telo.telefon));
    if (ceka(data)) await terminy.set(klicTerminu(data.kdy, kod), '1');
    const { modified } = await sdilene.setJSON(kod, { typ: 'upozorneni', data }, { onlyIfNew: true });
    if (modified) return { kod, typ: 'upozorneni', data };
    const { nazev, zacatek, opakovani, pasmo, splneno } = data;
    const z = await zmenZaznam(kod, (x) => proved(x.typ, x.data, { op: 'upravit', nazev, zacatek, opakovani, pasmo, splneno }, ted()));
    return { kod, ...z };
  }

  async function vytvor(telo) {
    if (telo.kod !== undefined) return ulozKopii(telo);
    const { typ } = telo;
    if (typ !== 'seznam' && typ !== 'upozorneni') throw new Chyba('Neplatný typ.');
    const data = typ === 'seznam' ? seznam(telo.data, ted()) : upozorneni(telo.data, ted());
    for (;;) {
      const kod = novyKod(randomBytes(12));
      if (typ === 'upozorneni' && ceka(data)) await terminy.set(klicTerminu(data.kdy, kod), '1');
      const { modified } = await sdilene.setJSON(kod, { typ, data }, { onlyIfNew: true });
      if (modified) return { kod, typ, data };
    }
  }

  async function cti(kod) {
    const [{ typ, data }, tel] = await Promise.all([nacti(kod), telefony(kod)]);
    return { typ, data, telefony: tel.map(({ id, jmeno }) => ({ id, jmeno })) };
  }

  async function smaz(kod) {
    const z = await sdilene.get(kod, { type: 'json' });
    await Promise.all([
      sdilene.delete(kod), push.delete(kod),
      z?.typ === 'upozorneni' && terminy.delete(klicTerminu(z.data.kdy, kod)),
    ]);
    return { ok: true };
  }

  function kody(v) {
    if (!Array.isArray(v) || v.length > LIMITY.kodu) throw new Chyba('Neplatné kódy.');
    return [...new Set(v.map(platnyKod))];
  }

  async function prihlas(telo) {
    const zaznam = telefon(telo);
    const vysledky = await Promise.all(kody(telo.kody).map(async (kod) => {
      if (!(await sdilene.get(kod, { type: 'json' }))) return false;
      await pridejTelefon(kod, zaznam);
      return true;
    }));
    return { prihlaseno: vysledky.filter(Boolean).length };
  }

  async function odhlas(telo) {
    const id = klic(telo.zarizeni);
    await Promise.all(kody(telo.kody).map((kod) => zmen(push, kod, (tel) => (
      tel?.some((t) => t.id === id) ? tel.filter((t) => t.id !== id) : undefined
    ))));
    return { ok: true };
  }

  // Pošle nově sdílenou věc telefonu, se kterým už odesílatel něco sdílí (`pres`).
  async function posliTelefonu(telo) {
    const kod = platnyKod(telo.kod);
    const pres = platnyKod(telo.pres);
    const od = text(telo.od, 40, 'Název telefonu');
    const [z, tel] = await Promise.all([nacti(kod), telefony(pres)]);
    const cil = tel.find((t) => t.id === telo.komu);
    if (!cil) throw new Chyba('Telefon nemá zapnuté notifikace.', 404);
    const { doruceno } = await posliNa(pres, [cil], {
      titul: z.typ === 'seznam' ? 'Sdílený seznam' : 'Sdílená událost',
      text: `${z.data.nazev} (od: ${od})`, url: `/#kod=${kod}`, tag: kod,
    });
    if (!doruceno) throw new Chyba('Notifikaci se nepodařilo doručit.', 502);
    return { ok: true };
  }

  // „1,5 l Mléko, Chléb a další (3)“
  function vyjmenuj(polozky) {
    const nazvy = polozky.slice(-10).map((p) => [
      p.mnozstvi === null ? '' : String(p.mnozstvi).replace('.', ','), p.jednotka, p.nazev,
    ].filter(Boolean).join(' '));
    const dalsi = polozky.length - nazvy.length;
    return `${nazvy.join(', ')}${dalsi ? ` a další (${dalsi})` : ''}`;
  }

  // Změna sdíleného záznamu. O každé přidané položce se dozvědí ostatní telefony.
  // Položky od téhož telefonu z posledních 10 minut se skládají do jedné zprávy:
  // nová nahradí předchozí a zvuk má jen první z nich.
  async function zmenSdilene(kod, op) {
    let davka = null;
    const { typ, data } = await zmenZaznam(kod, (z) => proved(z.typ, z.data, op, ted()), (z, nova) => {
      davka = null; // funkce může při souběhu proběhnout víckrát
      const od = op.od?.id;
      if (op.op !== 'pridat' || op.tise || typeof od !== 'string' || !/^[a-z0-9]{8,40}$/.test(od)) return undefined;
      if (nova.polozky.length === z.data.polozky.length) return undefined; // opakovaný požadavek
      // oznameno: { telefon: [[klíč položky, čas přidání]] }
      const oznameno = Object.fromEntries(Object.entries(z.oznameno ?? {})
        .map(([id, p]) => [id, Array.isArray(p) ? p.filter(([, t]) => t > ted() - OZNAMENI_ODSTUP) : []])
        .filter(([, p]) => p.length));
      davka = [...(oznameno[od] ?? []), [nova.polozky.at(-1).key, ted()]].slice(-50);
      return { ...oznameno, [od]: davka };
    });
    if (davka) {
      // Změna už je uložená, takže neúspěšná notifikace nesmí vrátit chybu.
      try {
        const cile = (await telefony(kod)).filter((t) => t.id !== op.od.id);
        const klice = new Set(davka.map(([k]) => k));
        const pridane = data.polozky.filter((p) => klice.has(p.key) && !p.splneno);
        await posliNa(kod, cile, {
          titul: data.nazev, text: `Přibylo: ${vyjmenuj(pridane)} (${text(op.od.jmeno, 40, 'Název telefonu')})`,
          url: `/#kod=${kod}`, tag: kod, tise: davka.length > 1,
        }, 1);
      } catch (e) { console.error('oznámení položky', e.message); }
    }
    return { typ, data };
  }

  async function posliTermin(kod, cile, nazev, kdy, pokus) {
    const { doruceno, docasne } = await posliNa(kod, cile, {
      titul: nazev, text: 'Nastal čas události.', url: '/#upozorneni', tag: kod,
    });
    const priste = ted() + odstup(pokus);
    if (docasne.length && priste < kdy + ZNOVU_NEJDELE) {
      await terminy.setJSON(`${klicTerminu(priste, kod)}_${kdy}`, { cile: docasne, nazev, kdy, pokus: pokus + 1 });
    }
    return doruceno;
  }

  // Druhý a další pokus po výpadku push služby, jen pro telefony, kam zpráva nedošla.
  async function dorucZnovu(klicT) {
    const kod = klicT.split('_')[1];
    const z = await terminy.getWithMetadata(klicT, { type: 'json' });
    if (!z || z.data.zabrano > ted() - 5 * MINUTA) return 0;
    const { modified } = await terminy.setJSON(klicT, { ...z.data, zabrano: ted() }, { onlyIfMatch: z.etag });
    if (!modified) return 0; // pokus právě dělá jiný tik
    const u = await sdilene.get(kod, { type: 'json' });
    const { cile, nazev, kdy, pokus } = z.data;
    let doruceno = 0;
    if (u && !u.data.splneno) {
      doruceno = await posliTermin(kod, (await telefony(kod)).filter((t) => cile.includes(t.id)), nazev, kdy, pokus);
    }
    await terminy.delete(klicT);
    return doruceno;
  }

  async function dorucTermin(klicT) {
    const [cislo, kod, opakovane] = klicT.split('_');
    if (opakovane) return dorucZnovu(klicT);
    const kdy = Number(cislo);
    let odeslat = null;
    try {
      // Nejdřív se termín označí za odeslaný, teprve potom se posílá. Když běží dva
      // tiky zároveň, zápis projde jen jednomu a notifikace nepřijde dvakrát.
      await zmenZaznam(kod, (z) => {
        odeslat = null;
        if (z.typ !== 'upozorneni' || z.data.kdy !== kdy || !ceka(z.data)) return undefined;
        const u = { ...z.data, odeslano: kdy };
        if (u.opakovani !== 'none') u.kdy = dalsiTermin(u, ted());
        odeslat = u;
        return u;
      });
    } catch (e) {
      if (e.status !== 404) throw e;
    }
    if (!odeslat) {
      // Záznam v rejstříku bez odpovídajících dat: buď zbytek po přerušeném zápisu,
      // nebo zápis, který právě probíhá. Uklízí se proto až s odstupem.
      if (kdy <= ted() - 10 * MINUTA) await terminy.delete(klicT);
      return 0;
    }
    return posliTermin(kod, await telefony(kod), odeslat.nazev, kdy, 0);
  }

  async function tik() {
    const { blobs } = await terminy.list();
    const splatne = blobs.map((b) => b.key).filter((k) => Number(k.split('_')[0]) <= ted());
    const vysledky = await Promise.allSettled(splatne.map(dorucTermin));
    for (const v of vysledky) if (v.status === 'rejected') console.error('tik', v.reason);
    return {
      splatnych: splatne.length,
      doruceno: vysledky.reduce((n, v) => n + (v.value ?? 0), 0),
      chyb: vysledky.filter((v) => v.status === 'rejected').length,
    };
  }

  async function telo(req) {
    if (Number(req.headers.get('content-length')) > LIMITY.telo) throw new Chyba('Požadavek je příliš velký.', 413);
    const t = await req.text();
    if (t.length > LIMITY.telo) throw new Chyba('Požadavek je příliš velký.', 413);
    let v;
    try { v = JSON.parse(t); } catch { throw new Chyba('Neplatný požadavek.'); }
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Chyba('Neplatný požadavek.');
    return v;
  }

  async function smeruj(req) {
    const casti = new URL(req.url).pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
    const cesta = `${req.method} ${casti[0] ?? ''}`;
    if (casti.length === 1) {
      switch (cesta) {
        case 'GET klic': return { klic: verejnyKlic };
        case 'GET tik': case 'POST tik': return tik();
        case 'POST sdilene': return vytvor(await telo(req));
        case 'POST push': return prihlas(await telo(req));
        case 'POST odhlasit': return odhlas(await telo(req));
        case 'POST poslat': return posliTelefonu(await telo(req));
      }
    }
    if (casti.length === 2 && casti[0] === 'sdilene') {
      const kod = platnyKod(casti[1]);
      switch (req.method) {
        case 'GET': return cti(kod);
        case 'POST': {
          const op = await telo(req);
          return zmenSdilene(kod, op);
        }
        case 'DELETE': return smaz(kod);
      }
    }
    throw new Chyba('Neznámá adresa.', 404);
  }

  async function obsluz(req) {
    try {
      return odpoved(await smeruj(req));
    } catch (e) {
      if (e instanceof Chyba) return odpoved({ chyba: e.message }, e.status);
      console.error(e);
      return odpoved({ chyba: 'Chyba serveru.' }, 500);
    }
  }

  return { obsluz, tik };
}
