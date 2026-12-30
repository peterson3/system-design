// Cenários salvos dentro do design e a comparação lado a lado, na mesma carga e com a mesma meta.
import { COMP_DEFS } from '../components/index.js';
import { applyFixes, money } from './advise.js';
import { maxLoad, target } from './capacity.js';
import { run } from './run.js';

export const MAX_SCENARIOS = 8;
export const bare = ({ scenarios, ...d }) => d;
export function addScenario(list, name, design) {
  const title = String(name || '').trim().slice(0, 60); if (!title) throw new Error('dê um nome ao cenário');
  const rest = list.filter(s => s.name.toLowerCase() !== title.toLowerCase());
  if (rest.length >= MAX_SCENARIOS) throw new Error(`o limite é de ${MAX_SCENARIOS} cenários: exclua um antes`);
  const item = { name: title, design: structuredClone(bare(design)) }, at = list.findIndex(s => s.name.toLowerCase() === title.toLowerCase());
  return at < 0 ? [...rest, item] : list.map((s, i) => (i === at ? item : s));
}
// "Hoje", um cenário por correção e um com todas.
export function scenariosFrom(design, rows, list = []) {
  let all = addScenario(list, 'Hoje', design);
  rows.forEach(r => { all = addScenario(all, r.label, applyFixes(design, [r.id])); });
  return rows.length > 1 ? addScenario(all, 'Todas juntas', applyFixes(design, rows.map(r => r.id))) : all;
}

const show = (type, key, v) => { const p = COMP_DEFS[type].params.find(x => x.key === key); return p?.type === 'select' ? p.options.find(o => o.v === v)?.l ?? v : p?.type === 'bool' ? (v ? 'sim' : 'não') : `${(+v).toLocaleString('pt-BR', { maximumFractionDigits: 2 })}${p?.unit ? (/^[%×]/.test(p.unit) ? '' : ' ') + p.unit : ''}`; };
const label = (type, key) => COMP_DEFS[type].params.find(p => p.key === key)?.label ?? key;
export function differences(a, b) {
  const A = new Map(a.nodes.map(n => [n.id, n])), B = new Map(b.nodes.map(n => [n.id, n])), list = [], nameIn = (m, id) => (id === 0 ? 'Internet' : m.get(id)?.name ?? '?'), key = e => `${e.from}>${e.to}`;
  const same = (x, y) => x && y && x.type === y.type;
  for (const n of b.nodes) if (!same(A.get(n.id), n)) list.push(`+ ${n.name}`);
  for (const n of a.nodes) if (!same(n, B.get(n.id))) list.push(`− ${n.name}`);
  for (const n of b.nodes) { const o = A.get(n.id); if (same(o, n)) for (const k of Object.keys(n.config)) if (n.config[k] !== o.config[k]) list.push(`${n.name}: ${label(n.type, k)} ${show(n.type, k, o.config[k])} → ${show(n.type, k, n.config[k])}`); }
  const old = new Map(a.edges.map(e => [key(e), e])), now = new Map(b.edges.map(e => [key(e), e])), both = id => id === 0 || (A.has(id) && B.has(id));
  for (const e of b.edges) { const o = old.get(key(e)); if (o && o.ratio !== e.ratio) list.push(`${nameIn(B, e.from)} → ${nameIn(B, e.to)}: ${+o.ratio.toPrecision(3)}% → ${+e.ratio.toPrecision(3)}%`); else if (!o && both(e.from) && both(e.to)) list.push(`+ ligação ${nameIn(B, e.from)} → ${nameIn(B, e.to)}`); }
  for (const e of a.edges) if (!now.has(key(e)) && both(e.from) && both(e.to)) list.push(`− ligação ${nameIn(A, e.from)} → ${nameIn(A, e.to)}`);
  return list;
}

// O primeiro é a referência: dele vêm a carga, a proporção de leitura e a meta.
export function compareScenarios(items) {
  if (items.length < 2) throw new Error('são precisos ao menos dois cenários');
  const [first] = items, wanted = first.design.load, slo = target(bare(first.design)), max = maxLoad(bare(first.design), { slo, steps: 5 }).max;
  // se nem a referência aguenta, compara na carga que ela suporta
  const rps = max && max < wanted.rps ? max * 0.95 : wanted.rps, load = { ...wanted, rps };
  const rows = items.map(({ name, design }, i) => {
    const d = { ...bare(design), load }, r = run(d, load, { seconds: d.nodes.some(n => n.config.autoscale) ? 60 : 20 });
    return { name, p99: r.p99, avg: r.avg, errorPct: r.errorRate, max: i ? maxLoad(d, { slo, steps: 5, from: max || undefined }).max : max, cost: r.cost, bottleneck: r.bottleneck?.name ?? null, changes: i ? differences(first.design, design) : [] };
  });
  const cheapest = [...rows].sort((a, b) => a.cost - b.cost), ok = r => r.errorPct <= slo.maxErr && r.p99 <= slo.p99 && (r.max === null || r.max >= wanted.rps);
  return { rps, asked: wanted.rps, slo: { p99: slo.p99, maxErr: slo.maxErr, relaxed: slo.relaxed }, rows: rows.map(r => ({ ...r, ok: ok(r) })), pick: cheapest.find(ok)?.name ?? null };
}

const n = v => (v === null ? 'sem limite' : v < 10 ? (+v.toPrecision(2)).toLocaleString('pt-BR') : Math.round(v).toLocaleString('pt-BR')), cell = s => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
export function versusSentence(r) {
  if (r.pick === r.rows[0].name) return `“${r.pick}” já atende a carga de ${n(r.asked)} req/s com o menor custo.`;
  return r.pick ? `O mais barato que atende ${n(r.asked)} req/s é “${r.pick}”.` : `Nenhum cenário atende ${n(r.asked)} req/s dentro da meta. O que chega mais perto é “${[...r.rows].sort((a, b) => (b.max ?? Infinity) - (a.max ?? Infinity) || a.p99 - b.p99)[0].name}”.`;
}
export function versusMarkdown(title, r) {
  const base = r.rows[0];
  return [`# Cenários: ${title || 'design'}`, '', versusSentence(r), '', `Comparados com ${n(r.rps)} req/s${r.rps < r.asked ? `, porque “${base.name}” não aguenta os ${n(r.asked)} pedidos` : ''}. Valores simulados.`, '', '| Cenário | P99 | Erro | Capacidade | Custo/mês | Gargalo | O que muda |', '|---|---|---|---|---|---|---|',
    ...r.rows.map((x, i) => `| ${cell(x.name)} | ${n(x.p99)} ms | ${x.errorPct.toFixed(1).replace('.', ',')}% | ${n(x.max)}/s | US$ ${n(x.cost)}${i ? ` (${money(x.cost - base.cost)})` : ''} | ${cell(x.bottleneck ?? '—')} | ${cell(x.changes.slice(0, 6).join('; ') || (i ? 'nada' : 'referência'))}${x.changes.length > 6 ? ` e mais ${x.changes.length - 6}` : ''} |`), ''].join('\n');
}
