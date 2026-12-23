// Vytvoří dvojici VAPID klíčů přímo v prohlížeči.
import { h } from './dom.js';

const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const hodnoty = {
  VAPID_VEREJNY: b64(await crypto.subtle.exportKey('raw', publicKey)),
  VAPID_SOUKROMY: (await crypto.subtle.exportKey('jwk', privateKey)).d,
};
document.getElementById('klice').append(...Object.entries(hodnoty).map(([nazev, hodnota]) => h('label', { class: 'pole' }, nazev,
  h('input', { id: nazev, readonly: true, value: hodnota, onfocus: (e) => e.target.select() }),
  h('button', { type: 'button', onclick: async (e) => { const b = e.currentTarget; await navigator.clipboard.writeText(hodnota); b.textContent = 'Zkopírováno'; } }, 'Kopírovat'))));
