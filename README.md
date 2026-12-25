# Seznamy

Sdílené nákupní seznamy a upozornění. PWA na Cloudflare Workers, zadání je v [SPEC.md](SPEC.md).

Běží na https://seznamy.zarybjir.workers.dev

## Nasazení

```bash
npm install
npx wrangler login
npm run nasad
npm run over https://seznamy.zarybjir.workers.dev
```

`over` založí zkušební seznam a událost, počká na plánovač a zase je smaže.
Přihlášení (`wrangler login`) nahradí proměnné `CLOUDFLARE_API_TOKEN` a `CLOUDFLARE_ACCOUNT_ID`.
Nic dalšího se nenastavuje: úložiště, plánovač i klíče pro notifikace vzniknou při prvním nasazení.

Worker `seznamy` se na Cloudflare nesmí smazat. Zmizela by s ním data i klíče pro notifikace.

## Telefony

- **iPhone:** otevřít web v Safari → Sdílet → Přidat na plochu. V aplikaci z plochy: Zapnout notifikace.
  Sdílená skupina se v ní připojí tlačítkem Připojit kódem.
- **Pixel:** otevřít web v Chromu → nabídka → Přidat na plochu. V aplikaci: Zapnout notifikace.

Písmo Atkinson Hyperlegible Next, licence v `public/fonts/LICENSE.txt`.
