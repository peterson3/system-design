// Biblioteca: exemplos prontos, designs salvos no navegador e importação/exportação em JSON.
import { COMP_DEFS } from '../components/index.js';
import { EXAMPLES, EXAMPLE_CATS, buildExample, openingDesign } from '../examples/index.js';
import { analysisToDesign, defaultSelection, isAnalysis, isOpen, parseAnalysis } from '../analysis/index.js';
import { REPOS } from '../analysis/repos/index.js';
import { emptyDesign, loadDesign, parseDesign, serialize } from '../design.js';
import { state } from '../state.js';
import { fit } from './canvas.js';
import { $, download, esc, formatNum, toast } from './dom.js';
import { stopSim } from './simulation.js';

const KEY = 'sysdesign.saved', MINE = 'Meus designs', CODE = '🟣 Repositórios .NET';
let filter = 'Todos';

function saved() {
  try { const v = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(v) ? v : []; } catch { return []; }
}
function store(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { toast('O navegador não permitiu salvar. Use a exportação em JSON.'); return false; }
}

// Troca o design atual, com opção de desfazer.
export function open(design, message) {
  const before = state.components.length ? serialize() : null;
  try { parseDesign(design); } catch (e) { toast(`Não foi possível abrir: ${e.message}.`); return false; }
  stopSim();
  loadDesign(design);
  if (design.nodes.length) fit();
  toast(message, before && { label: 'Desfazer', run: () => { stopSim(); loadDesign(before); fit(); } });
  return true;
}
export const clearDesign = () => { if (state.components.length) open(emptyDesign(), 'Canvas limpo.'); };

function thumbnail(d) {
  const all = [{ id: 0, ...d.entry }, ...d.nodes], xs = all.map(n => n.x), ys = all.map(n => n.y);
  const x0 = Math.min(...xs) - 60, y0 = Math.min(...ys) - 60, pos = new Map(all.map(n => [n.id, n]));
  return `<svg viewBox="${x0} ${y0} ${Math.max(...xs) - x0 + 60} ${Math.max(...ys) - y0 + 60}" aria-hidden="true">
    ${d.edges.map(e => { const a = pos.get(e.from), b = pos.get(e.to); return a && b ? `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="thumb-edge"/>` : ''; }).join('')}
    ${all.map(n => { const def = COMP_DEFS[n.type]; return `<circle cx="${n.x}" cy="${n.y}" r="38" class="thumb-node" style="--c:${def?.color ?? '#0a1020'};--b:${def?.border ?? '#1e3a5f'}"/><text x="${n.x}" y="${n.y + 14}" font-size="40" text-anchor="middle">${esc(def?.icon ?? '🌍')}</text>`; }).join('')}</svg>`;
}

const examples = EXAMPLES.map(ex => ({ ...ex, design: buildExample(ex) }));
// Repositórios já analisados: a miniatura mostra a seleção inicial de endpoints
const repos = REPOS.map(raw => {
  const a = parseAnalysis(raw), design = analysisToDesign(a, defaultSelection(a));
  const problems = new Map(raw.nodes.flatMap(n => n.findings).filter(isOpen).map(f => [`${f.rule}|${f.file}|${f.line}`, f]));
  return { raw, design, origin: raw.origin, entries: a.entries.length, problems: problems.size, severe: [...problems.values()].filter(f => f.severity === 'alta').length };
});
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function render() {
  const mine = saved().filter(d => { try { parseDesign(d); return true; } catch { return false; } });
  $('lib-chips').innerHTML = ['Todos', ...EXAMPLE_CATS, CODE, MINE].map(c =>
    `<button class="chip ${c === filter ? 'active' : ''}" data-chip="${esc(c)}">${esc(c)}${c === MINE ? ` (${mine.length})` : ''}</button>`).join('');
  const q = norm($('lib-search').value.trim());
  const match = d => norm([d.title, d.desc, ...d.nodes.flatMap(n => [n.name, COMP_DEFS[n.type].label])].join(' ')).includes(q);
  const cards = filter === MINE
    ? mine.filter(match).map(d => `<div class="lib-card" data-saved="${esc(d.savedId)}" tabindex="0" role="button">${thumbnail(d)}<h3>${esc(d.title)}</h3>
        <div class="lib-meta"><span>${d.nodes.length} componentes</span><span>${formatNum(d.load?.rps ?? 0)} req/s</span></div>
        <div class="lib-actions"><button class="btn btn-danger" data-delete="${esc(d.savedId)}">Excluir</button></div></div>`)
    : filter === CODE ? [] : examples.filter(ex => (filter === 'Todos' || ex.cat === filter) && match(ex.design)).map(ex => `<button class="lib-card" data-example="${ex.id}">${thumbnail(ex.design)}
        <h3>${ex.icon} ${esc(ex.title)}</h3><p>${esc(ex.desc)}</p>
        <div class="lib-meta"><span>${esc(ex.level)}</span><span>${ex.nodes.length} componentes</span><span>${formatNum(ex.load.rps)} req/s</span></div></button>`);
  if (filter === CODE || filter === 'Todos') cards.push(...repos.filter(r => norm(`${r.origin.title} ${r.origin.desc} dotnet .net`).includes(q) || match(r.design)).map(r => `<button class="lib-card" data-repo="${esc(r.origin.id)}">${thumbnail(r.design)}
        <h3>🟣 ${esc(r.origin.title)}</h3><p>${esc(r.origin.desc)}</p>
        <div class="lib-meta"><span>${r.entries}${r.origin.total > r.entries ? ` de ${formatNum(r.origin.total)}` : ''} entradas</span><span>${r.problems} achados${r.severe ? `, ${r.severe} graves` : ''}</span></div>
        <div class="lib-source">${r.origin.url ? `${esc(r.origin.url.replace('https://github.com/', ''))} · ` : ''}${esc(r.origin.license)}</div></button>`));
  $('lib-hint').hidden = filter !== CODE;
  $('lib-grid').innerHTML = cards.join('') || `<div class="empty-note">${filter === MINE && !mine.length ? 'Nenhum design salvo ainda. Monte o seu e clique em “Salvar”.' : 'Nada encontrado para essa busca.'}</div>`;
}

export function openLibrary() { $('library-overlay').style.display = 'flex'; render(); $('lib-search').focus(); }
export const openRepos = () => { filter = CODE; $('lib-search').value = ''; openLibrary(); };
export const closeLibrary = () => { $('library-overlay').style.display = 'none'; };

export function saveDesign() {
  if (!state.components.length) return toast('Não há nada no canvas para salvar.');
  const isExample = EXAMPLES.some(ex => ex.title === state.title);
  const typed = $('save-name').value.trim();
  const title = typed || (isExample ? `${state.title} (minha versão)` : state.title) || `Design de ${new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`;
  const list = saved().filter(d => d.title !== title);
  if (!store([{ ...serialize(), title, savedId: String(Date.now()) }, ...list])) return;
  state.title = title; $('design-title').textContent = title;
  filter = MINE; $('lib-search').value = $('save-name').value = ''; render();
  toast(`Salvo como “${title}”.`);
}

export const slug = () => norm(state.title || 'design').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'design';
export function exportJSON() {
  if (!state.components.length) return toast('Não há nada no canvas para exportar.');
  download(`${slug()}.json`, JSON.stringify(serialize(), null, 2), 'application/json');
}
export const importJSON = () => $('import-file').click();

export function initLibrary({ onAnalysis }) {
  $('lib-search').addEventListener('input', render);
  $('lib-chips').addEventListener('click', e => { const c = e.target.closest('[data-chip]'); if (c) { filter = c.dataset.chip; render(); } });
  const pick = e => {
    const del = e.target.closest('[data-delete]'), ex = e.target.closest('[data-example]'), repo = e.target.closest('[data-repo]'), mine = e.target.closest('[data-saved]');
    if (del) {
      const list = saved(), kept = list.filter(d => d.savedId !== del.dataset.delete);
      if (store(kept)) { render(); toast('Design excluído.', { label: 'Desfazer', run: () => { store(list); render(); } }); }
    } else if (ex) {
      const found = examples.find(x => x.id === ex.dataset.example);
      if (open(openingDesign(found), `“${found.title}” aberto. Clique em Simular.`)) closeLibrary();
    } else if (repo) {
      onAnalysis([repos.find(r => r.origin.id === repo.dataset.repo).raw]);
    } else if (mine) {
      const d = saved().find(x => x.savedId === mine.dataset.saved);
      if (d && open(d, `“${d.title}” aberto.`)) closeLibrary();
    }
  };
  $('lib-grid').addEventListener('click', pick);
  $('lib-grid').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.saved) pick(e); });
  $('import-file').addEventListener('change', async e => {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    let list;
    try { list = await Promise.all(files.map(async f => JSON.parse(await f.text()))); } catch { return toast('O arquivo não é um JSON válido.'); }
    if (list.every(isAnalysis)) return onAnalysis(list);
    if (list.length > 1) return toast('Para abrir vários arquivos juntos, todos precisam ser análises de repositórios.');
    if (open(list[0], 'Design importado.')) closeLibrary();
  });
}
