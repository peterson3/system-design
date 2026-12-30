// Busca nos livros sem IA: BM25 em que cada conceito vale como uma palavra, com os nomes em português e inglês.
import { plain } from '../lab/text.js';
import { CONCEPTS } from './terms.js';

const STOP = new Set('a o os as um uma de do da dos das em no na nos nas por para com sem que se e ou ao aos mais menos como qual quais quando onde este esta isso ser sao tem ter foi vai meu minha sobre entre cada ja nao sim muito the an of to in on for with without and or is are be by as at it this that from how what when where which do does can should i my we you use using'.split(' '));
// plural e final em "e": junta caches/cache, índices/índice, queries/query, partições/partição
const stem = w => { if (w.length < 4 || /\d/.test(w)) return w; const s = w.replace(/coes$/, 'cao').replace(/oes$/, 'ao').replace(/ies$/, 'y').replace(/([^su])s$/, '$1'); return s.length > 3 ? s.replace(/e$/, '') : s; };
const words = text => plain(text).match(/[a-z0-9]+/g) || [], tokens = text => words(text).map(stem);
const phrases = new Map(Object.entries(CONCEPTS).map(([id, list]) => [id, list.map(tokens)]));

export function buildIndex(books) {
  const items = [], post = new Map();
  for (const book of books) for (const x of book.passages) {
    const list = tokens(`${x.s} ${x.t}`), at = items.length;
    items.push({ book, x, list }); for (const t of new Set(list)) (post.get(t) || post.set(t, []).get(t)).push(at);
  }
  return { items, post, mean: items.reduce((s, i) => s + i.list.length, 0) / (items.length || 1), memo: new Map() };
}
const count = (list, phrase) => { let n = 0; for (let i = list.indexOf(phrase[0]); i >= 0; i = list.indexOf(phrase[0], i + 1)) if (phrase.every((w, k) => list[i + k] === w)) n++; return n; };
// quantas vezes o conceito aparece em cada trecho
function hits(index, group) {
  const key = group.map(p => p.join(' ')).join('|'); if (index.memo.has(key)) return index.memo.get(key);
  const out = new Map();
  for (const p of group) { const rare = p.map(w => index.post.get(w) || []).sort((a, b) => a.length - b.length)[0]; for (const at of rare) { const n = count(index.items[at].list, p); if (n) out.set(at, (out.get(at) || 0) + n); } }
  if (index.memo.size > 500) index.memo.clear(); index.memo.set(key, out); return out;
}
// "fila sem DLQ" → conceitos conhecidos (as frases mais longas primeiro) e as palavras que sobrarem
export function queryOf(text) {
  let list = tokens(text); const groups = [], used = new Set();
  const known = [...phrases].flatMap(([id, ps]) => ps.map(p => [id, p])).sort((a, b) => b[1].length - a[1].length);
  for (const [id, p] of known) if (count(list, p)) { if (!used.has(id)) { used.add(id); groups.push({ id, phrases: phrases.get(id) }); } const i = list.findIndex((_, k) => p.every((w, j) => list[k + j] === w)); if (i >= 0) list = [...list.slice(0, i), '\u0000', ...list.slice(i + p.length)]; }
  const stop = new Set([...STOP].map(stem)); for (const w of new Set(list)) if (w.length > 1 && !stop.has(w)) groups.push({ id: w, phrases: [[w]] });
  return groups;
}
export const conceptQuery = ids => ids.filter(id => phrases.has(id)).map((id, i) => ({ id, phrases: phrases.get(id), must: i === 0, weight: i ? 0.5 : 1 }));

// must: o trecho precisa tratar do assunto, e não só citar a palavra uma vez
const ENOUGH = 2;
export function searchBooks(index, query, { limit = 8, perBook = limit, skip } = {}) {
  const groups = typeof query === 'string' ? queryOf(query) : query, score = new Map(), found = new Map(), N = index.items.length; let must = null;
  for (const g of groups) {
    const h = hits(index, g.phrases), idf = Math.log(1 + (N - h.size + 0.5) / (h.size + 0.5)); if (g.must) must = h;
    for (const [at, n] of h) { score.set(at, (score.get(at) || 0) + (g.weight ?? 1) * idf * (n * 2.2) / (n + 1.2 * (0.25 + 0.75 * index.items[at].list.length / index.mean))); found.set(at, [...(found.get(at) || []), g.id]); }
  }
  const out = [], books = new Map(), best = [...score].filter(([at]) => !must || must.get(at) >= ENOUGH).sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  for (const [at, value] of best) {
    const { book, x } = index.items[at]; if (value < best[0][1] * 0.35 || out.length >= limit) break;
    // páginas vizinhas costumam repetir o assunto: traz outra parte do livro
    if (skip?.has(x) || (books.get(book.id) || 0) >= perBook || out.some(o => o.bookId === book.id && Math.abs(o.page - x.p) < 2)) continue;
    books.set(book.id, (books.get(book.id) || 0) + 1); out.push({ bookId: book.id, book: book.title, page: x.p, section: x.s, text: x.t, score: +value.toFixed(2), matched: found.get(at), passage: x });
  }
  return out;
}
// Pedaços do texto, marcando as palavras buscadas: [[texto, marcado]]
export function marks(text, query) {
  const groups = (typeof query === 'string' ? queryOf(query) : query).flatMap(g => g.phrases), parts = [...text.matchAll(/[\p{L}\p{N}]+/gu)], list = parts.map(m => stem(plain(m[0]))), on = [];
  for (const p of groups) for (let i = 0; i < list.length; i++) if (p.every((w, k) => list[i + k] === w)) on.push([parts[i].index, parts[i + p.length - 1].index + parts[i + p.length - 1][0].length]);
  const out = []; let at = 0; for (const [a, b] of on.sort((x, y) => x[0] - y[0] || y[1] - x[1])) { if (a < at) continue; if (a > at) out.push([text.slice(at, a), false]); out.push([text.slice(a, b), true]); at = b; }
  if (at < text.length) out.push([text.slice(at), false]); return out;
}
// A janela com mais palavras buscadas, em volta de frases inteiras quando dá.
export function excerpt(text, query, max = 420) {
  if (text.length <= max) return text;
  let at = 0; const pos = []; for (const [t, on] of marks(text, query)) { if (on) pos.push(at); at += t.length; }
  const best = pos.reduce((a, p) => { const n = pos.filter(q => q >= p && q < p + max * 0.7).length; return n > a.n ? { n, p } : a; }, { n: 0, p: 0 }).p;
  const before = text.slice(0, best), from = Math.max(before.lastIndexOf('. ') + 1, before.length - 160, 0), start = from && !/\s/.test(text[from - 1]) ? text.indexOf(' ', from) : from, cut = text.slice(start, start + max), last = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '));
  return (start > 1 && !/[.?!]\s*$/.test(text.slice(0, start + 1)) ? '… ' : '') + (start + max >= text.length ? cut : last > max * 0.5 ? cut.slice(0, last + 1) : cut.slice(0, cut.lastIndexOf(' ')) + ' …').trim();
}
