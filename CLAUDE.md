# Příkazy
- Místní běh: `npm run dev` (http://localhost:8888, data v paměti, notifikace se vypisují)
- Testy jádra a API: `npm test`; jeden test: `node --test --test-name-pattern="souběžné" test/*.test.mjs`
- Průchod v prohlížeči: `npm run e2e` (potřebuje Playwright s plným Chromiem; `SNIMKY=složka` uloží snímky)

# Pravidla
- Zadání je v SPEC.md, při změně rozhodnutí ho uprav.
- Texty v aplikaci česky, neutrální tón.
- Commit a push jen na pokyn. Klíče VAPID nikdy do repozitáře ani do chatu.
- Kuchapka se kvůli tomuhle projektu nemění.

# Na co pozor
- `public/js/cas.js` a `model.js` používá telefon i server. Nesmí sahat na DOM ani na Node.
- Sdílí se jen skupina: registrace telefonů jsou pod jejím kódem, seznamy a události na ni odkazují polem `skupina`.
- `npm run build` nahradí verzi v `public/sw.js`. Spouští ho Netlify, místně ho nespouštěj.
- Nový soubor v `public/`, který má fungovat offline, patří do `SOUBORY` v `sw.js`.
- CSP zakazuje inline skripty, inline styly a cizí domény.
- Každé produkční nasazení na Netlify stojí kredity a po jejich vyčerpání se projekty pozastaví. Nasazuj po celcích.
- Místní server Netlify Blobs nezamyká podmíněné zápisy, proto je test řadí za sebe.
