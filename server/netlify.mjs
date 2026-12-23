// Napojení jádra na Netlify Blobs a na push služby.
import { getStore } from '@netlify/blobs';
import { sendNotification } from 'web-push';
import { vytvorServer } from './jadro.mjs';

export function serverNaNetlify(env = process.env) {
  const { VAPID_VEREJNY: publicKey, VAPID_SOUKROMY: privateKey, VAPID_KONTAKT, URL: adresa } = env;
  const nastaveno = Boolean(publicKey && privateKey);
  const store = (name) => getStore({ name, consistency: 'strong' });

  async function posli(registrace, zprava) {
    if (!nastaveno) throw new Error('chybí VAPID klíče');
    try {
      const { statusCode } = await sendNotification(registrace, JSON.stringify(zprava), {
        vapidDetails: { subject: VAPID_KONTAKT || adresa, publicKey, privateKey },
        TTL: 24 * 3600, urgency: 'high', topic: zprava.tag, timeout: 4000,
      });
      return statusCode;
    } catch (e) {
      if (e.statusCode) return e.statusCode;
      throw e;
    }
  }

  return vytvorServer({
    sdilene: store('sdilene'), push: store('push'), terminy: store('terminy'),
    posli, verejnyKlic: nastaveno ? publicKey : null,
  });
}
