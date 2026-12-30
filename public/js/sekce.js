// Regály a jejich pořadí jsou z Kuchapky, aby obě aplikace řadily stejně.
// Navíc je tu Drogerie, další tvary slov a porovnání bez háčků a čárek.
export const OSTATNI = 'Ostatní';

export const PORADI = [
  'Koření a dochucovadla', 'Trvanlivé a suché', 'Maso a uzeniny', 'Mléčné a chlazené',
  'Pečivo', 'Mražené', 'Nápoje', 'Ovoce a zelenina', 'Drogerie a domácnost', OSTATNI,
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

// Seznam na balení se řadí podle druhu věci, stejným způsobem jako nákup podle regálů.
export const KATEGORIE = [
  'Doklady a peníze', 'Léky a lékárnička', 'Elektronika', 'Oblečení a boty', 'Hygiena', 'Výbava a zábava', 'Jídlo na cestu', OSTATNI,
];
const PRAVIDLA_BALENI = [
  ['Doklady a peníze', 'pas , pasy, občan, řidičsk, doklad, letenk, jízdenk, vstupenk, voucher, peněžen, peníze, hotovost, platební, kartička, pojišt, pojistk, rezervac, klíč, očkovac'],
  ['Elektronika', 'nabíječ, kabel, powerbank, telefon, mobil, sluchátk, notebook, tablet , čtečk, foťák, fotoaparát, kamer, adaptér, bateri, baterk, čelovk'],
  ['Léky a lékárnička', 'lék, náplast, obvaz, paralen, ibalgin, ibuprofen, kapky, teploměr, dezinfek, repelent, vitamin, vitamín, kinedryl, mast , tablety'],
  ['Hygiena', 'zubní, kartáč, šampon, mýdl, sprchov, deodorant, hřeben, holic, žiletk, krém, opalovac, kosmetik, vložk, tampon, kapesník, ručník, osušk, toalet, pinzet, nůžk, vlhčen, balzám, make'],
  ['Oblečení a boty', 'tričk, triček, trik, košil, kalhot, kraťas, šort, legín, džín, sukn, šaty , šátek, spodní, prádl, podprsenk, ponož, pyžam, mikin, svetr, bund, kabát, plavk, plavek, boty , bot , tenisk, sandál, pantofl, žabk, pohork, čepic, klobouk, kšiltovk, šál, rukavic, pásek , pláštěnk, sluneční brýle, brýle, punčoch, oblečen'],
  ['Výbava a zábava', 'kniha, knihy, knížk, hra , hry , karty, hračk, mapa, mapy , batoh, láhev, lahev, deka , stan , spacák, karimatk, deštník, míč, polštář'],
  ['Jídlo na cestu', 'svačin, jídlo, voda, vody , pití, sušenk, ovoce, tyčink, oříšk'],
];

export const holy = (t) => t.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const priprav = (p) => p.map(([sekce, klice]) => [sekce, klice.split(/,\s?/).map((k) => ` ${holy(k)}`)]);
const ODDILY = { nakup: { poradi: PORADI, pravidla: priprav(PRAVIDLA) }, baleni: { poradi: KATEGORIE, pravidla: priprav(PRAVIDLA_BALENI) } };
// Regály nebo kategorie, do kterých se seznam dělí; úkoly žádné nemají.
export const oddily = (typ = 'nakup') => ODDILY[typ]?.poradi ?? [];

export function sekceProPolozku(nazev, typ = 'nakup') {
  const n = ` ${holy(String(nazev ?? '')).replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  return ODDILY[typ].pravidla.find(([, klice]) => klice.some((k) => n.includes(k)))?.[0] ?? OSTATNI;
}

// Ručně zvolený regál platí pro název, takže i pro příště přidanou položku.
export const klicNazvu = (nazev) => holy(String(nazev ?? '')).trim();
// Regál z doby, kdy byl seznam jiného typu, se nepoužije.
export const rucniRegal = (nazev, vazby = [], typ = 'nakup') => vazby.find(([k, s]) => k === klicNazvu(nazev) && oddily(typ).includes(s))?.[1] ?? null;
export const zaradPolozku = (nazev, vazby, typ = 'nakup') => rucniRegal(nazev, vazby, typ) ?? sekceProPolozku(nazev, typ);
// Regály, které v uloženém pořadí chybějí, jdou na konec.
export const uplnePoradi = (poradi = []) => [...new Set([...poradi.filter((s) => PORADI.includes(s)), ...PORADI])];

// [{ sekce, polozky }] v pořadí trasy obchodem. Škrtnuté zůstávají na svém místě.
// Úkoly zůstávají v pořadí, ve kterém přibyly, a hotové jdou dolů.
export function doSkupin(polozky, { typ = 'nakup', poradi, vazby } = {}) {
  const mapa = new Map((typ === 'ukoly' ? ['Zbývá', 'Hotovo'] : typ === 'nakup' ? uplnePoradi(poradi) : oddily(typ)).map((s) => [s, []]));
  const kam = (p) => (typ === 'ukoly' ? (p.splneno ? 'Hotovo' : 'Zbývá') : zaradPolozku(p.nazev, vazby, typ));
  for (const p of polozky) mapa.get(kam(p)).push(p);
  return [...mapa].filter(([, p]) => p.length).map(([sekce, p]) => ({ sekce, polozky: p }));
}
