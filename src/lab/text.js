// Leitura de CSV e XML sem dependências, igual no navegador e no Node.
export function parseCSV(text) {
  text = text.replace(/^\uFEFF/, '');
  const head = text.slice(0, text.indexOf('\n') < 0 ? undefined : text.indexOf('\n')), count = c => head.split(c).length;
  const sep = ['\t', ';', ','].sort((a, b) => count(b) - count(a))[0], rows = [[]];
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; }
    else if (c === '"' && !cell) quoted = true;
    else if (c === sep) { rows.at(-1).push(cell); cell = ''; }
    else if (c === '\n') { rows.at(-1).push(cell.replace(/\r$/, '')); cell = ''; rows.push([]); }
    else cell += c;
  }
  rows.at(-1).push(cell);
  const [names, ...data] = rows.filter(r => r.some(c => c.trim()));
  return { names: (names || []).map(n => n.trim()), rows: data };
}
// "1.234,5" · "1,234.5" · "12%" · "300 ms"
export function number(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v ?? '').trim().replace(/\s*(%|ms|\/s(ec)?)$/i, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (s.includes(',')) s = s.replace(',', '.');
  return Number.isFinite(+s) ? +s : null;
}

const ENTITY = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENTITY[e] ?? m));
// Só elementos e atributos: é o que o showplan usa. Ignora DTD e entidades externas.
export function parseXML(text) {
  const root = { name: '', attrs: {}, children: [] }, stack = [root];
  for (const m of text.matchAll(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<!(?:[^>"]|"[^"]*")*>|<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g)) {
    if (!m[2]) continue;
    if (m[1]) { if (stack.length > 1) stack.pop(); continue; }
    const el = { name: m[2].split(':').pop(), attrs: {}, children: [] };
    for (const a of m[3].matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) el.attrs[a[1]] = decode(a[2] ?? a[3]);
    stack.at(-1).children.push(el);
    if (!m[4]) stack.push(el);
  }
  if (stack.length > 1) throw new Error('o XML está incompleto');
  return root;
}
export function* walk(el) { for (const c of el.children) { yield c; yield* walk(c); } }
export const plain = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
