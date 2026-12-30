// Barra lateral gerada a partir do catálogo.
import { CATEGORIES, COMP_DEFS } from '../components/index.js';
import { tipsOf } from '../components/tips.js';
import { addAtCenter } from './canvas.js';
import { $, esc } from './dom.js';

const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function render(query = '') {
  const q = norm(query.trim());
  const html = CATEGORIES.map((cat, i) => {
    const items = Object.values(COMP_DEFS).filter(d => d.cat === cat.id && norm(`${d.label} ${d.desc} ${cat.label} ${d.type}`).includes(q));
    if (!items.length) return '';
    return `<details ${q || (i > 0 && i < 6) ? 'open' : ''}><summary class="sidebar-section">${esc(cat.label)} (${items.length})</summary>${items.map(d => `
      <div class="component-item" draggable="true" tabindex="0" role="button" data-type="${d.type}" title="${esc(tipsOf(d.type)?.use ?? '')}&#10;&#10;Arraste para o canvas ou dê duplo clique.">
        <div class="comp-icon" style="--c:${d.color};--b:${d.border}">${esc(d.icon)}</div>
        <div class="comp-info"><div class="comp-name">${esc(d.label)}</div><div class="comp-desc">${esc(d.desc)}</div></div>
      </div>`).join('')}</details>`;
  }).join('');
  $('palette').innerHTML = html || '<div class="empty-note">Nenhum componente encontrado.</div>';
}

export function initSidebar() {
  render();
  $('comp-search').addEventListener('input', e => render(e.target.value));
  const palette = $('palette'), typeOf = e => e.target.closest?.('[data-type]')?.dataset.type;
  palette.addEventListener('dragstart', e => e.dataTransfer.setData('application/x-component', typeOf(e)));
  palette.addEventListener('dblclick', e => { const t = typeOf(e); if (t) addAtCenter(t); });
  palette.addEventListener('keydown', e => { const t = typeOf(e); if (t && e.key === 'Enter') addAtCenter(t); });
}
