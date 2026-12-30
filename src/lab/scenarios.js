// Cenários de falha: quebra um componente por vez e compara com o funcionamento normal.
import { COMP_DEFS } from '../components/index.js';
import { copy, run } from './run.js';

const cat = n => COMP_DEFS[n.type].cat, down = n => { n.config.health = 'down'; }, slow = (n, x) => { n.config.calib = Math.min(1000, n.config.calib * x); };
const ADVICE = {
  slow: 'Defina timeouts curtos e circuit breaker em quem chama, e tire o que puder do caminho síncrono.', down: 'Dê redundância ou uma resposta alternativa (cache, valor padrão) para quem depende dele.',
  cold: 'Dimensione o banco para o cache vazio, ou aqueça o cache antes de liberar tráfego.', pod: 'Deixe folga para perder uma réplica: a carga normal deve caber em N−1.',
  consumer: 'Monitore o atraso da fila e garanta que os consumidores consigam recuperar o acumulado.', burst: 'Suba o mínimo de réplicas, use autoscaling ou limite a entrada.',
};
// Uma lista de { id, label, kind, target, apply(model, load) }
export function scenarios(design, { limit = 30 } = {}) {
  const list = [], add = (kind, n, label, apply) => list.push({ id: n ? `${kind}:${n.id}` : kind, kind, target: n?.name ?? null, label, apply });
  const to = id => design.edges.filter(e => e.to === id).map(e => e.from), node = (m, id) => m.nodes.find(n => n.id === id);
  add('burst', null, `Rajada de ${design.load.burst}×`, (m, load) => { load.rps *= design.load.burst; });
  for (const n of design.nodes) {
    const c = cat(n);
    if (['sql', 'nosql', 'data'].includes(c)) {
      // o tempo de cada query fica no nó da query, não no banco
      add('slow', n, `${n.name} 10× mais lento`, m => { slow(node(m, n.id), 10); to(n.id).forEach(id => { const q = node(m, id); if (q?.type === 'dbquery') slow(q, 10); }); });
      add('down', n, `${n.name} fora do ar`, m => down(node(m, n.id)));
    } else if (c === 'cache') {
      add('cold', n, `${n.name} vazio`, m => {
        const x = node(m, n.id); if ('cacheHit' in x.config) x.config.cacheHit = 0;
        // cache-aside: a análise registra nas conexões a chance de o cache não ter o dado (20%)
        const users = new Set(to(n.id)); m.edges.forEach(e => { if (users.has(e.from) && /cache/i.test(e.why || '')) e.ratio = e.ratio <= 20 ? e.ratio * 5 : Math.max(e.ratio, 100); });
      });
      add('down', n, `${n.name} fora do ar`, m => down(node(m, n.id)));
    } else if (c === 'ext' || c === 'ai') {
      add('slow', n, `${n.name} 10× mais lento`, m => slow(node(m, n.id), 10));
      add('down', n, `${n.name} fora do ar`, m => down(node(m, n.id)));
    } else if (COMP_DEFS[n.type].buffer) {
      design.edges.filter(e => e.from === n.id).forEach(e => { const w = design.nodes.find(x => x.id === e.to); add('consumer', w, `Consumidor ${w.name} parado`, m => down(node(m, w.id))); });
      add('down', n, `${n.name} fora do ar`, m => down(node(m, n.id)));
    } else if (['compute', 'edge'].includes(c)) {
      if (n.config.instances > 1) add('pod', n, `${n.name} perde 1 de ${n.config.instances} réplicas`, m => { const x = node(m, n.id).config; x.instances--; if (x.autoscale) { x.autoscale = false; } });
      else add('down', n, `${n.name} fora do ar`, m => down(node(m, n.id)));
    }
  }
  return list.slice(0, limit);
}

// Com o sistema já sobrecarregado, nenhuma falha faz diferença. Acha uma carga em que ele funciona, para poder comparar.
function healthy(design) {
  const fine = r => r.errorRate <= Math.max(design.load.maxErr, 1) && !(r.bottleneck?.load > 95);
  let load = design.load, base = run(design, load);
  for (let i = 0; i < 6 && !fine(base) && load.rps > 0.1; i++) { load = { ...load, rps: load.rps * Math.min(0.5, 60 / Math.max(base.bottleneck?.load || 0, 1)) }; base = run(design, load); }
  return fine(base) ? { load, base } : { load: design.load, base: run(design, design.load) };
}

export function failureReport(given, { only, limit } = {}) {
  const { load: used, base } = healthy(given), design = { ...given, load: used }, rows = [], reduced = used.rps < given.load.rps;
  for (const s of scenarios(design, { limit })) {
    if (only && !only.includes(s.id)) continue;
    const m = copy(design), load = { ...design.load }; s.apply(m, load);
    const r = run(m, load), worse = r.errorRate - base.errorRate;
    const hit = r.nodes.filter(n => n.type === 'endpoint' && n.rps > 0 && n.success < 0.99 && (base.byId.get(n.id).success - n.success) > 0.01).map(n => n.name);
    const left = (100 - r.errorRate) / Math.max(100 - base.errorRate, 1e-9);
    const verdict = left < 0.5 ? 'cai' : worse > Math.max(design.load.maxErr, 1) || (r.p99 > design.load.p99 && r.p99 > base.p99 * 1.3) || r.backlog > base.backlog + load.rps * 5 ? 'degrada' : 'resiste';
    rows.push({ id: s.id, kind: s.kind, label: s.label, verdict, throughput: r.throughput, errorPct: r.errorRate, p99: r.p99, backlog: r.backlog, bottleneck: r.bottleneck?.name ?? null, affected: hit, advice: verdict === 'resiste' ? '' : ADVICE[s.kind] });
  }
  const order = ['cai', 'degrada', 'resiste'];
  rows.sort((a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict) || b.errorPct - a.errorPct || b.p99 - a.p99);
  const warning = reduced ? `Com ${round(given.load.rps)} req/s o sistema já está sobrecarregado. As falhas foram testadas com ${round(used.rps)} req/s, uma carga que ele aguenta.` : base.errorRate > Math.max(given.load.maxErr, 1) ? 'O sistema já falha mesmo com pouca carga: corrija isso antes de confiar neste relatório.' : '';
  return { warning, rps: used.rps, base: { throughput: base.throughput, errorPct: base.errorRate, p99: base.p99, ok: base.ok }, rows };
}
const round = v => (v < 10 ? +v.toPrecision(2) : Math.round(v)).toLocaleString('pt-BR');

export function applyScenario(design, id) {
  const s = scenarios(design, { limit: Infinity }).find(x => x.id === id);
  if (!s) throw new Error(`cenário não encontrado: ${id}`);
  const m = copy(design), load = { ...design.load }; s.apply(m, load);
  return { label: s.label, nodes: m.nodes, edges: m.edges, load };
}
export function failureMarkdown(title, { base, rows, warning }) {
  const f = v => Math.round(v).toLocaleString('pt-BR'), e = v => v.toFixed(1).replace('.', ','), cell = s => String(s).replace(/\|/g, '\\|');
  return [`# Cenários de falha: ${title || 'design'}`, '', `Normal: ${f(base.throughput)} req/s, ${e(base.errorPct)}% de erro, P99 de ${f(base.p99)} ms. Valores simulados.`, '', ...(warning ? [`**${warning}**`, ''] : []), '| Cenário | Resultado | Vazão | Erro | P99 | Endpoints afetados | O que fazer |', '|---|---|---|---|---|---|---|',
    ...rows.map(r => `| ${cell(r.label)} | ${r.verdict} | ${f(r.throughput)}/s | ${e(r.errorPct)}% | ${f(r.p99)} ms | ${cell(r.affected.slice(0, 4).join(', ')) || '—'} | ${r.advice || '—'} |`), ''].join('\n');
}
