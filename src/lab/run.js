// Roda uma cópia do design no motor e devolve a média dos últimos segundos. Não altera o original.
import { step } from '../engine/index.js';

// Sorteio com semente fixa: a mesma pergunta dá a mesma resposta.
export function seeded(a) { return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
export const copy = ({ nodes, edges }) => ({ nodes: nodes.map(({ id, type, name, config }) => ({ id, type, name, config: { ...config } })), edges: edges.map(({ from, to, ratio, traffic, async, why }, i) => ({ id: i, from, to, ratio, traffic: traffic || 'all', async: !!async, why })) });

// Leva a carga, os parâmetros e os pesos de um resultado (calibração, cenário) para o design serializado.
export function applyTo(design, { nodes, edges, load }) {
  const by = new Map(nodes.map(n => [n.id, n]));
  return { ...design, auto: false, load: { ...design.load, ...load }, nodes: design.nodes.map(n => ({ ...n, config: { ...by.get(n.id).config } })), edges: design.edges.map((e, i) => ({ ...e, ratio: edges[i].ratio })) };
}

const GLOBAL = ['throughput', 'errorRate', 'avg', 'p99', 'cost', 'availability', 'backlog', 'lost', 'dead', 'discarded', 'duplicated'], NODE = ['rps', 'load', 'latency', 'p99', 'errors', 'total', 'totalP99', 'success', 'backlog'];
export function run(design, load, { seconds = 60, random = seeded(7) } = {}) {
  const model = { ...copy(design), frozen: true }, ticks = Math.max(2, Math.round(seconds * 2)), tail = Math.min(20, ticks), out = Object.fromEntries(GLOBAL.map(k => [k, 0]));
  const per = new Map(model.nodes.map(n => [n.id, { id: n.id, name: n.name, type: n.type, ...Object.fromEntries(NODE.map(k => [k, 0])) }]));
  for (let i = 0; i < ticks; i++) {
    const r = step(model, { rps: load.rps, readPct: load.readPct, dt: 0.5, random });
    if (i < ticks - tail) continue;
    for (const k of GLOBAL) out[k] += r[k] / tail;
    for (const n of model.nodes) { const p = per.get(n.id); for (const k of NODE) p[k] += n.metrics[k] / tail; p.instances = n.metrics.instances; }
  }
  const nodes = [...per.values()], busy = nodes.filter(n => n.rps > 0).sort((a, b) => b.load - a.load);
  return { ...out, rps: load.rps, nodes, byId: per, bottleneck: busy[0] ?? null, ok: out.p99 <= load.p99 && out.errorRate <= load.maxErr };
}
