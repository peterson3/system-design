// Carga global, SLOs e métricas ao vivo.
import { on, setLoad, state } from '../state.js';
import { $, esc, formatInt, formatMoney, formatMs, formatNum } from './dom.js';

const ROWS = [
  ['tput', 'Vazão', true], ['avg', 'Latência média'], ['p99', 'Latência P99', true], ['err', 'Taxa de erro', true], ['load', 'Carga do gargalo', true],
  ['neck', 'Gargalo'], ['cache', 'Cache hit rate'], ['avail', 'Disponibilidade'], ['queue', 'Mensagens em fila'], ['lost', 'Mensagens perdidas'], ['cost', 'Custo estimado/mês'],
];
const COLOR = { good: 'var(--accent3)', ok: 'var(--accent)', warn: 'var(--warn)', bad: 'var(--danger)' };

function set(id, text, cls = 'ok', gauge = 0) {
  $('m-' + id).textContent = text;
  $('m-' + id).className = 'metric-value ' + cls;
  const g = $('g-' + id);
  if (g) { g.style.width = Math.min(gauge, 100) + '%'; g.style.background = COLOR[cls]; }
}
const pill = (id, cls) => { $(id).className = 'metric-pill' + ({ warn: ' warn', bad: ' danger' }[cls] || ''); };

function update() {
  const r = state.running && state.result, L = state.load;
  if (!r) {
    ROWS.forEach(([id]) => set(id, '—'));
    ['live-p99', 'live-err', 'live-tput'].forEach(id => { $(id).textContent = '—'; });
    pill('pill-latency'); pill('pill-error');
    $('entry-rps').textContent = '—';
    return;
  }
  const p99 = r.p99 <= L.p99 ? 'good' : r.p99 <= L.p99 * 2 ? 'warn' : 'bad';
  const err = r.errorRate <= L.maxErr ? 'good' : r.errorRate < 5 ? 'warn' : 'bad';
  const load = r.load < 60 ? 'good' : r.load < 85 ? 'warn' : 'bad';
  set('tput', formatNum(r.throughput) + '/s', err === 'good' ? 'ok' : err, r.throughput / r.rps * 100);
  set('avg', formatMs(r.avg));
  set('p99', formatMs(r.p99), p99, r.p99 / L.p99 * 50);
  set('err', r.errorRate.toFixed(2) + '%', err, r.errorRate);
  set('load', Math.round(r.load) + '%', load, r.load);
  set('neck', r.bottleneck?.name ?? '—', load);
  set('cache', r.cacheHit === null ? '—' : r.cacheHit.toFixed(0) + '%');
  set('avail', r.availability.toFixed(3) + '%', r.availability >= L.slo ? 'good' : 'bad');
  set('queue', formatInt(r.backlog), r.backlog ? 'warn' : 'good');
  const gone = r.lost + r.discarded;
  set('lost', formatNum(gone) + '/s', gone > r.rps * 0.005 ? 'bad' : gone > 0.05 ? 'warn' : 'good');
  set('cost', formatMoney(r.cost));
  $('live-p99').textContent = formatMs(r.p99); pill('pill-latency', p99);
  $('live-err').textContent = r.errorRate.toFixed(1) + '%'; pill('pill-error', err);
  $('live-tput').textContent = formatNum(r.throughput) + '/s';
  $('entry-rps').textContent = formatNum(r.rps) + ' rps';
  $('tick-count').textContent = state.tick;
}

// Média diária × 3 como estimativa de pico.
const estimate = () => state.load.users * state.load.perUser / 86400;
export const applyEstimate = () => setLoad({ rps: Math.round(estimate() * 3) });

function syncLoad() {
  document.querySelectorAll('[data-load]').forEach(el => { if (el !== document.activeElement || el.type === 'range') el.value = state.load[el.dataset.load]; });
  $('sl-rps').value = Math.log10(state.load.rps);
  $('sl-rps-val').textContent = formatInt(state.load.rps);
  $('sl-read-val').textContent = `${state.load.readPct}% / ${100 - state.load.readPct}% escritas`;
  $('sl-burst-val').textContent = state.load.burst + '×';
  $('estimate').textContent = `Média de ${formatNum(estimate())} req/s; pico (3×) de ${formatNum(estimate() * 3)} req/s`;
}

function about() {
  $('design-title').textContent = state.title;
  const list = (t, items) => items.length ? `<h4>${t}</h4><ul>${items.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : '';
  $('about-group').style.display = state.desc || state.notes.length ? '' : 'none';
  $('about').innerHTML = `${esc(state.desc)}${list('O que observar', state.notes)}${list('Experimente', state.tries)}`;
}

export function initMetrics() {
  $('metrics-panel').innerHTML = ROWS.map(([id, name, gauge]) =>
    `<div class="metric-row"><span class="metric-name">${name}</span><span class="metric-value ok" id="m-${id}">—</span></div>${gauge ? `<div class="gauge"><div class="gauge-fill" id="g-${id}"></div></div>` : ''}`).join('');
  document.addEventListener('input', e => { const k = e.target.dataset?.load; if (k) setLoad({ [k]: e.target.value }); });
  document.addEventListener('change', e => { if (e.target.dataset?.load) e.target.value = state.load[e.target.dataset.load]; });
  $('sl-rps').addEventListener('input', e => { const v = 10 ** e.target.value; setLoad({ rps: +v.toPrecision(2) }); });
  on('load', syncLoad); on('tick', update); on('run', update); on('graph', about);
  syncLoad();
}
