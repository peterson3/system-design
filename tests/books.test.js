// Livros em PDF: leitura, busca em dois idiomas e avaliação do desenho.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analysisToDesign, defaultSelection, parseAnalysis } from '../src/analysis/index.js';
import { bookInfo, checkBook, passagesOf, readPdf } from '../src/books/pdf.js';
import { evaluate, evaluationMarkdown, scopesOf } from '../src/books/evaluate.js';
import { buildIndex, conceptQuery, excerpt, marks, queryOf, searchBooks } from '../src/books/search.js';
import { CONCEPTS, DIMENSIONS, RULE_TOPICS, TYPE_TOPICS } from '../src/books/terms.js';
import { CATEGORIES } from '../src/components/categories.js';
import { COMP_DEFS } from '../src/components/index.js';
import { parseDesign } from '../src/design.js';
import { EXAMPLES, openingDesign } from '../src/examples/index.js';
import { DEFAULT_LOAD } from '../src/state.js';
import { BOOK, makePdf } from './pdf.js';

const full = d => { const p = parseDesign(d); return { version: 1, ...p, load: { ...DEFAULT_LOAD, ...p.load } }; };
const orders = () => { const a = parseAnalysis(JSON.parse(fs.readFileSync(new URL('../src/analysis/sample.json', import.meta.url), 'utf8'))); return full(analysisToDesign(a, defaultSelection(a))); };
const book = await readPdf(makePdf(BOOK), { name: 'C:\\livros\\meu_livro.pdf' }), index = buildIndex([book]);

test('PDF: página, seção e acentos; sumário fica de fora', () => {
  assert.equal(book.title, 'meu livro'); assert.equal(book.pages, 4); assert.deepEqual(book.passages.map(x => [x.p, x.s]), [[1, 'Reliable messaging'], [2, 'Stability patterns'], [4, 'Índices no banco']]);
  assert.match(book.passages[2].t, /Um índice que cobre/); assert.equal(bookInfo(book).language, 'en'); assert.deepEqual(checkBook(JSON.parse(JSON.stringify(book))), book);
});
test('PDF: o mesmo arquivo tem o mesmo id; o que não serve é recusado com motivo', async () => {
  assert.equal((await readPdf(makePdf(BOOK), { name: 'x.pdf' })).id, book.id);
  await assert.rejects(readPdf(makePdf([[], [], []]), {}), /só imagens/); await assert.rejects(readPdf(new TextEncoder().encode('oi'), {}), /não é um PDF/);
  for (const bad of [null, {}, { ...book, id: '../../x' }, { ...book, passages: [] }]) assert.throws(() => checkBook(bad), /inválido/);
});
test('trechos: junta palavra partida, tira cabeçalho repetido e link', () => {
  const page = i => [{ text: `Livro | ${i}`, size: 9 }, { text: `Texto número ${'abcdefgh'[i]} sobre a consis-`, size: 10 }, { text: `tência dos dados ${'abcdefgh'[i]}, com frases longas o bastante para valer um trecho inteiro.`, size: 10 }], [first, ...rest] = passagesOf([0, 1, 2, 3, 4, 5].map(page));
  const all = [first, ...rest].map(x => x.t).join(' '); assert.match(all, /consistência/); assert(!/Livro \|/.test(all));
  assert.equal(passagesOf([[{ text: 'Veja https://a.com/x e https://b.com/y e também https://c.com/z para ler mais sobre o assunto em outro lugar.', size: 10 }]]).length, 0);
});
test('busca: pergunta em português acha o livro em inglês, e o contrário', () => {
  assert.equal(searchBooks(index, 'gravar o evento com outbox')[0].page, 1); assert.equal(searchBooks(index, 'disjuntor')[0].page, 2); assert.equal(searchBooks(index, 'execution plan')[0].page, 4);
  assert.deepEqual(searchBooks(index, 'zzz nada'), []); assert.deepEqual(searchBooks(buildIndex([]), 'outbox'), []);
  assert.deepEqual(queryOf('o retry sem circuit breaker').map(g => g.id).sort(), ['breaker', 'retry']);
});
test('busca: citar exige que o trecho trate do assunto', () => {
  const one = text => buildIndex([{ ...book, passages: [{ p: 1, s: '', t: text }] }]), q = conceptQuery(['outbox']);
  assert.equal(searchBooks(one('Também existe o outbox, que não veremos aqui neste texto.'), q).length, 0); assert.equal(searchBooks(one('O outbox guarda o evento. O outbox evita a perda.'), q).length, 1);
});
test('trecho curto: guarda o texto e marca as palavras certas', () => {
  const text = `${'Nada a ver com isto. '.repeat(40)}O índice evita a varredura. ${'Fim de papo aqui. '.repeat(40)}`, cut = excerpt(text, 'índices', 200);
  assert(cut.length <= 204 && /O índice evita/.test(cut)); assert.equal(marks(text, 'índices').map(m => m[0]).join(''), text); assert.deepEqual(marks(text, 'índices').filter(m => m[1]).map(m => m[0]), ['índice']);
});
test('conceitos: toda regra, tipo e dimensão aponta para algo que existe', () => {
  for (const [rule, [dimension, ...ids]] of Object.entries(RULE_TOPICS)) { assert(DIMENSIONS[dimension], rule); ids.forEach(id => assert(CONCEPTS[id], `${rule}: ${id}`)); }
  for (const [k, ids] of Object.entries(TYPE_TOPICS)) { assert(COMP_DEFS[k] || CATEGORIES.some(c => c.id === k), k); ids.forEach(id => assert(CONCEPTS[id], id)); } CATEGORIES.forEach(c => assert(TYPE_TOPICS[c.id], c.id));
  const used = new Set([...fs.readFileSync(new URL('../src/lab/hints.js', import.meta.url), 'utf8').matchAll(/(?:'(?:atencao|ideia)', |rule: )'([a-z0-9-]+)'/g)].map(m => m[1])); assert(used.size > 25); for (const r of used) assert(RULE_TOPICS[r], r);
});
test('avaliação: use case só olha o que ele alcança, e cita livro e página', () => {
  const d = orders(), before = JSON.stringify(d), all = evaluate(d, index), s = scopesOf(d).find(x => x.name === 'GetOrderHandler'), one = evaluate(d, index, { scope: s.id });
  assert(one.components < all.components); assert.equal(one.scope, 'GetOrderHandler'); assert(all.topics.some(t => t.passages.some(p => p.page === 2))); assert(all.topics.flatMap(t => t.passages).every(p => p.book === 'meu livro' && p.quote));
  const pages = all.topics.flatMap(t => t.passages.map(p => p.page)); assert.equal(new Set(pages).size, pages.length); // não repete o trecho
  const md = evaluationMarkdown(d.title, all); assert.match(md, /meu livro, pág\. 2 do PDF/); assert(!/undefined|NaN/.test(md)); assert.equal(JSON.stringify(d), before); assert.throws(() => evaluate(d, index, { scope: 9999 }), /não está/);
});
test('avaliação: funciona sem livros e em todos os exemplos', () => {
  for (const e of EXAMPLES) { const d = full(openingDesign(e)), r = evaluate(d, null); assert.equal(r.books, 0); assert(!/undefined|NaN|Infinity/.test(evaluationMarkdown(d.title, r)), e.id); for (const s of scopesOf(d).slice(0, 2)) evaluate(d, index, { scope: s.id }); }
});
