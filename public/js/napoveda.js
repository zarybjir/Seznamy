// Našeptávání k poli pro přidání: nejdřív to, co se v seznamu opakuje, pak běžné zboží.
import { holy } from './sekce.js';

const BEZNE = `Aviváž, Avokádo, Bageta, Balzám na rty, Banány, Bazalka, Brambory, Brokolice, Celer, Cibule, Citrony, Cukr krupice, Cukr moučka,
Čaj, Čistič na WC, Čočka, Čokoláda, Droždí, Džus, Eidam, Fazole, Hladká mouka, Hořčice, Houba na nádobí, Houbičky, Housky, Hovězí maso, Hrubá mouka, Hrušky,
Chléb, Jablka, Jahody, Jar, Jogurt bílý, Kapesníky, Káva, Kečup, Kefír, Klobásy, Krupice, Kuřecí prsa, Květák, Kyselé okurky, Limonáda, Losos, Majonéza,
Mandarinky, Máslo, Med, Mléko, Minerálka, Mozzarella, Mrkev, Mražená zelenina, Mýdlo, Mleté maso, Náplasti, Ocet, Okurka, Olej, Olivový olej, Ovesné vločky,
Papírové utěrky, Papriky, Parmezán, Párky, Pepř, Petržel, Pivo, Polohrubá mouka, Pomeranče, Pórek, Prací gel, Pytle na odpadky, Rajčata, Rajčatový protlak, Rohlíky,
Rýže, Salám, Salát, Sáčky do koše, Slanina, Smetana ke šlehání, Smetana na vaření, Sprchový gel, Strouhanka, Sůl, Sýr, Šampon, Špagety, Šunka, Tablety do myčky,
Tatranky, Těstoviny, Toaletní papír, Toustový chléb, Tuňák, Tvaroh, Ubrousky, Vejce, Vepřové maso, Víno, Voda, Zakysaná smetana, Zelí, Zmrzlina, Zubní pasta, Žampiony`
  .split(/,\s*/).map((nazev) => ({ nazev, mnozstvi: null, jednotka: '' }));

export const stejne = (a, b) => holy(a).trim() === holy(b).trim();

// historie: [{ seznam, nazev, mnozstvi, jednotka, pocet, naposled }]
// Bez textu se nabízí jen to, co už v tomto seznamu bylo a teď na něm není.
export function navrhni(text, historie, seznam, polozky, nejvys = 8) {
  const hledany = holy(text).trim();
  const zde = (z) => z.seznam === seznam;
  const zname = historie.filter((z) => hledany || zde(z))
    .sort((a, b) => zde(b) - zde(a) || b.pocet - a.pocet || b.naposled - a.naposled);
  const uz = new Set(polozky.map((p) => holy(p.nazev).trim()));
  if (hledany) uz.add(hledany);
  const zacatek = []; const uvnitr = [];
  for (const { nazev, mnozstvi, jednotka } of hledany.length > 1 ? [...zname, ...BEZNE] : zname) {
    const n = holy(nazev).trim();
    if (uz.has(n)) continue;
    const kam = n.startsWith(hledany) ? zacatek : n.includes(` ${hledany}`) && uvnitr;
    if (!kam) continue;
    uz.add(n);
    kam.push({ nazev, mnozstvi, jednotka });
  }
  return [...zacatek, ...uvnitr].slice(0, nejvys);
}
