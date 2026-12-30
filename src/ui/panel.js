// Painel direito do item selecionado, gerado a partir dos parâmetros do catálogo.
import { isOpen } from '../analysis/index.js';
import { COMP_DEFS, sanitizeValue } from '../components/index.js';
import { renameComponent, reviewFinding, removeComponent, removeEdge, select, setAuto } from '../design.js';
import { tipsOf } from '../components/tips.js';
import { edgeHint, hintsFor } from '../lab/hints.js';
import { ORIGINS } from '../lab/origin.js';
import { hintsOpen, keepHints } from './appearance.js';
import { compById, edgeById, emit, nodeById, on, state } from '../state.js';
import { $, esc, formatInt, formatMoney, formatMs, formatNum } from './dom.js';
import { isAsync } from './canvas.js';
import { canCollapse, toggleGroup } from './groups.js';

const visible = (p, cfg) => !p.when || p.when(cfg);

const tag = o => (o ? ` <span class="origin ${o}" title="Origem deste valor">${ORIGINS[o]}</span>` : '');
function field(p, v, origin) {
  const id = `p-${p.key}`, label = `<label for="${id}">${esc(p.label)}${tag(origin)}</label>`;
  let input;
  if (p.type === 'select') input = `<select class="config-select" id="${id}" data-param="${p.key}">${p.options.map(o => `<option value="${esc(o.v)}" ${o.v === v ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>`;
  else if (p.type === 'bool') input = `<input type="checkbox" id="${id}" data-param="${p.key}" ${v ? 'checked' : ''}>`;
  else input = `<input class="config-input" type="number" id="${id}" data-param="${p.key}" value="${v}" min="${p.min}" ${p.max !== undefined ? `max="${p.max}"` : ''} step="${p.step ?? 'any'}"><span class="unit">${esc(p.unit || '')}</span>`;
  return `<div class="config-row">${label}${input}</div>${p.hint ? `<div class="hint">${esc(p.hint)}</div>` : ''}`;
}

// Decisão sobre um achado, da pessoa ou da IA. Clicar de novo desfaz.
const VERDICT = { confirmado: ['✓', 'Confirmado'], falso: ['✗', 'Falso positivo'], aceito: ['🤝', 'Risco aceito'] };
function review(f, i) {
  if (!f.file || f.severity === 'info') return '';
  return `<div class="review">${Object.entries(VERDICT).map(([v, [icon, label]]) => `<button class="tool-btn${f.review?.verdict === v ? ' on' : ''}" data-review="${i}" data-verdict="${v}" aria-pressed="${f.review?.verdict === v}">${icon} ${label}</button>`).join('')}</div>
    ${f.review ? `<input class="text-input" data-reason="${i}" maxlength="1000" value="${esc(f.review.reason)}" placeholder="Motivo (opcional)" aria-label="Motivo da decisão">${f.review.by === 'ia' ? '<div class="hint">🤖 Revisado pela IA</div>' : ''}` : ''}`;
}

function analysisSection(c) {
  if (!c.findings?.length && !c.source) return '';
  return `<div class="config-group"><div class="config-group-title">Análise do código</div>
    ${c.findings.map((f, i) => `<div class="finding${isOpen(f) || f.severity === 'info' ? '' : ' closed'}"><span class="flag ${f.severity}">${f.severity}</span> ${esc(f.message)}<div class="fix">→ ${esc(f.fix)}</div>${f.file ? `<code>${esc(f.file)}${f.line ? `:${f.line}` : ''}</code>` : ''}${f.tool ? `<div class="tool">🔎 ${f.link ? `<a href="${esc(f.link)}" target="_blank" rel="noopener noreferrer">${esc(f.tool)}</a>` : esc(f.tool)}</div>` : ''}${review(f, i)}</div>`).join('') || '<div class="hint">Nenhum problema encontrado.</div>'}
    ${c.detail ? `<pre class="code">${esc(c.detail)}</pre>` : ''}${c.source ? `<code class="src">${esc(c.source)}</code>` : ''}</div>`;
}

// Dicas: primeiro as que valem para este desenho, depois as do componente.
const asDesign = () => ({ nodes: state.components, edges: state.edges, load: state.load });
const tip = (icon, text, cls = '') => `<div class="tip ${cls}"><span aria-hidden="true">${icon}</span><span>${esc(text)}</span></div>`;
function hintsBody(c) {
  const t = tipsOf(c.type), live = hintsFor(asDesign(), c.id);
  return live.map(h => tip(h.level === 'atencao' ? '⚠️' : '💡', h.text, h.level)).join('') + (t ? tip('🧭', t.use) + tip('🧨', t.care) + tip('❓', t.ask) : '');
}
const hintsSection = (body, after = '') => `<details class="config-group tips" id="tips" ${hintsOpen() ? 'open' : ''}><summary class="config-group-title">💡 Dicas de system design</summary><div id="tips-body">${body}</div>${after}</details>`;

// Peso de cada saída: a parte das requisições que segue por ela.
function pathsSection(c) {
  const outs = state.edges.filter(e => e.from === c.id);
  if (!outs.length) return '';
  return `<div class="config-group"><div class="config-group-title">Caminhos de saída</div>${outs.map(e => `
    <div class="path"><div class="sl-header"><span class="sl-label">${esc(nodeById(e.to).name)}</span><span class="sl-val" id="w-${e.id}">${weight(e.ratio)}</span></div>
      <input type="range" min="0" max="${Math.max(100, e.ratio)}" step="${e.ratio && e.ratio < 1 ? 0.01 : 1}" value="${e.ratio}" data-path="${e.id}" aria-label="Peso de ${esc(nodeById(e.to).name)}">
      ${e.why ? `<div class="hint">${esc(e.why)}</div>` : ''}</div>`).join('')}
    ${outs.length > 1 ? '<button class="tool-btn" data-panel="shuffle">🎲 Sortear pesos</button>' : ''}</div>`;
}
const weight = r => (r < 1 ? +r.toFixed(3) : Math.round(r)) + '%';

const row = (name, id) => `<div class="config-row"><span class="metric-name">${name}</span><span class="metric-value ok" id="${id}">—</span></div>`;
const buttons = html => `<div style="padding:10px 14px;display:grid;gap:6px"><button class="btn btn-ghost" data-panel="back">← Voltar</button>${html}</div>`;

function renderComp(comp) {
  const def = COMP_DEFS[comp.type], groups = new Map();
  def.params.filter(p => visible(p, comp.config)).forEach(p => groups.set(p.group, [...(groups.get(p.group) || []), p]));
  $('right-title').textContent = comp.name;
  $('comp-panel').innerHTML = `
    <div class="config-group"><div class="config-group-title">${esc(def.icon)} ${esc(def.label)}</div>
      <input class="text-input" id="p-name" value="${esc(comp.name)}" maxlength="60" aria-label="Nome do componente"></div>
    <div class="config-group"><div class="config-group-title">Métricas</div>
      ${row('RPS recebido', 'cp-rps')}${row('Capacidade efetiva', 'cp-cap')}${row('Carga', 'cp-load')}${row('Latência média', 'cp-lat')}${row('Latência P99', 'cp-p99')}
      ${row('Falhas', 'cp-err')}${row('Rejeitadas', 'cp-rej')}${def.buffer ? row('Mensagens na fila', 'cp-queue') + row('Atraso do consumidor', 'cp-lag') + row('Perdidas por fila cheia', 'cp-lost') + row('Perdidas por falha', 'cp-gone') + (comp.type === 'rabbitmq' ? row('Enviadas à DLQ', 'cp-dead') + row('Esperando nova tentativa', 'cp-delayed') + row('Processadas em dobro', 'cp-dup') : '') : ''}${row('Custo estimado/mês', 'cp-cost')}</div>
    ${hintsSection(hintsBody(comp), `<button class="tool-btn" data-action="showEvaluation" data-scope="${comp.id}">🎓 Avaliar daqui em diante</button>`)}${analysisSection(comp)}${pathsSection(comp)}
    ${[...groups].map(([g, ps]) => `<div class="config-group"><div class="config-group-title">${esc(g)}</div>${ps.map(p => field(p, comp.config[p.key], comp.origin?.[p.key])).join('')}</div>`).join('')}
    ${buttons(`${state.collapsed.includes(comp.id) || canCollapse(comp.id) ? `<button class="btn btn-ghost" data-panel="group">${state.collapsed.includes(comp.id) ? '＋ Expandir' : '▣ Recolher o que vem depois'}</button>` : ''}<button class="btn btn-ghost" data-panel="reset">Restaurar padrões</button><button class="btn btn-danger" data-panel="remove">🗑 Remover componente</button>`)}`;
  updateMetrics();
}

function renderEdge(e) {
  const from = e.from === 0 ? 'Internet' : nodeById(e.from).name, buffer = COMP_DEFS[nodeById(e.from).type]?.buffer;
  $('right-title').textContent = 'Conexão';
  $('comp-panel').innerHTML = `
    <div class="config-group"><div class="about">${esc(from)} → ${esc(nodeById(e.to).name)}</div></div>
    <div class="config-group"><div class="config-group-title">Tráfego</div>
      ${e.why ? `<div class="hint">No código: ${esc(e.why)}</div>` : ''}
      <div class="config-row"><label for="e-traffic">Tipo</label><select class="config-select" id="e-traffic" data-edge-param="traffic">
        ${[['all', 'Tudo'], ['read', 'Só leituras'], ['write', 'Só escritas']].map(([v, l]) => `<option value="${v}" ${e.traffic === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="config-row"><label for="e-ratio">Proporção</label><input class="config-input" id="e-ratio" data-edge-param="ratio" type="number" min="0" max="1000000" step="any" value="${e.ratio}"><span class="unit">%</span></div>
      <div class="hint">Chamadas geradas por requisição. 50% divide o tráfego; 300% faz três chamadas (fan-out).</div>
      <div class="config-row"><label for="e-async">Assíncrona</label><input type="checkbox" id="e-async" data-edge-param="async" ${isAsync(e) ? 'checked' : ''} ${buffer ? 'disabled' : ''}></div>
      <div class="hint">${buffer ? 'Saídas de fila são sempre assíncronas.' : 'Quem chama não espera a resposta: não soma latência nem propaga falhas.'}</div>
      ${row('Fluxo atual', 'cp-flow')}</div>
    ${hintsSection(tip('💡', edgeHint(asDesign(), e)))}
    ${buttons('<button class="btn btn-danger" data-panel="remove">🗑 Remover conexão</button>')}`;
  updateMetrics();
}

function render() {
  const s = state.selected, item = s && (s.kind === 'comp' ? compById(s.id) : edgeById(s.id));
  $('global-panel').style.display = item ? 'none' : '';
  $('comp-panel').style.display = item ? '' : 'none';
  if (!item) $('right-title').textContent = 'Configurações';
  else if (s.kind === 'comp') renderComp(item);
  else renderEdge(item);
}

function updateMetrics() {
  const s = state.selected;
  if (!s) return;
  const set = (id, txt, cls = 'ok') => { const el = $(id); if (el) { el.textContent = txt; el.className = 'metric-value ' + cls; } };
  if (s.kind === 'edge') { set('cp-flow', state.running ? formatNum(edgeById(s.id)?.flow || 0) + '/s' : '—'); return; }
  const m = state.running && compById(s.id)?.metrics;
  if (!m) return ['rps', 'cap', 'load', 'lat', 'p99', 'err', 'rej', 'queue', 'lag', 'lost', 'gone', 'dead', 'delayed', 'dup', 'cost'].forEach(k => set('cp-' + k, '—'));
  set('cp-rps', formatNum(m.rps)); set('cp-cap', formatNum(m.capacity) + '/s');
  set('cp-load', Math.round(m.load) + '%', m.load < 60 ? 'good' : m.load < 85 ? 'warn' : 'bad');
  set('cp-lat', formatMs(m.latency)); set('cp-p99', formatMs(m.p99));
  set('cp-err', (m.errors * 100).toFixed(2) + '%', m.errors < 0.001 ? 'good' : m.errors < 0.05 ? 'warn' : 'bad');
  set('cp-rej', formatNum(m.rejected) + '/s', m.rejected ? 'warn' : 'good');
  set('cp-queue', formatInt(m.backlog), m.backlog ? 'warn' : 'good');
  set('cp-lag', !m.lag ? '0s' : m.lag === Infinity ? 'parado' : formatMs(m.lag * 1000), m.lag ? 'warn' : 'good');
  set('cp-lost', formatNum(m.lost) + '/s', m.lost ? 'bad' : 'good');
  const flowing = (id, v, cls) => set(id, formatNum(v || 0) + '/s', v > 0.05 ? cls : 'good');
  flowing('cp-gone', m.discarded, 'bad'); flowing('cp-dead', m.dead, 'warn'); flowing('cp-dup', m.duplicated, 'bad');
  set('cp-delayed', formatInt(m.delayed || 0), m.delayed >= 1 ? 'warn' : 'good');
  set('cp-cost', formatMoney(m.cost));
}

function onChange(e) {
  const t = e.target, s = state.selected;
  if (!s) return;
  if (t.id === 'p-name') { renameComponent(s.id, t.value); t.value = $('right-title').textContent = compById(s.id).name; return; }
  if (t.dataset.reason) { const f = compById(s.id).findings[t.dataset.reason]; reviewFinding({ ...f, repo: compById(s.id).repo }, { verdict: f.review.verdict, reason: t.value.trim(), by: 'pessoa' }); return; }
  const value = t.type === 'checkbox' ? t.checked : t.value;
  if (t.dataset.param) {
    const comp = compById(s.id), params = COMP_DEFS[comp.type].params, p = params.find(x => x.key === t.dataset.param);
    const before = params.map(x => visible(x, comp.config)).join();
    comp.config[p.key] = sanitizeValue(p, value);
    // alguém conferiu este valor: deixa de ser suposição
    comp.origin = { ...comp.origin, [p.key]: 'informado' };
    const mark = t.closest('.config-row').querySelector('.origin'); if (mark) mark.outerHTML = tag('informado').trim();
    if (p.type === 'number') t.value = comp.config[p.key];
    if (params.map(x => visible(x, comp.config)).join() !== before) { renderComp(comp); $('p-' + p.key)?.focus(); }
  } else if (t.dataset.edgeParam) {
    const edge = edgeById(s.id), k = t.dataset.edgeParam;
    if (state.auto) setAuto(false);
    if (k === 'ratio') { if (value !== '') edge.ratio = Math.min(1e6, Math.max(0, +value)); t.value = edge.ratio; edge.origin = 'informado'; }
    else edge[k] = value;
  } else return;
  emit('graph');
}

export function initPanel() {
  $('comp-panel').addEventListener('change', e => { onChange(e); const c = state.selected?.kind === 'comp' && compById(state.selected.id); if (c && $('tips-body')) $('tips-body').innerHTML = hintsBody(c); });
  $('comp-panel').addEventListener('toggle', e => { if (e.target.id === 'tips') keepHints(e.target.open); }, true);
  $('comp-panel').addEventListener('input', e => {
    const edge = e.target.dataset.path && edgeById(+e.target.dataset.path);
    if (!edge) return;
    state.auto = false; edge.ratio = +e.target.value; edge.origin = 'informado';
    $('w-' + edge.id).textContent = weight(edge.ratio);
    emit('graph');
  });
  $('comp-panel').addEventListener('click', e => {
    const a = e.target.dataset.panel, s = state.selected;
    if (a === 'shuffle') { const outs = state.edges.filter(x => x.from === s.id && x.ratio <= 100); outs.forEach(x => { x.ratio = Math.round(Math.random() * 100); }); setAuto(false); renderComp(compById(s.id)); }
    const b = e.target.closest('[data-review]');
    if (b) {
      const c = compById(s.id), f = c.findings[b.dataset.review], { verdict } = b.dataset;
      reviewFinding({ ...f, repo: c.repo }, f.review?.verdict === verdict ? null : { verdict, reason: f.review?.reason || '', by: 'pessoa' });
      renderComp(c);
    }
    if (a === 'group') toggleGroup(s.id);
    if (a === 'back') select(null);
    if (a === 'remove') s.kind === 'comp' ? removeComponent(s.id) : removeEdge(s.id);
    if (a === 'reset') { const c = compById(s.id); COMP_DEFS[c.type].params.forEach(p => { c.config[p.key] = p.def; }); c.origin = {}; renderComp(c); emit('graph'); }
  });
  on('select', render);
  on('tick', updateMetrics);
  on('run', updateMetrics);
}
