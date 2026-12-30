// Até onde o sistema aguenta, o que cai primeiro e quanto cada correção acrescenta. Não altera o design.
import { COMP_DEFS } from '../components/index.js';
import { effective } from '../engine/index.js';
import { run } from './run.js';

const clone = structuredClone;
// Uma fila que só cresce também é limite: a API responde, mas o consumidor nunca alcança.
const growing = (r, seconds) => r.backlog > Math.max(5, r.rps * seconds * 0.05);
const passes = (r, slo, seconds) => r.p99 <= slo.p99 && r.errorRate <= slo.maxErr && !growing(r, seconds) && !(r.bottleneck?.load > 100);

// Meta usada na busca. Se nem com pouca carga ela é cumprida, mede a degradação em relação ao sistema folgado.
export function target(design) {
  const { load } = design, idle = run(design, { ...load, rps: Math.min(load.rps, 0.01) }, { seconds: 10 });
  const p99 = idle.p99 > load.p99 ? idle.p99 * 1.5 : load.p99, maxErr = idle.errorRate > load.maxErr ? idle.errorRate + 1 : load.maxErr;
  return { p99, maxErr, relaxed: p99 !== load.p99 || maxErr !== load.maxErr, idle };
}

// from: palpite inicial; quanto mais perto do limite, menos tentativas.
export function maxLoad(design, { slo = target(design), steps = 7, from = design.load.rps } = {}) {
  const time = design.nodes.some(n => n.config.autoscale) ? 90 : 10; // dá tempo de escalar
  const at = rps => run(design, { ...design.load, rps }, { seconds: time }), ok = rps => passes(at(rps), slo, time);
  let low = 0, high = Math.max(from, 1e-3);
  if (ok(high)) { do { low = high; high *= 2; } while (high < 1e7 && ok(high)); if (high >= 1e7) return { max: null, slo }; }
  else { for (let i = 0; i < 40 && high > 1e-4; i++) { const next = high / 2; if (ok(next)) { low = next; break; } high = next; } if (!low) return { max: 0, slo, broken: at(high) }; }
  for (let i = 0; i < steps; i++) { const mid = (low + high) / 2; ok(mid) ? low = mid : high = mid; }
  return { max: low, slo, broken: at(high * 1.02) };
}

// Quem quebra primeiro: o mais carregado ou, se ninguém está cheio, quem mais ficou lento.
export function culprit(design, { broken, slo }) {
  const busy = broken.nodes.filter(n => n.rps > 0).sort((a, b) => b.load - a.load), buffer = n => COMP_DEFS[n.type].buffer;
  const queue = busy.filter(buffer).sort((a, b) => b.backlog - a.backlog)[0], consumer = queue?.backlog > 0 ? busy.find(n => design.edges.some(e => e.from === queue.id && e.to === n.id) && n.load > 95) : null;
  if (busy[0]?.load > 85) return { node: consumer && busy[0].load < 100.5 ? consumer : busy[0], why: consumer && busy[0].load < 100.5 ? 'a fila cresce mais rápido do que ele consome' : 'chegou ao limite de capacidade' };
  const slowest = [...busy].sort((a, b) => b.p99 - a.p99)[0];
  if (broken.errorRate > slo.maxErr) { const e = [...busy].sort((a, b) => b.errors - a.errors)[0]; return { node: e, why: 'a taxa de erro dele passa da meta' }; }
  return slowest ? { node: slowest, why: 'a latência dele passa da meta' } : null;
}

// Banco cheio é consequência: a correção costuma estar nas queries que mais pesam nele.
function causes(design, { broken }, node) {
  if (!['sql', 'nosql'].includes(COMP_DEFS[node.type].cat)) return [node.id];
  const weigh = id => { const n = broken.byId.get(id), c = design.nodes.find(x => x.id === id); return c.type === 'dbquery' ? n.rps * effective(c).work * (c.config.executions || 1) : 0; };
  return [node.id, ...design.edges.filter(e => e.to === node.id && e.from).map(e => e.from).filter(id => weigh(id) > 0).sort((a, b) => weigh(b) - weigh(a)).slice(0, 5)];
}

// fixes(design, nodeId) → candidatos { label, effort, apply(design) }. Repete: acha o limite, aplica a melhor correção para ele, mede de novo.
export function capacityReport({ scenarios, ...given }, { fixes, levels = 4 } = {}) {
  const slo = target(given), steps = [];
  let design = clone(given), now = maxLoad(design, { slo });
  const first = now;
  for (let i = 0; i < levels && now.max !== null; i++) {
    const c = culprit(design, now), step = { max: now.max, node: c?.node.name ?? null, id: c?.node.id ?? null, type: c?.node.type ?? null, why: c?.why ?? '', fix: null };
    steps.push(step);
    if (!c || !fixes || i === levels - 1) break;
    const spent = run(design, design.load, { seconds: 5 }).cost;
    const tried = causes(design, now, c.node).flatMap(id => fixes(design, id)).map(f => { const d = clone(design); f.apply(d); const m = maxLoad(d, { slo, steps: 3, from: now.max || 0.01 }), cost = run(d, d.load, { seconds: 5 }).cost - spent; return { f, d, cost, gain: m.max === null ? Infinity : m.max / Math.max(now.max, 1e-6) }; }).filter(x => x.gain > 1.08);
    if (!tried.length) break;
    // entre as que rendem parecido, a de menor esforço; comprar capacidade só depois de corrigir o que a consome
    const score = x => Math.log(Math.min(x.gain, 20)) / x.f.effort / (x.cost > 1 ? 1.6 : 1) / (1 + Math.max(0, x.cost) / Math.max(spent, 200));
    const best = tried.sort((a, b) => score(b) - score(a))[0];
    step.fix = best.f.label; step.cost = best.cost;
    design = best.d; now = maxLoad(design, { slo, from: now.max || 0.01 });
    if (now.max === null) { steps.push({ max: null, node: null, why: '', fix: null }); break; }
  }
  return { max: first.max, now: given.load.rps, slack: first.max === null ? null : first.max / given.load.rps, slo: { p99: slo.p99, maxErr: slo.maxErr, relaxed: slo.relaxed }, steps, design: scenarios ? { ...design, scenarios } : design };
}

const n = v => (v === null ? 'mais de 5 milhões' : v < 10 ? (+v.toPrecision(2)).toLocaleString('pt-BR') : Math.round(+v.toPrecision(3)).toLocaleString('pt-BR'));
export function capacitySentence(r) {
  if (r.max === null) return 'Nada no desenho limita a vazão: confira se os componentes têm capacidade definida.';
  if (r.max === 0) return 'O sistema não cumpre a meta com nenhuma carga.';
  const [a, b] = r.steps;
  return `Aguenta ${n(r.max)} req/s.${a?.node ? ` O primeiro a ceder é ${a.node}: ${a.why}.` : ''}${a?.fix && b ? ` Com “${a.fix}”, chega a ${n(b.max)} req/s.` : ''}`;
}
export function capacityMarkdown(title, r) {
  return [`# Capacidade máxima: ${title || 'design'}`, '', capacitySentence(r), '', `Carga atual: ${n(r.now)} req/s. Meta: P99 de ${Math.round(r.slo.p99)} ms e ${+r.slo.maxErr.toFixed(2)}% de erro.${r.slo.relaxed ? ' A meta configurada não é cumprida nem com pouca carga; esta é a tolerância usada no lugar.' : ''} Valores simulados.`, '',
    '| Aguenta | Quem cede | Motivo | Próxima correção |', '|---|---|---|---|', ...r.steps.map(s => `| ${n(s.max)} req/s | ${s.node ?? '—'} | ${s.why || '—'} | ${s.fix ?? '—'} |`), ''].join('\n');
}
