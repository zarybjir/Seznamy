# Seznamy

## Účel

Appka na upozornění a sdílené seznamy pro Jiřího a jeho partnerku. Řeší dvě věci,
které dnes nemají kde být: nákupní seznam, do kterého vidí oba telefony, a
připomínky s opakováním. Kuchapka zůstává nedotčená, tohle je samostatný projekt.

## Prostředí

PWA přidaná na plochu, Netlify (statické soubory + Functions + Blobs), vlastní
repozitář `zarybjir/Seznamy` a vlastní Netlify projekt.

Proč tohle: funguje stejně na iPhonu i na Pixelu, instaluje se bez App Store a bez
poplatku Applu, a push notifikace fungují jen u appky přidané na plochu. Netlify
Functions jsou jediný server, který už máme zdarma a bez správy.

Omezení, se kterými se počítá:
- Netlify Functions nejdou nasadit přes drag & drop, projekt musí být napojený na GitHub.
- Plánované funkce mají na free tarifu minimum jednou za hodinu. Pro upozornění na
  minutu pingá `/api/tik` externí plánovač (cron-job.org, zdarma). Bez něj appka
  funguje taky, jen časová upozornění chodí v celou hodinu.
- Push na iPhonu funguje až po přidání na plochu a po udělení svolení.

## Data

| co | kde | pozn. |
|---|---|---|
| seznamy a upozornění, nesdílené | localStorage telefonu | klíče `seznamy_*` |
| sdílené seznamy a upozornění | Netlify Blobs, store `sdilene` | klíčem je kód |
| kopie nesdílených upozornění | Netlify Blobs, store `sdilene` | jen při zapnutých notifikacích, pod vlastním kódem, který zná jen daný telefon; po splnění se maže |
| rejstřík termínů | Netlify Blobs, store `terminy` | klíčem je čas a kód; tik díky němu nečte všechny záznamy |
| registrace telefonů pro push | Netlify Blobs, store `push` | klíčem je kód seznamu |
| VAPID klíče | proměnné prostředí na Netlify | nikdy v repozitáři |

Tvary:

```
Seznam    { id, typ: nakup, nazev, sdilenyKod|null, polozky: [Polozka], zmeneno }
Polozka   { key, nazev, mnozstvi|null, jednotka, splneno }
Upozorneni{ id, nazev, kdy (ms), opakovani: none|denne|tydne|mesicne|zápis typu 3d, 2t:14, 6m, 1r,
            zacatek (ms), pasmo (např. Europe/Prague), odeslano (ms)|null,
            sdilenyKod|null, pushKod|null, synchr, splneno, zmeneno }
```

`zacatek` je první zadaný termín, další se vždy počítají od něj v pásmu `pasmo`.
`odeslano` je termín, ke kterému už notifikace odešla. `pushKod` je kód kopie
nesdíleného upozornění na serveru, `synchr` je její poslední odeslaná verze.

Citlivost: nic citlivého, ale kód seznamu je jediné heslo — kdo ho má, vidí i mění.
Proto 60 bitů entropie a nikdy se nezkracuje.

## První verze

- Dvě záložky: **Seznamy** a **Události** (v kódu a v API zůstává název `upozorneni`).
- Seznamy: víc seznamů vedle sebe, v seznamu položky s množstvím a jednotkou.
- Položky se samy řadí do regálů v pořadí z Kuchapky, splněné jsou zvlášť na konci.
- Přidává se jedním polem, množství se přečte z textu („2 l mléko“).
- Události jsou seskupené: Čas nastal, Dnes, Zítra, Do týdne, Později.
- Splněné položky jsou skryté; přepínač **Zobrazit splněné** je ukáže.
- Seznam i upozornění jde označit jako sdílené → vznikne kód a odkaz k poslání.
- Otevření odkazu na druhém telefonu ho k té věci připojí.
- Události s časem a opakováním: denně, v pracovní dny, týdně, každé 2 týdny, měsíčně, ročně,
  nebo každých 1 až 99 dní, týdnů (i ve vybraných dnech), měsíců či let.
- Push notifikace ve třech případech:
  1. přijde sdílený seznam nebo upozornění (odesílá se hned, bez plánovače),
  2. nastal čas upozornění (odesílá `/api/tik`),
  3. někdo jiný přidal položku do sdíleného seznamu (odesílá se hned, položky od téhož telefonu z 10 minut se skládají do jedné zprávy).
- Instalovatelná na plochu, funguje offline (kromě sdílených dat).

## Mimo rozsah

- Jakákoli změna v Kuchapce.
- Účty, přihlašování, hesla.
- Sdílení jednotlivých položek — sdílí se vždy celý seznam.
- Widget na plochu iPhonu.
- Jiné typy seznamů než nákupní (struktura to ale nesmí zabetonovat).

## Hotovo znamená

- [ ] Appka jde přidat na plochu a otevře se bez lišty prohlížeče — ověřit na iPhonu i Pixelu.
- [x] Položka jde přidat, odškrtnout, smazat; splněná zmizí a přepínač ji vrátí — ověřit v prohlížeči.
- [ ] Seznam označený jako sdílený jde otevřít odkazem na druhém telefonu a změna se tam projeví.
- [ ] Při přijetí sdíleného seznamu přijde druhému telefonu notifikace — ověřit na skutečném telefonu.
- [ ] Upozornění nastavené na čas doručí notifikaci; opakované se posune na další termín — ověřit skriptem i reálně.
- [x] API odmítne neplatný kód, prázdný název, přerostlý vstup — ověřit skriptem proti podstrčenému úložišti.

## Okrajové případy

- Výpadek sítě: lokální data fungují dál, sdílená ukážou hlášku, ne prázdný seznam.
- Dva telefony mění totéž: zápis je read-modify-write, vyhrává poslední. Pro rodinný seznam stačí.
- Odmítnuté svolení k notifikacím: appka funguje, jen upozorní v UI, že push nejde.
- Telefon odhlášený z pushe (vypršelá registrace): server ji po chybě 410 smaže.
- Výpadek push služby: další pokusy po 1, 2, 4… minutách, nejdéle den a jen pro telefony, kam zpráva nedošla.
- Zavření appky uprostřed odesílání: neodeslané změny sdíleného seznamu odejdou po dalším otevření.
- Letní čas: opakování se počítá z místního času, ne přičítáním 24 hodin.
- Měsíční upozornění na 31.: v kratším měsíci připadne na jeho poslední den, pak zase na 31.
- Upozornění v minulosti (telefon byl offline): doručí se při nejbližším tiku, ne několikrát.

## Rozhodnutí

- 2026-12-23: Samostatné repo a Netlify projekt, ne vedle Kuchapky. Důvod: zadání.
- 2026-12-23: Kuchapka se nemění, ani o tlačítko „poslat suroviny". Důvod: zadání.
- 2026-12-23: Sdílení kódem v odkazu, ne účty. Důvod: partnerka nemá nic instalovat
  ani zakládat, a stejný postup se v Kuchapce osvědčil.
- 2026-12-23: Časová upozornění přes externí plánovač na `/api/tik`. Důvod: Netlify
  zdarma neumí častěji než jednou za hodinu.
- 2026-12-23: Nesdílené upozornění má při zapnutých notifikacích kopii na serveru.
  Důvod: notifikaci v daný čas umí poslat jen server, zavřená appka ne.
- 2026-12-23: „Přijde sdílený seznam“ znamená tlačítko Poslat do telefonu v dialogu
  sdílení. Nabízí telefony, se kterými už je něco sdílené. První sdílení jde vždy
  odkazem nebo kódem, protože server do té doby druhý telefon nezná.
- 2026-12-23: Připojení jde i ručním vložením kódu. Důvod: na iPhonu se odkaz otevře
  v Safari a appka na ploše má vlastní úložiště.
- 2026-12-23: Odškrtnutí opakovaného upozornění ukončí opakování. Jednotlivé termíny se
  neodškrtávají, posouvají se samy.
- 2026-12-23: Telefon posílá serveru jednotlivé změny, ne celý seznam. Vyhrává tak
  poslední změna téže položky a souběžně přidané položky se neztratí.
- 2026-12-24: Regály se počítají z názvu až při zobrazení a neukládají se. Důvod: funguje
  to i pro dřív uložené a sdílené položky a formát dat se nemění. Oproti Kuchapce
  přibyla Drogerie a porovnání bez háčků.
- 2026-12-24: Formulář události ukazuje, kdy notifikace přijde, stejným výpočtem jako uložení.
- 2026-12-25: Oznamuje se každá přidaná položka, ne jen první za 10 minut. Další zpráva
  nahradí předchozí, vyjmenuje celou dávku a zvuk má jen první. Důvod: zadání; dřív se
  druhá a další položka neoznámila vůbec.

## Později

- Ruční přeřazení položky do jiného regálu a vlastní pořadí regálů.
- Nabídka často kupovaných položek.

- Změny sdíleného seznamu bez připojení (teď se odmítnou s hláškou).
- Hromadné smazání splněných položek.
- Widget na plochu iPhonu nad sdíleným seznamem.
- Tlačítko v Kuchapce, které pošle označené suroviny do seznamu.
- Další typy seznamů (úkoly, balicí seznam).
- Předstih upozornění („10 minut předem“).
