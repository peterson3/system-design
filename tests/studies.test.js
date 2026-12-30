// Capacidade, correções, k6, janela do dia e locks.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { analysisToDesign, defaultSelection, parseAnalysis } from '../src/analysis/index.js';
import { parseDesign } from '../src/design.js';
import { EXAMPLES, openingDesign } from '../src/examples/index.js';
import { adviceMarkdown, advise, applyFixes, fixesFor } from '../src/lab/advise.js';
import { capacityMarkdown, capacityReport, capacitySentence, culprit, maxLoad } from '../src/lab/capacity.js';
import { clock, conflictText, dayMarkdown, dayReport, minutesOf, schedule } from '../src/lab/day.js';
import { k6Script, routes } from '../src/lab/k6.js';
import { analysisLockNodes, lockMap, lockNodes, locksMarkdown } from '../src/lab/locks.js';
import { matchNode, parseMeasurements } from '../src/lab/measurements.js';
import { near } from './helpers.js';

const design = (nodes, edges, load = {}, more = {}) => parseDesign({ ...more, nodes: nodes.map(([id, type, name, config, extra]) => ({ id, type, name, config, ...extra })), edges: edges.map(([from, to, ratio = 100, async = false, why = '']) => ({ from, to, ratio, async, why })), load: { rps: 100, readPct: 80, burst: 3, p99: 300, maxErr: 1, slo: 99, ...load } });
const analysis = () => parseAnalysis(JSON.parse(fs.readFileSync(new URL('../src/analysis/sample.json', import.meta.url), 'utf8')));
const sample = pick => { const a = analysis(); return parseDesign(analysisToDesign(a, pick ? new Map(a.entries.filter(pick).map(e => [e.id, 1])) : defaultSelection(a))); };
const worker = (cfg = {}) => design([[1, 'worker', 'Serviço', { capacity: 100, latency: 20, instances: 1, errorRate: 0, ...cfg }]], [[0, 1]], { p99: 2000 });

// ── Capacidade ──
test('capacidade: acha o limite de um componente e quem cede', () => {
  const d = worker(), m = maxLoad(d); near(m.max, 100, 0.05); assert.equal(culprit(d, m).node.name, 'Serviço');
  near(maxLoad({ ...d, load: { ...d.load, rps: 900 } }).max, 100, 0.05); // partindo de cima dá o mesmo
});
test('capacidade: o próximo passo aumenta o limite e o texto diz quanto', () => {
  const d = worker(), before = JSON.stringify(d), r = capacityReport(d, { fixes: fixesFor });
  assert(r.steps.length > 1 && r.steps[1].max > r.steps[0].max * 1.3, JSON.stringify(r.steps)); assert.match(r.steps[0].fix, /Mais 1 worker em/);
  assert.match(capacitySentence(r), /Aguenta 9\d|Aguenta 100/); assert.match(capacityMarkdown('X', r), /\| Serviço \|/); assert.equal(JSON.stringify(d), before);
});
test('capacidade: consumidor lento é o culpado, e não a fila', () => {
  const d = design([[1, 'rabbitmq', 'Fila'], [2, 'worker', 'Consumidor', { capacity: 50, instances: 1, errorRate: 0 }]], [[0, 1], [1, 2]], { rps: 20 }), m = maxLoad(d);
  near(m.max, 50, 0.1); assert.equal(culprit(d, m).node.name, 'Consumidor');
});
test('capacidade: meta impossível é relaxada e avisada; sem limite vira null', () => {
  const r = capacityReport({ ...worker(), load: { ...worker().load, p99: 1 } }); assert(r.slo.relaxed && r.max > 10); assert.match(capacityMarkdown('', r), /não é cumprida/);
  assert.equal(maxLoad(design([[1, 'endpoint', 'GET /']], [[0, 1]])).max, null);
});

// ── Correções ──
const slow = () => design([[1, 'endpoint', 'GET /a'], [2, 'dbquery', 'Busca', { access: 'scan', rows: 2e6, tracking: false }, { tables: ['T'] }], [3, 'sqlserver', 'Banco'], [4, 'endpoint', 'POST /a', { verb: 'POST' }], [5, 'dbquery', 'Grava', { op: 'write', writeIndexes: 2 }, { tables: ['T'] }]], [[0, 1, 90], [0, 4, 10], [1, 2], [2, 3], [4, 5], [5, 3]], { rps: 20 });
test('correções: índice vence a varredura e encarece a gravação', () => {
  const d = slow(), before = JSON.stringify(d), r = advise(d); assert.equal(r.rows[0].id, 'index:2'); assert(r.rows[0].p99 < r.base.p99 / 3 && (r.rows[0].max === null || r.rows[0].max > r.base.max * 3));
  assert.equal(JSON.stringify(d), before); const f = applyFixes(d, ['index:2']); assert.equal(f.nodes[1].config.access, 'seek'); assert.equal(f.nodes[4].config.writeIndexes, 3);
  assert.match(adviceMarkdown('X', r), /Índice para Busca/); assert.throws(() => applyFixes(d, ['index:99']), /não encontrada/);
});
test('correções: todo candidato gera um design válido', () => {
  let n = 0; for (const e of EXAMPLES) { const d = parseDesign(openingDesign(e)); for (const x of d.nodes) for (const f of fixesFor(d, x.id)) { parseDesign(applyFixes(d, [f.id])); n++; } } assert(n > 100, n);
  const d = sample(() => true), ids = d.nodes.flatMap(x => fixesFor(d, x.id)).map(f => f.id); ids.forEach(id => parseDesign(applyFixes(d, [id]))); assert(['cache', 'n1', 'queue', 'lock', 'index'].every(k => ids.some(i => i.startsWith(k + ':'))), [...new Set(ids.map(i => i.split(':')[0]))].join());
});
test('correções: cache só para leitura; fila só quando ninguém lê a resposta', () => {
  const d = slow(); assert(fixesFor(d, 2).some(f => f.kind === 'cache')); assert(!fixesFor(d, 5).some(f => f.kind === 'cache'));
  const c = applyFixes(d, ['cache:2']); assert.equal(c.nodes.at(-1).type, 'redis'); near(c.edges.find(e => e.from === 1 && e.to === 2).ratio, 20); assert.equal(c.edges.find(e => e.to === 6).ratio, 100);
  const h = verb => design([[1, 'endpoint', 'X', { verb }], [2, 'httpcall', 'Aviso'], [3, 'thirdparty', 'E-mail']], [[0, 1], [1, 2], [2, 3]]);
  assert(!fixesFor(h('GET'), 2).some(f => f.kind === 'queue')); const q = applyFixes(h('POST'), ['queue:2']); assert.deepEqual(q.edges.map(e => [e.from, e.to]), [[0, 1], [1, 4], [2, 3], [4, 2]]);
});
test('correções: sistema folgado não recebe sugestão de comprar máquina', () => assert.deepEqual(advise(design([[1, 'apiserver', 'API', { instances: 4 }]], [[0, 1]], { rps: 5 })).rows.filter(r => r.cost > 0 && r.max === null), []));

// ── k6 ──
const k6 = (text, env = {}) => { // roda o script fora do k6, com os módulos trocados
  const calls = [], http = { request: (method, url, body, o) => { calls.push({ method, url, body, name: o.tags.name }); return { status: 200 }; } };
  const body = text.replace(/^import .*$/gm, '').replace(/export default function/, 'out.run = function').replace(/export const options/, 'const options = out.options').replace(/export function handleSummary/, 'out.summary = function');
  const out = {}; new Function('http', 'check', '__ENV', 'out', body)(http, () => {}, { BASE_URL: 'http://x/', ...env }, out); return { ...out, calls };
};
test('k6: rotas e pesos do diagrama, ida e volta com o resumo', () => {
  const d = sample(), list = routes(d); near(list.reduce((s, r) => s + r.weight, 0), 100); const text = k6Script(d), s = k6(text, { ALLOW_WRITES: '1' });
  for (let i = 0; i < 4000; i++) s.run();
  for (const r of list) near(s.calls.filter(c => c.name === r.name).length / 40, r.weight, 0.25);
  assert(s.calls.every(c => /^http:\/\/x\/[^{}]*$/.test(c.url)), s.calls[0].url); assert.equal(s.options.scenarios.carga.rate, Math.round(d.load.rps));
  // o resumo que o próprio script grava casa com os componentes
  const metrics = { http_req_duration: { values: { avg: 9, 'p(99)': 20 } }, http_reqs: { values: { rate: 50 } }, http_req_failed: { values: { rate: 0 } } };
  for (const key of Object.keys(s.options.thresholds)) if (key.includes('{')) metrics[key] = { values: key.includes('duration') ? { avg: 5, 'p(99)': 11, max: 12 } : { rate: 1 } };
  const m = parseMeasurements(s.summary({ metrics })['resumo.json']); assert.equal(m.items.length, list.length); for (const i of m.items) assert(matchNode(d.nodes, i.name), i.name);
});
test('k6: rotas que gravam só rodam com autorização, e o ambiente é obrigatório', () => {
  const text = k6Script(sample()), s = k6(text); for (let i = 0; i < 200; i++) s.run(); assert(s.calls.length && s.calls.every(c => c.method === 'GET'));
  assert.throws(() => k6(text, { BASE_URL: '' }), /BASE_URL/); assert.throws(() => k6Script(worker()), /endpoints/);
});
test('k6: nomes estranhos não quebram o script nem escapam do texto', () => {
  const d = design([[1, 'endpoint', "GET /a/${x}`'\\/{id:int}/{*resto}"], [2, 'endpoint', "It's\n*/ alert(1) //", { verb: 'POST' }]], [[0, 1, 50], [0, 2, 50]], {}, { title: 'A\nthrow 1' });
  const s = k6(k6Script(d), { ALLOW_WRITES: '1' }); for (let i = 0; i < 50; i++) s.run(); assert(s.calls.some(c => /a\/\$[123]/.test(c.url)));
});
test('k6: endpoint chamado por outro serviço não é rota de entrada', () => assert.deepEqual(routes(design([[1, 'endpoint', 'GET /a'], [2, 'httpcall', 'c'], [3, 'endpoint', 'GET /b'], [4, 'k8s', 'p']], [[0, 4], [4, 1], [1, 2], [2, 3]])).map(r => r.name), ['GET /a']));

// ── Janela do dia ──
const batch = (jobs, extra = {}) => design([[1, 'endpoint', 'GET /a'], [2, 'dbquery', 'Q'], [3, 'sqlserver', 'Banco', { cores: 2 }], [4, 'controlm', 'Fechamento'], [5, 'dbquery', 'Grava', { op: 'write' }], [6, 'controlm', 'Carga']], [[0, 1], [1, 2], [2, 3], [4, 5], [5, 3], [6, 5]], { rps: 300, ...extra }, { day: { curve: 'comercial', jobs } });
const job = (node, start, minutes, records) => ({ node, start, minutes, records });
test('dia: horas, padrões e agenda guardada no design', () => {
  assert.deepEqual([clock(75), clock(1440), clock(-15), minutesOf('02:30'), minutesOf('24:00'), minutesOf('x')], ['01:15', '00:00', '23:45', 150, null, null]);
  const d = batch([job(4, 600, 30, 5000), job(99, 1, 1, 1)]); assert.equal(d.day.jobs.length, 1); const s = schedule(d); assert.deepEqual(s.jobs.map(j => [j.name, j.start, !!j.assumed]), [['Fechamento', 600, false], ['Carga', 120, true]]);
  assert.equal(schedule(parseDesign({ ...d, day: { hours: Array(24).fill(50) } })).hours[3], 50);
});
test('dia: job pesado no horário comercial conflita, e de madrugada não', () => {
  const heavy = r => job(4, r, 60, 1.2e6), quiet = job(6, 0, 15, 1), day = dayReport(batch([heavy(600), quiet])), c = day.conflicts[0];
  assert(c, 'sem conflito'); assert(c.from >= 600 && c.from <= 615 && c.dbLoad > c.dbAlone * 1.5, JSON.stringify(c)); assert.match(conflictText(c), /Das 10:\d\d/); assert.equal(day.slots.length, 96);
  assert(day.slots.filter(s => !s.running.length).every(s => s.total[3] === s.api[3]));
  const small = dayReport(batch([job(4, 120, 60, 1000), quiet])); assert.equal(small.conflicts.length, 0); assert.match(dayMarkdown('X', small), /cabem sem atrapalhar/);
});
test('dia: job que não cabe na janela leva mais tempo e sugere outro horário', () => {
  const big = dayReport(batch([job(4, 600, 30, 1.2e6), job(6, 0, 15, 1)])), j = big.jobs[0]; assert(j.took > 40 && j.took < 200, j.took); assert(dayReport(batch([job(4, 600, 30, 2e8)])).jobs[0].overlaps);
  const mid = dayReport(batch([job(4, 600, 60, 7e5), job(6, 0, 15, 1)], { rps: 6000 })).jobs[0]; assert(mid.best.move && (mid.best.start < 420 || mid.best.start >= 1200), JSON.stringify(mid.best)); assert(mid.best.load < mid.best.now);
});
test('dia: virada da meia-noite e laço do código', () => {
  const night = dayReport(batch([job(4, 1425, 60, 6e5), job(6, 600, 15, 1)])); assert(night.slots[0].running.includes(4) && night.slots[95].running.includes(4) && !night.slots[20].running.includes(4));
  const loop = design([[1, 'endpoint', 'GET /a'], [2, 'sqlserver', 'B'], [3, 'controlm', 'J'], [4, 'dbquery', 'Lê tudo', { access: 'scan', rows: 1e6 }], [5, 'dbquery', 'Grava', { op: 'write', executions: 10 }]], [[0, 1], [1, 2], [3, 4], [3, 5], [4, 2], [5, 2]], {}, { day: { jobs: [job(3, 60, 15, 9000)] } });
  assert(dayReport(loop).slots[5].total[2] < 100); // a leitura roda uma vez, e não 9 mil
});

// ── Locks ──
const save = (tx, uses, o = {}) => ({ kind: 'save', tx, uses: uses.map(u => { const [op, table] = u.split(':'); return { op, table }; }), at: 'a.cs:1', ...o });
const uc = (id, steps, type = 'usecase') => ({ id, name: `U${id}`, type, repo: '', steps });
test('locks: ordem contrária na mesma transação é deadlock', () => {
  const a = uc(1, [save(1, ['update:A']), save(1, ['update:B'])]), b = uc(2, [save(2, ['delete:b']), save(2, ['update:a'])]);
  const m = lockMap([a, b]); assert.equal(m.risks.length, 1); assert.equal(m.risks[0].severity, 'alta'); assert.match(m.risks[0].fix, /A → B/); assert.equal(m.tables.length, 2); assert.match(locksMarkdown('X', m), /U1 trava A/);
  assert.equal(lockMap([a, uc(2, [save(2, ['delete:A']), save(2, ['update:B'])])]).risks.length, 0); // mesma ordem
  assert.equal(lockMap([a, uc(2, [save(0, ['delete:B']), save(0, ['update:A'])])]).risks.length, 0); // sem transação, cada um solta antes do próximo
  assert.equal(lockMap([a, { ...b, repo: 'outro' }]).risks.length, 0);
  assert.equal(lockMap([a, uc(2, [save(2, ['insert:B']), save(2, ['update:A'])])]).risks[0].severity, 'media');
  assert.equal(lockMap([a, uc(2, [save(2, ['update:B', 'update:A'])])]).risks.length, 0); // mesmo SaveChanges
});
test('locks: segue as chamadas e a transação de quem chama', () => {
  const call = (node, tx) => ({ kind: 'call', tx, uses: [], node, at: '' }), inner = [uc(3, [save(0, ['update:B'])]), uc(4, [save(0, ['update:A'])])];
  const m = lockMap([uc(1, [save(1, ['update:A']), call(3, 1)], 'endpoint'), uc(2, [call(3, 2), call(4, 2)], 'endpoint'), ...inner]); assert.equal(m.writers, 2); assert.equal(m.risks[0].kind, 'ordem');
  assert.equal(lockMap([uc(1, [call(1, 0), save(1, ['update:A'])])]).writers, 0); // quem se chama não é entrada
});
test('locks: laço e varredura dentro da transação', () => assert.deepEqual(lockMap([uc(1, [save(1, ['update:A'], { loop: true })]), uc(2, [save(0, ['update:A'], { scan: true })])]).risks.map(r => r.kind).sort(), ['linhas', 'varredura']));
test('locks: o exemplo tem Aprovar × Cancelar, na análise e no canvas', () => {
  for (const nodes of [analysisLockNodes(analysis()), lockNodes(sample(() => true)), lockNodes(parseDesign(JSON.parse(JSON.stringify(sample(() => true)))))]) {
    const r = lockMap(nodes).risks.find(x => x.kind === 'ordem'); assert(r, 'sem risco'); assert.deepEqual([r.first, r.second].sort(), ['Items', 'TB_ORDER']); assert.match(r.a + r.b, /approve/); assert.match(r.a + r.b, /cancel/);
  }
});
test('dia: o exemplo da biblioteca conflita às 9h e some ao mudar de horário', () => {
  const d = parseDesign(openingDesign(EXAMPLES.find(e => e.id === 'batch-window'))), r = dayReport(d), j = r.jobs.find(x => x.start === 540);
  assert.equal(r.busyAlone, 0); assert(r.conflicts.length && r.conflicts.every(c => c.jobs.join() === 'Fechamento diário'), JSON.stringify(r.conflicts)); assert(j.best.move, JSON.stringify(j));
  d.day.jobs.find(x => x.node === j.node).start = j.best.start; assert.deepEqual(dayReport(d).conflicts, []);
});
