// Před nasazením vloží do sw.js otisk všech souborů. Změna čehokoli tak vyvolá
// novou verzi v telefonech. Spouští ho Netlify; místně by přepsal sw.js.
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const koren = process.argv[2] ?? 'public';
const otisk = createHash('sha256');
const soubory = (await readdir(koren, { recursive: true, withFileTypes: true })).filter((s) => s.isFile());
for (const cesta of soubory.map((s) => join(s.parentPath, s.name)).sort()) otisk.update(await readFile(cesta));
const verze = otisk.digest('hex').slice(0, 12);
const sw = join(koren, 'sw.js');
const puvodni = await readFile(sw, 'utf8');
const novy = puvodni.replace("const VERZE = 'vyvoj';", `const VERZE = '${verze}';`);
if (novy === puvodni) throw new Error('V sw.js chybí řádek s verzí „vyvoj“.');
await writeFile(sw, novy);
console.log('verze', verze);
