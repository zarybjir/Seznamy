// Úložiště v paměti se stejným rozhraním jako Netlify Blobs. Pro testy a místní běh.
export function pametoveUloziste() {
  const data = new Map();
  let verze = 0;
  const chvili = () => new Promise((r) => setTimeout(r, Math.random() * 3));
  return {
    data,
    async get(k) { await chvili(); return data.has(k) ? JSON.parse(data.get(k).text) : null; },
    async getWithMetadata(k) {
      await chvili();
      const z = data.get(k);
      return z ? { data: JSON.parse(z.text), etag: z.etag, metadata: {} } : null;
    },
    async setJSON(k, v, { onlyIfMatch, onlyIfNew } = {}) {
      await chvili();
      if (onlyIfNew && data.has(k)) return { modified: false };
      if (onlyIfMatch !== undefined && data.get(k)?.etag !== onlyIfMatch) return { modified: false };
      const etag = `"${++verze}"`;
      data.set(k, { text: JSON.stringify(v), etag });
      return { modified: true, etag };
    },
    async set(k, v) { return this.setJSON(k, v); },
    async delete(k) { await chvili(); data.delete(k); },
    async list() { await chvili(); return { blobs: [...data.keys()].sort().map((key) => ({ key, etag: '' })), directories: [] }; },
  };
}
