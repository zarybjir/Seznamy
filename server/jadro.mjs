// Logika serveru bez vazby na hosting. Úložiště i odesílání se předávají zvenku,
// aby šla ověřit testem.
import { randomBytes } from 'node:crypto';
import { dalsiTermin } from '../public/js/cas.js';
import { Chyba, LIMITY, klic, novyKod, prectiKod, prevezmiKdy, proved, seznam, skupina, text, upozorneni } from '../public/js/model.js';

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
 * @param sdilene, push, terminy  úložiště s rozhraním jako v uloziste.mjs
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
  // Seznamy a události ve skupině vlastní registrace nemají, patří jim telefony skupiny.
  const klicTelefonu = (kod, z) => z?.skupina ?? kod;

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
  // Termín, který už telefon dostal z předchozího záznamu téže události, se znovu neoznamuje.
  function prevezmiOdeslano(data, odeslano) {
    if (!Number.isSafeInteger(odeslano) || data.kdy > odeslano) return;
    data.odeslano = odeslano;
    if (data.opakovani !== 'none') data.kdy = dalsiTermin(data, odeslano);
  }

  // Kopie nesdíleného upozornění: kód volí telefon, takže opakovaný požadavek jen
  // aktualizuje tentýž záznam. Telefon se zapisuje první, aby upozornění nikdy
  // nečekalo na serveru bez příjemce.
  async function ulozKopii(telo) {
    const kod = platnyKod(telo.kod);
    if (telo.typ !== 'upozorneni') throw new Chyba('Neplatný typ.');
    const data = upozorneni(telo.data, ted());
    prevezmiOdeslano(data, telo.data.odeslano);
    prevezmiKdy(data, telo.data.kdy, ted());
    await pridejTelefon(kod, telefon(telo.telefon));
    if (ceka(data)) await terminy.set(klicTerminu(data.kdy, kod), '1');
    const { modified } = await sdilene.setJSON(kod, { typ: 'upozorneni', data }, { onlyIfNew: true });
    if (modified) return { kod, typ: 'upozorneni', data };
    const { nazev, zacatek, opakovani, pasmo, splneno } = data;
    const z = await zmenZaznam(kod, (x) => {
      const d = proved(x.typ, x.data, { op: 'upravit', nazev, zacatek, opakovani, pasmo, splneno }, ted());
      // Termín, který právě nastal a ještě neodešel, smí přeskočit jen odškrtnutí.
      if (d.kdy > ted() || telo.data.nevyrizeno === null) prevezmiKdy(d, telo.data.kdy, ted());
      return d;
    });
    return { kod, ...z };
  }

  const OVERENI = { seznam, upozorneni, skupina };
  function over(typ, data) {
    if (typeof typ !== 'string' || !Object.hasOwn(OVERENI, typ)) throw new Chyba('Neplatný typ.');
    return OVERENI[typ](data, ted());
  }

  // Změna seznamu členů skupiny. `uprav` vrací nový seznam, nebo undefined beze změny.
  const zmenCleny = (kod, uprav) => zmen(sdilene, kod, (z) => {
    if (z?.typ !== 'skupina') throw new Chyba('Skupina už neexistuje.', 404);
    const cleni = uprav(z.data.cleni, z.data.druh);
    return cleni && { ...z, data: { ...z.data, cleni, zmeneno: Math.max(ted(), z.data.zmeneno + 1) } };
  });

  // Vrátí true, když člen opravdu přibyl.
  async function pridejClena(kodSkupiny, clen) {
    let pridano = false;
    await zmenCleny(kodSkupiny, (cleni, druh) => {
      pridano = false;
      if (cleni.some((c) => c.kod === clen.kod)) return undefined;
      if (druh && druh !== clen.typ) throw new Chyba(`Skupina je určená jen pro ${druh === 'seznam' ? 'seznamy' : 'události'}.`);
      if (cleni.length >= LIMITY.clenu) throw new Chyba(`Skupina má nejvýš ${LIMITY.clenu} seznamů a událostí.`);
      pridano = true;
      return [...cleni, clen];
    });
    return pridano;
  }

  // Záznam už je uložený, takže neúspěšná notifikace nesmí vrátit chybu.
  async function oznamClena(kodSkupiny, kod, { typ, data }, od) {
    if (!od) return;
    try {
      const cile = (await telefony(kodSkupiny)).filter((t) => t.id !== od.id);
      await posliNa(kodSkupiny, cile, {
        titul: (await nacti(kodSkupiny)).data.nazev,
        text: `${typ === 'seznam' ? 'Nový seznam' : 'Nová událost'}: ${data.nazev} (${text(od.jmeno, 40, 'Název telefonu')})`,
        url: `/#kod=${kod}`, tag: kod,
      }, 1);
    } catch (e) { console.error('oznámení ve skupině', e.message); }
  }

  // Přesun mezi sdílenými skupinami: záznam i jeho kód zůstává, mění se jen odkaz na
  // skupinu. Patří tam, kam ukazuje; výčet členů se při přerušení smí opozdit.
  async function presun(telo) {
    const kod = platnyKod(telo.kod);
    const cil = platnyKod(telo.skupina);
    const z = await nacti(kod);
    if (!z.skupina) throw new Chyba('Neplatný přesun.');
    const pridano = await pridejClena(cil, { kod, typ: z.typ });
    let puvodni = null;
    const po = await zmen(sdilene, kod, (x) => {
      if (!x) throw new Chyba('Pod tímto kódem nic není.', 404);
      puvodni = x.skupina;
      return x.skupina === cil ? undefined : { ...x, skupina: cil };
    });
    if (puvodni !== cil) await zmenCleny(puvodni, (cleni) => cleni.filter((c) => c.kod !== kod));
    // Souběžný přesun zpátky mohl skupinu mezitím změnit. Ve výčtu musí být v té,
    // na kterou záznam ukazuje, jinak by zmizel všem.
    const nakonec = await sdilene.get(kod, { type: 'json' });
    if (nakonec) await pridejClena(nakonec.skupina, { kod, typ: z.typ });
    if (pridano) await oznamClena(cil, kod, po, telo.od);
    return { kod, typ: po.typ, data: po.data };
  }

  // Seznam nebo událost ve skupině. Kód volí telefon, takže zopakovaný požadavek
  // nevytvoří druhý záznam.
  async function vytvorVeSkupine(telo) {
    const kod = platnyKod(telo.kod);
    const kodSkupiny = platnyKod(telo.skupina);
    const { typ } = telo;
    if (typ === 'skupina') throw new Chyba('Neplatný typ.');
    const pushKod = telo.pushKod ? platnyKod(telo.pushKod) : null;
    let data = over(typ, telo.data);
    if ((await nacti(kodSkupiny)).typ !== 'skupina') throw new Chyba('Skupina už neexistuje.', 404);
    if (typ === 'upozorneni') {
      const kopie = pushKod && await sdilene.get(pushKod, { type: 'json' });
      prevezmiOdeslano(data, kopie ? kopie.data.odeslano : telo.data.odeslano);
      prevezmiKdy(data, telo.data.kdy, ted());
      if (ceka(data)) await terminy.set(klicTerminu(data.kdy, kod), '1');
    }
    const { modified } = await sdilene.setJSON(kod, { typ, data, skupina: kodSkupiny }, { onlyIfNew: true });
    if (!modified) {
      const z = await nacti(kod);
      if (z.skupina !== kodSkupiny || z.typ !== typ) throw new Chyba('Kód už je obsazený.', 409);
      data = z.data;
    }
    let pridano = false;
    try { pridano = await pridejClena(kodSkupiny, { kod, typ }); } catch (e) {
      if (e instanceof Chyba && e.status !== 409) await sdilene.delete(kod);
      throw e;
    }
    // Kopie se maže hned tady, aby v jeden termín neodešly dvě notifikace.
    if (pushKod && pushKod !== kod && !(await sdilene.get(pushKod, { type: 'json' }))?.skupina) await smaz(pushKod);
    if (pridano) await oznamClena(kodSkupiny, kod, { typ, data }, telo.od);
    return { kod, typ, data };
  }

  // Seznam nebo událost sdílené před zavedením skupin dostanou vlastní skupinu se
  // stejným názvem a stejnými telefony. Ptá se na ni každý telefon zvlášť, a proto ji
  // přiděluje server: první požadavek ji založí, další dostanou tutéž.
  async function prevest(telo) {
    const kod = platnyKod(telo.kod);
    const z = await nacti(kod);
    if (z.typ === 'skupina') return { kod };
    if (z.skupina) return { kod: z.skupina };
    const nova = novyKod(randomBytes(12));
    const data = { ...skupina({ nazev: z.data.nazev, druh: z.typ }, ted()), cleni: [{ kod, typ: z.typ }] };
    await sdilene.setJSON(nova, { typ: 'skupina', data }, { onlyIfNew: true });
    for (const t of await telefony(kod)) await pridejTelefon(nova, t);
    const po = await zmen(sdilene, kod, (x) => {
      if (!x) throw new Chyba('Pod tímto kódem nic není.', 404);
      return x.skupina ? undefined : { ...x, skupina: nova };
    });
    if (po.skupina !== nova) {
      await Promise.all([sdilene.delete(nova), push.delete(nova)]);
      return { kod: po.skupina };
    }
    // Telefon, který se přihlásil během převodu.
    for (const t of await telefony(kod)) await pridejTelefon(nova, t);
    await push.delete(kod);
    return { kod: nova };
  }

  // Dřív mohly být v jedné skupině seznamy i události. Seznamy zůstanou pod původním
  // kódem, události dostanou vlastní skupinu se stejným názvem a telefony; `udalosti` na ni
  // odkazuje, aby ji našly i ostatní telefony. Požadavky jdou po jednom, takže vznikne jediná.
  let rozdelovani = Promise.resolve();
  function rozdelit(telo) {
    const vysledek = rozdelovani.then(async () => {
      const kod = platnyKod(telo.kod);
      const z = await nacti(kod);
      if (z.typ !== 'skupina') throw new Chyba('Neplatný typ.');
      if (z.data.druh) return { druh: z.data.druh, udalosti: z.data.udalosti ?? null };
      const jeUdalost = (c) => c.typ === 'upozorneni';
      const udalosti = z.data.cleni.filter(jeUdalost);
      const druh = udalosti.length && udalosti.length === z.data.cleni.length ? 'upozorneni' : 'seznam';
      const nova = druh === 'seznam' && udalosti.length ? novyKod(randomBytes(12)) : null;
      if (nova) {
        const { nazev, barva } = z.data;
        await sdilene.setJSON(nova, { typ: 'skupina', data: { ...skupina({ nazev, barva, druh: 'upozorneni' }, ted()), cleni: udalosti } }, { onlyIfNew: true });
        for (const t of await telefony(kod)) await pridejTelefon(nova, t);
        for (const c of udalosti) await zmen(sdilene, c.kod, (x) => (x?.skupina === kod ? { ...x, skupina: nova } : undefined));
      }
      const po = await zmen(sdilene, kod, (x) => ({
        ...x, data: { ...x.data, druh, ...(nova && { udalosti: nova }), cleni: nova ? x.data.cleni.filter((c) => !jeUdalost(c)) : x.data.cleni, zmeneno: Math.max(ted(), x.data.zmeneno + 1) },
      }));
      return { druh: po.data.druh, udalosti: nova };
    });
    rozdelovani = vysledek.catch(() => {});
    return vysledek;
  }

  async function vytvor(telo) {
    if (telo.skupina !== undefined) return vytvorVeSkupine(telo);
    if (telo.kod !== undefined) return ulozKopii(telo);
    const { typ } = telo;
    const data = over(typ, telo.data);
    for (;;) {
      const kod = novyKod(randomBytes(12));
      if (typ === 'upozorneni' && ceka(data)) await terminy.set(klicTerminu(data.kdy, kod), '1');
      const { modified } = await sdilene.setJSON(kod, { typ, data }, { onlyIfNew: true });
      if (modified) return { kod, typ, data };
    }
  }

  // Skupina se vrací i s celým obsahem, aby ji telefon obnovil jedním požadavkem.
  async function cti(kod) {
    const z = await nacti(kod);
    const { typ, data } = z;
    const [tel, obsah] = await Promise.all([
      telefony(klicTelefonu(kod, z)),
      typ === 'skupina' && Promise.all(data.cleni.map(async (c) => ({ kod: c.kod, z: await sdilene.get(c.kod, { type: 'json' }) }))),
    ]);
    return {
      typ, data, skupina: z.skupina, telefony: tel.map(({ id, jmeno }) => ({ id, jmeno })),
      ...(obsah && { obsah: obsah.filter((c) => c.z?.skupina === kod).map((c) => ({ kod: c.kod, typ: c.z.typ, data: c.z.data })) }),
    };
  }

  async function smaz(kod) {
    const z = await sdilene.get(kod, { type: 'json' });
    if (z?.typ === 'skupina') throw new Chyba('Skupinu lze jen opustit.');
    if (z?.skupina) {
      try {
        await zmenCleny(z.skupina, (cleni) => (cleni.some((c) => c.kod === kod) ? cleni.filter((c) => c.kod !== kod) : undefined));
      } catch (e) { if (e.status !== 404) throw e; }
    }
    await Promise.all([
      sdilene.delete(kod), push.delete(kod),
      z?.typ === 'upozorneni' && terminy.delete(klicTerminu(z.data.kdy, kod)),
    ]);
    return { ok: true, data: z?.data };
  }

  function kody(v) {
    if (!Array.isArray(v) || v.length > LIMITY.kodu) throw new Chyba('Neplatné kódy.');
    return [...new Set(v.map(platnyKod))];
  }

  async function prihlas(telo) {
    const zaznam = telefon(telo);
    const vysledky = await Promise.all(kody(telo.kody).map(async (kod) => {
      const z = await sdilene.get(kod, { type: 'json' });
      if (!z) return false;
      await pridejTelefon(klicTelefonu(kod, z), zaznam);
      return true;
    }));
    return { prihlaseno: vysledky.filter(Boolean).length };
  }

  async function odhlas(telo) {
    const id = klic(telo.zarizeni);
    await Promise.all(kody(telo.kody).map(async (kod) => zmen(push, klicTelefonu(kod, await sdilene.get(kod, { type: 'json' })), (tel) => (
      tel?.some((t) => t.id === id) ? tel.filter((t) => t.id !== id) : undefined
    ))));
    return { ok: true };
  }

  // Pošle nově sdílenou věc telefonu, se kterým už odesílatel něco sdílí (`pres`).
  async function posliTelefonu(telo) {
    const kod = platnyKod(telo.kod);
    const pres = platnyKod(telo.pres);
    const od = text(telo.od, 40, 'Název telefonu');
    const klicPres = klicTelefonu(pres, await sdilene.get(pres, { type: 'json' }));
    const [z, tel] = await Promise.all([nacti(kod), telefony(klicPres)]);
    const cil = tel.find((t) => t.id === telo.komu);
    if (!cil) throw new Chyba('Telefon nemá zapnuté notifikace.', 404);
    const { doruceno } = await posliNa(klicPres, [cil], {
      titul: { seznam: 'Sdílený seznam', upozorneni: 'Sdílená událost', skupina: 'Sdílená skupina' }[z.typ],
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
    const { typ, data, skupina: kodSkupiny } = await zmenZaznam(kod, (z) => proved(z.typ, z.data, op, ted()), (z, nova) => {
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
        const komu = kodSkupiny ?? kod;
        const cile = (await telefony(komu)).filter((t) => t.id !== op.od.id);
        const klice = new Set(davka.map(([k]) => k));
        const pridane = data.polozky.filter((p) => klice.has(p.key) && !p.splneno);
        await posliNa(komu, cile, {
          titul: data.nazev, text: `Přibylo: ${vyjmenuj(pridane)} (${text(op.od.jmeno, 40, 'Název telefonu')})`,
          url: `/#kod=${kod}`, tag: kod, tise: davka.length > 1,
        }, 1);
      } catch (e) { console.error('oznámení položky', e.message); }
    }
    return { typ, data };
  }

  async function posliTermin(kod, z, vyber, nazev, kdy, pokus) {
    const komu = klicTelefonu(kod, z);
    const { doruceno, docasne } = await posliNa(komu, (await telefony(komu)).filter(vyber), {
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
    // Opakovanou mezitím někdo mohl odškrtnout, pak už se neposílá.
    if (u && !u.data.splneno && !(u.data.opakovani !== 'none' && u.data.nevyrizeno === null)) {
      doruceno = await posliTermin(kod, u, (t) => cile.includes(t.id), nazev, kdy, pokus);
    }
    await terminy.delete(klicT);
    return doruceno;
  }

  async function dorucTermin(klicT) {
    const [cislo, kod, opakovane] = klicT.split('_');
    if (opakovane) return dorucZnovu(klicT);
    const kdy = Number(cislo);
    let odeslat = null;
    let zaznam = null;
    try {
      // Nejdřív se termín označí za odeslaný, teprve potom se posílá. Když běží dva
      // tiky zároveň, zápis projde jen jednomu a notifikace nepřijde dvakrát.
      zaznam = await zmenZaznam(kod, (z) => {
        odeslat = null;
        if (z.typ !== 'upozorneni' || z.data.kdy !== kdy || !ceka(z.data)) return undefined;
        const u = { ...z.data, odeslano: kdy };
        if (u.opakovani !== 'none') Object.assign(u, { nevyrizeno: kdy, kdy: dalsiTermin(u, ted()) });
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
    return posliTermin(kod, zaznam, () => true, odeslat.nazev, kdy, 0);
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
        case 'POST presun': return presun(await telo(req));
        case 'POST prevest': return prevest(await telo(req));
        case 'POST rozdelit': return rozdelit(await telo(req));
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
