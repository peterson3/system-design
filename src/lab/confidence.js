// Quanto confiar nos números: a origem de cada latência e quais suposições mais mudam o resultado.
import { COMP_DEFS } from '../components/index.js';
import { effective, topo } from '../engine/index.js';
import { maxLoad, target } from './capacity.js';
import { ORIGINS, edgeOrigin, latencyOrigin, originOf } from './origin.js';
import { run } from './run.js';

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const uniq = list => [...new Set(list)];

// ── O que é suposto, e em que faixa testar ──
// Cada entrada: { id, kind, label, where: [nomes], value, low, high, unit, how, sql?, nodes: [ids], set(design, valor) }
export function assumptions(design, active = null) {
  const list = [], at = (d, id) => d.nodes.find(n => n.id === id), on = design.nodes.filter(n => !active || active.has(n.id));
  const add = x => { if (x.high > x.low) list.push(x); };
  const calibrated = n => latencyOrigin(n) === 'medido';
  // tabela: todas as queries sobre ela mudam juntas
  const tables = new Map();
  for (const n of on) if (n.type === 'dbquery' && !calibrated(n) && originOf(n, 'rows') === 'suposto') {
    // sem o nome da tabela (análises antigas), vale a entidade no nome da query
    const name = n.tables?.length === 1 ? n.tables[0] : '', entity = name || (n.tables?.length ? '' : /: (\w+)(?: #\d+)?$/.exec(n.name)?.[1] || ''), key = `${n.repo || ''}|${entity || `#${n.id}`}`;
    (tables.get(key) || tables.set(key, { name, entity, nodes: [] }).get(key)).nodes.push(n);
  }
  for (const [key, { name, entity, nodes }] of tables) {
    const value = Math.max(...nodes.map(n => n.config.rows)), ids = nodes.map(n => n.id);
    add({ id: `rows:${key}`, kind: 'rows', label: name ? `Volume da tabela ${name}` : entity ? `Volume de ${entity}` : `Volume lido por ${nodes[0].name}`, table: name, where: nodes.map(n => n.name), value, low: value / 10, high: value * 100, unit: 'linhas',
      how: 'Conte as linhas no banco de homologação ou produção.', ...(name && /^[\w.]+$/.test(name) ? { sql: `SELECT SUM(row_count) AS linhas FROM sys.dm_db_partition_stats WHERE object_id = OBJECT_ID('${name}') AND index_id IN (0, 1);` } : {}), nodes: ids,
      set: (d, v) => ids.forEach(id => { const c = at(d, id).config, all = c.returned >= c.rows; c.rows = Math.max(1, Math.round(v)); c.returned = all ? c.rows : Math.min(c.returned, c.rows); }) });
  }
  for (const n of on) {
    if (calibrated(n)) continue;
    const c = n.config, one = (key, label, low, high, unit, how) => { if (key in c && originOf(n, key) === 'suposto') add({ id: `${key}:${n.id}`, kind: key, label, where: [n.name], value: c[key], low, high, unit, how, nodes: [n.id], set: (d, v) => { at(d, n.id).config[key] = v; } }); };
    if (n.type === 'dbquery') {
      if (c.dbMs > 0) continue;
      if (c.returned > 1 && c.returned < c.rows) one('returned', `Linhas devolvidas por ${n.name}`, Math.max(1, c.returned / 5), Math.min(c.rows, c.returned * 10), 'linhas', 'Veja o plano de execução real ou o Query Store.');
    }
    if (c.executions > 1) one('executions', `Itens no laço de ${n.name}`, Math.max(1, c.executions / 5), c.executions * 5, '×', 'Conte quantos itens o laço costuma percorrer.');
    if (c.outputCache) one('outputCache', `Acerto do cache de resposta de ${n.name}`, 10, 90, '%', 'Compare as requisições na borda com as que chegam à API.');
    if (c.lock && c.lock !== 'none') one('lockMs', `Tempo com o lock em ${n.name}`, c.lockMs / 5, c.lockMs * 5, 'ms', 'Meça no APM o trecho entre pegar e soltar o lock.');
    if (n.type === 'k8s') { one('instances', `Pods de ${n.name}`, 1, c.instances * 3, '', 'Veja réplicas e HPA no repositório de configuração.'); one('cpuLimit', `CPU por pod de ${n.name}`, c.cpuLimit / 2, c.cpuLimit * 2, 'm', 'Veja resources.limits no deployment.'); }
    else if (!n.source && !COMP_DEFS[n.type].buffer) {
      if (c.latency > 1) one('latency', `Latência de ${n.name}`, c.latency / 3, c.latency * 3, 'ms', 'Pegue a média e o P99 no APM.');
      if ('cores' in c) one('cores', `vCPUs de ${n.name}`, Math.max(1, c.cores / 4), c.cores * 4, '', 'Veja o tamanho do servidor ou da instância.');
      else if (c.capacity < 1e6) one('capacity', `Capacidade de ${n.name}`, c.capacity / 3, c.capacity * 3, 'req/s', 'Faça um teste de carga só neste componente.');
    }
  }
  const names = new Map(design.nodes.map(n => [n.id, n]));
  design.edges.forEach((e, i) => {
    const from = names.get(e.from), to = names.get(e.to);
    if (active && !active.has(e.to)) return;
    if (!from || edgeOrigin(e, from) !== 'suposto' || e.ratio === 100 || from.type === 'k8s') return;
    const cache = /cache/i.test(e.why || '');
    add({ id: `ratio:${e.from}>${e.to}`, kind: 'ratio', label: cache ? `Falta de cache antes de ${to.name}` : `Frequência de ${from.name} → ${to.name}`, where: [e.why || from.name], value: e.ratio, low: cache ? 2 : e.ratio / 5, high: cache ? 80 : e.ratio < 100 ? 100 : e.ratio * 5, unit: '%', nodes: [e.from, e.to],
      how: cache ? 'Veja a taxa de acerto no Redis (INFO stats) ou no APM.' : 'Conte no log ou no APM quantas requisições passam por esse caminho.', set: (d, v) => { d.edges[i].ratio = v; } });
  });
  return list;
}

// ── De onde vem a latência de cada endpoint ──
function shares(design, r) {
  const order = topo(design.nodes, design.edges).filter(id => id), by = new Map(design.nodes.map(n => [n.id, n])), out = new Map(design.nodes.map(n => [n.id, []])), eff = new Map(design.nodes.map(n => [n.id, effective(n)]));
  design.edges.forEach(e => out.get(e.from)?.push(e));
  const walk = start => {
    const calls = new Map([[start.id, 1]]), read = (start.config.verb || 'GET') === 'GET', sum = Object.fromEntries(Object.keys(ORIGINS).map(k => [k, 0]));
    for (const id of order) {
      const k = calls.get(id); if (!k) continue;
      const n = by.get(id), E = eff.get(id), isRead = E.emit ? E.emit === 'r' : read;
      sum[latencyOrigin(n)] += k * (r.byId.get(id)?.latency || 0);
      if (COMP_DEFS[n.type].buffer) continue;
      for (const e of out.get(id)) if (!e.async && !(e.traffic === 'write' && isRead) && !(e.traffic === 'read' && !isRead)) calls.set(e.to, (calls.get(e.to) || 0) + k * e.ratio / 100 * (isRead ? E.passR : E.passW));
    }
    const total = Object.values(sum).reduce((a, b) => a + b, 0) || 1;
    return Object.fromEntries(Object.entries(sum).map(([k, v]) => [k, v / total * 100]));
  };
  const first = new Set(design.edges.filter(e => e.from === 0).map(e => e.to)), ends = design.nodes.filter(n => n.type === 'endpoint' && r.byId.get(n.id).rps > 0), starts = ends.length ? ends : design.nodes.filter(n => first.has(n.id) && r.byId.get(n.id).rps > 0);
  const rows = starts.map(n => { const m = r.byId.get(n.id); return { id: n.id, name: n.name, rps: m.rps, avg: m.total, p99: m.totalP99, share: walk(n) }; }).sort((a, b) => b.rps * b.avg - a.rps * a.avg);
  const weight = rows.reduce((s, x) => s + x.rps * x.avg, 0) || 1, total = Object.fromEntries(Object.keys(ORIGINS).map(k => [k, rows.reduce((s, x) => s + x.share[k] * x.rps * x.avg, 0) / weight]));
  return { rows, total };
}
export const levelOf = s => (s.medido >= 70 ? 'alta' : s.suposto >= 50 ? 'baixa' : 'média');

// ── Quais suposições mais mudam o resultado ──
export function confidence(given, { limit = 60 } = {}) {
  const base = { ...given, scenarios: undefined }, slo = target(base), max = maxLoad(base, { slo, steps: 4 }).max;
  // saturado, tudo parece igual: testa na carga que o sistema aguenta
  const rps = max && max < base.load.rps ? max * 0.7 : base.load.rps, load = { ...base.load, rps }, sim = d => run(d, load, { seconds: 6 }), r = sim(base);
  const active = new Set(r.nodes.filter(n => n.rps > 0).map(n => n.id)), weigh = a => Math.max(...a.nodes.map(id => { const n = r.byId.get(id); return n ? n.latency * n.rps + n.load * 0.01 : 0; }));
  const all = assumptions(base, active).sort((a, b) => weigh(b) - weigh(a)), 
    // a carga do gargalo entra porque é ela que define a capacidade
    score = x => Math.log(Math.max(x.p99, 0.01)) + Math.min(x.errorRate, 100) / 25 + 0.5 * Math.log(Math.max(x.bottleneck?.load ?? 0, 5)), zero = score(r);
  const rows = all.slice(0, limit).map(a => {
    const [low, high] = [a.low, a.high].map(v => { const d = structuredClone({ nodes: base.nodes.map(({ findings, detail, steps, ...n }) => n), edges: base.edges }); a.set(d, v); return sim(d); });
    const ends = [score(low) - zero, score(high) - zero];
    return { ...a, p99: [Math.min(low.p99, high.p99, r.p99), Math.max(low.p99, high.p99, r.p99)], errorPct: Math.max(low.errorRate, high.errorRate), load: [low, high, r].map(x => x.bottleneck?.load ?? 0).sort((x, y) => x - y).filter((_, i) => i !== 1), up: Math.max(0, ...ends), down: Math.max(0, ...ends.map(x => -x)) };
  });
  const total = rows.reduce((s, x) => s + (x.up + x.down) ** 2, 0);
  const s = shares(base, r), ranked = rows.map(({ set, up, down, ...x }) => ({ ...x, swing: up + down, share: total ? (up + down) ** 2 / total * 100 : 0 })).filter(x => x.share >= 0.5 && x.swing > 0.03).sort((a, b) => b.share - a.share);
  return { level: levelOf(s.total), total: s.total, endpoints: s.rows, rps, asked: base.load.rps, p99: r.p99, load: r.bottleneck?.load ?? 0, range: [Math.min(r.p99, ...rows.map(x => x.p99[0])), Math.max(r.p99, ...rows.map(x => x.p99[1]))], assumptions: ranked, tested: rows.length, skipped: Math.max(0, all.length - limit), calibrated: !!given.calibration, loadAssumed: given.repos?.length > 0 && given.repos.some(x => !x.loadTests) };
}

// Troca uma suposição pelo valor real, em todos os componentes que a usam.
export function informValue(design, id, value, origin = 'informado') {
  const a = assumptions(design).find(x => x.id === id), v = +value;
  if (!a) throw new Error('essa suposição não existe mais no design');
  if (!Number.isFinite(v) || v < 0 || (a.kind === 'rows' && v < 1)) throw new Error('informe um número válido');
  const d = structuredClone(design); a.set(d, v);
  // o mesmo valor também conta como informado: alguém confirmou
  if (a.kind === 'ratio') { const [from, to] = id.slice(6).split('>').map(Number); d.edges.find(e => e.from === from && e.to === to).origin = origin; }
  else for (const n of d.nodes) if (a.nodes.includes(n.id)) n.origin = { ...n.origin, [a.kind]: origin };
  return d;
}

const n = v => (v < 10 ? (+(+v).toPrecision(2)).toLocaleString('pt-BR') : Math.round(+(+v).toPrecision(3)).toLocaleString('pt-BR')), cell = s => String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
export const amount = (a, v) => `${n(v)}${a.unit === '%' || a.unit === '×' ? a.unit : a.unit ? ` ${a.unit}` : ''}`;
export const span = a => (a.unit === 'linhas' || a.unit === 'req/s' || a.unit === 'ms' ? `${n(a.low)} a ${n(a.high)} ${a.unit}` : `${amount(a, a.low)} a ${amount(a, a.high)}`);
export function confidenceSentence(r) {
  const first = r.assumptions[0];
  return `Confiança ${r.level}: ${Math.round(r.total.suposto)}% da latência vem de suposições${r.total.medido >= 1 ? ` e ${Math.round(r.total.medido)}% de medições` : ''}.${first ? ` Para melhorar, comece por “${first.label}”: responde por ${Math.round(first.share)}% da incerteza.` : ' As suposições testadas mudam pouco o resultado nesta carga.'}`;
}
export function confidenceMarkdown(title, r) {
  return [`# Confiança dos números: ${title || 'design'}`, '', confidenceSentence(r), '', `P99 simulado de ${n(r.p99)} ms com ${n(r.rps)} req/s. Mudando uma suposição por vez, vai de ${n(r.range[0])} a ${n(r.range[1])} ms.`, '',
    ...(r.assumptions.length ? ['## O que medir primeiro', '', '| Suposição | Usado | Faixa testada | P99 | Carga do gargalo | Peso na incerteza | Como descobrir |', '|---|---|---|---|---|---|---|', ...r.assumptions.slice(0, 15).map(a => `| ${cell(a.label)} | ${amount(a, a.value)} | ${span(a)} | ${n(a.p99[0])} a ${n(a.p99[1])} ms | ${n(a.load[0])}% a ${n(a.load[1])}% | ${Math.round(a.share)}% | ${cell(a.how)} |`), ''] : []),
    '## Origem da latência por endpoint', '', '| Entrada | P99 | Medido | Código | Informado | Suposto |', '|---|---|---|---|---|---|', ...r.endpoints.map(e => `| ${cell(e.name)} | ${n(e.p99)} ms | ${['medido', 'codigo', 'informado', 'suposto'].map(k => `${Math.round(e.share[k])}%`).join(' | ')} |`), ''].join('\n');
}
