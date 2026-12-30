// Gráfico de 24 h: uso do banco (API e jobs), P99 da API e a agenda dos jobs, no mesmo eixo de tempo.
import { SLOT, clock } from '../lab/day.js';
import { esc, formatMs, formatNum } from './dom.js';

const W = 800, L = 46, R = 8, PW = W - L - R, x = m => L + m / 1440 * PW;
const area = (slots, low, high, y) => `M${slots.map(s => `${x(s.minute)},${y(high(s))}H${x(s.minute + SLOT)}`).join('L')}L${[...slots].reverse().map(s => `${x(s.minute + SLOT)},${y(low(s))}H${x(s.minute)}`).join('L')}Z`;
const line = (slots, v, y) => `M${slots.map(s => `${x(s.minute)},${y(v(s))}H${x(s.minute + SLOT)}`).join('L')}`;
const nice = v => { const p = 10 ** Math.floor(Math.log10(Math.max(v, 1))); return [1, 2, 5, 10].map(k => k * p).find(k => k >= v); };
// o banco mais carregado em cada instante
const worst = (r, s) => r.focus.reduce((a, f) => (s.total[f.id] > a.total ? { name: f.name, total: s.total[f.id], api: Math.min(s.api[f.id], s.total[f.id]) } : a), { name: '', total: -1, api: 0 });

export function dayChart(r, load) {
  if (!r.focus.length) return '';
  const H1 = 130, H2 = 76, top = 16, p2 = top + H1 + 34, rows = r.jobs.slice(0, 8), p3 = p2 + H2 + 34, H = p3 + rows.length * 20 + 18, MAX = 120;
  const y1 = v => top + H1 - Math.min(v, MAX) / MAX * H1, peak = nice(Math.max(...r.slots.map(s => s.p99), 10)), y2 = v => p2 + H2 - Math.min(v, peak) / peak * H2;
  const grid = (y, label, cls = 'grid') => `<line class="${cls}" x1="${L}" x2="${W - R}" y1="${y}" y2="${y}"/><text x="${L - 6}" y="${y + 3}" text-anchor="end">${label}</text>`;
  const hours = [0, 3, 6, 9, 12, 15, 18, 21, 24].map(h => `<text x="${x(h * 60)}" y="${H - 3}" text-anchor="${h === 0 ? 'start' : h === 24 ? 'end' : 'middle'}">${String(h).padStart(2, '0')}h</text>`).join('');
  const shade = r.conflicts.map(c => `<rect class="conflict" x="${x(c.from)}" y="${top}" width="${x(c.to) - x(c.from)}" height="${H - top - 18}"/>`).join('');
  const bar = j => {
    const i = rows.indexOf(j), y = p3 + i * 20, late = j.took > j.minutes * 1.1, seg = (from, len, cls) => { const parts = []; let a = from % 1440, left = Math.min(len, 1440); while (left > 0) { const w = Math.min(left, 1440 - a); parts.push(`<rect class="${cls}" x="${x(a)}" y="${y}" width="${Math.max(3, w / 1440 * PW)}" height="12" rx="3"/>`); left -= w; a = 0; } return parts.join(''); };
    const end = x(j.start) + Math.min(j.took, 1440) / 1440 * PW, right = end < W - 190;
    return `${late ? seg(j.start, j.took, 'job over') : ''}${seg(j.start, j.minutes, 'job')}<text class="job-name" x="${right ? end + 6 : Math.max(L, x(j.start) - 6)}" y="${y + 10}" text-anchor="${right ? 'start' : 'end'}">${esc(j.name.slice(0, 34))}</text>`;
  };
  return `<div class="day-chart"><div class="day-legend"><span><i style="background:var(--series-1)"></i>API</span><span><i style="background:var(--series-2)"></i>Jobs</span><span><i class="conflict-key"></i>Conflito</span></div>
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Uso do banco, P99 da API e jobs ao longo de 24 horas">
      ${shade}<text class="title" x="${L}" y="${top - 5}">Uso do banco${r.focus.length > 1 ? ' (o mais carregado)' : ''}</text>${grid(y1(0), '0%')}${grid(y1(50), '50%')}${grid(y1(100), '100%', 'limit')}
      <path class="s-jobs" d="${area(r.slots, s => worst(r, s).api, s => worst(r, s).total, y1)}"/><path class="s-api" d="${area(r.slots, () => 0, s => worst(r, s).api, y1)}"/><path class="s-edge" d="${line(r.slots, s => worst(r, s).api, y1)}"/>
      <text class="title" x="${L}" y="${p2 - 8}">P99 da API</text>${grid(y2(0), '0')}${grid(y2(peak), formatMs(peak))}${load.p99 < peak * 0.92 && load.p99 > peak * 0.08 ? grid(y2(load.p99), `meta`, 'limit') : ''}
      <path class="s-line" d="${line(r.slots, s => s.p99, y2)}"/>
      <text class="title" x="${L}" y="${p3 - 8}">Jobs${r.jobs.length > rows.length ? ` (${rows.length} de ${r.jobs.length})` : ''}</text>${rows.map(bar).join('')}${hours}
      <line class="cross" y1="${top}" y2="${H - 16}" visibility="hidden"/><rect class="hit" x="${L}" y="0" width="${PW}" height="${H}"/>
    </svg><div class="day-tip" hidden></div></div>`;
}

export function hoverDay(root, r) {
  const box = root.querySelector('.day-chart'); if (!box) return;
  const svg = box.querySelector('svg'), tip = box.querySelector('.day-tip'), cross = box.querySelector('.cross');
  box.querySelector('.hit').addEventListener('pointermove', e => {
    const b = svg.getBoundingClientRect(), m = ((e.clientX - b.left) / b.width * W - L) / PW * 1440, s = r.slots[Math.max(0, Math.min(r.slots.length - 1, Math.floor(m / SLOT)))], w = worst(r, s);
    cross.setAttribute('x1', x(s.minute + SLOT / 2)); cross.setAttribute('x2', x(s.minute + SLOT / 2)); cross.setAttribute('visibility', 'visible');
    tip.innerHTML = `<b>${clock(s.minute)}</b> ${formatNum(s.rps)} req/s<br>${esc(w.name)}: <b>${Math.round(w.total)}%</b>${s.running.length ? ` (API ${Math.round(w.api)}%)` : ''}<br>P99: <b>${formatMs(s.p99)}</b>${s.errorPct >= 0.1 ? `, erro ${s.errorPct.toFixed(1).replace('.', ',')}%` : ''}${s.running.length ? `<br>${esc(s.running.map(id => r.jobs.find(j => j.node === id).name).join(', '))}` : ''}`;
    tip.hidden = false;
    const left = e.clientX - b.left; tip.style.left = `${left + (left > b.width / 2 ? -tip.offsetWidth - 12 : 12)}px`; tip.style.top = '24px';
  });
  box.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); });
}
