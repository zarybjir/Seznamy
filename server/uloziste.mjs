// Úložiště klíč → JSON nad SQLite v Durable Objectu. Každá operace proběhne naráz,
// takže podmíněný zápis je spolehlivý i při souběžných požadavcích.
export function sqlUloziste(sql, tabulka) {
  sql.exec(`CREATE TABLE IF NOT EXISTS ${tabulka} (klic TEXT PRIMARY KEY, hodnota TEXT NOT NULL, verze INTEGER NOT NULL)`);
  const radek = (k) => sql.exec(`SELECT hodnota, verze FROM ${tabulka} WHERE klic = ?`, k).toArray()[0];
  return {
    async get(k) {
      const r = radek(k);
      return r ? JSON.parse(r.hodnota) : null;
    },
    async getWithMetadata(k) {
      const r = radek(k);
      return r ? { data: JSON.parse(r.hodnota), etag: String(r.verze) } : null;
    },
    async setJSON(k, v, { onlyIfMatch, onlyIfNew } = {}) {
      const r = radek(k);
      if ((onlyIfNew && r) || (onlyIfMatch !== undefined && String(r?.verze) !== onlyIfMatch)) return { modified: false };
      // Verze vychází z času, aby po smazání a novém vzniku nevyšla stejná.
      const verze = Math.max(Date.now(), (r?.verze ?? 0) + 1);
      sql.exec(`INSERT OR REPLACE INTO ${tabulka} (klic, hodnota, verze) VALUES (?, ?, ?)`, k, JSON.stringify(v), verze);
      return { modified: true };
    },
    async set(k, v) { return this.setJSON(k, v); },
    async delete(k) { sql.exec(`DELETE FROM ${tabulka} WHERE klic = ?`, k); },
    async list() {
      return { blobs: sql.exec(`SELECT klic FROM ${tabulka} ORDER BY klic`).toArray().map((r) => ({ key: r.klic })) };
    },
  };
}
