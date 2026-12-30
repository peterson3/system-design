// Avaliação do desenho inteiro ou de um use case: as regras apontam o que olhar e os livros dizem por quê.
import { isOpen } from '../analysis/index.js';
import { COMP_DEFS } from '../components/index.js';
import { allHints } from '../lab/hints.js';
import { run } from '../lab/run.js';
import { conceptQuery, excerpt, queryOf, searchBooks } from './search.js';
import { CONCEPTS, CONCEPT_LABELS, DIMENSIONS, RULE_TOPICS, TYPE_TOPICS } from './terms.js';

const big = v => Math.round(v).toLocaleString('pt-BR'), topicsOf = n => TYPE_TOPICS[n.type] || TYPE_TOPICS[COMP_DEFS[n.type].cat] || [], ms = v => (v < 10 ? `${+(+v).toPrecision(2)} ms`.replace('.', ',') : `${big(v)} ms`);
// O que pode ser avaliado sozinho: use cases, endpoints ou, sem eles, os serviços.
export function scopesOf(design) {
  const of = f => design.nodes.filter(f), list = of(n => ['usecase', 'endpoint'].includes(n.type));
  return (list.length ? list.sort((a, b) => (a.type === b.type ? 0 : a.type === 'usecase' ? -1 : 1)) : of(n => ['compute', 'dotnet'].includes(COMP_DEFS[n.type].cat))).map(n => ({ id: n.id, name: n.name, kind: COMP_DEFS[n.type].label }));
}
function reach(design, id) { const seen = new Set([id]); for (const x of seen) design.edges.forEach(e => { if (e.from === x) seen.add(e.to); }); return seen; }
const BROAD = new Set(['latencia', 'capacidade', 'microsservico', 'disponibilidade', 'escala']);
const GOOD = [
  [n => n.config.dlq === true, 'tem DLQ para mensagens com defeito'], [n => n.config.retries > 0 && n.config.breaker, 'repete com circuit breaker'], [n => n.config.outbox === true, 'publica com outbox'], [n => n.config.idempotent === true, 'consome sem duplicar efeito'],
  [n => ['sql', 'nosql'].includes(COMP_DEFS[n.type].cat) && n.config.replicas > 0, 'banco com réplica'], [n => n.config.autoscale === true, 'escala sozinho'],
];

export function evaluate(design, index, { scope = null, perTopic = 2, limit = 14 } = {}) {
  const target = scope === null ? null : design.nodes.find(n => n.id === scope); if (scope !== null && !target) throw new Error('o componente a avaliar não está no desenho');
  if (!design.nodes.length) throw new Error('não há nada no desenho para avaliar');
  const inside = target ? reach(design, scope) : new Set(design.nodes.map(n => n.id)), nodes = design.nodes.filter(n => inside.has(n.id)), topics = [];
  const add = (dimension, level, title, on, query, extra = {}) => topics.push({ dimension, level, title, nodes: on.map(n => ({ id: n.id, name: n.name })), query, ...extra });

  const r = run(design, design.load, { seconds: 20 }), L = design.load, busy = nodes.map(n => r.byId.get(n.id)).filter(m => m.rps > 0 && !COMP_DEFS[m.type].buffer).sort((a, b) => b.load - a.load)[0], own = target && r.byId.get(scope), p99 = target ? own.totalP99 : r.p99, wrong = target ? own.rps > 0 && (1 - own.success) * 100 : r.errorRate;
  const late = p99 > L.p99, failing = !target && wrong > L.maxErr;
  if (late || failing || busy?.load >= 70) add('desempenho', late || failing || busy.load >= 90 ? 'atencao' : 'ideia', `${[late && `P99 simulado de ${ms(p99)}, acima da meta de ${ms(L.p99)}`, failing && `${wrong.toFixed(1).replace('.', ',')}% de erro simulado`, busy && `o mais carregado é ${busy.name}, com ${busy.load > 200 ? `${big(busy.load / 100)} vezes o que aguenta` : `${big(busy.load)}% de carga`}`].filter(Boolean).join('; ')}.`.replace(/^o/, 'O'), busy ? [busy] : [], conceptQuery([...new Set([...(busy ? topicsOf(busy) : []), 'capacidade', 'latencia'])]), { simulated: true });
  for (const h of allHints(design)) { const on = h.nodes.filter(n => inside.has(n.id)); if (!on.length && (target || h.nodes.length)) continue; const [dimension = 'operacao', ...ids] = RULE_TOPICS[h.rule] || []; add(dimension, h.level, h.text, on, conceptQuery(ids), { rule: h.rule }); }
  const seen = new Map(); for (const n of nodes) for (const f of n.findings || []) if (isOpen(f) && ['alta', 'media'].includes(f.severity)) { const g = seen.get(f.rule) || seen.set(f.rule, { f, on: new Map(), where: new Set() }).get(f.rule); g.on.set(n.id, n); if (f.file) g.where.add(`${f.file}${f.line ? `:${f.line}` : ''}`); if (f.severity === 'alta') g.f = f; }
  for (const { f, on, where } of seen.values()) { const known = queryOf(`${f.message} ${f.fix || ''}`).filter(g => CONCEPTS[g.id]).slice(0, 3).map(g => g.id); add('codigo', f.severity === 'alta' ? 'atencao' : 'ideia', f.message, [...on.values()], conceptQuery(known), { rule: f.rule, fix: f.fix, where: [...where].slice(0, 5), review: f.review?.verdict || 'a confirmar' }); }

  const rank = t => (t.level === 'atencao' ? 0 : 1), order = topics.sort((a, b) => rank(a) - rank(b)), kept = order.slice(0, limit), used = new Set();
  const cite = (query, n) => { if (!index?.items.length || !query.length) return []; const search = q => searchBooks(index, q, { limit: n, perBook: Math.max(1, n - 1), skip: used });
    // se o livro não trata do assunto principal, vale outro assunto da mesma regra, desde que não seja genérico
    let found = search(query); for (const g of query.slice(1)) if (!found.length && !BROAD.has(g.id)) found = search(conceptQuery([g.id]));
     found.forEach(x => used.add(x.passage)); return found.map(({ passage, score, matched, ...x }) => ({ ...x, quote: excerpt(x.text, query) })); };
  kept.forEach(t => { t.passages = cite(t.query, perTopic); });
  // sem nada a apontar, ou com espaço: o que os livros dizem sobre as peças usadas
  const about = [...new Set(nodes.flatMap(n => topicsOf(n).slice(0, 1)))].filter(id => !kept.some(t => t.query[0]?.id === id)).slice(0, 4).map(id => { const query = conceptQuery([id]); return { topic: CONCEPT_LABELS[id] || CONCEPTS[id][0], query, passages: cite(query, 1) }; }).filter(x => x.passages.length);
  const good = GOOD.map(([is, text]) => ({ text, nodes: nodes.filter(is).map(n => n.name) })).filter(g => g.nodes.length);
  const dimensions = Object.entries(DIMENSIONS).map(([id, label]) => { const mine = order.filter(t => t.dimension === id); return { id, label, attention: mine.filter(t => t.level === 'atencao').length, ideas: mine.filter(t => t.level === 'ideia').length }; });
  return { scope: target ? target.name : 'Design inteiro', components: nodes.length, p99, target: L.p99, rps: target ? own.rps : L.rps, dimensions, topics: kept, more: order.length - kept.length, about, good, unsupported: kept.filter(t => !t.passages.length).length, books: index ? new Set(index.items.map(i => i.book.id)).size : 0 };
}
export function evaluationSentence(e) {
  const n = e.dimensions.reduce((s, d) => s + d.attention, 0), worst = [...e.dimensions].sort((a, b) => b.attention - a.attention)[0], many = (v, one, all) => `${v} ${v === 1 ? one : all}`;
  return `${n ? `${many(n, 'ponto de atenção', 'pontos de atenção')}${worst.attention ? `, mais em ${worst.label.toLowerCase()}` : ''}.` : 'Nenhum ponto de atenção pelas regras conhecidas.'} P99 simulado de ${ms(e.p99)}, para uma meta de ${ms(e.target)}.${e.books ? ` ${many(e.topics.length - e.unsupported, 'ponto tem', 'pontos têm')} trechos nos livros.` : ''}`;
}
export function evaluationMarkdown(title, e) {
  const line = s => String(s).replace(/</g, '&lt;').replace(/\s+/g, ' ').trim(), quote = x => [`  > ${line(x.quote)}`, `  > — ${line(x.book)}, pág. ${x.page} do PDF${x.section ? `, “${line(x.section)}”` : ''}`, ''], out = [`# Avaliação de ${line(title || 'design')}: ${line(e.scope)}`, '', line(evaluationSentence(e)), ''];
  for (const d of e.dimensions) { const mine = e.topics.filter(t => t.dimension === d.id); if (mine.length) out.push(`## ${d.label}`, '', ...mine.flatMap(t => [`- ${t.level === 'atencao' ? '⚠️' : '💡'} ${line(t.title)}${t.nodes.length ? ` _(${line(t.nodes.slice(0, 4).map(n => n.name).join(', '))}${t.nodes.length > 4 ? '…' : ''})_` : ''}${t.fix ? ` ${line(t.fix)}` : ''}`, '', ...t.passages.flatMap(quote)])); }
  if (e.good.length) out.push('## O que já ajuda', '', ...e.good.map(g => `- ${g.text}: ${line(g.nodes.slice(0, 5).join(', '))}${g.nodes.length > 5 ? '…' : ''}`), '');
  if (e.about.length) out.push('## Para ler sobre as peças usadas', '', ...e.about.flatMap(a => [`- ${a.topic}`, '', ...a.passages.flatMap(quote)]));
  return [...out, '_As regras são gerais e os trechos foram escolhidos por palavras, sem IA: confira no livro se o contexto é o mesmo._', ''].join('\n').replace(/\n{3,}/g, '\n\n');
}
