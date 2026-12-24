// Regály a jejich pořadí jsou z Kuchapky, aby obě aplikace řadily stejně.
// Navíc je tu Drogerie, další tvary slov a porovnání bez háčků a čárek.
export const OSTATNI = 'Ostatní';
export const KOUPENO = 'Splněné';

export const PORADI = [
  'Koření a dochucovadla', 'Trvanlivé a suché', 'Maso a uzeniny', 'Mléčné a chlazené',
  'Pečivo', 'Mražené', 'Nápoje', 'Ovoce a zelenina', 'Drogerie a domácnost', OSTATNI, KOUPENO,
];

// Klíč musí ležet na začátku slova („kure“ tak nechytí „okurek“); mezera na konci
// znamená celé slovo. První shoda vyhrává, proto jdou užší pravidla dřív:
// „kašmírská chilli paprika“ je koření, „houba na nádobí“ není zelenina.
const PRAVIDLA = [
  ['Drogerie a domácnost', 'toalet, papírové, kapesník, ubrousk, utěrk, prací, praní, aviváž, šampon, mýdl, sprchov, zubní, kartáček, houba na, houbičk, jar , čistič, čisticí, savo, sůl do myčk, tablety do myčk, pytle, sáčky, alobal, plenky, plínky, vlhčené, vložky, tampon, deodorant, žárovk, bateri'],
  ['Mražené', 'mražen, zmrazen, zmrzlin, nanuk'],
  ['Ovoce a zelenina', 'hroznov, medvědí česnek, rybíz'],
  ['Koření a dochucovadla', 'garam masala, kurkum, pískavic, kardamom, hřebíč, skořic, bobkov, koření, nové koření, pepř, sůl, soli , kašmírsk, chilli paprika, mletá papri, sladká papri, uzená papri, muškátov, kmín, vanilkový cukr, vanilkový lusk, vanilka, skalice, majoránk, oregano, kari , sojová omáčk'],
  ['Trvanlivé a suché', 'kyselé okurk, okurky kyselé, protlak, konzerv, mouka, mouky, rýže, těstovin, špaget, tagliatell, cukr, krupice, krupic, olej, ocet, octa , kešu, ořech, ořechy, mandl, čočk, fazol, luštěnin, med , medu , hořčic, vývar, bujón, kokosov, sirup, sušen, droždí, želatin, strouhank, vločky, müsli, kečup, čokolád, bonbon, chipsy, kakao, káva, kávy , kafe, čaj'],
  ['Maso a uzeniny', 'hověz, vepřov, kuřec, kuře, krůtí, drůbež, slanin, pancett, lardo, špek, buřt, párk, klobás, salám, šunk, maso, masa , mleté, ryba , ryby , rybí , losos, tuňák'],
  ['Mléčné a chlazené', 'jogurt, smetan, máslo, másla , mléko, mléka , sýr, eidam, tvaroh, vejce, vajec, vajíčk, majonéz, zakysan, mascarpone, mozzarell, parmez, sádlo, kefír'],
  ['Pečivo', 'chléb, chleba, chleb, pečivo, rohlík, housk, naan, tortill, baget, toust, vánočk'],
  ['Nápoje', 'víno, vína , pivo, piva , džus, nápoj, limon, minerálk, voda , vody , kola , cola'],
  ['Ovoce a zelenina', 'cibul, česnek, česneku, zázvor, mrkv, mrkev, celer, rajčat, rajče, rajčet, zelí, okurk, okurek, citron, limet, papri, brambor, křen, koriandr, petržel, bylink, bazalk, salát, avokád, jablk, jablek, jablka, banán, houb, žampion, hrušk, pomeranč, mandarin, jahod, malin, borůvk, cuket, brokolic, květák, pórek, ředkv, kedlub, špenát, dýně'],
];

const holy = (t) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const pravidla = PRAVIDLA.map(([sekce, klice]) => [sekce, klice.split(/,\s?/).map((k) => ` ${holy(k)}`)]);

export function sekceProPolozku(nazev) {
  const n = ` ${holy(String(nazev ?? '')).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  return pravidla.find(([, klice]) => klice.some((k) => n.includes(k)))?.[0] ?? OSTATNI;
}

// [{ sekce, polozky }] v pořadí trasy obchodem, splněné zvlášť na konci.
export function doSkupin(polozky) {
  const mapa = new Map(PORADI.map((s) => [s, []]));
  for (const p of polozky) mapa.get(p.splneno ? KOUPENO : sekceProPolozku(p.nazev)).push(p);
  return [...mapa].filter(([, p]) => p.length).map(([sekce, p]) => ({ sekce, polozky: p }));
}
