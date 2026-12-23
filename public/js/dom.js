// Text se vkládá vždy jako textový uzel, takže cizí obsah nemůže vložit HTML.
export function h(tag, vlastnosti = {}, ...deti) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(vlastnosti)) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...deti.flat().filter((d) => d !== null && d !== undefined && d !== false));
  return el;
}

export function ikona(nazev) {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('class', 'ikona');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(NS, 'use');
  use.setAttribute('href', `#i-${nazev}`);
  svg.append(use);
  return svg;
}

export function dialog(titul, ...obsah) {
  const d = h('dialog', { 'aria-label': titul },
    h('header', {}, h('h2', {}, titul),
      h('button', { class: 'jen-ikona', type: 'button', 'aria-label': 'Zavřít', onclick: () => d.close() }, ikona('krizek'))),
    ...obsah);
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  d.addEventListener('close', () => {
    if (d.contains(hlaskaEl)) document.body.append(hlaskaEl);
    d.remove();
  });
  document.body.append(d);
  d.showModal();
  return d;
}

const hlaskaEl = document.getElementById('hlaska');
let casovac;
export function hlaska(text, akce) {
  const el = hlaskaEl;
  clearTimeout(casovac);
  const skryj = () => { el.hidden = true; el.replaceChildren(); };
  el.replaceChildren(h('span', {}, text), akce ? h('button', { type: 'button', onclick: () => { skryj(); akce.f(); } }, akce.text) : '');
  // Modální dialog leží nad stránkou; hláška musí být uvnitř něj, aby byla vidět.
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(el);
  el.hidden = false;
  casovac = setTimeout(skryj, akce ? 7000 : 4500);
}
