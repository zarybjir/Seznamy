// Místní běh bez Cloudflare: statické soubory, API nad pamětí a tik každých 10 sekund.
// Notifikace se jen vypisují. Data po ukončení zmizí.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { kodyZive, vytvorServer } from '../server/jadro.mjs';
import { pametoveUloziste } from '../server/pamet.mjs';
import { HLAVICKY, TYPY } from '../server/web.mjs';

export async function spust({ port = 0, koren = fileURLToPath(new URL('../public', import.meta.url)), posli, ted = Date.now }) {
  const uloziste = { sdilene: pametoveUloziste(), push: pametoveUloziste(), terminy: pametoveUloziste() };
  const zive = new WebSocketServer({ noServer: true });
  const ohlas = (kod, od) => { for (const ws of zive.clients) if (ws.kody.includes(kod)) ws.send(JSON.stringify({ kod, od })); };
  const { obsluz, tik } = vytvorServer({
    ...uloziste, posli, ted, ohlas,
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
      res.writeHead(200, { ...HLAVICKY, 'content-type': TYPY[extname(cesta).slice(1)] ?? 'application/octet-stream' }).end(obsah);
    } catch { res.writeHead(404).end('Nenalezeno'); }
  });
  server.on('upgrade', (req, socket, hlava) => {
    const url = new URL(req.url, 'http://localhost');
    const kody = url.pathname === '/api/zive' && kodyZive(url);
    if (!kody) { socket.destroy(); return; }
    zive.handleUpgrade(req, socket, hlava, (ws) => {
      ws.kody = kody;
      ws.on('message', (z) => { if (String(z) === 'ping') ws.send('pong'); });
    });
  });
  await new Promise((r) => server.listen(port, r));
  return {
    adresa: `http://localhost:${server.address().port}`, tik, uloziste, zive: zive.clients,
    zavri: () => new Promise((r) => { for (const ws of zive.clients) ws.terminate(); server.closeAllConnections(); server.close(r); }),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const s = await spust({ port: Number(process.env.PORT) || 8888, posli: async (_, z) => { console.log('notifikace', z); return 201; } });
  setInterval(s.tik, 10_000);
  console.log(s.adresa);
}
