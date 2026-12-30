// Análise de código .NET: escolha das entradas e lista de problemas.
import { SEVERITIES, defaultSelection, isOpen, parseAnalysis, systemToDesign } from '../analysis/index.js';
import { select } from '../design.js';
import { autoGroup } from '../lab/groups.js';
import { on, state } from '../state.js';
import { centerOn } from './canvas.js';
import { $, esc, formatMs, formatNum, toast } from './dom.js';
import { reveal } from './groups.js';
import { closeLibrary, open, openRepos } from './library.js';

let parts = [], joining = false; // [{ raw, analysis, selection }]
const KIND = { http: '', consumer: '📨', job: '🗓️' };
export const loadedAnalyses = () => parts.map(p => p.raw);
export const cancelJoin = () => { joining = false; };

export function openAnalysis(raws) {
  try {
    const added = raws.map(raw => { const analysis = parseAnalysis(raw); return { raw, analysis, selection: defaultSelection(analysis) }; }), next = joining ? [...parts, ...added] : added;
    if (new Set(next.map(p => p.analysis.repo)).size < next.length) throw new Error('esse repositório já está na lista');
    parts = next;
  } catch (e) { return toast(`Não foi possível abrir: ${e.message}.`); }
  joining = false;
  $('btn-entries').hidden = false;
  closeLibrary();
  showPicker();
}

function showPicker() {
  $('picker-title').textContent = `🟣 ${parts.map(p => p.analysis.repo).join(' + ')}`;
  $('picker-search').value = '';
  $('picker-overlay').style.display = 'flex';
  renderPicker();
}
export const closePicker = () => { $('picker-overlay').style.display = 'none'; };

const count = f => parts.reduce((s, p) => s + f(p), 0);
function renderPicker() {
  const q = $('picker-search').value.trim().toLowerCase();
  $('picker-list').innerHTML = parts.map(({ analysis, selection }, i) => {
    const rows = analysis.entries.filter(e => e.label.toLowerCase().includes(q)).map(e => `
    <div class="picker-row"><label><input type="checkbox" data-pick="${i}|${esc(e.id)}" ${selection.has(e.id) ? 'checked' : ''}><span>${KIND[e.kind] ?? ''} ${esc(e.label)}</span></label>
      ${e.severe ? `<span class="flag alta">${e.severe} graves</span>` : e.findings ? `<span class="flag baixa">${e.findings}</span>` : ''}
      <input class="config-input" type="number" min="0" step="any" data-weight="${i}|${esc(e.id)}" value="${selection.get(e.id) ?? (e.weight || 1)}" aria-label="Peso de ${esc(e.label)}" ${selection.has(e.id) ? '' : 'disabled'}></div>`).join('');
    return rows && (parts.length > 1 ? `<div class="picker-repo"><b>🟣 ${esc(analysis.repo)}</b><button class="tool-btn" data-drop="${i}">Tirar</button></div>` : '') + rows;
  }).join('') || '<div class="empty-note">Nada encontrado.</div>';
  $('picker-count').textContent = `${count(p => p.selection.size)} de ${count(p => p.analysis.entries.length)} selecionados`;
}

function apply() {
  if (!count(p => p.selection.size)) return toast('Selecione ao menos uma entrada.');
  let design;
  try { design = systemToDesign(parts); } catch (e) { return toast(`Não foi possível montar: ${e.message}.`); }
  const grouped = autoGroup(design).collapsed?.length, names = parts.map(p => p.analysis.repo).join(' + ');
  const extra = parts.length > 1 ? ` ${design.joined} ligações entre eles.` : '';
  if (open(design, `${names} montado a partir do código.${extra}${grouped ? ' O diagrama é grande e abriu agrupado.' : ''}`)) closePicker();
}

// ── De quais repositórios veio o design ──
function renderRepo() {
  const bar = $('repo-bar'), { repos, calibration: cal } = state;
  bar.hidden = !repos.length && !cal;
  const chip = (cls, label, value, title) => `<span class="repo-chip ${cls}" title="${esc(title)}"><i>${label}</i> <b>${esc(value)}</b></span>`;
  const part = (p, label, value, found, missing) => (p ? chip('ok', `✓ ${label}`, value, found) : p === null ? chip('missing', `✗ ${label}`, 'não tem', missing) : chip('', label, 'não informado', 'Análise antiga: rode o analisador de novo para saber.'));
  bar.innerHTML = repos.map(({ name, env, rps, config: c, loadTests: l }) => `<span class="repo-set">${chip('source', '🟣 Repositório', name, 'Código de onde este design foi gerado')}${
    part(c, '.Config', c && c.name + (env ? ` · ${env}` : ''), c && `${c.files} arquivos lidos: réplicas, CPU, pool e timeouts vieram daqui`, 'Sem repositório de config: réplicas, CPU, pool e timeouts são suposições')}${
    part(l, '.LoadTests', l && l.name + (rps ? ` · ${formatNum(rps)} req/s` : ''), l && `${l.scripts} scripts, ${l.endpoints} endpoints exercitados: carga e pesos vieram daqui`, 'Sem testes de carga: a carga e o peso de cada endpoint são suposições')}</span>`).join('')
    + (cal ? chip('ok', '📏 Calibrado', `${cal.source} · diferença de ${Math.round(cal.gapPct)}%`, `Latências ajustadas a medições reais em ${cal.date}. A diferença é entre o simulado e o medido.`) : '');
}

// ── Problemas ──
const worst = fs => SEVERITIES.find(s => fs.some(f => f.severity === s));
function renderFindings() {
  const nodes = state.components.filter(c => c.findings?.some(isOpen));
  $('findings-group').style.display = nodes.length ? '' : 'none';
  if (!nodes.length) return;
  const cost = c => (state.running && c.metrics ? c.metrics.latency * c.metrics.rps : 0);
  const items = nodes.map(c => ({ c, sev: worst(c.findings.filter(isOpen)), n: c.findings.filter(isOpen).length }))
    .sort((a, b) => SEVERITIES.indexOf(a.sev) - SEVERITIES.indexOf(b.sev) || cost(b.c) - cost(a.c));
  const html = items.map(({ c, sev, n }) => `<button class="finding-item" data-goto="${c.id}"><span class="flag ${sev}">${n}</span><span><b>${esc(c.name)}</b><br>${esc(c.findings.find(f => f.severity === sev && isOpen(f)).message)}${state.running && c.metrics?.rps ? `<br><i>${formatMs(c.metrics.latency)} · ${formatNum(c.metrics.rps)}/s</i>` : ''}</span></button>`).join('');
  const el = $('findings');
  if (el.dataset.last !== html) { el.innerHTML = html; el.dataset.last = html; }
}

export function initAnalysis() {
  $('picker-search').addEventListener('input', renderPicker);
  $('picker-list').addEventListener('change', e => {
    const { pick, weight } = e.target.dataset, key = pick ?? weight;
    if (!key) return;
    const [, i, id] = key.match(/^(\d+)\|([\s\S]*)$/), { analysis, selection } = parts[i];
    if (pick) { e.target.checked ? selection.set(id, analysis.entries.find(x => x.id === id).weight || 1) : selection.delete(id); renderPicker(); }
    else if (Number.isFinite(+e.target.value)) selection.set(id, Math.max(0, +e.target.value));
  });
  $('picker-list').addEventListener('click', e => { const i = e.target.dataset.drop; if (i !== undefined) { parts.splice(+i, 1); showPicker(); } });
  $('findings').addEventListener('click', e => { const b = e.target.closest('[data-goto]'); if (b) { reveal(+b.dataset.goto); select({ kind: 'comp', id: +b.dataset.goto }); centerOn(+b.dataset.goto); } });
  let n = 0;
  on('graph', renderRepo); on('graph', renderFindings); on('run', renderFindings); on('tick', () => { if (n++ % 6 === 0) renderFindings(); });
}

export const analysisActions = {
  showPicker, closePicker, pickerApply: apply,
  pickerJoin: () => { joining = true; closePicker(); openRepos(); toast('Escolha outro repositório ou use “Importar” para abrir a análise dele.'); },
  pickerAll: () => { parts.forEach(({ analysis, selection }) => analysis.entries.forEach(e => selection.has(e.id) || selection.set(e.id, e.weight || 1))); renderPicker(); },
  pickerNone: () => { parts.forEach(p => p.selection.clear()); renderPicker(); },
};
