// Připraví web k nasazení: zkopíruje public/ do dist/ a do sw.js vloží otisk všech
// souborů. Změna čehokoli tak vyvolá novou verzi v telefonech. Vedle vznikne web.mjs,
// tentýž obsah jako modul pro server.
import { createHash } from 'node:crypto';
import { cp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const cil = process.argv[2] ?? fileURLToPath(new URL('../dist', import.meta.url));
await rm(cil, { recursive: true, force: true });
await cp(fileURLToPath(new URL('../public', import.meta.url)), cil, { recursive: true });

const otisk = createHash('sha256');
const soubory = (await readdir(cil, { recursive: true, withFileTypes: true })).filter((s) => s.isFile());
for (const cesta of soubory.map((s) => join(s.parentPath, s.name)).sort()) otisk.update(await readFile(cesta));
const verze = otisk.digest('hex').slice(0, 12);
const sw = join(cil, 'sw.js');
const puvodni = await readFile(sw, 'utf8');
const novy = puvodni.replace("const VERZE = 'vyvoj';", `const VERZE = '${verze}';`);
if (novy === puvodni) throw new Error('V sw.js chybí řádek s verzí „vyvoj“.');
await writeFile(sw, novy);

const web = {};
for (const s of soubory) {
  const cesta = join(s.parentPath, s.name);
  const obsah = await readFile(cesta);
  web[`/${relative(cil, cesta).replaceAll('\\', '/')}`] = {
    otisk: createHash('sha256').update(obsah).digest('hex').slice(0, 16), obsah: obsah.toString('base64'),
  };
}
await writeFile(join(cil, 'web.mjs'), `export default ${JSON.stringify(web)};\n`);
console.log('verze', verze);
