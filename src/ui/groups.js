// Recolher e expandir partes do diagrama. A simulação continua com todos os componentes.
import { arrange, groupRoots, hiddenBy } from '../lab/groups.js';
import { emit, on, state } from '../state.js';
import { fit } from './canvas.js';
import { $, toast } from './dom.js';

let before = null; // posições de antes de recolher, para voltar ao arranjo da pessoa
const graph = () => ({ nodes: state.components, edges: state.edges });
export const canCollapse = id => hiddenBy(state.components, state.edges, [id]).size > 0;

export function setCollapsed(ids, { keepView = false } = {}) {
  if (!state.collapsed.length) before = new Map([[0, { x: state.entry.x, y: state.entry.y }], ...state.components.map(c => [c.id, { x: c.x, y: c.y }])]);
  const old = !ids.length && before;
  if (old && state.components.every(c => old.has(c.id))) { state.collapsed = []; [state.entry, ...state.components].forEach(n => Object.assign(n, old.get(n.id))); }
  else { const g = graph(); arrange(g, ids); state.collapsed = g.collapsed; Object.assign(state.entry, g.entry); }
  if (!ids.length) before = null;
  emit('graph'); emit('select');
  if (!keepView) fit();
}
export const toggleGroup = id => setCollapsed(state.collapsed.includes(id) ? state.collapsed.filter(c => c !== id) : [...state.collapsed, id]);
// Mostra um componente que está dentro de um grupo.
export function reveal(id) {
  const root = hiddenBy(state.components, state.edges, state.collapsed).get(id);
  if (root) { setCollapsed(state.collapsed.filter(c => c !== root), { keepView: true }); reveal(id); }
}
export const groupActions = {
  toggleGroups() {
    if (state.collapsed.length) return setCollapsed([]);
    const roots = groupRoots(state.components, state.edges);
    roots.length ? setCollapsed(roots) : toast('Não há partes para recolher neste design.');
  },
};
export function initGroups() {
  on('graph', () => {
    $('btn-group').hidden = !state.components.length;
    $('btn-group').textContent = state.collapsed.length ? '▣ Expandir tudo' : '▣ Agrupar';
    $('btn-group').classList.toggle('on', state.collapsed.length > 0);
  });
}
