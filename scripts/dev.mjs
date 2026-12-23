// Místní běh bez Netlify: statické soubory, API nad pamětí a tik každých 10 sekund.
// Notifikace se jen vypisují. Data po ukončení zmizí.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vytvorServer } from '../server/jadro.mjs';
import { pametoveUloziste } from '../server/pamet.mjs';

const TYPY = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png',
  '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain',
};
const toml = await readFile(new URL('../netlify.toml', import.meta.url), 'utf8');
const CSP = toml.match(/Content-Security-Policy = "([^"]+)"/)[1];

export async function spust({ port = 0, koren = fileURLToPath(new URL('../public', import.meta.url)), posli, ted = Date.now }) {
  const uloziste = { sdilene: pametoveUloziste(), push: pametoveUloziste(), terminy: pametoveUloziste() };
  const { obsluz, tik } = vytvorServer({
    ...uloziste, posli, ted,
    verejnyKlic: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQtUbVlUls0VJXg7A8u-Ts1XbjhazAkj7I99e8QcYP7DkM',
  });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (url.pathname.startsWith('/api/')) {
      const casti = [];
      for await (const c of req) casti.push(c);
      const r = await obsluz(new Request(url, { method: req.method, headers: req.headers, body: casti.length ? Buffer.concat(casti) : undefined }));
      res.writeHead(r.status, Object.fromEntries(r.headers)).end(await r.text());
      return;
    }
    const cesta = normalize(url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname));
    try {
      const obsah = await readFile(join(koren, cesta));
      res.writeHead(200, { 'content-type': TYPY[extname(cesta)] ?? 'application/octet-stream', 'cache-control': 'no-cache', 'content-security-policy': CSP }).end(obsah);
    } catch { res.writeHead(404).end('Nenalezeno'); }
  });
  await new Promise((r) => server.listen(port, r));
  return { adresa: `http://localhost:${server.address().port}`, tik, uloziste, zavri: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await spust({ port: Number(process.env.PORT) || 8888, posli: async (_, z) => { console.log('notifikace', z); return 201; } });
  setInterval(s.tik, 10_000);
  console.log(s.adresa);
}
