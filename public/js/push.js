// Svolení k notifikacím a registrace telefonu u push služby.
import { volej } from './api.js';
import { jePrihlaseno, odhlasVse, stav, synchronizuj, uloz } from './data.js';
import { Chyba } from './model.js';

const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const naPlose = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const iosVProhlizeci = () => ios && !naPlose();

export function stavPushe() {
  if (iosVProhlizeci()) return 'plocha';
  if (!('serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window)) return 'nepodporuje';
  if (Notification.permission === 'denied') return 'zakazano';
  return stav.nastaveni.push && stav.nastaveni.sub && Notification.permission === 'granted' ? 'zapnuto' : 'lze';
}

const naBajty = (b64) => Uint8Array.from(atob(b64.replace(/-/g, '+').replace(/_/g, '/')), (z) => z.charCodeAt(0));

async function prihlasTelefon() {
  const { klic } = await volej('GET', 'klic');
  if (!klic) throw new Chyba('Na serveru zatím nejsou nastavené klíče pro notifikace.');
  const sw = await navigator.serviceWorker.ready;
  const bajty = naBajty(klic);
  let sub = await sw.pushManager.getSubscription();
  const stary = sub?.options?.applicationServerKey;
  if (stary && String(new Uint8Array(stary)) !== String(bajty)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await sw.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bajty });
  const { endpoint, keys } = sub.toJSON();
  Object.assign(stav.nastaveni, { push: true, sub: { endpoint, keys } });
  uloz();
  // Dřívější odhlášení téhož telefonu, které nestihlo odejít, už neplatí.
  stav.uklid = stav.uklid.filter((u) => u.akce !== 'odhlasit' || !stav.seznamy.concat(stav.upozorneni).some((z) => z.sdilenyKod === u.kod));
  await synchronizuj();
}

export async function zapniPush() {
  // Dotaz na svolení musí být první, jinak ho iPhone nespojí s klepnutím.
  if (await Notification.requestPermission() !== 'granted') throw new Chyba('Notifikace nejsou povolené.');
  try {
    await prihlasTelefon();
  } catch (e) {
    if (e instanceof Chyba) throw e;
    throw new Chyba('Telefon se nepodařilo přihlásit k notifikacím.');
  }
  if (!jePrihlaseno()) throw new Chyba('Přihlášení k notifikacím čeká na připojení k serveru.');
}

// Při spuštění a po návratu do aplikace: registrace mohla mezitím zaniknout nebo se
// změnit. Když ji nejde obnovit, stav se vrátí na nezapnuto a aplikace to ukáže.
export async function obnovPush(prubezne = false) {
  if (!stav.nastaveni.push || !['zapnuto', 'lze'].includes(stavPushe()) || Notification.permission !== 'granted') return;
  const sw = await navigator.serviceWorker.ready;
  const sub = await sw.pushManager.getSubscription();
  const beze = sub && sub.toJSON().endpoint === stav.nastaveni.sub?.endpoint;
  if (beze && prubezne) return;
  try {
    await prihlasTelefon();
  } catch {
    if (!beze) { stav.nastaveni.sub = null; uloz(); }
  }
}

export async function vypniPush() {
  const sw = await navigator.serviceWorker.ready;
  await (await sw.pushManager.getSubscription())?.unsubscribe();
  await odhlasVse();
}
