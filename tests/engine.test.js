import test from 'node:test';
import assert from 'node:assert/strict';
import { effective, topo, wouldCycle } from '../src/engine/index.js';
import { edge, near, node, run } from './helpers.js';

test('capacidade escala linearmente com instâncias', () => {
  const m = { nodes: [node(1, 'apiserver', { instances: 3 })], edges: [edge(0, 1)] };
  near(run(m, { rps: 1500 }).load, 50);
});
test('sobrecarga vira erro proporcional', () => {
  const m = { nodes: [node(1, 'apiserver', { capacity: 100 })], edges: [edge(0, 1)] };
  const r = run(m, { rps: 200 }); near(r.errorRate, 50); near(r.throughput, 100);
});
test('cache só repassa misses e escritas', () => {
  const m = { nodes: [node(1, 'redis', { cacheHit: 90 }), node(2, 'postgres')], edges: [edge(0, 1), edge(1, 2)] };
  run(m, { rps: 1000, readPct: 80 }); near(m.nodes[1].metrics.rps, 800 * 0.1 + 200);
});
test('réplicas aliviam leitura, não escrita', () => {
  const load = (readPct, replicas) => run({ nodes: [node(1, 'postgres', { replicas })], edges: [edge(0, 1)] }, { rps: 1000, readPct }).load;
  near(load(100, 1), load(100, 0) / 2); near(load(0, 1), load(0, 0));
});
test('fila absorve o excedente e drena depois', () => {
  const m = { nodes: [node(1, 'queue'), node(2, 'worker', { capacity: 100 })], edges: [edge(0, 1), edge(1, 2)] };
  const r = run(m, { rps: 300 }, 10); near(r.backlog, 200 * 5); near(r.errorRate, 0);
  near(run(m, { rps: 0.001 }, 21).backlog, 0);
});
test('consumidor fora do ar não derruba quem publica', () => {
  const m = { nodes: [node(1, 'queue'), node(2, 'worker', { health: 'down' })], edges: [edge(0, 1), edge(1, 2)] };
  const r = run(m, { rps: 100 }); near(r.errorRate, 0); assert(r.backlog > 1000);
});
test('fila cheia descarta mensagens', () => {
  const m = { nodes: [node(1, 'queue', { maxDepth: 50 }), node(2, 'worker', { capacity: 10 })], edges: [edge(0, 1), edge(1, 2)] };
  const r = run(m, { rps: 100 }); near(r.backlog, 50); near(r.lost, 90);
});
test('dependência síncrona fora do ar falha tudo; assíncrona não', () => {
  const mk = a => ({ nodes: [node(1, 'apiserver'), node(2, 'auth', { health: 'down' })], edges: [edge(0, 1), edge(1, 2, { async: a })] });
  near(run(mk(false), { rps: 100 }).errorRate, 100); near(run(mk(true), { rps: 100 }).errorRate, 0);
});
test('divisão exclusiva: metade fora do ar = metade dos erros', () => {
  const m = { nodes: [node(1, 'lb'), node(2, 'apiserver', { health: 'down' }), node(3, 'apiserver')], edges: [edge(0, 1), edge(1, 2, { ratio: 50 }), edge(1, 3, { ratio: 50 })] };
  near(run(m, { rps: 100 }).errorRate, 50);
});
test('retries recuperam erros esporádicos', () => {
  const err = retries => run({ nodes: [node(1, 'apiserver', { retries }), node(2, 'auth', { errorRate: 10 })], edges: [edge(0, 1), edge(1, 2)] }, { rps: 100 }).errorRate;
  near(err(0), 10); near(err(2), 0.1);
});
test('chamadas paralelas têm latência menor que sequenciais', () => {
  const avg = calls => run({ nodes: [node(1, 'apiserver', { calls }), node(2, 'thirdparty'), node(3, 'thirdparty')], edges: [edge(0, 1), edge(1, 2), edge(1, 3)] }, { rps: 10 }).avg;
  near(avg('seq') - avg('par'), 200);
});
test('auto scaling elimina a sobrecarga e respeita o máximo', () => {
  const m = { nodes: [node(1, 'apiserver', { autoscale: true, maxInstances: 8 })], edges: [edge(0, 1)] };
  const r = run(m, { rps: 4000 }, 100); near(r.errorRate, 0); assert(m.nodes[0].metrics.instances <= 8);
  run(m, { rps: 10 }, 200); assert.equal(m.nodes[0].metrics.instances, 1);
});
test('rate limit rejeita o excedente', () => {
  const m = { nodes: [node(1, 'apigateway', { rateLimit: 100 })], edges: [edge(0, 1)] };
  near(run(m, { rps: 400 }).errorRate, 75); near(m.nodes[0].metrics.rejected, 300);
});
test('peso da query aumenta a carga do banco sem mudar a contagem', () => {
  const mk = rows => { const m = { nodes: [node(1, 'dbquery', { rows, access: 'scan' }), node(2, 'sqlserver')], edges: [edge(0, 1), edge(1, 2)] }; run(m, { rps: 10 }); return m.nodes[1].metrics; };
  near(mk(1000).rps, mk(1e6).rps); assert(mk(1e6).load > 50 * mk(1000).load);
});
test('N+1 multiplica as chamadas ao banco; em paralelo só a latência melhora', () => {
  const mk = parallelRuns => { const m = { nodes: [node(1, 'dbquery', { executions: 20, parallelRuns, returned: 100 }), node(2, 'sqlserver')], edges: [edge(0, 1), edge(1, 2)] }; const r = run(m, { rps: 10 }); return [m.nodes[1].metrics.rps, r.avg]; };
  const [a, seq] = mk(false), [b, par] = mk(true); near(a, 200); near(b, 200); assert(seq > 10 * par);
});
test('endpoint POST gera escritas mesmo com tráfego só de leitura', () => {
  const m = { nodes: [node(1, 'endpoint', { verb: 'POST' }), node(2, 'redis', { cacheHit: 100 }), node(3, 'postgres')], edges: [edge(0, 1), edge(1, 2), edge(2, 3)] };
  run(m, { rps: 100, readPct: 100 }); near(m.nodes[2].metrics.rps, 100);
});
test('ciclos são detectados', () => {
  assert(wouldCycle([edge(1, 2), edge(2, 3)], 3, 1)); assert(!wouldCycle([edge(1, 2)], 1, 3));
  assert.equal(topo([{ id: 1 }, { id: 2 }], [edge(1, 2), edge(2, 1)]), null);
});
test('SQL Server: Standard não tem leitura em réplica, Enterprise tem', () => {
  const cap = edition => effective(node(1, 'sqlserver', { edition, replicas: 2 }));
  near(cap('standard').capRead, cap('standard').capWrite); near(cap('enterprise').capRead, 3 * cap('enterprise').capWrite);
});

// ── Resiliência da fila ──
const flow = (cfg, worker = {}, seconds = 120) => { const m = { nodes: [node(1, 'rabbitmq', cfg), node(2, 'worker', { capacity: 1000, errorRate: 20, ...worker })], edges: [edge(0, 1), edge(1, 2)] }; return { r: run(m, { rps: 100, readPct: 0, random: () => 0.5 }, seconds * 2), q: m.nodes[0].metrics, w: m.nodes[1].metrics }; };
test('fila: o que falha no consumidor se perde, vai para a DLQ ou é tentado de novo', () => {
  near(flow({}).r.discarded, 20); near(flow({ dlq: true }).r.dead, 20); assert.equal(flow({ dlq: true }).r.discarded, 0);
  const retry = flow({ onFail: 'retry', maxRetries: 3, retryDelay: 5, dlq: true });
  near(retry.r.dead, 100 * 0.2 ** 4, 0.05); near(retry.w.rps, 100 * (1 + 0.2 + 0.04 + 0.008), 0.02); near(retry.q.delayed, retry.q.retried * 5, 0.15);
  near(flow({ onFail: 'requeue' }).w.rps, 125);
});
test('fila: devolver na hora com o consumidor falhando sempre ocupa toda a capacidade', () => {
  const stuck = flow({ onFail: 'requeue' }, { errorRate: 100, capacity: 300 }), waits = flow({ onFail: 'retry', maxRetries: 2, retryDelay: 30, dlq: true }, { errorRate: 100, capacity: 1000 });
  assert(stuck.w.load > 95 && stuck.r.backlog > 1000, `${stuck.w.load} ${stuck.r.backlog}`); assert(waits.w.load < 60 && waits.r.dead > 90, `${waits.w.load} ${waits.r.dead}`);
});
test('fila: duplicadas somem com idempotência e publicações perdidas somem com outbox', () => {
  near(flow({ duplicates: 10 }).r.duplicated, 10); near(flow({ duplicates: 10 }).w.rps, 110); assert.equal(flow({ duplicates: 10, idempotent: true }).r.duplicated, 0);
  near(flow({ publishFail: 2, dlq: true }).r.discarded, 2); assert.equal(flow({ publishFail: 2, dlq: true, outbox: true }).r.discarded, 0);
});
