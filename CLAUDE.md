# Příkazy
- Místní běh: `npm run dev` (http://localhost:8888, data v paměti, notifikace se vypisují)
- Testy jádra a API: `npm test`; jeden test: `node --test --test-name-pattern="souběžné" test/*.test.mjs`
- Skutečné prostředí Cloudflare místně: `npx wrangler dev --test-scheduled`; plánovač se vyvolá přes `/cdn-cgi/handler/scheduled`
- Nasazení: `npm run nasad`, pak `npm run over https://seznamy.zarybjir.workers.dev`
- Průchod v prohlížeči: `npm run e2e` (potřebuje Playwright s plným Chromiem; `SNIMKY=složka` uloží snímky, `CAST=soubehy` spustí jedinou část)

# Pravidla
- Zadání je v SPEC.md, při změně rozhodnutí ho uprav.
- Texty v aplikaci česky, neutrální tón.
- Commit a push jen na pokyn. Klíče VAPID nikdy do repozitáře ani do chatu.
- Kuchapka se kvůli tomuhle projektu nemění.

# Na co pozor
- `public/js/cas.js` a `model.js` používá telefon i server. Nesmí sahat na DOM ani na Node.
- Sdílí se jen skupina: registrace telefonů jsou pod jejím kódem, seznamy a události na ni odkazují polem `skupina`.
- Skupina patří buď seznamům, nebo událostem (`druh`). Sdílená bez druhu je z dřívější verze a čeká na `/api/rozdelit`.
- Změny sdílených záznamů čekají ve frontě `cekajici`, dokud je server nepotvrdí, a můžou dorazit pozdě i dvakrát. Každá operace v `model.js` to musí snést.
- Kdy odejde další zpráva o události, počítá jen `pristiZprava` v `model.js`; rejstřík `terminy` drží její čas.
- Každá změna obsahu skupiny na serveru musí zavolat `ohlas`, jinak ji otevřené aplikace uvidí až po minutě.
- `npm run build` zkopíruje `public/` do `dist/` s verzí v `sw.js` a přibalí ho k serveru. Spouští ho sám wrangler; `dist/` se neupravuje ani neukládá do gitu.
- Statické soubory se nenahrávají přes `assets` ve wrangleru: v cloudovém sezení ten krok končí chybou 401.
- Nový soubor v `public/`, který má fungovat offline, patří do `SOUBORY` v `sw.js`.
- CSP zakazuje inline skripty, inline styly a cizí domény.
- Durable Object `Data` drží data i VAPID klíče. Třídu nemaž ani nepřejmenovávej, `idFromName('seznamy')` neměň: začalo by prázdné úložiště.
- Token pro Cloudflare je v prostředí jen jako síťový klíč; wrangler potřebuje zástupné `CLOUDFLARE_API_TOKEN` a skutečné `CLOUDFLARE_ACCOUNT_ID`.
