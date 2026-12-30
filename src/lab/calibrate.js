// Ajusta o design às medições: latência (calib), cauda, erro e pesos dos endpoints.
import { COMP_DEFS } from '../components/index.js';
import { matchNode } from './measurements.js';
import { copy, run } from './run.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v)), still = () => 0.5; // sem oscilação
const seen = (r, id) => (id === 0 ? { avg: r.avg, p99: r.p99, errorPct: r.errorRate } : (n => ({ avg: n.total, p99: n.totalP99, errorPct: (1 - n.success) * 100 }))(r.byId.get(id)));

// links: { nome da medição: id do componente }, para o que não casa sozinho
export function pair(design, m, links = {}) {
  const items = [], unmatched = [];
  for (const i of m.items) {
    const node = Object.hasOwn(links, i.name) ? design.nodes.find(n => n.id === links[i.name]) : matchNode(design.nodes, i.name);
    if (node && !items.some(x => x.id === node.id)) items.push({ ...i, id: node.id, node: node.name }); else unmatched.push(i.name);
  }
  if (!items.length && m.global.avg != null) items.push({ ...m.global, name: 'Total', id: 0, node: 'Internet' });
  return { items, unmatched };
}
function loadOf(design, m, items) {
  const entries = items.filter(i => i.id && design.nodes.find(n => n.id === i.id).type === 'endpoint' && i.rps != null);
  return { ...design.load, rps: m.global.rps ?? (entries.length ? entries.reduce((s, i) => s + i.rps, 0) : design.load.rps) };
}
const gap = (sim, real) => (real > 0 ? Math.abs(sim - real) / real * 100 : 0);
export function compare(design, load, items) {
  const r = run(design, load, { seconds: 40, random: still }), rows = items.map(i => ({ id: i.id, name: i.name, node: i.node, measured: { avg: i.avg, p99: i.p99 ?? null, errorPct: i.errorPct ?? null }, simulated: seen(r, i.id) }));
  return { rows, gapPct: rows.reduce((s, x) => s + gap(x.simulated.avg, x.measured.avg), 0) / Math.max(1, rows.length) };
}

// Componentes que explicam a medição: do medido para baixo, até o próximo medido.
function scope(model, id, measured) {
  const out = new Set(id ? [id] : []), stack = [id];
  while (stack.length) {
    const at = stack.pop(), node = model.nodes.find(n => n.id === at);
    for (const e of model.edges) if (e.from === at && !e.async && !COMP_DEFS[node?.type]?.buffer && !measured.has(e.to) && !out.has(e.to)) { out.add(e.to); stack.push(e.to); }
  }
  return out;
}

export function calibrate(design, m, { links, rounds = 40 } = {}) {
  const { items, unmatched } = pair(design, m, links);
  if (!items.length) throw new Error(`nenhuma medição corresponde a um componente: ${unmatched.slice(0, 5).join(', ')}`);
  const load = loadOf(design, m, items), before = compare(design, load, items), model = { ...copy(design) }, byId = new Map(model.nodes.map(n => [n.id, n]));

  // pesos: a parte real do tráfego de cada endpoint
  for (const i of items) {
    const into = model.edges.filter(e => e.to === i.id), first = into.length === 1 && byId.get(i.id)?.type === 'endpoint' && i.rps != null ? into[0] : null;
    if (first && (first.from === 0 || model.edges.some(e => e.from === 0 && e.to === first.from))) first.ratio = +(i.rps / load.rps * 100).toPrecision(4);
  }
  const measured = new Set(items.map(i => i.id)), scopes = new Map(items.map(i => [i.id, scope(model, i.id, measured)]));
  for (let k = 0; k < rounds; k++) {
    const r = run(model, load, { seconds: 15, random: still }), lat = new Map(), tail = new Map();
    const push = (map, id, w, f) => { const a = map.get(id) || map.set(id, [0, 0]).get(id); a[0] += w; a[1] += w * Math.log(f); };
    for (const i of items) {
      const sim = seen(r, i.id), rps = i.id ? r.byId.get(i.id).rps : load.rps, mine = [...scopes.get(i.id)].map(id => r.byId.get(id)).filter(n => n.rps > 0).map(n => [n.id, n.latency * n.rps / Math.max(rps, 1e-9)]);
      const own = Math.min(sim.avg, mine.reduce((s, [, w]) => s + w, 0)), rest = sim.avg - own;
      if (own > 0) { const f = clamp(Math.max(i.avg - rest, i.avg * 0.01) / own, 0.2, 5); mine.forEach(([id, w]) => push(lat, id, w + 1e-9, f)); }
      if (i.p99 != null && sim.p99 > sim.avg) { const f = clamp(Math.max(i.p99 - i.avg, 0.01) / (sim.p99 - sim.avg), 0.3, 3); mine.forEach(([id, w]) => push(tail, id, w + 1e-9, f)); }
      if (i.errorPct != null) {
        if (sim.errorPct > i.errorPct) scopes.get(i.id).forEach(id => { const c = byId.get(id).config; c.errorRate *= i.errorPct / sim.errorPct; });
        else { const at = byId.get(i.id || model.edges.find(e => e.from === 0)?.to); if (at) at.config.errorRate = clamp(at.config.errorRate + i.errorPct - sim.errorPct, 0, 100); }
      }
    }
    for (const [id, [w, s]] of lat) { const c = byId.get(id).config; c.calib = clamp(c.calib * Math.exp(s / w), 0.001, 1000); }
    for (const [id, [w, s]] of tail) { const c = byId.get(id).config; c.tail = clamp(1 + (Math.max(c.tail, 1.01) - 1) * Math.exp(s / w), 1, 50); }
  }
  const digits = v => +v.toPrecision(4);
  model.nodes.forEach(n => { for (const k of ['calib', 'tail', 'errorRate']) n.config[k] = digits(n.config[k]); });
  const after = compare(model, load, items), old = new Map(design.nodes.map(n => [n.id, n]));
  const changed = model.nodes.flatMap(n => ['calib', 'tail', 'errorRate'].filter(k => Math.abs(n.config[k] - old.get(n.id).config[k]) > 0.005 * Math.max(1, old.get(n.id).config[k])).map(k => ({ id: n.id, name: n.name, key: k, from: old.get(n.id).config[k], to: n.config[k] })));
  return { source: m.source, load, unmatched, changed, noP99: items.every(i => i.p99 == null), gapBefore: before.gapPct, gapAfter: after.gapPct, rows: after.rows.map((r, i) => ({ ...r, before: before.rows[i].simulated })), nodes: model.nodes, edges: model.edges };
}
// Confere o design contra outra medição, sem ajustar nada.
export function check(design, m, links) {
  const { items, unmatched } = pair(design, m, links);
  if (!items.length) throw new Error('nenhuma medição corresponde a um componente');
  const load = loadOf(design, m, items);
  return { source: m.source, load, unmatched, ...compare(design, load, items) };
}
