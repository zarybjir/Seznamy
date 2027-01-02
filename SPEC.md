# Seznamy

## Účel

Appka na upozornění a sdílené seznamy pro Jiřího a jeho partnerku. Řeší dvě věci,
které dnes nemají kde být: nákupní seznam, do kterého vidí oba telefony, a
připomínky s opakováním. Kuchapka zůstává nedotčená, tohle je samostatný projekt.

## Prostředí

PWA přidaná na plochu, Cloudflare Workers (statické soubory, API a plánovač v jednom
balíku, data v Durable Objectu se SQLite), vlastní repozitář `zarybjir/Seznamy`.

Proč tohle: funguje stejně na iPhonu i na Pixelu, instaluje se bez App Store a bez
poplatku Applu, a push notifikace fungují jen u appky přidané na plochu. Cloudflare má
zdarma server, úložiště i plánovač po minutě; limity jsou denní a obnovují se.

Omezení, se kterými se počítá:
- Zdarma je 100 000 požadavků denně. Otevřená appka drží živé spojení a ptá se jen
  jednou za minutu, bez něj každých 15 sekund, takže dva telefony mají velkou rezervu.
- Push na iPhonu funguje až po přidání na plochu a po udělení svolení.

## Data

| co | kde | pozn. |
|---|---|---|
| nesdílené skupiny a jejich obsah | localStorage telefonu | klíče `seznamy_*` |
| sdílené skupiny, jejich seznamy a upozornění | Durable Object, tabulka `sdilene` | klíčem je kód; každý záznam má vlastní, uživatel vidí jen kód skupiny |
| kopie nesdílených upozornění | Durable Object, tabulka `sdilene` | jen při zapnutých notifikacích, pod vlastním kódem, který zná jen daný telefon; po splnění se maže |
| kopie seznamu poslaná odkazem | Durable Object, tabulka `sdilene` | klíč `kopie_` a kód z odkazu; nemění se a po 30 dnech ji smaže tik |
| rejstřík termínů | Durable Object, tabulka `terminy` | klíčem je čas a kód; tik díky němu nečte všechny záznamy |
| registrace telefonů pro push | Durable Object, tabulka `push` | klíčem je kód skupiny |
| VAPID klíče | Durable Object, tabulka `vapid` | server si je vytvoří sám; nikdy v repozitáři |

Tvary:

```
Skupina   { id, nazev, druh: seznam|upozorneni, barva (0–7), sdilenyKod|null, telefony, aktivni, zmeneno }
Seznam    { id, skupina, typ: nakup|ukoly|baleni, nazev, sdilenyKod|null, polozky: [Polozka], zmeneno,
            obchody: [{ id, nazev, poradi: [regál] }], vazby: [[název bez háčků, regál]], obchod (jen v telefonu),
            mista: [{ id telefonu, jmeno, misto, kdy }], dotaz: { id telefonu, jmeno, kdy } }
Polozka   { key, nazev, mnozstvi|null, jednotka, poznamka, splneno, kdo, splnil }
Upozorneni{ id, skupina, nazev, kdy (ms), opakovani: none|denne|tydne|mesicne|zápis typu 3d, 2t:14, 6m, 1r,
            zacatek (ms), pasmo (např. Europe/Prague), odeslano (ms)|null,
            nevyrizeno (ms)|null, odlozeno (ms)|null, pripomenuto (ms), predem: [10|60|1440|10080],
            znovu: 0|10|30|60|180, poznamka, kdo, splnil, splnilKdy, sdilenyKod|null, pushKod|null, synchr, splneno, zmeneno }
```

`cekajici` (jen v telefonu) je fronta změn sdílených záznamů, které server ještě nepotvrdil.

`historie` (jen v telefonu) drží dřív přidané položky pro našeptávání:
`{ seznam, nazev, mnozstvi, jednotka, pocet, naposled }`, nejvýš 400.

Na serveru má skupina `{ nazev, druh, barva, udalosti|chybí, cleni: [{ kod, typ }], zmeneno }` a její seznamy
a upozornění nesou pole `skupina` s jejím kódem. `sdilenyKod` seznamu a upozornění je
jejich vlastní kód na serveru. `odesilani` je kód a obsah záznamu, který do sdílené
skupiny teprve odchází, `prevest` je kód z doby před skupinami, který na převod čeká.

`zacatek` je první zadaný termín, další se vždy počítají od něj v pásmu `pasmo`.
`odeslano` je termín, ke kterému už notifikace odešla. `nevyrizeno` je poslední nastalý
termín opakované události, který nikdo neodškrtl, `odlozeno` čas, na který ho někdo odložil.
`pripomenuto` je okamžik, do kterého jsou připomenutí na serveru vyřízená; `predem` a `znovu`
jsou minuty. `kdo` má věc vyřídit, `splnil` ji odškrtl; obojí je název telefonu. `pushKod` je kód kopie
nesdíleného upozornění na serveru, `synchr` je její poslední odeslaná verze.

Citlivost: nic citlivého, ale kód skupiny je jediné heslo — kdo ho má, vidí i mění.
Proto 60 bitů entropie a nikdy se nezkracuje.

## První verze

- Dvě záložky: **Seznamy** a **Události** (v kódu a v API zůstává název `upozorneni`).
- **Skupiny**: pojmenované. Skupiny seznamů a skupiny událostí jsou na sobě nezávislé, každá má
  vlastní sdílení. Sdílí se vždy celá skupina a co v ní vznikne, mají hned všichni. Na
  Událostech jde zobrazit vše, nebo jednu skupinu.
- Každá skupina má vlastní barvu z osmi. Nová dostane první volnou, změnit jde v možnostech
  skupiny a u sdílené platí pro všechny. Vybraná skupina obarví celou obrazovku.
- Seznam i událost jde přesunout do jiné skupiny téhož druhu. Smazání ve sdílené skupině platí pro
  všechny, opuštění skupiny jen pro daný telefon.
- Seznamy: víc seznamů vedle sebe, v seznamu položky s množstvím a jednotkou.
- Položky se samy řadí do regálů v pořadí z Kuchapky. Položku jde zařadit do jiného regálu;
  platí to pro její název, tedy i příště. Seznam může mít až 10 obchodů s vlastním pořadím
  regálů. Obchody jsou společné, který platí, si volí každý telefon sám.
- Seznam má typ, který se volí při založení a jde změnit v možnostech; položky při tom zůstanou.
  - Nákup: regály, obchody a množství. Po nákupu se škrtnuté smažou.
  - Úkoly: bez regálů a množství, v pořadí přidání. Hotové se přesunou dolů a smažou tlačítkem.
  - Balení: řadí se podle druhu věci, má množství a nabízí běžné věci na cestu. Po cestě se
    celé odznačí a zůstane na příště.
- Sdílený seznam jde měnit i bez připojení. Změny jsou hned vidět a odejdou samy.
- Ve sdílené skupině jde u položky a události určit, kdo ji vyřídí. U odškrtnuté je vidět, kdo ji odškrtl.
- Změna od druhého telefonu se v otevřené appce ukáže hned.
- Ve sdíleném nákupním seznamu je vidět, u kterého regálu druhý telefon naposledy něco odškrtl
  a před jakou dobou. Místo starší než půl hodiny se neukazuje.
- Tlačítko „Kde jsi?“ pošle ostatním notifikaci. Klepnutí na ni nabídne regály, vchod, pokladnu
  a „Mimo obchod“; odpověď se ukáže v seznamu a tomu, kdo se ptal, přijde i notifikací.
- Přidává se jedním polem, množství se přečte z textu („2 l mléko“).
- Pod polem jsou návrhy: bez textu položky, které se v seznamu opakují a teď na něm nejsou,
  při psaní i běžné zboží. Návrh přidá přesně to, co je na něm napsané.
- Stejný název se neopakuje: množství se stejnou jednotkou se sečte, škrtnutá položka se nahradí novou.
- Položka může mít poznámku, např. „bez laktózy“.
- U seznamu je vidět, kolik je hotovo, a u skupiny, kolik zbývá.
- Událost jde rychle nastavit na Za hodinu, Dnes večer, Zítra ráno nebo Za týden; tím se
  i odkládá jednorázová událost, jejíž čas už nastal.
- Událost, jejíž čas nastal, zůstane v oddílu Čas nastal, dokud ji někdo v aplikaci neodškrtne.
  Klepnutí na notifikaci jen otevře aplikaci. U opakované se odškrtne jeden termín.
- Událost jde připomenout i předem (10 minut, hodinu, den, týden; víc najednou) a opakovaně,
  dokud ji někdo neodškrtne (po 10 nebo 30 minutách, po 1 nebo 3 hodinách, nejdéle týden).
- U opakované události jde odložit jediný termín, nastalý i nadcházející, nejdál těsně před další termín.
- Událost může mít poznámku; je vidět v seznamu a přijde i v notifikaci.
- Události jsou seskupené: Čas nastal, Dnes, Zítra, Do týdne, Později.
- Odškrtnutá položka zůstane na místě škrtnutá. Tlačítko **Vyprázdnit seznam** smaže všechny
  škrtnuté položky, neodškrtnuté nechá; smazání jde hned vrátit.
- Když po vyprázdnění na nesdíleném seznamu nic nezbude, nabídne se jeho smazání, nebo ponechání.
  U sdíleného se nenabízí nic.
- Splněné události jsou skryté; přepínač **Zobrazit splněné** je ukáže.
- Skupinu jde označit jako sdílenou → vznikne kód a odkaz k poslání.
- Otevření odkazu na druhém telefonu ho ke skupině připojí.
- Události s časem a opakováním: denně, v pracovní dny, týdně, každé 2 týdny, měsíčně, ročně,
  nebo každých 1 až 99 dní, týdnů (i ve vybraných dnech), měsíců či let.
- Push notifikace ve třech případech:
  1. přijde sdílená skupina nebo v ní někdo založí seznam či událost (odesílá se hned, bez plánovače),
  2. nastal čas upozornění (odesílá `/api/tik`),
  3. někdo jiný přidal položku do sdíleného seznamu (odesílá se hned, položky od téhož telefonu z 10 minut se skládají do jedné zprávy).
- Seznam jde poslat odkazem i jako kopii. Kdo odkaz otevře, má ve webové appce vlastní seznam,
  který není sdílený: pozdější změny se nepřenášejí ani jedním směrem.
- Instalovatelná na plochu, funguje offline. Sdílená data ukazuje v posledním načteném stavu.

## Mimo rozsah

- Jakákoli změna v Kuchapce.
- Účty, přihlašování, hesla.
- Skupina, která má seznamy i události zároveň.
- Sdílení jednotlivých seznamů, událostí nebo položek — sdílí se vždy celá skupina.
- Widget na plochu iPhonu.

## Hotovo znamená

- [ ] Appka jde přidat na plochu a otevře se bez lišty prohlížeče — ověřit na iPhonu i Pixelu.
- [x] Položka jde přidat, odškrtnout, smazat; odškrtnutá zůstane škrtnutá a Vyprázdnit seznam ji smaže — ověřit v prohlížeči.
- [ ] Skupina označená jako sdílená jde otevřít odkazem na druhém telefonu a změna se tam projeví.
- [ ] Při přijetí sdílené skupiny přijde druhému telefonu notifikace — ověřit na skutečném telefonu.
- [ ] Upozornění nastavené na čas doručí notifikaci; opakované se posune na další termín — ověřit skriptem i reálně.
- [x] API odmítne neplatný kód, prázdný název, přerostlý vstup — ověřit skriptem proti podstrčenému úložišti.

## Okrajové případy

- Výpadek sítě: lokální data fungují dál, u sdílených je vidět poslední stav a počet čekajících změn.
- Nový seznam nebo událost ve sdílené skupině bez připojení: v telefonu je hned, na server odejde později.
- Dva telefony mění totéž: vyhrává změna, která na server dorazí později. Pro rodinný seznam stačí.
- Změna bez připojení u věci, kterou mezitím někdo smazal: odškrtnutí se tiše zahodí, jiná úprava se ohlásí.
- Ztracená odpověď serveru: změna se pošle znovu a nic nezdvojí.
- Odmítnuté svolení k notifikacím: appka funguje, jen upozorní v UI, že push nejde.
- Telefon odhlášený z pushe (vypršelá registrace): server ji po chybě 410 smaže.
- Výpadek push služby: další pokusy po 1, 2, 4… minutách, nejdéle den a jen pro telefony, kam zpráva nedošla.
- Zavření appky uprostřed odesílání: neodeslané změny odejdou po dalším otevření.
- Výpadek plánovače: z několika zmeškaných připomenutí téže události přijde jen to nejdůležitější.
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
- 2026-12-25: Sdílí se skupiny, ne jednotlivé seznamy a události. Důvod: zadání. Seznamy
  a události skupiny zůstaly na serveru samostatnými záznamy, aby se daly měnit souběžně;
  skupina drží jen jejich výčet. Telefony se k notifikacím hlásí jen u skupiny, takže nový
  seznam nebo událost upozorní i telefon, na kterém appka není otevřená.
- 2026-12-25: Dřívější data: každý seznam a každá sdílená událost dostane vlastní skupinu
  se stejným názvem a sdílením, nesdílené události jsou spolu v „Osobní“. Skupinu
  k dřívějšímu kódu přiděluje server (`/api/prevest`), aby ji oba telefony dostaly stejnou.
  Dřív rozeslané kódy a odkazy fungují dál a vedou do skupiny.
- 2026-12-25: Záznam z doby před skupinami, který na serveru už není, z telefonu zmizí
  s hláškou. Znamená to, že ho druhý telefon s novější verzí smazal nebo přesunul; ponechaná
  kopie by byla zastaralá a událost by se ohlašovala dvakrát.
- 2026-12-25: Přesun mezi sdílenými skupinami dělá server (`/api/presun`) a záznamu zůstává
  kód. Důvod: kopírování a mazání z telefonu by mohlo smazat změny, které telefon ještě
  nenačetl. Přesun ze sdílené skupiny proto jde jen s připojením.
- 2026-12-25: Kód seznamu nebo události (odkaz v notifikaci, kód z doby před skupinami) vede
  do skupiny, ve které záznam právě je, i po přesunu. Kdo ho má, může se k ní připojit.
  Důvod: telefon s dřívější verzí tak své seznamy najde. Pro víc než dva lidi by bylo
  potřeba to omezit.
- 2026-12-25: Odškrtnutá položka se neskrývá, jen se škrtne; maže ji Vyprázdnit seznam.
  Důvod: zadání.

- 2026-12-25: Přesun z Netlify na Cloudflare. Důvod: na Netlify došly měsíční kredity
  a projekt se pozastavil. Plánovač je součástí hostingu, cron-job.org už není potřeba.
- 2026-12-25: Všechna data drží jeden Durable Object. Pro dva lidi stačí a zápisy v něm
  jdou po sobě, takže se souběžné změny nepřepíšou.
- 2026-12-25: Data z původní adresy se nepřenášejí automaticky, telefon je má vázaná na ni.

- 2026-12-25: Barva na obrazovce znamená jen skupinu, regály proto barevné značky nemají.
  Barvu skupině z dřívější doby doplní první telefon, ostatní ji převezmou.
- 2026-12-25: Návrhy, hlídání duplicit, poznámky a rychlé volby času jsou převzaté z podobných
  aplikací (Listonic, AnyList, OurGroceries, Bring!). Navýšení množství se neoznamuje, je to
  úprava, ne přidání. Historie zůstává v telefonu a na server se neposílá.

- 2026-12-27: Nová událost bez vybrané skupiny jde vždy do nesdílené, i kdyby měla teprve
  vzniknout. Důvod: v telefonu jen se sdílenými skupinami se dřív nabízela sdílená a událost
  dostali všichni. Formuláře nově píšou, kdo záznam uvidí.

- 2026-12-27: Skupiny seznamů a skupiny událostí jsou nezávislé. Důvod: zadání; sdílením
  seznamů se nechtěně sdílely i události. Dosavadní smíšené skupiny se rozdělily: seznamy
  zůstaly pod původním kódem, události dostaly vlastní skupinu se stejným názvem a stejnými
  telefony, aby nikomu nic nezmizelo. Sdílené rozděluje server (`/api/rozdelit`, odkaz drží
  pole `udalosti`), nesdílené telefon.

- 2026-12-28: Opakovaná událost po notifikaci čeká na odškrtnutí. Důvod: zadání; dřív se hned
  posunula na další termín a vypadala jako splněná. Další termín se oznámí i bez odškrtnutí.
  Odškrtnutí splní jen jeden termín (i předem), celé opakování ukončuje tlačítko ve formuláři.
  Nahrazuje rozhodnutí z 2026-12-23, podle kterého odškrtnutí opakování ukončilo.

- 2026-12-28: Změny sdílených záznamů se bez připojení neodmítají, čekají ve frontě v telefonu.
  Důvod: zadání; v obchodě se slabým signálem nešlo odškrtávat. Posílají se jednotlivé změny
  v pořadí, takže se sloučí se změnami z druhého telefonu.
- 2026-12-28: Živé spojení (WebSocket, `/api/zive`) jen ohlásí, že se skupina změnila; data si
  telefon načte stejně jako dřív. Důvod: bez spojení vše funguje dál a pravidla jsou jen na
  jednom místě. Durable Object při otevřeném spojení usíná, takže se nečerpá denní limit.
- 2026-12-28: „Vyřídí“ nabízí názvy telefonů, ne lidi. Důvod: appka nemá účty. Notifikace
  chodí dál všem ve skupině.
- 2026-12-28: Připomínání do odškrtnutí končí po týdnu. Důvod: zapomenutá událost by se
  připomínala navždy.
- 2026-12-28: Zálohování do souboru se zatím nedělá. Důvod: ze seznamu návrhů nebylo vybrané.
- 2026-12-28: Typy seznamů mají stejný tvar dat a liší se jen řazením a nabídkou. Důvod: typ
  jde kdykoli změnit bez ztráty položek a sdílení i práce bez signálu platí pro všechny stejně.
- 2026-12-30: Místo v obchodě se bere z odškrtnutých položek a odpovědí, ne z polohy telefonu.
  Důvod: poloha uvnitř budovy se plete o desítky metrů a web ji má jen při otevřené appce.
- 2026-12-30: Dotaz „Kde jsi?“ bez připojení skončí chybou a nečeká ve frontě. Důvod: pozdě
  doručený dotaz by jen mátl. Odpověď čeká a nese své stáří.
- 2027-01-02: Kopie seznamu se ukládá na server a odkaz nese jen kód. Důvod: celý seznam
  v odkazu by měl i tisíce znaků a některé appky ho zkrátí. Jména telefonů v kopii nejsou.
- 2027-01-02: Smazání vyprázdněného seznamu se nabízí přímo v něm, ne oknem. Důvod: u seznamu
  na každý týden by okno po každém nákupu překáželo.
- 2027-01-02: Kopie se přidává do nesdílené skupiny a opakované otevření odkazu ji nezdvojí.
- 2026-12-28: Úkol v seznamu nemá termín. Důvod: na věci s časem a upozorněním jsou Události.

## Později

- Záloha nesdílených dat do souboru a obnova v novém telefonu.
- Widget na plochu iPhonu nad sdíleným seznamem.
- Tlačítko v Kuchapce, které pošle označené suroviny do seznamu.
