# Seznamy

Sdílené nákupní seznamy a upozornění. PWA na Netlify, zadání je v [SPEC.md](SPEC.md).

## Nasazení

1. Netlify → Add new project → Import from GitHub → `Seznamy`. Nastavení se načte z `netlify.toml`.
2. Na nasazeném webu otevřít `/klice.html`. Stránka vytvoří dvojici klíčů přímo v prohlížeči.
3. Netlify → Project configuration → Environment variables: vložit `VAPID_VEREJNY` a `VAPID_SOUKROMY`
   (soukromý označit jako tajný). Klíče se později nemění, jinak se telefony musí přihlásit znovu.
4. Deploys → Trigger deploy, aby se proměnné projevily.
5. Na cron-job.org založit úlohu: adresa `https://<web>/api/tik`, metoda GET, každou minutu.
   Bez ní časová upozornění odcházejí jednou za hodinu.

## Telefony

- **iPhone:** otevřít web v Safari → Sdílet → Přidat na plochu. V aplikaci z plochy: Zapnout notifikace.
  Sdílený seznam se v ní připojí tlačítkem Připojit kódem.
- **Pixel:** otevřít web v Chromu → nabídka → Přidat na plochu. V aplikaci: Zapnout notifikace.

Písmo Atkinson Hyperlegible Next, licence v `public/fonts/LICENSE.txt`.
