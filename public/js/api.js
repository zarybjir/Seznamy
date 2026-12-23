import { Chyba } from './model.js';

// Chyba s `sit: true` znamená, že se server vůbec neozval.
export async function volej(metoda, cesta, telo) {
  let r;
  try {
    r = await fetch(`/api/${cesta}`, {
      method: metoda,
      headers: telo ? { 'content-type': 'application/json' } : undefined,
      body: telo ? JSON.stringify(telo) : undefined,
      signal: AbortSignal.timeout?.(10_000),
    });
  } catch {
    throw Object.assign(new Chyba('Není připojení k serveru.', 0), { sit: true });
  }
  const json = await r.json().catch(() => null);
  if (!r.ok || !json) throw new Chyba(json?.chyba ?? 'Server neodpověděl správně.', r.status);
  return json;
}
