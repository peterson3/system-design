// Um dia de 24 horas: a curva de tráfego da API e os jobs agendados disputando o mesmo banco.
import { COMP_DEFS } from '../components/index.js';
import { run } from './run.js';

export const SLOT = 15, SLOTS = 1440 / SLOT; // minutos
const business = [4, 3, 3, 3, 4, 6, 12, 30, 65, 90, 100, 95, 70, 80, 95, 100, 90, 70, 40, 25, 18, 12, 8, 5];
const evening = [25, 14, 8, 6, 5, 6, 10, 18, 28, 38, 45, 52, 60, 55, 50, 50, 54, 60, 72, 88, 100, 98, 78, 48];
export const CURVES = { comercial: { label: 'Horário comercial', hours: business }, noite: { label: 'Pico à noite (varejo)', hours: evening }, constante: { label: 'Constante', hours: Array(24).fill(100) } };
const JOBS = ['controlm', 'scheduler'];
export const clock = m => { const x = ((Math.round(m) % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`; };
export const minutesOf = text => { const m = /^(\d{1,2}):(\d{2})$/.exec(text || ''); return m && +m[1] < 24 && +m[2] < 60 ? +m[1] * 60 + +m[2] : null; };
const clamp = (v, min, max, def) => (Number.isFinite(+v) ? Math.min(max, Math.max(min, +v)) : def);

// Agenda guardada no design. Sem agenda, os jobs começam à 1h, um depois do outro, com valores supostos.
export function parseDay(raw, ids) {
  if (!raw || typeof raw !== 'object') return null;
  const hours = Array.isArray(raw.hours) && raw.hours.length === 24 ? raw.hours.map(v => clamp(v, 0, 1000, 0)) : null;
  return {
    curve: hours ? 'propria' : Object.hasOwn(CURVES, raw.curve) ? raw.curve : 'comercial', ...(hours ? { hours } : {}),
    jobs: (Array.isArray(raw.jobs) ? raw.jobs : []).filter(j => ids.has(j?.node)).map(j => ({ node: j.node, start: Math.round(clamp(j.start, 0, 1439, 60)), minutes: Math.round(clamp(j.minutes, 1, 1440, 60)), records: Math.round(clamp(j.records, 1, 1e9, 10000)) })),
  };
}
export function schedule(design) {
  const day = parseDay(design.day || {}, new Set(design.nodes.map(n => n.id))), set = new Map(day.jobs.map(j => [j.node, j]));
  let next = 60;
  const jobs = design.nodes.filter(n => JOBS.includes(n.type)).map(n => { const j = set.get(n.id) ?? { node: n.id, start: next % 1440, minutes: 60, records: n.config.records > 1 ? n.config.records : 10000, assumed: true }; next += 60; return { ...j, name: n.name }; });
  return { curve: day.curve, hours: day.hours || CURVES[day.curve].hours, jobs };
}
const trafficAt = (hours, minute) => { const h = minute / 60 - 0.5, a = Math.floor(h), f = h - a; return (hours[(a + 24) % 24] * (1 - f) + hours[(a + 25) % 24] * f) / 100; };

function reach(edges, from) { const seen = new Set(), stack = [...from]; while (stack.length) { const id = stack.pop(); if (seen.has(id)) continue; seen.add(id); edges.forEach(e => e.from === id && stack.push(e.to)); } return seen; }

// Prepara cópias do design em que cada job é uma execução que passa pelos registros na velocidade pedida.
// Jobs encadeados têm cada um o seu horário: a ligação entre eles sai da conta.
function world(design, plan) {
  const ids = new Set(plan.jobs.map(j => j.node)), all = design.edges.filter(e => !(ids.has(e.from) && ids.has(e.to))), heads = new Map(), by = new Map(design.nodes.map(n => [n.id, n]));
  const apiRoots = all.filter(e => e.from === 0 && !ids.has(e.to)).map(e => e.to), api = reach(all, apiRoots), edges = all.map(e => ({ ...e }));
  for (const j of plan.jobs) {
    const mine = reach(all, [j.node]);
    // o laço do código já diz o que se repete por registro; sem laço, o fluxo todo se repete
    const loops = edges.filter(e => mine.has(e.from) && !api.has(e.from) && by.get(e.to)?.config.executions > 1);
    const c = by.get(j.node).config;
    if (loops.length) loops.forEach(e => { e.ratio *= j.records / by.get(e.to).config.executions; }); else edges.forEach(e => { if (e.from === j.node) e.ratio *= j.records / (c.records || 1); });
    heads.set(j.node, mine);
  }
  const nodes = design.nodes.map(n => (ids.has(n.id) ? { ...n, config: { ...n.config, timeout: 0 } } : n));
  const batch = new Set([...heads.values()].flatMap(s => [...s])), shared = design.nodes.filter(n => batch.has(n.id) && api.has(n.id));
  const isDb = n => ['sql', 'nosql'].includes(COMP_DEFS[n.type].cat), dbs = design.nodes.filter(n => isDb(n) && (batch.has(n.id) || api.has(n.id)));
  const cache = new Map();
  function at(rps, running) {
    const k = `${rps.toPrecision(4)}|${running.join()}`; if (cache.has(k)) return cache.get(k);
    const flow = Math.max(rps, 1e-3), rate = new Map(running.map(id => [id, 1 / (plan.jobs.find(j => j.node === id).minutes * 60)]));
    const e2 = edges.filter(e => !(e.from === 0 && ids.has(e.to))); for (const [id, r] of rate) e2.push({ from: 0, to: id, ratio: r / flow * 100, traffic: 'all', async: true });
    const r = run({ nodes, edges: e2 }, { ...design.load, rps: flow }, { seconds: 10 });
    const roots = apiRoots.map(id => r.byId.get(id)).filter(n => n.rps > 0), sum = roots.reduce((s, n) => s + n.rps, 0) || 1;
    const out = {
      p99: Math.max(0, ...roots.map(n => n.totalP99)), errorPct: roots.length ? (1 - roots.reduce((s, n) => s + n.success * n.rps, 0) / sum) * 100 : 0,
      load: new Map(r.nodes.map(n => [n.id, n.load])),
      // velocidade real do job: o que o banco não atende volta a ser tentado
      speed: new Map(running.map(id => [id, Math.max(0.02, Math.min(1, ...[...heads.get(id)].map(x => r.byId.get(x)).filter(n => n.rps > 0 && n.load > 100).map(n => 100 / n.load)))])),
    };
    cache.set(k, out); return out;
  }
  return { at, dbs, shared, api, heads };
}

export function dayReport(design, given) {
  const plan = given || schedule(design), w = world(design, plan), slots = [], left = new Map(), late = [];
  const focus = [...(w.dbs.some(d => w.shared.includes(d)) ? w.dbs.filter(d => w.shared.includes(d)) : w.dbs)];
  // duas voltas: a primeira só acomoda os jobs que atravessam a meia-noite
  for (let i = 0; i < SLOTS * 2; i++) {
    const minute = i % SLOTS * SLOT, rps = design.load.rps * trafficAt(plan.hours, minute + SLOT / 2);
    for (const j of plan.jobs) if (minute <= j.start && j.start < minute + SLOT) { if (left.has(j.node) && i >= SLOTS) late.push(j.node); left.set(j.node, { work: j.minutes, from: i }); }
    const running = [...left.keys()].sort((a, b) => a - b), alone = w.at(rps, []), both = running.length ? w.at(rps, running) : alone;
    if (i >= SLOTS) slots.push({ minute, rps, running, api: Object.fromEntries(focus.map(d => [d.id, alone.load.get(d.id) || 0])), total: Object.fromEntries(focus.map(d => [d.id, both.load.get(d.id) || 0])), p99: both.p99, p99Alone: alone.p99, errorPct: both.errorPct, errorAlone: alone.errorPct });
    for (const id of running) {
      const j = left.get(id); j.work -= SLOT * both.speed.get(id);
      if (j.work > 1e-6 && i - j.from < SLOTS) continue;
      left.delete(id); const job = plan.jobs.find(x => x.node === id);
      if (i >= SLOTS || j.from >= SLOTS) job.took = (i - j.from + 1) * SLOT + Math.min(0, j.work);
    }
  }
  const hot = s => Math.max(0, ...Object.values(s.total)), cold = s => Math.max(0, ...Object.values(s.api)), slo = design.load;
  const bad = s => s.running.length && (hot(s) > 80 && hot(s) > cold(s) * 1.1 || s.p99 > Math.max(slo.p99, s.p99Alone * 1.2) || s.errorPct > Math.max(slo.maxErr, s.errorAlone + 0.5) || s.p99 > s.p99Alone * 2 && s.p99 - s.p99Alone > 50);
  const conflicts = [];
  for (const s of slots) {
    if (!bad(s)) continue;
    const last = conflicts.at(-1);
    if (last && last.to === s.minute && last.jobs.join() === s.running.join()) last.slots.push(s); else conflicts.push({ from: s.minute, jobs: s.running, slots: [s] });
    conflicts.at(-1).to = s.minute + SLOT;
  }
  const name = id => design.nodes.find(n => n.id === id).name, top = (list, f) => Math.max(...list.map(f));
  const jobs = plan.jobs.map(j => ({ node: j.node, name: j.name || name(j.node), start: j.start, minutes: j.minutes, records: j.records, assumed: !!j.assumed, took: late.includes(j.node) ? 1440 : Math.max(j.minutes, Math.round(j.took ?? j.minutes)), overlaps: late.includes(j.node), best: best(j, plan, w, design, focus) }));
  return {
    curve: plan.curve, hours: plan.hours, slots, focus: focus.map(d => ({ id: d.id, name: d.name })), shared: w.shared.length > 0, busyAlone: slots.filter(s => cold(s) > 95).length * SLOT / 60, jobs,
    conflicts: conflicts.map(c => ({ from: c.from, to: c.to, jobs: c.jobs.map(name), dbLoad: top(c.slots, hot), dbAlone: top(c.slots, cold), p99: top(c.slots, s => s.p99), p99Alone: top(c.slots, s => s.p99Alone), errorPct: top(c.slots, s => s.errorPct) })),
    peak: slots.reduce((a, s) => (hot(s) > hot(a) ? s : a), slots[0]),
  };
}

// Horário de início com o menor pico no banco, com os outros jobs onde estão, e a duração que cabe nele.
function best(job, plan, w, design, focus) {
  if (!focus.length) return null;
  const others = plan.jobs.filter(j => j !== job), load = (start, minute) => {
    const run = [job.node, ...others.filter(j => ((minute - j.start) % 1440 + 1440) % 1440 < j.minutes).map(j => j.node)].sort((a, b) => a - b);
    const r = w.at(design.load.rps * trafficAt(plan.hours, (minute % 1440) + SLOT / 2), run); return Math.max(...focus.map(d => r.load.get(d.id) || 0));
  };
  const peak = start => { let p = 0; for (let m = start; m < start + job.minutes; m += Math.max(SLOT, Math.floor(job.minutes / 8 / SLOT) * SLOT)) p = Math.max(p, load(start, m)); return p; };
  const now = peak(Math.floor(job.start / SLOT) * SLOT); let found = { start: job.start, load: now };
  for (let h = 0; h < 24; h++) { const p = peak(h * 60); if (p < found.load - 3) found = { start: h * 60, load: p }; }
  return { start: found.start, load: found.load, now, move: found.start !== job.start };
}

const n = v => Math.round(v).toLocaleString('pt-BR');
export const conflictText = c => `Das ${clock(c.from)} às ${clock(c.to)}, ${c.jobs.join(' e ')} ${c.jobs.length > 1 ? 'levam' : 'leva'} o banco a ${n(c.dbLoad)}% (só com a API: ${n(c.dbAlone)}%). P99 da API: ${n(c.p99Alone)} → ${n(c.p99)} ms${c.errorPct > 0.5 ? `, com ${c.errorPct.toFixed(1).replace('.', ',')}% de erro` : ''}.`;
export const canMove = j => !!j.best?.move && j.best.now > 50 && j.best.load < 100;
export function dayVerdict(r) {
  if (!r.focus.length) return 'Não há banco de dados no desenho.';
  if (!r.shared) return 'Os jobs e a API não usam componentes em comum.';
  if (r.busyAlone) return `Só com a API o banco já passa do limite durante ${n(Math.max(1, r.busyAlone))} h do dia. Resolva isso antes: veja 🛠 Sugestões de correção.`;
  return r.conflicts.length ? `${r.conflicts.length > 1 ? `Há ${r.conflicts.length} períodos` : 'Há um período'} em que os jobs atrapalham a API.` : 'Os jobs cabem sem atrapalhar a API.';
}
export function jobText(j) {
  const list = [];
  if (j.overlaps) list.push('ainda está rodando quando chega a próxima execução');
  else if (j.took > j.minutes * 1.1) list.push(`não cabe na janela: leva ${n(j.took)} min em vez de ${n(j.minutes)}`);
  if (canMove(j)) list.push(`começando às ${clock(j.best.start)}, o pico do banco cai de ${n(j.best.now)}% para ${n(j.best.load)}%`);
  else if (j.best?.now > 80) list.push('nenhum outro horário resolve: divida em lotes, dê mais tempo a ele ou otimize a gravação');
  return list.join('; ');
}
export function dayMarkdown(title, r) {
  const cell = s => String(s).replace(/\|/g, '\\|');
  return [`# Janela do Control-M: ${title || 'design'}`, '', `${dayVerdict(r)} Valores simulados.`, '', ...r.conflicts.map(c => `- ${conflictText(c)}`), '',
    '| Job | Início | Previsto | Levou | Registros | Observação |', '|---|---|---|---|---|---|', ...r.jobs.map(j => `| ${cell(j.name)} | ${clock(j.start)} | ${j.minutes} min | ${n(j.took)} min | ${n(j.records)}${j.assumed ? ' (suposto)' : ''} | ${jobText(j) || '—'} |`), ''].join('\n');
}
