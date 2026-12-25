// Napojení jádra na Cloudflare Workers a na push služby. Všechna data drží jeden
// Durable Object, statické soubory jsou přibalené.
import { DurableObject } from 'cloudflare:workers';
import { generateRequestDetails, generateVAPIDKeys } from 'web-push';
import { vytvorServer } from './jadro.mjs';
import { sqlUloziste } from './uloziste.mjs';
import { vytvorWeb } from './web.mjs';
import soubory from '../dist/web.mjs';

// Push služby chtějí adresu provozovatele. Stačí veřejná adresa projektu.
const KONTAKT = 'https://github.com/zarybjir/Seznamy';

export class Data extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const { sql } = ctx.storage;
    const { publicKey, privateKey } = klice(sql);
    this.server = vytvorServer({
      sdilene: sqlUloziste(sql, 'sdilene'), push: sqlUloziste(sql, 'push'), terminy: sqlUloziste(sql, 'terminy'),
      verejnyKlic: publicKey,
      async posli(registrace, zprava) {
        const { endpoint, method, headers, body } = generateRequestDetails(registrace, JSON.stringify(zprava), {
          vapidDetails: { subject: KONTAKT, publicKey, privateKey },
          TTL: 24 * 3600, urgency: 'high', topic: zprava.tag,
        });
        const r = await fetch(endpoint, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(4000) });
        await r.body?.cancel();
        return r.status;
      },
    });
  }

  fetch(req) { return this.server.obsluz(req); }

  tik() { return this.server.tik(); }
}

// VAPID klíče vzniknou při prvním spuštění a úložiště nikdy neopustí. Jejich ztráta
// by znamenala, že se všechny telefony musí k notifikacím přihlásit znovu.
function klice(sql) {
  sql.exec('CREATE TABLE IF NOT EXISTS vapid (publicKey TEXT NOT NULL, privateKey TEXT NOT NULL)');
  const [ulozene] = sql.exec('SELECT publicKey, privateKey FROM vapid').toArray();
  if (ulozene) return ulozene;
  const nove = generateVAPIDKeys();
  sql.exec('INSERT INTO vapid VALUES (?, ?)', nove.publicKey, nove.privateKey);
  return nove;
}

const web = vytvorWeb(soubory);
const data = (env) => env.DATA.get(env.DATA.idFromName('seznamy'), { locationHint: 'eeur' });

export default {
  fetch(req, env) {
    return new URL(req.url).pathname.startsWith('/api/') ? data(env).fetch(req) : web(req);
  },
  async scheduled(_, env) {
    const v = await data(env).tik();
    if (v.splatnych) console.log('tik', JSON.stringify(v));
  },
};
