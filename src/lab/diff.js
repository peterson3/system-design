// Compara duas análises do mesmo repositório (ex.: main × branch).
import { analysisToDesign, defaultSelection, isOpen, parseAnalysis, reach } from '../analysis/index.js';
import { COMP_DEFS } from '../components/index.js';
import { run } from './run.js';

const LOAD = { rps: 5, readPct: 80, p99: 1e9, maxErr: 100 }; // quase sem carga: mede o custo de uma requisição
const fileOf = n => (n.source || '').replace(/:\d+$/, ''), keyOf = n => `${n.type}|${n.name}|${fileOf(n)}`;
const LABEL = { rows: 'registros na tabela', access: 'acesso', joins: 'joins', returned: 'linhas retornadas', executions: 'execuções por chamada', timeout: 'timeout', lock: 'lock', cartesian: 'multiplicação de linhas', tracking: 'change tracking', retries: 'retries' };

function index(a) {
  const nodes = new Map(), found = new Map();
  for (const n of a.nodes.values()) {
    nodes.set(keyOf(n), n);
    for (const f of (n.findings || []).filter(isOpen)) { const k = `${f.rule}|${f.file}|${n.name}`; (found.get(k) || found.set(k, []).get(k)).push({ ...f, node: n.name }); }
  }
  return { nodes, found };
}
// O mesmo trecho aparece em vários nós; conta uma vez.
const once = list => [...new Map(list.map(f => [`${f.rule}|${f.file}|${f.line}`, f])).values()].sort((a, b) => ['alta', 'media', 'baixa'].indexOf(a.severity) - ['alta', 'media', 'baixa'].indexOf(b.severity));
const extra = (from, to) => once([...from].flatMap(([k, list]) => list.slice(to.get(k)?.length || 0)));

function cost(a, entry) {
  const d = analysisToDesign(a, new Map([[entry.id, 1]])), r = run(d, LOAD, { seconds: 10, random: () => 0.5 }), trips = r.nodes.filter(n => ['sql', 'nosql'].includes(COMP_DEFS[n.type].cat)).reduce((s, n) => s + n.rps, 0) / LOAD.rps;
  return { ms: r.nodes.find(n => n.name === entry.label && n.type === 'endpoint')?.total ?? r.avg, trips };
}
export function compareAnalyses(before, after, { limit = 60 } = {}) {
  const a = parseAnalysis(before), b = parseAnalysis(after), A = index(a), B = index(b), names = x => new Map(x.entries.map(e => [e.label, e])), ea = names(a), eb = names(b);
  const changed = [];
  for (const [k, n] of B.nodes) {
    const old = A.nodes.get(k); if (!old) continue;
    const keys = Object.keys(LABEL).filter(p => String(old.config[p] ?? '') !== String(n.config[p] ?? ''));
    if (keys.length) changed.push({ name: n.name, type: n.type, source: n.source, changes: keys.map(p => ({ key: LABEL[p], from: old.config[p] ?? '—', to: n.config[p] ?? '—' })) });
  }
  const pick = (from, to) => [...from].filter(([k]) => !to.has(k)).map(([, n]) => ({ name: n.name, type: n.type, source: n.source || '' }));
  const impact = [...eb.values()].filter(e => e.kind === 'http' && ea.has(e.label)).slice(0, limit).map(e => { const x = cost(a, ea.get(e.label)), y = cost(b, e); return { entry: e.label, beforeMs: x.ms, afterMs: y.ms, beforeTrips: x.trips, afterTrips: y.trips }; })
    .filter(i => Math.abs(i.afterMs - i.beforeMs) > Math.max(1, i.beforeMs * 0.05) || Math.abs(i.afterTrips - i.beforeTrips) > 0.05).sort((x, y) => (y.afterMs - y.beforeMs) - (x.afterMs - x.beforeMs));
  return {
    repo: b.repo, entries: { added: [...eb.keys()].filter(k => !ea.has(k)), removed: [...ea.keys()].filter(k => !eb.has(k)) },
    nodes: { added: pick(B.nodes, A.nodes), removed: pick(A.nodes, B.nodes), changed }, findings: { added: extra(B.found, A.found), fixed: extra(A.found, B.found) }, impact,
  };
}
// Entradas novas ou que passam por algo que mudou; sem nenhuma, a seleção de sempre.
export function touchedSelection(a, diff, limit = 12) {
  const names = new Set([...diff.nodes.added, ...diff.nodes.changed].map(n => `${n.type}|${n.name}`).concat(diff.findings.added.map(f => f.node))), hit = new Set([...a.nodes].filter(([, n]) => names.has(`${n.type}|${n.name}`) || names.has(n.name)).map(([id]) => id));
  const list = a.entries.filter(e => [...reach([e.node], a.out)].some(id => hit.has(id))).sort((x, y) => x.size - y.size).slice(0, limit);
  return list.length ? new Map(list.map(e => [e.id, e.weight || 1])) : defaultSelection(a);
}
// Marca no design o que é novo e o que mudou.
export function markChanges(design, diff) {
  const added = new Set(diff.nodes.added.map(n => `${n.type}|${n.name}`)), changed = new Set(diff.nodes.changed.map(n => `${n.type}|${n.name}`));
  design.nodes.forEach(n => { const k = `${n.type}|${n.name}`; n.change = added.has(k) ? 'novo' : changed.has(k) ? 'mudou' : ''; });
  return design;
}
export const failsOn = (diff, severity) => { const order = ['alta', 'media', 'baixa'], max = order.indexOf(severity); return diff.findings.added.filter(f => order.indexOf(f.severity) <= max); };

const ms = v => `${v < 10 ? v.toFixed(1).replace('.', ',') : Math.round(v)} ms`, cell = s => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
export function diffMarkdown(d) {
  const out = [`# Mudanças em ${d.repo}`, ''], list = (title, items) => { if (items.length) out.push(`## ${title}`, '', ...items.slice(0, 40).map(i => `- ${i}`), ...(items.length > 40 ? [`- e mais ${items.length - 40}`] : []), ''); };
  list(`🔴 Problemas novos (${d.findings.added.length})`, d.findings.added.map(f => `**${f.severity}** \`${f.file}:${f.line}\` ${f.message} → ${f.fix}`));
  list(`✅ Problemas resolvidos (${d.findings.fixed.length})`, d.findings.fixed.map(f => `**${f.severity}** \`${f.file}\` ${f.message}`));
  if (d.impact.length) out.push('## Efeito estimado por requisição', '', '| Endpoint | Latência antes | depois | Idas ao banco antes | depois |', '|---|---|---|---|---|', ...d.impact.slice(0, 40).map(i => `| ${cell(i.entry)} | ${ms(i.beforeMs)} | ${ms(i.afterMs)} | ${+i.beforeTrips.toFixed(1)} | ${+i.afterTrips.toFixed(1)} |`), '');
  list('Endpoints novos', d.entries.added); list('Endpoints removidos', d.entries.removed);
  list('Queries e integrações novas', d.nodes.added.filter(n => ['dbquery', 'httpcall'].includes(n.type)).map(n => `${n.name} \`${n.source}\``));
  list('Alterados', d.nodes.changed.map(n => `${n.name}: ${n.changes.map(c => `${c.key} ${c.from} → ${c.to}`).join('; ')}`));
  if (out.length === 2) out.push('Nenhuma mudança relevante de arquitetura ou performance.', '');
  out.push('_Análise estática com latências simuladas: use para comparar, não como medição._', '');
  return out.join('\n');
}
