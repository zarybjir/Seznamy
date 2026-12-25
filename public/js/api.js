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
  // Odpověď, která není z našeho API (stránka hostingu), je výpadek, ať má jakýkoli
  // stav. Skutečné 404 znamená smazaný záznam a podle něj se maže i v telefonu.
  if (!r.ok || !json) throw new Chyba(json?.chyba ?? 'Server neodpověděl správně.', json?.chyba ? r.status : 503);
  return json;
}
