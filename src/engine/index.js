// ─── MOTOR DE SIMULAÇÃO ──────────────────────────────────────────────────────
// Puro (sem DOM). Trabalha sobre um grafo acíclico:
//   nodes: [{ id, type, config, rt?, metrics? }]   edges: [{ id, from, to, ratio, traffic, async }]
// O nó de id 0 é a Internet. O tráfego é dividido em leituras (r) e escritas (w).
import { COMP_DEFS } from '../components/index.js';
import { effective } from './effects.js';
import { ENTRY, topo } from './graph.js';

export { effective } from './effects.js';
export { ENTRY, topo, wouldCycle } from './graph.js';

// Fator de fila: quase neutro até ~70% de utilização, cresce rápido perto da saturação.
const queueing = rho => 1 + 0.3 * Math.min(rho, 1) ** 4 / (1 - Math.min(rho, 0.97));

function autoscale(n, load, dt) {
  const c = n.config, rt = n.rt;
  if (!c.autoscale) { rt.inst = undefined; return; }
  const max = Math.max(c.instances, c.maxInstances);
  rt.inst = Math.min(max, Math.max(c.instances, rt.inst ?? c.instances));
  const want = Math.min(max, Math.max(c.instances, Math.ceil(rt.inst * load / (c.scaleTarget / 100) - 0.05)));
  const dir = Math.sign(want - rt.inst);
  rt.wait = dir !== 0 && dir === rt.dir ? (rt.wait || 0) + dt : 0;
  rt.dir = dir;
  if (dir > 0 && rt.wait >= c.scaleDelay) { rt.inst = want; rt.wait = 0; }
  if (dir < 0 && rt.wait >= c.scaleDelay * 3 + 2) { rt.inst = want; rt.wait = 0; }
}

// Mensagens que falharam no consumidor. `e.tries[k]` guarda quantas, das que estão na fila, já falharam k vezes; `e.waiting`, as que esperam nova tentativa.
function redeliver(e, E, m, { sent, fail, total, dt }) {
  const failed = sent * dt * fail;
  if (!E.onFail) { m[E.dlq ? 'dead' : 'discarded'] += failed / dt; return; }
  if (E.onFail === 'requeue') { e.again = failed; m.retried += failed / dt; return; }
  const part = total > 1e-12 ? sent * dt / total : 0; // sai da fila a mesma fração de cada tentativa
  e.tries.forEach((n, k) => {
    const out = n * part, bad = out * fail;
    e.tries[k] -= out;
    if (bad < 1e-9) return;
    if (k < E.maxRetries) { e.waiting.push({ at: e.clock + E.retryDelay, k: k + 1, n: bad }); m.retried += bad / dt; }
    else m[E.dlq ? 'dead' : 'discarded'] += bad / dt;
  });
}

// Avança a simulação em `dt` segundos. `model.frozen`: ninguém mexe no design entre os passos, então ordem e efeitos são calculados uma vez só.
// Atualiza node.metrics/rt e edge.flow/pr/pw/backlog.
export function step(model, { rps, readPct = 80, dt = 0.5, random = Math.random }) {
  const { nodes, edges } = model;
  const order = model.frozen ? model.order ||= topo(nodes, edges) : topo(nodes, edges);
  if (!order) throw new Error('O grafo contém um ciclo');
  const byId = new Map(nodes.map(n => [n.id, n]));
  const out = new Map([[ENTRY, []], ...nodes.map(n => [n.id, []])]);
  edges.forEach(e => out.get(e.from).push(e));
  const S = new Map(); // estado de cálculo por nó
  nodes.forEach(n => {
    n.rt ||= {};
    S.set(n.id, { r: 0, w: 0, xr: 0, xw: 0, reach: 0, e: model.frozen && !n.config.autoscale ? n.rt.fx ||= effective(n) : effective(n, n.config.autoscale ? n.rt.inst ?? n.config.instances : undefined) });
  });
  const rf = readPct / 100;
  S.set(ENTRY, { r: rps * rf, w: rps * (1 - rf), reach: 1, sr: rps * rf, sw: rps * (1 - rf), e: { passR: 1, passW: 1, retries: 0, work: 1, repeat: 1 } });

  let hits = 0, lookups = 0, cost = 0, backlog = 0, lost = 0, dead = 0, discarded = 0, duplicated = 0;

  // ── Ida: propaga a demanda ──
  for (const id of order) {
    const s = S.get(id), n = byId.get(id), E = s.e;
    if (n) {
      const offered = s.r + s.w;
      const admit = offered > E.limit ? E.limit / offered : 1;
      const load = offered ? s.xr * admit / E.capRead + s.xw * admit / E.capWrite : 0;
      // Oscilação aleatória suave: caminha até um novo alvo a cada passo.
      const swing = n.rt.swing = E.jitter ? (n.rt.swing || 0) * 0.6 + (random() * 2 - 1) * E.jitter * 0.8 : 0;
      const mean = Math.exp(swing) * (offered ? (s.r * E.latRead + s.w * E.latWrite) / offered : E.latRead);
      let lat = mean * queueing(load), late = 0;
      if (lat > E.timeout) { late = 1 - E.timeout / lat; lat = E.timeout; }
      s.ok = E.down ? 0 : admit * Math.min(1, 1 / Math.max(load, 1e-9)) * (1 - Math.min(E.err * Math.exp(swing * 2), 100) / 100) * (1 - late);
      s.load = E.down ? 1 : load;
      s.lat = lat + E.coldPct / 100 * E.coldMs;
      s.tail = (E.tailX - 1) * lat + (E.coldPct >= 1 ? E.coldMs : 0);
      s.sr = s.r * s.ok; s.sw = s.w * s.ok;
      if (E.hit) { hits += s.sr * E.hit / 100; lookups += s.sr; }
      if (E.emit === 'r') { s.sr += s.sw; s.sw = 0; } else if (E.emit === 'w') { s.sw += s.sr; s.sr = 0; }
      n.metrics = {
        emit: E.emit,
        rps: offered, served: s.sr + s.sw, load: s.load * 100, latency: s.lat, p99: s.lat + s.tail, errors: 1 - s.ok,
        rejected: offered * (1 - admit) + (s.sr + s.sw) * E.block / 100,
        capacity: offered ? offered * admit / Math.max(load, 1e-12) : E.capRead, instances: n.config.autoscale ? n.rt.inst ?? n.config.instances : n.config.instances,
        backlog: 0, lost: 0, ...(COMP_DEFS[n.type].buffer ? { dead: 0, discarded: 0, duplicated: 0, retried: 0, delayed: 0 } : {}), cost: E.fixedCost + E.perM * offered * 2.592,
      };
      n.metrics.capacity = Math.min(n.metrics.capacity, E.limit);
      cost += n.metrics.cost;
      autoscale(n, load, dt);
    }
    const served = s.sr + s.sw, outs = out.get(id);
    for (const e of outs) {
      const k = e.ratio / 100, t = byId.get(e.to), T = S.get(e.to);
      e.pr = e.traffic === 'write' ? 0 : k * E.passR;
      e.pw = e.traffic === 'read'  ? 0 : k * E.passW;
      let r = s.sr * e.pr, w = s.sw * e.pw;
      s.p ||= new Map();
      // probabilidade de uma requisição deste nó acionar o destino
      const mix = served ? s.sr / served : E.emit ? +(E.emit === 'r') : rf;
      s.p.set(e, mix * e.pr + (1 - mix) * e.pw);
      const isAsync = e.async || COMP_DEFS[n?.type]?.buffer;
      if (n && COMP_DEFS[n.type].buffer) {
        // A fila entrega no ritmo do consumidor; o excedente acumula.
        const m = n.metrics;
        if (E.publishFail && !E.outbox) { m.discarded += (r + w) * E.publishFail; r *= 1 - E.publishFail; w *= 1 - E.publishFail; }
        if (E.duplicates) { if (!E.idempotent) m.duplicated += (r + w) * E.duplicates; const x = E.idempotent ? 1 : 1 + E.duplicates; r *= x; w *= x; }
        const mr = r + w ? r / (r + w) : e.mix ?? 0;
        e.mix = mr;
        let q = e.backlog || 0;
        if (e.again) { q += e.again; e.again = 0; }
        if (E.onFail === 'retry') {
          e.clock = (e.clock || 0) + dt; e.waiting ||= [];
          (e.tries ||= [q])[0] += (r + w) * dt;
          e.waiting = e.waiting.filter(x => { if (x.at > e.clock) return true; e.tries[x.k] = (e.tries[x.k] || 0) + x.n; q += x.n; return false; });
        }
        const want = r + w + q / dt;
        const room = T.e.down ? 0 : 1 / (mr / T.e.capRead + (1 - mr) / T.e.capWrite);
        const free = Math.max(0, room - T.r - T.w);
        const sent = Math.min(want, free);
        let left = Math.max(0, (want - sent) * dt);
        if (left < 1e-6) left = 0;
        const max = E.maxDepth / outs.length;
        redeliver(e, E, m, { sent, fail: t.rt.fail || 0, total: want * dt, dt });
        if (left > max) { m.lost += (left - max) / dt; if (e.tries) e.tries = e.tries.map(x => x * max / left); left = max; }
        if (e.waiting) m.delayed += e.waiting.reduce((a, x) => a + x.n, 0);
        e.backlog = left;
        n.metrics.backlog += left;
        n.metrics.lag = Math.max(n.metrics.lag || 0, left ? (sent ? left / sent : Infinity) : 0);
        r = sent * mr; w = sent * (1 - mr);
      } else {
        e.backlog = 0;
        const fail = t.rt.fail || 0;
        if (E.retries && !(E.breaker && fail > 0.5)) {
          let amp = 1; for (let i = 1; i <= E.retries; i++) amp += fail ** i;
          r *= amp; w *= amp;
        }
      }
      T.r += r; T.w += w; T.xr += r * E.work; T.xw += w * E.work;
      e.flow = r + w;
      if (!isAsync) T.reach = Math.max(T.reach, s.reach * Math.min(1, s.p.get(e)));
    }
    if (n) { const m = n.metrics; backlog += m.backlog; lost += m.lost; dead += m.dead || 0; discarded += m.discarded || 0; duplicated += m.duplicated || 0; }
  }

  // ── Volta: compõe sucesso, disponibilidade e latência das chamadas síncronas ──
  for (const id of [...order].reverse()) {
    const s = S.get(id), n = byId.get(id), E = s.e;
    let succ = n ? s.ok : 1, avail = n ? E.avail : 1;
    let seq = 0, par = 0, tm = 0, tv = 0, best = [0, 0];
    const partial = []; // [p, falha, indisponibilidade] de chamadas que nem toda requisição faz
    const score = ([m, v]) => m + Math.sqrt(v);
    for (const e of out.get(id)) {
      if (e.async || COMP_DEFS[n?.type]?.buffer) continue;
      const c = S.get(e.to), p = Math.min(1, s.p.get(e));
      const fail = 1 - c.succ;
      const tries = E.breaker && fail > 0.5 ? 1 : 1 + E.retries;
      if (p > 0.99) { succ *= 1 - fail ** tries; avail *= c.avail; }
      else partial.push([p, fail ** tries, 1 - c.avail]);
      const calls = E.repeat, tail99 = [c.p99[0] * calls, c.p99[1] * calls];
      seq += p * c.avg * calls; par = Math.max(par, p * c.avg * calls);
      if (c.reach < 0.01) continue; // caminho raro demais para aparecer no P99
      if (p > 0.99 && !E.parallel) { tm += tail99[0]; tv += tail99[1]; }
      else if (score(tail99) > score(best)) best = tail99;
    }
    // Até 100% no total, são rotas alternativas (falhas somam); acima disso, chamadas independentes.
    if (partial.reduce((a, x) => a + x[0], 0) <= 1.0001) {
      succ  *= 1 - partial.reduce((a, [p, f]) => a + p * f, 0);
      avail *= 1 - partial.reduce((a, [p, , u]) => a + p * u, 0);
    } else partial.forEach(([p, f, u]) => { succ *= 1 - p * f; avail *= 1 - p * u; });
    const own = n ? s.lat : 0, tail = n ? s.tail : 0;
    s.succ = succ; s.avail = avail;
    s.avg = own + (E.parallel ? par : seq);
    s.p99 = [own + tm + best[0], tail ** 2 + tv + best[1]];
    // com as dependências síncronas: é o que um APM mede em cada serviço
    if (n) Object.assign(n.metrics, { total: s.avg, totalP99: Math.max(s.avg, s.p99[0] + Math.sqrt(s.p99[1])), success: succ });
    if (n) n.rt.fail = ((n.rt.fail || 0) + (1 - succ)) / 2; // média móvel, usada pelos retries
  }

  const root = S.get(ENTRY);
  const connected = out.get(ENTRY).length > 0;
  let bottleneck = null;
  nodes.forEach(n => { if (n.metrics.rps > 0 && (!bottleneck || n.metrics.load > bottleneck.metrics.load)) bottleneck = n; });
  const success = connected ? root.succ : 0;
  return {
    rps, throughput: rps * success, errorRate: (1 - success) * 100,
    avg: root.avg, p99: Math.max(root.avg, root.p99[0] + Math.sqrt(root.p99[1])),
    load: bottleneck ? bottleneck.metrics.load : 0, bottleneck,
    cacheHit: lookups ? hits / lookups * 100 : null,
    availability: connected ? root.avail * 100 : 0, cost, backlog, lost, dead, discarded, duplicated,
  };
}

export function reset(model) {
  model.nodes.forEach(n => { n.rt = {}; });
  model.edges.forEach(e => { e.backlog = 0; e.flow = 0; for (const k of ['mix', 'again', 'clock', 'tries', 'waiting']) delete e[k]; });
}
