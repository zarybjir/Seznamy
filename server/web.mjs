// Statické soubory aplikace. Při sestavení se přibalí k serveru (scripts/verze.mjs),
// takže nasazení je jediný balík.
export const TYPY = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', png: 'image/png',
  woff2: 'font/woff2', webmanifest: 'application/manifest+json', txt: 'text/plain; charset=utf-8',
};
// Soubory si drží service worker; prohlížeč se má vždy zeptat, jestli nejsou novější.
export const HLAVICKY = {
  'cache-control': 'no-cache',
  'content-security-policy': "default-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

// soubory: { '/js/app.js': { otisk, obsah (base64) } }
export function vytvorWeb(soubory) {
  return (req) => {
    const { pathname } = new URL(req.url);
    const cesta = pathname === '/' ? '/index.html' : pathname;
    if (!Object.hasOwn(soubory, cesta)) return new Response('Nenalezeno', { status: 404, headers: HLAVICKY });
    if (req.method !== 'GET' && req.method !== 'HEAD') return new Response(null, { status: 405 });
    const { otisk, obsah } = soubory[cesta];
    const headers = { ...HLAVICKY, etag: `"${otisk}"`, 'content-type': TYPY[cesta.split('.').at(-1)] ?? 'application/octet-stream' };
    // Cloudflare při kompresi mění ETag na slabý (W/).
    if (req.headers.get('if-none-match')?.includes(otisk)) return new Response(null, { status: 304, headers });
    return new Response(req.method === 'HEAD' ? null : Uint8Array.from(atob(obsah), (z) => z.charCodeAt(0)), { headers });
  };
}
