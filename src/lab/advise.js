// Testa correções uma a uma em cópias do design e ordena por ganho e esforço.
import { COMP_DEFS, makeConfig } from '../components/index.js';
import { maxLoad, target } from './capacity.js';
import { markOrigin } from './origin.js';
import { run } from './run.js';

const LOW = 1, MID = 1.6, HIGH = 2.4;
export const EFFORT = { [LOW]: 'baixo', [MID]: 'médio', [HIGH]: 'alto' };
const has = (n, key) => key in n.config;
const into = (d, id) => d.edges.filter(e => e.to === id), outOf = (d, id) => d.edges.filter(e => e.from === id);
const at = (d, id) => d.nodes.find(n => n.id === id);
const isDb = n => ['sql', 'nosql'].includes(COMP_DEFS[n.type].cat);

// Verbo de quem começa a requisição: o que só escreve pode ir para uma fila; o que só lê pode ir para o cache
function verbs(d, id) {
  const seen = new Set(), found = new Set(), go = x => { if (seen.has(x)) return; seen.add(x); const n = at(d, x); if (n?.type === 'endpoint') found.add(n.config.verb); else into(d, x).forEach(e => go(e.from)); };
  go(id); return found;
}
function addNode(d, type, name, near, config) {
  const id = Math.max(0, ...d.nodes.map(n => n.id)) + 1, n = { id, type, name, x: near.x + 230, y: near.y, config: makeConfig(type, config), ...(near.repo ? { repo: near.repo } : {}) };
  while (d.nodes.some(o => Math.abs(o.x - n.x) < 200 && Math.abs(o.y - n.y) < 120)) n.y += 125;
  d.nodes.push(n); return n;
}
const link = (d, from, to, ratio, o = {}) => { const e = into(d, to).find(x => x.from === from); e ? e.ratio = Math.max(e.ratio, ratio) : d.edges.push({ from, to, ratio, traffic: 'all', async: false, why: '', ...o }); };

// Candidatos para um componente. effort: esforço para fazer; note: o que conferir antes.
export function fixesFor(design, id) {
  const n = at(design, id); if (!n) return [];
  const c = n.config, list = [], add = (kind, label, effort, note, apply) => list.push({ id: `${kind}:${id}`, kind, node: id, name: n.name, label, effort, note, apply: d => apply(at(d, id), d) });
  const set = (kind, label, effort, note, values) => add(kind, label, effort, note, x => Object.assign(x.config, values));

  if (n.type === 'dbquery') {
    const tables = n.tables || [];
    if (c.access !== 'seek') add('index', `Índice para ${n.name}`, LOW, 'Cada índice encarece as gravações da tabela (já descontado) e ocupa disco.', (x, d) => {
      x.config.access = 'seek'; if (x.config.dbMs) x.config.dbMs = 0;
      d.nodes.filter(w => w.type === 'dbquery' && w.config.op === 'write' && w.tables?.some(t => tables.includes(t))).forEach(w => { w.config.writeIndexes++; });
    });
    if (c.executions > 1) add('n1', `Juntar as ${Math.round(c.executions)} idas ao banco de ${n.name}`, MID, 'Busque ou grave tudo de uma vez: Contains, Include, ou um SaveChanges depois do laço.', x => { x.config.returned = Math.min(x.config.rows, x.config.returned * x.config.executions); x.config.executions = 1; x.config.parallelRuns = false; });
    if (c.op === 'read' && c.returned > 200) set('page', `Paginar ${n.name}`, MID, 'Muda o contrato da API se hoje ela devolve tudo.', { returned: 50 });
    if (c.op === 'read' && (c.tracking || c.rowKB > 1)) add('project', `Projetar só as colunas usadas em ${n.name}`, LOW, 'Select para um DTO. Também desliga o change tracking.', x => { x.config.tracking = false; x.config.rowKB = Math.max(0.05, x.config.rowKB / 3); });
    if (c.cartesian > 1) set('split', `Separar os Includes de ${n.name}`, LOW, 'AsSplitQuery: evita multiplicar linhas, mas faz uma ida ao banco por coleção.', { cartesian: 1 });
    const cached = into(design, id).some(e => /cache/i.test(e.why || '')), v = verbs(design, id);
    if (c.op === 'read' && !cached && v.size && [...v].every(x => x === 'GET')) add('cache', `Cache na frente de ${n.name}`, MID, 'Supõe 80% de acerto. Defina por quanto tempo o dado pode ficar velho.', (x, d) => {
      const redis = d.nodes.find(y => y.type === 'redis' && (y.repo || '') === (x.repo || '')) || addNode(d, 'redis', 'Cache', x);
      into(d, id).forEach(e => { if (at(d, e.from)) link(d, e.from, redis.id, e.ratio); e.ratio *= 0.2; e.why = 'cache miss'; });
    });
  }
  if (n.type === 'endpoint' && c.verb === 'GET' && !c.outputCache) set('output', `Cache de resposta em ${n.name}`, LOW, 'Supõe 60% de acerto. Não serve para resposta que muda por usuário.', { outputCache: 60 });
  if (c.blocking) set('async', `Trocar bloqueio por await em ${n.name}`, LOW, 'Tire .Result, .Wait() e I/O síncrono de ponta a ponta.', { blocking: false });
  if (has(n, 'lock') && c.lock !== 'none' && c.lockKeys < 20) set('lock', `Travar por registro em ${n.name}`, MID, 'Troque o lock global por um por id. Supõe 100 registros diferentes ao mesmo tempo.', { lockKeys: 100 });
  if (n.type === 'httpcall') {
    if (c.executions > 1 && !c.parallelRuns) set('parallel', `Fazer em paralelo as ${Math.round(c.executions)} chamadas de ${n.name}`, LOW, 'Task.WhenAll com limite. O serviço chamado recebe a mesma carga de uma vez; prefira um endpoint em lote, se houver.', { parallelRuns: true });
    if (!c.retries) set('retry', `Retry com circuit breaker em ${n.name}`, LOW, 'Só repita chamadas que podem ser feitas duas vezes sem efeito colateral.', { retries: 2, breaker: true });
    const v = verbs(design, id), direct = into(design, id).filter(e => !e.async && at(design, e.from) && !COMP_DEFS[at(design, e.from).type].buffer);
    if (direct.length && v.size && !v.has('GET')) add('queue', `Tirar ${n.name} da resposta, por fila`, HIGH, 'Só vale se quem chama não precisa do resultado na hora. Exige consumidor idempotente e outbox.', (x, d) => {
      const mq = addNode(d, 'rabbitmq', `Fila de ${n.name}`.slice(0, 60), x, { onFail: 'retry', dlq: true, idempotent: true, outbox: true });
      into(d, id).filter(e => !e.async).forEach(e => { e.to = mq.id; e.async = true; });
      d.edges.push({ from: mq.id, to: id, ratio: 100, traffic: 'all', async: true, why: '' });
    });
  }
  if (has(n, 'instances') && !['controlm', 'scheduler'].includes(n.type) && !isDb(n)) {
    const more = c.instances + Math.max(1, Math.ceil(c.instances / 2)), unit = ({ k8s: ['pod', 'pods'], worker: ['worker', 'workers'], kafka: ['broker', 'brokers'], rabbitmq: ['nó', 'nós'], redis: ['nó', 'nós'] }[n.type] || ['instância', 'instâncias'])[+(more - c.instances > 1)];
    if (more <= 1000) add('scale', `Mais ${more - c.instances} ${unit} em ${n.name} (${c.instances} → ${more})`, LOW, 'Cada um abre as próprias conexões com o banco: confira o limite do pool.', (x, d) => {
      const old = x.config.instances; x.config.instances = more; if (has(x, 'maxInstances')) x.config.maxInstances = Math.max(x.config.maxInstances, more);
      // o lock em memória vale por pod
      if (x.type === 'k8s') d.nodes.filter(y => y.config.lock === 'process' && y.config.lockPods === old && (y.repo || '') === (x.repo || '')).forEach(y => { y.config.lockPods = more; });
    });
  }
  if (isDb(n)) {
    if (has(n, 'pool') && c.pool < 1000) set('pool', `Dobrar o pool de conexões de ${n.name} (${c.pool} → ${c.pool * 2})`, LOW, 'Só ajuda se o limite for conexão; o banco precisa ter memória e threads para elas.', { pool: c.pool * 2 });
    if (has(n, 'replicas') && c.replicas < 5) set('replica', `Réplica de leitura em ${n.name}`, MID, 'A réplica atrasa: leitura logo após gravação pode vir velha.', { replicas: c.replicas + 1 });
    if (has(n, 'cores') && c.cores < 128) set('cores', `Dobrar as vCPUs de ${n.name} (${c.cores} → ${c.cores * 2})`, LOW, 'Resolve rápido e custa todo mês. Licença do SQL Server também é por núcleo.', { cores: c.cores * 2 });
  }
  return list;
}

const endpoints = r => r.nodes.filter(x => x.type === 'endpoint' && x.rps > 0);
const ratio = (a, b) => Math.log(Math.max(a, 1e-6) / Math.max(b, 1e-6));

// measure: aplica o candidato e compara com o atual
function measure(design, base, list, slo) {
  const d = structuredClone(design); list.forEach(f => f.apply(d));
  const r = run(d, d.load, { seconds: d.nodes.some(n => n.config.autoscale) ? 60 : 10 }), before = new Map(endpoints(base.r).map(x => [x.id, x]));
  const best = endpoints(r).map(x => ({ name: x.name, before: before.get(x.id)?.totalP99 ?? 0, after: x.totalP99 })).sort((a, b) => ratio(b.before, b.after) - ratio(a.before, a.after))[0];
  return { d, r, best: best && ratio(best.before, best.after) > 0.05 ? best : null, max: slo ? maxLoad(d, { slo, steps: 4, from: base.max || undefined }).max : undefined };
}
const benefit = (base, m) => 1.2 * ratio(base.r.p99, m.r.p99) + 0.6 * ratio(base.r.avg, m.r.avg) + (base.r.errorRate - m.r.errorRate) / 8 + (m.best ? 0.4 * ratio(m.best.before, m.best.after) : 0)
  + (m.max === undefined ? 0 : (m.max === null ? 3 : Math.min(3, ratio(m.max, base.max || 0.01))));

export function advise({ scenarios, ...given }, { limit = 10 } = {}) {
  const slo = target(given), max = maxLoad(given, { slo }).max;
  // já sobrecarregado, tudo parece igualmente ruim: compara na carga que ele aguenta
  const rps = max && max < given.load.rps ? max * 0.95 : given.load.rps, design = { ...given, load: { ...given.load, rps } }, r = run(design, design.load, { seconds: 10 }), base = { r, max };
  const active = r.nodes.filter(n => n.rps > 0).sort((a, b) => b.load / 100 + b.latency * b.rps / 1e4 - a.load / 100 - a.latency * a.rps / 1e4).slice(0, 60);
  const all = active.flatMap(n => fixesFor(design, n.id));
  // primeiro só a carga atual, que é barato; a busca de capacidade fica para as mais promissoras
  const quick = all.map(f => { const m = measure(design, base, [f]); return { f, m, b: benefit(base, m), relief: (r.bottleneck?.load ?? 0) - (m.r.bottleneck?.load ?? 0) }; });
  const short = new Set([...quick.sort((a, b) => b.b - a.b).slice(0, 14), ...[...quick].sort((a, b) => b.relief - a.relief).slice(0, 8)]);
  const rows = [...short].map(({ f }) => {
    const m = measure(design, base, [f], slo), extra = m.r.cost - r.cost, b = benefit(base, m);
    return { id: f.id, kind: f.kind, node: f.node, name: f.name, label: f.label, note: f.note, effort: EFFORT[f.effort], p99: m.r.p99, avg: m.r.avg, errorPct: m.r.errorRate, max: m.max, cost: extra, endpoint: m.best, score: b / f.effort / (1 + Math.max(0, extra) / Math.max(r.cost, 200)), fix: f };
  }).filter(x => x.score > 0.05).sort((a, b) => b.score - a.score).slice(0, limit);
  // as três primeiras, uma por componente, somadas
  const top = []; for (const x of rows) if (top.length < 3 && !top.some(t => t.node === x.node)) top.push(x);
  const combo = top.length > 1 ? (m => ({ ids: top.map(t => t.id), p99: m.r.p99, errorPct: m.r.errorRate, max: m.max, cost: m.r.cost - r.cost }))(measure(design, base, top.map(t => t.fix), slo)) : null;
  return { base: { p99: r.p99, avg: r.avg, errorPct: r.errorRate, max, cost: r.cost, rps, asked: given.load.rps, bottleneck: r.bottleneck?.name ?? null }, tested: all.length, rows: rows.map(({ fix, ...x }) => x), combo };
}

export function applyFixes({ scenarios, ...design }, ids) {
  const d = structuredClone(design);
  for (const id of ids) {
    const f = fixesFor(d, +id.split(':')[1]).find(x => x.id === id);
    if (!f) throw new Error(`correção não encontrada: ${id}`);
    f.apply(d);
  }
  return { ...markOrigin(design, d, 'informado'), auto: false, ...(scenarios ? { scenarios } : {}) };
}

const n = v => (v === null ? 'sem limite' : v < 10 ? (+v.toPrecision(2)).toLocaleString('pt-BR') : Math.round(v).toLocaleString('pt-BR')), cell = s => String(s).replace(/\|/g, '\\|');
export const money = v => (Math.abs(v) < 0.5 ? 'sem custo' : `${v > 0 ? '+' : '−'}US$ ${Math.round(Math.abs(v)).toLocaleString('pt-BR')}/mês`);
export function adviceMarkdown(title, { base, rows, combo }) {
  return [`# Sugestões de correção: ${title || 'design'}`, '', `${base.rps < base.asked ? `O sistema não aguenta os ${n(base.asked)} req/s pedidos; a comparação usa ${n(base.rps)}.` : `Carga de ${n(base.rps)} req/s.`} Hoje: P99 de ${n(base.p99)} ms, ${base.errorPct.toFixed(1).replace('.', ',')}% de erro, capacidade de ${n(base.max)} req/s. Valores simulados.`, '',
    '| # | Correção | P99 | Erro | Capacidade | Custo | Esforço | Conferir |', '|---|---|---|---|---|---|---|---|',
    ...rows.map((r, i) => `| ${i + 1} | ${cell(r.label)} | ${n(r.p99)} ms | ${r.errorPct.toFixed(1).replace('.', ',')}% | ${n(r.max)}/s | ${money(r.cost)} | ${r.effort} | ${cell(r.note)} |`),
    ...(combo ? ['', `As ${combo.ids.length} primeiras juntas: P99 de ${n(combo.p99)} ms, ${combo.errorPct.toFixed(1).replace('.', ',')}% de erro, capacidade de ${n(combo.max)} req/s, ${money(combo.cost)}.`] : []), ''].join('\n');
}
