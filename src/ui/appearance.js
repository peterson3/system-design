// Tema (claro/escuro), visão do canvas (2D/3D) e painéis laterais, lembrados neste navegador.
import { emit } from '../state.js';
import { $ } from './dom.js';
import { VIEWS } from './projection.js';

const KEY = 'sysdesign.appearance', THEMES = ['dark', 'light', 'system'], root = document.documentElement;
const system = matchMedia('(prefers-color-scheme: light)');
const prefs = { theme: 'dark', view: 'flat', left: true, right: true, focus: true, hints: true }; // left/right: painéis laterais abertos; focus: destaca o caminho do item selecionado; hints: dicas abertas no painel
try {
  const saved = JSON.parse(localStorage.getItem(KEY)) || {};
  if (THEMES.includes(saved.theme)) prefs.theme = saved.theme;
  if (Object.hasOwn(VIEWS, saved.view)) prefs.view = saved.view;
  for (const side of ['left', 'right', 'focus', 'hints']) if (saved[side] === false) prefs[side] = false;
} catch { /* sem preferência salva */ }

export const isLight = () => (prefs.theme === 'system' ? system.matches : prefs.theme === 'light');
export const viewMode = () => prefs.view;
export const focusOn = () => prefs.focus;
export const hintsOpen = () => prefs.hints;
export const keepHints = open => { if (prefs.hints !== open) change({ hints: open }); };

const mix = (hex, other, k) => '#' + [1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * k + parseInt(other.slice(i, i + 2), 16) * (1 - k)).toString(16).padStart(2, '0')).join('');
export const ENTRY_COLORS = { color: '#0a1020', border: '#1e3a5f' };
// Cores para o que é pintado por código (blocos 3D, bolinhas e imagens exportadas); o resto usa variáveis do CSS.
export function palette(light = isLight()) {
  return light
    ? { bg: '#f4f6fa', card: d => mix(d.border, '#ffffff', 0.1), text: '#0f172a', text2: '#566275', track: '#dde3ec', edge: '#94a3b8', live: '#0891b2', label: '#3f4b5e', mark: '#00000033', ok: '#047857', warn: '#b45309', danger: '#dc2626', r: '#0284c7', w: '#7c3aed',
      faces: b => ({ shadow: '#0f172a1c', top: mix(b, '#ffffff', 0.28), left: mix(b, '#ffffff', 0.62), right: mix(b, '#ffffff', 0.8) }) }
    : { bg: '#0a0c10', card: d => d.color, text: '#e2e8f0', text2: '#64748b', track: '#1e2330', edge: '#3b4a66', live: '#00d4ff88', label: '#94a3b8', mark: '#ffffff33', ok: '#10b981', warn: '#f59e0b', danger: '#ef4444', r: '#00d4ff', w: '#a78bfa',
      faces: b => ({ shadow: '#00000066', top: mix(b, '#ffffff', 0.8), left: b, right: mix(b, '#000000', 0.7) }) };
}

function apply() {
  root.dataset.theme = isLight() ? 'light' : 'dark';
  root.dataset.view = prefs.view;
  document.querySelectorAll('[data-theme-option]').forEach(b => b.setAttribute('aria-pressed', b.dataset.themeOption === prefs.theme));
  document.querySelectorAll('[data-view-option]').forEach(b => b.setAttribute('aria-pressed', b.dataset.viewOption === prefs.view));
  const next = isLight() ? 'Mudar para o tema escuro' : 'Mudar para o tema claro';
  $('btn-theme').textContent = isLight() ? '🌙' : '☀️'; $('btn-theme').title = next; $('btn-theme').setAttribute('aria-label', next);
  document.querySelectorAll('.side-toggle').forEach(b => {
    const { side } = b.dataset, open = prefs[side], text = `${open ? 'Recolher' : 'Expandir'} ${side === 'left' ? 'componentes' : 'configurações'}`;
    $(`side-${side}`).hidden = !open;
    b.textContent = open === (side === 'left') ? '‹' : '›';
    b.title = text; b.setAttribute('aria-label', text); b.setAttribute('aria-expanded', open);
  });
  $('btn-focus').classList.toggle('on', prefs.focus); $('btn-focus').setAttribute('aria-pressed', prefs.focus);
  $('btn-view').textContent = `🧊 ${VIEWS[prefs.view].label}`;
}
function change(values) {
  const view = prefs.view;
  Object.assign(prefs, values);
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* vale só nesta sessão */ }
  apply();
  emit(prefs.view === view ? 'theme' : 'view');
}
export const closeAppearance = () => { $('appearance').hidden = true; $('btn-appearance').setAttribute('aria-expanded', 'false'); };
export const appearanceActions = {
  toggleAppearance: () => { const open = $('appearance').hidden; $('appearance').hidden = !open; $('btn-appearance').setAttribute('aria-expanded', open); },
  // o diagrama fica parado na tela: o canvas compensa o quanto a borda esquerda andou
  toggleSide: b => {
    const left = () => $('canvas').getBoundingClientRect().left, before = left();
    change({ [b.dataset.side]: !prefs[b.dataset.side] });
    emit('resize', before - left());
  },
  toggleTheme: () => change({ theme: isLight() ? 'dark' : 'light' }),
  toggleFocus: () => change({ focus: !prefs.focus }),
  setTheme: b => change({ theme: b.dataset.themeOption }),
  setView: b => change({ view: b.dataset.viewOption }),
  nextView: () => { const ids = Object.keys(VIEWS); change({ view: ids[(ids.indexOf(prefs.view) + 1) % ids.length] }); },
};
export function initAppearance() {
  apply();
  system.addEventListener('change', () => { if (prefs.theme === 'system') { apply(); emit('theme'); } });
  document.addEventListener('pointerdown', e => { if (!e.target.closest('#appearance, #btn-appearance')) closeAppearance(); });
}
